import { SiteAdapter } from "~adapters/base"
import type {
  ConversationDeleteTarget,
  ConversationInfo,
  ConversationObserverConfig,
  ExportLifecycleContext,
  SiteDeleteConversationResult,
} from "~adapters/base"
import { SITE_IDS, type Folder } from "~constants"
import { showImageExportDialog } from "~core/image-export-dialog-bridge"
import {
  getConversationsForSiteInstance,
  getConversationsStore,
  useConversationsStore,
} from "~stores/conversations-store"
import { getFoldersStore, useFoldersStore } from "~stores/folders-store"
import { useSettingsStore } from "~stores/settings-store"
import { getTagsStore, useTagsStore } from "~stores/tags-store"
import { stripQuickQuoteMarkers } from "~core/quick-quote-marker"
import { sanitizeConversationTitleCandidate } from "~utils/conversation-title"
import { DOMToolkit } from "~utils/dom-toolkit"
import {
  CONVERSATION_FULL_SYNC_READY_TIMEOUT_MS,
  CONVERSATION_LIST_READY_TIMEOUT_MS,
  waitForConversationLoad,
} from "~utils/conversation-list-loader"
import {
  consolidateThoughtBlocks,
  createExportMetadata,
  downloadExportPackage,
  downloadFile,
  downloadZipFiles,
  type ExportBundle,
  type ExportFormat,
  type ExportMetadata,
  type ExportMessage,
  type ZipFileInput,
  formatToHTML,
  formatToJSON,
  formatToMarkdown,
  formatToTXT,
  HTML_FILE_EXT,
  htmlToMarkdown,
} from "~utils/exporter"
import { getAllLocalizedTexts, t } from "~utils/i18n"
import { normalizeMarkdownHeadings } from "~utils/markdown-headings"
import { EVENT_PAGE_URL_CHANGE } from "~utils/messaging"
import { getTopScrollPosition } from "~utils/scroll-helper"
import { createSiteScopedStorageKey, resolvePersistedSiteInstanceKey } from "~utils/site-identity"
import { consumeRestoreFlag, type ExportPackaging, type ExportStyle } from "~utils/storage"
import { showToast } from "~utils/toast"

import {
  clearPendingExportOpen,
  consumePendingExportOpen,
  markPendingExportOpen,
  readConversationSignature,
  waitForConversationReady,
} from "./open-for-export"
import {
  CONVERSATION_CID_VERSION,
  type Conversation,
  type ConversationData,
  type Tag,
} from "./types"

export type { Conversation, ConversationData, Folder, Tag }

export type ConversationExportStage =
  | "opening"
  | "loading-history"
  | "preparing"
  | "extracting"
  | "packaging"
  | "downloading"
  | "copying"
  | "restoring"

/** background-export：按会话 ID 走站点接口导出，不触碰当前页面 */
export type ConversationExportOperation =
  | "export"
  | "background-export"
  | "outline-copy"
  | "segment-export"

/**
 * 导出某个对话的路径：
 * - current：目标就是当前页面的对话
 * - api：目标是其他对话，站点支持按 ID 走接口，不需要切页
 * - open-first：目标是其他对话，必须先打开它再走 DOM 导出
 */
export type ConversationExportRoute = "current" | "api" | "open-first"

export type ConversationOpenResult = "ready" | "blocked" | "failed"

export type ConversationSegmentedExportMode =
  | "zip-markdown"
  | "merged-markdown"
  | "clipboard"
  | "image"

/**
 * 历史分页加载的总时长预算。
 * 收敛条件满足（高度连续 3 轮稳定）时立即结束；预算触顶则继续导出但标记"历史可能不完整"。
 */
const HISTORY_LOAD_TIME_BUDGET_MS = 5 * 60 * 1000
const CONVERSATION_SYNC_CANCELLED_BY_USER = "conversation-sync-cancelled-by-user"
const INITIAL_SYNC_NOTICE_DELAY_MS = 150
// 全量同步批次落盘节流：合并高频 onProgress，避免每批全量序列化写存储；结束/中断时强制 flush
const CONVERSATION_SYNC_FLUSH_INTERVAL_MS = 2000

/**
 * 高度收敛后、适配器仍报告历史起点缺口时的补载预算。
 * 覆盖"分页请求在飞但 scrollHeight 暂未变化"的场景；有界是为了不让
 * 永远补不齐的对话（如无完整历史的共享对话）卡住导出。
 */
const HISTORY_CATCH_UP_BUDGET_MS = 30 * 1000

export interface ConversationExportSegment {
  id: string
  index: number
  title: string
  exportTitle: string
  preview: string
  messages: ExportMessage[]
  userMessageCount: number
  assistantMessageCount: number
  characterCount: number
}

export interface ConversationSegmentedExportDraft {
  conversationId: string
  title: string
  safeTitle: string
  filenamePrefix: string
  timestampSuffix: string
  metadata: ExportMetadata
  totalMessages: number
  segments: ConversationExportSegment[]
}

export interface ConversationExportProgress {
  conversationId: string
  /** 还没选定格式的阶段（如打开目标对话）为空 */
  format?: ExportFormat
  stage: ConversationExportStage
  operation: ConversationExportOperation
}

export interface ConversationDeleteResult {
  id: string
  localDeleted: boolean
  remoteEnabled: boolean
  remoteAttempted: boolean
  remoteSuccess: boolean
  remoteMethod: "api" | "ui" | "none"
  reason?: string
}

export interface ConversationBatchDeleteResult {
  total: number
  localDeletedCount: number
  remoteAttemptedCount: number
  remoteSuccessCount: number
  remoteFailedCount: number
  failedIds: string[]
  results: ConversationDeleteResult[]
}

export interface ConversationSyncResult {
  newCount: number
  updatedCount: number
}

interface ConversationSyncOptions {
  items?: ConversationInfo[]
  persistLastUsedFolder?: boolean
}

export interface ConversationSyncReview {
  context: string
  missingIds: string[]
  dismissed: boolean
  undoCount: number
  undoRevision: number
}

export interface ConversationSyncProgress {
  initial: boolean
  stage: "loading" | "saving" | "stopping"
  loadedCount: number
  showNotice: boolean
}

export interface ConversationFullSyncResult extends ConversationSyncResult {
  status: "complete" | "partial" | "cancelled" | "failed"
  loadedCount: number
}

interface ConversationExportData {
  conv: Conversation
  messages: ExportMessage[]
  exportBundle: ExportBundle | null
  exportPackaging: ExportLifecycleContext["packaging"]
  notifyProgress: (stage: ConversationExportStage) => void
  /** 导出目标不是当前页面的对话时，写入元数据的该对话地址；缺省取当前页面地址 */
  sourceUrl?: string
}

export interface ConversationExportOptions {
  sourceId?: string
  packaging?: ExportPackaging
  includeThoughts?: boolean
  showIndex?: boolean
  customDivider?: string
  style?: ExportStyle
}

type ConversationExportDataOptions = ConversationExportOptions

type GeminiCidMigrationResult = "migrated" | "pending_email" | "noop"

export class ConversationManager {
  public readonly siteAdapter: SiteAdapter

  // Observer state
  private observerConfig: ConversationObserverConfig | null = null
  private sidebarObserverStop: (() => void) | null = null
  private titleWatcher: any = null // DOMToolkit watcher instance
  private pollInterval: ReturnType<typeof setTimeout> | null = null
  private geminiMigrationTimer: ReturnType<typeof setTimeout> | null = null
  private geminiMigrationRetryCount = 0
  private syncTask: Promise<ConversationFullSyncResult> | null = null
  private syncAbortController: AbortController | null = null
  private syncProgress: ConversationSyncProgress | null = null
  private syncProgressListeners = new Set<() => void>()
  // 核对结果与撤销仅在当前页面保留，不把不确定的站点状态写入用户元数据。
  private syncReview: ConversationSyncReview | null = null
  private syncReviewListeners = new Set<() => void>()
  private syncReviewCheckTimer: ReturnType<typeof setInterval> | null = null
  private cleanupUndo: Conversation[] = []
  private cleanupUndoSequence = 0
  private pendingInitialSync: {
    context: string
    accountKey: string
    awaitingAccount: boolean
    resumeTimer: ReturnType<typeof setTimeout> | null
  } | null = null
  private conversationListUnsubscribe: (() => void) | null = null
  private destroyed = false

  // Settings
  private syncUnpin: boolean = false
  private syncDelete: boolean = true

  // 数据变更回调（用于通知 UI 刷新）
  private onChangeCallbacks: Array<() => void> = []
  private onExportProgressCallbacks: Array<(progress: ConversationExportProgress | null) => void> =
    []

  constructor(adapter: SiteAdapter) {
    this.siteAdapter = adapter
  }

  // ==================== Store 访问器 ====================

  private get folders(): Folder[] {
    return getFoldersStore().folders
  }

  private get storedConversations(): Record<string, Conversation> {
    return getConversationsStore().conversations
  }

  private get siteInstanceKey(): string {
    return this.siteAdapter.getSiteInstanceKey()
  }

  private getConversationStorageKey(conversationId: string): string {
    return createSiteScopedStorageKey(this.siteInstanceKey, conversationId)
  }

  private isCurrentSiteInstance(conv: Conversation): boolean {
    return resolvePersistedSiteInstanceKey(conv) === this.siteInstanceKey
  }

  private get conversations(): Record<string, Conversation> {
    return getConversationsForSiteInstance(this.storedConversations, this.siteInstanceKey)
  }

  private get lastUsedFolderId(): string {
    return this.getValidFolderId(getConversationsStore().lastUsedFolderId)
  }

  private getValidFolderId(folderId: string | null | undefined): string {
    if (!folderId) return "inbox"
    return this.folders.some((folder) => folder.id === folderId) ? folderId : "inbox"
  }

  private get tags(): Tag[] {
    return getTagsStore().tags
  }

  /**
   * 订阅数据变更事件
   * @returns 取消订阅函数
   */
  onDataChange(callback: () => void): () => void {
    this.onChangeCallbacks.push(callback)
    return () => {
      this.onChangeCallbacks = this.onChangeCallbacks.filter((cb) => cb !== callback)
    }
  }

  onExportProgress(callback: (progress: ConversationExportProgress | null) => void): () => void {
    this.onExportProgressCallbacks.push(callback)
    return () => {
      this.onExportProgressCallbacks = this.onExportProgressCallbacks.filter(
        (cb) => cb !== callback,
      )
    }
  }

  /**
   * 触发数据变更通知
   */
  notifyDataChange() {
    this.pruneSyncReview()
    this.onChangeCallbacks.forEach((cb) => cb())
  }

  private notifyExportProgress(progress: ConversationExportProgress | null) {
    this.onExportProgressCallbacks.forEach((cb) => cb(progress))
  }

  async init() {
    if (!this.siteAdapter.hasFeatureCapability("conversation-list")) return

    // 等待所有 stores hydration 完成
    await this.waitForHydration()
    if (this.destroyed) return

    // Gemini 老用户升级迁移：将旧版数字 cid 自动迁移为当前账号邮箱 cid
    const migrateResult = this.tryMigrateGeminiLegacyCidToEmail()
    if (migrateResult === "pending_email") {
      this.startGeminiMigrationRetry()
    }

    // 清理历史 ChatGPT 对话中残留的 "personal" cid，归一化为 undefined（默认个人空间）
    this.repairLegacyChatgptPersonalCid()

    // cid 取数口径变更（如 ChatGPT 从 _account 换成空间 ID）后的存量迁移
    this.repairLegacyAccountCid()

    // 修复历史数据中 folderId 指向已不存在文件夹的对话（面板只按现有文件夹渲染，
    // 这类对话会不可见）。同步的更新分支也会修复 folderId，但只覆盖本次侧边栏
    // 扫到的对话；这里在启动时兜底修复其余对话。
    this.repairOrphanedConversationFolders()
    this.repairLastUsedFolderId()

    // 检查是否刚恢复了备份数据，如果是则跳过自动同步以保持备份的干净状态
    const isRestore = await consumeRestoreFlag()
    if (this.destroyed) return

    // 首次安装或当前站点数据为空时，自动加载全部对话
    const currentSiteCount = Object.keys(this.getAllConversations()).length
    const initialSyncKey = this.getInitialSyncKey()
    const initialSyncState = getConversationsStore().initialSyncStates[initialSyncKey]
    const shouldRunInitialAutoFullSync =
      !isRestore &&
      (this.siteAdapter.getCurrentCid() === undefined ||
        (initialSyncState !== "complete" &&
          (initialSyncState === "pending" || currentSiteCount === 0)))

    const initialSync = shouldRunInitialAutoFullSync
      ? this.syncAllConversations({ initial: true })
      : null
    if (!initialSync && !isRestore) {
      const { newCount, updatedCount } = this.syncConversations(null, true)
      if (newCount > 0 || updatedCount > 0) this.notifyDataChange()
    }

    this.startSidebarObserver()
    this.subscribeConversationListSource()
    if (initialSync) await initialSync
  }

  /**
   * 订阅适配器的对话列表数据源（列表由接口快照提供的站点），更新后增量同步。
   * 基类为空操作，其他站点不会触发。
   */
  private subscribeConversationListSource() {
    if (this.conversationListUnsubscribe) return

    this.conversationListUnsubscribe = this.siteAdapter.onConversationListChange(() => {
      if (this.destroyed || this.syncTask) return
      this.schedulePendingInitialSync()
      const { newCount, updatedCount } = this.syncConversations(null, true)
      if (newCount > 0 || updatedCount > 0) {
        this.notifyDataChange()
      }
    })
  }

