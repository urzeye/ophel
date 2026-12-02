/**
 * 共享模块初始化逻辑
 *
 * 扩展端由 extension-bootstrap 调用，供浏览器扩展和油猴脚本复用
 * 避免代码重复维护
 */

import type { SiteAdapter } from "~adapters/base"
import { SITE_IDS } from "~constants"
import { AssistantMermaidRenderer } from "~core/assistant-mermaid-renderer"
import { ChatGptPerfManager } from "~core/chatgpt-perf-manager"
import type { CoreModule } from "~core/core-module"
import { CopyManager } from "~core/copy-manager"
import { LayoutManager } from "~core/layout-manager"
import { MarkdownFixer } from "~core/markdown-fixer"
import { ModelLocker } from "~core/model-locker"
import { startPageUrlChangeBroadcaster } from "~core/page-url-change-broadcaster"
import { ReadingHistoryManager } from "~core/reading-history"
import { ScrollLockManager } from "~core/scroll-lock-manager"
import { TabManager } from "~core/tab-manager"
import { ThemeManager, ensureGlobalThemeManager } from "~core/theme-manager"
import { UsageCounterManager } from "~core/usage-counter-manager"
import { platform } from "~platform"
import { UserQueryMarkdownRenderer } from "~core/user-query-markdown"
import { WatermarkRemover } from "~core/watermark-remover"
import { getSettingsState, subscribeSettings } from "~stores/settings-store"
import { setLanguage, t } from "~utils/i18n"
import { EVENT_PAGE_URL_CHANGE } from "~utils/messaging"
import {
  getSiteModelLock,
  getSitePanelAvoidance,
  getSitePageWidth,
  getSiteTheme,
  getSiteUserQueryWidth,
  getSiteZenMode,
  getSiteCleanMode,
  getSiteAutoHideInput,
  consumeClearAllFlag,
  consumeSkipReadingHistoryRestoreFlag,
  CLEAR_ALL_FLAG_TTL_MS,
  type Settings,
} from "~utils/storage"

/**
 * 模块初始化上下文
 */
export interface ModulesContext {
  adapter: SiteAdapter
  settings: Settings
  siteId: string
  /**
   * 可选中止信号：异步初始化期间适配器若已切换 / 离开，返回 true。
   * 返回 true 时 initCoreModules 不再继续创建新模块（已建模块由 teardown 回收）。
   */
  isStale?: () => boolean
}

/**
 * 模块管理器实例集合
 */
export interface ModuleInstances {
  assistantMermaidRenderer: AssistantMermaidRenderer | null
  chatgptPerfManager: ChatGptPerfManager | null
  themeManager: ThemeManager | null
  copyManager: CopyManager | null
  layoutManager: LayoutManager | null
  markdownFixer: MarkdownFixer | null
  tabManager: TabManager | null
  watermarkRemover: WatermarkRemover | null
  readingHistoryManager: ReadingHistoryManager | null
  modelLocker: ModelLocker | null
  scrollLockManager: ScrollLockManager | null
  userQueryMarkdownRenderer: UserQueryMarkdownRenderer | null
  usageCounterManager: UsageCounterManager | null
}

// 全局模块实例（用于设置变更时的热更新）
let modules: ModuleInstances = {
  assistantMermaidRenderer: null,
  chatgptPerfManager: null,
  themeManager: null,
  copyManager: null,
  layoutManager: null,
  markdownFixer: null,
  tabManager: null,
  watermarkRemover: null,
  readingHistoryManager: null,
  modelLocker: null,
  scrollLockManager: null,
  userQueryMarkdownRenderer: null,
  usageCounterManager: null,
}

let readingHistoryAutoStartTimer: ReturnType<typeof setTimeout> | null = null
let hostThemeSyncTimer: ReturnType<typeof setTimeout> | null = null

const startCoreModule = (module: Pick<CoreModule, "start">): void => {
  module.start()
}

const updateCoreModule = <TUpdate>(module: CoreModule<TUpdate>, payload: TUpdate): void => {
  module.update(payload)
}

const stopCoreModule = (module: Pick<CoreModule, "stop">): void => {
  module.stop()
}

function isAssistantMermaidEnabled(settings: Settings): boolean {
  return settings.content?.assistantMermaid ?? false
}

export function initAssistantMermaidRenderer(ctx: ModulesContext): void {
  const { adapter, settings } = ctx
  if (ctx.isStale?.()) return

  if (adapter.getAssistantMermaidSupportMode() !== "fallback") {
    modules.assistantMermaidRenderer?.stop()
    modules.assistantMermaidRenderer = null
    return
  }

  if (!isAssistantMermaidEnabled(settings)) {
    modules.assistantMermaidRenderer?.updateSettings(false)
    return
  }

  if (modules.assistantMermaidRenderer) {
    modules.assistantMermaidRenderer.updateSettings(true)
    return
  }

  modules.assistantMermaidRenderer = new AssistantMermaidRenderer(adapter, true)
}

/**
 * 初始化主题管理器
 */
