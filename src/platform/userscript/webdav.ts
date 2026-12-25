import { WEBDAV_BACKUP_LOCK_STORAGE_KEY } from "~constants/storage-keys"
import { WebDAVBackupService } from "~core/webdav-backup"
import type { PlatformStorage } from "~platform/types"
import { createWebDAVInstanceId } from "~types/webdav"
import type { SyncResult, WebDAVAction, WebDAVConfig, WebDAVTransport } from "~types/webdav"

import { userscriptStorage } from "./storage"

declare function GM_xmlhttpRequest(details: {
  method: string
  url: string
  data?: string
  headers?: Record<string, string>
  timeout: number
  onload: (response: {
    status: number
    statusText: string
    responseText: string
    responseHeaders: string
  }) => void
  onerror: () => void
  ontimeout: () => void
  onabort: () => void
}): void

export interface BackupTab {
  ophelBackup?: { token: string; heartbeat: number; choosing: boolean; ticket: number }
  [key: string]: unknown
}

interface StorageBackupLock {
  token: string
  heartbeat: number
}

export interface GmTabLockAdapter {
  getTab: (callback: (tab: BackupTab) => void) => void
  saveTab: (tab: BackupTab) => void
  getTabs: (callback: (tabs: Record<string, BackupTab>) => void) => void
}

export interface UserscriptBackupLockOptions {
  storage: PlatformStorage
  token?: string
  now?: () => number
  settleMs?: number
  getGmTabApi?: () => GmTabLockAdapter | null
}

declare function GM_getTab(callback: (tab: BackupTab) => void): void
declare function GM_saveTab(tab: BackupTab): void
declare function GM_getTabs(callback: (tabs: Record<string, BackupTab>) => void): void

const BACKUP_LOCK_TTL_MS = 180_000
const BACKUP_LOCK_HEARTBEAT_MS = 30_000
const DEFAULT_STORAGE_LOCK_SETTLE_MS = 25

function resolveGlobalGmTabApi(): GmTabLockAdapter | null {
  if (
    typeof GM_getTab !== "function" ||
    typeof GM_saveTab !== "function" ||
    typeof GM_getTabs !== "function"
  ) {
    return null
  }
  return {
    getTab: (cb) => GM_getTab(cb),
    saveTab: (tab) => GM_saveTab(tab),
    getTabs: (cb) => GM_getTabs(cb),
  }
}

const isSameBackupTabState = (
  left: BackupTab["ophelBackup"],
  right: BackupTab["ophelBackup"],
): boolean => {
  if (left === right) return true
  if (!left || !right) return false
  return (
    left.token === right.token &&
    left.heartbeat === right.heartbeat &&
    left.choosing === right.choosing &&
    left.ticket === right.ticket
  )
}

export const userscriptWebDAVRequest: WebDAVTransport = (method, url, body, headers) =>
  new Promise((resolve, reject) => {
    GM_xmlhttpRequest({
      method,
      url,
      data: body || undefined,
      headers,
      timeout: 25_000,
      onload: (response) => {
        try {
          const responseHeaders = new Headers()
          for (const line of response.responseHeaders.split(/\r?\n/)) {
            const colon = line.indexOf(":")
            if (colon > 0)
              responseHeaders.append(line.slice(0, colon).trim(), line.slice(colon + 1).trim())
          }
          resolve(
            new Response(response.responseText || null, {
              status: response.status,
              statusText: response.statusText,
              headers: responseHeaders,
            }),
          )
        } catch (error) {
          reject(error)
        }
      },
      onerror: () => reject(new Error("WebDAV network request failed")),
      ontimeout: () => reject(new Error("WebDAV request timed out")),
      onabort: () => reject(new Error("WebDAV request aborted")),
    })
  })

