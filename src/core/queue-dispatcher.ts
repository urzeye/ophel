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

export class QueueDispatcher {
  private adapter: SiteAdapter
  private promptManager: PromptManager
  private readonly pollingTasks = new PollingTaskRegistry()
  private idleCount = 0 // 连续空闲计数
  private isDispatching = false
  private sendingRetryCounts = new Map<string, number>()
  private failedEditorSnapshots = new Map<string, string>()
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

  /**
   * 启动调度循环
   */
  start(): void {
    if (this.isRunning()) return // 已在运行
    this.idleCount = 0
    this.pollingTasks.start({
      name: this.POLL_TASK_NAME,
      intervalMs: this.POLL_INTERVAL,
      runWhenHidden: true,
      run: () => this.tick(),
    })
  }

  /**
   * 停止调度循环
   */
  stop(): void {
    this.pollingTasks.stop(this.POLL_TASK_NAME)
    this.idleCount = 0
    this.sendingRetryCounts.clear()
    this.failedEditorSnapshots.clear()
    // 中断提交后等待轮询，避免停止后仍在后台跑满 10 分钟
    this.postSubmitAbortController?.abort()
  }

  /**
   * 检查是否正在运行
   */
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

  /**
   * 每秒执行的轮询逻辑
   */
  private async tick(): Promise<void> {
    if (this.isDispatching) return
    if (this.postSubmitWaitPromise) return

    const state = useQueueStore.getState()

    if (state.isPaused) {
      this.idleCount = 0
      return
    }

    // 如果有正在发送的，优先恢复这条，不允许继续消费后续步骤。
    const sendingItems = state.items.filter((i) => i.status === "sending")
    if (sendingItems.length > 0) {
      await this.recoverSendingItem(sendingItems[0])
      return
    }

    // 存在发送失败项时暂停继续消费后续 pending 项，避免乱序发送或连续失败导致队列静默蒸发；
    // 等待用户在队列浮层中重试或移除失败项后再继续。
    if (state.items.some((i) => i.status === "failed")) {
      this.idleCount = 0
      return
    }

    // 如果队列为空，重置计数
    const pendingItems = state.items.filter((i) => i.status === "pending")
    if (pendingItems.length === 0) {
      this.idleCount = 0
      return
    }

    // 输入框已有内容时不从队列取下一条，避免覆盖用户输入或上一条未成功发送的内容。
    if (this.promptManager.hasEditorContent()) {
      this.idleCount = 0
      return
    }

    // 检测 AI 是否正在生成
    const isGenerating = this.adapter.isGenerating()

    if (isGenerating) {
      // AI 正在生成，重置空闲计数
      this.idleCount = 0
      return
    }

    // AI 空闲，增加空闲计数
    this.idleCount++

    // 防抖：连续 N 次检测到空闲才发送
    if (this.idleCount >= this.IDLE_THRESHOLD) {
      this.idleCount = 0
      await this.dispatchNext()
    }
  }

