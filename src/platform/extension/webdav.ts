import { createBackupRestorePlan } from "~core/backup-codec"
import { saveWebDAVStatus } from "~core/webdav-storage"
import type { WebDAVTransport, WebDAVAction, WebDAVConfig, SyncResult } from "~types/webdav"
import {
  MSG_WEBDAV_ACTION,
  MSG_WEBDAV_COMMIT_RESTORE,
  MSG_WEBDAV_FETCH_BACKUP,
  MSG_WEBDAV_REQUEST,
  type WebDAVFetchBackupResponse,
} from "~utils/messaging"

import { extensionStorage } from "./storage"

export const fetchWebDAV: WebDAVTransport = async (method, url, body, headers) => {
  const response = await fetch(url, {
    method,
    body: body || undefined,
    headers,
    signal: AbortSignal.timeout(25_000),
  })
  // Consume the body before returning, so stalled downloads are bounded by the same timeout.
  const text = await response.text()
  return new Response(text || null, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  })
}

export const extensionWebDAV = {
  request: (async (method, url, body, headers) => {
    const result = await chrome.runtime.sendMessage({
      type: MSG_WEBDAV_REQUEST,
      method,
      url,
      body,
      headers,
    })
    if (!result?.success) throw new Error(result?.error || "WebDAV request failed")
    return new Response(result.body || null, {
      status: result.status,
      statusText: result.statusText,
      headers: result.headers,
    })
  }) as WebDAVTransport,
  async runAction(
    action: WebDAVAction,
    config: WebDAVConfig,
    fileName?: string,
    options?: { onBeforeRestore?: () => Promise<void> | void },
  ): Promise<SyncResult> {
    if (action === "upload") {
      const result = await chrome.runtime.sendMessage({
        type: MSG_WEBDAV_ACTION,
        action,
        config,
        fileName,
      })
      if (!result || typeof result.success !== "boolean")
        throw new Error("WebDAV action returned no result")
      return result
    }

    // Step 1：在 background 执行只读拉取与备份校验（绝不写盘、绝不锁盘或广播停用）
    const fetched = (await chrome.runtime.sendMessage({
      type: MSG_WEBDAV_FETCH_BACKUP,
      config,
      fileName,
    })) as WebDAVFetchBackupResponse | undefined

    if (!fetched || typeof fetched.success !== "boolean") {
      throw new Error("WebDAV action returned no result")
    }
    if (!fetched.success) {
      return "result" in fetched && fetched.result
        ? fetched.result
        : { success: false, messageKey: "webdavDownloadFailed" }
    }

    // 预校验：在触发 onBeforeRestore 锁盘与广播停用全部 AI 页之前，先在本地无副作用校验 backupData
    if (!fetched.backupData) {
      try {
        await saveWebDAVStatus(extensionStorage, { lastSyncStatus: "failed" })
      } catch (statusErr) {
        console.warn("[WebDAV] Failed to persist failed sync status:", statusErr)
      }
      return { success: false, messageKey: "webdavInvalidFormat" }
    }
    try {
      createBackupRestorePlan(fetched.backupData)
    } catch (err) {
      console.error("[WebDAV] backup validation failed:", err)
      try {
        await saveWebDAVStatus(extensionStorage, { lastSyncStatus: "failed" })
      } catch (statusErr) {
        console.warn("[WebDAV] Failed to persist failed sync status:", statusErr)
      }
      return { success: false, messageKey: "webdavInvalidFormat" }
    }

    // Step 2：校验通过后在 UI 发起页执行 onBeforeRestore 锁盘停用，再由 background 持互斥锁落盘恢复并写终态
    try {
      await options?.onBeforeRestore?.()
      const commitResult = (await chrome.runtime.sendMessage({
        type: MSG_WEBDAV_COMMIT_RESTORE,
        backupData: fetched.backupData,
      })) as SyncResult | undefined

      if (!commitResult || typeof commitResult.success !== "boolean") {
        throw new Error("WebDAV commit restore returned no result")
      }
      return commitResult
    } catch (err) {
      console.error("[WebDAV] download failed:", err)
      try {
        await saveWebDAVStatus(extensionStorage, { lastSyncStatus: "failed" })
      } catch (statusErr) {
        console.warn("[WebDAV] Failed to persist failed sync status:", statusErr)
      }
      return { success: false, messageKey: "webdavDownloadFailed" }
    }
  },
}
