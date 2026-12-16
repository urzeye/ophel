import type { OutlineItem, OutlineSource, SiteAdapter } from "~adapters/base"
import { SITE_IDS } from "~constants"
import type { Settings } from "~utils/storage"
import { useBookmarkStore, type Bookmark } from "~stores/bookmarks-store"
import { useSettingsStore } from "~stores/settings-store"
import { showToast } from "~utils/toast"
import { t } from "~utils/i18n"
import {
  EVENT_MONITOR_COMPLETE,
  EVENT_MONITOR_START,
  EVENT_OUTLINE_DATA_UPDATED,
  EVENT_OUTLINE_JUMP_COMPLETED,
} from "~utils/messaging"
import { signalReadingHistoryUserNavigation } from "~utils/reading-history-navigation"
import { isThemeTransitionActive } from "~utils/theme-transition"
import {
  estimateGroupedVirtualTops,
  type VirtualOutlineSlot,
} from "~utils/virtual-outline-position"

type ExtendedOutlineItem = OutlineItem & {
  isBookmarked?: boolean
  isGhost?: boolean
  bookmarkId?: string
  scrollTop?: number
}

type MeasuredOutlineNode = {
  node: OutlineNode
} & MeasuredOutlineElement

type MeasuredOutlineElement = {
  top: number
  height: number
}

type ScrollViewportRect = {
  left: number
  top: number
  right: number
  bottom: number
  width: number
  height: number
}

export interface OutlineNode extends OutlineItem {
  children: OutlineNode[]
  relativeLevel: number
  index: number
  collapsed: boolean
  forceExpanded?: boolean
  forceVisible?: boolean // 定位时强制可见
  isMatch?: boolean
  hasMatchedDescendant?: boolean
  queryIndex?: number
  // Bookmark props
  isBookmarked?: boolean
  isGhost?: boolean
  bookmarkId?: string
  scrollTop?: number
  scrollHeight?: number
}

interface TreeState {
  collapsed: boolean
  forceExpanded?: boolean
  hadChildren: boolean
}

type OutlineActiveConsumer = "outlineTab" | "globalSearch"

/**
 * 增量 djb2 hash 器：逐段混入字符串，避免把全部大纲文本
 * join 成一个长字符串再 hash（长对话每次刷新都会产生大字符串分配）
 */
function createDjb2Mixer() {
  let hash = 5381
  return {
    mix(str: string) {
      for (let i = 0; i < str.length; i++) {
        hash = ((hash << 5) + hash + str.charCodeAt(i)) >>> 0
      }
    },
    digest(): string {
      return hash.toString(16).padStart(8, "0")
    },
  }
}

export class OutlineManager {
  private siteAdapter: SiteAdapter
  private settings: Settings["features"]["outline"]

  private tree: OutlineNode[] = []
  private flatItems: OutlineItem[] = []
  private flatNodes: OutlineNode[] = []
  private scrollNodes: OutlineNode[] = []
  private scrollPositions: number[] = []
  private scrollHeights: number[] = []
  private scrollPositionsStale: boolean = true
  private lastActiveFlatIndex: number | null = null
  private sources: OutlineSource[] = []
  private activeSourceId: string = "conversation"
  private previousSessionId: string

  // State
  private minLevel: number = 1
  private treeKey: string = ""
  private listeners: (() => void)[] = []
  private isAutoUpdating = false
  private observedAutoUpdateTarget: Node | null = null

  // UI State
  private expandLevel: number = 6
  private levelCounts: Record<number, number> = {}
  private isAllExpanded: boolean = false

  // Search State
  private searchQuery: string = ""
  private preSearchState: Record<string, TreeState> | null = null
  private preSearchExpandLevel: number | null = null // 保存搜索前的层级
  private searchLevelManual: boolean = false
  private matchCount: number = 0

  // Bookmark Filter Mode
  private bookmarkMode: boolean = false
  private preBookmarkModeState: Record<string, boolean> | null = null // 保存收藏模式前的折叠状态
  private ghostBookmarkIds: Set<string> = new Set()

  // 生成状态追踪（用于检测生成完成后刷新）
  private wasGenerating: boolean = false
  private postGenerationScheduled: boolean = false // 防止重复触发
  private pendingPostGenerationRefresh: boolean = false // 切 Tab / 面板折叠 / 页面后台时暂存待重建标记
  private pendingExpandLevelOverride: number | null = null // 非活跃态跨标签同步 expandLevel 暂存值
  private postGenerationTimer: ReturnType<typeof setTimeout> | null = null

  // 兜底方案：基于内容变化检测
  private lastTreeChangeTime: number = 0
  private fallbackRefreshTimer: ReturnType<typeof setTimeout> | null = null
  private static readonly FALLBACK_DELAY = 3000 // 3秒无变化后触发强制刷新

  // 使用方激活状态（只有至少一个入口需要实时大纲时才监听）
  private isActive: boolean = false
  private isPageVisible: boolean = typeof document === "undefined" ? true : !document.hidden
  private activeConsumers = new Set<OutlineActiveConsumer>()

  // 防止 refresh 期间书签更新触发循环调用
  private isRefreshing: boolean = false

  // Global refresh debounce (防止多处同时触发时的重复执行)
  private refreshDebounceTimer: ReturnType<typeof setTimeout> | null = null
  private readonly REFRESH_DEBOUNCE_MS = 300
  // 程序化跳转后的错峰刷新节奏（与 handleUrlChange 同理）：虚拟滚动站点的
  // DOM 换挂载是异步的，单次过早 refresh 会抽到旧 DOM 且因文本未变静默跳过
  private readonly JUMP_REFRESH_DELAYS = [80, 250, 600, 1200]
  private readonly ROUTE_REFRESH_DELAYS = [80, 250, 600, 1200]
  private jumpRefreshTimers = new Set<ReturnType<typeof setTimeout>>()
  private routeRefreshTimers = new Set<ReturnType<typeof setTimeout>>()
  private lastRouteChangeAt = 0

  // 设置变更回调
  private onExpandLevelChange?: (level: number) => void
  private onShowUserQueriesChange?: (show: boolean) => void

  // 需要手动释放的资源
  private boundHandleMessage = (event: MessageEvent) => this.handleMessage(event)
  private boundHandleVisibilityChange = () => this.handleVisibilityChange()
  private unsubscribeBookmarks: (() => void) | null = null
  private destroyed = false

  constructor(
    adapter: SiteAdapter,
    settings: Settings["features"]["outline"],
    onExpandLevelChange?: (level: number) => void,
    onShowUserQueriesChange?: (show: boolean) => void,
  ) {
    this.siteAdapter = adapter
    this.previousSessionId = adapter.getSessionId()
    // 浅拷贝避免 setShowUserQueries 原地修改 settings-store 嵌套对象破坏 WeakMap 序列化缓存
    this.settings = { ...settings }
    this.onExpandLevelChange = onExpandLevelChange
    this.onShowUserQueriesChange = onShowUserQueriesChange
    this.sources = this.normalizeSources(this.siteAdapter.getOutlineSources())

    // 从设置中读取保存的层级
    this.expandLevel = settings.expandLevel ?? 6

    // Listen to monitor messages & tab visibility
    window.addEventListener("message", this.boundHandleMessage)
    document.addEventListener("visibilitychange", this.boundHandleVisibilityChange)

    // 订阅 bookmarks-store，当书签变化时刷新大纲
    this.unsubscribeBookmarks = useBookmarkStore.subscribe(() => {
      // 只有在激活且页面可见时才实时刷新；切回前台/展开面板时会同步补刷
      this.scheduleRefreshOrDefer()
    })

    // 不在构造函数中启动 auto-update（由 setActive 控制）；
    // 仅对支持动态文档源的站点按需启动轻量 sourceObserver，保障初始折叠态也能感知侧栏文档变化。
    this.updateAutoUpdateState()
  }

  /** 当前是否处于实时保鲜状态（至少有一个活跃消费方且标签页在前台） */
  getIsActive(): boolean {
    return this.isActive && this.isPageVisible
  }

  /**
   * 统一门控调度入口：活跃且可见时走常规 refresh（命中 treeKey 缓存时原地同步不重建整树）；
   * 非活跃或后台态时暂存待重建标记，避免后台或折叠态无效 DOM 提取。
   */
  private scheduleRefreshOrDefer(options?: {
    immediate?: boolean
    markDirtyWhenDeferred?: boolean
    overrideLevel?: number
  }): void {
    if (this.destroyed || !this.settings.enabled) return
    if (!this.getIsActive()) {
      if (options?.markDirtyWhenDeferred) {
        this.pendingPostGenerationRefresh = true
      }
      if (options?.overrideLevel !== undefined && !this.bookmarkMode) {
        this.pendingExpandLevelOverride = options.overrideLevel
      }
      return
    }
    const overrideLevel = options?.overrideLevel ?? this.consumePendingExpandLevelOverride()
    this.refresh(overrideLevel, options?.immediate ?? false)
  }

  private consumePendingRefreshFlags(): void {
    if (this.pendingPostGenerationRefresh) {
      this.pendingPostGenerationRefresh = false
      this.treeKey = ""
    }
  }

  private consumePendingExpandLevelOverride(): number | undefined {
    if (this.pendingExpandLevelOverride === null) return undefined
    const level = this.pendingExpandLevelOverride
    this.pendingExpandLevelOverride = null
    return this.bookmarkMode ? undefined : level
  }

  /**
   * 供外部消费方（快捷键跳转、非对话大纲导出等）在非活跃态按需同步刷新，
   * 并一并消费暂存的生成后重建标记。
   */
  ensureFresh() {
    if (this.destroyed || !this.settings.enabled || this.getIsActive()) return
    this.consumePendingRefreshFlags()
    const overrideLevel = this.consumePendingExpandLevelOverride()
    this.refresh(overrideLevel, true)
    // 若切会话后的短窗口内同步探测仍为空树，保留待重建标记避免后续展开漏刷
    if (
      this.tree.length === 0 &&
      this.lastRouteChangeAt > 0 &&
      Date.now() - this.lastRouteChangeAt <
        this.ROUTE_REFRESH_DELAYS[this.ROUTE_REFRESH_DELAYS.length - 1]
    ) {
      this.pendingPostGenerationRefresh = true
    }
  }

  private scheduleRouteRefreshProbes(routeVersion: number, elapsedMs: number = 0): void {
    for (const timer of this.routeRefreshTimers) {
      clearTimeout(timer)
    }
    this.routeRefreshTimers.clear()

    const remainingDelays = this.ROUTE_REFRESH_DELAYS.filter((delay) => delay > elapsedMs)
    if (remainingDelays.length === 0) return

    remainingDelays.forEach((delay, index) => {
      const waitMs = Math.max(0, delay - elapsedMs)
      const timer = setTimeout(() => {
        this.routeRefreshTimers.delete(timer)
        if (this.destroyed || routeVersion !== this.routeChangeVersion) return

        if (!this.getIsActive()) {
          this.pendingPostGenerationRefresh = true
          return
        }

        this.refresh(undefined, true)

        if (index === remainingDelays.length - 1) {
          this.updateAutoUpdateState()
        }
      }, waitMs)
      this.routeRefreshTimers.add(timer)
    })
  }

  /**
   * 切会话后短窗口（<1200ms）内从折叠/后台恢复活跃时，补齐尚未到期的错峰延迟探测，
   * 避免新对话 DOM 尚未就绪瞬间单次同步刷新卡死为空树。
   */
  private resumePendingRouteProbesIfNeeded(): void {
    if (
      this.destroyed ||
      !this.settings.enabled ||
      !this.getIsActive() ||
      this.lastRouteChangeAt <= 0
    )
      return
    if (this.routeRefreshTimers.size > 0) return

    const maxDelay = this.ROUTE_REFRESH_DELAYS[this.ROUTE_REFRESH_DELAYS.length - 1]
    const elapsed = Date.now() - this.lastRouteChangeAt
    if (elapsed >= 0 && elapsed < maxDelay) {
      this.scheduleRouteRefreshProbes(this.routeChangeVersion, elapsed)
    }
  }

  // 设置 Tab 激活状态（由 OutlineTab 调用）
  setActive(active: boolean) {
    this.setActiveConsumer("outlineTab", active)
  }

  setGlobalSearchActive(active: boolean) {
    this.setActiveConsumer("globalSearch", active)
  }

  private setActiveConsumer(consumer: OutlineActiveConsumer, active: boolean) {
    if (this.destroyed) return
    const wasActive = this.isActive
    const wasConsumerActive = this.activeConsumers.has(consumer)

    if (active) {
      this.activeConsumers.add(consumer)
    } else {
      this.activeConsumers.delete(consumer)
    }

    this.isActive = this.activeConsumers.size > 0
    this.updateAutoUpdateState()

    const shouldRefreshOnActivation =
      !wasActive || (consumer === "outlineTab" && active && !wasConsumerActive)

    if (!this.isActive || !this.isPageVisible || !shouldRefreshOnActivation) return

    // 切回时如果有待处理的生成完成刷新，立即重建
    this.consumePendingRefreshFlags()
    const overrideLevel = this.consumePendingExpandLevelOverride()

    // 同步立即刷新，避免面板从折叠态滑出时短暂闪现旧大纲
    this.refresh(overrideLevel, true)
    this.resumePendingRouteProbesIfNeeded()
  }

