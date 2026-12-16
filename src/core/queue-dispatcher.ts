/**
 * Queue Dispatcher - 队列调度引擎
 *
 * 负责在 AI 空闲时自动从队列中取出提示词并发送。
 * 使用防抖机制：连续 2 秒检测到 isGenerating() === false 才触发发送。
 */

import type { SiteAdapter } from "~adapters/base"
import { PollingTaskRegistry } from "~core/polling-task-registry"
import type { PromptManager } from "~core/prompt-manager"
import {
  appendQuickQuoteMarker,
  rememberQuickQuoteReferenceForContent,
  stripQuickQuoteMarkers,
} from "~core/quick-quote-marker"
import { useSettingsStore } from "~stores/settings-store"
import type { QueueItem } from "~stores/queue-store"
import { useQueueStore } from "~stores/queue-store"
import { t } from "~utils/i18n"
import { showToast } from "~utils/toast"

interface OwnedEditorDraft {
  itemId: string
  text: string
}

export class QueueDispatcher {
  private adapter: SiteAdapter
  private promptManager: PromptManager
  private readonly pollingTasks = new PollingTaskRegistry()
  private idleCount = 0 // 连续空闲计数
  private isDispatching = false
  private sendingRetryCounts = new Map<string, number>()
  /** 当前宿主输入框中唯一由 Ophel 写入且尚未被用户修改的失败残余草稿 */
  private ownedEditorDraft: OwnedEditorDraft | null = null
  private postSubmitWaitPromise: Promise<void> | null = null
  private postSubmitAbortController: AbortController | null = null
  private readonly IDLE_THRESHOLD = 2 // 需要连续 N 次检测到空闲才发送
  private readonly MAX_SENDING_RECOVER_ATTEMPTS = 3
  private readonly POLL_TASK_NAME = "queue-dispatcher"
  private readonly POLL_INTERVAL = 1000 // 轮询间隔 (ms)
  private readonly POST_SUBMIT_MIN_WAIT_MS = 2500
  private readonly POST_SUBMIT_QUIET_MS = 2500
  private readonly GENERATION_START_GRACE_MS = 8000
  private readonly POST_SUBMIT_MAX_WAIT_MS = 10 * 60 * 1000

  constructor(adapter: SiteAdapter, promptManager: PromptManager) {
    this.adapter = adapter
    this.promptManager = promptManager
  }

  /** 启动调度循环 */
  start(): void {
    if (this.isRunning()) return
    this.idleCount = 0
    this.pollingTasks.start({
      name: this.POLL_TASK_NAME,
      intervalMs: this.POLL_INTERVAL,
      runWhenHidden: true,
      run: () => this.tick(),
    })
  }

  /** 停止调度循环 */
  stop(): void {
    this.pollingTasks.stop(this.POLL_TASK_NAME)
    this.idleCount = 0
    this.sendingRetryCounts.clear()
    this.ownedEditorDraft = null
    // 中断提交后等待轮询，避免停止后仍在后台跑满 10 分钟
    this.postSubmitAbortController?.abort()
  }

  /** 检查是否正在运行 */
  isRunning(): boolean {
    return this.pollingTasks.isRunning(this.POLL_TASK_NAME)
  }

  /** 调度器是否正在派发或处于提交后等待回复阶段 */
  isBusy(): boolean {
    return this.isDispatching || this.postSubmitWaitPromise !== null
  }

  /** 是否正处于插入/提交临界区 */
  isDispatchingNow(): boolean {
    return this.isDispatching
  }

  // ==================== 通用内部原语 ====================

  private getSubmitShortcut(): "enter" | "ctrlEnter" {
    return useSettingsStore.getState().settings.features?.prompts?.submitShortcut ?? "enter"
  }

  private normalizeContent(content: string): string {
    return content
      .replace(/[\u200B\u200C\u200D\uFEFF]/g, "")
      .replace(/\s+/g, " ")
      .trim()
  }

