import { WEBDAV_BACKUP_STATE_KEY } from "~constants/storage-keys"
import { restoreBackupDocument, type BackupDocument } from "~core/backup-codec"
import type { PlatformStorage } from "~platform/types"
import {
  normalizeWebDAVInterval,
  createWebDAVInstanceId,
  type SyncResult,
  type WebDAVAction,
  type WebDAVConfig,
  type WebDAVTransport,
  type WebDAVStatus,
} from "~types/webdav"
import { readSavedWebDAVConfig, readWebDAVStatus, saveWebDAVStatus } from "./webdav-storage"

import {
  DEFAULT_WEBDAV_CONFIG,
  WebDAVSyncManager,
  type WebDAVDownloadOptions,
  type WebDAVFetchBackupResult,
} from "./webdav-sync"

interface BackupSchedule {
  deviceId: string
  scheduleKey: string
  nextBackupAt: number
}

interface BackupServiceOptions {
  storage: PlatformStorage
  request: WebDAVTransport
  now?: () => number
  createDeviceId?: () => string
  canRequest?: (url: string) => Promise<boolean>
}

const RESTORE_COMMIT_LEASE_MS = 15_000

export class WebDAVBackupService {
  private running = false
  private operationEpoch = 0
  private pendingRestoreUntil = 0
  private readonly now: () => number
  private readonly createDeviceId: () => string

  constructor(private readonly options: BackupServiceOptions) {
    this.now = options.now ?? (() => Date.now())
    this.createDeviceId = options.createDeviceId ?? createWebDAVInstanceId
  }

  private async readConfig(): Promise<WebDAVConfig> {
    return { ...DEFAULT_WEBDAV_CONFIG, ...(await readSavedWebDAVConfig(this.options.storage)) }
  }

  private async saveStatus(patch: WebDAVStatus): Promise<void> {
    await saveWebDAVStatus(this.options.storage, patch)
  }

  async getNextBackupAt(): Promise<number | null> {
    const config = await this.readConfig()
    const state = await this.options.storage.get<BackupSchedule>(WEBDAV_BACKUP_STATE_KEY)
    const runningBeforeStatusRead = this.running
    const epochBeforeStatusRead = this.operationEpoch
    const status = await readWebDAVStatus(this.options.storage)
    if (
      !runningBeforeStatusRead &&
      !this.running &&
      this.operationEpoch === epochBeforeStatusRead &&
      status.lastSyncStatus === "syncing"
    ) {
      await this.saveStatus({ lastSyncStatus: "failed" })
    }
    if (
      !config.enabled ||
      config.syncMode !== "auto" ||
      !config.url ||
      !config.username ||
      !config.password
    ) {
      if (state?.scheduleKey) {
        await this.options.storage.set(WEBDAV_BACKUP_STATE_KEY, {
          ...state,
          scheduleKey: "",
          nextBackupAt: 0,
        })
      }
      return null
    }
    const interval = normalizeWebDAVInterval(config.syncInterval)
    const scheduleKey = JSON.stringify([config.url, config.username, config.remoteDir, interval])
    if (
      state?.scheduleKey === scheduleKey &&
      Number.isFinite(state.nextBackupAt) &&
      state.nextBackupAt > 0
    ) {
      return state.nextBackupAt
    }
    const next: BackupSchedule = {
      deviceId: state?.deviceId ?? this.createDeviceId(),
      scheduleKey,
      // 新调度（启用或目标变更）立即到期，让首次备份尽快发生并提供即时反馈；
      // 之后的周期由 runScheduled 执行时按间隔预留，扩展端 alarm 最小粒度约 1 分钟。
      nextBackupAt: this.now(),
    }
    await this.options.storage.set(WEBDAV_BACKUP_STATE_KEY, next)
    return next.nextBackupAt
  }

