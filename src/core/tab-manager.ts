import { type SiteAdapter } from "~adapters/base"
import { NOTIFICATION_SOUND_PRESETS } from "~constants"
import { platform } from "~platform"
import {
  GEMINI_NATIVE_TAB_TITLE_ATTR,
  GEMINI_NATIVE_TAB_TITLE_PATH_ATTR,
  forgetStaleManagedTabTitle,
  forgetManagedTabTitle,
  formatManagedTabTitle,
  getRememberedManagedTabTitle,
  getRememberedStaleManagedTabTitle,
  normalizeConversationTitle,
  rememberStaleManagedTabTitle,
  rememberManagedTabTitle,
  sanitizeConversationTitleCandidate,
} from "~utils/conversation-title"
import { t } from "~utils/i18n"
import {
  EVENT_MONITOR_COMPLETE,
  EVENT_MONITOR_INIT,
  EVENT_MONITOR_READY,
  EVENT_MONITOR_START,
  type MonitorEventPayload,
} from "~utils/messaging"
import { type Settings } from "~utils/storage"
import { showToast } from "~utils/toast"

const BACKGROUND_IDLE_TITLE_UPDATE_INTERVAL_MS = 15_000
const COMPLETED_DOM_OVERRIDE_COOLDOWN_MS = 2_000
const DEFAULT_RENAME_INTERVAL_SECONDS = 5
const NATIVE_TAB_TITLE_ATTR = "data-ophel-native-tab-title"

export class TabManager {
  private adapter: SiteAdapter
  private settings: Settings["tab"]
  // 是否在接管标签页标题（自动重命名或隐私模式）
  private isRunning = false
  // 生成检测是否已启用：通知、提示音、窗口置顶都依赖它，与是否接管标题无关
  private isTrackingGeneration = false
  private intervalId: ReturnType<typeof setTimeout> | null = null
  private titleObserver: MutationObserver | null = null
  private expectedTitle: string | null = null
  private isApplyingManagedTitle = false
  private titleSyncTimer: number | null = null

  // AI 生成状态（简化的状态机）
  private aiState: "idle" | "generating" | "completed" = "idle"
  private lastAiState: "idle" | "generating" | "completed" = "idle"
  private completedAt = 0
  private currentNetworkGenerationPending = false
  private currentNetworkGenerationConfirmed = false
  private generationConfirmationIntervalId: number | null = null
  private currentGenerationUsesDomCompletion = false
  private currentDomCompletionObservedStart = false
  private domCompletionIntervalId: number | null = null
  private domCompletionTrackingStartedAt = 0
  private domCompletionTrackedPath: string | null = null

  // 用户是否在前台看到过生成完成（用于避免误发通知）
  private userSawCompletion = false

  // 用户是否已查看过本轮生成完成的结果（用于 hideStatusWhenRead 功能）
  // true = 用户已查看，不应再显示 ✅；false = 用户尚未查看，可显示 ✅
  private completionViewed = false
  // 纯 DOM 生成检测（无 NetworkMonitor 结束事件的站点）在后台完成后的未读完成标记
  private domUnreadCompletion = false

  // 对话标题缓存（避免读取被污染的标签页标题）
  private lastConversationTitle: string | null = null
  private staleManagedTitleAfterRouteChange: string | null = null
  private staleConversationTitleAfterRouteChange: string | null = null

  // 通知声音
  private notificationAudio: HTMLAudioElement | null = null
  private notificationRepeatTimer: number | null = null
  private notificationPlaybackId = 0

  // 绑定的事件处理函数引用（用于移除）
  private boundHandleMessage: (event: MessageEvent) => void
  private boundVisibilityHandler: () => void
  private boundFocusHandler: () => void
  private boundBlurHandler: () => void
  private readonly handleTitleUpdateTimer = () => {
    this.intervalId = null
    if (!this.shouldRunUpdateLoop()) return

    this.updateTabName()
    this.scheduleNextTitleUpdate()
  }

  constructor(adapter: SiteAdapter, settings: Settings["tab"]) {
    this.adapter = adapter
    // 浅拷贝避免后续 setInterval 原地修改 renameInterval 污染 Zustand settings 对象
    this.settings = { ...settings }

    // 绑定事件处理函数
    this.boundHandleMessage = this.handleMessage.bind(this)
    this.boundVisibilityHandler = this.onVisibilityChange.bind(this)
    this.boundFocusHandler = this.onWindowFocus.bind(this)
    this.boundBlurHandler = this.onWindowBlur.bind(this)

    // Listen to monitor messages from Main World
    window.addEventListener("message", this.boundHandleMessage)

    // 监听页面可见性变化，用于追踪用户是否看到完成状态
    document.addEventListener("visibilitychange", this.boundVisibilityHandler)
    // 补充：监听 window 的 focus/blur 事件，作为 visibilitychange 的备用方案
    // 某些情况下 document.hidden 可能始终返回 false，但 blur/focus 事件仍能正常触发
    window.addEventListener("focus", this.boundFocusHandler)
    window.addEventListener("blur", this.boundBlurHandler)
  }