  /**
   * 从队列头部取出一条提示词并发送
   */
  private async dispatchNext(): Promise<void> {
    if (this.isDispatching) return

    const store = useQueueStore.getState()
    const item = store.dequeue()
    if (!item) return

    this.isDispatching = true
    try {
      // 二次确认：插入前再次检查 AI 是否真的空闲
      // 防止从 tick() 到这里的时间差内 AI 开始生成
      if (this.adapter.isGenerating()) {
        // AI 已经在生成了，把项目放回队列
        store.updateStatus(item.id, "pending")
        this.idleCount = 0
        return
      }

      // 发送内容必须携带 quick quote marker，刷新后才能从站点消息自身恢复锚点。
      // 同时登记纯正文，作为 AI Studio 等站点发送后改写/移除 marker 的当前页 fallback。
      const visibleContent = stripQuickQuoteMarkers(item.content)
      rememberQuickQuoteReferenceForContent(visibleContent, item.metadata?.quoteRef)
      const markerKind = item.metadata?.quoteMarkerKind
      const contentToSend = appendQuickQuoteMarker(
        item.content,
        item.metadata?.quoteRef,
        markerKind ? { kind: markerKind } : undefined,
      )
      const editorBeforeInsert = this.promptManager.getCurrentEditorContent()
      const insertOk = await this.promptManager.insertPrompt(contentToSend)
      if (!insertOk) {
        this.markItemFailed(item.id, "插入提示词失败", editorBeforeInsert)
        return
      }

      // 检查 runMode
      const runMode = item.metadata?.runMode ?? "enqueue"

      // "insert" 模式：只插入不发送
      if (runMode === "insert") {
        this.completeItem(item.id)
        return
      }

      // "enqueue" 或 "send-or-queue" 模式：插入后自动发送
      // 获取当前用户的快捷键设置
      const submitShortcut =
        useSettingsStore.getState().settings.features?.prompts?.submitShortcut ?? "enter"

      // 提交发送
      const submitOk = await this.promptManager.submitPrompt(submitShortcut)
      if (!submitOk) {
        // 插入后确认超时分两类：内容仍在编辑器中才保留 sending 等待重试；
        // 编辑器已清空通常表示站点已接收，只是确认窗口太短。
        if (this.isItemContentInEditor(item)) {
          store.updateStatus(item.id, "sending")
        } else {
          this.completeItem(item.id)
          this.startPostSubmitWait()
        }
        this.idleCount = 0
        return
      }

      // 发送已经确认，先从队列 UI 中移除；调度器内部继续等待回复结束后再释放下一条。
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

  private completeItem(itemId: string): void {
    this.sendingRetryCounts.delete(itemId)
    this.failedEditorSnapshots.delete(itemId)
    const store = useQueueStore.getState()
    store.updateStatus(itemId, "sent")
    store.remove(itemId)
  }

  private resolveFailedEditorSnapshot(
    item: QueueItem | undefined,
    editorBeforeInsert?: string,
  ): string | null {
    if (item && this.isItemContentInEditor(item)) {
      return item.content
    }

    if (editorBeforeInsert === undefined) return null

    // 仅当失败的 insertPrompt 确实改动了编辑器且留下非空残缺文本时，
    // 才记录残留快照以便重试/移除清场，绝不误清用户原有手动草稿。
    const currentEditorText = this.promptManager.getCurrentEditorContent()
    const normalizedCurrent = this.normalizeContent(currentEditorText)
    if (!normalizedCurrent) return null

    if (normalizedCurrent === this.normalizeContent(editorBeforeInsert)) return null

    return currentEditorText
  }

  private markItemFailed(itemId: string, reason: string, editorBeforeInsert?: string): void {
    this.sendingRetryCounts.delete(itemId)
    const store = useQueueStore.getState()
    const item = store.items.find((entry) => entry.id === itemId)
    const snapshot = this.resolveFailedEditorSnapshot(item, editorBeforeInsert)
    if (snapshot) {
      this.failedEditorSnapshots.set(itemId, snapshot)
    } else {
      this.failedEditorSnapshots.delete(itemId)
    }
    console.warn(`[QueueDispatcher] ${reason}，已标记失败:`, itemId)
    store.updateStatus(itemId, "failed")
    showToast(t("queueItemFailed"), 3500)
  }

  private async recoverSendingItem(item: QueueItem): Promise<void> {
    if (this.isDispatching) return

    if (this.adapter.isGenerating()) {
      this.idleCount = 0
      return
    }

    if (!this.isItemContentInEditor(item)) {
      // 编辑器已清空：可能是站点已消费或用户手动清空，保持静默丢弃并等待本轮回复稳定后再发下一条。
      // 编辑器里还有内容但不匹配：说明用户改过内容，为避免误发送而丢弃，
      // 但必须提示用户这条队列项并未发出，不能伪装成已发送
      const hasRemainingEditorText = Boolean(this.promptManager.getCurrentEditorContent().trim())
      if (hasRemainingEditorText) {
        showToast(t("queueEditedNotSent"))
      }
      this.completeItem(item.id)
      if (!hasRemainingEditorText) {
        this.startPostSubmitWait()
      }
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
      const submitShortcut =
        useSettingsStore.getState().settings.features?.prompts?.submitShortcut ?? "enter"
      const rawEditorContent = this.promptManager.getCurrentEditorContent()
      const markerKind = item.metadata?.quoteMarkerKind
      // 必须基于队列项原始内容构造重同步文本，不能直接读回 getCurrentEditorContent()：
      // contenteditable 段落（<p>）的 textContent 会丢失换行，直接重插会破坏多行提示词格式。
      const contentToSend = appendQuickQuoteMarker(
        item.content,
        item.metadata?.quoteRef,
        markerKind ? { kind: markerKind } : undefined,
      )
      rememberQuickQuoteReferenceForContent(
        stripQuickQuoteMarkers(contentToSend),
        item.metadata?.quoteRef,
      )

      const editorWithMarker = appendQuickQuoteMarker(
        rawEditorContent,
        item.metadata?.quoteRef,
        markerKind ? { kind: markerKind } : undefined,
      )
      const missingQuoteMarker =
        Boolean(editorWithMarker) && editorWithMarker !== rawEditorContent.trim()

      // 若缺少 quote marker、之前 DOM 回退写入未触发框架输入态（发送按钮持续不可用）或已进入二次重试，
      // 主动重新执行 insertPrompt 触发框架事件同步，避免普通项陷入每 2 秒空转死锁。
      const needsResync =
        missingQuoteMarker || !this.promptManager.hasEnabledSubmitButton() || attempt > 1
      if (needsResync && contentToSend) {
        const insertOk = await this.promptManager.insertPrompt(contentToSend)
        if (!insertOk) {
          // 重同步插入失败后编辑器可能残留截断文本或被清空，绝不能继续提交误发残缺内容；
          // 若编辑器内容已偏离原队列项，立刻标 failed 并记录残留快照，避免下轮 tick 误判为已编辑/已发送而丢弃条目。
          if (!this.isItemContentInEditor(item) || attempt >= this.MAX_SENDING_RECOVER_ATTEMPTS) {
            this.markItemFailed(item.id, "重同步插入失败", rawEditorContent)
          }
          return
        }
      }

      // 仅插入模式（如混合 Prompt Chain 的草稿步骤）恢复/重同步成功后只完成条目、绝不自动提交
      if ((item.metadata?.runMode ?? "enqueue") === "insert") {
        this.completeItem(item.id)
        return
      }

      const submitOk = await this.promptManager.submitPrompt(submitShortcut)
      if (submitOk) {
        this.completeItem(item.id)
        this.startPostSubmitWait()
        return
      }

      if (!this.isItemContentInEditor(item)) {
        const hasRemainingEditorText = Boolean(this.promptManager.getCurrentEditorContent().trim())
        if (hasRemainingEditorText) {
          showToast(t("queueEditedNotSent"))
        }
        this.completeItem(item.id)
        if (!hasRemainingEditorText) {
          this.startPostSubmitWait()
        }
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
    let sawGenerating = this.adapter.isGenerating()

    while (!signal.aborted && Date.now() - startedAt < this.POST_SUBMIT_MAX_WAIT_MS) {
      await new Promise((resolve) => setTimeout(resolve, 500))
      if (signal.aborted) return

      const now = Date.now()
      const isGenerating = this.adapter.isGenerating()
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

  /**
   * 立即发送一条提示词（不入队，直接发送）
   * 用于 AI 空闲时的直接发送场景或用户主动插队强制发送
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
      const visibleContent = stripQuickQuoteMarkers(content)
      rememberQuickQuoteReferenceForContent(visibleContent, metadata?.quoteRef)
      const markerKind = metadata?.quoteMarkerKind
      const contentToSend = appendQuickQuoteMarker(
        content,
        metadata?.quoteRef,
        markerKind ? { kind: markerKind } : undefined,
      )
      editorBeforeInsert = this.promptManager.getCurrentEditorContent()
      const insertOk = await this.promptManager.insertPrompt(contentToSend)
      if (!insertOk) {
        if (options?.recordFailureInQueue) {
          this.markImmediateSendFailed(content, metadata, editorBeforeInsert)
        }
        return false
      }

      const submitOk = await this.promptManager.submitPrompt(submitShortcut)
      if (submitOk) {
        this.startPostSubmitWait(true)
        return true
      }

      if (visibleContent.trim().length > 0 && !this.promptManager.hasEditorContent()) {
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
   * 强行发送队列中指定条目（插队），全程受 isDispatching 互斥保护。
   * 保持原条目在队列中的位置：成功后移除并进入 post-submit 等待，失败则原位标为 failed 供用户重试或移除。
   */
  async forceSendItem(itemId: string, submitShortcut?: "enter" | "ctrlEnter"): Promise<boolean> {
    if (this.isDispatching) return false

    const store = useQueueStore.getState()
    const item = store.items.find((entry) => entry.id === itemId)
    if (!item) return false

    this.isDispatching = true
    this.idleCount = 0
    this.sendingRetryCounts.delete(item.id)
    this.failedEditorSnapshots.delete(item.id)
    store.updateStatus(item.id, "sending")

    try {
      const visibleContent = stripQuickQuoteMarkers(item.content)
      rememberQuickQuoteReferenceForContent(visibleContent, item.metadata?.quoteRef)
      const markerKind = item.metadata?.quoteMarkerKind
      const contentToSend = appendQuickQuoteMarker(
        item.content,
        item.metadata?.quoteRef,
        markerKind ? { kind: markerKind } : undefined,
      )
      const editorBeforeInsert = this.promptManager.getCurrentEditorContent()
      const insertOk = await this.promptManager.insertPrompt(contentToSend)
      if (!insertOk) {
        this.markItemFailed(item.id, "强行发送插入失败", editorBeforeInsert)
        return false
      }

      const submitOk = await this.promptManager.submitPrompt(submitShortcut)
      if (
        submitOk ||
        (visibleContent.trim().length > 0 && !this.promptManager.hasEditorContent())
      ) {
        this.completeItem(item.id)
        this.startPostSubmitWait(true)
        return true
      }

      this.markItemFailed(item.id, "强行发送提交失败")
      return false
    } catch (error) {
      console.error("[QueueDispatcher] 强行发送失败:", error)
      this.markItemFailed(item.id, "强行发送异常")
      return false
    } finally {
      this.isDispatching = false
    }
  }

  /**
   * 将一次直接发送失败的内容登记为 failed 队列项并提示用户，避免用户输入静默丢失。
   * 置于队列头部以维持提交顺序：即使发送期间用户又入队了后续提示词，重试时仍优先发出本条。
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
   * 移除队列条目；若移除的是 failed/sending 条目且输入框里仍残留其未经手动改动的文本，
   * 主动清空输入框以便后续 pending 条目继续自动派发。
   */
  async removeItem(itemId: string, options?: { withUndo?: boolean }): Promise<void> {
    const store = useQueueStore.getState()
    const item = store.items.find((entry) => entry.id === itemId)
    const staleFailedSnapshot = this.failedEditorSnapshots.get(itemId)
    this.sendingRetryCounts.delete(itemId)
    this.failedEditorSnapshots.delete(itemId)
    if (options?.withUndo) {
      store.removeWithUndo(itemId)
    } else {
      store.remove(itemId)
    }

    if (
      item &&
      (item.status === "failed" || item.status === "sending") &&
      !this.isDispatching &&
      (this.isItemContentInEditor(item) ||
        (Boolean(staleFailedSnapshot) && this.isTextInEditor(staleFailedSnapshot!)))
    ) {
      await this.promptManager.clearEditor()
    }
  }

  async clearAll(options?: { withUndo?: boolean }): Promise<number> {
    const store = useQueueStore.getState()
    const staleCandidates = store.items
      .filter((item) => item.status === "failed" || item.status === "sending")
      .map((item) => ({
        item,
        staleSnapshot: this.failedEditorSnapshots.get(item.id),
      }))

    this.sendingRetryCounts.clear()
    this.failedEditorSnapshots.clear()
    this.idleCount = 0

    let clearedCount = 0
    if (options?.withUndo) {
      clearedCount = store.clearWithUndo()
    } else {
      clearedCount = store.items.length
      store.clear()
    }

    if (
      !this.isDispatching &&
      staleCandidates.some(
        ({ item, staleSnapshot }) =>
          this.isItemContentInEditor(item) ||
          (Boolean(staleSnapshot) && this.isTextInEditor(staleSnapshot!)),
      )
    ) {
      await this.promptManager.clearEditor()
    }

    return clearedCount
  }

  /**
   * 重试一条标记为 failed 的队列项。
   * - 若该项当前内容仍在输入框中：转为 sending 并立即触发一次重同步恢复；
   * - 若用户编辑了该失败项且输入框中仍残留编辑前的旧失败文本：先清空旧草稿，避免 hasEditorContent() 拦截重试；
   * - 否则放回 pending 并尝试立即派发。
   */
  async retryItem(itemId: string): Promise<boolean> {
    if (this.isDispatching) return false

    const store = useQueueStore.getState()
    const item = store.items.find((entry) => entry.id === itemId && entry.status === "failed")
    if (!item) return false

    const staleFailedSnapshot = this.failedEditorSnapshots.get(item.id)
    this.sendingRetryCounts.delete(item.id)
    this.failedEditorSnapshots.delete(item.id)
    this.idleCount = 0

    if (!this.isRunning()) {
      this.start()
    }

    if (this.isItemContentInEditor(item)) {
      store.updateStatus(item.id, "sending")
      if (!store.isPaused && !this.postSubmitWaitPromise && !this.adapter.isGenerating()) {
        this.idleCount = this.IDLE_THRESHOLD - 1
        await this.recoverSendingItem({ ...item, status: "sending" })
      }
      return true
    }

    // 先同步离开 failed 状态，并在 clearEditor() 期间持有 isDispatching 互斥锁，
    // 避免同帧双击 Retry 绕过清理并发派发，或恢复后把已进入 sending 的条目写回 pending。
    store.updateStatus(item.id, "pending")
    if (staleFailedSnapshot && this.isTextInEditor(staleFailedSnapshot)) {
      this.isDispatching = true
      let clearOk = false
      try {
        clearOk = await this.promptManager.clearEditor()
      } catch (error) {
        console.error("[QueueDispatcher] 重试前清理编辑器失败:", error)
      } finally {
        this.isDispatching = false
      }

      if (!clearOk && this.promptManager.hasEditorContent()) {
        // 清理失败且编辑器仍有残留：若条目未被移除，恢复 failed 状态并保留残留快照，
        // 避免条目留在 pending 失去重试按钮且后续队列被 hasEditorContent() 永久阻塞。
        const currentItem = useQueueStore.getState().items.find((entry) => entry.id === item.id)
        if (currentItem) {
          const leftover = this.promptManager.getCurrentEditorContent()
          const snapshotToKeep = this.normalizeContent(leftover) ? leftover : staleFailedSnapshot
          this.failedEditorSnapshots.set(item.id, snapshotToKeep)
          useQueueStore.getState().updateStatus(item.id, "failed")
          showToast(t("queueItemFailed"), 3500)
        }
        return false
      }
    }

    const latestState = useQueueStore.getState()
    const stillPending = latestState.items.some(
      (entry) => entry.id === item.id && entry.status === "pending",
    )
    if (
      stillPending &&
      !latestState.isPaused &&
      !this.isDispatching &&
      !this.postSubmitWaitPromise &&
      !this.adapter.isGenerating()
    ) {
      await this.processNextNow()
    }
    return true
  }

  /**
   * 当 AI 当前空闲时，立即处理一条队列任务，不等待轮询防抖。
   */
  async processNextNow(): Promise<boolean> {
    const state = useQueueStore.getState()

    if (state.isPaused) return false
    if (this.isDispatching) return false
    if (this.postSubmitWaitPromise) return false
    if (this.adapter.isGenerating()) return false
    if (this.promptManager.hasEditorContent()) return false

    const hasBlockingItem = state.items.some(
      (item) => item.status === "sending" || item.status === "failed",
    )
    if (hasBlockingItem) return false

    const hasPending = state.items.some((item) => item.status === "pending")
    if (!hasPending) return false

    this.idleCount = 0
    await this.dispatchNext()
    return true
  }
}