  private isTextInEditor(text: string): boolean {
    const editorContent = this.normalizeContent(this.promptManager.getCurrentEditorContent())
    if (!editorContent) return false

    const itemContent = this.normalizeContent(text)
    const visibleItemContent = this.normalizeContent(stripQuickQuoteMarkers(text))

    // 必须精确相等：双向 includes 会把用户发送失败后继续编辑的内容
    // 误判为“队列项仍在编辑器”，导致恢复逻辑把用户正在输入的内容重发出去
    const candidates = [itemContent, visibleItemContent]
    if (candidates.some((content) => content && editorContent === content)) return true

    // 段落化插入（ChatGPT/Grok 的 <p> 结构）读回 textContent 时换行丢失，
    // 空格折叠后多行内容永远失配；再按“去掉全部空白”的压缩形式比较一次
    const editorSquashed = editorContent.replace(/ /g, "")
    return candidates.some((content) => content && editorSquashed === content.replace(/ /g, ""))
  }

  private isItemContentInEditor(item: QueueItem): boolean {
    return this.isTextInEditor(item.content)
  }

  /**
   * 构造发送内容并登记纯正文引用锚点（作为站点改写/移除 marker 时的当前页 fallback）。
   */
  private preparePromptContent(
    content: string,
    metadata?: QueueItem["metadata"],
  ): { visibleContent: string; contentToSend: string } {
    const visibleContent = stripQuickQuoteMarkers(content)
    rememberQuickQuoteReferenceForContent(visibleContent, metadata?.quoteRef)
    const markerKind = metadata?.quoteMarkerKind
    const contentToSend = appendQuickQuoteMarker(
      content,
      metadata?.quoteRef,
      markerKind ? { kind: markerKind } : undefined,
    )
    return { visibleContent, contentToSend }
  }

  /**
   * 在插入前抓取宿主输入框文本，用于失败时精准区分“Ophel 写出的残缺文本”与“用户原有草稿”。
   */
  private async insertWithSnapshot(
    contentToSend: string,
  ): Promise<{ ok: boolean; editorBeforeInsert: string }> {
    const editorBeforeInsert = this.promptManager.getCurrentEditorContent()
    const ok = await this.promptManager.insertPrompt(contentToSend)
    return { ok, editorBeforeInsert }
  }

  private isSubmitConsumed(submitOk: boolean, visibleContent: string): boolean {
    return submitOk || (visibleContent.trim().length > 0 && !this.promptManager.hasEditorContent())
  }

  private updateOwnedEditorDraftOnFailure(
    itemId: string,
    item: QueueItem | undefined,
    editorBeforeInsert?: string,
  ): void {
    if (item && this.isItemContentInEditor(item)) {
      this.ownedEditorDraft = { itemId, text: item.content }
      return
    }

    if (editorBeforeInsert !== undefined) {
      const currentEditorText = this.promptManager.getCurrentEditorContent()
      const normalizedCurrent = this.normalizeContent(currentEditorText)
      // 仅当本次失败写入确实改动了编辑器且留下非空残缺文本时，才认领该草稿；
      // 未改动编辑器（如 focus 失败）时绝不覆写用户原有草稿或其他失败项的草稿。
      if (normalizedCurrent && normalizedCurrent !== this.normalizeContent(editorBeforeInsert)) {
        this.ownedEditorDraft = { itemId, text: currentEditorText }
        return
      }
    }

    if (this.ownedEditorDraft?.itemId === itemId) {
      this.ownedEditorDraft = null
    }
  }

  private hasQueueItem(itemId: string): boolean {
    return useQueueStore.getState().items.some((entry) => entry.id === itemId)
  }

  /**
   * 派发期间若条目已被用户删除/清空，取消后续提交并尽力清理本次写入残留，
   * 避免已删条目被继续发出或残余文本阻塞后续队列。
   */
  private async cleanupCancelledInsert(
    item: QueueItem,
    editorBeforeInsert?: string,
  ): Promise<void> {
    const currentEditorText = this.promptManager.getCurrentEditorContent()
    const normalizedCurrent = this.normalizeContent(currentEditorText)
    if (!normalizedCurrent) return

    const insertedByOphel =
      this.isItemContentInEditor(item) ||
      (editorBeforeInsert !== undefined &&
        normalizedCurrent !== this.normalizeContent(editorBeforeInsert))
    if (!insertedByOphel) return

    try {
      await this.promptManager.clearEditor()
    } catch (error) {
      console.error("[QueueDispatcher] 取消已删条目时清理宿主编辑器失败:", error)
    }
  }