  updateSettings(settings: Settings["tab"]) {
    const oldInterval = this.settings.renameInterval
    const oldNotificationSettings = {
      showNotification: this.settings.showNotification,
      notificationSound: this.settings.notificationSound,
      notificationSoundPreset: this.settings.notificationSoundPreset,
      notificationVolume: this.settings.notificationVolume,
      notificationRepeatCount: this.settings.notificationRepeatCount,
      notificationRepeatInterval: this.settings.notificationRepeatInterval,
    }
    this.settings = { ...settings }

    if (
      oldNotificationSettings.showNotification !== this.settings.showNotification ||
      oldNotificationSettings.notificationSound !== this.settings.notificationSound ||
      oldNotificationSettings.notificationSoundPreset !== this.settings.notificationSoundPreset ||
      oldNotificationSettings.notificationVolume !== this.settings.notificationVolume ||
      oldNotificationSettings.notificationRepeatCount !== this.settings.notificationRepeatCount ||
      oldNotificationSettings.notificationRepeatInterval !==
        this.settings.notificationRepeatInterval
    ) {
      this.stopNotificationPlayback()
    }

    const shouldManageTitle = this.settings.autoRename || this.settings.privacyMode
    if (shouldManageTitle && !this.isRunning) {
      this.start()
    } else if (!shouldManageTitle && this.isRunning) {
      this.stop()
    }

    // 通知与窗口置顶开关同样决定更新循环是否需要运行
    this.syncUpdateLoop()

    // 如果检测频率变化且正在运行，更新间隔
    if (this.isRunning && oldInterval !== this.settings.renameInterval) {
      this.setInterval(this.settings.renameInterval || 5)
    }

    // 立即强制更新标签页标题（设置变更应即时生效）
    if (this.isRunning) {
      this.updateTabName(true)
    }
  }

  /** 启用生成检测；自动重命名或隐私模式开启时接管标签页标题 */
  start() {
    if (!this.isTrackingGeneration) {
      this.isTrackingGeneration = true
      this.postMonitorInit()
    }

    this.startTitleManagement()
    this.syncUpdateLoop()
  }

  /** 停止接管标签页标题；生成检测与通知照常运行，随 destroy 一起停止 */
  stop() {
    if (!this.isRunning) return

    this.isRunning = false
    this.stopTitleObserver()
    // 路由切换窗口内 expectedTitle 已清空，用 stale 受管标题识别所有权再恢复
    this.restoreNativeTitle(this.expectedTitle ?? this.staleManagedTitleAfterRouteChange)
    this.expectedTitle = null
    this.lastConversationTitle = null
    this.staleManagedTitleAfterRouteChange = null
    this.staleConversationTitleAfterRouteChange = null
    forgetStaleManagedTabTitle()

    this.syncUpdateLoop()
  }

  /**
   * 销毁管理器，移除所有监听器
   */
  destroy() {
    this.isTrackingGeneration = false
    this.stop()
    this.clearTitleUpdateTimer()
    this.stopNotificationPlayback()
    this.resetGenerationConfirmationState()
    this.completedAt = 0
    this.domUnreadCompletion = false
    this.stopTitleObserver()
    window.removeEventListener("message", this.boundHandleMessage)
    document.removeEventListener("visibilitychange", this.boundVisibilityHandler)
    window.removeEventListener("focus", this.boundFocusHandler)
    window.removeEventListener("blur", this.boundBlurHandler)
  }

  /**
   * 更新检测频率
   */
  setInterval(intervalSeconds: number) {
    if (!this.isRunning) return

    this.settings.renameInterval = intervalSeconds
    this.scheduleNextTitleUpdate(true)
  }

  private startTitleManagement() {
    if (this.isRunning || !(this.settings.autoRename || this.settings.privacyMode)) return

    // 检查适配器是否支持标签页重命名
    if (this.adapter.supportsTabRename && !this.adapter.supportsTabRename()) {
      return
    }

    // 扩展被浏览器直接停用时不会执行 destroy；重注入先释放上次接管的标题。
    const rememberedTitle = getRememberedManagedTabTitle()
    if (
      rememberedTitle &&
      document.title === rememberedTitle &&
      document.documentElement.hasAttribute(NATIVE_TAB_TITLE_ATTR)
    ) {
      this.restoreNativeTitle(rememberedTitle)
    }

    this.isRunning = true
    this.startTitleObserver()
    this.updateTabName()
  }

  /** 网络监控的生成检测配置；没有配置的站点只靠更新循环里的 DOM 兜底检测 */
  private postMonitorInit() {
    const config = this.adapter.getNetworkMonitorConfig
      ? this.adapter.getNetworkMonitorConfig()
      : null
    if (!config) return

    window.postMessage(
      {
        type: EVENT_MONITOR_INIT,
        payload: {
          urlPatterns: config.urlPatterns,
          urlPathEndsWith: config.urlPathEndsWith,
          silenceThreshold: config.silenceThreshold,
          requestBodyRules: config.requestBodyRules,
        },
      },
      "*",
    )
  }

  /**
   * 更新循环兼做标题刷新与 DOM 兜底的完成检测：接管标题时一直运行；
   * 停止接管标题后只为通知与窗口置顶保留，两者都关闭时停掉。
   */
  private shouldRunUpdateLoop(): boolean {
    if (!this.isTrackingGeneration) return false
    return (
      this.isRunning ||
      this.settings.showNotification ||
      (this.settings.autoFocus && platform.hasCapability("windowFocus"))
    )
  }

  /** 按 shouldRunUpdateLoop 启停更新循环（使用可配置的检测频率，后台空闲时自动降频） */
  private syncUpdateLoop() {
    if (this.shouldRunUpdateLoop()) {
      this.scheduleNextTitleUpdate()
    } else {
      this.clearTitleUpdateTimer()
    }
  }