  private handleVisibilityChange() {
    if (this.destroyed) return

    const nextVisible = !document.hidden
    if (nextVisible === this.isPageVisible) return

    this.isPageVisible = nextVisible
    this.updateAutoUpdateState()

    if (!nextVisible) {
      // 切入后台时取消待执行的防抖刷新，避免后台空扫
      if (this.refreshDebounceTimer) {
        clearTimeout(this.refreshDebounceTimer)
        this.refreshDebounceTimer = null
      }
      return
    }

    // 切回前台时：仅当有活跃消费方时立即同步补刷；否则保留 pending 标记留待面板展开时消费
    if (!this.isActive) return

    this.consumePendingRefreshFlags()
    const overrideLevel = this.consumePendingExpandLevelOverride()
    this.refresh(overrideLevel, true)
    this.resumePendingRouteProbesIfNeeded()
  }

  // 根据条件启动/停止自动更新
  private updateAutoUpdateState() {
    if (this.destroyed) return
    // 只有当：大纲功能开启 AND 自动更新开启 AND 存在活跃入口 AND 页面在前台 时才启用 Observer
    const shouldEnable = this.shouldEnableAutoUpdate()

    // 避免不必要的 start/stop；但若当前观察的容器已断连或已被 SPA 路由替换为新容器，必须重新绑定
    if (shouldEnable) {
      if (!this.isAutoUpdating) {
        this.startAutoUpdate()
      } else {
        const nextTarget = this.siteAdapter.getObserveTarget() ?? document.body
        if (
          this.observedAutoUpdateTarget !== nextTarget ||
          (this.observedAutoUpdateTarget && !this.observedAutoUpdateTarget.isConnected)
        ) {
          this.stopAutoUpdate()
          this.startAutoUpdate()
        }
      }
    } else if (this.isAutoUpdating) {
      this.stopAutoUpdate()
    }

    const shouldUsePeriodicFallback = this.shouldEnablePeriodicOutlineRefreshFallback()
    if (shouldUsePeriodicFallback && !this.periodicOutlineRefreshTimer) {
      this.startPeriodicOutlineRefreshFallback()
    } else if (!shouldUsePeriodicFallback && this.periodicOutlineRefreshTimer) {
      this.stopPeriodicOutlineRefreshFallback()
    }

    // 仅对支持动态文档源的站点保持轻量 sourceObserver（仅 childList、无 characterData、500ms 防抖），
    // 确保面板初始折叠或切到其他 Tab 时仍能感知 Claude Artifacts / Gemini Canvas / NotebookLM 文档变化。
    const shouldObserveSources =
      this.settings.enabled &&
      this.isPageVisible &&
      this.siteAdapter.supportsDynamicOutlineSources()

    if (shouldObserveSources && !this.sourceObserver) {
      this.startSourceObserver()
    } else if (!shouldObserveSources && this.sourceObserver) {
      this.stopSourceObserver()
    }
    // 否则保持当前状态不变
  }

  updateSettings(newSettings: Settings["features"]["outline"]) {
    if (this.destroyed || !newSettings) return

    const prevSettings = this.settings
    const updateIntervalChanged = prevSettings.updateInterval !== newSettings.updateInterval
    const enabledChanged = prevSettings.enabled !== newSettings.enabled
    const structureChanged =
      enabledChanged ||
      prevSettings.maxLevel !== newSettings.maxLevel ||
      prevSettings.showUserQueries !== newSettings.showUserQueries ||
      prevSettings.showWordCount !== newSettings.showWordCount
    const expandLevelChanged =
      newSettings.expandLevel !== undefined && newSettings.expandLevel !== this.expandLevel

    this.settings = { ...newSettings }
    if (updateIntervalChanged && this.periodicOutlineRefreshTimer) {
      this.stopPeriodicOutlineRefreshFallback()
    }
    // 同步 expandLevel
    if (newSettings.expandLevel !== undefined) {
      this.expandLevel = newSettings.expandLevel
    }

    if (!newSettings.enabled) {
      if (this.refreshDebounceTimer) {
        clearTimeout(this.refreshDebounceTimer)
        this.refreshDebounceTimer = null
      }
      if (this.postGenerationTimer) {
        clearTimeout(this.postGenerationTimer)
        this.postGenerationTimer = null
        this.postGenerationScheduled = false
      }
      this.pendingPostGenerationRefresh = false
      this.pendingExpandLevelOverride = null
      this.updateAutoUpdateState()
      return
    }

    // 收藏模式下禁止跨标签/设置同步下发 overrideLevel 冲散当前收藏折叠路径
    const shouldApplyExpandLevel = expandLevelChanged && !this.bookmarkMode
    if (structureChanged || shouldApplyExpandLevel) {
      this.scheduleRefreshOrDefer({
        markDirtyWhenDeferred: structureChanged,
        overrideLevel: shouldApplyExpandLevel ? newSettings.expandLevel : undefined,
      })
    }

    // 根据新设置更新 auto-update 状态
    this.updateAutoUpdateState()
  }

  // State for Auto Update
  private observer: MutationObserver | null = null
  private updateDebounceTimer: ReturnType<typeof setTimeout> | null = null
  private periodicOutlineRefreshTimer: ReturnType<typeof setInterval> | null = null
  private sourceObserver: MutationObserver | null = null
  private sourceRefreshTimer: ReturnType<typeof setTimeout> | null = null
  private outlineSourcesSignature: string = ""
  private routeChangeVersion = 0

  private handleMessage(event: MessageEvent) {
    if (this.destroyed) return
    // 兼容性与安全性平衡：与 TabManager 对齐，移除 event.source === window 检查
    // （油猴沙箱中 source 可能不一致），改用 origin 检查防止跨域 iframe 干扰
    if (event.origin !== window.location.origin) return

    const { type } = event.data || {}

    if (type === EVENT_OUTLINE_DATA_UPDATED) {
      // 适配器从站外数据源（如 DeepSeek 历史消息接口）补齐了大纲数据
      this.scheduleRefreshOrDefer({ markDirtyWhenDeferred: true })
      return
    }

    if (type === EVENT_OUTLINE_JUMP_COMPLETED) {
      // 程序化跳转完成后错峰刷新：仅当树里存在未挂载且无缓存位置的条目
      // （虚拟滚动 + 外部数据回填）才有意义，普通站点不受影响。
      // 必须用 immediate 绕过全局防抖，否则多次探测会被合并成一次过早的扫描
      const immediate = event.data?.immediateRefresh && this.supportsAsyncOutlineNavigation()
      if (
        this.isActive &&
        this.isPageVisible &&
        (this.hasPositionlessOutlineNodes() || immediate)
      ) {
        if (immediate) this.refresh(undefined, true)
        for (const timer of this.jumpRefreshTimers) {
          clearTimeout(timer)
        }
        this.jumpRefreshTimers.clear()
        for (const delay of this.JUMP_REFRESH_DELAYS) {
          const timer = setTimeout(() => {
            this.jumpRefreshTimers.delete(timer)
            if (this.destroyed || !this.isActive || !this.isPageVisible) return
            this.refresh(undefined, true)
          }, delay)
          this.jumpRefreshTimers.add(timer)
        }
      }
      return
    }

    if (type === EVENT_MONITOR_START) {
      this.siteAdapter.invalidateGeneratingCache?.()
      // 走 updateAutoUpdateState 而非 startAutoUpdate，避免同 URL 换 surface（如 ChatGPT 首页首轮发问）
      // 时旧 observer 仍停在隐藏容器上而漏掉重绑
      this.updateAutoUpdateState()
    } else if (type === EVENT_MONITOR_COMPLETE) {
      this.siteAdapter.invalidateGeneratingCache?.()
      this.stopAutoUpdate()
      // Final refresh：后台或面板折叠时延后到恢复可见时重建
      this.scheduleRefreshOrDefer({ markDirtyWhenDeferred: true })
    }
  }

  private shouldEnableAutoUpdate(): boolean {
    return this.settings.enabled && this.settings.autoUpdate && this.isActive && this.isPageVisible
  }

  private shouldEnablePeriodicOutlineRefreshFallback(): boolean {
    return (
      this.shouldEnableAutoUpdate() &&
      this.activeSourceId === "conversation" &&
      this.siteAdapter.usesPeriodicOutlineRefreshFallback()
    )
  }

  private getOutlineUpdateIntervalMs(): number {
    return (this.settings.updateInterval || 2) * 1000
  }

  private startAutoUpdate() {
    if (this.observer || !this.shouldEnableAutoUpdate()) return

    this.isAutoUpdating = true

    this.observer = new MutationObserver(() => {
      this.triggerAutoUpdate()
    })

    // 优先观察适配器指定的容器（比整个 document.body 范围更小），
    // 若适配器未提供则 fallback 到 document.body
    const observeTarget = this.siteAdapter.getObserveTarget() ?? document.body
    this.observedAutoUpdateTarget = observeTarget
    this.observer.observe(observeTarget, {
      childList: true,
      subtree: true,
      characterData: false, // 关闭文本变化监听，只监听 DOM 节点的增删，避免 AI 生成时每个字符都触发
    })
  }

  private stopAutoUpdate() {
    if (this.observer) {
      this.observer.disconnect()
      this.observer = null
    }
    this.observedAutoUpdateTarget = null
    if (this.updateDebounceTimer) {
      clearTimeout(this.updateDebounceTimer)
      this.updateDebounceTimer = null
    }
    // 注意：不清理 refreshDebounceTimer，因为它可能是由其他路径触发的
    // （例如设置更新、书签变化等），清理会导致这些 refresh 丢失
    this.isAutoUpdating = false
  }

  private startPeriodicOutlineRefreshFallback() {
    if (this.periodicOutlineRefreshTimer || !this.shouldEnablePeriodicOutlineRefreshFallback()) {
      return
    }

    this.periodicOutlineRefreshTimer = setInterval(() => {
      if (isThemeTransitionActive() || !this.shouldEnablePeriodicOutlineRefreshFallback()) return
      // 先复核 observeTarget 是否因同 URL surface 替换而切换（如 ChatGPT 首页首轮或分支切换），
      // 未切换且处于流式输出 + observer 活跃态时暂停兜底全量刷新，避免与防抖更新叠跑。
      const prevTarget = this.observedAutoUpdateTarget
      this.updateAutoUpdateState()
      const targetSwitched = prevTarget !== this.observedAutoUpdateTarget
      if (!targetSwitched && this.isAutoUpdating && this.siteAdapter.isGenerating?.()) return
      this.refresh()
    }, this.getOutlineUpdateIntervalMs())
  }

  private stopPeriodicOutlineRefreshFallback() {
    if (!this.periodicOutlineRefreshTimer) return

    clearInterval(this.periodicOutlineRefreshTimer)
    this.periodicOutlineRefreshTimer = null
  }

  private startSourceObserver() {
    if (this.sourceObserver || !document.body) return

    this.outlineSourcesSignature = this.siteAdapter.getOutlineSourcesSignature()

    this.sourceObserver = new MutationObserver(() => {
      if (this.sourceRefreshTimer) return
      this.sourceRefreshTimer = setTimeout(() => {
        this.sourceRefreshTimer = null
        if (this.destroyed) return
        const nextSignature = this.siteAdapter.getOutlineSourcesSignature()
        if (nextSignature !== this.outlineSourcesSignature) {
          this.outlineSourcesSignature = nextSignature
          if (this.getIsActive()) {
            this.refresh()
          } else {
            this.updateSources()
            this.pendingPostGenerationRefresh = true
            this.notify()
          }
        }
      }, 500)
    })

    this.sourceObserver.observe(document.body, {
      childList: true,
      subtree: true,
    })
  }

  private stopSourceObserver() {
    if (this.sourceObserver) {
      this.sourceObserver.disconnect()
      this.sourceObserver = null
    }
    if (this.sourceRefreshTimer) {
      clearTimeout(this.sourceRefreshTimer)
      this.sourceRefreshTimer = null
    }
  }

  private triggerAutoUpdate() {
    const interval = (this.settings.updateInterval || 2) * 1000

    // Debounce logic: wait for interval before updating
    if (!this.updateDebounceTimer) {
      this.updateDebounceTimer = setTimeout(() => {
        this.executeAutoUpdate()
      }, interval)
    }
  }