export function initThemeManager(ctx: ModulesContext): ThemeManager {
  const { adapter, settings } = ctx
  const siteTheme = getSiteTheme(settings, adapter.getSiteSettingsKey())

  const themeManager = ensureGlobalThemeManager({
    mode: siteTheme.mode,
    adapter,
    lightPresetId: siteTheme.lightStyleId || "google-gradient",
    darkPresetId: siteTheme.darkStyleId || "classic-dark",
    syncNativePageTheme: settings.theme?.syncNativePageTheme ?? true,
    apply: true,
  })

  modules.themeManager = themeManager

  return themeManager
}

/**
 * 按 settings 校准宿主页主题。
 * (恢复备份后，面板主题会正确应用，但宿主页本身的主题可能不一致)
 */
export async function syncHostThemeWithSettings(ctx: ModulesContext): Promise<void> {
  const { adapter, settings } = ctx
  const siteTheme = getSiteTheme(settings, adapter.getSiteSettingsKey())
  if (siteTheme.mode === "system" && modules.themeManager) {
    await modules.themeManager.setMode("system")
    return
  }
  const targetTheme =
    siteTheme.mode === "system"
      ? window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches
        ? "dark"
        : "light"
      : siteTheme.mode === "dark"
        ? "dark"
        : "light"

  if (!adapter.supportsHostThemeSync()) {
    modules.themeManager?.applyTheme(targetTheme)
    return
  }

  // 适配器能读自己的存储/DOM 契约时优先；否则沿用 class 启发式。
  // 用 classList token 精确匹配，避免命中 Grok 常驻工具类（scheme-light / dark:scheme-dark）
  const adapterDetectedMode = adapter.detectHostThemeMode()
  const htmlHasDark = document.documentElement.classList.contains("dark")
  const htmlHasLight = document.documentElement.classList.contains("light")
  const bodyClass = document.body?.className || ""
  const bodyHasDarkTheme = /\bdark-theme\b/i.test(bodyClass)
  const pageColorScheme = document.body?.style?.colorScheme || ""

  // 判断页面实际主题
  let actualPageTheme: "light" | "dark" = "light"
  if (adapterDetectedMode === "dark" || adapterDetectedMode === "light") {
    actualPageTheme = adapterDetectedMode
  } else if (htmlHasDark || bodyHasDarkTheme || pageColorScheme === "dark") {
    actualPageTheme = "dark"
  } else if (htmlHasLight) {
    actualPageTheme = "light"
  }

  // 如果不一致，需要同步主题
  if (actualPageTheme !== targetTheme) {
    if (modules.themeManager) {
      modules.themeManager.applyTheme(targetTheme)
    }
    if (adapter && typeof adapter.toggleTheme === "function") {
      await adapter.toggleTheme(targetTheme)
    }
  }
}

/**
 * 获取站点的 Markdown 修复开关状态
 */
function getSiteMarkdownFix(settings: Settings, siteId: string): boolean {
  switch (siteId) {
    case SITE_IDS.GEMINI:
      return settings.content?.markdownFix ?? false
    case SITE_IDS.AISTUDIO:
      return settings.aistudio?.markdownFix ?? false
    case SITE_IDS.CHATGPT:
      return settings.chatgpt?.markdownFix ?? false
    default:
      return false
  }
}

/**
 * 初始化 Markdown 修复器
 */
export function initMarkdownFixer(ctx: ModulesContext): void {
  const { adapter, settings, siteId } = ctx
  const config = adapter.getMarkdownFixerConfig()
  const enabled = getSiteMarkdownFix(settings, siteId)

  if (config && enabled) {
    modules.markdownFixer = new MarkdownFixer(config)
    modules.markdownFixer.start()
    console.debug(`[Ophel] MarkdownFixer started for ${adapter.getName()}`)
  }
}

/**
 * 初始化布局管理器
 */
export function initLayoutManager(ctx: ModulesContext): void {
  const { adapter, settings } = ctx
  const siteSettingsKey = adapter.getSiteSettingsKey()
  const sitePageWidth = getSitePageWidth(settings, siteSettingsKey)
  const siteUserQueryWidth = getSiteUserQueryWidth(settings, siteSettingsKey)
  const siteZenMode = getSiteZenMode(settings, siteSettingsKey)
  const zenModeEnabled = siteZenMode.enabled
  const siteCleanMode = getSiteCleanMode(settings, siteSettingsKey)
  const hasCleanConfig = !!adapter.getCleanModeConfig()
  const cleanModeEnabled = hasCleanConfig && siteCleanMode.enabled
  const hasPanelAvoidanceConfig = !!adapter.getPanelAvoidanceConfig()
  const panelAvoidanceEnabled =
    hasPanelAvoidanceConfig && getSitePanelAvoidance(settings, siteSettingsKey).enabled
  const hasAutoHideInputConfig = !!adapter.getAutoHideInputConfig()
  const autoHideInputEnabled =
    hasAutoHideInputConfig && getSiteAutoHideInput(settings, siteSettingsKey).enabled

  if (
    sitePageWidth?.enabled ||
    siteUserQueryWidth?.enabled ||
    zenModeEnabled ||
    cleanModeEnabled ||
    panelAvoidanceEnabled ||
    autoHideInputEnabled
  ) {
    modules.layoutManager = new LayoutManager(adapter, sitePageWidth)
    if (sitePageWidth?.enabled) modules.layoutManager.apply()
    if (panelAvoidanceEnabled) modules.layoutManager.startPanelAvoidance()
    if (siteUserQueryWidth?.enabled) modules.layoutManager.updateUserQueryConfig(siteUserQueryWidth)
    if (zenModeEnabled) modules.layoutManager.updateZenMode(siteZenMode)
    if (cleanModeEnabled) modules.layoutManager.updateCleanMode(true)
    if (autoHideInputEnabled) modules.layoutManager.updateAutoHideInput(true)
  }
}