  private scheduleNextTitleUpdate(reset = false) {
    if (!this.shouldRunUpdateLoop()) return

    if (this.intervalId) {
      if (!reset) return
      clearTimeout(this.intervalId)
      this.intervalId = null
    }

    this.intervalId = setTimeout(this.handleTitleUpdateTimer, this.getTitleUpdateDelayMs())
  }

  private clearTitleUpdateTimer() {
    if (this.intervalId) {
      clearTimeout(this.intervalId)
      this.intervalId = null
    }
  }

  private getTitleUpdateDelayMs(): number {
    const configuredIntervalMs =
      Math.max(1, this.settings.renameInterval || DEFAULT_RENAME_INTERVAL_SECONDS) * 1000

    if (this.shouldUseBackgroundIdleTitleUpdateInterval()) {
      return Math.max(configuredIntervalMs, BACKGROUND_IDLE_TITLE_UPDATE_INTERVAL_MS)
    }

    return configuredIntervalMs
  }

  private shouldUseBackgroundIdleTitleUpdateInterval(): boolean {
    if (!this.isUserAway()) return false

    return (
      this.aiState !== "generating" &&
      this.lastAiState !== "generating" &&
      !this.currentNetworkGenerationPending &&
      !this.currentGenerationUsesDomCompletion &&
      this.generationConfirmationIntervalId === null &&
      this.domCompletionIntervalId === null
    )
  }

  /**
   * 重置对话标题缓存
   * 用于 SPA 切换对话时清除旧的对话标题
   */
  resetConversationTitleCache() {
    const currentDocumentTitle = normalizeConversationTitle(document.title)
    const previousManagedTitle =
      normalizeConversationTitle(this.expectedTitle) ||
      normalizeConversationTitle(getRememberedManagedTabTitle())
    const previousConversationTitle = normalizeConversationTitle(this.lastConversationTitle)
    const parsedPreviousConversationTitle =
      currentDocumentTitle && currentDocumentTitle === previousManagedTitle
        ? sanitizeConversationTitleCandidate(currentDocumentTitle, {
            expectedManagedTitle: previousManagedTitle,
            privacyTitle: this.settings.privacyTitle || "Google",
            siteName: this.adapter.getName(),
            titleFormat: this.settings.titleFormat,
          })
        : null

    this.lastConversationTitle = null
    this.expectedTitle = null
    forgetManagedTabTitle()

    // 切换对话后，旧对话的 completed 标记不再有效，避免切回生成中对话时屏蔽 DOM 检测
    if (this.aiState === "completed") {
      this.aiState = "idle"
      this.completedAt = 0
      this.completionViewed = false
      this.domUnreadCompletion = false
    }
    this.userSawCompletion = false
    if (this.aiState !== "generating") {
      this.lastAiState = "idle"
    }

    if (currentDocumentTitle && currentDocumentTitle === previousManagedTitle) {
      this.staleManagedTitleAfterRouteChange = currentDocumentTitle
      this.staleConversationTitleAfterRouteChange =
        previousConversationTitle || parsedPreviousConversationTitle
      rememberStaleManagedTabTitle(currentDocumentTitle)
    } else {
      this.staleManagedTitleAfterRouteChange = null
      this.staleConversationTitleAfterRouteChange = null
      forgetStaleManagedTabTitle()
    }
  }

  /**
   * 更新标签页标题
   * 设为 public 以支持 SPA 导航切换时外部调用
   */
  updateTabName(force = false) {
    const isGenerating = this.isCurrentlyGenerating()
    this.detectDomCompletion(isGenerating)

    if (!this.isRunning) return

    // 检查适配器是否支持标签页重命名
    if (this.adapter.supportsTabRename && !this.adapter.supportsTabRename()) {
      return
    }

    // 在适配器读取清除旧路由标记之前记录原生标题，避免把旧的受管标题存为原生标题。
    // DOM 元数据可跨 content script 重注入保留。
    const currentTitle = document.title
    if (
      currentTitle !== this.expectedTitle &&
      currentTitle !== getRememberedManagedTabTitle() &&
      currentTitle !== this.staleManagedTitleAfterRouteChange &&
      currentTitle !== getRememberedStaleManagedTabTitle()
    ) {
      document.documentElement.setAttribute(NATIVE_TAB_TITLE_ATTR, currentTitle)
    }

    // 隐私模式
    if (this.settings.privacyMode) {
      const privacyTitle = this.settings.privacyTitle || "Google"
      this.applyManagedTitle(privacyTitle, force)
      return
    }

    // 获取对话标题（防止读取被污染的 title）
    const conversationTitle = this.getCleanConversationTitle()

    // 构建标题
    // 开启 showStatus 时：生成中显示 ⏳，生成完成显示 ✅
    // 若开启 hideStatusWhenRead 且用户已查看过完成结果，则隐藏 ✅
    const statusPrefix = this.computeStatusPrefix(isGenerating)

    const siteName = this.adapter.getName()
    const format = this.settings.titleFormat ?? "{status}{title}"

    // 获取模型名称（如果格式中包含 {model}）
    const modelName = format.includes("{model}") ? this.adapter.getModelName?.() || "" : ""

    const finalTitle = formatManagedTabTitle(format, {
      statusPrefix,
      conversationTitle: conversationTitle || siteName,
      modelName,
      siteName,
    })

    if (finalTitle) {
      this.applyManagedTitle(finalTitle, force)
    }
  }