  private completeItem(itemId: string): void {
    this.sendingRetryCounts.delete(itemId)
    if (this.ownedEditorDraft?.itemId === itemId) {
      this.ownedEditorDraft = null
    }
    const store = useQueueStore.getState()
    store.updateStatus(itemId, "sent")
    store.remove(itemId)
  }

  private markItemFailed(itemId: string, reason: string, editorBeforeInsert?: string): void {
    this.sendingRetryCounts.delete(itemId)
    const store = useQueueStore.getState()
    const item = store.items.find((entry) => entry.id === itemId)
    if (!item) return
    this.updateOwnedEditorDraftOnFailure(itemId, item, editorBeforeInsert)
    console.warn(`[QueueDispatcher] ${reason}，已标记失败:`, itemId)
    store.updateStatus(itemId, "failed")
    showToast(t("queueItemFailed"), 3500)
  }

  /**
   * 正在恢复的条目不再匹配编辑器内容时的统一收尾：
   * - 编辑器已清空：视为站点已消费或用户手动清空，静默移除并等待回复稳定；
   * - 编辑器仍有其他内容：视为用户改过内容，移除并提示未发送。
   */
  private dropDivergedSendingItem(itemId: string): void {
    const hasRemainingEditorText = Boolean(this.promptManager.getCurrentEditorContent().trim())
    if (hasRemainingEditorText) {
      showToast(t("queueEditedNotSent"))
    }
    this.completeItem(itemId)
    if (!hasRemainingEditorText) {
      this.startPostSubmitWait()
    }
  }

  /**
   * 在 isDispatching 互斥锁内清空宿主编辑器，以编辑器实际已无内容作为清理成功依据。
   */
  private async clearEditorWithLock(): Promise<boolean> {
    this.isDispatching = true
    try {
      await this.promptManager.clearEditor()
    } catch (error) {
      console.error("[QueueDispatcher] 清理宿主编辑器失败:", error)
    } finally {
      this.isDispatching = false
    }
    return !this.promptManager.hasEditorContent()
  }

  // ==================== 轮询与自动派发 ====================

  private async tick(): Promise<void> {
    if (this.isDispatching || this.postSubmitWaitPromise) return

    const state = useQueueStore.getState()
    if (state.isPaused) {
      this.idleCount = 0
      return
    }

    // 有正在发送的条目时优先恢复，不允许继续消费后续步骤
    const sendingItem = state.items.find((i) => i.status === "sending")
    if (sendingItem) {
      await this.recoverSendingItem(sendingItem)
      return
    }

    // 存在发送失败项时暂停继续消费后续 pending 项，避免乱序发送或连续失败导致队列静默蒸发
    if (state.items.some((i) => i.status === "failed")) {
      this.idleCount = 0
      return
    }

    if (!state.items.some((i) => i.status === "pending")) {
      this.idleCount = 0
      return
    }

    // 输入框已有内容时不从队列取下一条，避免覆盖用户输入或上一条未成功发送的内容
    if (this.promptManager.hasEditorContent()) {
      this.idleCount = 0
      return
    }

    if (this.adapter.isGenerating({ bypassCache: true })) {
      this.idleCount = 0
      return
    }

    this.idleCount++
    if (this.idleCount >= this.IDLE_THRESHOLD) {
      this.idleCount = 0
      await this.dispatchNext()
    }
  }

  private async dispatchNext(): Promise<void> {
    if (this.isDispatching) return

    const store = useQueueStore.getState()
    const item = store.dequeue()
    if (!item) return

    this.isDispatching = true
    try {
      // 二次确认：防止 tick() 到此处的时间差内 AI 开始生成
      if (this.adapter.isGenerating({ bypassCache: true })) {
        store.updateStatus(item.id, "pending")
        this.idleCount = 0
        return
      }

      const { contentToSend } = this.preparePromptContent(item.content, item.metadata)
      const { ok: insertOk, editorBeforeInsert } = await this.insertWithSnapshot(contentToSend)
      if (!this.hasQueueItem(item.id)) {
        await this.cleanupCancelledInsert(item, editorBeforeInsert)
        return
      }
      if (!insertOk) {
        this.markItemFailed(item.id, "插入提示词失败", editorBeforeInsert)
        return
      }

      if ((item.metadata?.runMode ?? "enqueue") === "insert") {
        this.completeItem(item.id)
        return
      }

      const submitOk = await this.promptManager.submitPrompt(this.getSubmitShortcut())
      if (!submitOk) {
        if (!this.hasQueueItem(item.id)) {
          await this.cleanupCancelledInsert(item, editorBeforeInsert)
        } else if (this.isItemContentInEditor(item)) {
          store.updateStatus(item.id, "sending")
        } else {
          this.dropDivergedSendingItem(item.id)
        }
        this.idleCount = 0
        return
      }

      this.completeItem(item.id)
      this.startPostSubmitWait()
    } catch (error) {
      console.error("[QueueDispatcher] 发送失败:", error)
      store.updateStatus(item.id, this.isItemContentInEditor(item) ? "sending" : "pending")
      this.idleCount = 0
    } finally {
      this.isDispatching = false
    }
  }