/**
 * 初始化复制管理器
 */
export function initCopyManager(ctx: ModulesContext): void {
  const { adapter, settings } = ctx

  if (settings.content) {
    modules.copyManager = new CopyManager(settings.content, adapter)
    if (settings.content.formulaCopy) {
      modules.copyManager.initFormulaCopy()
    }
    if (settings.content.tableCopy) {
      modules.copyManager.initTableCopy()
    }
  }
}

/**
 * 初始化标签页管理器
 */
export function initTabManager(ctx: ModulesContext): void {
  const { adapter, settings } = ctx

  // 始终初始化 TabManager，以便支持隐私模式切换和其他不需要 autoRename 的功能
  if (settings.tab) {
    modules.tabManager = new TabManager(adapter, settings.tab)
    modules.tabManager.start()
  }
}

/**
 * 初始化本地使用量计数与预估面板
 */
export function initUsageCounterManager(ctx: ModulesContext): void {
  const { adapter, settings, siteId } = ctx

  modules.usageCounterManager = new UsageCounterManager(adapter, settings.usageMonitor, siteId)
  modules.usageCounterManager.start()
}

/**
 * 初始化水印移除器 (仅 Gemini)
 */
export function initWatermarkRemover(ctx: ModulesContext): void {
  const { settings, siteId } = ctx

  syncWatermarkRemover(settings, siteId)
}

function setAIStudioWatermarkBlockerEnabled(enabled: boolean): void {
  if (document.documentElement) {
    document.documentElement.dataset.ophelAistudioWatermarkBlock = enabled ? "1" : "0"
  }
  window.postMessage({ type: "OPHEL_AISTUDIO_WATERMARK_TOGGLE", enabled }, "*")
}

function syncAIStudioWatermarkBlocker(settings: Settings, siteId: string): void {
  if (siteId !== SITE_IDS.AISTUDIO) return
  setAIStudioWatermarkBlockerEnabled(Boolean(settings.aistudio?.removeWatermark))
}

function syncWatermarkRemover(settings: Settings, siteId: string): void {
  syncAIStudioWatermarkBlocker(settings, siteId)

  if (siteId !== SITE_IDS.GEMINI && siteId !== SITE_IDS.GEMINI_ENTERPRISE) return

  if (!platform.hasCapability("watermarkRemoval") || !settings.content?.watermarkRemoval) {
    modules.watermarkRemover?.stop()
    return
  }

  if (!modules.watermarkRemover) {
    modules.watermarkRemover = new WatermarkRemover()
  }
  modules.watermarkRemover.start()
}

/**
 * 初始化 ChatGPT 长对话渲染性能优化 (仅 ChatGPT)
 */
export function initChatGptPerfManager(ctx: ModulesContext): void {
  const { adapter, settings, siteId } = ctx

  if (siteId !== SITE_IDS.CHATGPT) return

  if (modules.chatgptPerfManager) {
    modules.chatgptPerfManager.update(settings.chatgpt || {})
    return
  }

  modules.chatgptPerfManager = new ChatGptPerfManager(adapter, settings.chatgpt || {})
  modules.chatgptPerfManager.start()
}

/**
 * 初始化阅读历史管理器
 */
export async function initReadingHistoryManager(ctx: ModulesContext): Promise<void> {
  const { adapter, settings } = ctx

  // 站点未声明 reading-history 能力时不启用阅读历史；
  // 否则恢复滚动位置的逻辑可能干扰页内导航（如大纲标题跳转）。
  if (!adapter.hasFeatureCapability("reading-history")) return

  if (settings.readingHistory?.persistence) {
    if (readingHistoryAutoStartTimer) {
      clearTimeout(readingHistoryAutoStartTimer)
      readingHistoryAutoStartTimer = null
    }

    const startRecording = (currentSettings: Settings) => {
      // await consumeClearAllFlag() 期间适配器可能已切换并被 teardown 回收，
      // 过期上下文不得再创建实例，否则旧适配器的实例会被后续站点直接复用
      if (ctx.isStale?.()) return
      if (modules.readingHistoryManager) return
      modules.readingHistoryManager = new ReadingHistoryManager(
        adapter,
        currentSettings.readingHistory,
      )
      modules.readingHistoryManager.startRecording()
      modules.readingHistoryManager.cleanup()
    }

    const skipAutoRestore = (await consumeClearAllFlag()) || consumeSkipReadingHistoryRestoreFlag()
    if (skipAutoRestore) {
      readingHistoryAutoStartTimer = setTimeout(() => {
        readingHistoryAutoStartTimer = null
        const currentSettings = getSettingsState()
        if (currentSettings.readingHistory?.persistence && !modules.readingHistoryManager) {
          startRecording(currentSettings)
        }
      }, CLEAR_ALL_FLAG_TTL_MS)
      return
    }

    startRecording(settings)

    // startRecording 可能因过期中止而未创建实例，这里必须判空
    const manager = modules.readingHistoryManager
    if (settings.readingHistory.autoRestore && manager) {
      const { showToast } = await import("~utils/toast")
      // await 期间适配器可能已切换并被 destroyCoreModules 回收，
      // 注册表中已不再是该实例时不得再对旧适配器执行恢复
      if (modules.readingHistoryManager !== manager) return
      manager
        .restoreProgress((msg) => showToast(msg, 3000))
        .then((restored) => {
          if (restored) {
            showToast(t("restoredPosition"), 2000)
          }
        })
    }

    manager?.cleanup()
  }
}