  /**
   * DOM 兜底的完成通知：没有网络监控的站点、以及网络监控漏掉的生成靠它发通知。
   * 与是否改写标题无关，所以在标题门控之前执行。
   */
  private detectDomCompletion(isGenerating: boolean) {
    const wasGenerating = this.lastAiState === "generating"
    if (isGenerating) {
      if (this.aiState === "completed") {
        this.aiState = "idle"
        this.completedAt = 0
        this.completionViewed = false
      }
      this.domUnreadCompletion = false
    } else if (wasGenerating && this.aiState !== "completed") {
      const isAway = this.isUserAway()
      if (isAway || this.settings.notifyWhenFocused) {
        this.sendCompletionNotification()
      }
      if (isAway) {
        this.domUnreadCompletion = true
      }
    }
    this.lastAiState = isGenerating ? "generating" : "idle"
    if (wasGenerating !== isGenerating) {
      this.scheduleNextTitleUpdate(true)
    }
  }

  /**
   * 计算标题前缀中的状态图标
   * - showStatus 关闭时返回空字符串
   * - 生成中始终显示 ⏳
   * - hideStatusWhenRead 关闭时：idle/completed 均显示 ✅（原有行为）
   * - hideStatusWhenRead 开启时：✅ 仅代表"有未读的完成回复"，idle 和已查看的 completed 均不显示图标
   */
  private computeStatusPrefix(isGenerating: boolean): string {
    if (this.settings.showStatus === false) return ""

    if (isGenerating) return "⏳ "

    // hideStatusWhenRead 模式：✅ 只在 completed 且未查看时出现
    if (this.settings.hideStatusWhenRead) {
      if ((this.aiState === "completed" && !this.completionViewed) || this.domUnreadCompletion) {
        return "✅ "
      }
      return ""
    }

    // 原有行为：idle/completed 均显示 ✅
    return "✅ "
  }

  private restoreNativeTitle(managedTitle: string | null) {
    const nativeTitle = this.getLatestNativeTitle()
    const stillOwnsTitle = document.title === managedTitle
    document.documentElement.removeAttribute(NATIVE_TAB_TITLE_ATTR)
    forgetManagedTabTitle()
    if (stillOwnsTitle && nativeTitle !== null) {
      document.title = nativeTitle
    }
  }

  // Gemini 主世界 guard 会拦截站点标题更新，最新原生标题只记录在 guard 的属性里，
  // 本管理器的快照自首次接管后不再更新；校验 path 避免恢复成其他页面的标题。
  private getLatestNativeTitle(): string | null {
    const root = document.documentElement
    const geminiTitle = root.getAttribute(GEMINI_NATIVE_TAB_TITLE_ATTR)
    const geminiPath = root.getAttribute(GEMINI_NATIVE_TAB_TITLE_PATH_ATTR)
    if (geminiTitle && geminiPath === window.location.pathname) {
      return geminiTitle
    }
    return root.getAttribute(NATIVE_TAB_TITLE_ATTR)
  }

  private applyManagedTitle(title: string, force = false) {
    this.expectedTitle = title
    forgetStaleManagedTabTitle()
    rememberManagedTabTitle(title)

    if (!force && document.title === title) {
      return
    }

    this.isApplyingManagedTitle = true
    document.title = title
    queueMicrotask(() => {
      this.isApplyingManagedTitle = false
    })
  }

  private startTitleObserver() {
    if (this.titleObserver || typeof MutationObserver === "undefined") {
      return
    }

    const observe = () => {
      if (!document.head) return
      this.titleObserver?.disconnect()
      this.titleObserver?.observe(document.head, {
        childList: true,
        subtree: true,
        characterData: true,
      })
    }

    this.titleObserver = new MutationObserver(() => {
      if (!this.isRunning) return
      if (this.isApplyingManagedTitle) return
      if (!this.expectedTitle) return
      if (document.title === this.expectedTitle) return

      if (this.titleSyncTimer !== null) {
        window.clearTimeout(this.titleSyncTimer)
      }

      this.titleSyncTimer = window.setTimeout(() => {
        this.titleSyncTimer = null
        if (!this.isRunning) return
        if (this.isApplyingManagedTitle) return
        if (!this.expectedTitle || document.title === this.expectedTitle) return
        this.updateTabName(true)
      }, 0)
    })

    observe()
  }

  private stopTitleObserver() {
    if (this.titleSyncTimer !== null) {
      window.clearTimeout(this.titleSyncTimer)
      this.titleSyncTimer = null
    }

    this.titleObserver?.disconnect()
    this.titleObserver = null
    this.isApplyingManagedTitle = false
  }

  /**
   * 获取干净的对话标题（过滤被污染的标签页标题）
   */
  private getCleanConversationTitle(): string | null {
    // 新对话页面：清除旧对话标题，避免使用之前的标题
    if (this.adapter.isNewConversation?.()) {
      this.lastConversationTitle = null
      return null
    }

    // 优先读取站点 DOM/API 暴露的对话标题；只有它不可用时，才走 document.title fallback。
    const conversationTitle = this.sanitizeAdapterTitleCandidate(
      this.adapter.getConversationTitle?.(),
    )

    // 如果获取到有效且非污染的标题，更新缓存并返回
    if (conversationTitle) {
      this.clearStaleManagedTitleAfterRouteChange()
      this.lastConversationTitle = conversationTitle
      return conversationTitle
    }

    if (this.expectedTitle && document.title === this.expectedTitle && this.lastConversationTitle) {
      return this.lastConversationTitle
    }

    const sessionTitle = this.sanitizeAdapterTitleCandidate(this.adapter.getSessionName?.())
    if (sessionTitle) {
      this.clearStaleManagedTitleAfterRouteChange()
      this.lastConversationTitle = sessionTitle
      return sessionTitle
    }

    // 否则返回缓存的标题（可能为 null）
    return this.lastConversationTitle
  }