export function createUserscriptBackupLockCoordinator(options: UserscriptBackupLockOptions) {
  const { storage } = options
  const baseToken = options.token ?? createWebDAVInstanceId()
  const now = options.now ?? Date.now
  const settleMs = options.settleMs ?? DEFAULT_STORAGE_LOCK_SETTLE_MS
  const getGmTabApi = options.getGmTabApi ?? resolveGlobalGmTabApi

  // 统一管理当前活动租约代际与心跳定时器：每次抢锁生成唯一 leaseToken，
  // pagehide 释放时立即注销代际并清理心跳，防止旧任务或 bfcache 恢复后误写/误删后续新租约。
  let leaseSeq = 0
  let activeLeaseToken: string | null = null
  let activeHeartbeat: ReturnType<typeof setInterval> | undefined

  const stopHeartbeat = () => {
    if (activeHeartbeat !== undefined) {
      clearInterval(activeHeartbeat)
      activeHeartbeat = undefined
    }
  }

  const startHeartbeat = (leaseToken: string, tick: () => void) => {
    stopHeartbeat()
    activeHeartbeat = setInterval(() => {
      if (activeLeaseToken !== leaseToken) {
        stopHeartbeat()
        return
      }
      tick()
    }, BACKUP_LOCK_HEARTBEAT_MS)
  }

  const isLiveTab = (tab: BackupTab) =>
    Boolean(tab.ophelBackup && now() - tab.ophelBackup.heartbeat < BACKUP_LOCK_TTL_MS)

  const isLiveStorageLock = (lock: StorageBackupLock | undefined): lock is StorageBackupLock =>
    Boolean(
      lock &&
        typeof lock.token === "string" &&
        typeof lock.heartbeat === "number" &&
        now() - lock.heartbeat < BACKUP_LOCK_TTL_MS,
    )

  async function persistGmTab(api: GmTabLockAdapter, tab: BackupTab): Promise<void> {
    const getTab = () => new Promise<BackupTab>((resolve) => api.getTab(resolve))
    const expected = tab.ophelBackup ? { ...tab.ophelBackup } : undefined
    api.saveTab(tab)
    // Tampermonkey 首轮即可读回；ScriptCat 的 GM_saveTab 为无回调异步 IPC 且底层按字典序重排键。
    for (const delayMs of [0, 10, 20, 40, 80]) {
      if (delayMs > 0) {
        await new Promise<void>((resolve) => setTimeout(resolve, delayMs))
      }
      const saved = await getTab()
      if (isSameBackupTabState(saved.ophelBackup, expected)) {
        return
      }
    }
    throw new Error("GM_saveTab did not persist the backup lock")
  }

  async function releaseToken(leaseToken: string, clearTabEntry: boolean): Promise<void> {
    const api = getGmTabApi()
    if (api) {
      const tab = await new Promise<BackupTab>((resolve) => api.getTab(resolve))
      if (tab.ophelBackup?.token !== leaseToken) return
      if (clearTabEntry) {
        delete tab.ophelBackup
      } else {
        tab.ophelBackup = { token: leaseToken, heartbeat: now(), choosing: false, ticket: 0 }
      }
      await persistGmTab(api, tab)
      return
    }
    const current = await storage.get<StorageBackupLock>(WEBDAV_BACKUP_LOCK_STORAGE_KEY)
    if (current?.token === leaseToken) {
      await storage.remove(WEBDAV_BACKUP_LOCK_STORAGE_KEY)
    }
  }

  async function acquireAndRunGmTab<T>(
    api: GmTabLockAdapter,
    leaseToken: string,
    task: () => Promise<T>,
  ): Promise<T | null> {
    const getTabs = () => new Promise<Record<string, BackupTab>>((resolve) => api.getTabs(resolve))
    const getTab = () => new Promise<BackupTab>((resolve) => api.getTab(resolve))

    const tab = await getTab()
    tab.ophelBackup = { token: leaseToken, heartbeat: now(), choosing: true, ticket: 0 }
    await persistGmTab(api, tab)
    if (activeLeaseToken !== leaseToken) return null

    const tabs = await getTabs()
    tab.ophelBackup.ticket =
      Math.max(
        0,
        ...Object.values(tabs)
          .filter(isLiveTab)
          .map((other) => other.ophelBackup!.ticket),
      ) + 1
    tab.ophelBackup.choosing = false
    await persistGmTab(api, tab)
    if (activeLeaseToken !== leaseToken) return null

    const contenders = await getTabs()
    const blocked = Object.values(contenders).some((other) => {
      const candidate = other.ophelBackup
      if (!isLiveTab(other) || !candidate || candidate.token === leaseToken) return false
      return (
        candidate.choosing ||
        (candidate.ticket > 0 &&
          (candidate.ticket < tab.ophelBackup!.ticket ||
            (candidate.ticket === tab.ophelBackup!.ticket && candidate.token < leaseToken)))
      )
    })
    if (blocked) return null

    startHeartbeat(leaseToken, () => {
      if (tab.ophelBackup?.token === leaseToken) {
        tab.ophelBackup.heartbeat = now()
        api.saveTab(tab)
      }
    })
    return await task()
  }

  async function acquireAndRunStorage<T>(
    leaseToken: string,
    task: () => Promise<T>,
  ): Promise<T | null> {
    const existing = await storage.get<StorageBackupLock>(WEBDAV_BACKUP_LOCK_STORAGE_KEY)
    if (isLiveStorageLock(existing)) return null

    await storage.set<StorageBackupLock>(WEBDAV_BACKUP_LOCK_STORAGE_KEY, {
      token: leaseToken,
      heartbeat: now(),
    })
    if (settleMs > 0) {
      await new Promise<void>((resolve) => setTimeout(resolve, settleMs))
    }
    if (activeLeaseToken !== leaseToken) return null

    const confirmed = await storage.get<StorageBackupLock>(WEBDAV_BACKUP_LOCK_STORAGE_KEY)
    if (confirmed?.token !== leaseToken) return null

    startHeartbeat(leaseToken, () => {
      void storage
        .get<StorageBackupLock>(WEBDAV_BACKUP_LOCK_STORAGE_KEY)
        .then((current) => {
          if (activeLeaseToken !== leaseToken || current?.token !== leaseToken) {
            stopHeartbeat()
            return
          }
          return storage.set<StorageBackupLock>(WEBDAV_BACKUP_LOCK_STORAGE_KEY, {
            token: leaseToken,
            heartbeat: now(),
          })
        })
        .catch((error) => console.warn("[WebDAV] Failed to refresh backup lock:", error))
    })
    return await task()
  }

  return {
    async withBackupLock<T>(task: () => Promise<T>): Promise<T | null> {
      if (activeLeaseToken !== null) return null
      const leaseToken = `${baseToken}:${++leaseSeq}`
      activeLeaseToken = leaseToken
      try {
        const gmTabApi = getGmTabApi()
        return gmTabApi
          ? await acquireAndRunGmTab(gmTabApi, leaseToken, task)
          : await acquireAndRunStorage(leaseToken, task)
      } finally {
        if (activeLeaseToken === leaseToken) {
          stopHeartbeat()
          activeLeaseToken = null
          await releaseToken(leaseToken, false)
        }
      }
    },

    async releaseBackupLock(): Promise<void> {
      const leaseToken = activeLeaseToken
      stopHeartbeat()
      activeLeaseToken = null
      if (!leaseToken) return
      await releaseToken(leaseToken, true)
    },
  }
}