  private executeAutoUpdate() {
    if (this.updateDebounceTimer) {
      clearTimeout(this.updateDebounceTimer)
      this.updateDebounceTimer = null
    }
    if (isThemeTransitionActive()) {
      this.triggerAutoUpdate()
      return
    }

    // 检测生成状态变化
    const isGenerating = this.siteAdapter.isGenerating()

    // 如果之前在生成，现在不生成了 = 生成刚完成（防止重复触发）
    if (this.wasGenerating && !isGenerating && !this.postGenerationScheduled) {
      this.postGenerationScheduled = true
      if (this.postGenerationTimer) {
        clearTimeout(this.postGenerationTimer)
      }
      // 生成完成后延迟 500ms 再刷新，确保 DOM 稳定
      this.postGenerationTimer = setTimeout(() => {
        this.postGenerationTimer = null
        this.postGenerationScheduled = false
        if (this.destroyed) return
        if (!this.isActive || !this.isPageVisible) {
          // Tab 已切走、面板折叠或页面切入后台，标记为待刷新，恢复可见时再执行
          this.pendingPostGenerationRefresh = true
          return
        }
        // 清空 treeKey 强制重建树，获取新的 DOM 元素引用
        this.treeKey = ""
        this.refresh()
      }, 500)
    }

    this.wasGenerating = isGenerating

    // 记录当前 treeKey 用于检测变化
    const oldTreeKey = this.treeKey
    this.refresh(undefined, true) // immediate = true，确保 fallback 检测逻辑正常工作

    // 兜底方案：检测内容变化
    if (this.treeKey !== oldTreeKey) {
      // 有新内容，记录时间并重置计时器
      this.lastTreeChangeTime = Date.now()
      if (this.fallbackRefreshTimer) {
        clearTimeout(this.fallbackRefreshTimer)
      }
      // 记录触发 timer 时的 treeKey，用于判断后续是否已自然更新
      const keyAtSchedule = this.treeKey
      // 设置兜底计时器：如果 3 秒内没有新变化，触发强制刷新
      this.fallbackRefreshTimer = setTimeout(() => {
        this.fallbackRefreshTimer = null
        if (this.destroyed) return
        if (!this.isActive || !this.isPageVisible) {
          this.pendingPostGenerationRefresh = true
          return
        }
        // 确保确实 3 秒没有变化
        if (Date.now() - this.lastTreeChangeTime >= OutlineManager.FALLBACK_DELAY - 100) {
          // 只有 treeKey 没有自然更新时才强制重建，避免打断正常状态恢复
          if (this.treeKey === keyAtSchedule) {
            this.treeKey = "" // 强制重建
            this.refresh()
          }
        }
      }, OutlineManager.FALLBACK_DELAY)
    }
  }

  subscribe(listener: () => void) {
    this.listeners.push(listener)
    return () => {
      this.listeners = this.listeners.filter((l) => l !== listener)
    }
  }

  // 释放全部外部资源：面板卸载或适配器切换后必须调用，避免泄漏监听与计时器
  destroy() {
    if (this.destroyed) return
    this.destroyed = true
    // 递增路由版本号，确保 handleUrlChange 尚未触发的延迟探测回调自动失效
    this.routeChangeVersion++

    window.removeEventListener("message", this.boundHandleMessage)
    document.removeEventListener("visibilitychange", this.boundHandleVisibilityChange)
    this.unsubscribeBookmarks?.()
    this.unsubscribeBookmarks = null

    this.stopAutoUpdate()
    this.stopPeriodicOutlineRefreshFallback()
    this.stopSourceObserver()

    if (this.refreshDebounceTimer) {
      clearTimeout(this.refreshDebounceTimer)
      this.refreshDebounceTimer = null
    }
    if (this.postGenerationTimer) {
      clearTimeout(this.postGenerationTimer)
      this.postGenerationTimer = null
    }
    this.postGenerationScheduled = false
    if (this.fallbackRefreshTimer) {
      clearTimeout(this.fallbackRefreshTimer)
      this.fallbackRefreshTimer = null
    }
    for (const timer of this.jumpRefreshTimers) {
      clearTimeout(timer)
    }
    this.jumpRefreshTimers.clear()
    for (const timer of this.routeRefreshTimers) {
      clearTimeout(timer)
    }
    this.routeRefreshTimers.clear()
    this.lastRouteChangeAt = 0

    this.pendingPostGenerationRefresh = false
    this.pendingExpandLevelOverride = null
    this.listeners = []
    this.activeConsumers.clear()
    this.isActive = false
  }

  private notify() {
    this.listeners.forEach((l) => l())
  }

  private normalizeSources(sources: OutlineSource[]): OutlineSource[] {
    const normalized = sources.filter((source) => source.available)
    if (normalized.length > 0) return normalized
    return [{ id: "conversation", kind: "conversation", label: "对话", available: true }]
  }

  private updateSources(): boolean {
    const nextSources = this.normalizeSources(this.siteAdapter.getOutlineSources())
    const nextKey = nextSources
      .map((source) => `${source.id}:${source.kind}:${source.label}:${source.count ?? ""}`)
      .join("|")
    const currentKey = this.sources
      .map((source) => `${source.id}:${source.kind}:${source.label}:${source.count ?? ""}`)
      .join("|")

    this.sources = nextSources

    if (!this.sources.some((source) => source.id === this.activeSourceId)) {
      this.activeSourceId = this.sources[0]?.id ?? "conversation"
      this.treeKey = ""
    }

    return nextKey !== currentKey
  }

  getBookmarkSessionId(sourceId = this.activeSourceId): string {
    const sessionId = this.siteAdapter.getSessionId()
    if (sourceId === "conversation") return sessionId
    // 持久书签沿用稳定栏目键，正文指纹只用于临时导航和刷新。
    return `${sessionId}::${sourceId}`
  }

  getTree(): OutlineNode[] {
    return this.tree
  }

  /**
   * 获取扁平化的大纲项列表
   * 供 InlineBookmarkManager 使用
   */
  getFlatItems(): OutlineItem[] {
    return this.flatItems
  }

  getSources(): OutlineSource[] {
    return this.sources
  }

  getActiveSourceId(): string {
    return this.activeSourceId
  }

  getNavigationContext() {
    return this.siteAdapter.getOutlineNavigationContext(this.activeSourceId)
  }

  setActiveSource(sourceId: string): void {
    if (sourceId === this.activeSourceId) return

    const target = this.sources.find((source) => source.id === sourceId && source.available)
    if (!target) return

    this.activeSourceId = sourceId
    this.tree = []
    this.flatItems = []
    this.flatNodes = []
    this.scrollNodes = []
    this.scrollPositions = []
    this.scrollHeights = []
    this.scrollPositionsStale = true
    this.lastActiveFlatIndex = null
    this.treeKey = ""
    this.preSearchState = null
    this.preSearchExpandLevel = null
    this.searchLevelManual = false
    this.matchCount = 0

    // 若切换到非对话源（如文档源），且当前 expandLevel 为 0（在对话中代表“仅用户提问”）
    // 由于文档源中不存在用户提问节点，保留 0 级会导致文档所有标题被隐藏而呈现空状态，因此重置为默认展开级别 6
    if (target.kind === "document" || sourceId !== "conversation") {
      if (this.expandLevel === 0) {
        this.expandLevel = 6
      }
    }

    this.updateAutoUpdateState()
    this.refresh()
    this.notify()
  }

  /**
   * 获取大纲项的签名（用于书签标识）
   * 供 InlineBookmarkManager 使用
   */
  getSignature(item: OutlineItem, sourceId = this.activeSourceId): string {
    return this.generateSignature(item, sourceId)
  }

  getSearchQuery() {
    return this.searchQuery
  }

  getScrollContainer(): HTMLElement | null {
    return this.siteAdapter.getOutlineScrollContainer(this.activeSourceId)
  }

  markScrollPositionsStale() {
    this.scrollPositionsStale = true
  }

  isSiteGenerating(): boolean {
    return this.siteAdapter.isGenerating()
  }

  // 收藏模式
  setBookmarkMode(enabled: boolean) {
    if (enabled && !this.siteAdapter.supportsOutlineBookmarks()) return
    if (enabled && !this.bookmarkMode) {
      this.pendingExpandLevelOverride = null
      // 开启收藏模式：保存当前折叠状态
      this.preBookmarkModeState = this.saveTreeCollapsedState(this.tree)
      // 先全部折叠
      this.collapseAllExpandedState(this.tree)
      // 再展开收藏路径
      this.expandBookmarkPaths(this.tree)
    } else if (!enabled && this.bookmarkMode) {
      // 关闭收藏模式：恢复之前的折叠状态
      if (this.preBookmarkModeState) {
        this.restoreTreeCollapsedState(this.tree, this.preBookmarkModeState)
        this.preBookmarkModeState = null
      }
    }
    this.bookmarkMode = enabled

    // 如果当前有搜索，重新执行搜索以更新结果计数和高亮状态（应用新的过滤逻辑）
    if (this.searchQuery) {
      this.performSearch(this.searchQuery)
    }

    this.notify()
  }

  toggleBookmarkMode() {
    this.setBookmarkMode(!this.bookmarkMode)
  }

  getBookmarkMode() {
    return this.bookmarkMode
  }

  /**
   * 保存树的折叠状态
   */
  private saveTreeCollapsedState(nodes: OutlineNode[]): Record<string, boolean> {
    const state: Record<string, boolean> = {}
    const saveNode = (node: OutlineNode, path: string) => {
      const key = `${path}/${node.level}-${node.text}`
      state[key] = node.collapsed
      node.children.forEach((child, idx) => saveNode(child, `${key}/${idx}`))
    }
    nodes.forEach((n, idx) => saveNode(n, `root/${idx}`))
    return state
  }

  /**
   * 恢复树的折叠状态
   */
  private restoreTreeCollapsedState(nodes: OutlineNode[], state: Record<string, boolean>) {
    const restoreNode = (node: OutlineNode, path: string) => {
      const key = `${path}/${node.level}-${node.text}`
      if (key in state) {
        node.collapsed = state[key]
      }
      node.children.forEach((child, idx) => restoreNode(child, `${key}/${idx}`))
    }
    nodes.forEach((n, idx) => restoreNode(n, `root/${idx}`))
  }

  /**
   * 递归折叠所有节点（仅修改 collapsed 状态）
   */
  private collapseAllExpandedState(nodes: OutlineNode[]) {
    nodes.forEach((node) => {
      node.collapsed = true
      if (node.children.length > 0) {
        this.collapseAllExpandedState(node.children)
      }
    })
  }

  /**
   * 展开包含收藏的所有路径
   * 递归遍历树，如果节点本身是收藏或其后代有收藏，则展开该节点
   */
  private expandBookmarkPaths(nodes: OutlineNode[]): boolean {
    let hasBookmark = false
    nodes.forEach((node) => {
      let childHasBookmark = false
      if (node.children.length > 0) {
        childHasBookmark = this.expandBookmarkPaths(node.children)
      }

      if (childHasBookmark) {
        // 只有当后代有收藏时才展开（作为路径）
        // 如果仅仅是自己有收藏（叶子收藏），保持折叠（因为 collapseAll 已经设为 true 了）
        node.collapsed = false
      }

      if (node.isBookmarked || childHasBookmark) {
        hasBookmark = true
      }
    })
    return hasBookmark
  }

  extractUserQueryText(element: Element): string {
    return this.siteAdapter.extractUserQueryText(element)
  }

  /**
   * 根据标题级别和文本查找元素（支持 Shadow DOM 穿透）
   * 代理到 siteAdapter 以支持不同平台的实现
   */
  findElementByHeading(level: number, text: string): Element | null {
    return this.siteAdapter.findElementByHeading(level, text)
  }

  /**
   * 根据 queryIndex 和文本查找用户提问元素
   * 用于大纲跳转时元素失效后的重新查找
   * @param queryIndex 用户提问的序号（从 1 开始）
   * @param text 用户提问文本（用于验证和回退搜索）
   */
  findUserQueryElement(queryIndex: number, text: string): Element | null {
    return this.siteAdapter.findUserQueryElement(queryIndex, text)
  }

  async resolveOutlineTarget(
    item: Pick<OutlineNode, "level" | "text" | "isUserQuery" | "id" | "navigationId" | "isGhost">,
    queryIndex?: number,
  ): Promise<Element | null> {
    if (item.isGhost && this.supportsAsyncOutlineNavigation()) return null
    return this.siteAdapter.resolveOutlineTarget(item, queryIndex, this.activeSourceId)
  }

  supportsAsyncOutlineNavigation(): boolean {
    return this.siteAdapter.supportsAsyncOutlineNavigation?.() ?? false
  }

  isOutlineNavigationActive(): boolean {
    return this.siteAdapter.isOutlineNavigationActive?.() ?? false
  }

  getOutlineTargetTopMargin(): number {
    return this.siteAdapter.getOutlineTargetTopMargin?.() ?? 0
  }

  scrollToOutlineTarget(element: HTMLElement): void | Promise<boolean> {
    signalReadingHistoryUserNavigation()
    const asyncNavigation = this.supportsAsyncOutlineNavigation()
    const result = this.siteAdapter.scrollToOutlineSourceTarget(element, this.activeSourceId)
    if (!asyncNavigation) return
    if (!result) return Promise.resolve(false)
    return result.then((settled) => {
      if (!settled || this.destroyed) return false
      // 全局搜索和快捷键也能在面板折叠时跳转。重抓替换了 DOM 时同步更新引用，不启动监听。
      if (this.getIsActive() || !element.isConnected) this.refresh(undefined, true)
      window.postMessage({ type: EVENT_OUTLINE_JUMP_COMPLETED }, "*")
      return true
    })
  }