  private sanitizeAdapterTitleCandidate(rawTitle: string | null | undefined): string | null {
    if (this.shouldIgnoreStaleManagedTitle(rawTitle)) {
      return null
    }

    if (this.shouldIgnoreCurrentManagedDocumentTitle(rawTitle)) {
      return null
    }

    return sanitizeConversationTitleCandidate(rawTitle, {
      expectedManagedTitle: this.expectedTitle,
      privacyTitle: this.settings.privacyTitle || "Google",
      siteName: this.adapter.getName(),
      titleFormat: this.settings.titleFormat,
    })
  }

  private shouldIgnoreStaleManagedTitle(rawTitle: string | null | undefined): boolean {
    if (!this.staleManagedTitleAfterRouteChange) return false

    if (normalizeConversationTitle(document.title) !== this.staleManagedTitleAfterRouteChange) {
      this.clearStaleManagedTitleAfterRouteChange()
      return false
    }

    return this.isManagedDocumentTitleFallback(
      rawTitle,
      this.staleManagedTitleAfterRouteChange,
      this.staleConversationTitleAfterRouteChange,
    )
  }

  private shouldIgnoreCurrentManagedDocumentTitle(rawTitle: string | null | undefined): boolean {
    if (!this.expectedTitle) return false
    if (
      normalizeConversationTitle(document.title) !== normalizeConversationTitle(this.expectedTitle)
    ) {
      return false
    }

    return this.isManagedDocumentTitleFallback(
      rawTitle,
      this.expectedTitle,
      this.lastConversationTitle,
    )
  }

  private isManagedDocumentTitleFallback(
    rawTitle: string | null | undefined,
    managedTitle: string | null | undefined,
    conversationTitle: string | null | undefined,
  ): boolean {
    const title = normalizeConversationTitle(rawTitle)
    const normalizedManagedTitle = normalizeConversationTitle(managedTitle)
    if (!title || !normalizedManagedTitle) return false

    if (title === normalizedManagedTitle) return true

    const statusStrippedManagedTitle = normalizeConversationTitle(
      normalizedManagedTitle.replace(/^(?:[⏳✅]\s*)+/u, ""),
    )
    if (statusStrippedManagedTitle && title === statusStrippedManagedTitle) return true

    const parsedManagedTitle = sanitizeConversationTitleCandidate(normalizedManagedTitle, {
      expectedManagedTitle: normalizedManagedTitle,
      privacyTitle: this.settings.privacyTitle || "Google",
      siteName: this.adapter.getName(),
      titleFormat: this.settings.titleFormat,
    })
    if (parsedManagedTitle && title === parsedManagedTitle) return true

    return Boolean(conversationTitle && title === normalizeConversationTitle(conversationTitle))
  }

  private clearStaleManagedTitleAfterRouteChange() {
    this.staleManagedTitleAfterRouteChange = null
    this.staleConversationTitleAfterRouteChange = null
    forgetStaleManagedTabTitle()
  }

  /**
   * 获取当前是否正在生成
   */
  private isCurrentlyGenerating(): boolean {
    if (this.aiState === "generating") return true
    // 刚完成后的短冷却窗口内保持已完成态，避免停止按钮退场延迟导致状态抖动或重复通知
    if (
      this.aiState === "completed" &&
      Date.now() - this.completedAt < COMPLETED_DOM_OVERRIDE_COOLDOWN_MS
    ) {
      return false
    }
    return this.adapter.isGenerating?.() ?? false
  }

  private requiresDomConfirmationForNetworkGeneration(): boolean {
    return this.adapter.requiresDomConfirmationForNetworkGeneration?.() ?? false
  }

  private beginNetworkGeneration(payload?: MonitorEventPayload) {
    this.stopNotificationPlayback()
    this.completedAt = 0
    this.adapter.invalidateGeneratingCache?.()

    if (payload?.domCompletionRequired) {
      this.beginDomCompletionDrivenGeneration()
      return
    }

    this.resetDomCompletionState()

    if (!this.requiresDomConfirmationForNetworkGeneration()) {
      this.confirmCurrentNetworkGeneration()
      return
    }

    this.currentNetworkGenerationPending = true
    this.currentNetworkGenerationConfirmed = false
    this.scheduleNextTitleUpdate(true)
    this.startGenerationConfirmationPolling()
  }

  private confirmCurrentNetworkGeneration() {
    this.currentNetworkGenerationPending = false
    this.currentNetworkGenerationConfirmed = true
    this.adapter.setNetworkGenerationState(true)
    this.clearGenerationConfirmationPolling()

    if (this.aiState !== "generating") {
      this.lastAiState = this.aiState
      this.aiState = "generating"
      this.domUnreadCompletion = false
      // 新一轮生成开始，重置完成查看标记
      if (this.settings.hideStatusWhenRead) {
        this.completionViewed = false
      }
    }

    this.updateTabName()
    this.scheduleNextTitleUpdate(true)
  }

