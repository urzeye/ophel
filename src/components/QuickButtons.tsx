import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { useShallow } from "zustand/react/shallow"

import {
  createFeatureCapabilitiesFromSignature,
  getFeatureCapabilitiesSignature,
  type SitePackCapability,
} from "~adapters/feature-capabilities"
import type { SiteAdapter } from "~adapters/base"
import { ThemeDarkIcon, ThemeLightIcon, EyeClosedIcon } from "~components/icons"
import { LoadingOverlay } from "~components/LoadingOverlay"
import { Tooltip } from "~components/ui/Tooltip"
import type { TooltipPlacement } from "~components/ui/Tooltip"
import {
  COLLAPSED_BUTTON_DEFS,
  TOOLS_MENU_IDS,
  TOOLS_MENU_ITEMS,
  getDefaultToolsMenuIds,
  type ToolsMenuId,
} from "~constants"
import type { ThemeTransitionOrigin } from "~core/theme-manager"
import { anchorStore, withAnchorOp } from "~stores/anchor-store"
import type { OutlineManager } from "~core/outline-manager"
import { useHasOutlineAnchor, useOutlineNavigationContext } from "~hooks/useOutlineNavigation"
import { useSettingsStore } from "~stores/settings-store"
import { loadHistoryUntil } from "~utils/history-loader"
import { OPHEL_HOVER_WIDTH_RETAIN_LAYER_PROPS, hasOphelEdgePeekOverlay } from "~utils/dom-toolkit"
import { t } from "~utils/i18n"
import { getScrollInfo, smartScrollTo, smartScrollToBottom } from "~utils/scroll-helper"
import {
  DEFAULT_SETTINGS,
  getSiteTheme,
  getSiteZenMode,
  type QuickButtonsPosition,
} from "~utils/storage"
import { showToast } from "~utils/toast"
import { isThemeTransitionActive } from "~utils/theme-transition"

interface QuickButtonsProps {
  outlineManager?: OutlineManager | null
  /** 当前生效的站点适配器（内置站点停用后可能是接管它的社区 SitePack） */
  adapter?: SiteAdapter | null
  isPanelExpanded: boolean
  /** 有未读更新日志时在面板开关按钮上镜像红点，保证面板收起时也可见 */
  hasUnseenReleaseNotes?: boolean
  onPanelToggle: () => void
  onPanelLogoHoverStart?: (anchorRect: DOMRect, options?: { waitForGroupDwell?: boolean }) => void
  onPanelLogoHoverEnd?: () => void
  onThemeToggle?: (event?: ThemeTransitionOrigin) => void
  themeMode?: "light" | "dark"
  // 工具栏功能
  onExport?: () => void
  onMove?: () => void
  onSetTag?: () => void
  onScrollLock?: (locked: boolean) => void
  onSettings?: () => void
  onCleanup?: () => void
  onGlobalSearch?: () => void
  scrollLocked?: boolean
  // 新增功能
  onModelLockToggle?: () => void
  isModelLocked?: boolean
  onOpenSettings?: () => void
  isScrolling?: boolean
}

type ViewportSize = {
  width: number
  height: number
}

type GroupPosition = QuickButtonsPosition
type GroupMetrics = {
  width: number
  height: number
}

const readViewportSize = (): ViewportSize => ({
  // 使用布局视口（layout viewport），而非视觉视口（visual viewport）。
  // position: fixed 元素相对布局视口定位。
  // 若使用 window.visualViewport.width，捏合缩放时视觉视口缩小会触发
  // 错误的位置重算，导致按钮组逐渐向屏幕中央漂移。
  width: window.innerWidth,
  height: window.innerHeight,
})

const areGroupPositionsEqual = (
  left: GroupPosition | null | undefined,
  right: GroupPosition | null | undefined,
): boolean => {
  if (!left || !right) return left === right
  return left.xRatio === right.xRatio && left.yRatio === right.yRatio
}

// 交互常量（module-level 以避免 react-hooks/exhaustive-deps 噪音）
const DRAG_LONG_PRESS_MS = 220
const DRAG_THRESHOLD_PX = 6
const DRAG_PADDING_PX = 8
const PROXIMITY_RETAIN_MS = 3000
const ACTIVITY_PROTECT_MS = 4000
const LEAVE_WINDOW_RETAIN_MS = 1500
// 感应距离为 0 时，鼠标须在水滴上停留该时长才展开（防止划过触发）
const HOVER_DWELL_MS = 300

const COLLAPSED_BUTTON_CAPABILITY_REQUIREMENTS: Partial<Record<string, SitePackCapability>> = {
  zenMode: "zen",
}

const TOOLS_MENU_CAPABILITY_REQUIREMENTS: Partial<Record<ToolsMenuId, SitePackCapability>> = {
  [TOOLS_MENU_IDS.EXPORT]: "export-basic",
  [TOOLS_MENU_IDS.MOVE]: "conversation-list",
  [TOOLS_MENU_IDS.SET_TAG]: "conversation-list",
  [TOOLS_MENU_IDS.MODEL_LOCK]: "model-lock",
  [TOOLS_MENU_IDS.CLEANUP]: "outline",
}