  scrollToOutlinePosition(position: number, behavior: ScrollBehavior = "smooth"): boolean {
    const container = this.getScrollContainer()
    if (!container) return false

    signalReadingHistoryUserNavigation()
    this.siteAdapter.prepareProgrammaticScroll(container)
    container.scrollTo({ top: position, behavior })
    return true
  }

  getState() {
    // 检查当前树或扁平节点中是否存在用户提问节点
    const hasUserQueries =
      this.activeSourceId === "conversation" &&
      (this.tree.some((node) => node.isUserQuery) ||
        this.flatNodes.some((node) => node.isUserQuery))
    // 根据是否开启用户提问且当前源实际包含用户提问，确定 minRelativeLevel
    const minRelativeLevel = this.settings.showUserQueries && hasUserQueries ? 0 : 1

    // 计算 displayLevel (Legacy logic)
    let displayLevel: number
    if (this.searchQuery && !this.searchLevelManual) {
      displayLevel = 100 // 足够大以显示所有
    } else {
      displayLevel = this.expandLevel ?? 6
    }
    // 限制最小值：若当前源不支持用户提问，最小显示级别强制为 1
    const minDisplayLevel = this.settings.showUserQueries && hasUserQueries ? 0 : 1
    if (displayLevel < minDisplayLevel) {
      displayLevel = minDisplayLevel
    }

    return {
      tree: this.tree,
      expandLevel: this.expandLevel,
      levelCounts: this.levelCounts,
      isAllExpanded: this.isAllExpanded,
      // 开关状态只反映设置值；当前源是否有用户提问仅影响层级钳制，
      // 否则在无用户提问的页面按钮会恒为未选中且点击看似无响应
      includeUserQueries: this.settings.showUserQueries,
      minRelativeLevel,
      displayLevel,
      searchLevelManual: this.searchLevelManual,
      matchCount: this.matchCount,
      bookmarkMode: this.bookmarkMode,
      sources: this.sources,
      activeSourceId: this.activeSourceId,
    }
  }

  getGhostBookmarkIds(): string[] {
    return Array.from(this.ghostBookmarkIds)
  }

  clearGhostBookmarks(): number {
    const ids = this.getGhostBookmarkIds()
    if (ids.length === 0) return 0
    const store = useBookmarkStore.getState()
    ids.forEach((id) => store.removeBookmark(id))
    this.ghostBookmarkIds.clear()
    this.refresh()
    return ids.length
  }

  // --- Bookmark Logic ---

  private generateSignature(item: OutlineItem, sourceId = this.activeSourceId): string {
    // 1. 优先使用稳定 ID (message-id)
    if (item.id) {
      return sourceId === "conversation" ? item.id : `${sourceId}:${item.id}`
    }

    // 2. 回退方案 (text::context)
    let context = ""

    // 优先使用 Adapter 显式提供的上下文 (例如 AI Studio 的 Next Turn Preview)
    if (item.context) {
      context = item.context
    } else {
      // 否则尝试从 DOM 获取下一个兄弟节点的文本
      try {
        if (item.element?.nextElementSibling) {
          context = (item.element.nextElementSibling.textContent || "").trim().substring(0, 50)
        }
      } catch {
        // Ignore
      }
    }

    const signature = `${item.text}::${context}`
    return sourceId === "conversation" ? signature : `${sourceId}:${signature}`
  }

  // Helper public method for UI
  toggleBookmark(node: OutlineNode) {
    if (!this.siteAdapter.supportsOutlineBookmarks()) return
    const sessionId = this.getBookmarkSessionId()
    const siteInstanceKey = this.siteAdapter.getSiteInstanceKey() // 站点数据分区键
    const legacySiteId = this.siteAdapter.canClaimLegacySiteData()
      ? this.siteAdapter.getSiteId()
      : undefined
    const cid = this.siteAdapter.getCurrentCid() || "" // 账号 ID
    const signature = this.generateSignature(node)
    // Use node.element.offsetTop if available, or current scroll position?
    // Best is element.offsetTop usually.
    let scrollTop = 0
    if (node.element instanceof HTMLElement) {
      scrollTop = node.element.offsetTop
    } else if (node.scrollTop !== undefined) {
      scrollTop = node.scrollTop // If it's a ghost node or already has it
    }

    // 切换收藏状态
    const store = useBookmarkStore.getState()
    const existingId = store.getBookmarkId(sessionId, siteInstanceKey, signature, legacySiteId)

    if (existingId) {
      // 移除收藏
      store.removeBookmark(existingId)
      node.isBookmarked = false
      node.bookmarkId = undefined
    } else {
      // 添加收藏
      store.addBookmark(sessionId, siteInstanceKey, cid, node, signature, scrollTop)
      node.isBookmarked = true
      node.bookmarkId =
        store.getBookmarkId(sessionId, siteInstanceKey, signature, legacySiteId) || undefined
    }

    // 直接通知 UI 更新，不重建树（避免折叠状态被重置）
    this.notify()
  }

  // Adjusted refresh signature
  refresh(overrideLevel?: number, immediate = false) {
    if (this.destroyed || !this.settings.enabled || this.isRefreshing) return

    // immediate = true: 立即执行（用于 fallback 检测和路由切换）
    // immediate = false: 防抖执行（用于书签、设置变更等）
    if (immediate) {
      // 取消待执行的防抖 refresh
      if (this.refreshDebounceTimer) {
        clearTimeout(this.refreshDebounceTimer)
        this.refreshDebounceTimer = null
      }
      this.isRefreshing = true
      try {
        this._doRefresh(overrideLevel)
      } finally {
        this.isRefreshing = false
      }
      return
    }

    // 全局防抖：300ms 内的多次 refresh 调用合并为一次
    if (this.refreshDebounceTimer) {
      clearTimeout(this.refreshDebounceTimer)
    }

    this.refreshDebounceTimer = setTimeout(() => {
      this.refreshDebounceTimer = null
      // 再次检查 destroyed / enabled 状态（可能在等待期间被销毁或禁用）
      if (this.destroyed || !this.settings.enabled || this.isRefreshing) return
      this.isRefreshing = true
      try {
        this._doRefresh(overrideLevel)
      } finally {
        this.isRefreshing = false
      }
    }, this.REFRESH_DEBOUNCE_MS)
  }

  /**
   * SPA 路由变化时调用：立即清空当前 tree，避免 UI 上一闪而过的旧对话大纲；
   * 然后用几次错峰 refresh 适配 ChatGPT 等站点 DOM 切换的异步性
   * （pushState 是同步的，但 React 重新渲染新对话的 DOM 是异步的——
   * 立即 refresh 抓到的还是旧 DOM，所以排几个延迟点）。
   */
  handleUrlChange(): void {
    if (this.destroyed) return

    const sessionId = this.siteAdapter.getSessionId()
    if (
      sessionId !== this.previousSessionId &&
      this.getNavigationContext() !== null &&
      this.sources.some((source) => source.id === "conversation")
    ) {
      this.activeSourceId = "conversation"
    }
    this.previousSessionId = sessionId
    const routeVersion = ++this.routeChangeVersion
    this.lastRouteChangeAt = Date.now()

    // 取消所有待执行的 refresh（包括防抖与旧路由探测），避免旧路由的 refresh 在新路由渲染后触发
    if (this.refreshDebounceTimer) {
      clearTimeout(this.refreshDebounceTimer)
      this.refreshDebounceTimer = null
    }
    for (const timer of this.routeRefreshTimers) {
      clearTimeout(timer)
    }
    this.routeRefreshTimers.clear()

    if (this.isAutoUpdating) {
      this.stopAutoUpdate()
    }
    this.stopPeriodicOutlineRefreshFallback()

    this.tree = []
    this.flatItems = []
    this.flatNodes = []
    this.scrollNodes = []
    this.scrollPositions = []
    this.scrollHeights = []
    this.scrollPositionsStale = true
    this.lastActiveFlatIndex = null
    this.treeKey = ""
    this.levelCounts = {}
    this.isAllExpanded = false
    this.notify()

    // 折叠或后台态下仅记录待重建标记，切回活跃/可见时再按需补齐剩余延迟探测，避免后台空扫 4 轮
    if (!this.getIsActive()) {
      this.pendingPostGenerationRefresh = true
      return
    }

    // 几次延迟 refresh：覆盖站点从慢到快的 DOM 渲染节奏
    // 所有 refresh 都延迟执行，避免扫描到旧 DOM
    // 使用 immediate=true 避免被防抖合并，确保每个探测都能执行
    this.scheduleRouteRefreshProbes(routeVersion, 0)
  }