  /**
   * 将 ChatGPT 历史对话中残留的 "personal" cid 归一化为 undefined（默认个人空间）。
   * 幂等，避免多账号与个人空间分裂。
   */
  private repairLegacyChatgptPersonalCid(): void {
    const all = this.storedConversations
    let changed = false
    const nextConversations: Record<string, Conversation> = {}

    for (const [storageKey, conversation] of Object.entries(all)) {
      if (
        (conversation.siteId === SITE_IDS.CHATGPT ||
          conversation.siteInstanceKey === SITE_IDS.CHATGPT) &&
        (conversation.cidVersion ?? 0) < CONVERSATION_CID_VERSION &&
        conversation.cid === "personal"
      ) {
        const cleaned = { ...conversation, cidVersion: CONVERSATION_CID_VERSION }
        delete cleaned.cid
        nextConversations[storageKey] = cleaned
        changed = true
      } else {
        nextConversations[storageKey] = conversation
      }
    }

    if (changed) {
      useConversationsStore.setState({ conversations: nextConversations })
      this.notifyDataChange()
    }
  }

  /**
   * cid 取数口径变更站点的存量迁移：把仍挂着旧 cid 的对话清成 undefined。
   * 旧 cid 与新 getCurrentCid() 不匹配会被 matchesCid 过滤掉（对用户表现为数据消失）；
   * 清成 undefined 后回到「无 cid 全空间可见」，再由后续同步按当前账号渐进盖章归位。
   * 只处理旧归属版本；同步认领或已迁移的记录不再清空，旧备份仍可逐条迁移。
   */
  private repairLegacyAccountCid(): void {
    const legacyCid = this.siteAdapter.getLegacyCid?.()
    if (!legacyCid) return

    const all = this.storedConversations
    let changed = false
    const nextConversations: Record<string, Conversation> = {}

    for (const [storageKey, conversation] of Object.entries(all)) {
      if (
        this.isCurrentSiteInstance(conversation) &&
        (conversation.cidVersion ?? 0) < CONVERSATION_CID_VERSION &&
        conversation.cid === legacyCid
      ) {
        const cleaned = { ...conversation, cidVersion: CONVERSATION_CID_VERSION }
        delete cleaned.cid
        nextConversations[storageKey] = cleaned
        changed = true
      } else {
        nextConversations[storageKey] = conversation
      }
    }

    if (changed) {
      useConversationsStore.setState({ conversations: nextConversations })
      this.notifyDataChange()
    }
  }

  /**
   * 将 folderId 缺失或指向不存在文件夹的对话移回收件箱。
   * 幂等，只改动确实无效的对话，避免老用户升级后历史对话在面板里消失。
   */
  private repairOrphanedConversationFolders(): void {
    const validFolderIds = new Set(this.folders.map((folder) => folder.id))
    const all = this.storedConversations
    let changed = false
    const nextConversations: Record<string, Conversation> = {}

    for (const [storageKey, conversation] of Object.entries(all)) {
      if (conversation.folderId && validFolderIds.has(conversation.folderId)) {
        nextConversations[storageKey] = conversation
        continue
      }

      nextConversations[storageKey] = {
        ...conversation,
        folderId: "inbox",
        updatedAt: Date.now(),
      }
      changed = true
    }

    if (changed) {
      useConversationsStore.setState({ conversations: nextConversations })
      this.notifyDataChange()
    }
  }

  /**
   * 修复指向已删除文件夹的同步目标，避免新对话继续写入不可见文件夹。
   */
  private repairLastUsedFolderId(): void {
    const store = getConversationsStore()
    const persistedFolderId = store.lastUsedFolderId
    if (this.getValidFolderId(persistedFolderId) === persistedFolderId) return

    store.setLastUsedFolderId("inbox")
  }

  // Gemini 老数据迁移：数字 cid(0/1/2...) -> 当前邮箱 cid
  private tryMigrateGeminiLegacyCidToEmail(): GeminiCidMigrationResult {
    if (this.destroyed) return "noop"
    if (this.siteAdapter.getSiteId() !== SITE_IDS.GEMINI) return "noop"
    const all = this.storedConversations
    const geminiEntries = Object.entries(all).filter(([_, conv]) => this.isGeminiConversation(conv))
    if (geminiEntries.length === 0) return "noop"

    const legacyEntries = geminiEntries.filter(([_, conv]) => this.isLegacyGeminiCid(conv.cid))
    if (legacyEntries.length === 0) return "noop"

    const currentCid = this.siteAdapter.getCurrentCid?.()
    if (!this.isEmailCid(currentCid)) return "pending_email"

    // 优先迁移与当前 /u/<n> 对应的旧分桶；若不存在且仅有一个旧分桶，则迁移该分桶（跨浏览器导入场景）
    const currentUserIndex = this.getGeminiUserIndexFromPath()
    const hasCurrentIndexBucket = legacyEntries.some(
      ([_, conv]) => (conv.cid || "0") === currentUserIndex,
    )
    const hasCurrentEmailData = geminiEntries.some(([_, conv]) => conv.cid === currentCid)
    const legacyCidSet = new Set(legacyEntries.map(([_, conv]) => conv.cid || "0"))

    let sourceLegacyCid: string | null = null
    if (hasCurrentIndexBucket) {
      sourceLegacyCid = currentUserIndex
    } else if (!hasCurrentEmailData && legacyCidSet.size === 1) {
      sourceLegacyCid = Array.from(legacyCidSet)[0]
    }
    if (!sourceLegacyCid) return "noop"

    const toMigrate = legacyEntries.filter(([_, conv]) => (conv.cid || "0") === sourceLegacyCid)
    if (toMigrate.length === 0) return "noop"

    const nextConversations: Record<string, Conversation> = { ...all }
    const userPathPrefix = this.getGeminiUserPathPrefix()

    toMigrate.forEach(([storageKey, conv]) => {
      nextConversations[storageKey] = {
        ...conv,
        cid: currentCid,
        url: this.buildGeminiConversationUrl(conv.id, userPathPrefix),
      }
    })

    useConversationsStore.setState({ conversations: nextConversations })
    this.notifyDataChange()
    console.debug(
      `[ConversationManager] Gemini legacy cid migrated: ${sourceLegacyCid} -> ${currentCid}, updated ${toMigrate.length} conversations.`,
    )
    return "migrated"
  }

  private startGeminiMigrationRetry() {
    if (this.siteAdapter.getSiteId() !== SITE_IDS.GEMINI) return
    if (this.geminiMigrationTimer) return

    const maxRetries = 120 // 约 3 分钟，覆盖页面延迟渲染场景
    this.geminiMigrationRetryCount = 0

    this.geminiMigrationTimer = setInterval(() => {
      if (this.destroyed) {
        this.stopGeminiMigrationRetry()
        return
      }
      const result = this.tryMigrateGeminiLegacyCidToEmail()
      this.geminiMigrationRetryCount += 1

      if (result !== "pending_email" || this.geminiMigrationRetryCount >= maxRetries) {
        this.stopGeminiMigrationRetry()
      }
    }, 1500)
  }

  private stopGeminiMigrationRetry() {
    if (this.geminiMigrationTimer) {
      clearInterval(this.geminiMigrationTimer)
      this.geminiMigrationTimer = null
    }
    this.geminiMigrationRetryCount = 0
  }

  private isEmailCid(cid: string | null | undefined): cid is string {
    return typeof cid === "string" && cid.includes("@")
  }

  private isLegacyGeminiCid(cid: string | undefined): boolean {
    if (!cid) return true
    return /^\d+$/.test(cid)
  }

  private getGeminiUserIndexFromPath(): string {
    const match = window.location.pathname.match(/^\/u\/(\d+)(?:\/|$)/)
    return match ? match[1] : "0"
  }

  private getGeminiUserPathPrefix(): string {
    const match = window.location.pathname.match(/^\/u\/(\d+)(?:\/|$)/)
    return match ? `/u/${match[1]}` : ""
  }

  private isGeminiConversation(conv: Conversation): boolean {
    if (conv.siteId === SITE_IDS.GEMINI) return true
    if (conv.siteId && conv.siteId !== SITE_IDS.GEMINI) return false
    return typeof conv.url === "string" && conv.url.includes("gemini.google.com")
  }

  private buildGeminiConversationUrl(id: string, userPathPrefix: string): string {
    return `https://gemini.google.com${userPathPrefix}/app/${id}`
  }

  private async waitForHydration() {
    const stores = [useFoldersStore, useTagsStore, useConversationsStore]

    await Promise.all(
      stores.map(
        (store) =>
          new Promise<void>((resolve) => {
            if (store.getState()._hasHydrated) {
              resolve()
              return
            }
            const unsubscribe = store.subscribe((state) => {
              if (state._hasHydrated) {
                unsubscribe()
                resolve()
              }
            })
          }),
      ),
    )
  }

  private getInitialSyncKey(): string {
    return JSON.stringify([this.siteInstanceKey, this.siteAdapter.getCurrentCid() || ""])
  }

  getSyncProgress = (): ConversationSyncProgress | null => this.syncProgress

  subscribeSyncProgress = (listener: () => void): (() => void) => {
    this.syncProgressListeners.add(listener)
    return () => this.syncProgressListeners.delete(listener)
  }

  private setSyncProgress(progress: ConversationSyncProgress | null): void {
    this.syncProgress = progress
    this.syncProgressListeners.forEach((listener) => listener())
  }

  getSyncReview = (): ConversationSyncReview | null => {
    if (this.syncReview?.context !== this.siteAdapter.getConversationSyncContext()) return null
    return this.syncReview
  }

  subscribeSyncReview = (listener: () => void): (() => void) => {
    this.syncReviewListeners.add(listener)
    const checkContext = () => this.pruneSyncReview()
    const events = [EVENT_PAGE_URL_CHANGE, "popstate", "hashchange"]
    events.forEach((event) => window.addEventListener(event, checkContext))
    this.syncSyncReviewContextTimer()
    return () => {
      this.syncReviewListeners.delete(listener)
      events.forEach((event) => window.removeEventListener(event, checkContext))
      this.syncSyncReviewContextTimer()
    }
  }

  private syncSyncReviewContextTimer(): void {
    // 仅在存在真实待核对/待撤销条目且有订阅者时运行 1s 上下文检查，
    // 避免手动同步 0 缺失（syncReview 非空但 missingIds/undoCount 均为 0）后永久空转轮询
    const shouldRun =
      Boolean(
        this.syncReview && (this.syncReview.missingIds.length > 0 || this.syncReview.undoCount > 0),
      ) && this.syncReviewListeners.size > 0
    if (shouldRun && !this.syncReviewCheckTimer) {
      this.syncReviewCheckTimer = setInterval(() => this.pruneSyncReview(), 1000)
    } else if (!shouldRun && this.syncReviewCheckTimer) {
      clearInterval(this.syncReviewCheckTimer)
      this.syncReviewCheckTimer = null
    }
  }

  private setSyncReview(review: ConversationSyncReview | null): void {
    this.syncReview = review
    this.syncSyncReviewContextTimer()
    this.syncReviewListeners.forEach((listener) => listener())
  }

  private pruneSyncReview(observedIds: Set<string> = new Set()): void {
    const review = this.syncReview
    if (!review) return
    if (review.context !== this.siteAdapter.getConversationSyncContext()) {
      this.cleanupUndo = []
      this.setSyncReview(null)
      return
    }
    const conversations = this.getAllConversations()
    const missingIds = review.missingIds.filter((id) => conversations[id] && !observedIds.has(id))
    if (missingIds.length !== review.missingIds.length) {
      this.setSyncReview({ ...review, missingIds })
    }
  }

  dismissSyncReview = (): void => {
    const review = this.getSyncReview()
    if (review) this.setSyncReview({ ...review, dismissed: true })
  }

  /** 清理核对中选定的本地记录，绝不走站点删除路径。 */
  removeMissingConversations(ids: string[], context: string): number {
    this.pruneSyncReview(new Set(this.siteAdapter.getConversationList().map((item) => item.id)))
    const review = this.getSyncReview()
    if (!review || review.context !== context || this.syncTask || this.destroyed) return 0
    const candidates = new Set(review.missingIds)
    const conversations = this.getAllConversations()
    const targets = Array.from(new Set(ids))
      .filter((id) => candidates.has(id) && conversations[id])
      .map((id) => conversations[id])
    if (targets.length === 0) return 0

    // 多次清理合并为一个可撤销批次，避免第二次操作丢掉第一次的元数据。
    this.cleanupUndo = Array.from(
      new Map([...this.cleanupUndo, ...targets].map((conv) => [conv.id, conv])).values(),
    )
    getConversationsStore().applyConversationChanges({
      deleteIds: targets.map((conv) => this.getConversationStorageKey(conv.id)),
    })
    const removedIds = new Set(targets.map((conv) => conv.id))
    this.setSyncReview({
      ...review,
      missingIds: review.missingIds.filter((id) => !removedIds.has(id)),
      undoCount: this.cleanupUndo.length,
      undoRevision: ++this.cleanupUndoSequence,
    })
    this.notifyDataChange()
    return targets.length
  }

  expireCleanupUndo(context: string, revision: number): void {
    const review = this.getSyncReview()
    if (!review || review.context !== context || review.undoRevision !== revision) return
    this.cleanupUndo = []
    this.setSyncReview({ ...review, undoCount: 0 })
  }