/**
 * 初始化模型锁定器
 */
export function initModelLocker(ctx: ModulesContext): void {
  const { adapter, settings } = ctx
  const siteModelConfig = getSiteModelLock(settings, adapter.getSiteSettingsKey())

  modules.modelLocker = new ModelLocker(adapter, siteModelConfig)
  if (siteModelConfig.enabled && siteModelConfig.keyword) {
    modules.modelLocker.start()
  }
}

/**
 * 初始化滚动锁定管理器
 */
export function initScrollLockManager(ctx: ModulesContext): void {
  const { adapter, settings } = ctx
  if (modules.scrollLockManager) {
    stopCoreModule(modules.scrollLockManager)
  }
  modules.scrollLockManager = new ScrollLockManager(adapter, settings)
  startCoreModule(modules.scrollLockManager)
}

/**
 * 初始化用户提问 Markdown 渲染器
 */
export function initUserQueryMarkdownRenderer(ctx: ModulesContext): void {
  const { adapter, settings } = ctx
  modules.userQueryMarkdownRenderer = new UserQueryMarkdownRenderer(
    adapter,
    settings.content?.userQueryMarkdown ?? true,
  )
}

/**
 * 初始化所有核心模块
 */
export async function initCoreModules(ctx: ModulesContext): Promise<ModuleInstances> {
  // 异步步骤之间适配器可能已被切换/清空（SPA 导航），过期初始化不得再创建新实例
  const isAborted = () => ctx.isStale?.() === true

  // 等待 hydration 期间 teardown 可能已执行，入口先拦截，避免步骤 1-7 无条件建实例
  if (isAborted()) return modules

  // 1. 主题管理 (优先应用)
  initThemeManager(ctx)

  // 延迟同步页面主题（实时读取最新设置并持有定时器句柄以便销毁时清理）
  if (hostThemeSyncTimer) {
    clearTimeout(hostThemeSyncTimer)
    hostThemeSyncTimer = null
  }
  hostThemeSyncTimer = setTimeout(() => {
    hostThemeSyncTimer = null
    if (!isAborted()) {
      void syncHostThemeWithSettings({
        ...ctx,
        settings: getSettingsState(),
      })
    }
  }, 1000)

  // 2. Markdown 修复
  if (ctx.adapter.getEnhancementMode() === "minimal") {
    initLayoutManager(ctx)
    return modules
  }

  initMarkdownFixer(ctx)

  // 3. 页面宽度管理
  initLayoutManager(ctx)

  // 4. 复制功能
  initCopyManager(ctx)

  // 5. 标签页管理
  initTabManager(ctx)

  // 6. 水印移除
  initWatermarkRemover(ctx)

  // 7. 本地使用量计数与预估
  initUsageCounterManager(ctx)

  // 8. 阅读历史
  await initReadingHistoryManager(ctx)
  if (isAborted()) return modules

  // 9. 模型锁定
  initModelLocker(ctx)

  // 10. 滚动锁定
  initScrollLockManager(ctx)

  // 11. 用户提问 Markdown 渲染
  initUserQueryMarkdownRenderer(ctx)

  // 12. AI 回复 Mermaid 渲染
  initAssistantMermaidRenderer(ctx)
  if (isAborted()) return modules

  // 13. ChatGPT 长对话渲染性能优化
  initChatGptPerfManager(ctx)

  return modules
}

/**
 * 订阅设置变化，动态更新模块
 */