const service = new WebDAVBackupService({
  storage: userscriptStorage,
  request: userscriptWebDAVRequest,
})

const lockCoordinator = createUserscriptBackupLockCoordinator({
  storage: userscriptStorage,
})

let started = false

export const userscriptWebDAV = {
  request: userscriptWebDAVRequest,
  async runAction(
    action: WebDAVAction,
    config: WebDAVConfig,
    fileName?: string,
  ): Promise<SyncResult> {
    return (
      (await lockCoordinator.withBackupLock(() => service.runManual(action, config, fileName))) ?? {
        success: false,
        messageKey: "webdavBusy",
      }
    )
  },
}

let lifecycleBound = false
let timer: number | undefined

export function startUserscriptWebDAVBackup(): void {
  if (started) return
  started = true
  const tick = () => {
    void lockCoordinator
      .withBackupLock(async () => {
        await service.getNextBackupAt()
        return service.runScheduled()
      })
      .then((result) => {
        if (result && !result.success)
          console.warn("[WebDAV] Automatic backup failed:", result.messageKey, result.messageArgs)
      })
      .catch((error) => console.error("[WebDAV] Automatic backup crashed:", error))
  }
  tick()
  timer = window.setInterval(tick, 60_000)
  if (lifecycleBound) return
  lifecycleBound = true
  window.addEventListener("pagehide", () => {
    started = false
    window.clearInterval(timer)
    void lockCoordinator
      .releaseBackupLock()
      .catch((error) => console.warn("[WebDAV] Failed to release backup tab:", error))
  })
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) startUserscriptWebDAVBackup()
  })
}