  undoMissingConversationCleanup = (): number => {
    const review = this.getSyncReview()
    if (!review || this.syncTask || this.destroyed || this.cleanupUndo.length === 0) return 0
    const conversations = this.getAllConversations()
    const folderIds = new Set(this.folders.map((folder) => folder.id))
    const tagIds = new Set(this.tags.map((tag) => tag.id))
    const restored = this.cleanupUndo.map((conv) => ({
      ...conv,
      // 重新被同步到的记录保留站点最新标题/链接，恢复用户整理的元数据。
      title: conversations[conv.id]?.title ?? conv.title,
      url: conversations[conv.id]?.url ?? conv.url,
      folderId: folderIds.has(conv.folderId) ? conv.folderId : "inbox",
      tagIds: conv.tagIds?.filter((id) => tagIds.has(id)),
      updatedAt: Date.now(),
    }))
    getConversationsStore().applyConversationChanges({ upserts: restored })
    this.cleanupUndo = []
    this.setSyncReview({ ...review, undoCount: 0 })
    this.notifyDataChange()
    return restored.length
  }

  cancelSync = (): void => {
    const pendingAccountKey = this.pendingInitialSync?.accountKey
    const pendingAwaitingAccount = this.pendingInitialSync?.awaitingAccount ?? false
    this.clearPendingInitialSync()
    if (this.syncProgress) this.setSyncProgress({ ...this.syncProgress, stage: "stopping" })
    this.syncAbortController?.abort(CONVERSATION_SYNC_CANCELLED_BY_USER)
    // 无活动任务但仍在等待晚就绪侧栏/账号时，直接终结持久化 pending
    if (!this.syncTask && pendingAccountKey) {
      const store = getConversationsStore()
      // 账号身份未就绪时 pendingAccountKey 是空 cid 占位键：清理占位即可，避免留下脏终态键
      if (pendingAwaitingAccount || this.siteAdapter.getCurrentCid() === undefined) {
        store.setInitialSyncState(pendingAccountKey, null)
      } else {
        store.setInitialSyncState(pendingAccountKey, "complete")
      }
    }
  }

  syncAllConversations(
    options: { initial?: boolean; targetFolderId?: string } = {},
  ): Promise<ConversationFullSyncResult> {
    if (this.destroyed) {
      return Promise.resolve({ status: "cancelled", loadedCount: 0, newCount: 0, updatedCount: 0 })
    }
    if (this.syncTask) return this.syncTask

    if (options.initial) {
      const accountKey = this.getInitialSyncKey()
      if (this.pendingInitialSync) {
        this.movePendingInitialSyncState(this.pendingInitialSync.accountKey, accountKey)
        this.pendingInitialSync.accountKey = accountKey
      }
      if (!this.pendingInitialSync) {
        this.pendingInitialSync = {
          context: this.siteAdapter.getConversationSyncContext(),
          accountKey,
          awaitingAccount: this.siteAdapter.getCurrentCid() === undefined,
          resumeTimer: null,
        }
        getConversationsStore().setInitialSyncState(accountKey, "pending")
      }
    } else {
      this.clearPendingInitialSync()
    }

    const controller = new AbortController()
    this.syncAbortController = controller
    this.syncTask = Promise.resolve()
      .then(() => this.performFullSync(options, controller))
      .finally(() => {
        this.syncTask = null
        this.syncAbortController = null
        this.setSyncProgress(null)
        this.schedulePendingInitialSync()
      })
    this.setSyncProgress({
      initial: options.initial ?? false,
      stage: "loading",
      loadedCount: 0,
      showNotice: !options.initial,
    })
    return this.syncTask
  }

  private clearPendingInitialSync(): void {
    if (this.pendingInitialSync?.resumeTimer) {
      clearTimeout(this.pendingInitialSync.resumeTimer)
    }
    this.pendingInitialSync = null
  }

  private movePendingInitialSyncState(previousKey: string, accountKey: string): void {
    if (previousKey === accountKey) return
    const store = getConversationsStore()
    if (store.initialSyncStates[previousKey] !== "pending") return
    store.setInitialSyncState(previousKey, null)
    if (store.initialSyncStates[accountKey] !== "complete") {
      store.setInitialSyncState(accountKey, "pending")
    }
  }

  private schedulePendingInitialSync(): void {
    const pending = this.pendingInitialSync
    if (!pending || this.destroyed || this.syncTask) return
    if (pending.awaitingAccount && this.siteAdapter.getCurrentCid() === undefined) {
      if (pending.resumeTimer === null) {
        pending.resumeTimer = setTimeout(() => {
          pending.resumeTimer = null
          this.schedulePendingInitialSync()
        }, 1000)
      }
      return
    }
    const accountResolved = pending.awaitingAccount
    if (accountResolved && pending.resumeTimer !== null) {
      clearTimeout(pending.resumeTimer)
      pending.resumeTimer = null
    }
    const context = this.siteAdapter.getConversationSyncContext()
    if (pending.context !== context && !accountResolved) {
      this.clearPendingInitialSync()
      return
    }
    const accountKey = this.getInitialSyncKey()
    const store = getConversationsStore()
    this.movePendingInitialSyncState(pending.accountKey, accountKey)
    pending.accountKey = accountKey
    pending.context = context
    pending.awaitingAccount = false
    if (store.initialSyncStates[accountKey] === "complete") {
      this.clearPendingInitialSync()
      this.notifyDataChange()
      return
    }
    if (pending.resumeTimer !== null) return
    if (!accountResolved && !this.siteAdapter.getConversationList().some((item) => item.id)) return
    store.setInitialSyncState(accountKey, "pending")
    pending.resumeTimer = setTimeout(() => {
      pending.resumeTimer = null
      if (this.pendingInitialSync !== pending || this.destroyed || this.syncTask) return
      if (pending.context !== this.siteAdapter.getConversationSyncContext()) {
        this.clearPendingInitialSync()
        return
      }
      void this.syncAllConversations({ initial: true })
    }, 200)
  }

  private async performFullSync(
    options: { initial?: boolean; targetFolderId?: string },
    controller: AbortController,
  ): Promise<ConversationFullSyncResult> {
    const initial = options.initial ?? false
    let original: Record<string, Conversation> = {}
    const collected = new Map<string, ConversationInfo>()
    const scrollPositions = new Map<Element, number>()
    let navigationHref = window.location.href
    let expectedNavigationHref: string | null = null
    let syncContext = this.siteAdapter.getConversationSyncContext()
    let accountKey = this.getInitialSyncKey()
    let userTookControl = false
    let timedOut = false
    let noticeTimer: ReturnType<typeof setTimeout> | null = null
    let status: ConversationFullSyncResult["status"] = "partial"
    const targetFolderId = options.targetFolderId ?? null
    const initialLastUsedFolderId = getConversationsStore().lastUsedFolderId
    let syncedLastUsedFolder = false

    const hasNavigationChanged = () => {
      const href = window.location.href
      if (href === expectedNavigationHref) {
        navigationHref = href
        expectedNavigationHref = null
      }
      return href !== navigationHref
    }
    const onNavigationChange = () => {
      if (!hasNavigationChanged()) return
      userTookControl = true
      this.clearPendingInitialSync()
      controller.abort()
    }
    const navigationEvents = [EVENT_PAGE_URL_CHANGE, "popstate", "hashchange"]
    navigationEvents.forEach((event) => window.addEventListener(event, onNavigationChange))

    const rememberPosition = () => {
      const container = this.siteAdapter.getSidebarScrollContainer()
      if (container && !scrollPositions.has(container)) {
        scrollPositions.set(container, container.scrollTop)
      }
    }
    const onUserInteraction = (event: Event) => {
      if (!event.isTrusted || !(event.target instanceof Node)) return
      const container = this.siteAdapter.getSidebarScrollContainer()
      if (!container?.contains(event.target)) return
      userTookControl = true
      this.clearPendingInitialSync()
      controller.abort()
    }
    const events = ["wheel", "touchstart", "pointerdown", "keydown"]
    events.forEach((event) => document.addEventListener(event, onUserInteraction, true))
    const timeout = setTimeout(() => {
      timedOut = true
      controller.abort()
    }, 120000)

    const updateProgress = (stage: ConversationSyncProgress["stage"]) => {
      this.setSyncProgress({
        initial,
        stage,
        loadedCount: collected.size,
        showNotice: this.syncProgress?.showNotice ?? false,
      })
    }

    // 同步当前上下文内发生身份升格（如 Gemini 从数字 cid 迁到邮箱）时的 accountKey 与已落盘记录
    const syncUpgradedAccountKey = () => {
      if (this.siteAdapter.getConversationSyncContext() !== syncContext) return
      const currentKey = this.getInitialSyncKey()
      if (currentKey !== accountKey) {
        this.movePendingInitialSyncState(accountKey, currentKey)
        accountKey = currentKey
      }
      // 首批数字 cid 已落盘但独立迁移定时器尚未跑过时，当场补迁，避免直接停止后遗留旧数字 cid
      if (
        this.siteAdapter.getSiteId() === SITE_IDS.GEMINI &&
        this.isEmailCid(this.siteAdapter.getCurrentCid())
      ) {
        this.tryMigrateGeminiLegacyCidToEmail()
      }
    }

    // 增量合并暂存：适配器 onProgress 多为累积快照，这里只把新增/变更项合入 store，
    // 按 id 覆盖保留最新值，避免每批重复比对与全量写盘
    const pendingItems = new Map<string, ConversationInfo>()
    let lastFlushAt = 0
    let hasFlushError = false
    const flushPendingItems = (force = false) => {
      if (pendingItems.size === 0) return
      if (!force && Date.now() - lastFlushAt < CONVERSATION_SYNC_FLUSH_INTERVAL_MS) return
      syncUpgradedAccountKey()
      const currentCid = this.siteAdapter.getCurrentCid()
      const shouldUpgradeGeminiCid =
        this.siteAdapter.getSiteId() === SITE_IDS.GEMINI &&
        this.siteAdapter.getConversationSyncContext() === syncContext &&
        this.isEmailCid(currentCid)
      const items = Array.from(pendingItems.values(), (item) =>
        shouldUpgradeGeminiCid && this.isLegacyGeminiCid(item.cid)
          ? { ...item, cid: currentCid }
          : item,
      )
      pendingItems.clear()
      lastFlushAt = Date.now()
      // 仅在尚未同步过默认文件夹且用户中途未手动改选偏好时落盘 targetFolderId，避免尾批把新偏好覆盖回旧值
      const persistLastUsedFolder =
        targetFolderId !== null &&
        !syncedLastUsedFolder &&
        getConversationsStore().lastUsedFolderId === initialLastUsedFolderId
      try {
        const changes = this.syncConversations(targetFolderId, true, {
          items,
          persistLastUsedFolder,
        })
        if (persistLastUsedFolder) syncedLastUsedFolder = true
        if (!this.destroyed && (changes.newCount > 0 || changes.updatedCount > 0)) {
          this.notifyDataChange()
        }
      } catch (error) {
        hasFlushError = true
        throw error
      }
    }
    const flushPendingItemsSafely = (): void => {
      try {
        flushPendingItems(true)
      } catch (error) {
        console.warn("[ConversationManager] Failed to persist remaining sync batches:", error)
      }
    }

    const collect = (items: ConversationInfo[]) => {
      controller.signal.throwIfAborted()
      if (hasNavigationChanged() || this.siteAdapter.getConversationSyncContext() !== syncContext) {
        userTookControl = true
        this.clearPendingInitialSync()
        controller.abort()
        controller.signal.throwIfAborted()
      }
      syncUpgradedAccountKey()
      if (initial && !getConversationsStore().initialSyncStates[accountKey]) {
        getConversationsStore().setInitialSyncState(accountKey, "pending")
      }
      rememberPosition()
      const currentCid = this.siteAdapter.getCurrentCid()
      let hasNewOrChanged = false
      items.forEach((item) => {
        if (!item.id) return
        // 丢弃与当前账号冲突的残留缓存条目（如适配器切号失败透出的旧快照），避免跨号写入或误判已读到数据
        if (currentCid && item.cid && item.cid !== currentCid) return
        const previous = collected.get(item.id)
        if (
          previous &&
          previous.title === item.title &&
          previous.url === item.url &&
          previous.isPinned === item.isPinned &&
          previous.cid === item.cid
        ) {
          return
        }
        collected.set(item.id, item)
        pendingItems.set(item.id, item)
        hasNewOrChanged = true
      })
      if (hasNewOrChanged) {
        flushPendingItems()
        updateProgress("loading")
      }
    }

    // 首次自动同步未完整完成时的持久化收敛（手动同步不改动 initialSyncStates；销毁保留原状态供下次恢复）
    const settleInitialSyncState = () => {
      if (!initial || this.destroyed) return
      syncUpgradedAccountKey()
      const store = getConversationsStore()
      const accountReady = this.siteAdapter.getCurrentCid() !== undefined
      const cancelledByUser = controller.signal.reason === CONVERSATION_SYNC_CANCELLED_BY_USER

      if (!accountReady) {
        // 账号身份未就绪时 accountKey 为空 cid 占位键：显式停止只清理占位 pending，不写脏终态键
        if (cancelledByUser) {
          this.clearPendingInitialSync()
          store.setInitialSyncState(accountKey, null)
        }
        return
      }

      // 显式停止尊重用户终止（无论是否已读到数据）；
      // 导航/交互接管、超时、部分完成或失败仅在已成功落盘有效对话后终结，避免写盘失败或未读到数据时漏同步
      if (cancelledByUser || (!hasFlushError && collected.size > 0)) {
        this.clearPendingInitialSync()
        store.setInitialSyncState(accountKey, "complete")
      }
    }

    try {
      if (this.destroyed) controller.abort()
      controller.signal.throwIfAborted()
      const readyDeadline =
        Date.now() +
        (initial ? CONVERSATION_FULL_SYNC_READY_TIMEOUT_MS : CONVERSATION_LIST_READY_TIMEOUT_MS)
      // 身份未就绪时不读取列表，避免把初始化延迟当成切号，也不接收未知归属的响应。
      while (this.siteAdapter.getCurrentCid() === undefined) {
        if (Date.now() >= readyDeadline) {
          timedOut = true
          controller.abort(new Error("Conversation account identity is not ready"))
          controller.signal.throwIfAborted()
        }
        await waitForConversationLoad(200, controller.signal)
      }
      controller.signal.throwIfAborted()
      syncContext = this.siteAdapter.getConversationSyncContext()
      const readyAccountKey = this.getInitialSyncKey()
      if (initial) {
        this.movePendingInitialSyncState(accountKey, readyAccountKey)
        if (this.pendingInitialSync) {
          this.pendingInitialSync.context = syncContext
          this.pendingInitialSync.accountKey = readyAccountKey
          this.pendingInitialSync.awaitingAccount = false
        }
      }
      accountKey = readyAccountKey
      original = this.getAllConversations()
      if (initial && getConversationsStore().initialSyncStates[accountKey] === "complete") {
        this.clearPendingInitialSync()
        const items = this.siteAdapter.getConversationList()
        const changes = this.syncConversations(null, true, { items })
        // 身份就绪会改变可见对话范围，即使记录未变化也需要刷新消费者。
        this.notifyDataChange()
        return { status: "complete", loadedCount: items.length, ...changes }
      }
      rememberPosition()
      const complete = await this.siteAdapter.loadAllConversations({
        signal: controller.signal,
        // 手动同步用适配器默认就绪等待；首次同步放宽，慢渲染侧栏由 pending 重试兜底
        readyTimeoutMs: initial ? CONVERSATION_FULL_SYNC_READY_TIMEOUT_MS : undefined,
        onNavigation: (url) => {
          onNavigationChange()
          controller.signal.throwIfAborted()
          expectedNavigationHref = new URL(url, window.location.href).href
        },
        onProgress: (items) => {
          collect(items)
          if (collected.size > 0) this.clearPendingInitialSync()
          if (initial && collected.size > 0 && noticeTimer === null) {
            // Some adapters report their first batch at completion. Avoid flashing the notice.
            noticeTimer = setTimeout(() => {
              const progress = this.syncProgress
              if (progress?.stage === "loading" && !controller.signal.aborted) {
                this.setSyncProgress({ ...progress, showNotice: true })
              }
            }, INITIAL_SYNC_NOTICE_DELAY_MS)
          }
        },
      })
      collect(this.siteAdapter.getConversationList())
      if (this.destroyed) {
        controller.abort()
        controller.signal.throwIfAborted()
      }
      // 空账号收尾：容器已就绪但列表为空时按完成处理。
      // 晚到的对话由观察者/接口订阅增量补入，避免空账号每次打开都重试全量同步
      const syncComplete = complete || (initial && this.isConversationListDefinitelyEmpty())
      updateProgress("saving")
      flushPendingItems(true)
      if (syncComplete && !initial && collected.size > 0) {
        const previous = this.getSyncReview()
        const current = this.getAllConversations()
        const missingIds = Object.keys(original).filter((id) => !collected.has(id) && current[id])
        const previousIds = new Set(previous?.missingIds)
        this.setSyncReview({
          context: syncContext,
          missingIds,
          dismissed: Boolean(previous?.dismissed) && missingIds.every((id) => previousIds.has(id)),
          undoCount: previous?.undoCount ?? 0,
          undoRevision: this.cleanupUndoSequence,
        })
      }
      this.notifyDataChange()
      if (syncComplete) {
        this.clearPendingInitialSync()
        getConversationsStore().setInitialSyncState(accountKey, "complete")
        status = "complete"
      } else {
        settleInitialSyncState()
      }
    } catch (error) {
      if (controller.signal.aborted) {
        if (!timedOut) this.clearPendingInitialSync()
        status = timedOut ? "partial" : "cancelled"
      } else {
        this.clearPendingInitialSync()
        status = "failed"
        console.warn("[ConversationManager] Full conversation sync failed:", error)
      }
      // 先把缓冲尾批安全落盘，再写持久化终态，避免先落盘 complete 后写数据失败或顺序倒挂
      flushPendingItemsSafely()
      settleInitialSyncState()
    } finally {
      clearTimeout(timeout)
      if (noticeTimer !== null) clearTimeout(noticeTimer)
      navigationEvents.forEach((event) => window.removeEventListener(event, onNavigationChange))
      events.forEach((event) => document.removeEventListener(event, onUserInteraction, true))
      if (
        !userTookControl &&
        controller.signal.reason !== CONVERSATION_SYNC_CANCELLED_BY_USER &&
        !this.destroyed &&
        !hasNavigationChanged() &&
        this.siteAdapter.getConversationSyncContext() === syncContext &&
        this.getInitialSyncKey() === accountKey
      ) {
        const container = this.siteAdapter.getSidebarScrollContainer()
        if (container?.isConnected && scrollPositions.size > 0) {
          container.scrollTop = initial
            ? 0
            : scrollPositions.get(container) ?? scrollPositions.values().next().value ?? 0
        }
      }
      // 兜底处理非 catch 退出路径残留的未写批次；catch/正常结束路径此时 pendingItems 已空
      flushPendingItemsSafely()
    }

    const current = this.getAllConversations()
    const result: ConversationFullSyncResult = {
      status,
      loadedCount: collected.size,
      newCount: Array.from(collected.keys()).filter((id) => !original[id] && current[id]).length,
      updatedCount: Array.from(collected.keys()).filter(
        (id) => original[id] && current[id] && original[id] !== current[id],
      ).length,
    }
    const shouldShowResult = initial ? result.loadedCount > 0 : status !== "complete"
    if (!this.destroyed && shouldShowResult) {
      const messageKey = {
        complete: "conversationsInitialSyncComplete",
        partial: "conversationsSyncPartial",
        cancelled: "conversationsSyncCancelled",
        failed: "conversationsSyncFailed",
      }[status]
      showToast(t(messageKey, { count: String(result.loadedCount) }), 4000)
    }
    return result
  }