  private async recoverSendingItem(item: QueueItem): Promise<void> {
    if (this.isDispatching) return

    if (this.adapter.isGenerating({ bypassCache: true })) {
      this.idleCount = 0
      return
    }

    if (!this.isItemContentInEditor(item)) {
      this.dropDivergedSendingItem(item.id)
      this.idleCount = 0
      return
    }

    this.idleCount++
    if (this.idleCount < this.IDLE_THRESHOLD) return

    this.idleCount = 0
    this.isDispatching = true
    const attempt = (this.sendingRetryCounts.get(item.id) ?? 0) + 1
    this.sendingRetryCounts.set(item.id, attempt)

    try {
      const rawEditorContent = this.promptManager.getCurrentEditorContent()
      // 必须基于队列项原始内容构造重同步文本，避免 contenteditable 段落读回丢失换行
      const { contentToSend } = this.preparePromptContent(item.content, item.metadata)

      const markerKind = item.metadata?.quoteMarkerKind
      const editorWithMarker = appendQuickQuoteMarker(
        rawEditorContent,
        item.metadata?.quoteRef,
        markerKind ? { kind: markerKind } : undefined,
      )
      const missingQuoteMarker =
        Boolean(editorWithMarker) && editorWithMarker !== rawEditorContent.trim()

      // 若缺少 quote marker、发送按钮持续不可用或已进入二次重试，重新插入以同步框架输入态
      const needsResync =
        missingQuoteMarker || !this.promptManager.hasEnabledSubmitButton() || attempt > 1
      let resyncEditorBeforeInsert: string | undefined
      if (needsResync && contentToSend) {
        const { ok: insertOk, editorBeforeInsert } = await this.insertWithSnapshot(contentToSend)
        resyncEditorBeforeInsert = editorBeforeInsert
        if (!this.hasQueueItem(item.id)) {
          await this.cleanupCancelledInsert(item, editorBeforeInsert)
          return
        }
        if (!insertOk) {
          // 绝不提交未通过插入校验的内容；编辑器内容偏离原项或达到重试上限时立即标 failed
          if (!this.isItemContentInEditor(item) || attempt >= this.MAX_SENDING_RECOVER_ATTEMPTS) {
            this.markItemFailed(item.id, "重同步插入失败", editorBeforeInsert)
          }
          return
        }
      }

      if ((item.metadata?.runMode ?? "enqueue") === "insert") {
        this.completeItem(item.id)
        return
      }

      const submitOk = await this.promptManager.submitPrompt(this.getSubmitShortcut())
      if (submitOk) {
        this.completeItem(item.id)
        this.startPostSubmitWait()
        return
      }

      if (!this.hasQueueItem(item.id)) {
        await this.cleanupCancelledInsert(item, resyncEditorBeforeInsert)
        return
      }

      if (!this.isItemContentInEditor(item)) {
        this.dropDivergedSendingItem(item.id)
        return
      }

      if (attempt >= this.MAX_SENDING_RECOVER_ATTEMPTS) {
        this.markItemFailed(item.id, "发送重试超限")
      }
    } catch (error) {
      console.error("[QueueDispatcher] 重试发送失败:", error)
      if (attempt >= this.MAX_SENDING_RECOVER_ATTEMPTS) {
        this.markItemFailed(item.id, "发送重试异常")
      }
    } finally {
      this.isDispatching = false
    }
  }

  // ==================== 提交后回复静默期等待 ====================