export function subscribeModuleUpdates(ctx: ModulesContext): () => void {
  const { adapter, siteId } = ctx
  const siteSettingsKey = adapter.getSiteSettingsKey()
  // 使用 initCoreModules 初始化各模块时所用的 ctx.settings 作为差量基线，避免异步初始化窗口内漏掉变更
  const initialSettings = ctx.settings
  const initialSiteTheme = getSiteTheme(initialSettings, siteSettingsKey)
  let lastLanguage = initialSettings.language
  let lastSyncNativePageTheme = initialSettings.theme?.syncNativePageTheme ?? true
  let lastLightStyleId = initialSiteTheme.lightStyleId || "google-gradient"
  let lastDarkStyleId = initialSiteTheme.darkStyleId || "classic-dark"
  let lastPageWidthKey = JSON.stringify(getSitePageWidth(initialSettings, siteSettingsKey))
  let lastUserQueryWidthKey = JSON.stringify(
    getSiteUserQueryWidth(initialSettings, siteSettingsKey),
  )
  let lastZenModeKey = JSON.stringify(getSiteZenMode(initialSettings, siteSettingsKey))
  let lastCleanModeEnabled =
    Boolean(adapter.getCleanModeConfig()) &&
    getSiteCleanMode(initialSettings, siteSettingsKey).enabled
  let lastPanelAvoidanceEnabled =
    Boolean(adapter.getPanelAvoidanceConfig()) &&
    getSitePanelAvoidance(initialSettings, siteSettingsKey).enabled
  let lastPanelExpanded = initialSettings.panel?.panelExpanded
  let lastPanelMode = initialSettings.panel?.panelMode
  let lastAutoHideInputEnabled =
    Boolean(adapter.getAutoHideInputConfig()) &&
    getSiteAutoHideInput(initialSettings, siteSettingsKey).enabled
  let lastModelLockKey = JSON.stringify(getSiteModelLock(initialSettings, siteSettingsKey))
  let lastPreventAutoScroll = Boolean(initialSettings.panel?.preventAutoScroll)
  let lastMarkdownFixEnabled = getSiteMarkdownFix(initialSettings, siteId)
  let lastAIStudioRemoveWatermark = Boolean(initialSettings.aistudio?.removeWatermark)
  let lastContentWatermarkRemoval = Boolean(initialSettings.content?.watermarkRemoval)
  let lastTabKey = JSON.stringify(initialSettings.tab)
  let lastUsageMonitorKey = JSON.stringify(initialSettings.usageMonitor)
  let lastReadingHistoryKey = JSON.stringify(initialSettings.readingHistory)
  let lastContentKey = JSON.stringify(initialSettings.content)
  let lastUserQueryMarkdownEnabled = initialSettings.content?.userQueryMarkdown ?? true
  let lastAssistantMermaidEnabled = isAssistantMermaidEnabled(initialSettings)
  let lastChatGptKey = JSON.stringify(initialSettings.chatgpt)

  const handleSettingsUpdate = (newSettings: Settings) => {
    // 异步初始化期间适配器可能已被停用或切换，过期上下文不得再重建或更新模块
    if (ctx.isStale?.()) return

    if (newSettings.language && newSettings.language !== lastLanguage) {
      lastLanguage = newSettings.language
      setLanguage(newSettings.language)
      modules.assistantMermaidRenderer?.refreshLocalizedTexts()
      modules.layoutManager?.refreshLocalizedTexts()
    }

    // 1. Theme Manager - 只更新覆盖 CSS 与主题预置（不在此调用 applyModePreference 避免跨页反写回退）
    const newSiteTheme = getSiteTheme(newSettings, siteSettingsKey)
    if (newSiteTheme && modules.themeManager) {
      const nextSyncNativePageTheme = newSettings.theme?.syncNativePageTheme ?? true
      if (nextSyncNativePageTheme !== lastSyncNativePageTheme) {
        lastSyncNativePageTheme = nextSyncNativePageTheme
        modules.themeManager.setNativeThemeOverrideEnabled(nextSyncNativePageTheme)
      }
      const nextLightStyleId = newSiteTheme.lightStyleId || "google-gradient"
      const nextDarkStyleId = newSiteTheme.darkStyleId || "classic-dark"
      if (nextLightStyleId !== lastLightStyleId || nextDarkStyleId !== lastDarkStyleId) {
        lastLightStyleId = nextLightStyleId
        lastDarkStyleId = nextDarkStyleId
        modules.themeManager.setPresets(nextLightStyleId, nextDarkStyleId)
      }
    }

    // 2. Layout Manager update（minimal 站点允许主题与布局）
    const newSitePageWidth = getSitePageWidth(newSettings, siteSettingsKey)
    const newUserQueryWidth = getSiteUserQueryWidth(newSettings, siteSettingsKey)
    const newSiteZenMode = getSiteZenMode(newSettings, siteSettingsKey)
    const newZenModeEnabled = newSiteZenMode.enabled
    const newSiteCleanMode = getSiteCleanMode(newSettings, siteSettingsKey)
    const hasCleanConfig = !!adapter.getCleanModeConfig()
    const newCleanModeEnabled = hasCleanConfig && newSiteCleanMode.enabled
    const hasPanelAvoidanceConfig = !!adapter.getPanelAvoidanceConfig()
    const panelAvoidanceEnabled =
      hasPanelAvoidanceConfig && getSitePanelAvoidance(newSettings, siteSettingsKey).enabled
    const hasAutoHideInputConfig = !!adapter.getAutoHideInputConfig()
    const newAutoHideInputEnabled =
      hasAutoHideInputConfig && getSiteAutoHideInput(newSettings, siteSettingsKey).enabled

    const nextPageWidthKey = JSON.stringify(newSitePageWidth)
    const nextUserQueryWidthKey = JSON.stringify(newUserQueryWidth)
    const nextZenModeKey = JSON.stringify(newSiteZenMode)
    const nextPanelExpanded = newSettings.panel?.panelExpanded
    const nextPanelMode = newSettings.panel?.panelMode

    if (modules.layoutManager) {
      // 仅在对应布局切片真实变更时才更新 LayoutManager，避免修改无关设置触发整页样式重建与避让重测
      if (nextPageWidthKey !== lastPageWidthKey) {
        lastPageWidthKey = nextPageWidthKey
        modules.layoutManager.updateConfig(newSitePageWidth)
      }
      if (panelAvoidanceEnabled !== lastPanelAvoidanceEnabled) {
        lastPanelAvoidanceEnabled = panelAvoidanceEnabled
        if (panelAvoidanceEnabled) {
          modules.layoutManager.startPanelAvoidance()
        } else {
          modules.layoutManager.stopPanelAvoidance()
        }
      }
      if (nextPanelExpanded !== lastPanelExpanded || nextPanelMode !== lastPanelMode) {
        lastPanelExpanded = nextPanelExpanded
        lastPanelMode = nextPanelMode
        modules.layoutManager.refreshPanelAvoidance()
      }
      if (nextUserQueryWidthKey !== lastUserQueryWidthKey) {
        lastUserQueryWidthKey = nextUserQueryWidthKey
        modules.layoutManager.updateUserQueryConfig(newUserQueryWidth)
      }
      if (nextZenModeKey !== lastZenModeKey) {
        lastZenModeKey = nextZenModeKey
        modules.layoutManager.updateZenMode(newSiteZenMode)
      }
      if (newCleanModeEnabled !== lastCleanModeEnabled) {
        lastCleanModeEnabled = newCleanModeEnabled
        modules.layoutManager.updateCleanMode(newCleanModeEnabled)
      }
      if (newAutoHideInputEnabled !== lastAutoHideInputEnabled) {
        lastAutoHideInputEnabled = newAutoHideInputEnabled
        modules.layoutManager.updateAutoHideInput(newAutoHideInputEnabled)
      }
    } else if (
      newSitePageWidth?.enabled ||
      newUserQueryWidth?.enabled ||
      newZenModeEnabled ||
      newCleanModeEnabled ||
      panelAvoidanceEnabled ||
      newAutoHideInputEnabled
    ) {
      lastPageWidthKey = nextPageWidthKey
      lastUserQueryWidthKey = nextUserQueryWidthKey
      lastZenModeKey = nextZenModeKey
      lastCleanModeEnabled = newCleanModeEnabled
      lastPanelAvoidanceEnabled = panelAvoidanceEnabled
      lastPanelExpanded = nextPanelExpanded
      lastPanelMode = nextPanelMode
      lastAutoHideInputEnabled = newAutoHideInputEnabled

      modules.layoutManager = new LayoutManager(adapter, newSitePageWidth)
      if (newSitePageWidth?.enabled) modules.layoutManager.apply()
      if (panelAvoidanceEnabled) modules.layoutManager.startPanelAvoidance()
      if (newUserQueryWidth?.enabled) modules.layoutManager.updateUserQueryConfig(newUserQueryWidth)
      if (newZenModeEnabled) modules.layoutManager.updateZenMode(newSiteZenMode)
      if (newCleanModeEnabled) modules.layoutManager.updateCleanMode(true)
      if (newAutoHideInputEnabled) modules.layoutManager.updateAutoHideInput(true)
    }

    // minimal 模式仅运行 ThemeManager 与 LayoutManager，与 initCoreModules 门控严格对齐
    if (adapter.getEnhancementMode() === "minimal") return

    // 3. Model Locker update
    const newModelConfig = getSiteModelLock(newSettings, siteSettingsKey)
    const nextModelLockKey = JSON.stringify(newModelConfig)
    if (nextModelLockKey !== lastModelLockKey) {
      lastModelLockKey = nextModelLockKey
      if (newModelConfig && modules.modelLocker) {
        modules.modelLocker.updateConfig(newModelConfig)
      }
    }

    // 4. Scroll Lock update
    const nextPreventAutoScroll = Boolean(newSettings?.panel?.preventAutoScroll)
    if (nextPreventAutoScroll !== lastPreventAutoScroll) {
      lastPreventAutoScroll = nextPreventAutoScroll
      if (newSettings && modules.scrollLockManager) {
        updateCoreModule(modules.scrollLockManager, newSettings)
      }
    }

    // 5. Markdown Fix update
    const markdownFixEnabled = getSiteMarkdownFix(newSettings, siteId)
    if (markdownFixEnabled !== lastMarkdownFixEnabled) {
      lastMarkdownFixEnabled = markdownFixEnabled
      const config = adapter.getMarkdownFixerConfig()
      if (config && markdownFixEnabled) {
        if (!modules.markdownFixer) {
          modules.markdownFixer = new MarkdownFixer(config)
        }
        modules.markdownFixer.start()
      } else {
        modules.markdownFixer?.stop()
      }
    }

    // 6. Watermark Remover update
    const nextAIStudioRemoveWatermark = Boolean(newSettings?.aistudio?.removeWatermark)
    const nextContentWatermarkRemoval = Boolean(newSettings?.content?.watermarkRemoval)
    if (
      nextAIStudioRemoveWatermark !== lastAIStudioRemoveWatermark ||
      nextContentWatermarkRemoval !== lastContentWatermarkRemoval
    ) {
      lastAIStudioRemoveWatermark = nextAIStudioRemoveWatermark
      lastContentWatermarkRemoval = nextContentWatermarkRemoval
      if (newSettings) syncWatermarkRemover(newSettings, siteId)
    }

    // 7. Tab Manager update
    const nextTabKey = JSON.stringify(newSettings?.tab)
    if (nextTabKey !== lastTabKey) {
      lastTabKey = nextTabKey
      if (newSettings?.tab) {
        if (modules.tabManager) {
          modules.tabManager.updateSettings(newSettings.tab)
        } else {
          modules.tabManager = new TabManager(adapter, newSettings.tab)
          modules.tabManager.start()
        }
      }
    }

    // 8. Usage Counter update
    const nextUsageMonitorKey = JSON.stringify(newSettings?.usageMonitor)
    if (nextUsageMonitorKey !== lastUsageMonitorKey) {
      lastUsageMonitorKey = nextUsageMonitorKey
      if (newSettings?.usageMonitor) {
        if (modules.usageCounterManager) {
          modules.usageCounterManager.updateSettings(newSettings.usageMonitor)
        } else {
          modules.usageCounterManager = new UsageCounterManager(
            adapter,
            newSettings.usageMonitor,
            siteId,
          )
          modules.usageCounterManager.start()
        }
      }
    }

    // 9. Reading History update
    const nextReadingHistoryKey = JSON.stringify(newSettings?.readingHistory)
    if (nextReadingHistoryKey !== lastReadingHistoryKey) {
      lastReadingHistoryKey = nextReadingHistoryKey
      if (newSettings?.readingHistory) {
        if (modules.readingHistoryManager) {
          modules.readingHistoryManager.updateSettings(newSettings.readingHistory)
        } else if (
          newSettings.readingHistory.persistence &&
          adapter.hasFeatureCapability("reading-history")
        ) {
          modules.readingHistoryManager = new ReadingHistoryManager(
            adapter,
            newSettings.readingHistory,
          )
          modules.readingHistoryManager.startRecording()
        }
      }
    }

    // 10. Copy Manager update
    const nextContentKey = JSON.stringify(newSettings?.content)
    if (nextContentKey !== lastContentKey) {
      lastContentKey = nextContentKey
      if (newSettings?.content) {
        if (modules.copyManager) {
          modules.copyManager.updateSettings(newSettings.content)
        } else {
          modules.copyManager = new CopyManager(newSettings.content, adapter)
          if (newSettings.content.formulaCopy) modules.copyManager.initFormulaCopy()
          if (newSettings.content.tableCopy) modules.copyManager.initTableCopy()
        }
      }
    }

    // 11. User Query Markdown Renderer update
    const nextUserQueryMarkdownEnabled = newSettings?.content?.userQueryMarkdown ?? true
    if (nextUserQueryMarkdownEnabled !== lastUserQueryMarkdownEnabled) {
      lastUserQueryMarkdownEnabled = nextUserQueryMarkdownEnabled
      if (nextUserQueryMarkdownEnabled) {
        if (modules.userQueryMarkdownRenderer) {
          modules.userQueryMarkdownRenderer.updateSettings(true)
        } else {
          modules.userQueryMarkdownRenderer = new UserQueryMarkdownRenderer(adapter, true)
        }
      } else {
        modules.userQueryMarkdownRenderer?.updateSettings(false)
      }
    }

    // 12. Assistant Mermaid Renderer update
    const nextAssistantMermaidEnabled = isAssistantMermaidEnabled(newSettings)
    if (nextAssistantMermaidEnabled !== lastAssistantMermaidEnabled) {
      lastAssistantMermaidEnabled = nextAssistantMermaidEnabled
      initAssistantMermaidRenderer({
        adapter,
        settings: newSettings,
        siteId,
        isStale: ctx.isStale,
      })
    }

    // 13. ChatGPT 长对话渲染性能优化 update
    const nextChatGptKey = JSON.stringify(newSettings?.chatgpt)
    if (nextChatGptKey !== lastChatGptKey) {
      lastChatGptKey = nextChatGptKey
      if (siteId === SITE_IDS.CHATGPT && newSettings?.chatgpt) {
        if (modules.chatgptPerfManager) {
          modules.chatgptPerfManager.update(newSettings.chatgpt)
        } else {
          modules.chatgptPerfManager = new ChatGptPerfManager(adapter, newSettings.chatgpt)
          modules.chatgptPerfManager.start()
        }
      }
    }
  }

  const unsubscribe = subscribeSettings(handleSettingsUpdate)
  // 若 initCoreModules 异步初始化窗口内设置已变化（且上下文未过期），立即补同步一次避免等到下次变更
  const latestSettings = getSettingsState()
  if (!ctx.isStale?.() && latestSettings !== initialSettings) {
    handleSettingsUpdate(latestSettings)
  }

  return unsubscribe
}