  /**
   * 判定列表为"确定为空"（而非尚未渲染）：滚动容器已挂载但没有任何对话。
   * 仅用于初始同步的空账号收尾；手动同步保持严格，避免把未加载当成完整结果
   */
  private isConversationListDefinitelyEmpty(): boolean {
    if (this.siteAdapter.getConversationList().some((item) => item.id)) return false
    return this.siteAdapter.getSidebarScrollContainer() !== null
  }

  destroy() {
    this.destroyed = true
    this.clearPendingInitialSync()
    if (this.syncProgress) this.setSyncProgress({ ...this.syncProgress, stage: "stopping" })
    // 销毁不走 CONVERSATION_SYNC_CANCELLED_BY_USER，避免把中断误标为用户主动停止而终结 store pending
    this.syncAbortController?.abort()
    this.stopGeminiMigrationRetry()
    this.stopSidebarObserver()
    this.conversationListUnsubscribe?.()
    this.conversationListUnsubscribe = null
    this.cleanupUndo = []
    this.setSyncReview(null)
    if (this.syncReviewCheckTimer) {
      clearInterval(this.syncReviewCheckTimer)
      this.syncReviewCheckTimer = null
    }
  }

  updateSettings(settings: { syncUnpin: boolean; syncDelete?: boolean }) {
    this.syncUnpin = settings.syncUnpin
    if (typeof settings.syncDelete === "boolean") {
      this.syncDelete = settings.syncDelete
    }
  }

  // ================= Observer Logic =================

  startSidebarObserver() {
    if (this.sidebarObserverStop) return

    const config = this.siteAdapter.getConversationObserverConfig()
    if (!config) {
      return
    }

    this.observerConfig = config

    const startObserverRetry = (retryCount = 0) => {
      if (this.destroyed) return
      const maxRetries = 5
      const retryDelay = 1000

      const sidebarContainer = this.siteAdapter.getConversationObserverContainer() || document

      if (config.shadow && retryCount < maxRetries) {
        const foundContainer = this.siteAdapter.getConversationObserverContainer()
        if (!foundContainer) {
          setTimeout(() => startObserverRetry(retryCount + 1), retryDelay)
          return
        }
      }
      // DOMToolkit.each returns a stop function
      this.sidebarObserverStop = DOMToolkit.each(
        config.selector,
        (el, isNew) => {
          this.handleObservedElement(el, isNew, config)
        },
        { parent: this.pendingInitialSync ? document : sidebarContainer, shadow: config.shadow },
      )
    }

    startObserverRetry()

    if (config.shadow) {
      this.startPolling()
    }
  }

  stopSidebarObserver() {
    if (this.sidebarObserverStop) {
      this.sidebarObserverStop()
      this.sidebarObserverStop = null
    }

    if (this.titleWatcher) {
      if (typeof this.titleWatcher.stop === "function") {
        this.titleWatcher.stop()
      }
      this.titleWatcher = null
    }
    this.stopPolling()
  }

  private buildObservedConversation(info: ConversationInfo): Conversation {
    const now = Date.now()
    return {
      id: info.id,
      siteId: this.siteAdapter.getSiteId(),
      siteInstanceKey: this.siteInstanceKey,
      cid: info.cid,
      cidVersion: info.cid !== undefined ? CONVERSATION_CID_VERSION : undefined,
      title: info.title,
      url: info.url,
      folderId: this.lastUsedFolderId,
      pinned: info.isPinned || false,
      createdAt: now,
      updatedAt: now,
    }
  }

  private handleObservedElement(el: Element, isNew: boolean, config: ConversationObserverConfig) {
    const tryAdd = (retries = 5) => {
      if (this.destroyed) return
      const info = config.extractInfo(el)

      if (info?.id) {
        this.schedulePendingInitialSync()
        this.updateConversationFromObservation(info, isNew)
        this.monitorConversationTitle(el as HTMLElement, info.id)
      } else if (retries > 0) {
        setTimeout(() => tryAdd(retries - 1), 500)
      }
    }
    tryAdd()
  }

  private updateConversationFromObservation(info: ConversationInfo, isNew: boolean) {
    if (this.destroyed || this.syncTask || this.siteAdapter.getCurrentCid() === undefined) return
    this.pruneSyncReview(new Set([info.id]))
    const existing = this.conversations[info.id]

    if (isNew && !existing) {
      getConversationsStore().addConversation(this.buildObservedConversation(info))
      this.notifyDataChange()
    } else if (existing) {
      // 更新现有对话
      let needsUpdate = false
      const updates: Partial<Conversation> = {}

      if (existing.siteInstanceKey !== this.siteInstanceKey) {
        updates.siteInstanceKey = this.siteInstanceKey
        needsUpdate = true
      }

      if (info.title && info.title !== existing.title) {
        updates.title = info.title
        needsUpdate = true
      }

      if (info.url && info.url !== existing.url) {
        updates.url = info.url
        needsUpdate = true
      }

      if (
        info.cid !== undefined &&
        (info.cid !== existing.cid || (existing.cidVersion ?? 0) < CONVERSATION_CID_VERSION)
      ) {
        updates.cid = info.cid
        updates.cidVersion = CONVERSATION_CID_VERSION
        needsUpdate = true
      }

      if (info.isPinned !== undefined && info.isPinned !== existing.pinned) {
        if (info.isPinned) {
          updates.pinned = true
          needsUpdate = true
        } else if (!info.isPinned && this.syncUnpin) {
          updates.pinned = false
          needsUpdate = true
        }
      }

      if (needsUpdate) {
        getConversationsStore().updateConversation(this.getConversationStorageKey(info.id), updates)
        this.notifyDataChange()
      }
    }
  }

  private startPolling() {
    if (this.pollInterval) return
    this.pollInterval = setInterval(() => {
      if (
        this.destroyed ||
        this.syncTask ||
        !this.observerConfig ||
        this.siteAdapter.getCurrentCid() === undefined
      ) {
        return
      }
      this.schedulePendingInitialSync()
      const config = this.observerConfig
      const elements = DOMToolkit.query(config.selector, {
        all: true,
        shadow: config.shadow,
      }) as Element[]

      if (Array.isArray(elements)) {
        const upserts: Conversation[] = []
        const updates: Array<{ id: string; updates: Partial<Conversation> }> = []
        const seenIds = new Set<string>()
        const newIds = new Set<string>()
        const snapshot = this.conversations

        elements.forEach((el) => {
          const info = config.extractInfo(el)
          if (!info?.id || seenIds.has(info.id)) return
          seenIds.add(info.id)

          const existing = snapshot[info.id]
          if (!existing) {
            newIds.add(info.id)
            upserts.push(this.buildObservedConversation(info))
            this.monitorConversationTitle(el as HTMLElement, info.id)
          } else if (info.title && info.title !== existing.title) {
            updates.push({
              id: this.getConversationStorageKey(info.id),
              updates: { title: info.title },
            })
          }
        })

        if (newIds.size > 0) {
          this.pruneSyncReview(newIds)
        }

        if (upserts.length > 0 || updates.length > 0) {
          getConversationsStore().applyConversationChanges({ upserts, updates })
          this.notifyDataChange()
        }
      }
    }, 3000)
  }

  private stopPolling() {
    if (this.pollInterval) {
      clearInterval(this.pollInterval)
      this.pollInterval = null
    }
  }