  private startGenerationConfirmationPolling() {
    this.clearGenerationConfirmationPolling()

    const confirmIfGenerating = () => {
      if (!this.currentNetworkGenerationPending) return

      if (this.adapter.isGenerating?.({ bypassCache: true }) ?? false) {
        this.confirmCurrentNetworkGeneration()
      }
    }

    confirmIfGenerating()

    if (!this.currentNetworkGenerationConfirmed) {
      // 350ms 兼顾及时确认生成态与降低 isGenerating() 高频重排开销
      this.generationConfirmationIntervalId = window.setInterval(confirmIfGenerating, 350)
    }
  }

  private beginDomCompletionDrivenGeneration() {
    this.resetGenerationConfirmationState()
    if (this.aiState === "completed") {
      this.aiState = "idle"
    }
    this.currentGenerationUsesDomCompletion = true
    this.currentDomCompletionObservedStart = false
    this.domCompletionTrackingStartedAt = Date.now()
    this.domCompletionTrackedPath = this.adapter.isNewConversation?.()
      ? null
      : window.location.pathname
    this.completionViewed = false
    this.startDomCompletionPolling()
    this.updateTabName()
    this.scheduleNextTitleUpdate(true)
  }

  private startDomCompletionPolling() {
    this.clearDomCompletionPolling()

    const poll = () => {
      if (!this.currentGenerationUsesDomCompletion) return

      const currentPath = window.location.pathname
      if (!this.domCompletionTrackedPath && !this.adapter.isNewConversation?.()) {
        this.domCompletionTrackedPath = currentPath
      } else if (this.domCompletionTrackedPath && currentPath !== this.domCompletionTrackedPath) {
        // SPA 切到其他对话时，静默结束本轮 DOM 轮询，不把目标对话的空闲态误报为原对话已完成
        this.aiState = "idle"
        this.lastAiState = "idle"
        this.userSawCompletion = false
        this.completionViewed = false
        this.resetDomCompletionState()
        this.updateTabName(true)
        this.scheduleNextTitleUpdate(true)
        return
      }

      const isGenerating = this.adapter.isGenerating?.({ bypassCache: true }) ?? false
      if (!this.currentDomCompletionObservedStart) {
        if (isGenerating) {
          this.currentDomCompletionObservedStart = true
          if (this.aiState !== "generating") {
            this.lastAiState = this.aiState
            this.aiState = "generating"
            this.completionViewed = false
          }
          this.updateTabName()
          return
        }

        // 思考模式请求会先 handoff 再真正进入生成。若长时间未进入 DOM 生成态，
        // 则视为本轮没有可追踪的生成，避免轮询残留。
        if (Date.now() - this.domCompletionTrackingStartedAt > 30_000) {
          this.lastAiState = this.aiState
          this.aiState = "idle"
          this.userSawCompletion = false
          this.completionViewed = false
          this.resetDomCompletionState()
          this.updateTabName(true)
          this.scheduleNextTitleUpdate(true)
        }
        return
      }

      if (!isGenerating) {
        this.finalizeAiCompletion()
      }
    }

    poll()
    if (this.currentGenerationUsesDomCompletion) {
      // 350ms 兼顾生成完成通知时效与降低 isGenerating() 高频探测开销
      this.domCompletionIntervalId = window.setInterval(poll, 350)
    }
  }

  private clearGenerationConfirmationPolling() {
    if (this.generationConfirmationIntervalId !== null) {
      window.clearInterval(this.generationConfirmationIntervalId)
      this.generationConfirmationIntervalId = null
    }
  }

  private clearDomCompletionPolling() {
    if (this.domCompletionIntervalId !== null) {
      window.clearInterval(this.domCompletionIntervalId)
      this.domCompletionIntervalId = null
    }
  }

  private resetDomCompletionState() {
    this.clearDomCompletionPolling()
    this.currentGenerationUsesDomCompletion = false
    this.currentDomCompletionObservedStart = false
    this.domCompletionTrackingStartedAt = 0
    this.domCompletionTrackedPath = null
  }

  private resetGenerationConfirmationState() {
    this.clearGenerationConfirmationPolling()
    this.resetDomCompletionState()
    this.currentNetworkGenerationPending = false
    this.currentNetworkGenerationConfirmed = false
    this.adapter.setNetworkGenerationState(false)
  }

  private handleMessage(event: MessageEvent) {
    // 兼容性与安全性平衡：
    // 1. 移除 event.source === window 检查（油猴脚本中 source 可能不一致）
    // 2. 增加 origin 检查，防止跨域 iframe 干扰
    if (event.origin !== window.location.origin) return

    const { type, payload } = event.data || {}

    if (type === EVENT_MONITOR_START) {
      this.beginNetworkGeneration(payload as MonitorEventPayload | undefined)
    } else if (type === EVENT_MONITOR_COMPLETE) {
      this.onAiComplete()
    } else if (type === EVENT_MONITOR_READY && this.isTrackingGeneration) {
      // main world 晚于 INIT 才开始监听时（油猴端先发 INIT 后注册监听）INIT 已丢失，重发一次
      this.postMonitorInit()
    }
  }

  /**
   * 判断用户是否「离开」当前页面
   * 综合使用多种检测方式，因为 document.hidden 在某些情况下可能始终返回 false
   */
  private isUserAway(): boolean {
    // 方式1: document.hidden - 标准的 Page Visibility API
    const hidden = document.hidden
    // 方式2: document.hasFocus() - 检查文档是否获得焦点
    const hasFocus = document.hasFocus()
    // 方式3: document.visibilityState - 更详细的可见性状态
    const notVisible = document.visibilityState !== "visible"

    // 如果任一条件表明用户不在当前页面，则认为用户已离开
    return hidden || !hasFocus || notVisible
  }