/**
 * 初始化 URL 变化监听 (SPA 导航)
 */
export function initUrlChangeObserver(ctx: ModulesContext): () => void {
  const { adapter } = ctx

  let lastPathname = window.location.pathname
  let readingHistoryRestoreRequestId = 0

  const handleUrlChange = async () => {
    if (ctx.isStale?.()) return
    const currentPathname = window.location.pathname
    if (currentPathname === lastPathname) return

    lastPathname = currentPathname
    console.debug("[Ophel] URL changed, reinitializing modules...")

    // 1. 阅读历史：停止录制 → 在可取消的稳定等待后恢复并重启
    const restoreRequestId = ++readingHistoryRestoreRequestId
    const readingHistoryManager = modules.readingHistoryManager
    if (readingHistoryManager) {
      readingHistoryManager.stopRecording()
      const toastModulePromise = import("~utils/toast")

      void (async () => {
        const shouldSkipRestore = consumeSkipReadingHistoryRestoreFlag()
        let restored = false

        if (!shouldSkipRestore) {
          restored = await readingHistoryManager.restoreProgress(
            (msg) => {
              void toastModulePromise.then(({ showToast }) => showToast(msg, 3000))
            },
            { delayMs: 1500 },
          )
        }

        if (
          restoreRequestId !== readingHistoryRestoreRequestId ||
          modules.readingHistoryManager !== readingHistoryManager
        ) {
          return
        }

        if (restored) {
          const { showToast } = await toastModulePromise
          if (restoreRequestId !== readingHistoryRestoreRequestId) return
          showToast(t("restoredPosition"), 2000)
        }

        readingHistoryManager.startRecording()
      })()
    }

    // 2. 大纲刷新 - 通过全局事件通知 App.tsx
    window.dispatchEvent(new Event("gh-url-change"))

    // 3. 标签页标题更新
    if (modules.tabManager) {
      modules.tabManager.resetConversationTitleCache()
      ;[300, 800, 1500].forEach((delay) =>
        setTimeout(() => modules.tabManager?.updateTabName(true), delay),
      )
    }

    // 4. Textarea 重新查找
    adapter.findTextarea()

    // 5. 本地计数面板重新挂载
    modules.usageCounterManager?.handleUrlChange()

    // 6. 模型锁定重新触发（新对话/新页面可能重置模型）
    modules.modelLocker?.relock(300)
  }

  const stopBroadcaster = startPageUrlChangeBroadcaster()
  window.addEventListener(EVENT_PAGE_URL_CHANGE, handleUrlChange)

  return () => {
    window.removeEventListener(EVENT_PAGE_URL_CHANGE, handleUrlChange)
    stopBroadcaster()
    readingHistoryRestoreRequestId++
  }
}