  private _doRefresh(overrideLevel?: number) {
    const sourcesChanged = this.updateSources()

    // Read showWordCount from live settings store to pick up changes without page refresh
    const liveSettings = useSettingsStore.getState().settings
    const showWordCount = liveSettings?.features?.outline?.showWordCount ?? false

    // 对话源在新对话落地页直接视为空（含书签合并，避免幽灵书签重新撑起树），
    // 让空态与下游消费方（复制大纲、页内收藏）行为一致；文档源不受影响。
    const suppressConversationOutline =
      this.activeSourceId === "conversation" && this.siteAdapter.isNewConversationLanding()

    let outlineData = suppressConversationOutline
      ? []
      : this.siteAdapter.extractOutlineForSource(
          this.activeSourceId,
          this.settings.maxLevel,
          this.settings.showUserQueries,
          showWordCount,
        )
    // --- Merge Bookmarks ---
    const sessionId = this.getBookmarkSessionId()
    const bookmarks = this.siteAdapter.supportsOutlineBookmarks()
      ? useBookmarkStore
          .getState()
          .getBookmarksBySession(
            sessionId,
            this.siteAdapter.getSiteInstanceKey(),
            this.siteAdapter.canClaimLegacySiteData() ? this.siteAdapter.getSiteId() : undefined,
          )
      : []
    this.ghostBookmarkIds = new Set()

    if (!suppressConversationOutline && bookmarks.length > 0) {
      const bookmarkById = new Map(bookmarks.map((bookmark) => [bookmark.id, bookmark]))
      const bookmarksBySignature = new Map<string, Map<string, Bookmark>>()
      bookmarks.forEach((bookmark) => {
        let bookmarksByTitle = bookmarksBySignature.get(bookmark.signature)
        if (!bookmarksByTitle) {
          bookmarksByTitle = new Map()
          bookmarksBySignature.set(bookmark.signature, bookmarksByTitle)
        }
        // Preserve Array.find semantics if duplicate bookmarks share signature + title.
        if (!bookmarksByTitle.has(bookmark.title)) {
          bookmarksByTitle.set(bookmark.title, bookmark)
        }
      })
      const unmatchedBookmarkIds = new Set(bookmarks.map((b) => b.id))

      outlineData.forEach((item) => {
        const signature = this.generateSignature(item)
        const bookmark = bookmarksBySignature.get(signature)?.get(item.text)

        if (bookmark) {
          ;(item as OutlineNode).isBookmarked = true
          ;(item as OutlineNode).bookmarkId = bookmark.id
          unmatchedBookmarkIds.delete(bookmark.id)
        }
      })

      // --- Ghost Reclamation (保守修复策略) ---
      // 尝试将无法匹配的幽灵书签（unmatchedBookmarkIds）自动“过继”给当前未收藏的新条目
      // 仅当满足 "Unique-to-Unique" 条件时执行：
      // 即：该文本在幽灵列表中只有 1 个，且在当前未收藏列表中也只有 1 个

      // 1. 收集候选者
      const ghostCandidates: Record<string, string[]> = {} // text -> [bookmarkId]
      const targetCandidates: Record<string, OutlineItem[]> = {} // text -> [Item]

      // 收集幽灵
      unmatchedBookmarkIds.forEach((bid) => {
        const bookmark = bookmarkById.get(bid)
        if (bookmark) {
          if (!ghostCandidates[bookmark.title]) ghostCandidates[bookmark.title] = []
          ghostCandidates[bookmark.title].push(bookmark.id)
        }
      })

      // 收集目标（未被收藏的条目）
      outlineData.forEach((item) => {
        if (!(item as OutlineNode).isBookmarked) {
          if (!targetCandidates[item.text]) targetCandidates[item.text] = []
          targetCandidates[item.text].push(item)
        }
      })

      // 2. 执行匹配与修复
      const store = useBookmarkStore.getState()

      Object.keys(ghostCandidates).forEach((text) => {
        const ghosts = ghostCandidates[text]
        const targets = targetCandidates[text]

        // 仅当 1 对 1 时才进行修复
        if (ghosts && targets && ghosts.length === 1 && targets.length === 1) {
          const bookmarkId = ghosts[0]
          const targetItem = targets[0]
          const original = bookmarkById.get(bookmarkId)
          if (
            original &&
            this.siteAdapter.canReclaimOutlineBookmark?.(original.signature, targetItem) === false
          ) {
            return
          }

          // 计算新的签名（这是它现在的“合法身份”）
          const newSignature = this.generateSignature(targetItem)

          // 更新数据库：把旧书签的签名改为新的
          // 注意：这里需要确保 updateBookmark 存在且支持只更新 signature
          // 假设 store.updateBookmark(id, { signature: ... })
          store.updateBookmark(bookmarkId, { signature: newSignature })

          // 标记当前条目为已收藏
          ;(targetItem as OutlineNode).isBookmarked = true
          ;(targetItem as OutlineNode).bookmarkId = bookmarkId

          // 从幽灵名单中剔除
          unmatchedBookmarkIds.delete(bookmarkId)
        }
      })
      // -----------------------------------
      this.ghostBookmarkIds = new Set(unmatchedBookmarkIds)

      // 2. Insert Ghost Nodes
      const ghosts: ExtendedOutlineItem[] = []
      unmatchedBookmarkIds.forEach((bid) => {
        const bookmark = bookmarkById.get(bid)
        if (bookmark) {
          // 过滤：如果是 0 级节点（用户提问）且不展示用户提问，跳过
          if (bookmark.level === 0 && !this.settings.showUserQueries) {
            return
          }
          ghosts.push({
            level: bookmark.level,
            text: bookmark.title,
            element: null, // Ghost nodes have no element
            isUserQuery: bookmark.level === 0, // 0 级节点即用户提问
            // Custom props
            isBookmarked: true,
            isGhost: true,
            bookmarkId: bookmark.id,
            // Helper for sorting
            scrollTop: bookmark.scrollTop,
          } as ExtendedOutlineItem)
        }
      })

      if (ghosts.length > 0 && this.supportsAsyncOutlineNavigation()) {
        // 虚拟列表的 offsetTop 只在当前窗口有效，遗留书签单独排在末尾，保留消息原序。
        ghosts.sort((a, b) => (a.scrollTop ?? 0) - (b.scrollTop ?? 0))
        outlineData = [...outlineData, ...ghosts]
      } else if (ghosts.length > 0) {
        // Calculate offsets for real items to sort
        const getTop = (item: ExtendedOutlineItem) => {
          if (item.isGhost) return item.scrollTop
          if (item.element instanceof HTMLElement) return item.element.offsetTop
          return 0
        }

        // Merge and sort
        outlineData = [...outlineData, ...ghosts].sort((a, b) => getTop(a) - getTop(b))
      }
    }

    if (outlineData.length === 0) {
      const hadNonEmptyState =
        this.tree.length > 0 ||
        this.treeKey !== "" ||
        Object.keys(this.levelCounts).length > 0 ||
        this.isAllExpanded
      if (hadNonEmptyState) {
        this.tree = []
        this.flatItems = []
        this.flatNodes = []
        this.scrollNodes = []
        this.scrollPositions = []
        this.scrollHeights = []
        this.scrollPositionsStale = true
        this.treeKey = ""
        this.levelCounts = {}
        this.isAllExpanded = false
        this.notify()
      } else if (sourcesChanged) {
        this.notify()
      }
      return
    }

    // Calculate level counts
    this.levelCounts = {}
    outlineData.forEach((item) => {
      this.levelCounts[item.level] = (this.levelCounts[item.level] || 0) + 1
    })

    // Calculate minLevel (smart indentation)
    const headingLevels = outlineData.filter((item) => !item.isUserQuery).map((item) => item.level)
    this.minLevel = headingLevels.length > 0 ? Math.min(...headingLevels) : 1

    // Check if tree changed
    const showWordCountFlag = showWordCount ? "wc:1" : "wc:0"
    const sessionIdForKey = this.siteAdapter.getSessionId() || "no-session"
    const pathname = typeof window !== "undefined" ? window.location.pathname : ""
    const sessionScopeKey = `${this.siteAdapter.getSiteId()}:${sessionIdForKey}:${pathname}:${this.siteAdapter.getOutlineContentId(this.activeSourceId)}`
    const mixer = createDjb2Mixer()
    mixer.mix(sessionScopeKey)
    mixer.mix("|")
    mixer.mix(showWordCountFlag)
    outlineData.forEach((i) => {
      mixer.mix("|")
      mixer.mix(i.text)
      mixer.mix(":")
      mixer.mix(String((i as ExtendedOutlineItem).isBookmarked))
    })
    const outlineKey = mixer.digest()
    const currentStateMap: Record<string, TreeState> = {}
    if (this.tree.length > 0) {
      this.captureTreeState(this.tree, currentStateMap)
    }

    // Always rebuild if overrideLevel is provided to ensure state is reset
    if (this.treeKey !== outlineKey || this.tree.length === 0 || overrideLevel !== undefined) {
      this.tree = this.buildTree(outlineData, this.minLevel)
      this.treeKey = outlineKey
      // 保存扁平化数据供 InlineBookmarkManager 使用
      this.flatItems = outlineData
      this.flatNodes = this.flattenTree(this.tree)
      // 不在 refresh() 同步全量调用 getClientRects()，避免击穿 ChatGPT content-visibility: auto；
      // 滚动同步通过 findMountedActiveNode 的局部探测 + O(log N) 二分按需仅测量可视区间节点。
      this.scrollNodes = []
      this.scrollPositions = []
      this.scrollHeights = []
      this.scrollPositionsStale = true
      if (this.lastActiveFlatIndex !== null && this.flatNodes.length > 0) {
        this.lastActiveFlatIndex = Math.min(this.lastActiveFlatIndex, this.flatNodes.length - 1)
      } else if (this.flatNodes.length === 0) {
        this.lastActiveFlatIndex = null
      }
    } else {
      const runtimeDataChanged = this.syncFlatNodeRuntimeData(outlineData)
      this.scrollPositionsStale = true
      if (runtimeDataChanged) {
        this.notify()
      } else if (sourcesChanged) {
        this.notify()
      }
      return
    }

    // Restore state
    const displayLevel = overrideLevel !== undefined ? overrideLevel : this.expandLevel ?? 6
    this.expandLevel = displayLevel

    const hasUserQueries =
      this.activeSourceId === "conversation" && outlineData.some((i) => i.isUserQuery)
    const minDisplayLevel = this.settings.showUserQueries && hasUserQueries ? 0 : 1
    const effectiveDisplayLevel = displayLevel < minDisplayLevel ? minDisplayLevel : displayLevel

    // 1. Initialize logic
    this.initializeCollapsedState(this.tree, effectiveDisplayLevel)

    // 2. Restore user state (ONLY if not overriding)
    if (overrideLevel === undefined && Object.keys(currentStateMap).length > 0) {
      this.restoreTreeState(this.tree, currentStateMap)
    }

    // Re-apply search if needed
    if (this.searchQuery) {
      this.performSearch(this.searchQuery)
    }

    // 收藏模式逻辑：如果当前处于收藏模式，需要确保树的折叠状态符合收藏模式的要求
    // 折叠所有非路径节点，展开收藏路径
    if (this.bookmarkMode) {
      // this.collapseAllExpandedState(this.tree)

      // 再展开收藏路径 (Re-apply traversal)
      this.expandBookmarkPaths(this.tree)
    }

    // 收藏模式不再强制显示，由 UI 层根据 bookmarkMode 状态过滤

    // 计算 isAllExpanded 状态，确保按钮初始状态正确
    const maxActualLevel = Math.max(...Object.keys(this.levelCounts).map(Number), 1)
    this.isAllExpanded = this.expandLevel >= maxActualLevel

    this.notify()
  }

  // Build tree from flat list
  private buildTree(outline: OutlineItem[], minLevel: number): OutlineNode[] {
    const tree: OutlineNode[] = []
    const stack: OutlineNode[] = []
    let queryCount = 0

    outline.forEach((item, index) => {
      const relativeLevel = item.isUserQuery ? 0 : item.level - minLevel + 1

      let queryIndex: number | undefined
      if (item.isUserQuery) {
        queryCount++
        queryIndex = queryCount
      }

      const node: OutlineNode = {
        ...item,
        relativeLevel,
        index, // This index is from the flat list returned by extractOutline
        queryIndex,
        children: [],
        collapsed: false,
      }
      // Inherit bookmark props from merged item
      // Inherit bookmark props from merged item
      const extItem = item as ExtendedOutlineItem
      if (extItem.isBookmarked) node.isBookmarked = true
      if (extItem.isGhost) node.isGhost = true
      if (extItem.bookmarkId) node.bookmarkId = extItem.bookmarkId

      while (stack.length > 0 && stack[stack.length - 1].relativeLevel >= relativeLevel) {
        stack.pop()
      }

      if (stack.length === 0) {
        tree.push(node)
      } else {
        stack[stack.length - 1].children.push(node)
      }
      stack.push(node)
    })

    return tree
  }

  private syncFlatNodeRuntimeData(outline: OutlineItem[]): boolean {
    let changed = this.flatItems.length !== outline.length
    this.flatItems = outline

    outline.forEach((item, index) => {
      const node = this.flatNodes[index]
      if (!node) {
        changed = true
        return
      }

      const extItem = item as ExtendedOutlineItem

      if (
        node.element !== item.element ||
        node.id !== item.id ||
        node.navigationId !== item.navigationId ||
        node.context !== item.context ||
        node.wordCount !== item.wordCount ||
        node.isTruncated !== item.isTruncated ||
        node.isUserQuery !== item.isUserQuery ||
        node.isBookmarked !== extItem.isBookmarked ||
        node.isGhost !== extItem.isGhost ||
        node.bookmarkId !== extItem.bookmarkId ||
        (extItem.scrollTop !== undefined && node.scrollTop !== extItem.scrollTop)
      ) {
        changed = true
      }

      node.element = item.element
      node.id = item.id
      node.navigationId = item.navigationId
      node.context = item.context
      node.wordCount = item.wordCount
      node.isTruncated = item.isTruncated
      node.isUserQuery = item.isUserQuery
      node.isBookmarked = extItem.isBookmarked
      node.isGhost = extItem.isGhost
      node.bookmarkId = extItem.bookmarkId

      if (extItem.scrollTop !== undefined) {
        node.scrollTop = extItem.scrollTop
      }
    })

    return changed
  }

  // Flatten tree in pre-order to match outline order
  private flattenTree(nodes: OutlineNode[]): OutlineNode[] {
    const res: OutlineNode[] = []
    const traverse = (list: OutlineNode[]) => {
      list.forEach((n) => {
        res.push(n)
        if (n.children.length > 0) {
          traverse(n.children)
        }
      })
    }
    traverse(nodes)
    return res
  }

  // Update cached scroll positions for fast highlight lookup
  updateScrollPositions() {
    this.scrollNodes = []
    this.scrollPositions = []
    this.scrollHeights = []

    const container = this.getScrollContainer()
    if (!container || this.flatNodes.length === 0) return

    const isDocumentContainer = this.isDocumentScrollContainer(container)
    const containerRect = isDocumentContainer ? null : container.getBoundingClientRect()
    const containerTop = containerRect?.top ?? 0
    const doc = container.ownerDocument
    const containerScrollTop = isDocumentContainer
      ? container.scrollTop ||
        doc.documentElement.scrollTop ||
        doc.body.scrollTop ||
        doc.defaultView?.scrollY ||
        0
      : container.scrollTop
    const entries: Array<{ node: OutlineNode; top: number; height: number; order: number }> = []
    const measuredElements = new WeakMap<Element, MeasuredOutlineElement | null>()
    let order = 0

    const pushCachedEntry = (node: OutlineNode): boolean => {
      const cachedTop = node.scrollTop
      if (typeof cachedTop !== "number" || Number.isNaN(cachedTop)) {
        return false
      }

      const cachedHeight =
        typeof node.scrollHeight === "number" && !Number.isNaN(node.scrollHeight)
          ? node.scrollHeight
          : 0

      entries.push({ node, top: cachedTop, height: cachedHeight, order })
      order += 1
      return true
    }

    const measureElement = (element: Element): MeasuredOutlineElement | null => {
      const cached = measuredElements.get(element)
      if (cached !== undefined) return cached

      const clientRects = element.getClientRects()
      if (clientRects.length === 0) {
        measuredElements.set(element, null)
        return null
      }

      let top = clientRects[0].top
      let bottom = clientRects[0].bottom
      for (let i = 1; i < clientRects.length; i += 1) {
        const rect = clientRects[i]
        top = Math.min(top, rect.top)
        bottom = Math.max(bottom, rect.bottom)
      }

      const measured = {
        top: top - containerTop + containerScrollTop,
        height: Math.max(0, bottom - top),
      }
      measuredElements.set(element, measured)
      return measured
    }

    this.flatNodes.forEach((node) => {
      if (node.isGhost) return

      // 虚拟列表卸载的节点保留坐标；新 DOM 引用由大纲刷新统一更新。
      // 在滚动热路径逐项重新查询整页，会把长历史放大成 O(n²) 的扫描。
      const element = node.element

      if (!element || !element.isConnected) {
        pushCachedEntry(node)
        return
      }

      const measured = measureElement(element)
      if (!measured) {
        pushCachedEntry(node)
        return
      }

      node.scrollTop = measured.top
      node.scrollHeight = measured.height

      entries.push({ node, top: measured.top, height: measured.height, order })
      order += 1
    })

    if (entries.length === 0) {
      this.scrollPositionsStale = false
      return
    }

    let isSorted = true
    for (let i = 1; i < entries.length; i += 1) {
      if (entries[i].top < entries[i - 1].top) {
        isSorted = false
        break
      }
    }

    if (!isSorted) {
      entries.sort((a, b) => {
        if (a.top === b.top) return a.order - b.order
        return a.top - b.top
      })
    }

    entries.forEach((entry) => {
      this.scrollNodes.push(entry.node)
      this.scrollPositions.push(entry.top)
      this.scrollHeights.push(entry.height)
    })

    this.scrollPositionsStale = false
  }