  private monitorConversationTitle(el: HTMLElement, id: string) {
    if (el.dataset.ghTitleObserver) return
    el.dataset.ghTitleObserver = "true"

    if (!this.titleWatcher) {
      const container = this.siteAdapter.getConversationObserverContainer() || document.body
      this.titleWatcher = DOMToolkit.watchMultiple(container as Node, {
        debounce: 500,
      })
    }

    this.titleWatcher.add(el, () => {
      if (this.destroyed || this.syncTask || this.siteAdapter.getCurrentCid() === undefined) {
        return
      }
      const config = this.observerConfig
      if (!config) return

      const currentInfo = config.extractInfo(el)
      const currentId = currentInfo?.id

      if (!currentId || currentId !== id) return

      const existing = this.conversations[id]
      if (!existing) return

      let needsUpdate = false
      const updates: Partial<Conversation> = {}

      if (currentInfo.title && currentInfo.title !== existing.title) {
        updates.title = currentInfo.title
        needsUpdate = true
      }

      if (currentInfo.isPinned !== undefined && currentInfo.isPinned !== existing.pinned) {
        if (currentInfo.isPinned) {
          updates.pinned = true
          needsUpdate = true
        } else if (!currentInfo.isPinned && this.syncUnpin) {
          updates.pinned = false
          needsUpdate = true
        }
      }

      if (needsUpdate) {
        getConversationsStore().updateConversation(this.getConversationStorageKey(id), updates)
        this.notifyDataChange()
      }
    })
  }

  // ================= Folder Operations =================

  getFolders() {
    return this.folders
  }

  /** 当前站点实例 key，用于跨站点场景（如全局搜索）区分站内/站外对话 */
  getSiteInstanceKey(): string {
    return this.siteInstanceKey
  }

  getConversations(folderId?: string) {
    let result = Object.values(this.getAllConversations())

    if (folderId) {
      result = result.filter((c) => c.folderId === folderId)
    }
    return result
  }

  createFolder(name: string, icon: string) {
    return getFoldersStore().addFolder(name, icon)
  }

  updateFolder(id: string, updates: Partial<Folder>) {
    getFoldersStore().updateFolder(id, updates)
  }

  deleteFolder(id: string) {
    if (id === "inbox") return // 禁止删除 inbox
    const wasSyncTarget = getConversationsStore().lastUsedFolderId === id

    // 将对话移动到 inbox
    getConversationsStore().moveConversationsToInbox(id)

    getFoldersStore().deleteFolder(id)

    if (wasSyncTarget) {
      this.setLastUsedFolder("inbox")
    }
  }

  moveFolder(id: string, direction: "up" | "down") {
    getFoldersStore().moveFolder(id, direction)
  }

  reorderFolders(orderedIds: string[]) {
    getFoldersStore().reorderFolders(orderedIds)
  }

  // ================= Conversation Operations =================

  async deleteConversation(id: string): Promise<ConversationDeleteResult> {
    const result = await this.deleteConversations([id])
    if (result.results.length > 0) {
      return result.results[0]
    }
    return {
      id,
      localDeleted: false,
      remoteEnabled: this.syncDelete,
      remoteAttempted: false,
      remoteSuccess: false,
      remoteMethod: "none",
      reason: "not_found",
    }
  }

  async deleteConversations(ids: string[]): Promise<ConversationBatchDeleteResult> {
    const uniqueIds = Array.from(new Set(ids.filter(Boolean)))
    if (uniqueIds.length === 0 || this.destroyed) {
      return {
        total: 0,
        localDeletedCount: 0,
        remoteAttemptedCount: 0,
        remoteSuccessCount: 0,
        remoteFailedCount: 0,
        failedIds: [],
        results: [],
      }
    }

    const targets = uniqueIds
      .map((id): ConversationDeleteTarget | null => {
        const conv = this.conversations[id]
        if (!conv) return null
        if (!this.isCurrentSiteInstance(conv)) return null
        return {
          id: conv.id,
          title: conv.title,
          url: conv.url,
        }
      })
      .filter((target): target is ConversationDeleteTarget => Boolean(target))

    const remoteResultMap = new Map<string, SiteDeleteConversationResult>()

    if (this.syncDelete && targets.length > 0) {
      try {
        const remoteResults = await this.siteAdapter.deleteConversationsOnSite(targets)
        remoteResults.forEach((item) => {
          remoteResultMap.set(item.id, item)
        })
      } catch (error) {
        console.error(
          `[ConversationManager] deleteConversationsOnSite failed on ${this.siteAdapter.getName()}:`,
          error,
        )
        const reason =
          error instanceof Error ? error.message || "remote_delete_failed" : "remote_delete_failed"
        targets.forEach((target) => {
          remoteResultMap.set(target.id, {
            id: target.id,
            success: false,
            method: "api",
            reason,
          })
        })
      }
    }

    if (this.destroyed) {
      return {
        total: uniqueIds.length,
        localDeletedCount: 0,
        remoteAttemptedCount: 0,
        remoteSuccessCount: 0,
        remoteFailedCount: 0,
        failedIds: uniqueIds,
        results: [],
      }
    }

    let localDeletedCount = 0
    let remoteAttemptedCount = 0
    let remoteSuccessCount = 0
    let remoteFailedCount = 0
    const results: ConversationDeleteResult[] = []

    uniqueIds.forEach((id) => {
      const exists = Boolean(this.conversations[id])
      const remoteEnabled = this.syncDelete
      const remoteItem = remoteResultMap.get(id)
      const remoteMethod = remoteItem?.method || "none"
      const remoteAttempted = remoteEnabled && remoteResultMap.has(id) && remoteMethod !== "none"
      const remoteSuccess = remoteAttempted && (remoteItem?.success || false)

      if (remoteAttempted) {
        remoteAttemptedCount++
        if (remoteSuccess) {
          remoteSuccessCount++
        } else {
          remoteFailedCount++
        }
      }

      if (exists) {
        getConversationsStore().deleteConversation(this.getConversationStorageKey(id))
        localDeletedCount++
      }

      results.push({
        id,
        localDeleted: exists,
        remoteEnabled,
        remoteAttempted,
        remoteSuccess,
        remoteMethod,
        reason: remoteItem?.reason || (exists ? undefined : "not_found"),
      })
    })

    if (localDeletedCount > 0) {
      this.notifyDataChange()
    }

    return {
      total: uniqueIds.length,
      localDeletedCount,
      remoteAttemptedCount,
      remoteSuccessCount,
      remoteFailedCount,
      failedIds: results.filter((item) => !item.localDeleted).map((item) => item.id),
      results,
    }
  }

  moveConversation(id: string, targetFolderId: string) {
    getConversationsStore().moveToFolder(this.getConversationStorageKey(id), targetFolderId)
  }

  moveConversations(ids: string[], targetFolderId: string) {
    getConversationsStore().moveConversations(
      ids.map((id) => this.getConversationStorageKey(id)),
      targetFolderId,
    )
  }

  setLastUsedFolder(folderId: string) {
    getConversationsStore().setLastUsedFolderId(this.getValidFolderId(folderId))
  }

  // ================= Tag Operations =================

  getTags() {
    return this.tags
  }

  createTag(name: string, color: string): Tag | null {
    return getTagsStore().addTag(name, color)
  }

  updateTag(tagId: string, name: string, color: string): Tag | null {
    return getTagsStore().updateTag(tagId, name, color)
  }

  deleteTag(tagId: string) {
    getTagsStore().deleteTag(tagId)
    // 从所有对话中移除该标签引用
    getConversationsStore().removeTagFromAll(tagId)
  }

  setConversationTags(convId: string, tagIds: string[]) {
    getConversationsStore().setConversationTags(this.getConversationStorageKey(convId), tagIds)
  }

  setConversationsTags(updates: Record<string, string[]>) {
    const mapped: Record<string, string[]> = {}
    for (const [convId, tagIds] of Object.entries(updates)) {
      mapped[this.getConversationStorageKey(convId)] = tagIds
    }
    getConversationsStore().setTagsFor(mapped)
  }

  // ================= Conversation Operations Extended =================

  togglePin(convId: string): boolean {
    return getConversationsStore().togglePin(this.getConversationStorageKey(convId))
  }

  setConversationsPinned(ids: string[], pinned: boolean) {
    getConversationsStore().setPinnedFor(
      ids.map((id) => this.getConversationStorageKey(id)),
      pinned,
    )
  }

  renameConversation(convId: string, newTitle: string) {
    if (newTitle) {
      getConversationsStore().updateConversation(this.getConversationStorageKey(convId), {
        title: newTitle,
      })
    }
  }

  updateConversation(convId: string, updates: Partial<Conversation>) {
    getConversationsStore().updateConversation(this.getConversationStorageKey(convId), updates)
  }

  getConversation(convId: string): Conversation | undefined {
    return this.conversations[convId]
  }

  getLastUsedFolderId(): string {
    return this.lastUsedFolderId
  }

  /**
   * 获取当前站点/团队的所有对话
   */
  getAllConversations(): Record<string, Conversation> {
    const currentCid = this.siteAdapter.getCurrentCid?.() || null
    const result: Record<string, Conversation> = {}

    for (const [id, conv] of Object.entries(this.conversations)) {
      if (this.matchesCid(conv, currentCid)) {
        result[id] = conv
      }
    }

    return result
  }

  /**
   * 从侧边栏同步对话（增量）
   */
  syncConversations(
    targetFolderId: string | null = null,
    _silent = false,
    options: ConversationSyncOptions = {},
  ): ConversationSyncResult {
    if (this.siteAdapter.getCurrentCid() === undefined) return { newCount: 0, updatedCount: 0 }
    const sidebarItems = options.items ?? this.siteAdapter.getConversationList()

    if (this.syncReview) {
      this.pruneSyncReview(new Set(sidebarItems?.map((item) => item.id)))
    }
    if (!sidebarItems || sidebarItems.length === 0) {
      return { newCount: 0, updatedCount: 0 }
    }

    const conversations = this.conversations
    let newCount = 0
    let updatedCount = 0
    const now = Date.now()
    const validFolderIds = new Set(this.folders.map((folder) => folder.id))
    const requestedFolderId = targetFolderId || this.lastUsedFolderId || "inbox"
    const folderId = validFolderIds.has(requestedFolderId) ? requestedFolderId : "inbox"
    const store = getConversationsStore()
    const upserts: Conversation[] = []
    const updateEntries: Array<{ id: string; updates: Partial<Conversation> }> = []

    sidebarItems.forEach((item) => {
      const existing = conversations[item.id]

      if (existing) {
        // 更新已有对话
        const updates: Partial<Conversation> = {}
        let needsUpdate = false

        if (existing.title !== item.title) {
          updates.title = item.title
          needsUpdate = true
        }
        if (item.isPinned && !existing.pinned) {
          updates.pinned = true
          needsUpdate = true
        } else if (!item.isPinned && existing.pinned && this.syncUnpin) {
          updates.pinned = false
          needsUpdate = true
        }
        if (!existing.siteId) {
          updates.siteId = this.siteAdapter.getSiteId()
          needsUpdate = true
        }
        if (existing.siteInstanceKey !== this.siteInstanceKey) {
          updates.siteInstanceKey = this.siteInstanceKey
          needsUpdate = true
        }
        const isGeminiDowngradeCid =
          this.siteAdapter.getSiteId() === SITE_IDS.GEMINI &&
          this.isEmailCid(existing.cid) &&
          this.isLegacyGeminiCid(item.cid)
        if (
          item.cid &&
          !isGeminiDowngradeCid &&
          (item.cid !== existing.cid || (existing.cidVersion ?? 0) < CONVERSATION_CID_VERSION)
        ) {
          updates.cid = item.cid
          updates.cidVersion = CONVERSATION_CID_VERSION
          needsUpdate = true
        }
        if (!existing.folderId || !validFolderIds.has(existing.folderId)) {
          updates.folderId = "inbox"
          needsUpdate = true
        }

        if (needsUpdate) {
          updateEntries.push({
            id: this.getConversationStorageKey(item.id),
            updates,
          })
          updatedCount++
        }
      } else {
        // 新对话
        upserts.push({
          id: item.id,
          siteId: this.siteAdapter.getSiteId(),
          siteInstanceKey: this.siteInstanceKey,
          cid: item.cid,
          cidVersion: item.cid !== undefined ? CONVERSATION_CID_VERSION : undefined,
          title: item.title,
          url: item.url,
          folderId: folderId,
          pinned: item.isPinned || false,
          createdAt: now,
          updatedAt: now,
        })
        newCount++
      }
    })

    const shouldPersistLastUsedFolder =
      options.persistLastUsedFolder !== false &&
      targetFolderId !== null &&
      folderId !== store.lastUsedFolderId

    // 无实际变更时跳过 persist set，避免 zustand persist 无条件全量序列化并写存储
    if (upserts.length > 0 || updateEntries.length > 0 || shouldPersistLastUsedFolder) {
      store.applyConversationChanges({
        upserts,
        updates: updateEntries,
        lastUsedFolderId: shouldPersistLastUsedFolder ? folderId : undefined,
      })
    }

    return { newCount, updatedCount }
  }

  /**
   * 检查对话是否属于当前站点和团队
   */
  matchesCid(conv: Conversation, currentCid: string | null): boolean {
    if (!this.isCurrentSiteInstance(conv)) return false

    // "personal" 在 ChatGPT 等站点中表示个人默认空间，与 null/undefined 语义等价
    const normalizedCurrent = currentCid === "personal" ? null : currentCid
    const normalizedConv = conv.cid === "personal" ? null : conv.cid || null

    if (!normalizedCurrent) return !normalizedConv
    if (!normalizedConv) return true
    return normalizedConv === normalizedCurrent
  }

  /**
   * 获取侧边栏对话顺序
   */
  getSidebarConversationOrder(): string[] {
    const config = this.siteAdapter.getConversationObserverConfig?.()
    if (!config) return []

    const elements = DOMToolkit.query(config.selector, {
      all: true,
      shadow: config.shadow,
    }) as Element[]

    return Array.from(elements || [])
      .map((el) => config.extractInfo?.(el)?.id)
      .filter((id): id is string => Boolean(id))
  }