  /**
   * 页面可见性变化处理
   * 用于追踪用户是否在前台看到过生成完成
   */
  private onVisibilityChange() {
    const isAway = this.isUserAway()

    if (!isAway) {
      this.stopNotificationPlayback({ stopCurrentAudio: false })
    } else if (this.lastAiState !== "generating" && this.isCurrentlyGenerating()) {
      // 用户刚发起提问就立刻切走标签页时，提前同步一次生成态，防止进入 15s 后台空闲降频漏检短回复
      this.updateTabName()
    }

    // 用户切换回页面时，检查 DOM 状态
    // 如果正在生成但 DOM 显示已完成，说明用户看到了完成状态
    if (this.aiState === "generating" && !isAway) {
      if (this.adapter.isGenerating && !this.adapter.isGenerating({ bypassCache: true })) {
        this.userSawCompletion = true
      }
    }

    // 用户切回已完成的标签页，标记为已查看（隐藏 ✅）
    if (
      !isAway &&
      (this.domUnreadCompletion || (this.aiState === "completed" && !this.completionViewed))
    ) {
      this.domUnreadCompletion = false
      if (this.aiState === "completed") {
        this.completionViewed = true
      }
      this.updateTabName(true)
    }

    this.scheduleNextTitleUpdate(true)
  }

  /**
   * 窗口获得焦点事件处理
   */
  private onWindowFocus() {
    this.stopNotificationPlayback({ stopCurrentAudio: false })

    // 用户回到页面时，检查是否应该标记 userSawCompletion
    if (this.aiState === "generating") {
      if (this.adapter.isGenerating && !this.adapter.isGenerating({ bypassCache: true })) {
        this.userSawCompletion = true
      }
    }

    // 用户回到已完成的页面，标记为已查看
    if (this.domUnreadCompletion) {
      this.domUnreadCompletion = false
    }
    if (this.aiState === "completed") {
      if (!this.completionViewed) {
        this.completionViewed = true
      }
    }

    if (this.isRunning) {
      this.updateTabName(true)
    }
    this.scheduleNextTitleUpdate(true)
  }

  /**
   * 窗口失去焦点事件处理
   */
  private onWindowBlur() {
    if (this.lastAiState !== "generating" && this.isCurrentlyGenerating()) {
      this.updateTabName()
    }
    this.scheduleNextTitleUpdate(true)
  }

  /**
   * AI 任务完成处理（由 NetworkMonitor 触发）
   */
  private onAiComplete() {
    this.adapter.invalidateGeneratingCache?.()
    if (this.currentGenerationUsesDomCompletion) {
      // ChatGPT 思考模式下，/backend-api/f/conversation 的 complete 仅代表 handoff 结束，
      // 真正的完成要等 stop 按钮出现并最终消失。
      return
    }

    const requiresDomConfirmation = this.requiresDomConfirmationForNetworkGeneration()
    const generationConfirmed = this.currentNetworkGenerationConfirmed

    if (requiresDomConfirmation && !generationConfirmed) {
      this.resetGenerationConfirmationState()
      this.lastAiState = this.aiState
      this.aiState = "idle"
      this.userSawCompletion = false
      this.completionViewed = false
      this.updateTabName(true)
      this.scheduleNextTitleUpdate(true)
      return
    }

    // 切走对话或已脱离本轮追踪后收到网络完成事件：不盲目写成 completed，改为立即按实时 DOM 刷新
    // 若原对话仍在生成则保持 ⏳；若已真正结束则立刻切回 ✅ 并触发通知，无需等后台定时器
    if (this.aiState !== "generating") {
      this.resetGenerationConfirmationState()
      this.updateTabName(true)
      this.scheduleNextTitleUpdate(true)
      return
    }

    // 先清网络态再读实时 DOM，避免依赖基类 networkGenerationActive 的适配器被自身误判
    this.adapter.setNetworkGenerationState(false)
    this.adapter.invalidateGeneratingCache?.()

    // 若网络流提前结束（如思考模式 handoff 或中途断流重连）但页面停止按钮仍在，
    // 转交 DOM 轮询等停止按钮真正消失后再触发完成，避免提前误报通知
    if (this.adapter.isGenerating?.({ bypassCache: true }) ?? false) {
      this.beginDomCompletionDrivenGeneration()
      return
    }

    this.finalizeAiCompletion()
  }

  private finalizeAiCompletion() {
    const wasGenerating = this.aiState === "generating"
    this.lastAiState = this.aiState
    this.aiState = "completed"
    this.completedAt = Date.now()

    // 检查是否应当发送通知
    // 1. 必须是从生成状态完成
    // 2. 用户没有在前台看到过完成状态
    // 3. 要么在后台，要么开启了「前台时也通知」
    const notifyWhenFocused = this.settings.notifyWhenFocused
    const isAway = this.isUserAway()
    const shouldNotify = wasGenerating && !this.userSawCompletion && (isAway || notifyWhenFocused)

    if (shouldNotify) {
      this.sendCompletionNotification()
    }

    // 若用户在前台，标记为已查看（用于 hideStatusWhenRead 功能）
    if (!isAway) {
      this.completionViewed = true
    }

    // 重置状态
    this.userSawCompletion = false
    this.resetGenerationConfirmationState()

    // 强制更新标签页标题（若 completionViewed 已标记，此次更新会隐藏 ✅）
    this.updateTabName(true)
    this.scheduleNextTitleUpdate(true)
  }