  private getConversationActivitySignature(): string {
    const responseSelector = this.adapter.getResponseContainerSelector()
    let root: ParentNode | Element | null = this.adapter.getScrollContainer()

    if (!root && responseSelector) {
      try {
        root = document.querySelector(responseSelector)
      } catch {
        root = null
      }
    }

    const element = root instanceof Element ? root : document.body
    const text = element.textContent || ""
    return `${text.length}:${text.slice(Math.max(0, text.length - 400))}`
  }

  private async waitForConversationIdleAfterSubmit(signal: AbortSignal): Promise<void> {
    const startedAt = Date.now()
    let lastActivityAt = startedAt
    let lastSignature = this.getConversationActivitySignature()
    let sawGenerating = this.adapter.isGenerating({ bypassCache: true })

    while (!signal.aborted && Date.now() - startedAt < this.POST_SUBMIT_MAX_WAIT_MS) {
      await new Promise((resolve) => setTimeout(resolve, 500))
      if (signal.aborted) return

      const now = Date.now()
      const isGenerating = this.adapter.isGenerating({ bypassCache: true })
      if (isGenerating) {
        sawGenerating = true
        lastActivityAt = now
      }

      const signature = this.getConversationActivitySignature()
      if (signature !== lastSignature) {
        lastSignature = signature
        lastActivityAt = now
      }

      const waited = now - startedAt
      const quietFor = now - lastActivityAt
      const generationWasObservable = sawGenerating || waited >= this.GENERATION_START_GRACE_MS

      if (
        waited >= this.POST_SUBMIT_MIN_WAIT_MS &&
        quietFor >= this.POST_SUBMIT_QUIET_MS &&
        !isGenerating &&
        generationWasObservable
      ) {
        return
      }
    }
  }

  private startPostSubmitWait(restart = false): void {
    if (this.postSubmitWaitPromise) {
      if (!restart) return
      this.postSubmitAbortController?.abort()
      this.postSubmitWaitPromise = null
    }

    const controller = new AbortController()
    this.postSubmitAbortController = controller

    this.postSubmitWaitPromise = this.waitForConversationIdleAfterSubmit(controller.signal)
      .catch((error) => {
        console.error("[QueueDispatcher] 等待回复结束失败:", error)
      })
      .finally(() => {
        if (this.postSubmitAbortController === controller) {
          this.postSubmitWaitPromise = null
          this.postSubmitAbortController = null
          this.idleCount = 0
        }
      })
  }

  // ==================== 外部交互动作（直接发送 / 插队 / 重试 / 移除 / 清空） ====================

  /**
   * 立即发送一条提示词（不入队，直接发送）；
   * 传入 recordFailureInQueue 时在互斥临界区内原子登记为 failed 项并关联插入前编辑器文本。
   */
  async sendImmediately(
    content: string,
    submitShortcut?: "enter" | "ctrlEnter",
    metadata?: QueueItem["metadata"],
    options?: { recordFailureInQueue?: boolean },
  ): Promise<boolean> {
    if (this.isDispatching) return false

    this.isDispatching = true
    this.idleCount = 0
    let editorBeforeInsert: string | undefined
    try {
      const { visibleContent, contentToSend } = this.preparePromptContent(content, metadata)
      const insertResult = await this.insertWithSnapshot(contentToSend)
      editorBeforeInsert = insertResult.editorBeforeInsert
      if (!insertResult.ok) {
        if (options?.recordFailureInQueue) {
          this.markImmediateSendFailed(content, metadata, editorBeforeInsert)
        }
        return false
      }

      const submitOk = await this.promptManager.submitPrompt(submitShortcut)
      if (this.isSubmitConsumed(submitOk, visibleContent)) {
        this.startPostSubmitWait(true)
        return true
      }

      if (options?.recordFailureInQueue) {
        this.markImmediateSendFailed(content, metadata, editorBeforeInsert)
      }
      return false
    } catch (error) {
      console.error("[QueueDispatcher] 立即发送失败:", error)
      if (options?.recordFailureInQueue) {
        this.markImmediateSendFailed(content, metadata, editorBeforeInsert)
      }
      return false
    } finally {
      this.isDispatching = false
    }
  }