  private sanitizeConversationTitleForUse(
    title?: string | null,
    options: { dropLocalizedFallback?: boolean; managedTitleReference?: string | null } = {},
  ): string | null {
    const settings = useSettingsStore.getState().settings
    const sanitizeOptions = {
      privacyTitle: settings.tab?.privacyTitle || "Google",
      siteName: this.siteAdapter.getName(),
      titleFormat: settings.tab?.titleFormat,
    }
    let sanitized = sanitizeConversationTitleCandidate(title, sanitizeOptions)
    const referenceTitle = sanitizeConversationTitleCandidate(
      options.managedTitleReference,
      sanitizeOptions,
    )

    if (referenceTitle) {
      const managedSanitized = sanitizeConversationTitleCandidate(title, {
        ...sanitizeOptions,
        hasManagedTitleSignal: true,
      })
      if (
        managedSanitized &&
        managedSanitized !== sanitized &&
        managedSanitized === referenceTitle
      ) {
        sanitized = managedSanitized
      }
    }

    if (options.dropLocalizedFallback && this.isLocalizedFallbackConversationTitle(sanitized)) {
      return null
    }
    return sanitized
  }

  private isLocalizedFallbackConversationTitle(title?: string | null): boolean {
    const normalized = title?.replace(/\s+/g, " ").trim()
    if (!normalized) return false

    const fallbackTitles = getAllLocalizedTexts("untitledConversation").map((value) =>
      value.replace(/\s+/g, " ").trim(),
    )

    return fallbackTitles.includes(normalized)
  }

  // ================= Utility Methods =================

  /**
   * 格式化时间显示
   */
  formatTime(timestamp: number): string {
    if (!timestamp) return ""
    const date = new Date(timestamp)
    const now = new Date()
    const diff = now.getTime() - date.getTime()

    if (diff < 60000) return t("justNow")
    if (diff < 3600000) return Math.floor(diff / 60000) + t("minutesAgo")
    if (diff < 86400000) return Math.floor(diff / 3600000) + t("hoursAgo")
    if (diff < 604800000) return Math.floor(diff / 86400000) + t("daysAgo")

    return date.toLocaleDateString()
  }