  async runScheduled(): Promise<SyncResult | null> {
    if (this.running || this.now() < this.pendingRestoreUntil) return null
    this.running = true
    this.operationEpoch++
    try {
      const deadline = await this.getNextBackupAt()
      if (deadline === null || this.now() < deadline) return null
      const config = await this.readConfig()
      if (!config.enabled || config.syncMode !== "auto") return null
      const state = await this.options.storage.get<BackupSchedule>(WEBDAV_BACKUP_STATE_KEY)
      if (!state) throw new Error("WebDAV schedule disappeared before backup")
      if (
        state.nextBackupAt !== deadline ||
        state.scheduleKey !==
          JSON.stringify([
            config.url,
            config.username,
            config.remoteDir,
            normalizeWebDAVInterval(config.syncInterval),
          ])
      )
        return null
      // Reserve the next attempt before networking, including failures and worker shutdowns.
      await this.options.storage.set(WEBDAV_BACKUP_STATE_KEY, {
        ...state,
        nextBackupAt: this.now() + normalizeWebDAVInterval(config.syncInterval) * 60_000,
      })
      return await this.execute("upload", config, undefined, state.deviceId)
    } finally {
      this.running = false
    }
  }

  async runManual(
    action: WebDAVAction,
    config: WebDAVConfig,
    fileName?: string,
    options?: WebDAVDownloadOptions,
  ): Promise<SyncResult> {
    if (this.running) return { success: false, messageKey: "webdavBusy" }
    this.running = true
    this.operationEpoch++
    try {
      return await this.execute(action, config, fileName, undefined, options)
    } finally {
      this.running = false
    }
  }

  /**
   * Step 1（扩展端跨进程恢复用）：仅拉取、解密并校验远端备份，绝不写盘或广播锁盘
   */
  async fetchBackupForRestore(
    config: WebDAVConfig,
    fileName?: string,
  ): Promise<WebDAVFetchBackupResult> {
    if (this.running) {
      return { success: false, result: { success: false, messageKey: "webdavBusy" } }
    }
    this.running = true
    this.operationEpoch++
    try {
      if (this.options.canRequest && !(await this.options.canRequest(config.url))) {
        this.pendingRestoreUntil = 0
        await this.saveStatus({ lastSyncStatus: "failed" })
        return {
          success: false,
          result: { success: false, messageKey: "webdavPermissionDenied" },
        }
      }
      const manager = new WebDAVSyncManager({
        config,
        storage: this.options.storage,
        request: this.options.request,
        saveStatus: (patch) => this.saveStatus(patch),
      })
      const fetched = await manager.fetchBackupForRestore(fileName)
      this.pendingRestoreUntil = fetched.success ? this.now() + RESTORE_COMMIT_LEASE_MS : 0
      return fetched
    } catch (err) {
      this.pendingRestoreUntil = 0
      throw err
    } finally {
      this.running = false
    }
  }

  /**
   * Step 2（扩展端跨进程恢复用）：在 running 互斥锁内落盘恢复备份并收口终态（不写 "syncing"）
   */
  async commitBackupForRestore(backupData: BackupDocument): Promise<SyncResult> {
    if (this.running) {
      return { success: false, messageKey: "webdavBusy" }
    }
    this.running = true
    this.pendingRestoreUntil = 0
    this.operationEpoch++
    try {
      const now = this.now()
      await restoreBackupDocument(this.options.storage, backupData)
      await this.saveStatus({ lastSyncTime: now, lastSyncStatus: "success" })
      return { success: true, messageKey: "webdavDownloadSuccess", timestamp: now }
    } catch (err) {
      console.error("[WebDAV] commit restore failed:", err)
      try {
        await this.saveStatus({ lastSyncStatus: "failed" })
      } catch (statusErr) {
        console.warn("[WebDAV] Failed to persist failed sync status:", statusErr)
      }
      return { success: false, messageKey: "webdavDownloadFailed" }
    } finally {
      this.running = false
    }
  }

  private async execute(
    action: WebDAVAction,
    config: WebDAVConfig,
    fileName?: string,
    automaticDeviceId?: string,
    options?: WebDAVDownloadOptions,
  ): Promise<SyncResult> {
    if (this.options.canRequest && !(await this.options.canRequest(config.url))) {
      await this.saveStatus({ lastSyncStatus: "failed" })
      return { success: false, messageKey: "webdavPermissionDenied" }
    }
    const manager = new WebDAVSyncManager({
      config,
      storage: this.options.storage,
      request: this.options.request,
      saveStatus: (patch) => this.saveStatus(patch),
    })
    return action === "upload"
      ? manager.upload({ automaticDeviceId })
      : manager.download(fileName, options)
  }
}