const QuickButtonsComponent: React.FC<QuickButtonsProps> = ({
  outlineManager,
  adapter,
  isPanelExpanded,
  hasUnseenReleaseNotes = false,
  onPanelToggle,
  onPanelLogoHoverStart,
  onPanelLogoHoverEnd,
  onThemeToggle,
  themeMode,
  onExport,
  onMove,
  onSetTag,
  onScrollLock,
  onSettings,
  onCleanup,
  onGlobalSearch,
  scrollLocked,
  onModelLockToggle,
  isModelLocked,
  onOpenSettings,
  isScrolling,
}) => {
  const getButtonCenter = useCallback((button: HTMLButtonElement): ThemeTransitionOrigin => {
    const rect = button.getBoundingClientRect()
    return {
      clientX: rect.left + rect.width / 2,
      clientY: rect.top + rect.height / 2,
    }
  }, [])

  const siteSettingsKey = adapter?.getSiteSettingsKey() || "_default"
  const updateNestedSetting = useSettingsStore((s) => s.updateNestedSetting)
  const {
    language: _language,
    collapsedSignature,
    toolsMenuSignature,
    quickButtonsOpacityRaw,
    persistedPosXRatio,
    persistedPosYRatio,
    proximityRadius,
    hideWhenPanelOpen,
    quickButtonsSide,
    panelMode,
    globalSearchEnabled,
    siteThemeMode,
    zenModeEnabled,
  } = useSettingsStore(
    useShallow((state) => {
      const s = state.settings || DEFAULT_SETTINGS
      const qb = s.quickButtons || DEFAULT_SETTINGS.quickButtons
      const collapsed = qb.collapsed || []
      return {
        language: s.language,
        collapsedSignature: collapsed.map((item) => `${item.id}:${item.enabled ? 1 : 0}`).join(","),
        toolsMenuSignature: qb.toolsMenu ? qb.toolsMenu.join(",") : null,
        quickButtonsOpacityRaw: qb.opacity ?? 1,
        persistedPosXRatio: qb.position?.xRatio ?? null,
        persistedPosYRatio: qb.position?.yRatio ?? null,
        proximityRadius: qb.proximityRadius ?? 150,
        hideWhenPanelOpen: qb.hideWhenPanelOpen ?? DEFAULT_SETTINGS.quickButtons.hideWhenPanelOpen,
        quickButtonsSide: s.panel?.defaultPosition ?? "right",
        panelMode: s.panel?.panelMode ?? "floating",
        globalSearchEnabled: s.globalSearch?.enabled ?? true,
        siteThemeMode: getSiteTheme(s, siteSettingsKey).mode,
        zenModeEnabled: getSiteZenMode(s, siteSettingsKey).enabled,
      }
    }),
  )
  void _language
  const collapsedButtonsOrder = useMemo(() => {
    void collapsedSignature
    return (useSettingsStore.getState().settings || DEFAULT_SETTINGS).quickButtons?.collapsed || []
  }, [collapsedSignature])
  const toolsMenuIds = useMemo(
    () => (toolsMenuSignature === null ? null : toolsMenuSignature.split(",").filter(Boolean)),
    [toolsMenuSignature],
  )
  const quickButtonsPositionStyle =
    quickButtonsSide === "left" ? { left: "16px", right: "auto" } : { right: "16px", left: "auto" }
  const quickButtonsOpacity = Math.min(Math.max(quickButtonsOpacityRaw, 0.4), 1)
  const persistedGroupPosition: QuickButtonsPosition | null = useMemo(
    () =>
      persistedPosXRatio !== null && persistedPosYRatio !== null
        ? { xRatio: persistedPosXRatio, yRatio: persistedPosYRatio }
        : null,
    [persistedPosXRatio, persistedPosYRatio],
  )
  const featureCapabilitiesSignature = getFeatureCapabilitiesSignature(
    adapter?.getFeatureCapabilities() ?? [],
  )
  const featureCapabilities = useMemo(
    () => createFeatureCapabilitiesFromSignature(featureCapabilitiesSignature),
    [featureCapabilitiesSignature],
  )
  const enforceFeatureCapabilities = adapter?.getFeatureCapabilityPolicy() === "strict"
  const supportsCapability = useCallback(
    (capability: SitePackCapability) =>
      !enforceFeatureCapabilities || featureCapabilities.has(capability),
    [enforceFeatureCapabilities, featureCapabilities],
  )
  const isCollapsedButtonSupported = useCallback(
    (id: string) => {
      // 全局搜索功能关闭时隐藏入口按钮
      if (id === "globalSearch" && !globalSearchEnabled) {
        return false
      }

      const capability = COLLAPSED_BUTTON_CAPABILITY_REQUIREMENTS[id]
      return !capability || supportsCapability(capability)
    },
    [supportsCapability, globalSearchEnabled],
  )
  const isToolsMenuItemSupported = useCallback(
    (id: ToolsMenuId) => {
      if (id === TOOLS_MENU_IDS.SCROLL_LOCK && adapter?.getEnhancementMode() === "minimal")
        return false
      const capability = TOOLS_MENU_CAPABILITY_REQUIREMENTS[id]
      return !capability || supportsCapability(capability)
    },
    [supportsCapability, adapter],
  )
  const resolvedThemeMode = themeMode || (siteThemeMode === "dark" ? "dark" : "light")
  const panelSparkleColor = resolvedThemeMode === "dark" ? "brand" : "currentColor"

  // 工具菜单状态
  const groupRef = useRef<HTMLDivElement>(null)
  const toolsTriggerRef = useRef<HTMLButtonElement>(null)
  const toolsMenuRef = useRef<HTMLDivElement>(null)
  const [isToolsMenuOpen, setIsToolsMenuOpen] = useState(false)
  const [viewportSize, setViewportSize] = useState<ViewportSize>(readViewportSize)
  const viewportSizeRef = useRef<ViewportSize>(viewportSize)
  const metricsViewportRef = useRef<ViewportSize>(viewportSize)
  const [groupMetrics, setGroupMetrics] = useState<GroupMetrics>({ width: 0, height: 0 })

  const syncViewportSizeState = useCallback((next: ViewportSize) => {
    viewportSizeRef.current = next
    setViewportSize((prev) =>
      prev.width === next.width && prev.height === next.height ? prev : next,
    )
  }, [])

  // 点击外部或按 Esc 关闭菜单
  useEffect(() => {
    if (!isToolsMenuOpen) return
    const handleClickOutside = (e: MouseEvent) => {
      const path = e.composedPath()
      const isInsideTools =
        (toolsTriggerRef.current !== null && path.includes(toolsTriggerRef.current)) ||
        (toolsMenuRef.current !== null && path.includes(toolsMenuRef.current))
      if (!isInsideTools) {
        setIsToolsMenuOpen(false)
      }
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.isComposing || e.keyCode === 229) return
      const rootNode = groupRef.current?.getRootNode()
      const roots: Array<Element | ShadowRoot> = [
        ...(document.body ? [document.body] : []),
        ...(typeof ShadowRoot !== "undefined" && rootNode instanceof ShadowRoot ? [rootNode] : []),
      ]
      if (hasOphelEdgePeekOverlay(roots)) return
      e.preventDefault()
      e.stopPropagation()
      setIsToolsMenuOpen(false)
    }
    document.addEventListener("mousedown", handleClickOutside)
    document.addEventListener("keydown", handleKeyDown, true)
    return () => {
      document.removeEventListener("mousedown", handleClickOutside)
      document.removeEventListener("keydown", handleKeyDown, true)
    }
  }, [isToolsMenuOpen])

  const [groupPosition, setGroupPosition] = useState<GroupPosition | null>(persistedGroupPosition)
  const [isDragging, setIsDragging] = useState(false)
  const [isPressing, setIsPressing] = useState(false)
  const groupPositionRef = useRef<GroupPosition | null>(persistedGroupPosition)
  const lastPersistedGroupPositionRef = useRef<GroupPosition | null>(persistedGroupPosition)
  const groupMetricsRef = useRef<GroupMetrics>({ width: 0, height: 0 })
  const [defaultTopPx, setDefaultTopPx] = useState<number | null>(null)
  const defaultTopPxRef = useRef<number | null>(null)

  const dragTimerRef = useRef<number | null>(null)
  const dragStartRef = useRef<{ x: number; y: number } | null>(null)
  const dragOffsetRef = useRef<{ x: number; y: number } | null>(null)
  const draggingRef = useRef(false)
  const pointerIdRef = useRef<number | null>(null)
  const suppressClickRef = useRef(false)
  const positionPersistTimerRef = useRef<number | null>(null)

  // 锚点状态（使用 boolean 订阅，避免大纲跳转修改锚点数值触发 QuickButtons 重渲染）
  const {
    isSourceNavigation,
    canNavigate,
    navigate: navigateSource,
  } = useOutlineNavigationContext(outlineManager)
  const hasAnchor = useHasOutlineAnchor(outlineManager)
  const [anchorTapId, setAnchorTapId] = useState(0)
  const [scrollTopTapId, setScrollTopTapId] = useState(0)
  const [scrollBottomTapId, setScrollBottomTapId] = useState(0)
  const themeTapRef = useRef<HTMLSpanElement | null>(null)
  const prevThemeModeRef = useRef(themeMode)
  const themeClickExpireAtRef = useRef(0)
  const themeTapRafRef = useRef<number | null>(null)
  const themeTapTimerRef = useRef<number | null>(null)

  // prefers-reduced-motion 下 animation 为 none，不会触发 animationend；用 timeout 充当兜底重置
  useEffect(() => {
    if (anchorTapId === 0) return
    const timer = setTimeout(() => setAnchorTapId(0), 400)
    return () => clearTimeout(timer)
  }, [anchorTapId])

  useEffect(() => {
    if (scrollTopTapId === 0) return
    const timer = setTimeout(() => setScrollTopTapId(0), 400)
    return () => clearTimeout(timer)
  }, [scrollTopTapId])

  useEffect(() => {
    if (scrollBottomTapId === 0) return
    const timer = setTimeout(() => setScrollBottomTapId(0), 400)
    return () => clearTimeout(timer)
  }, [scrollBottomTapId])

  // 仅在点击快捷按钮触发主题翻转（View Transition 结束后图标太阳/月亮切换）时触发轻倾反馈，
  // 避免点击瞬间同步重渲染 + key 卸载重建 SVG 抢占快照准备帧，同时避免首屏深色校准误触倾摆
  useEffect(() => {
    const prevMode = prevThemeModeRef.current
    prevThemeModeRef.current = themeMode
    if (prevMode === undefined || prevMode === themeMode) return
    const clickExpireAt = themeClickExpireAtRef.current
    themeClickExpireAtRef.current = 0
    if (Date.now() > clickExpireAt) return
    if (
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      return
    }
    const el = themeTapRef.current
    if (!el) return

    if (themeTapRafRef.current !== null) {
      window.cancelAnimationFrame(themeTapRafRef.current)
      themeTapRafRef.current = null
    }
    if (themeTapTimerRef.current !== null) {
      window.clearTimeout(themeTapTimerRef.current)
      themeTapTimerRef.current = null
    }

    const startTilt = () => {
      el.classList.add("is-tapping")
      themeTapTimerRef.current = window.setTimeout(() => {
        themeTapTimerRef.current = null
        el.classList.remove("is-tapping")
      }, 420)
    }

    if (el.classList.contains("is-tapping")) {
      el.classList.remove("is-tapping")
      themeTapRafRef.current = window.requestAnimationFrame(() => {
        themeTapRafRef.current = null
        startTilt()
      })
    } else {
      startTilt()
    }
  }, [themeMode])

  useEffect(() => {
    return () => {
      if (themeTapRafRef.current !== null) {
        window.cancelAnimationFrame(themeTapRafRef.current)
        themeTapRafRef.current = null
      }
      if (themeTapTimerRef.current !== null) {
        window.clearTimeout(themeTapTimerRef.current)
        themeTapTimerRef.current = null
      }
    }
  }, [])

  // 悬浮隐藏状态
  const [_isHovered, setIsHovered] = useState(false)
  // groupRef moved to top

  // 局部失焦状态 (用于液态折叠)
  const [isProximate, setIsProximate] = useState(true)
  const activityTimerRef = useRef<number | null>(null)
  const isActiveRef = useRef(false)

  const retainActivity = useCallback((durationMs: number = PROXIMITY_RETAIN_MS) => {
    setIsProximate(true)
    if (activityTimerRef.current !== null) {
      window.clearTimeout(activityTimerRef.current)
    }
    activityTimerRef.current = window.setTimeout(() => {
      setIsProximate(false)
    }, durationMs)
  }, [])

  // 仅缩短已有的收缩倒计时，不唤醒已收缩态（避免 mouseleave / visibilitychange 产生闪烁）
  const shortenCountdown = useCallback((durationMs: number) => {
    if (activityTimerRef.current !== null) {
      window.clearTimeout(activityTimerRef.current)
      activityTimerRef.current = window.setTimeout(() => {
        setIsProximate(false)
      }, durationMs)
    }
  }, [])

  // 监听组件活跃状态：包括拖拽、按压、面板展开、工具菜单打开
  useEffect(() => {
    const isActive = isDragging || isPressing || isPanelExpanded || isToolsMenuOpen
    isActiveRef.current = isActive
    if (isActive) {
      setIsProximate(true)
      if (activityTimerRef.current !== null) {
        window.clearTimeout(activityTimerRef.current)
        activityTimerRef.current = null
      }
    } else {
      // 从活跃变成不活跃时，给保护时间（尤其是刚拖拽完）
      retainActivity(ACTIVITY_PROTECT_MS)
    }
  }, [isDragging, isPressing, isPanelExpanded, isToolsMenuOpen, retainActivity])

  useEffect(() => {
    let rafId: number | null = null

    const handleMouseMove = (e: MouseEvent) => {
      // 感应距离为 0 或面板/工具菜单已活跃时直接短路，不申请 rAF
      if (rafId !== null || proximityRadius === 0 || isActiveRef.current) return

      rafId = requestAnimationFrame(() => {
        rafId = null
        if (!groupRef.current || isActiveRef.current) return

        const rect = groupRef.current.getBoundingClientRect()
        // 计算鼠标到组件包围盒边界的最小距离
        const dx = Math.max(rect.left - e.clientX, 0, e.clientX - rect.right)
        const dy = Math.max(rect.top - e.clientY, 0, e.clientY - rect.bottom)
        const distance = Math.sqrt(dx * dx + dy * dy)

        if (proximityRadius > 0 && distance <= proximityRadius) {
          // 在引力场内：保持唤醒并重置收缩倒计时
          retainActivity(PROXIMITY_RETAIN_MS)
        }
      })
    }

    const handleMouseLeaveWindow = () => {
      // 鼠标离开窗口时，仅缩短已有倒计时，不唤醒已收缩态
      shortenCountdown(LEAVE_WINDOW_RETAIN_MS)
    }

    const handleVisibilityChange = () => {
      // 标签页切换或窗口最小化时，mouseleave 不触发，用 visibilitychange 兜底
      if (document.hidden) {
        shortenCountdown(LEAVE_WINDOW_RETAIN_MS)
      }
    }

    document.addEventListener("mousemove", handleMouseMove, { passive: true })
    document.addEventListener("mouseleave", handleMouseLeaveWindow, { passive: true })
    document.addEventListener("visibilitychange", handleVisibilityChange)

    // 初始化时维持展开
    retainActivity(PROXIMITY_RETAIN_MS)

    return () => {
      document.removeEventListener("mousemove", handleMouseMove)
      document.removeEventListener("mouseleave", handleMouseLeaveWindow)
      document.removeEventListener("visibilitychange", handleVisibilityChange)
      if (rafId !== null) cancelAnimationFrame(rafId)
      if (activityTimerRef.current !== null) {
        window.clearTimeout(activityTimerRef.current)
      }
    }
  }, [retainActivity, shortenCountdown, proximityRadius])

  const isLiquidCollapsed =
    !isProximate &&
    !_isHovered &&
    !isToolsMenuOpen &&
    !isPanelExpanded &&
    !isDragging &&
    !isPressing

  // 用 ref 追踪 isLiquidCollapsed，避免 ResizeObserver 的 useLayoutEffect 因它变化而反复 teardown/recreate
  const isLiquidCollapsedRef = useRef(isLiquidCollapsed)
  isLiquidCollapsedRef.current = isLiquidCollapsed

  // 当快捷按钮组内没有任何可见按钮时，隐藏整个容器（含拖拽手柄和外轮廓）
  // 触发条件1（设置开关）：用户开启了"面板展开时隐藏快捷按钮组"且面板当前展开
  // 触发条件2（兜底）：非拖拽/按压、工具菜单关闭、非液态折叠（液态折叠态必有 logo），且遍历后无可见按钮
  const isGroupHidden = useMemo(() => {
    if (isDragging || isPressing || isToolsMenuOpen) return false
    // 液态折叠态必然包含 panel logo（且 isLiquidCollapsed 隐含 !isPanelExpanded），不隐藏
    if (isLiquidCollapsed) return false

    // 用户开启"面板展开时隐藏快捷按钮组"设置（默认开启）
    if (hideWhenPanelOpen && isPanelExpanded) return true

    // 兜底：当所有按钮均不可见时，自动隐藏空容器
    const isFloatingOpen = isPanelExpanded && panelMode !== "edge-snap"

    for (const btnConfig of collapsedButtonsOrder) {
      // manualAnchor 暂时禁用，跳过
      if (btnConfig.id === "manualAnchor") continue
      if (!isCollapsedButtonSupported(btnConfig.id)) continue
      const def = COLLAPSED_BUTTON_DEFS[btnConfig.id]
      if (!def) continue
      const isEnabled = def.canToggle ? btnConfig.enabled : true
      if (!isEnabled) continue
      if (def.isPanelOnly && isPanelExpanded) continue
      if (def.hideWhenPanelOpen && isFloatingOpen) continue
      // 找到至少一个可见按钮，不隐藏
      return false
    }

    return true
  }, [
    isDragging,
    isPressing,
    isToolsMenuOpen,
    isLiquidCollapsed,
    isPanelExpanded,
    collapsedButtonsOrder,
    panelMode,
    isCollapsedButtonSupported,
    hideWhenPanelOpen,
  ])

  const supportsNativeInert = typeof HTMLElement !== "undefined" && "inert" in HTMLElement.prototype
  const fallbackHiddenDisabled = !supportsNativeInert && isGroupHidden
  const disableButtonTooltip = isGroupHidden || isDragging || isPressing || isToolsMenuOpen

  useLayoutEffect(() => {
    const group = groupRef.current
    if (!group) return
    group.inert = isGroupHidden
  }, [isGroupHidden])

  // 加载状态
  const [isLoadingHistory, setIsLoadingHistory] = useState(false)
  const [loadingText, setLoadingText] = useState("")
  const abortLoadingRef = useRef(false)

  const clearPositionPersistTimer = useCallback(() => {
    if (positionPersistTimerRef.current !== null) {
      window.clearTimeout(positionPersistTimerRef.current)
      positionPersistTimerRef.current = null
    }
  }, [])

  const persistGroupPosition = useCallback(
    (position: GroupPosition | null | undefined) => {
      const nextPosition = position ?? null
      clearPositionPersistTimer()

      if (areGroupPositionsEqual(lastPersistedGroupPositionRef.current, nextPosition)) {
        return
      }

      lastPersistedGroupPositionRef.current = nextPosition
      updateNestedSetting("quickButtons", "position", nextPosition || undefined)
    },
    [clearPositionPersistTimer, updateNestedSetting],
  )

  useEffect(() => {
    const persistedChanged = !areGroupPositionsEqual(
      lastPersistedGroupPositionRef.current,
      persistedGroupPosition,
    )

    if (persistedChanged) {
      clearPositionPersistTimer()
    }

    lastPersistedGroupPositionRef.current = persistedGroupPosition

    if (!persistedChanged || draggingRef.current) return
    groupPositionRef.current = persistedGroupPosition
    setGroupPosition(persistedGroupPosition)
  }, [clearPositionPersistTimer, persistedGroupPosition])

  useEffect(() => {
    return () => {
      clearPositionPersistTimer()
      if (dragTimerRef.current !== null) {
        window.clearTimeout(dragTimerRef.current)
        dragTimerRef.current = null
      }
    }
  }, [clearPositionPersistTimer])

  useEffect(() => {
    if (persistedGroupPosition) {
      defaultTopPxRef.current = null
      setDefaultTopPx(null)
    }
  }, [persistedGroupPosition])

  const getGroupBounds = useCallback(
    (viewport: ViewportSize, metrics: GroupMetrics = groupMetricsRef.current) => {
      const width = metrics.width
      const height = metrics.height
      const maxX = Math.max(DRAG_PADDING_PX, viewport.width - width - DRAG_PADDING_PX)
      const maxY = Math.max(DRAG_PADDING_PX, viewport.height - height - DRAG_PADDING_PX)

      return { width, height, maxX, maxY }
    },
    [DRAG_PADDING_PX],
  )

  const clampPixelGroupPosition = useCallback(
    (
      x: number,
      y: number,
      viewport: ViewportSize,
      metrics: GroupMetrics = groupMetricsRef.current,
    ) => {
      const { width, height, maxX, maxY } = getGroupBounds(viewport, metrics)

      return {
        x: Math.min(Math.max(x, DRAG_PADDING_PX), maxX),
        y: Math.min(Math.max(y, DRAG_PADDING_PX), maxY),
        width,
        height,
        maxX,
        maxY,
      }
    },
    [DRAG_PADDING_PX, getGroupBounds],
  )

  const toLogicalGroupPosition = useCallback(
    (
      x: number,
      y: number,
      viewport: ViewportSize,
      metrics: GroupMetrics = groupMetricsRef.current,
    ): GroupPosition => {
      const clamped = clampPixelGroupPosition(x, y, viewport, metrics)
      const usableWidth = Math.max(1, clamped.maxX - DRAG_PADDING_PX)
      const usableHeight = Math.max(1, clamped.maxY - DRAG_PADDING_PX)
      const xRatio = Math.min(1, Math.max(0, (clamped.x - DRAG_PADDING_PX) / usableWidth))
      const yRatio = Math.min(1, Math.max(0, (clamped.y - DRAG_PADDING_PX) / usableHeight))

      return { xRatio, yRatio }
    },
    [DRAG_PADDING_PX, clampPixelGroupPosition],
  )

  const resolveLogicalGroupPosition = useCallback(
    (
      position: GroupPosition | null,
      viewport: ViewportSize,
      metrics: GroupMetrics = groupMetricsRef.current,
    ) => {
      if (!position) return null

      const { maxX, maxY } = getGroupBounds(viewport, metrics)
      const usableWidth = Math.max(1, maxX - DRAG_PADDING_PX)
      const usableHeight = Math.max(1, maxY - DRAG_PADDING_PX)
      const rawX = DRAG_PADDING_PX + position.xRatio * usableWidth
      const rawY = DRAG_PADDING_PX + position.yRatio * usableHeight

      return {
        x: Math.min(Math.max(rawX, DRAG_PADDING_PX), maxX),
        y: Math.min(Math.max(rawY, DRAG_PADDING_PX), maxY),
      }
    },
    [DRAG_PADDING_PX, getGroupBounds],
  )

  useLayoutEffect(() => {
    const element = groupRef.current
    if (!element) return

    const syncGroupMetrics = () => {
      const rect = element.getBoundingClientRect()
      const nextMetrics = { width: rect.width, height: rect.height }
      const prevMetrics = groupMetricsRef.current
      const isInitialMetricsSync = prevMetrics.width === 0 && prevMetrics.height === 0
      const metricsChanged =
        prevMetrics.width !== nextMetrics.width || prevMetrics.height !== nextMetrics.height

      if (!metricsChanged) return

      groupMetricsRef.current = nextMetrics
      setGroupMetrics(nextMetrics)

      const viewport = readViewportSize()
      const lastMetricsViewport = metricsViewportRef.current
      const viewportChangedSinceLastMetrics =
        lastMetricsViewport.width !== viewport.width ||
        lastMetricsViewport.height !== viewport.height
      metricsViewportRef.current = viewport

      if (
        viewportSizeRef.current.width !== viewport.width ||
        viewportSizeRef.current.height !== viewport.height
      ) {
        syncViewportSizeState(viewport)
      }

      if (!groupPositionRef.current) {
        const fallbackTop = defaultTopPxRef.current ?? rect.top
        const nextDefaultTop = clampPixelGroupPosition(0, fallbackTop, viewport, nextMetrics).y

        if (defaultTopPxRef.current !== nextDefaultTop) {
          defaultTopPxRef.current = nextDefaultTop
          setDefaultTopPx(nextDefaultTop)
        }

        return
      }

      if (draggingRef.current || isInitialMetricsSync || viewportChangedSinceLastMetrics) {
        // 首次挂载时，持久化位置仍按 0x0 尺寸参与了首帧定位。
        // 这时如果直接用当前 rect 反推 ratio，会把这个“临时偏低”的像素位置写回，
        // 导致刷新一次就下移一点。viewport 变化时也不能从当前 rect 反推 ratio，
        // 否则会把缩放/窗口变化后的临时显示坐标写回意图。
        return
      }

      // 纯 metrics 变化（collapsed ↔ expanded、液态收缩/展开）时，视口没有变化，
      // 可以从 DOM rect 反推 ratio 保持 logo 视觉位置不动；该值不持久化。
      const nextPosition = toLogicalGroupPosition(rect.left, rect.top, viewport, nextMetrics)
      const prevPosition = groupPositionRef.current

      if (
        prevPosition.xRatio !== nextPosition.xRatio ||
        prevPosition.yRatio !== nextPosition.yRatio
      ) {
        groupPositionRef.current = nextPosition
        setGroupPosition(nextPosition)
      }
    }

    syncGroupMetrics()

    const resizeObserver = new ResizeObserver(() => {
      syncGroupMetrics()
    })

    resizeObserver.observe(element)

    return () => {
      resizeObserver.disconnect()
    }
  }, [clampPixelGroupPosition, syncViewportSizeState, toLogicalGroupPosition])

  // 滚动到顶部
  const scrollToTop = useCallback(async () => {
    if (isSourceNavigation) {
      await navigateSource("top")
      return
    }
    await withAnchorOp(async (signal) => {
      const scrollInfo = await getScrollInfo(adapter)
      // 遮罩延迟显示
      const OVERLAY_DELAY_MS = 1600
      abortLoadingRef.current = false

      // 创建 AbortController 用于中断；锁被新锚点操作抢占时同步中断加载
      const abortController = new AbortController()
      signal.addEventListener("abort", () => abortController.abort(), { once: true })
      const checkAbort = () => {
        if (abortLoadingRef.current) {
          abortController.abort()
        }
      }
      const abortCheckInterval = setInterval(checkAbort, 100)

      // 纯前端虚拟列表无需展示加载遮罩，异步翻页站点需要。
      const asyncNavigation = adapter?.supportsAsyncOutlineNavigation?.()
      let overlayTimer: ReturnType<typeof window.setTimeout> | null = null
      if (!adapter?.usesVirtualOutlineFill?.() || asyncNavigation) {
        overlayTimer = setTimeout(() => {
          if (!abortLoadingRef.current) {
            setIsLoadingHistory(true)
            setLoadingText(t("loadingHistory"))
          }
        }, OVERLAY_DELAY_MS)
      }

      try {
        // 使用公共 HistoryLoader
        const result = await loadHistoryUntil({
          adapter,
          loadAll: true,
          signal: abortController.signal,
          allowShortCircuit: true, // 用户主动点击，启用短对话短路
          onProgress: (msg) => {
            setLoadingText(`${t("loadingHistory")} ${msg}`)
          },
        })

        // 保存锚点到全局存储
        // 已在顶部时不覆盖锚点，避免重复点击丢失原位置
        if (!scrollInfo.atTop && (!asyncNavigation || (result.success && !signal.aborted))) {
          anchorStore.set(scrollInfo.scrollTop)
        }

        // 清理遮罩
        if (overlayTimer) {
          window.clearTimeout(overlayTimer)
          overlayTimer = null
        }
        setIsLoadingHistory(false)
        setLoadingText("")

        // 显示完成提示（静默模式不显示）
        if (result.success && !result.silent) {
          showToast(t("historyLoaded"), 2000)
        }
      } finally {
        clearInterval(abortCheckInterval)
        if (overlayTimer) {
          window.clearTimeout(overlayTimer)
        }
      }
    })
  }, [adapter, isSourceNavigation, navigateSource])

  // 停止加载
  const stopLoading = useCallback(() => {
    abortLoadingRef.current = true
  }, [])

  // 滚动到底部
  const scrollToBottom = useCallback(async () => {
    if (isSourceNavigation) {
      await navigateSource("bottom")
      return
    }
    await withAnchorOp(async (signal) => {
      const scrollInfo = await getScrollInfo(adapter)
      const asyncNavigation = adapter?.supportsAsyncOutlineNavigation?.()
      const result = await smartScrollToBottom(adapter, asyncNavigation ? { signal } : undefined)
      if (asyncNavigation && (signal.aborted || !result.virtualEdgeSettled)) return
      // 已在底部时不覆盖锚点，避免重复点击丢失原位置
      if (!scrollInfo.atBottom) {
        anchorStore.set(scrollInfo.scrollTop)
      }
    })
  }, [adapter, isSourceNavigation, navigateSource])

  // 锚点跳转（双向）
  const handleAnchorClick = useCallback(async () => {
    if (isSourceNavigation) {
      if (await navigateSource("anchor")) setAnchorTapId((id) => id + 1)
      return
    }
    await withAnchorOp(async () => {
      const savedAnchor = anchorStore.get()
      if (savedAnchor === null) return

      // 触发弹性动画
      setAnchorTapId((id) => id + 1)

      // 获取当前位置
      const scrollInfo = await getScrollInfo(adapter)
      const currentPos = scrollInfo.scrollTop

      // 跳转到锚点
      await smartScrollTo(adapter, savedAnchor)

      // 交换位置
      anchorStore.set(currentPos)
    })
  }, [adapter, isSourceNavigation, navigateSource])

  // 手动锚点：设置
  const setAnchorManually = useCallback(async () => {
    if (isSourceNavigation) {
      await navigateSource("save")
      return
    }
    await withAnchorOp(async () => {
      const scrollInfo = await getScrollInfo(adapter)
      anchorStore.set(scrollInfo.scrollTop)
    })
  }, [adapter, isSourceNavigation, navigateSource])

  // 获取主题图标
  const getThemeIcon = () => {
    const isDark = themeMode === "dark"
    // 深色模式显示太阳（点击切换到浅色），浅色模式显示月亮（点击切换到深色）
    return isDark ? <ThemeLightIcon size={20} /> : <ThemeDarkIcon size={20} />
  }

  const resolvedGroupPosition = resolveLogicalGroupPosition(
    groupPosition,
    viewportSize,
    groupMetrics,
  )
  const groupBounds = getGroupBounds(viewportSize, groupMetrics)
  const toolsMenuSideClass =
    resolvedGroupPosition && groupBounds.width > 0
      ? resolvedGroupPosition.x + groupBounds.width / 2 <= viewportSize.width / 2
        ? "side-right"
        : "side-left"
      : quickButtonsSide === "left"
        ? "side-right"
        : "side-left"

  // tooltip 与工具菜单同侧，始终朝屏幕中心展开，避免遮挡按钮组内相邻按钮
  const quickBtnTooltipPlacement: TooltipPlacement =
    toolsMenuSideClass === "side-left" ? "left" : "right"

  // 按钮点击处理器
  const buttonActions: Record<string, (e?: React.MouseEvent<HTMLButtonElement>) => void> = {
    scrollTop: () => {
      setScrollTopTapId((id) => id + 1)
      scrollToTop()
    },
    scrollBottom: () => {
      setScrollBottomTapId((id) => id + 1)
      scrollToBottom()
    },
    panel: onPanelToggle,
    anchor: handleAnchorClick,
    theme: (e) => {
      e?.stopPropagation()
      // 3s 有效窗口覆盖 380ms View Transition 及 async-ui 站点，同时避免快速连点回原模式时标记永久残留
      themeClickExpireAtRef.current = Date.now() + 3000
      const button = e?.currentTarget
      if (button) {
        onThemeToggle?.(getButtonCenter(button))
        return
      }
      onThemeToggle?.()
    },
    floatingToolbar: (e) => {
      e?.stopPropagation()
      // Toggle local menu state instead of settings
      setIsToolsMenuOpen((prev) => !prev)
    },
    globalSearch: (e) => {
      e?.stopPropagation()
      setIsToolsMenuOpen(false)
      onGlobalSearch?.()
    },
    zenMode: (e) => {
      e?.stopPropagation()
      if (!supportsCapability("zen")) return
      const latestSettings = useSettingsStore.getState().settings || DEFAULT_SETTINGS
      const currentZenMode = getSiteZenMode(latestSettings, siteSettingsKey)
      const newZenEnabled = !currentZenMode.enabled
      updateNestedSetting("layout", "zenMode", {
        ...(latestSettings.layout?.zenMode ?? {}),
        [siteSettingsKey]: { ...currentZenMode, enabled: newZenEnabled },
      })
    },
    settings: (e) => {
      e?.stopPropagation()
      setIsToolsMenuOpen(false)
      onOpenSettings?.()
    },
  }

  // 渲染单个按钮
  const renderButton = (
    id: string,
    def: (typeof COLLAPSED_BUTTON_DEFS)[string],
    enabled: boolean,
    index?: number,
  ) => {
    if (!isCollapsedButtonSupported(id)) return null

    const isPanelOnly = def.isPanelOnly
    const isDisabled = !enabled
    const isFloatingToolbarBtn = id === "floatingToolbar"
    const isZenModeBtn = id === "zenMode"
    // Check if Zen mode is active
    const isZenModeActive = isZenModeBtn && zenModeEnabled

    // Animation: Active state
    const isActive = isFloatingToolbarBtn ? isToolsMenuOpen : isZenModeActive

    // panel-only 按钮：面板展开时隐藏
    // hideWhenPanelOpen 按钮：仅在悬浮模式且面板展开时隐藏（edge-snap 模式下始终显示，因为面板收在边缘不便操作）
    // 禁用的按钮：永远隐藏
    const isFloatingOpen = isPanelExpanded && panelMode !== "edge-snap"
    const shouldHide =
      isDisabled || (isPanelOnly && isPanelExpanded) || (def.hideWhenPanelOpen && isFloatingOpen)
    if (shouldHide) return null

    // 优先使用 IconComponent，否则用 emoji
    let icon: React.ReactNode
    if (id === "theme") {
      icon = getThemeIcon()
    } else if (isZenModeActive) {
      // 用闭眼表示开启禅模式
      icon = <EyeClosedIcon size={18} color="currentColor" />
    } else if (def.IconComponent) {
      const IconComp = def.IconComponent
      // 面板主按钮在默认 google-gradient 主题下跟随环境文字色，其余主题使用品牌渐变。
      const iconColor = id === "panel" ? panelSparkleColor : undefined
      icon = <IconComp size={id === "panel" ? 21 : 18} color={iconColor} />
    } else {
      icon = def.icon
    }

    const isAnchorBtn = id === "anchor"
    const isPanelBtn = id === "panel"
    const isAnchorActive = isAnchorBtn && hasAnchor
    const anchorDisabled =
      (isAnchorBtn && !hasAnchor) ||
      (["scrollTop", "scrollBottom", "anchor"].includes(id) && !canNavigate)

    const tooltipContent = isAnchorBtn
      ? hasAnchor
        ? t("goToAnchor")
        : t("noAnchor")
      : t(def.labelKey)

    return (
      <Tooltip
        key={id}
        content={tooltipContent}
        placement={quickBtnTooltipPlacement}
        disabled={disableButtonTooltip}>
        <button
          ref={isFloatingToolbarBtn ? toolsTriggerRef : undefined}
          id={id === "theme" ? "quick-theme-btn" : undefined}
          className={`quick-prompt-btn gh-interactive ${isPanelOnly ? "panel-only" : ""} ${isPanelBtn ? "panel-btn" : ""} ${isActive ? "active" : ""} ${isFloatingToolbarBtn ? "tools-trigger-btn" : ""} ${isZenModeBtn ? "zen-mode-btn" : ""} ${isAnchorActive ? "has-anchor" : ""}`}
          style={
            index !== undefined ? ({ "--btn-index": index } as React.CSSProperties) : undefined
          }
          onClick={(e) => {
            if (isGroupHidden) return
            buttonActions[id]?.(e)
          }}
          onMouseEnter={(event) => {
            if (!isPanelBtn) return
            onPanelLogoHoverStart?.(event.currentTarget.getBoundingClientRect(), {
              waitForGroupDwell: isLiquidCollapsed && proximityRadius === 0,
            })
          }}
          onMouseLeave={() => {
            if (!isPanelBtn) return
            onPanelLogoHoverEnd?.()
          }}
          data-tip-target={
            id === "globalSearch"
              ? "search-btn"
              : id === "floatingToolbar"
                ? "toolbar-btn"
                : id === "shortcuts"
                  ? "shortcuts-btn"
                  : id === "settings"
                    ? "settings-btn"
                    : undefined
          }
          disabled={fallbackHiddenDisabled || anchorDisabled}>
          {isAnchorBtn ? (
            <span
              key={anchorTapId}
              className={`anchor-tap-wrapper${anchorTapId > 0 ? " is-tapping" : ""}`}
              onAnimationEnd={() => setAnchorTapId(0)}
              style={{ display: "flex" }}>
              {icon}
            </span>
          ) : id === "scrollTop" ? (
            <span
              key={scrollTopTapId}
              className={`scroll-top-tap${scrollTopTapId > 0 ? " is-tapping" : ""}`}
              onAnimationEnd={() => setScrollTopTapId(0)}
              style={{ display: "flex" }}>
              {icon}
            </span>
          ) : id === "scrollBottom" ? (
            <span
              key={scrollBottomTapId}
              className={`scroll-bottom-tap${scrollBottomTapId > 0 ? " is-tapping" : ""}`}
              onAnimationEnd={() => setScrollBottomTapId(0)}
              style={{ display: "flex" }}>
              {icon}
            </span>
          ) : id === "theme" ? (
            <span
              ref={themeTapRef}
              className="theme-tap"
              onAnimationEnd={(event) => {
                if (event.target !== event.currentTarget) return
                if (themeTapTimerRef.current !== null) {
                  window.clearTimeout(themeTapTimerRef.current)
                  themeTapTimerRef.current = null
                }
                event.currentTarget.classList.remove("is-tapping")
              }}
              style={{ display: "flex" }}>
              {icon}
            </span>
          ) : (
            icon
          )}
          {isPanelBtn && hasUnseenReleaseNotes ? (
            <span className="gh-quick-btn-unread" aria-hidden="true" />
          ) : null}
        </button>
      </Tooltip>
    )
  }

  // 渲染手动锚点组
  const renderManualAnchorGroup = (enabled: boolean, index?: number) => {
    if (!enabled) return null

    const anchorDef = COLLAPSED_BUTTON_DEFS.manualAnchor
    const AnchorIcon = anchorDef?.IconComponent

    return (
      <React.Fragment key="manualAnchor">
        {/* 设置锚点（手动） */}
        <Tooltip
          content={t("setAnchor")}
          placement={quickBtnTooltipPlacement}
          disabled={disableButtonTooltip}>
          <button
            className="quick-prompt-btn manual-anchor-btn set-btn gh-interactive"
            onClick={isGroupHidden ? undefined : setAnchorManually}
            disabled={fallbackHiddenDisabled || !canNavigate}
            style={
              index !== undefined ? ({ "--btn-index": index } as React.CSSProperties) : undefined
            }>
            {AnchorIcon ? <AnchorIcon size={18} /> : "📍"}
          </button>
        </Tooltip>
      </React.Fragment>
    )
  }

  // 渲染分隔线
  const renderDivider = (isPanelOnly: boolean, key: string, index?: number) => {
    // panel-only 分隔线：面板展开时隐藏
    if (isPanelOnly && isPanelExpanded) return null
    return (
      <div
        key={key}
        className={`divider ${isPanelOnly ? "panel-only" : ""}`}
        style={index !== undefined ? ({ "--btn-index": index } as React.CSSProperties) : undefined}
      />
    )
  }

  // 构建按钮列表（包含智能分隔线逻辑）
  const renderButtonGroup = () => {
    if (isLiquidCollapsed) {
      // 液态收缩态只显示固定品牌 Logo，避免受到按钮排序影响。
      return [renderButton("panel", COLLAPSED_BUTTON_DEFS.panel, true, 0)]
    }

    const elements: React.ReactNode[] = []
    const navigations = new Set(["scrollTop", "scrollBottom", "anchor", "manualAnchor"])

    const renderable = collapsedButtonsOrder
      .map((btnConfig) => {
        // 暂时禁用“手动锚点”按钮，避免对用户造成困扰
        if (btnConfig.id === "manualAnchor") return null
        const def = COLLAPSED_BUTTON_DEFS[btnConfig.id]
        if (!def) return null
        if (!isCollapsedButtonSupported(btnConfig.id)) return null

        const isEnabled = def.canToggle ? btnConfig.enabled : true
        if (!isEnabled) return null

        if (def.isPanelOnly && isPanelExpanded) return null
        const isFloatingOpen = isPanelExpanded && panelMode !== "edge-snap"
        if (def.hideWhenPanelOpen && isFloatingOpen) return null

        return {
          id: btnConfig.id,
          def,
          enabled: isEnabled,
          group: navigations.has(btnConfig.id) ? "navigation" : "tools",
        }
      })
      .filter((item): item is NonNullable<typeof item> => item !== null)

    let index = 0
    let renderIndex = 0
    while (index < renderable.length) {
      const { group } = renderable[index]
      let nextIndex = index

      while (nextIndex < renderable.length && renderable[nextIndex].group === group) {
        const item = renderable[nextIndex]
        if (item.id === "manualAnchor") {
          elements.push(renderManualAnchorGroup(item.enabled, renderIndex++))
        } else {
          elements.push(renderButton(item.id, item.def, item.enabled, renderIndex++))
        }
        nextIndex++
      }

      const runLength = nextIndex - index
      if (runLength >= 2 && nextIndex < renderable.length) {
        elements.push(renderDivider(false, `divider-group-${index}`, renderIndex++))
      }

      index = nextIndex
    }

    return elements
  }

  // 工具菜单按钮点击处理器映射
  const toolsMenuActions: Record<string, () => void> = {
    [TOOLS_MENU_IDS.EXPORT]: () => onExport?.(),
    [TOOLS_MENU_IDS.MOVE]: () => onMove?.(),
    [TOOLS_MENU_IDS.SET_TAG]: () => onSetTag?.(),
    [TOOLS_MENU_IDS.SCROLL_LOCK]: () => onScrollLock?.(!scrollLocked),
    [TOOLS_MENU_IDS.MODEL_LOCK]: () => onModelLockToggle?.(),
    [TOOLS_MENU_IDS.CLEANUP]: () => onCleanup?.(),
    [TOOLS_MENU_IDS.SETTINGS]: () => onSettings?.(),
  }

  // 获取开关类按钮的激活状态
  const getToggleState = (id: string): boolean => {
    if (id === TOOLS_MENU_IDS.SCROLL_LOCK) return scrollLocked || false
    if (id === TOOLS_MENU_IDS.MODEL_LOCK) return isModelLocked || false
    return false
  }

  // 渲染工具菜单项
  const renderToolsMenuItems = () => {
    const elements: React.ReactNode[] = []
    let lastWasDanger = false
    let lastWasSystem = false

    // 从设置中获取启用的菜单项，如果没有则使用默认全部显示
    const enabledIds = toolsMenuIds ?? getDefaultToolsMenuIds()
    const enabledSet = new Set(enabledIds)

    for (const item of TOOLS_MENU_ITEMS) {
      if (!isToolsMenuItemSupported(item.id as ToolsMenuId)) continue

      // Settings 按钮始终显示
      const isVisible = item.isSystem || enabledSet.has(item.id)
      if (!isVisible) continue

      // 分隔线逻辑：danger 区域前加分隔线
      if (item.isDanger && !lastWasDanger) {
        elements.push(<div key={`divider-before-${item.id}`} className="menu-divider" />)
        lastWasDanger = true
      }
      // system 区域前加分隔线
      if (item.isSystem && !lastWasSystem) {
        elements.push(<div key={`divider-before-${item.id}`} className="menu-divider" />)
        lastWasSystem = true
      }

      const IconComponent = item.IconComponent
      const isActive = item.isToggle ? getToggleState(item.id) : false
      const buttonClass = `quick-menu-btn ${isActive ? "active" : ""} ${item.isDanger ? "danger" : ""}`

      elements.push(
        <Tooltip
          key={item.id}
          content={t(item.labelKey)}
          placement={quickBtnTooltipPlacement}
          disabled={isDragging || isPressing}>
          <button
            className={buttonClass}
            onClick={() => {
              toolsMenuActions[item.id]?.()
              setIsToolsMenuOpen(false)
            }}>
            <IconComponent size={18} />
          </button>
        </Tooltip>,
      )
    }

    return elements
  }

  // 悬浮隐藏：鼠标离开后延迟隐藏
  useEffect(() => {
    if (!groupRef.current) return

    let hideTimer: number | null = null
    let enterTimer: number | null = null

    const handleMouseEnter = () => {
      if (hideTimer) {
        clearTimeout(hideTimer)
        hideTimer = null
      }
      if (proximityRadius === 0) {
        // 感应距离为 0：需停留 HOVER_DWELL_MS 才展开，防止划过触发
        enterTimer = window.setTimeout(() => {
          setIsHovered(true)
        }, HOVER_DWELL_MS)
      } else {
        setIsHovered(true)
      }
    }

    const handleMouseLeave = () => {
      if (enterTimer) {
        clearTimeout(enterTimer)
        enterTimer = null
      }
      hideTimer = window.setTimeout(() => {
        setIsHovered(false)
      }, 300)
    }

    const el = groupRef.current
    el.addEventListener("mouseenter", handleMouseEnter)
    el.addEventListener("mouseleave", handleMouseLeave)

    return () => {
      el.removeEventListener("mouseenter", handleMouseEnter)
      el.removeEventListener("mouseleave", handleMouseLeave)
      if (hideTimer) clearTimeout(hideTimer)
      if (enterTimer) clearTimeout(enterTimer)
    }
  }, [clampPixelGroupPosition, proximityRadius])

  useEffect(() => {
    let rafId: number | null = null
    let debounceId: number | null = null
    let needsFollowUp = false

    const syncViewport = () => {
      const next = readViewportSize()
      syncViewportSizeState(next)

      if (groupPositionRef.current || defaultTopPxRef.current === null) return

      const nextDefaultTop = clampPixelGroupPosition(
        0,
        defaultTopPxRef.current,
        next,
        groupMetricsRef.current,
      ).y

      if (defaultTopPxRef.current !== nextDefaultTop) {
        defaultTopPxRef.current = nextDefaultTop
        setDefaultTopPx(nextDefaultTop)
      }
    }

    const scheduleRaf = () => {
      if (rafId !== null) {
        needsFollowUp = true
        return
      }

      rafId = requestAnimationFrame(() => {
        rafId = null
        syncViewport()
        if (needsFollowUp) {
          needsFollowUp = false
          scheduleRaf()
        }
      })
    }

    const scheduleDebounce = () => {
      if (debounceId !== null) {
        window.clearTimeout(debounceId)
      }
      debounceId = window.setTimeout(() => {
        debounceId = null
        syncViewport()
      }, 120)
    }

    const handleResize = () => {
      scheduleRaf()
      scheduleDebounce()
    }

    window.addEventListener("resize", handleResize)
    window.visualViewport?.addEventListener("resize", handleResize)
    return () => {
      window.removeEventListener("resize", handleResize)
      window.visualViewport?.removeEventListener("resize", handleResize)
      if (rafId !== null) cancelAnimationFrame(rafId)
      if (debounceId !== null) window.clearTimeout(debounceId)
    }
  }, [clampPixelGroupPosition, syncViewportSizeState])

  const clearDragTimer = () => {
    if (dragTimerRef.current) {
      window.clearTimeout(dragTimerRef.current)
      dragTimerRef.current = null
    }
  }

  const endDragging = () => {
    const shouldPersist = draggingRef.current
    setIsPressing(false)
    clearDragTimer()
    dragStartRef.current = null
    dragOffsetRef.current = null

    if (draggingRef.current) {
      clearPositionPersistTimer()
      draggingRef.current = false
      setIsDragging(false)
    }

    if (groupRef.current && pointerIdRef.current !== null) {
      if (groupRef.current.hasPointerCapture(pointerIdRef.current)) {
        groupRef.current.releasePointerCapture(pointerIdRef.current)
      }
    }
    pointerIdRef.current = null

    if (shouldPersist) {
      persistGroupPosition(groupPositionRef.current)
    }
  }

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (isGroupHidden) return
    if (e.button !== 0) return
    if (pointerIdRef.current !== null) return
    if (!groupRef.current) return

    pointerIdRef.current = e.pointerId
    dragStartRef.current = { x: e.clientX, y: e.clientY }
    suppressClickRef.current = false
    setIsPressing(true)

    const rect = groupRef.current.getBoundingClientRect()
    dragOffsetRef.current = { x: e.clientX - rect.left, y: e.clientY - rect.top }

    clearDragTimer()
    dragTimerRef.current = window.setTimeout(() => {
      if (!groupRef.current || pointerIdRef.current === null) return

      clearPositionPersistTimer()
      groupRef.current.setPointerCapture(pointerIdRef.current)
      setIsPressing(false)
      draggingRef.current = true
      suppressClickRef.current = true
      setIsDragging(true)
    }, DRAG_LONG_PRESS_MS)
  }

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (pointerIdRef.current !== null && e.pointerId !== pointerIdRef.current) return
    if (!dragStartRef.current) return

    if (!draggingRef.current) {
      const dx = e.clientX - dragStartRef.current.x
      const dy = e.clientY - dragStartRef.current.y
      if (Math.hypot(dx, dy) > DRAG_THRESHOLD_PX) {
        clearDragTimer()
        setIsPressing(false)
      }
      return
    }

    e.preventDefault()

    const currentViewport = readViewportSize()
    const offset = dragOffsetRef.current || { x: 0, y: 0 }
    const nextX = e.clientX - offset.x
    const nextY = e.clientY - offset.y
    const nextPosition = toLogicalGroupPosition(nextX, nextY, currentViewport)
    syncViewportSizeState(currentViewport)
    groupPositionRef.current = nextPosition
    setGroupPosition(nextPosition)
  }

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (pointerIdRef.current !== null && e.pointerId !== pointerIdRef.current) return
    endDragging()
  }

  const handleLostPointerCapture = (e: React.PointerEvent<HTMLDivElement>) => {
    // 触屏下子元素隐式捕获转移给外层容器时，子元素的 lostpointercapture 会冒泡到容器，必须过滤
    if (e.target !== e.currentTarget) return
    if (e.pointerId !== pointerIdRef.current) return
    if (draggingRef.current) {
      endDragging()
    }
  }

  const handlePointerLeave = (e: React.PointerEvent<HTMLDivElement>) => {
    if (pointerIdRef.current !== null && e.pointerId !== pointerIdRef.current) return
    if (draggingRef.current) return
    clearDragTimer()
    setIsPressing(false)
    dragStartRef.current = null
    dragOffsetRef.current = null
    pointerIdRef.current = null
  }

  const handleClickCapture = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!suppressClickRef.current) return
    suppressClickRef.current = false
    if (e.detail === 0) return
    e.preventDefault()
    e.stopPropagation()
  }

  const handleContainerMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!groupRef.current || isLiquidCollapsed || isGroupHidden || isThemeTransitionActive()) return
    const rect = groupRef.current.getBoundingClientRect()
    if (rect.height > 0) {
      const yRatio = (e.clientY - rect.top) / rect.height
      const clamped = Math.max(0, Math.min(100, Math.round(yRatio * 100)))
      groupRef.current.style.setProperty("--qb-spotlight-y", `${clamped}%`)
    }
  }

  return (
    <>
      {/* 加载历史遮罩 */}
      <LoadingOverlay isVisible={isLoadingHistory} text={loadingText} onStop={stopLoading} />
      <div
        ref={groupRef}
        className={`quick-btn-group gh-interactive ${!isPanelExpanded ? "collapsed" : ""} ${isDragging ? "dragging" : ""} ${isPressing ? "pressing" : ""} ${isScrolling ? "scroll-hidden" : ""} ${isLiquidCollapsed ? "liquid-collapsed" : ""} ${isGroupHidden ? "group-hidden" : ""} ${isToolsMenuOpen ? "menu-open" : ""}`}
        aria-hidden={isGroupHidden}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onLostPointerCapture={handleLostPointerCapture}
        onPointerLeave={handlePointerLeave}
        onMouseMove={handleContainerMouseMove}
        onClickCapture={handleClickCapture}
        style={{
          position: "fixed",
          top: resolvedGroupPosition
            ? `${resolvedGroupPosition.y}px`
            : defaultTopPx !== null
              ? `${defaultTopPx}px`
              : "50%",
          left: resolvedGroupPosition
            ? `${resolvedGroupPosition.x}px`
            : quickButtonsPositionStyle.left,
          right: resolvedGroupPosition ? "auto" : quickButtonsPositionStyle.right,
          transform: resolvedGroupPosition || defaultTopPx !== null ? "none" : "translateY(-50%)",
          opacity: isGroupHidden ? 0 : quickButtonsOpacity,
          pointerEvents: isGroupHidden ? "none" : undefined,
        }}>
        <div
          className="quick-btn-drag-handle"
          style={{ "--quick-btn-press-duration": `${DRAG_LONG_PRESS_MS}ms` } as React.CSSProperties}
          aria-hidden="true"
        />
        {renderButtonGroup()}

        {/* 工具菜单 Popover */}
        {isToolsMenuOpen && (
          <div
            ref={toolsMenuRef}
            className={`quick-menu-popover ${toolsMenuSideClass}`}
            {...OPHEL_HOVER_WIDTH_RETAIN_LAYER_PROPS}
            onPointerDown={(e) => e.stopPropagation()}
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}>
            {renderToolsMenuItems()}
          </div>
        )}
      </div>
    </>
  )
}

export const QuickButtons = React.memo(QuickButtonsComponent)