  /**
   * 强行发送队列中指定条目（插队）：
   * - AI 正在生成或调度器忙碌时，直接将该项置顶为下一条优先发送，不强撞宿主发送按钮也不冻结队列；
   * - AI 空闲时立即插入并提交：成功移除并等待回复，失败原位标 failed。
   */
  async forceSendItem(itemId: string, submitShortcut?: "enter" | "ctrlEnter"): Promise<boolean> {
    const store = useQueueStore.getState()
    if (this.adapter.isGenerating({ bypassCache: true }) || this.isBusy()) {
      const pendingItem = store.items.find(
        (entry) => entry.id === itemId && entry.status === "pending",
      )
      if (!pendingItem) return false
      store.moveToFront(itemId)
      if (!this.isRunning()) {
        this.start()
      }
      showToast(t("queueMovedToFront"), 2000)
      return true
    }

    const item = store.items.find((entry) => entry.id === itemId)
    if (!item) return false

    this.isDispatching = true
    this.idleCount = 0
    this.sendingRetryCounts.delete(item.id)
    if (this.ownedEditorDraft?.itemId === item.id) {
      this.ownedEditorDraft = null
    }
    store.updateStatus(item.id, "sending")

    let editorBeforeInsert: string | undefined
    try {
      const { visibleContent, contentToSend } = this.preparePromptContent(
        item.content,
        item.metadata,
      )
      const insertResult = await this.insertWithSnapshot(contentToSend)
      editorBeforeInsert = insertResult.editorBeforeInsert
      if (!this.hasQueueItem(item.id)) {
        await this.cleanupCancelledInsert(item, editorBeforeInsert)
        return false
      }
      if (!insertResult.ok) {
        this.markItemFailed(item.id, "强行发送插入失败", editorBeforeInsert)
        return false
      }

      const submitOk = await this.promptManager.submitPrompt(submitShortcut)
      if (this.isSubmitConsumed(submitOk, visibleContent)) {
        this.completeItem(item.id)
        this.startPostSubmitWait(true)
        return true
      }

      if (!this.hasQueueItem(item.id)) {
        await this.cleanupCancelledInsert(item, editorBeforeInsert)
        return false
      }

      this.markItemFailed(item.id, "强行发送提交失败", editorBeforeInsert)
      return false
    } catch (error) {
      console.error("[QueueDispatcher] 强行发送失败:", error)
      this.markItemFailed(item.id, "强行发送异常", editorBeforeInsert)
      return false
    } finally {
      this.isDispatching = false
    }
  }

  /**
   * 将一次直接发送失败的内容登记在队列头部为 failed 项，避免用户输入静默丢失。
   */
  markImmediateSendFailed(
    content: string,
    metadata?: QueueItem["metadata"],
    editorBeforeInsert?: string,
  ): QueueItem {
    const store = useQueueStore.getState()
    const item = store.enqueueFront(content, metadata)
    this.markItemFailed(item.id, "立即发送失败", editorBeforeInsert)
    if (!this.isRunning()) {
      this.start()
    }
    return item
  }

  /**
   * 移除队列条目：始终尊重用户的删除操作；若移除的是 failed/sending 条目且输入框残留其
   * 未经手动改动的草稿，尝试尽力清空输入框（清理失败时不回滚删除，避免锁死删除按钮）。
   */
  async removeItem(itemId: string, options?: { withUndo?: boolean }): Promise<void> {
    const store = useQueueStore.getState()
    const item = store.items.find((entry) => entry.id === itemId)
    const ownedDraftMatches =
      this.ownedEditorDraft?.itemId === itemId && this.isTextInEditor(this.ownedEditorDraft.text)
    const shouldClearEditor =
      Boolean(item) &&
      (item!.status === "failed" || item!.status === "sending") &&
      (this.isItemContentInEditor(item!) || ownedDraftMatches)

    this.sendingRetryCounts.delete(itemId)
    if (this.ownedEditorDraft?.itemId === itemId) {
      this.ownedEditorDraft = null
    }
    if (options?.withUndo) {
      store.removeWithUndo(itemId)
    } else {
      store.remove(itemId)
    }

    if (shouldClearEditor && !this.isDispatching) {
      const cleared = await this.clearEditorWithLock()
      if (!cleared) {
        console.warn("[QueueDispatcher] 移除条目后未能自动清空宿主输入框，请手动清理后继续")
      }
    }
  }