  /**
   * 发送完成通知
   */
  private sendCompletionNotification() {
    this.stopNotificationPlayback()

    // 发送桌面通知（使用平台抽象层，支持扩展和油猴脚本）
    if (this.settings.showNotification && platform.hasCapability("notifications")) {
      try {
        const siteName = this.adapter.getName()
        // 使用国际化翻译，支持10种语言
        const title = t("notificationTitle").replace("{site}", siteName)
        const message =
          this.lastConversationTitle ||
          sanitizeConversationTitleCandidate(this.adapter.getConversationTitle?.(), {
            expectedManagedTitle: this.expectedTitle,
            privacyTitle: this.settings.privacyTitle || "Google",
            siteName: this.adapter.getName(),
            titleFormat: this.settings.titleFormat,
          }) ||
          t("notificationBody")
        platform.notify({ title, message })
      } catch (e) {
        console.error("[TabManager] 通知发送失败:", e)
      }
    }

    // 播放通知声音（仅在发送桌面通知时随通知播放）
    if (this.settings.showNotification && this.settings.notificationSound) {
      this.playNotificationSound()
    }

    // 自动窗口置顶（使用平台抽象层）
    if (this.settings.autoFocus && platform.hasCapability("windowFocus")) {
      void platform.focusWindow().catch((error) => {
        console.error("[TabManager] Failed to focus completion window:", error)
        showToast(t("autoFocusFailed"), 5000)
      })
    }
  }

  /**
   * 播放通知声音
   */
  private playNotificationSound() {
    const presetId = this.settings.notificationSoundPreset || NOTIFICATION_SOUND_PRESETS[0].id
    const preset =
      NOTIFICATION_SOUND_PRESETS.find((item) => item.id === presetId) ||
      NOTIFICATION_SOUND_PRESETS[0]
    const sourceUrl = platform.getNotificationSoundUrl(preset.id)

    if (!sourceUrl) {
      console.warn("[TabManager] Notification sound URL not found for preset:", preset.id)
      return
    }

    const repeatCount = this.normalizeNotificationRepeatCount(this.settings.notificationRepeatCount)
    const repeatIntervalMs =
      this.normalizeNotificationRepeatInterval(this.settings.notificationRepeatInterval) * 1000

    this.startNotificationPlayback(sourceUrl, repeatCount, repeatIntervalMs)
  }

  /**
   * 启动可中断的通知声音播放
   */
  private startNotificationPlayback(url: string, repeatCount: number, repeatIntervalMs: number) {
    this.stopNotificationPlayback()

    const playbackId = ++this.notificationPlaybackId

    const playOnce = (remainingCount: number) => {
      if (playbackId !== this.notificationPlaybackId) return

      try {
        if (!this.notificationAudio) {
          this.notificationAudio = new Audio()
        }

        const volume = this.settings.notificationVolume ?? 0.5
        this.notificationAudio.volume = Math.max(0.1, Math.min(1.0, volume))
        this.notificationAudio.src = url
        this.notificationAudio.currentTime = 0
        this.notificationAudio.onended = () => {
          if (playbackId !== this.notificationPlaybackId) return

          if (remainingCount <= 1) {
            this.clearNotificationPlaybackHandlers()
            this.notificationRepeatTimer = null
            return
          }

          if (!this.isUserAway()) {
            this.stopNotificationPlayback()
            return
          }

          this.notificationRepeatTimer = window.setTimeout(() => {
            this.notificationRepeatTimer = null
            playOnce(remainingCount - 1)
          }, repeatIntervalMs)
        }
        this.notificationAudio.onerror = () => {
          if (playbackId === this.notificationPlaybackId) {
            console.error("[TabManager] Notification audio element error:", {
              url,
              mediaError: this.notificationAudio?.error,
            })
            this.stopNotificationPlayback()
          }
        }
        this.notificationAudio.play().catch((error) => {
          if (playbackId === this.notificationPlaybackId) {
            console.error("[TabManager] Notification audio play rejected:", { url, error })
            this.stopNotificationPlayback()
          }
        })
      } catch (e) {
        console.error("[TabManager] 音频初始化失败:", e)
      }
    }

    playOnce(repeatCount)
  }

  /**
   * 停止当前通知声音播放与后续重复
   */
  private stopNotificationPlayback(options?: { stopCurrentAudio?: boolean }) {
    const stopCurrentAudio = options?.stopCurrentAudio ?? true
    this.notificationPlaybackId += 1

    if (this.notificationRepeatTimer !== null) {
      window.clearTimeout(this.notificationRepeatTimer)
      this.notificationRepeatTimer = null
    }

    try {
      if (stopCurrentAudio && this.notificationAudio) {
        this.clearNotificationPlaybackHandlers()
        this.notificationAudio.pause()
        this.notificationAudio.currentTime = 0
      }
    } catch (e) {
      console.error("[TabManager] 音频停止失败:", e)
    }
  }

  private clearNotificationPlaybackHandlers() {
    if (!this.notificationAudio) return

    this.notificationAudio.onended = null
    this.notificationAudio.onerror = null
  }

  private normalizeNotificationRepeatCount(value?: number) {
    if (!Number.isFinite(value)) return 1
    return Math.max(1, Math.min(10, Math.round(value as number)))
  }

  private normalizeNotificationRepeatInterval(value?: number) {
    if (!Number.isFinite(value)) return 3
    return Math.max(1, Math.min(60, value as number))
  }
}