  // State Management
  private captureTreeState(nodes: OutlineNode[], stateMap: Record<string, TreeState>) {
    nodes.forEach((node) => {
      // 优先使用稳定 ID 避免同文本同级标题 key 碰撞
      const key = node.id ? `id:${node.id}` : `${node.level}_${node.text}`
      const hasChildren = node.children && node.children.length > 0
      stateMap[key] = {
        collapsed: node.collapsed,
        forceExpanded: node.forceExpanded,
        hadChildren: hasChildren,
      }
      if (hasChildren) {
        this.captureTreeState(node.children, stateMap)
      }
    })
  }

  private restoreTreeState(nodes: OutlineNode[], stateMap: Record<string, TreeState>) {
    nodes.forEach((node) => {
      // 与 captureTreeState 保持相同的 key 生成逻辑
      const key = node.id ? `id:${node.id}` : `${node.level}_${node.text}`
      const state = stateMap[key]
      if (state) {
        const hasChildrenNow = node.children && node.children.length > 0
        const hadChildrenBefore = state.hadChildren

        // Only restore collapsed state if we didn't go from no-children to children
        if (hadChildrenBefore || !hasChildrenNow) {
          node.collapsed = state.collapsed
        }

        if (state.forceExpanded !== undefined) {
          node.forceExpanded = state.forceExpanded
        }
      }
      if (node.children.length > 0) {
        this.restoreTreeState(node.children, stateMap)
      }
    })
  }

  // 使用原始 level (H1-H6) 判断，而非 relativeLevel
  private initializeCollapsedState(nodes: OutlineNode[], displayLevel: number) {
    nodes.forEach((node) => {
      if (node.children && node.children.length > 0) {
        // 检查子节点层级是否超过当前显示层级
        const allChildrenHidden = node.children.every((child) => child.level > displayLevel)
        node.collapsed = allChildrenHidden
        this.initializeCollapsedState(node.children, displayLevel)
      } else {
        node.collapsed = false
      }
    })
  }

  // 使用原始 level (H1-H6) 判断，而非 relativeLevel
  private clearForceExpandedState(nodes: OutlineNode[], displayLevel: number) {
    nodes.forEach((node) => {
      node.forceExpanded = false
      if (node.children && node.children.length > 0) {
        // 检查子节点层级是否超过当前显示层级
        const allChildrenHidden = node.children.every((child) => child.level > displayLevel)
        node.collapsed = allChildrenHidden
        this.clearForceExpandedState(node.children, displayLevel)
      } else {
        node.collapsed = false
      }
    })
  }

  // Actions
  toggleNode(node: OutlineNode) {
    node.collapsed = !node.collapsed
    if (!node.collapsed) {
      node.forceExpanded = true
    }
    this.notify()
  }

  // 折叠全部
  collapseAll() {
    // 折叠到最小层级（如果显示用户提问则折叠到 0）
    const targetLevel = this.settings.showUserQueries ? 0 : this.minLevel || 1
    this.setLevel(targetLevel)
  }

  // 展开全部
  expandAll() {
    // 展开到当前存在的最大层级
    const maxActualLevel = Math.max(...Object.keys(this.levelCounts).map(Number), 1)
    this.setLevel(maxActualLevel)
  }

  // 设置展开层级
  setLevel(level: number) {
    // 收藏模式下禁用层级调整
    if (this.bookmarkMode) {
      showToast(t("bookmarkModeDisableLevel"))
      return
    }

    this.pendingExpandLevelOverride = null
    this.expandLevel = level

    // 重置并按层级更新折叠状态
    if (this.tree.length > 0) {
      this.clearForceExpandedState(this.tree, level)
    }

    // Update isAllExpanded based on level vs maxActualLevel
    const maxActualLevel = Math.max(...Object.keys(this.levelCounts).map(Number), 1)
    this.isAllExpanded = level >= maxActualLevel

    // 如果在搜索状态下调整了层级滑块，标记为手动层级
    if (this.searchQuery) {
      this.searchLevelManual = true
    }

    // 通知父组件保存设置
    if (this.onExpandLevelChange) {
      this.onExpandLevelChange(level)
    }

    this.notify()
  }

  // 设置是否显示用户提问（持久化）
  setShowUserQueries(show: boolean, options?: { immediate?: boolean }) {
    this.settings.showUserQueries = show

    // 需要重新构建树
    if (options?.immediate) {
      if (!this.destroyed && this.settings.enabled && !this.isRefreshing) {
        this.refresh(undefined, true)
      }
    } else {
      this.scheduleRefreshOrDefer({ markDirtyWhenDeferred: true })
    }

    // 强制通知界面更新（修复 Bug：如果 tree 内容没变，refresh 会提前返回不通知，导致 UI 按钮状态不更新）
    this.notify()

    // 通知父组件保存设置
    if (this.onShowUserQueriesChange) {
      this.onShowUserQueriesChange(show)
    }
  }

  // 切换显示用户提问模式（UI按钮调用）
  toggleGroupMode(options?: { immediate?: boolean }) {
    this.setShowUserQueries(!this.settings.showUserQueries, options)
  }

  // 展开并设置整条路径（包括目标和所有祖先）为 forceVisible
  revealNode(index: number) {
    // 先清除之前的 forceVisible 标记
    const clearForceVisible = (nodes: OutlineNode[]) => {
      nodes.forEach((node) => {
        node.forceVisible = false
        if (node.children && node.children.length > 0) {
          clearForceVisible(node.children)
        }
      })
    }
    clearForceVisible(this.tree)

    // 查找目标并标记整条路径
    const markPath = (
      items: OutlineNode[],
      targetIndex: number,
      parents: OutlineNode[] = [],
    ): boolean => {
      for (const item of items) {
        if (item.index === targetIndex) {
          // 找到目标：标记所有父级 + 目标本身为 forceVisible
          parents.forEach((p) => {
            p.collapsed = false
            p.forceExpanded = true
            p.forceVisible = true
          })
          // 目标节点也标记为 forceVisible
          item.forceVisible = true
          return true
        }
        if (item.children && item.children.length > 0) {
          if (markPath(item.children, targetIndex, [...parents, item])) {
            return true
          }
        }
      }
      return false
    }

    if (markPath(this.tree, index)) {
      this.notify()
    }
  }

  // 清除所有 forceVisible 标记（高亮消失后调用）
  // 只恢复被 revealNode 临时修改过的节点状态，不影响其他手动展开的节点
  clearForceVisible() {
    let changed = false
    const clear = (nodes: OutlineNode[]) => {
      nodes.forEach((node) => {
        // 只重置被 forceVisible 标记的节点
        if (node.forceVisible) {
          changed = true
          node.forceVisible = false
          node.forceExpanded = false
          // 根据当前层级设置决定是否折叠；
          // 与 initializeCollapsedState / clearForceExpandedState 保持一致，
          // 必须用原始 level 而非 relativeLevel 比较，
          // 否则标题从 H2/H3 起始的文档（minLevel > 1）恢复后会错误保持展开
          if (node.children && node.children.length > 0) {
            const allChildrenHidden = node.children.every((child) => child.level > this.expandLevel)
            node.collapsed = allChildrenHidden
          }
        }
        if (node.children && node.children.length > 0) {
          clear(node.children)
        }
      })
    }
    clear(this.tree)

    if (changed) {
      this.notify()
    }
  }

  setSearchQuery(query: string) {
    if (!query) {
      // === 结束搜索 ===
      // 1. 清理搜索状态
      this.searchQuery = ""
      this.searchLevelManual = false

      // 2. 恢复折叠状态
      if (this.tree.length > 0) {
        // 2.1 恢复搜索前的层级设置
        if (this.preSearchExpandLevel !== null) {
          this.expandLevel = this.preSearchExpandLevel
          this.preSearchExpandLevel = null
        }

        // 2.2 先重置为恢复后的层级状态（兜底）
        const displayLevel = this.expandLevel ?? 6
        this.clearForceExpandedState(this.tree, displayLevel)

        // 2.3 如果有搜索前的状态快照，则恢复它（覆盖默认状态）
        if (this.preSearchState) {
          this.restoreTreeState(this.tree, this.preSearchState)
          this.preSearchState = null // 恢复后清除快照
        }
      }
    } else {
      // === 开始或更新搜索 ===
      // 如果是从无搜索状态进入搜索状态，保存当前快照
      if (!this.searchQuery && this.tree.length > 0) {
        this.preSearchState = {}
        this.captureTreeState(this.tree, this.preSearchState)
        this.preSearchExpandLevel = this.expandLevel // 保存搜索前的层级
      }

      // 每次搜索词变化都要重置折叠状态
      // 这样当用户逐字输入时，之前展开的节点会被正确收起
      if (this.tree.length > 0) {
        this.clearForceExpandedState(this.tree, 0)
      }

      this.searchQuery = query
      this.searchLevelManual = false // 重置手动层级标记
      this.performSearch(query)
    }
    this.notify()
  }

  private performSearch(query: string) {
    const normalize = (str: string) => str.toLowerCase()
    const normalizedQuery = normalize(query)
    let matchCount = 0

    const traverse = (nodes: OutlineNode[]): boolean => {
      let hasAnyMatch = false
      nodes.forEach((node) => {
        const isMatch = normalize(node.text).includes(normalizedQuery)
        // Ensure bookmarks are also searchable
        node.isMatch = isMatch

        // 统计逻辑：如果有书签模式，只统计书签相关的匹配项
        if (isMatch) {
          if (this.bookmarkMode) {
            // 重新计算 hasBookmarkDescendant
            const hasBookmarkDescendant = (n: OutlineNode): boolean => {
              if (n.isBookmarked) return true
              return n.children?.some(hasBookmarkDescendant) || false
            }

            // 只有当节点自身是书签，或者它是通往书签的路径时，才算有效结果
            if (node.isBookmarked || hasBookmarkDescendant(node)) {
              matchCount++
            }
          } else {
            matchCount++
          }
        }

        if (node.children.length > 0) {
          // 默认继续向下搜索
          let shouldTraverseChildren = true

          // 特殊策略：书签模式下，如果当前节点本身是书签，但没有后续书签路径
          // （即它是叶子书签，此时它的 children 纯粹是上下文内容）
          // 不应对这些子内容进行搜索
          if (this.bookmarkMode) {
            const hasBookmarkDescendant = (n: OutlineNode): boolean => {
              if (n.isBookmarked) return true
              return n.children?.some(hasBookmarkDescendant) || false
            }

            // 如果节点是书签，且后代没有书签 -> 它是叶子书签 -> 停止搜索子级
            if (node.isBookmarked && !node.children.some(hasBookmarkDescendant)) {
              shouldTraverseChildren = false
            }

            // 如果节点不是书签，也没后代书签 -> 它是无关节点 -> 停止搜索（其实外层UI已经过滤了）
            // 但为了性能，这里也可以停。不过我们主要关注上面那个逻辑。
          }

          if (shouldTraverseChildren) {
            node.hasMatchedDescendant = traverse(node.children)
          } else {
            node.hasMatchedDescendant = false
          }
        } else {
          node.hasMatchedDescendant = false
        }

        if (node.hasMatchedDescendant) {
          node.collapsed = false
        }

        if (isMatch || node.hasMatchedDescendant) {
          hasAnyMatch = true
        }
      })
      return hasAnyMatch
    }

    traverse(this.tree)
    this.matchCount = matchCount
  }

  // Sync Scroll Helper
  // Returns index of the item that should be highlighted

  findVisibleItemIndex(scrollTop: number, viewportHeight: number): number | null {
    return this.findVisibleItemNode(scrollTop, viewportHeight)?.index ?? null
  }

  private findVisibleItemNode(scrollTop: number, viewportHeight: number): OutlineNode | null {
    // Only active when followMode === "current"
    if (this.settings.followMode !== "current") return null

    if (this.scrollPositionsStale) {
      this.updateScrollPositions()
    }

    const count = this.scrollNodes.length
    if (count === 0) return null

    const top = scrollTop
    const bottom = scrollTop + viewportHeight

    // Binary search: last item with top <= viewportTop
    let lo = 0
    let hi = count - 1
    let idx = -1
    while (lo <= hi) {
      const mid = (lo + hi) >> 1
      if (this.scrollPositions[mid] <= top) {
        idx = mid
        lo = mid + 1
      } else {
        hi = mid - 1
      }
    }

    if (idx >= 0) {
      const itemTop = this.scrollPositions[idx]
      const itemHeight = this.scrollHeights[idx] || 0
      if (itemTop < bottom && (itemHeight === 0 || itemTop + itemHeight > top)) {
        return this.scrollNodes[idx]
      }
      if (idx + 1 < count && this.scrollPositions[idx + 1] < bottom) {
        return this.scrollNodes[idx + 1]
      }
      if (this.shouldKeepPreviousVisibleItem()) {
        // DeepSeek / Z.ai often have long content gaps between headings.
        // In that gap, keep the nearest previous heading highlighted instead of dropping to null.
        return this.scrollNodes[idx]
      }
      return null
    }

    if (this.scrollPositions[0] < bottom) {
      return this.scrollNodes[0]
    }

    return null
  }