  async clearAll(options?: { withUndo?: boolean }): Promise<number> {
    const store = useQueueStore.getState()
    const shouldClearEditor = store.items.some(
      (item) =>
        (item.status === "failed" || item.status === "sending") &&
        (this.isItemContentInEditor(item) ||
          (this.ownedEditorDraft?.itemId === item.id &&
            this.isTextInEditor(this.ownedEditorDraft.text))),
    )

    this.sendingRetryCounts.clear()
    this.ownedEditorDraft = null
    this.idleCount = 0

    let clearedCount = 0
    if (options?.withUndo) {
      clearedCount = store.clearWithUndo()
    } else {
      clearedCount = store.items.length
      store.clear()
    }

    if (shouldClearEditor && !this.isDispatching) {
      const cleared = await this.clearEditorWithLock()
      if (!cleared) {
        console.warn("[QueueDispatcher] 清空队列后未能自动清空宿主输入框，请手动清理后继续")
      }
    }

    return clearedCount
  }

  /**
   * 重试一条 failed 队列项：
   * - 若当前内容仍在输入框中：转为 sending 并立即触发一次恢复（保留 runMode: "insert"）；
   * - 若输入框残留本条之前的旧失败/残缺草稿：先持锁清场，清理成功后再转 pending 派发；
   * - 否则直接转 pending 并尝试立即派发。
   */
  async retryItem(itemId: string): Promise<boolean> {
    if (this.isDispatching) return false

    const store = useQueueStore.getState()
    const item = store.items.find((entry) => entry.id === itemId && entry.status === "failed")
    if (!item) return false

    this.sendingRetryCounts.delete(item.id)
    this.idleCount = 0
    if (!this.isRunning()) {
      this.start()
    }

    if (this.isItemContentInEditor(item)) {
      if (this.ownedEditorDraft?.itemId === item.id) {
        this.ownedEditorDraft = null
      }
      store.updateStatus(item.id, "sending")
      if (!store.isPaused && !this.postSubmitWaitPromise && !this.adapter.isGenerating()) {
        this.idleCount = this.IDLE_THRESHOLD - 1
        await this.recoverSendingItem({ ...item, status: "sending" })
      }
      return true
    }

    if (
      this.ownedEditorDraft?.itemId === item.id &&
      this.isTextInEditor(this.ownedEditorDraft.text)
    ) {
      const cleared = await this.clearEditorWithLock()
      if (!cleared) {
        // 清场失败：条目从未离开 failed 状态，更新残余文本后提示用户即可，无需回滚 store
        const leftover = this.promptManager.getCurrentEditorContent()
        if (this.normalizeContent(leftover)) {
          this.ownedEditorDraft = { itemId: item.id, text: leftover }
        }
        showToast(t("queueItemFailed"), 3500)
        return false
      }
      if (this.ownedEditorDraft?.itemId === item.id) {
        this.ownedEditorDraft = null
      }
    }

    // 重新确认条目在清场等待期间未被用户移除或改状态
    const latestState = useQueueStore.getState()
    const latestItem = latestState.items.find(
      (entry) => entry.id === item.id && entry.status === "failed",
    )
    if (!latestItem) return false

    if (this.ownedEditorDraft?.itemId === item.id) {
      this.ownedEditorDraft = null
    }
    latestState.updateStatus(item.id, "pending")
    if (
      !latestState.isPaused &&
      !this.isDispatching &&
      !this.postSubmitWaitPromise &&
      !this.adapter.isGenerating({ bypassCache: true })
    ) {
      await this.processNextNow()
    }
    return true
  }

  /** 当 AI 当前空闲时，立即处理一条队列任务，不等待轮询防抖 */
  async processNextNow(): Promise<boolean> {
    const state = useQueueStore.getState()

    if (state.isPaused) return false
    if (this.isDispatching) return false
    if (this.postSubmitWaitPromise) return false
    if (this.adapter.isGenerating({ bypassCache: true })) return false
    if (this.promptManager.hasEditorContent()) return false

    if (state.items.some((item) => item.status === "sending" || item.status === "failed")) {
      return false
    }

    if (!state.items.some((item) => item.status === "pending")) return false

    this.idleCount = 0
    await this.dispatchNext()
    return true
  }
}