declare const __PLATFORM__: "extension" | "userscript" | undefined

/**
 * 停止并释放全部核心模块（适配器切换 / 站点离开时使用）。
 *
 * initCoreModules 只负责创建与覆盖引用，旧实例的监听器和观察者不会自己消失，
 * 必须在这里逐个停掉；主题管理器是跨适配器复用的全局单例，不在本函数范围内。
 */
export function destroyCoreModules(): void {
  if (readingHistoryAutoStartTimer) {
    clearTimeout(readingHistoryAutoStartTimer)
    readingHistoryAutoStartTimer = null
  }
  if (hostThemeSyncTimer) {
    clearTimeout(hostThemeSyncTimer)
    hostThemeSyncTimer = null
  }

  modules.assistantMermaidRenderer?.stop()
  modules.chatgptPerfManager?.stop()
  modules.copyManager?.stop()
  modules.layoutManager?.stop()
  modules.markdownFixer?.stop()
  modules.tabManager?.destroy()
  modules.watermarkRemover?.stop()
  if (document.documentElement?.dataset?.ophelAistudioWatermarkBlock === "1") {
    setAIStudioWatermarkBlockerEnabled(false)
  }
  modules.readingHistoryManager?.destroy()
  modules.modelLocker?.stop()
  modules.scrollLockManager?.stop()
  modules.userQueryMarkdownRenderer?.destroy()
  modules.usageCounterManager?.destroy()
  modules.themeManager?.cleanupHostThemeSync()

  modules = {
    assistantMermaidRenderer: null,
    chatgptPerfManager: null,
    themeManager: modules.themeManager,
    copyManager: null,
    layoutManager: null,
    markdownFixer: null,
    tabManager: null,
    watermarkRemover: null,
    readingHistoryManager: null,
    modelLocker: null,
    scrollLockManager: null,
    userQueryMarkdownRenderer: null,
    usageCounterManager: null,
  }
}