  findMountedActiveItemIndex(scrollContainer: HTMLElement): number | null {
    return this.findMountedActiveNode(scrollContainer)?.index ?? null
  }

  // 树里是否存在既未挂载又无缓存滚动位置的回填条目。仅限声明了
  // traits.virtualOutlineFill 的站点（DeepSeek、Claude）。未声明的缓存回填
  // 恒为 false，避免把跳转后的即时刷新扩到不需要它的站点。
  hasPositionlessOutlineNodes(): boolean {
    if (!this.usesVirtualOutlineFill()) return false
    return this.flatNodes.some(
      (node) => !node.isGhost && !node.element && typeof node.scrollTop !== "number",
    )
  }

  /**
   * 虚拟滚动站点没有可用的离屏坐标。当前视口量不到标题时保留上一次高亮，
   * 不能把缓存 scrollTop 投影回视口，否则卸载条目会和屏幕上的条目抢高亮。
   */
  holdsVirtualHighlight(): boolean {
    return this.usesVirtualOutlineFill()
  }

  /** 树重建后按对象身份或稳定 id 找回同一条，避免沿用已经错位的 index。 */
  findRetainedOutlineNode(previous: OutlineNode | null): OutlineNode | null {
    if (!previous) return null
    if (this.flatNodes.includes(previous)) return previous
    if (previous.id) {
      const retained = this.flatNodes.find((node) => node.id === previous.id)
      if (retained) return retained
    }
    // 异步回填可能给同一标题补上或替换 ID，只接受仍挂载的同一元素。
    if (!previous.element?.isConnected || !this.supportsAsyncOutlineNavigation()) return null
    return this.flatNodes.find((node) => node.element === previous.element) ?? null
  }

  private usesVirtualOutlineFill(): boolean {
    return this.siteAdapter.usesVirtualOutlineFill?.() ?? false
  }

  /**
   * 只比较本帧仍挂在视口里的节点。API 回填条目和已卸载条目没有视觉坐标，
   * 不参与高亮；一个都没有时返回 null，由调用方保持上一次结果。
   */
  private findLiveVirtualActiveNode(scrollContainer: HTMLElement): OutlineNode | null {
    const viewportRect = this.getScrollViewportRect(scrollContainer)
    if (!viewportRect) return null

    const anchorY = viewportRect.top + Math.min(Math.max(viewportRect.height * 0.25, 48), 160)
    const live: MeasuredOutlineNode[] = []
    const asyncNavigation = this.supportsAsyncOutlineNavigation()
    let latestMountedAboveAnchor: MeasuredOutlineNode | null = null

    const measureElement = (element: Element): MeasuredOutlineElement | null => {
      const clientRects = element.getClientRects()
      if (clientRects.length === 0) return null

      let top = clientRects[0].top
      let bottom = clientRects[0].bottom
      for (let i = 1; i < clientRects.length; i += 1) {
        const rect = clientRects[i]
        top = Math.min(top, rect.top)
        bottom = Math.max(bottom, rect.bottom)
      }

      const height = Math.max(0, bottom - top)
      if (height <= 0) return null
      return { top, height }
    }

    for (const node of this.flatNodes) {
      if (node.isGhost) continue
      const element = node.element
      if (!element?.isConnected) continue

      const measured = measureElement(element)
      if (!measured) continue
      const bottom = measured.top + measured.height
      if (
        asyncNavigation &&
        measured.top <= anchorY &&
        (!latestMountedAboveAnchor || measured.top >= latestMountedAboveAnchor.top)
      ) {
        latestMountedAboveAnchor = { node, ...measured }
      }
      if (bottom <= viewportRect.top || measured.top >= viewportRect.bottom) continue
      live.push({ node, ...measured })
    }

    if (live.length === 0) {
      if (latestMountedAboveAnchor) return latestMountedAboveAnchor.node
      return this.findEstimatedVirtualActiveNode(scrollContainer, viewportRect, anchorY)
    }

    let activeUserQuery: MeasuredOutlineNode | null = null
    let latestUserQueryBeforeAnchor: MeasuredOutlineNode | null = null
    for (const query of live) {
      if (!query.node.isUserQuery) continue
      const bottom = query.top + query.height
      if (query.top <= anchorY && bottom > anchorY) {
        if (!activeUserQuery || query.top > activeUserQuery.top) {
          activeUserQuery = query
        }
      }
      if (
        query.top <= anchorY &&
        (!latestUserQueryBeforeAnchor || query.top > latestUserQueryBeforeAnchor.top)
      ) {
        latestUserQueryBeforeAnchor = query
      }
    }

    if (activeUserQuery) return activeUserQuery.node

    let activeHeading: MeasuredOutlineNode | null = null
    let nextVisibleHeading: MeasuredOutlineNode | null = null
    for (const heading of live) {
      if (heading.node.isUserQuery) continue
      const bottom = heading.top + heading.height
      if (heading.top <= anchorY) {
        if (!activeHeading || heading.top > activeHeading.top) {
          activeHeading = heading
        }
      } else if (heading.top < viewportRect.bottom && bottom > viewportRect.top) {
        if (!nextVisibleHeading || heading.top < nextVisibleHeading.top) {
          nextVisibleHeading = heading
        }
      }
    }

    if (
      latestUserQueryBeforeAnchor &&
      (!activeHeading || activeHeading.top < latestUserQueryBeforeAnchor.top)
    ) {
      const firstHeading = this.findFirstHeadingInUserQuerySection(latestUserQueryBeforeAnchor.node)
      const liveFirst = firstHeading
        ? live.find((item) => item.node === firstHeading && item.top <= anchorY)
        : undefined
      return liveFirst?.node ?? latestUserQueryBeforeAnchor.node
    }

    if (!asyncNavigation) return activeHeading?.node ?? nextVisibleHeading?.node ?? null
    // 长回复尾部不能抢亮下方刚露头的下一轮；物理贴顶时则跳过顶部留白。
    if (activeHeading) return activeHeading.node
    if (latestMountedAboveAnchor) return latestMountedAboveAnchor.node
    const firstVisible = live.reduce((first, item) => (item.top < first.top ? item : first))
    if (scrollContainer.scrollTop <= 2) return firstVisible.node
    return (
      this.findEstimatedVirtualActiveNode(scrollContainer, viewportRect, anchorY) ??
      firstVisible.node
    )
  }

  /**
   * 视口内没有任何仍挂载的大纲节点时的兜底。自动更新关闭或跳转后尚未刷新的
   * 虚拟滚动站点（DeepSeek/Claude），大纲树冻结在旧挂载窗口，元素引用整体失效，
   * 不高亮重算就会一直停在旧位置。这里用适配器提供的挂载行锚点给每条大纲估
   * 一个单调的内容坐标，再按同一锚线选高亮；估算不可用返回 null，由调用方
   * 保持上一次结果。
   */
  private findEstimatedVirtualActiveNode(
    scrollContainer: HTMLElement,
    viewportRect: ScrollViewportRect,
    anchorY: number,
  ): OutlineNode | null {
    const snapshot = this.siteAdapter.getVirtualOutlinePositionSnapshot?.()
    if (!snapshot) return null

    const slots: VirtualOutlineSlot[] = []
    const slotNodes: OutlineNode[] = []
    const orderByRow = new Map<number, number>()
    for (const node of this.flatNodes) {
      if (node.isGhost) continue
      const rowIndex = this.siteAdapter.getVirtualOutlineRowIndex?.(node)
      if (rowIndex === null || rowIndex === undefined) continue
      const order = orderByRow.get(rowIndex) ?? 0
      orderByRow.set(rowIndex, order + 1)
      slots.push({ index: rowIndex, order })
      slotNodes.push(node)
    }
    if (slots.length === 0) return null

    const viewportScrollTop = this.getViewportScrollTop(scrollContainer, viewportRect)
    if (viewportScrollTop === null) return null

    const tops = estimateGroupedVirtualTops(slots, snapshot.anchors, snapshot.bounds)
    const anchorTop = viewportScrollTop + (anchorY - viewportRect.top)

    // 估算坐标随文档顺序单调不减：取锚线之前（含）的最后一条
    let active: OutlineNode | null = null
    for (let i = 0; i < tops.length; i += 1) {
      if (tops[i] <= anchorTop) {
        active = slotNodes[i]
      }
    }
    return active
  }