  private sanitizeExportFilename(value: string, fallback: string): string {
    const sanitized = value
      .replace(/[<>:"/\\|?*]/g, "_")
      .replace(/\s+/g, " ")
      .trim()
    return sanitized || fallback
  }

  private buildExportTimestampSuffix(enabled: boolean | undefined): string {
    if (!enabled) return ""

    const now = new Date()
    const year = now.getFullYear()
    const month = String(now.getMonth() + 1).padStart(2, "0")
    const day = String(now.getDate()).padStart(2, "0")
    const hours = String(now.getHours()).padStart(2, "0")
    const minutes = String(now.getMinutes()).padStart(2, "0")
    const seconds = String(now.getSeconds()).padStart(2, "0")
    return `_${year}-${month}-${day}_${hours}-${minutes}-${seconds}`
  }

  private createExportMetadataForConversation(
    conv: Conversation,
  ): Pick<
    ConversationSegmentedExportDraft,
    "title" | "safeTitle" | "filenamePrefix" | "timestampSuffix" | "metadata"
  > {
    const settings = useSettingsStore.getState().settings
    const localizedUntitledConversation = t("untitledConversation")
    const exportTitle =
      this.sanitizeConversationTitleForUse(conv.title) || localizedUntitledConversation
    const siteName = this.siteAdapter.getName()

    return {
      title: exportTitle,
      safeTitle: this.sanitizeExportFilename(exportTitle, localizedUntitledConversation).substring(
        0,
        50,
      ),
      filenamePrefix: `${this.sanitizeExportFilename(siteName, siteName)} - `,
      timestampSuffix: this.buildExportTimestampSuffix(settings.export?.exportFilenameTimestamp),
      metadata: createExportMetadata(exportTitle, siteName, conv.id, {
        customUserName: settings.export?.customUserName,
        customModelName: settings.export?.customModelName,
        showIndex: settings.export?.exportShowIndex,
        customDivider: settings.export?.exportMarkdownDivider,
        style: settings.export?.exportStyle,
      }),
    }
  }

  private normalizeExportSegmentText(content: string, maxLength?: number): string {
    const normalized = content
      .replace(/\r\n?/g, "\n")
      .replace(/```[\s\S]*?```/g, " ")
      .replace(/~~~[\s\S]*?~~~/g, " ")
      .replace(/!\[([^\]]*)\]\([^)]+\)/g, "$1")
      .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
      .replace(/^\s{0,3}#{1,6}\s+/gm, "")
      .replace(/(^|\n)\s*>+\s?/g, "$1")
      .replace(/[`*_~]/g, "")
      .replace(/\s+/g, " ")
      .trim()

    if (!maxLength || normalized.length <= maxLength) return normalized
    return `${normalized.slice(0, maxLength).trim()}...`
  }

  private normalizeExportSegmentTitle(content: string): string {
    return content
      .replace(/\r\n?/g, "\n")
      .replace(/```[^\n]*\n?([\s\S]*?)```/g, " $1 ")
      .replace(/~~~[^\n]*\n?([\s\S]*?)~~~/g, " $1 ")
      .replace(/!\[([^\]]*)\]\([^)]+\)/g, "$1")
      .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
      .replace(/^\s{0,3}#{1,6}\s+/gm, "")
      .replace(/(^|\n)\s*>+\s?/g, "$1")
      .replace(/[`*_~]/g, "")
      .replace(/\s+/g, " ")
      .trim()
  }

  private countExportSegmentCharacters(messages: ExportMessage[]): number {
    return messages.reduce((total, message) => {
      return total + this.normalizeExportSegmentText(message.content).length
    }, 0)
  }

  private createFallbackSegmentTitle(index: number, hasUserMessage: boolean): string {
    if (!hasUserMessage && index === 1) {
      return t("segmentedExportOpeningSegment")
    }

    return t("segmentedExportUntitledSegment").replace("{index}", String(index))
  }

  private createConversationExportSegments(messages: ExportMessage[]): ConversationExportSegment[] {
    const segments: ConversationExportSegment[] = []
    let currentMessages: ExportMessage[] = []

    const flushSegment = () => {
      if (currentMessages.length === 0) return

      const index = segments.length + 1
      const userMessages = currentMessages.filter(
        (message) => message.role.toLowerCase() === "user",
      )
      const assistantMessages = currentMessages.filter(
        (message) => message.role.toLowerCase() !== "user",
      )
      const titleSource = userMessages[0]?.content || currentMessages[0]?.content || ""
      const title =
        this.normalizeExportSegmentText(titleSource, 80) ||
        this.createFallbackSegmentTitle(index, userMessages.length > 0)
      const exportTitle =
        this.normalizeExportSegmentTitle(titleSource) ||
        this.createFallbackSegmentTitle(index, userMessages.length > 0)
      const preview =
        this.normalizeExportSegmentText(
          currentMessages.map((message) => message.content).join(" "),
          180,
        ) || title

      segments.push({
        id: `segment-${index}`,
        index,
        title,
        exportTitle,
        preview,
        messages: currentMessages,
        userMessageCount: userMessages.length,
        assistantMessageCount: assistantMessages.length,
        characterCount: this.countExportSegmentCharacters(currentMessages),
      })

      currentMessages = []
    }

    messages.forEach((message) => {
      if (message.role.toLowerCase() === "user") {
        flushSegment()
      }
      currentMessages.push(message)
    })
    flushSegment()

    return segments
  }

  private getSelectedExportSegments(
    draft: ConversationSegmentedExportDraft,
    selectedSegmentIds: string[],
  ): ConversationExportSegment[] {
    const selectedIds = new Set(selectedSegmentIds)
    return draft.segments.filter((segment) => selectedIds.has(segment.id))
  }

  private createSegmentMetadata(
    draft: ConversationSegmentedExportDraft,
    segment: ConversationExportSegment,
  ): ExportMetadata {
    return {
      ...draft.metadata,
      title: `${draft.title} - ${segment.index}. ${segment.exportTitle}`,
    }
  }

  private getSegmentReplyMessages(segment: ConversationExportSegment): ExportMessage[] {
    const replyMessages = segment.messages.filter(
      (message) => message.role.toLowerCase() !== "user",
    )
    if (replyMessages.length > 0) return replyMessages

    return segment.messages
  }

  private formatSegmentBody(segment: ConversationExportSegment): string {
    // 分段正文绕过 formatTo* 系列函数，需要在这里补一遍思维链聚合清洗与标题层级标准化，
    // 保证分段导出与整篇导出共享同一条清洗管道
    const consolidated = consolidateThoughtBlocks(
      this.getSegmentReplyMessages(segment)
        .map((message) => message.content.trim())
        .filter(Boolean)
        .join("\n\n"),
    ).trim()
    return normalizeMarkdownHeadings(consolidated)
  }

  private formatSingleSegmentMarkdown(
    draft: ConversationSegmentedExportDraft,
    segment: ConversationExportSegment,
  ): string {
    const lines = [
      formatToMarkdown(this.createSegmentMetadata(draft, segment), []).trimEnd(),
      "",
      `# ${segment.index}. ${segment.exportTitle}`,
    ]
    const body = this.formatSegmentBody(segment)

    if (body) {
      lines.push("", body)
    }

    return `${lines.join("\n").trimEnd()}\n`
  }

  private formatSegmentedMarkdown(
    draft: ConversationSegmentedExportDraft,
    segments: ConversationExportSegment[],
  ): string {
    const lines = [formatToMarkdown(draft.metadata, []).trimEnd()]

    segments.forEach((segment) => {
      lines.push("", `# ${segment.index}. ${segment.exportTitle}`)
      const body = this.formatSegmentBody(segment)

      if (body) {
        lines.push("", body)
      }
    })

    return `${lines.join("\n").trimEnd()}\n`
  }

  private createSegmentFilename(segment: ConversationExportSegment): string {
    const index = String(segment.index).padStart(3, "0")
    const title = this.sanitizeExportFilename(segment.title, `segment-${index}`).substring(0, 70)
    return `${index} - ${title}.md`
  }

  private resolveConversationForExport(convId: string): Conversation | null {
    const existing = this.conversations[convId]
    const currentInfo = this.siteAdapter.getCurrentConversationInfo()

    if (!currentInfo || currentInfo.id !== convId) {
      return existing || null
    }

    // 导出时优先保留已同步到对话库中的原始标题，但本次导出要清理历史污染标题。
    const title =
      this.sanitizeConversationTitleForUse(existing?.title, {
        dropLocalizedFallback: true,
        managedTitleReference: currentInfo.title,
      }) ||
      this.sanitizeConversationTitleForUse(currentInfo.title) ||
      t("untitledConversation")
    const url = currentInfo.url || existing?.url || window.location.href
    const cid = currentInfo.cid ?? existing?.cid
    const pinned = currentInfo.isPinned ?? existing?.pinned ?? false

    const persistConversation =
      this.siteAdapter.getFeatureCapabilityPolicy() !== "strict" ||
      this.siteAdapter.hasFeatureCapability("conversation-list")
    if (existing && persistConversation) {
      const updates: Partial<Conversation> = {}
      let needsUpdate = false

      if (existing.siteInstanceKey !== this.siteInstanceKey) {
        updates.siteInstanceKey = this.siteInstanceKey
        needsUpdate = true
      }

      if (!existing.title?.trim() && title !== existing.title) {
        updates.title = title
        needsUpdate = true
      }

      if (url !== existing.url) {
        updates.url = url
        needsUpdate = true
      }

      if (
        currentInfo.cid !== undefined &&
        (cid !== existing.cid || (existing.cidVersion ?? 0) < CONVERSATION_CID_VERSION)
      ) {
        updates.cid = cid
        updates.cidVersion = CONVERSATION_CID_VERSION
        needsUpdate = true
      }

      if (pinned !== existing.pinned) {
        updates.pinned = pinned
        needsUpdate = true
      }

      if (needsUpdate) {
        getConversationsStore().updateConversation(this.getConversationStorageKey(convId), updates)
        this.notifyDataChange()
        const updatedConversation = {
          ...existing,
          ...updates,
          updatedAt: Date.now(),
        }
        return updatedConversation.title === title
          ? updatedConversation
          : { ...updatedConversation, title }
      }

      return existing.title === title ? existing : { ...existing, title }
    }

    const now = Date.now()
    const fallbackConversation: Conversation = {
      id: convId,
      siteId: this.siteAdapter.getSiteId(),
      siteInstanceKey: this.siteInstanceKey,
      cid,
      cidVersion: currentInfo.cid !== undefined ? CONVERSATION_CID_VERSION : existing?.cidVersion,
      title,
      url,
      folderId: this.lastUsedFolderId || "inbox",
      pinned,
      createdAt: now,
      updatedAt: now,
    }

    // 未提供对话列表的站点、分享页和临时对话页不写入对话库，避免产生假记录。
    if (
      !persistConversation ||
      this.siteAdapter.isSharePage() ||
      this.siteAdapter.isEphemeralConversationPage()
    ) {
      return fallbackConversation
    }

    getConversationsStore().addConversation(fallbackConversation)
    this.notifyDataChange()
    return fallbackConversation
  }

  // ================= Export Functionality =================

  /** 导出选项缺省时回落到用户的导出设置 */
  private createExportContext(
    convId: string,
    format: ExportFormat,
    options: ConversationExportOptions = {},
  ): ExportLifecycleContext {
    const settings = useSettingsStore.getState().settings
    return {
      conversationId: convId,
      // 图片使用附件打包的采集语义，适配器继续只负责统一消息和资源。
      format: format === "image" ? "markdown" : format,
      sourceId: options.sourceId,
      includeThoughts: options.includeThoughts ?? settings.export?.includeThoughts ?? true,
      packaging:
        format === "image"
          ? "zip"
          : options.packaging ?? (settings.export?.packaging === "zip" ? "zip" : "markdown"),
    }
  }

  /**
   * 当前页面可导出的对话 ID，没有时返回 null，由调用方提示先打开对话。
   * 新对话落地页的 getSessionId() 仍会返回路径片段（如 "app"），不能直接拿来导出。
   */
  getCurrentExportSessionId(): string | null {
    if (this.siteAdapter.isNewConversationLanding()) return null
    return this.siteAdapter.getSessionId() || null
  }

  /** 导出目标属于哪条路径，见 ConversationExportRoute */
  getConversationExportRoute(convId: string): ConversationExportRoute {
    if (this.siteAdapter.getSessionId() === convId) return "current"
    return this.siteAdapter.supportsExportByConversationId() ? "api" : "open-first"
  }

  /**
   * 导出非当前对话前先打开它（导出依赖 DOM 的站点）：发起导航，并等页面真正换成目标对话。
   * 失败会显式提示用户；导航若退化为整页刷新，由续做标记在刷新后接回（见 resumePendingExportOpen）。
   */
  async openConversationForExport(convId: string): Promise<ConversationOpenResult> {
    const adapter = this.siteAdapter
    if (adapter.getSessionId() === convId) return "ready"

    // 正在生成回复时切页可能打断流式输出：直接拒绝，而不是替用户冒这个险
    if (adapter.isGenerating()) {
      showToast(t("exportOpenBlockedGenerating"))
      return "blocked"
    }

    const previousSignature = readConversationSignature(adapter)
    this.notifyExportProgress({ conversationId: convId, stage: "opening", operation: "export" })
    markPendingExportOpen(convId)
    try {
      const started = adapter.navigateToConversation(convId, this.getConversation(convId)?.url)
      if (started && (await waitForConversationReady(adapter, convId, previousSignature))) {
        return "ready"
      }
      showToast(t("exportOpenFailed"))
      return "failed"
    } finally {
      clearPendingExportOpen()
      this.notifyExportProgress(null)
    }
  }

  /**
   * 整页刷新后接回"先打开再导出"：读取并清除续做标记，等页面换成目标对话后返回 true，
   * 调用方继续走当前对话的导出流程。标记过期、用户已不在目标对话或等待超时返回 false。
   */
  async resumePendingExportOpen(): Promise<boolean> {
    const convId = consumePendingExportOpen()
    if (!convId || this.siteAdapter.getSessionId() !== convId) return false

    this.notifyExportProgress({ conversationId: convId, stage: "opening", operation: "export" })
    try {
      if (await waitForConversationReady(this.siteAdapter, convId, "")) return true
      showToast(t("exportOpenFailed"))
      return false
    } finally {
      this.notifyExportProgress(null)
    }
  }

  private async withConversationExportData<T>(
    convId: string,
    format: ExportFormat,
    handleExportData: (data: ConversationExportData) => Promise<T> | T,
    operation: ConversationExportOperation = "export",
    options: ConversationExportDataOptions = {},
  ): Promise<T | null> {
    const currentSessionId = this.siteAdapter.getSessionId()
    if (currentSessionId !== convId) {
      showToast(t("exportNeedOpenFirst"))
      return null
    }

    const conv = this.resolveConversationForExport(convId)
    if (!conv) {
      console.error("[ConversationManager] Conversation not found:", convId)
      return null
    }

    const scrollContainer = this.siteAdapter.getScrollContainer?.() || null
    const initialScrollTop = scrollContainer?.scrollTop ?? null
    const initialWindowScrollY = window.scrollY
    const exportContext = this.createExportContext(convId, format, options)
    const sourceTitle = this.siteAdapter.getExportTitle(exportContext.sourceId)
    const exportPackaging = exportContext.packaging

    let exportLifecycleEnabled = false
    let exportLifecycleState: unknown = null
    const notifyProgress = (stage: ConversationExportStage) => {
      this.notifyExportProgress({
        conversationId: convId,
        format,
        stage,
        operation,
      })
    }

    try {
      // 接口导出优先的站点（traits.apiFirstExport，如新版 ChatGPT 会话页）不依赖
      // DOM 历史，跳过滚顶预加载；接口路径失败回退 DOM 采集时，补做预加载再重试一次
      const skipHistoryPreload = this.siteAdapter.canSkipExportHistoryPreload()
      let historyPossiblyIncomplete = false
      if (skipHistoryPreload) {
        // 标记 DOM 历史未预加载：适配器的 DOM 回退路径应返回 null 触发下方补载重试
        exportContext.domHistoryPreloaded = false
      } else {
        notifyProgress("loading-history")
        if (scrollContainer) {
          historyPossiblyIncomplete =
            await this.preloadConversationHistoryForExport(scrollContainer)
        }
        exportContext.domHistoryPreloaded = true
      }

      // 导出前钩子（站点可选实现）
      notifyProgress("preparing")
      exportLifecycleEnabled = true
      exportLifecycleState = await this.siteAdapter.prepareConversationExport(exportContext)

      // 接口导出失败（返回 null）且此前跳过了预加载：补做历史预加载，
      // 让适配器的 DOM 回退路径在完整历史上重试一次
      if (
        exportLifecycleState === null &&
        skipHistoryPreload &&
        exportContext.domHistoryPreloaded !== true
      ) {
        notifyProgress("loading-history")
        if (scrollContainer) {
          historyPossiblyIncomplete =
            await this.preloadConversationHistoryForExport(scrollContainer)
        }
        exportContext.domHistoryPreloaded = true
        notifyProgress("preparing")
        exportLifecycleState = await this.siteAdapter.prepareConversationExport(exportContext)
      }

      // 图片与 ZIP 都需要资源映射；普通 Markdown 保持单文件导出路径。
      notifyProgress("extracting")
      const shouldPackageAssets =
        format === "image" || (format === "markdown" && exportPackaging === "zip")
      const exportBundle = shouldPackageAssets
        ? await this.siteAdapter.extractExportBundle(exportContext)
        : null
      const rawMessages =
        exportBundle?.messages || (await this.extractConversationMessages(exportContext))
      const messages = this.stripQuickQuoteMarkersFromExportMessages(rawMessages)
      if (messages.length === 0) {
        console.error("[ConversationManager] No messages found")
        return null
      }

      const result = await handleExportData({
        conv: sourceTitle ? { ...conv, title: sourceTitle } : conv,
        messages,
        exportBundle,
        exportPackaging,
        notifyProgress,
      })

      // 导出失败时由调用方提示 exportFailed，这里只对成功的结果做完整性提示，避免双重打扰
      if (result && result !== "cancelled") {
        this.reportExportCompleteness(convId, historyPossiblyIncomplete)
      }
      return result
    } catch (error) {
      console.error("[ConversationManager] Export failed:", error)
      return null
    } finally {
      notifyProgress("restoring")

      if (exportLifecycleEnabled) {
        try {
          await this.siteAdapter.restoreConversationAfterExport(exportContext, exportLifecycleState)
        } catch (restoreErr) {
          console.warn("[ConversationManager] Export state restore failed:", restoreErr)
        }
      }

      // 无论导出成功与否，尽量恢复用户原始阅读位置
      if (scrollContainer && initialScrollTop !== null) {
        scrollContainer.scrollTop = initialScrollTop
      } else {
        window.scrollTo({ top: initialWindowScrollY, behavior: "auto" })
      }

      this.notifyExportProgress(null)
    }
  }

  /**
   * 导出前的 DOM 历史预加载：滚动到顶部并等待加载收敛。
   * 收敛条件：scrollHeight 连续 3 轮不变；
   * 旧逻辑只看高度，慢网络下单页加载超过 1.5s 会被误判为"没有更多历史"而提前停止，
   * 导致长对话开头若干段从未进入 DOM（导出缺段的来源之一）。
   * 返回 true 表示历史可能不完整（加载触顶或补载后起点仍有缺口）。
   */
  private async preloadConversationHistoryForExport(
    scrollContainer: HTMLElement,
  ): Promise<boolean> {
    const deadline = Date.now() + HISTORY_LOAD_TIME_BUDGET_MS
    let prevHeight = -1
    let stableRounds = 0

    while (Date.now() < deadline) {
      scrollContainer.scrollTop = getTopScrollPosition(scrollContainer)
      await new Promise((resolve) => setTimeout(resolve, 500))

      const currentHeight = scrollContainer.scrollHeight
      if (currentHeight === prevHeight) {
        stableRounds++
        if (stableRounds >= 3) break
      } else {
        stableRounds = 0
        prevHeight = currentHeight
      }
    }

    if (Date.now() >= deadline) {
      console.warn(
        "[ConversationManager] History load hit time budget; export may miss early messages",
      )
      return true
    }
    if (this.siteAdapter.hasUnloadedConversationHistory()) {
      // 高度收敛但历史起点未加载完（如 ChatGPT 起始 turn-N > 1）：
      // 分页请求可能在飞但高度暂未变化，继续滚顶做有界补载
      if (!(await this.waitForHistoryCatchUp(scrollContainer))) {
        console.warn("[ConversationManager] History start still incomplete after catch-up budget")
        return true
      }
    }
    return false
  }

  /**
   * 历史起点补载：loading-history 高度收敛后适配器仍报告起点缺口时，
   * 继续滚顶多等一段有界时间。返回 true 表示缺口消失。
   */
  private async waitForHistoryCatchUp(scrollContainer: HTMLElement): Promise<boolean> {
    const deadline = Date.now() + HISTORY_CATCH_UP_BUDGET_MS
    while (Date.now() < deadline) {
      if (!this.siteAdapter.hasUnloadedConversationHistory()) return true
      scrollContainer.scrollTop = getTopScrollPosition(scrollContainer)
      await new Promise((resolve) => setTimeout(resolve, 500))
    }
    return !this.siteAdapter.hasUnloadedConversationHistory()
  }

  /**
   * 导出完成后消费适配器的完整性报告：
   * 有缺口 / 数量不足 / 疑似截断 / 历史加载触顶时，给出用户可见的"可能不完整"提示。
   * 禁止静默产出残缺文件——缺口必须显式暴露。
   */
  private reportExportCompleteness(convId: string, historyPossiblyIncomplete: boolean): void {
    const report = this.siteAdapter.getExportCollectionReport()
    const missingCount =
      (report?.missingAnchors.length ?? 0) +
      (report?.expectedCount != null
        ? Math.max(0, report.expectedCount - report.collectedCount)
        : 0)
    const incomplete =
      historyPossiblyIncomplete || missingCount > 0 || report?.hasTruncated === true
    if (!incomplete) return

    console.warn("[ConversationManager] Export may be incomplete:", {
      conversationId: convId,
      historyPossiblyIncomplete,
      report,
    })
    showToast(t("exportMayBeIncomplete"), 4000)
  }

  async collectCurrentConversationExportMessages(
    format: ExportFormat = "clipboard",
  ): Promise<ExportMessage[] | null> {
    const currentSessionId = this.getCurrentExportSessionId()
    if (!currentSessionId) {
      showToast(t("exportNeedOpenFirst"))
      return null
    }

    return this.withConversationExportData(
      currentSessionId,
      format,
      ({ messages }) => messages,
      "outline-copy",
    )
  }

  async prepareSegmentedConversationExport(
    convId: string,
  ): Promise<ConversationSegmentedExportDraft | null> {
    return this.withConversationExportData(
      convId,
      "markdown",
      ({ conv, messages }) => {
        const segments = this.createConversationExportSegments(messages)
        if (segments.length === 0) return null

        const exportInfo = this.createExportMetadataForConversation(conv)
        return {
          conversationId: conv.id,
          ...exportInfo,
          totalMessages: messages.length,
          segments,
        }
      },
      "segment-export",
      { packaging: "markdown" },
    )
  }

  async exportSegmentedConversation(
    draft: ConversationSegmentedExportDraft,
    selectedSegmentIds: string[],
    mode: ConversationSegmentedExportMode,
  ): Promise<boolean> {
    const segments = this.getSelectedExportSegments(draft, selectedSegmentIds)
    if (segments.length === 0) {
      showToast(t("segmentedExportNoSelection"))
      return false
    }

    try {
      if (mode === "image") {
        // 只有选择图片时才采集附件，保持原有分段 Markdown 的链接与性能不变。
        const result = await this.withConversationExportData(
          draft.conversationId,
          "image",
          async ({ messages, exportBundle }) => {
            const currentSegments = this.createConversationExportSegments(messages)
            const selected = currentSegments.filter((segment) =>
              selectedSegmentIds.includes(segment.id),
            )
            if (
              selected.length !== segments.length ||
              selected.some(
                (segment, index) =>
                  segment.exportTitle !== segments[index].exportTitle ||
                  segment.userMessageCount !== segments[index].userMessageCount ||
                  segment.assistantMessageCount !== segments[index].assistantMessageCount,
              )
            ) {
              showToast(t("imageExportContentChanged"))
              return false
            }
            this.notifyExportProgress(null)
            return showImageExportDialog({
              metadata: draft.metadata,
              messages: selected.flatMap((segment) => segment.messages),
              assets: this.normalizeExportAssets(exportBundle),
              filename: `${draft.filenamePrefix}${draft.safeTitle}${draft.timestampSuffix} - segments`,
            })
          },
          "segment-export",
        )
        if (result === null) showToast(t("exportFailed"))
        return result === true
      }
      if (mode === "clipboard") {
        const content = this.formatSegmentedMarkdown(draft, segments)
        await navigator.clipboard.writeText(content)
        showToast(t("copySuccess"))
        return true
      }

      if (mode === "merged-markdown") {
        const filename = `${draft.filenamePrefix}${draft.safeTitle}${draft.timestampSuffix} - segments.md`
        const downloaded = await downloadFile(
          this.formatSegmentedMarkdown(draft, segments),
          filename,
          "text/markdown;charset=utf-8",
        )
        if (downloaded) showToast(t("exportSuccess"))
        return downloaded
      }

      const files: ZipFileInput[] = segments.map((segment) => ({
        path: this.createSegmentFilename(segment),
        data: this.formatSingleSegmentMarkdown(draft, segment),
        mimeType: "text/markdown;charset=utf-8",
      }))

      files.push({
        path: "manifest.json",
        data: JSON.stringify(
          {
            version: 1,
            metadata: {
              title: draft.metadata.title,
              id: draft.metadata.id,
              url: draft.metadata.url,
              exportTime: draft.metadata.exportTime,
              source: draft.metadata.source,
            },
            totalMessages: draft.totalMessages,
            segments: segments.map((segment) => ({
              id: segment.id,
              index: segment.index,
              title: segment.title,
              file: this.createSegmentFilename(segment),
              userMessageCount: segment.userMessageCount,
              assistantMessageCount: segment.assistantMessageCount,
              characterCount: segment.characterCount,
            })),
          },
          null,
          2,
        ),
        mimeType: "application/json;charset=utf-8",
      })

      const packageFilename = `${draft.filenamePrefix}${draft.safeTitle}${draft.timestampSuffix} - segments.zip`
      const downloaded = await downloadZipFiles(files, packageFilename)
      if (downloaded) showToast(t("exportSuccess"))
      return downloaded
    } catch (error) {
      console.error("[ConversationManager] Segmented export failed:", error)
      showToast(t("exportFailed"))
      return false
    }
  }

  /**
   * 导出对话。目标是当前页面的对话时直接导出；目标是其他对话时，站点支持按 ID 走接口则后台导出，
   * 接口无法给出完整内容就先打开该对话再导出。依赖 DOM 的站点（open-first 路径）由调用方
   * 先 openConversationForExport，否则仍提示先打开对话。
   */
  async exportConversation(
    convId: string,
    format: ExportFormat,
    options?: ConversationExportOptions,
  ): Promise<boolean | "cancelled"> {
    if (this.getConversationExportRoute(convId) === "api") {
      const outcome = await this.exportConversationViaApi(convId, format, options)
      if (outcome === "cancelled") return "cancelled"
      if (outcome !== "unavailable") return outcome === "exported"

      // 接口无法给出完整内容：公开降级为先打开对话再走 DOM 导出（遮罩会显示"正在打开对话"）
      console.warn(
        "[ConversationManager] API export unavailable, opening the conversation:",
        convId,
      )
      if ((await this.openConversationForExport(convId)) !== "ready") return false
    }

    const result = await this.withConversationExportData(
      convId,
      format,
      (data) => this.deliverConversationExport(format, options, data),
      "export",
      options,
    )

    return result === "cancelled" ? "cancelled" : result === true
  }

  /**
   * 按会话 ID 走站点接口导出，不触碰当前页面。
   * unavailable：接口没能给出完整内容，由调用方决定降级；failed：原因已记录到控制台，
   * 面向用户的失败提示由 exportConversation 的调用方负责。
   */
  private async exportConversationViaApi(
    convId: string,
    format: ExportFormat,
    options?: ConversationExportOptions,
  ): Promise<"exported" | "failed" | "unavailable" | "cancelled"> {
    const conv = this.getConversation(convId)
    if (!conv) {
      console.error("[ConversationManager] Conversation not found:", convId)
      return "failed"
    }

    const exportContext = this.createExportContext(convId, format, options)
    const notifyProgress = (stage: ConversationExportStage) => {
      this.notifyExportProgress({
        conversationId: convId,
        format,
        stage,
        operation: "background-export",
      })
    }

    try {
      notifyProgress("preparing")
      const exportBundle = await this.siteAdapter.exportConversationById(exportContext)
      if (!exportBundle) return "unavailable"

      notifyProgress("extracting")
      const exported = await this.deliverConversationExport(format, options, {
        conv,
        messages: this.stripQuickQuoteMarkersFromExportMessages(exportBundle.messages),
        exportBundle,
        exportPackaging: exportContext.packaging,
        notifyProgress,
        sourceUrl: this.resolveConversationSourceUrl(conv),
      })
      return exported === "cancelled" ? "cancelled" : exported ? "exported" : "failed"
    } catch (error) {
      console.error("[ConversationManager] API export failed:", error)
      return "failed"
    } finally {
      this.notifyExportProgress(null)
    }
  }

  /** 对话库里存的地址可能是相对路径，写进导出元数据前补全为绝对地址；没有地址时留空而不是借用当前页地址 */
  private resolveConversationSourceUrl(conv: Conversation): string {
    const rawUrl = (conv.url || "").trim()
    if (!rawUrl) return ""

    try {
      return new URL(rawUrl, window.location.origin).toString()
    } catch {
      return rawUrl
    }
  }

  /** 把导出数据格式化并交付：下载文件、打包附件，或复制到剪贴板 */
  private async deliverConversationExport(
    format: ExportFormat,
    options: ConversationExportOptions | undefined,
    {
      conv,
      messages,
      exportBundle,
      exportPackaging,
      notifyProgress,
      sourceUrl,
    }: ConversationExportData,
  ): Promise<boolean | "cancelled"> {
    const settings = useSettingsStore.getState().settings

    // 格式化
    const localizedUntitledConversation = t("untitledConversation")
    const exportTitle =
      this.sanitizeConversationTitleForUse(conv.title) || localizedUntitledConversation
    const safeTitle = exportTitle.replace(/[<>:"/\\|?*]/g, "_").substring(0, 50)

    const metadata = createExportMetadata(exportTitle, this.siteAdapter.getName(), conv.id, {
      customUserName: settings.export?.customUserName,
      customModelName: settings.export?.customModelName,
      showIndex: options?.showIndex ?? settings.export?.exportShowIndex,
      customDivider: options?.customDivider ?? settings.export?.exportMarkdownDivider,
      style: options?.style ?? settings.export?.exportStyle,
      url: sourceUrl,
    })

    let content: string
    let filename: string
    let mimeType: string

    let timestampSuffix = ""
    if (settings.export?.exportFilenameTimestamp) {
      const now = new Date()
      const year = now.getFullYear()
      const month = String(now.getMonth() + 1).padStart(2, "0")
      const day = String(now.getDate()).padStart(2, "0")
      const hours = String(now.getHours()).padStart(2, "0")
      const minutes = String(now.getMinutes()).padStart(2, "0")
      const seconds = String(now.getSeconds()).padStart(2, "0")
      timestampSuffix = `_${year}-${month}-${day}_${hours}-${minutes}-${seconds}`
    }

    const siteName = this.siteAdapter.getName()
    const safeSiteName = siteName.replace(/[<>:"/\\|?*]/g, "_")
    const filenamePrefix = `${safeSiteName} - `

    if (format === "image") {
      this.notifyExportProgress(null)
      const exported = await showImageExportDialog({
        metadata,
        messages,
        assets: this.normalizeExportAssets(exportBundle),
        filename: `${filenamePrefix}${safeTitle}${timestampSuffix}`,
      })
      return exported ? true : "cancelled"
    } else if (format === "clipboard") {
      notifyProgress("copying")
      content = formatToMarkdown(metadata, messages)
      await navigator.clipboard.writeText(content)
      showToast(t("copySuccess"))
      return true
    } else if (format === "markdown") {
      content = formatToMarkdown(metadata, messages)
      filename = `${filenamePrefix}${safeTitle}${timestampSuffix}.md`
      mimeType = "text/markdown;charset=utf-8"

      const shouldPackageAssets = exportPackaging === "zip"
      if (shouldPackageAssets) {
        notifyProgress("packaging")
        const downloaded = await downloadExportPackage({
          markdownFilename: filename,
          markdownContent: content,
          assets: this.normalizeExportAssets(exportBundle),
          packageFilename: `${filenamePrefix}${safeTitle}${timestampSuffix}.zip`,
          metadata,
        })
        if (!downloaded) return false
        return true
      }
    } else if (format === "json") {
      content = formatToJSON(metadata, messages)
      filename = `${filenamePrefix}${safeTitle}${timestampSuffix}.json`
      mimeType = "application/json;charset=utf-8"
    } else if (format === "html") {
      content = formatToHTML(metadata, messages)
      filename = `${filenamePrefix}${safeTitle}${timestampSuffix}.${HTML_FILE_EXT}`
      mimeType = "text/html;charset=utf-8"
    } else {
      content = formatToTXT(metadata, messages)
      filename = `${filenamePrefix}${safeTitle}${timestampSuffix}.txt`
      mimeType = "text/plain;charset=utf-8"
    }

    notifyProgress("downloading")
    const downloaded = await downloadFile(content, filename, mimeType)
    if (!downloaded) return false
    showToast(t("exportSuccess"))
    return true
  }

  /**
   * 提取当前页面的对话消息
   */
  private async extractConversationMessages(
    context: ExportLifecycleContext,
  ): Promise<ExportMessage[]> {
    const adapterMessages = await this.siteAdapter.extractExportMessages(context)
    if (adapterMessages !== null) {
      return adapterMessages
    }

    const messages: ExportMessage[] = []

    const config = this.siteAdapter.getExportConfig?.()
    if (!config) {
      console.warn("[ConversationManager] Export config not available")
      return messages
    }

    const { userQuerySelector, assistantResponseSelector, turnSelector, useShadowDOM } = config

    if (turnSelector) {
      let turns =
        (DOMToolkit.query(turnSelector, {
          all: true,
          shadow: useShadowDOM,
        }) as Element[]) || []

      if (turns.length > 0) {
        // Sites with flex-col-reverse message lists render newest turns
        // first in the DOM; reverse so exported messages follow visual order.
        if (this.siteAdapter.isExportReversed()) turns = turns.reverse()
        const collectTurnMatches = (turn: Element, selector: string): Element[] => {
          const matches: Element[] = []

          if (turn.matches?.(selector)) {
            matches.push(turn)
          }

          const descendants =
            (DOMToolkit.query(selector, {
              parent: turn as Node,
              all: true,
              shadow: useShadowDOM,
            }) as Element[]) || []

          descendants.forEach((element) => {
            if (!matches.includes(element)) {
              matches.push(element)
            }
          })

          return matches
        }

        const compareDomOrder = (left: Element, right: Element): number => {
          if (left === right) return 0
          const position = left.compareDocumentPosition(right)
          if (position & Node.DOCUMENT_POSITION_FOLLOWING) return -1
          if (position & Node.DOCUMENT_POSITION_PRECEDING) return 1
          return 0
        }

        const pushMessage = (role: "user" | "assistant", element: Element) => {
          if (role === "user") {
            const userContent = this.siteAdapter.extractUserQueryExportContent(element)
            messages.push({ role, content: userContent })
            return
          }

          const adapterExtract = this.siteAdapter.extractAssistantResponseText
          const baseExtract = SiteAdapter.prototype.extractAssistantResponseText
          let aiContent = ""
          if (adapterExtract && adapterExtract !== baseExtract) {
            aiContent = adapterExtract.call(this.siteAdapter, element)
          }
          if (!aiContent) {
            aiContent = htmlToMarkdown(element) || element.textContent?.trim() || ""
          }

          messages.push({ role, content: aiContent })
        }

        turns.forEach((turn) => {
          const orderedMessages = [
            ...collectTurnMatches(turn, userQuerySelector).map((element) => ({
              role: "user" as const,
              element,
            })),
            ...collectTurnMatches(turn, assistantResponseSelector).map((element) => ({
              role: "assistant" as const,
              element,
            })),
          ].sort((left, right) => compareDomOrder(left.element, right.element))

          orderedMessages.forEach(({ role, element }) => {
            pushMessage(role, element)
          })
        })

        return messages
      }
    }

    let userMessages =
      (DOMToolkit.query(userQuerySelector, {
        all: true,
        shadow: useShadowDOM,
      }) as Element[]) || []

    let aiMessages =
      (DOMToolkit.query(assistantResponseSelector, {
        all: true,
        shadow: useShadowDOM,
      }) as Element[]) || []

    if (this.siteAdapter.isExportReversed()) {
      userMessages.reverse()
      aiMessages.reverse()
    }

    const maxLen = Math.max(userMessages.length, aiMessages.length)
    for (let i = 0; i < maxLen; i++) {
      if (userMessages[i]) {
        // 导出时优先使用站点适配器提供的 Markdown 语义提取
        const userContent = this.siteAdapter.extractUserQueryExportContent(userMessages[i])
        messages.push({ role: "user", content: userContent })
      }
      if (aiMessages[i]) {
        // 优先使用适配器的自定义提取逻辑；未覆盖时回退到 HTML->Markdown
        const adapterExtract = this.siteAdapter.extractAssistantResponseText
        const baseExtract = SiteAdapter.prototype.extractAssistantResponseText
        let aiContent = ""
        if (adapterExtract && adapterExtract !== baseExtract) {
          aiContent = adapterExtract.call(this.siteAdapter, aiMessages[i])
        }
        if (!aiContent) {
          aiContent = htmlToMarkdown(aiMessages[i]) || aiMessages[i].textContent?.trim() || ""
        }

        messages.push({
          role: "assistant",
          content: aiContent,
        })
      }
    }

    return messages
  }

  private stripQuickQuoteMarkersFromExportMessages(messages: ExportMessage[]): ExportMessage[] {
    return messages.map((message) => ({
      ...message,
      content: stripQuickQuoteMarkers(message.content),
    }))
  }

  private normalizeExportAssets(bundle: ExportBundle | null): NonNullable<ExportBundle["assets"]> {
    if (!bundle?.assets) return []

    return bundle.assets.filter((asset) => {
      if (!asset.name?.trim()) return false
      return asset.content !== undefined || Boolean(asset.sourceUrl)
    })
  }
}