/**
 * 清除全部数据时的模块清理
 */
export function handleClearAllData(): void {
  if (readingHistoryAutoStartTimer) {
    clearTimeout(readingHistoryAutoStartTimer)
    readingHistoryAutoStartTimer = null
  }
  if (hostThemeSyncTimer) {
    clearTimeout(hostThemeSyncTimer)
    hostThemeSyncTimer = null
  }
  if (modules.readingHistoryManager) {
    modules.readingHistoryManager.destroy()
    modules.readingHistoryManager = null
  }
  if (modules.usageCounterManager) {
    modules.usageCounterManager.destroy()
    modules.usageCounterManager = null
  }

  try {
    const isUserscript = typeof __PLATFORM__ !== "undefined" && __PLATFORM__ === "userscript"
    if (isUserscript) {
      localStorage.removeItem("ophel_us_theme_cache")
    } else {
      localStorage.removeItem("ophel_ext_theme_cache")
    }
    // 历史遗留键：引导状态已迁移至 platform.storage（ophel:guidance:*）
    localStorage.removeItem("ophel:global-search-shortcut-nudge:v1")
  } catch (e) {
    console.warn("Failed to clear theme cache from localStorage:", e)
  }
}

/**
 * 获取当前模块实例
 */
export function getModuleInstances(): ModuleInstances {
  return modules
}