  findMountedActiveNode(scrollContainer: HTMLElement): OutlineNode | null {
    if (this.settings.followMode !== "current") return null
    const totalNodes = this.flatNodes.length
    if (totalNodes === 0) return null
    if (this.usesVirtualOutlineFill()) {
      return this.findLiveVirtualActiveNode(scrollContainer)
    }

    const nativeActiveNode = this.findNativeActiveOutlineNode()
    const nativeSectionEnd = nativeActiveNode
      ? this.findUserQuerySectionEndIndex(nativeActiveNode)
      : 0

    const viewportRect = this.getScrollViewportRect(scrollContainer)
    if (!viewportRect) return null

    const viewportScrollTop = this.getViewportScrollTop(scrollContainer, viewportRect)
    if (viewportScrollTop === null) return null

    const anchorY = viewportRect.top + Math.min(Math.max(viewportRect.height * 0.25, 48), 160)
    const anchorScrollTop = viewportScrollTop + (anchorY - viewportRect.top)

    const measuredElements = new WeakMap<Element, MeasuredOutlineElement | null>()
    const measuredByIndex = new Map<number, MeasuredOutlineNode | null>()

    const measureElement = (element: Element): MeasuredOutlineElement | null => {
      const cached = measuredElements.get(element)
      if (cached !== undefined) return cached

      const clientRects = element.getClientRects()
      if (clientRects.length === 0) {
        measuredElements.set(element, null)
        return null
      }

      let top = clientRects[0].top
      let bottom = clientRects[0].bottom
      for (let i = 1; i < clientRects.length; i += 1) {
        const rect = clientRects[i]
        top = Math.min(top, rect.top)
        bottom = Math.max(bottom, rect.bottom)
      }

      const measured = { top, height: Math.max(0, bottom - top) }
      measuredElements.set(element, measured)
      return measured
    }

    const measureFlatIndex = (index: number): MeasuredOutlineNode | null => {
      if (index < 0 || index >= totalNodes) return null
      const cached = measuredByIndex.get(index)
      if (cached !== undefined) return cached

      const node = this.flatNodes[index]
      if (!node || node.isGhost) {
        measuredByIndex.set(index, null)
        return null
      }

      const element = node.element
      if (element?.isConnected) {
        const measured = measureElement(element)
        if (measured) {
          node.scrollTop = viewportScrollTop + (measured.top - viewportRect.top)
          node.scrollHeight = measured.height
          const result = { node, ...measured }
          measuredByIndex.set(index, result)
          return result
        }
      }

      const cachedTop = node.scrollTop
      if (typeof cachedTop === "number" && !Number.isNaN(cachedTop)) {
        const cachedHeight =
          typeof node.scrollHeight === "number" && !Number.isNaN(node.scrollHeight)
            ? node.scrollHeight
            : 0
        const result = {
          node,
          top: cachedTop - viewportScrollTop + viewportRect.top,
          height: cachedHeight,
        }
        measuredByIndex.set(index, result)
        return result
      }

      measuredByIndex.set(index, null)
      return null
    }

    // 原生导航（如 ChatGPT 右侧 TOC）已给出当前问题：仅测量该问题区间内的标题，
    // 完全不触碰其余离屏轮次（保护 ChatGPT content-visibility: auto）
    if (nativeActiveNode) {
      const sectionHeadings: MeasuredOutlineNode[] = []
      for (let i = nativeActiveNode.index + 1; i < nativeSectionEnd; i += 1) {
        const measured = measureFlatIndex(i)
        if (measured && !measured.node.isUserQuery) {
          sectionHeadings.push(measured)
        }
      }
      const sectionHeading = this.findActiveHeadingInUserQuerySection(
        nativeActiveNode,
        nativeSectionEnd,
        sectionHeadings,
        anchorY,
      )
      const resolved = sectionHeading ?? nativeActiveNode
      this.lastActiveFlatIndex = resolved.index
      return resolved
    }

    // 在有序 flatNodes 上通过“上一次激活位置局部探针 + O(log N) 懒二分”定位 anchorY 边界，
    // 替代全量 updateScrollPositions()，避免强制布局屏外 content-visibility: auto 子树。
    const binarySearchAnchor = (loStart: number, hiStart: number, initialBest: number): number => {
      let lo = loStart
      let hi = hiStart
      let best = initialBest

      while (lo <= hi) {
        const mid = (lo + hi) >> 1
        let probe = -1
        let probeMeasured = measureFlatIndex(mid)
        if (probeMeasured) {
          probe = mid
        } else {
          let left = mid - 1
          let right = mid + 1
          while (left >= lo || right <= hi) {
            if (left >= lo) {
              const leftMeasured = measureFlatIndex(left)
              if (leftMeasured) {
                probe = left
                probeMeasured = leftMeasured
                break
              }
              left -= 1
            }
            if (right <= hi) {
              const rightMeasured = measureFlatIndex(right)
              if (rightMeasured) {
                probe = right
                probeMeasured = rightMeasured
                break
              }
              right += 1
            }
          }
        }

        if (!probeMeasured || probe < 0) break

        if (probeMeasured.top <= anchorY) {
          best = Math.max(best, probe)
          lo = Math.max(probe, mid) + 1
        } else {
          hi = Math.min(probe, mid) - 1
        }
      }

      return best
    }

    const resolveAnchorIndex = (): number => {
      const scrollHeight = scrollContainer.scrollHeight
      let hint =
        this.lastActiveFlatIndex !== null
          ? Math.min(Math.max(0, this.lastActiveFlatIndex), totalNodes - 1)
          : -1
      if (hint < 0) {
        if (scrollHeight > 0 && viewportScrollTop + viewportRect.height >= scrollHeight - 200) {
          hint = totalNodes - 1
        } else if (viewportScrollTop <= 200) {
          hint = 0
        } else if (scrollHeight > 0) {
          hint = Math.min(
            totalNodes - 1,
            Math.max(0, Math.round((anchorScrollTop / scrollHeight) * (totalNodes - 1))),
          )
        } else {
          hint = 0
        }
      }

      // 在 hint 附近 ±2 找一个可测探针：正常滚动 / 流式尾部 2~4 次测量即命中 O(1)
      let pivot = -1
      let pivotMeasured = measureFlatIndex(hint)
      if (pivotMeasured) {
        pivot = hint
      } else {
        for (let offset = 1; offset <= 2; offset += 1) {
          const prevIdx = hint - offset
          if (prevIdx >= 0) {
            const m = measureFlatIndex(prevIdx)
            if (m) {
              pivot = prevIdx
              pivotMeasured = m
              break
            }
          }
          const nextIdx = hint + offset
          if (nextIdx < totalNodes) {
            const m = measureFlatIndex(nextIdx)
            if (m) {
              pivot = nextIdx
              pivotMeasured = m
              break
            }
          }
        }
      }

      if (!pivotMeasured || pivot < 0) {
        return binarySearchAnchor(0, totalNodes - 1, -1)
      }

      const LOCAL_PROBE_STEPS = 4
      if (pivotMeasured.top <= anchorY) {
        let best = pivot
        let steps = 0
        for (let i = pivot + 1; i < totalNodes && steps < LOCAL_PROBE_STEPS; i += 1) {
          const nextMeasured = measureFlatIndex(i)
          if (!nextMeasured) continue
          steps += 1
          if (nextMeasured.top > anchorY) {
            return best
          }
          best = i
        }
        return binarySearchAnchor(best + 1, totalNodes - 1, best)
      }

      let upperBound = pivot
      let steps = 0
      for (let i = pivot - 1; i >= 0 && steps < LOCAL_PROBE_STEPS; i -= 1) {
        const prevMeasured = measureFlatIndex(i)
        if (!prevMeasured) continue
        steps += 1
        if (prevMeasured.top <= anchorY) {
          return i
        }
        upperBound = i
      }
      return binarySearchAnchor(0, upperBound - 1, -1)
    }

    const anchorFlatIndex = resolveAnchorIndex()
    const collected = new Map<number, MeasuredOutlineNode>()
    const addMeasured = (index: number): MeasuredOutlineNode | null => {
      const existing = collected.get(index)
      if (existing) return existing
      const measured = measureFlatIndex(index)
      if (measured) {
        collected.set(index, measured)
      }
      return measured
    }

    const MAX_LOCAL_EXPANSION = 24
    // 向视口上方局部扩展（仅覆盖可视区间及紧邻上下文）
    let aboveViewportCount = 0
    let backwardMeasured = 0
    for (let i = anchorFlatIndex; i >= 0 && backwardMeasured < MAX_LOCAL_EXPANSION; i -= 1) {
      const measured = addMeasured(i)
      if (!measured) continue
      backwardMeasured += 1
      if (measured.top + measured.height < viewportRect.top) {
        aboveViewportCount += 1
        if (aboveViewportCount >= 2) break
      }
    }

    // 向视口下方局部扩展
    let belowViewportCount = 0
    let forwardMeasured = 0
    for (
      let i = Math.max(0, anchorFlatIndex + 1);
      i < totalNodes && forwardMeasured < MAX_LOCAL_EXPANSION;
      i += 1
    ) {
      const measured = addMeasured(i)
      if (!measured) continue
      forwardMeasured += 1
      if (measured.top >= viewportRect.bottom) {
        belowViewportCount += 1
        if (belowViewportCount >= 2) break
      }
    }

    // 纯内存回溯锚点前最近一条用户提问（不触发任何 DOM 测量），仅测量该提问及其首个子标题
    let latestUserQueryNode: OutlineNode | null = null
    for (let i = anchorFlatIndex; i >= 0; i -= 1) {
      const candidate = this.flatNodes[i]
      if (candidate && !candidate.isGhost && candidate.isUserQuery) {
        latestUserQueryNode = candidate
        break
      }
    }
    if (latestUserQueryNode) {
      addMeasured(latestUserQueryNode.index)
      const firstHeading = this.findFirstHeadingInUserQuerySection(latestUserQueryNode)
      if (firstHeading) {
        addMeasured(firstHeading.index)
      }
    }

    const mountedHeadings: MeasuredOutlineNode[] = []
    const mountedUserQueries: MeasuredOutlineNode[] = []
    for (const measured of collected.values()) {
      if (measured.node.isUserQuery) {
        mountedUserQueries.push(measured)
      } else {
        mountedHeadings.push(measured)
      }
    }

    // DeepSeek / Z.ai 长段落间隙保底：仅当局部窗口内尚无锚点上方标题时，纯内存回溯 1 条最近标题
    let fallbackPreviousHeading: OutlineNode | null = null
    if (this.shouldKeepPreviousVisibleItem()) {
      const hasHeadingAboveAnchor = mountedHeadings.some((h) => h.top <= anchorY)
      if (!hasHeadingAboveAnchor && anchorFlatIndex >= 0) {
        for (let i = anchorFlatIndex; i >= 0; i -= 1) {
          const candidate = this.flatNodes[i]
          if (candidate && !candidate.isGhost && !candidate.isUserQuery) {
            const measured = addMeasured(i)
            if (!measured) continue
            if (measured.top <= anchorY) {
              mountedHeadings.push(measured)
              fallbackPreviousHeading = candidate
              break
            }
          }
        }
      }
    }

    let latestUserQueryBeforeAnchor: MeasuredOutlineNode | null = null
    let activeUserQuery: MeasuredOutlineNode | null = null
    for (const query of mountedUserQueries) {
      const bottom = query.top + query.height
      if (query.top <= anchorY && bottom > anchorY) {
        if (!activeUserQuery || query.top > activeUserQuery.top) {
          activeUserQuery = query
        }
        latestUserQueryBeforeAnchor = query
      }
      if (
        query.top <= anchorY &&
        (!latestUserQueryBeforeAnchor || query.top > latestUserQueryBeforeAnchor.top)
      ) {
        latestUserQueryBeforeAnchor = query
      }
    }

    const finalize = (node: OutlineNode | null): OutlineNode | null => {
      if (node) {
        this.lastActiveFlatIndex = node.index
      }
      return node
    }

    if (activeUserQuery) {
      return finalize(activeUserQuery.node)
    }

    let activeHeading: MeasuredOutlineNode | null = null
    let nextVisibleHeading: MeasuredOutlineNode | null = null
    for (const heading of mountedHeadings) {
      const bottom = heading.top + heading.height
      if (heading.top <= anchorY) {
        if (!activeHeading || heading.top > activeHeading.top) {
          activeHeading = heading
        }
      } else if (heading.top < viewportRect.bottom && bottom > viewportRect.top) {
        if (!nextVisibleHeading || heading.top < nextVisibleHeading.top) {
          nextVisibleHeading = heading
        }
      }
    }

    const crossedUserQueryBoundary =
      latestUserQueryBeforeAnchor &&
      (!activeHeading || activeHeading.top < latestUserQueryBeforeAnchor.top)
    if (crossedUserQueryBoundary) {
      return finalize(
        this.findFirstHeadingInUserQuerySection(latestUserQueryBeforeAnchor.node) ??
          nextVisibleHeading?.node ??
          latestUserQueryBeforeAnchor.node,
      )
    }

    if (activeHeading) {
      return finalize(activeHeading.node)
    }

    return finalize(nextVisibleHeading?.node ?? fallbackPreviousHeading)
  }

  /** 站点原生导航（如 ChatGPT 右侧 TOC）报出的当前激活大纲节点 */
  private findNativeActiveOutlineNode(): OutlineNode | null {
    const nativeActiveId = this.siteAdapter.findActiveOutlineItemId()
    if (!nativeActiveId) return null

    const nativeActiveNode = this.flatNodes.find((node) => {
      const nodeNavigationId = node.navigationId || node.id || ""
      return nodeNavigationId === nativeActiveId || nodeNavigationId.startsWith(nativeActiveId)
    })
    return nativeActiveNode && !nativeActiveNode.isGhost ? nativeActiveNode : null
  }

  // flatNodes 为先序遍历且 node.index 与扁平下标一致；
  // 用户问题区间 = 自身之后到下一个 level 0 节点（下一个用户问题）之前
  private findUserQuerySectionEndIndex(sectionNode: OutlineNode): number {
    for (let i = sectionNode.index + 1; i < this.flatNodes.length; i += 1) {
      if (this.flatNodes[i].relativeLevel === 0) return i
    }
    return this.flatNodes.length
  }

  /** 问题区间内位于锚线上方、最靠近锚线的标题（即当前阅读到的最深一级） */
  private findActiveHeadingInUserQuerySection(
    sectionNode: OutlineNode,
    sectionEnd: number,
    mountedHeadings: MeasuredOutlineNode[],
    anchorY: number,
  ): OutlineNode | null {
    let active: MeasuredOutlineNode | null = null
    for (const heading of mountedHeadings) {
      if (heading.node.index <= sectionNode.index || heading.node.index >= sectionEnd) continue
      if (heading.top > anchorY) continue
      if (!active || heading.top > active.top) active = heading
    }
    return active?.node ?? null
  }

  private findFirstHeadingInUserQuerySection(userQueryNode: OutlineNode): OutlineNode | null {
    const stack = [...userQueryNode.children]
    while (stack.length > 0) {
      const node = stack.shift()
      if (!node) continue
      if (!node.isGhost && !node.isUserQuery) return node
      stack.unshift(...node.children)
    }

    return null
  }

  private getViewportScrollTop(
    scrollContainer: HTMLElement,
    viewportRect: ScrollViewportRect,
  ): number | null {
    if (this.isDocumentScrollContainer(scrollContainer)) {
      const doc = scrollContainer.ownerDocument
      return (
        scrollContainer.scrollTop ||
        doc.documentElement.scrollTop ||
        doc.body.scrollTop ||
        doc.defaultView?.scrollY ||
        0
      )
    }

    const containerRect = scrollContainer.getBoundingClientRect()
    const visibleOffset = Math.max(0, viewportRect.top - containerRect.top)
    return scrollContainer.scrollTop + visibleOffset
  }

  private isDocumentScrollContainer(scrollContainer: HTMLElement): boolean {
    const doc = scrollContainer.ownerDocument
    return (
      scrollContainer === doc.scrollingElement ||
      scrollContainer === doc.documentElement ||
      scrollContainer === doc.body
    )
  }

  private getScrollViewportRect(scrollContainer: HTMLElement): ScrollViewportRect | null {
    const win = scrollContainer.ownerDocument.defaultView ?? window

    if (this.isDocumentScrollContainer(scrollContainer)) {
      const width = win.innerWidth
      const height = win.innerHeight
      if (width <= 2 || height <= 2) return null
      return { left: 0, top: 0, right: width, bottom: height, width, height }
    }

    const rect = scrollContainer.getBoundingClientRect()
    const left = Math.max(0, rect.left)
    const top = Math.max(0, rect.top)
    const right = Math.min(win.innerWidth, rect.right)
    const bottom = Math.min(win.innerHeight, rect.bottom)
    const width = right - left
    const height = bottom - top

    if (width <= 2 || height <= 2) return null
    return { left, top, right, bottom, width, height }
  }

  private shouldKeepPreviousVisibleItem(): boolean {
    const siteId = this.siteAdapter.getSiteId()
    return siteId === SITE_IDS.DEEPSEEK || siteId === SITE_IDS.ZAI
  }
}
