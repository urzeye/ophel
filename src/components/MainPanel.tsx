import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { useShallow } from "zustand/react/shallow"

import type { SiteAdapter } from "~adapters/base"
import {
  createFeatureCapabilitiesFromSignature,
  getFeatureCapabilitiesSignature,
} from "~adapters/feature-capabilities"
import {
  AnchorIcon,
  ConversationIcon,
  DragIcon,
  FloatingModeIcon,
  MinimizeIcon,
  NewTabIcon,
  OutlineIcon,
  PromptIcon,
  ScrollBottomIcon,
  ScrollTopIcon,
  SettingsIcon,
  SnapToEdgeIcon,
  ThemeDarkIcon,
  ThemeLightIcon,
} from "~components/icons"
import { SparkleIcon } from "~components/icons/SparkleIcon"
import { TAB_IDS, getVisiblePanelTabIds, type TabId } from "~constants"
import { isMacOS } from "~constants/shortcuts"
import type { ConversationManager } from "~core/conversation-manager"
import type { OutlineManager } from "~core/outline-manager"
import type { PromptManager } from "~core/prompt-manager"
import type { ThemeTransitionOrigin } from "~core/theme-manager"
import { useDraggable } from "~hooks/useDraggable"
import { useHasOutlineAnchor, useOutlineNavigationContext } from "~hooks/useOutlineNavigation"
import { useSupportedAiPlatforms } from "~hooks/useSupportedAiPlatforms"
import { useSettingsStore } from "~stores/settings-store"
import {
  attachEditableKeyboardFocusGuard,
  hasOphelHoverWidthRetainLayer,
  hasOphelInteractionLayer,
  isEventFromEscapeLayer,
} from "~utils/dom-toolkit"
import { loadHistoryUntil } from "~utils/history-loader"
import { t } from "~utils/i18n"
import type { OutlineNavigationAction } from "~utils/outline-navigation"
import { getScrollInfo, smartScrollTo, smartScrollToBottom } from "~utils/scroll-helper"
import { DEFAULT_SETTINGS, getSiteTheme, type Prompt } from "~utils/storage"
import { showToast } from "~utils/toast"
import { anchorStore, withAnchorOp } from "~stores/anchor-store"

import { ConversationsTab } from "./ConversationsTab"
import { LoadingOverlay } from "./LoadingOverlay"
import { OutlineTab } from "./OutlineTab"
import { PromptsTab } from "./PromptsTab"
import { Tooltip } from "~components/ui/Tooltip"

interface MainPanelProps {
  onClose: () => void
  isOpen: boolean
  // 触屏窄屏：面板以侧边抽屉呈现（全高、带遮罩、不可拖动），由 App 按设备能力决定
  isDrawer?: boolean
  // 大纲跳转、切换会话、使用提示词、页面滚动等「跳转」完成后调用
  onNavigate?: () => void
  isLauncherPeeking?: boolean
  launcherPeekAnchorRect?: LauncherPeekAnchorRect | null
  isScrolling?: boolean
  promptManager: PromptManager
  conversationManager: ConversationManager
  outlineManager: OutlineManager
  adapter?: SiteAdapter | null
  onThemeToggle?: (event?: ThemeTransitionOrigin) => void
  themeMode?: "light" | "dark"
  selectedPromptId?: string | null
  onPromptSelect?: (prompt: Prompt | null) => void
  edgeSnapState?: "left" | "right" | null
  isEdgePeeking?: boolean
  onEdgeSnap?: (side: "left" | "right") => void
  onUnsnap?: () => void
  onInteractionStateChange?: (isActive: boolean) => void
  onOpenSettings?: () => void
  isHoverWidthSettingsPreviewActive?: boolean
  hoverWidthReleaseToken?: number
  hasUnseenReleaseNotes?: boolean
  onOpenReleaseNotes?: () => void
  onMouseEnter?: React.MouseEventHandler<HTMLDivElement>
  onMouseLeave?: React.MouseEventHandler<HTMLDivElement>
}

interface LauncherPeekAnchorRect {
  left: number
  right: number
  top: number
  bottom: number
  width: number
  height: number
}

const reorderVisiblePanelTabs = (
  currentOrder: string[],
  visibleTabs: string[],
  sourceTab: string,
  targetTab: string,
) => {
  const sourceIndex = visibleTabs.indexOf(sourceTab)
  const targetIndex = visibleTabs.indexOf(targetTab)

  if (sourceTab === targetTab || sourceIndex === -1 || targetIndex === -1) {
    return currentOrder
  }

  const nextVisibleTabs = visibleTabs.filter((tab) => tab !== sourceTab)
  const nextTargetIndex = nextVisibleTabs.indexOf(targetTab)
  const insertAfterTarget = sourceIndex < targetIndex
  const insertIndex = nextTargetIndex + (insertAfterTarget ? 1 : 0)
  nextVisibleTabs.splice(insertIndex, 0, sourceTab)

  const visibleSet = new Set(visibleTabs)
  let visibleIndex = 0

  const nextOrder = currentOrder.map((tab) => {
    if (!visibleSet.has(tab)) {
      return tab
    }

    const nextTab = nextVisibleTabs[visibleIndex]
    visibleIndex += 1
    return nextTab ?? tab
  })

  return nextOrder.every((tab, index) => tab === currentOrder[index]) ? currentOrder : nextOrder
}

const PANEL_MIN_WIDTH = 240
const PANEL_MAX_WIDTH = 600
const PANEL_DEFAULT_WIDTH = 320
const PANEL_DEFAULT_HOVER_WIDTH = 520
const HOVER_WIDTH_POINTER_QUERY = "(hover: hover) and (pointer: fine)"
const HOVER_WIDTH_RELEASE_DELAY_MS = 160
const HEADER_PRESS_HINT_DELAY_MS = 450
const HEADER_PRESS_HINT_MOVE_TOLERANCE = 6

const clampPanelWidth = (value: number) =>
  Math.min(PANEL_MAX_WIDTH, Math.max(PANEL_MIN_WIDTH, Math.round(value)))

interface PanelAnchorButtonProps {
  outlineManager?: OutlineManager | null
  adapter?: SiteAdapter | null
  isSourceNavigation: boolean
  canNavigate: boolean
  navigateSource: (action: OutlineNavigationAction) => Promise<boolean>
  onNavigate?: () => void
}

/**
 * 独立 Footer 锚点叶子组件：仅订阅 boolean 态 hasAnchor 与局部点击回弹动画，
 * 避免大纲跳转更新 anchorPosition 数值时触发整个 MainPanel 及激活标签重渲染。
 */
const PanelAnchorButton: React.FC<PanelAnchorButtonProps> = React.memo(
  ({ outlineManager, adapter, isSourceNavigation, canNavigate, navigateSource, onNavigate }) => {
    const hasAnchor = useHasOutlineAnchor(outlineManager)
    // 订阅语言变更，避免 React.memo 阻断切换界面语言后的 Tooltip 文案更新
    const language = useSettingsStore((s) => s.settings?.language)
    void language
    // 使用递增 id 而非 boolean，确保快速连续点击时每次都能重播动画
    const [anchorTapId, setAnchorTapId] = useState(0)

    // prefers-reduced-motion 下 animation 为 none，不会触发 animationend；用 timeout 充当兜底重置
    useEffect(() => {
      if (anchorTapId === 0) return
      const timer = setTimeout(() => setAnchorTapId(0), 400)
      return () => clearTimeout(timer)
    }, [anchorTapId])

    const handleAnchorClick = useCallback(async () => {
      if (isSourceNavigation) {
        if (await navigateSource("anchor")) setAnchorTapId((id) => id + 1)
        onNavigate?.()
        return
      }
      await withAnchorOp(async () => {
        const savedAnchor = anchorStore.get()
        if (savedAnchor === null) return

        // 触发按钮弹性动画
        setAnchorTapId((id) => id + 1)

        // 获取当前位置
        const scrollInfo = await getScrollInfo(adapter || null)
        const currentPos = scrollInfo.scrollTop

        // 跳转到锚点
        await smartScrollTo(adapter || null, savedAnchor)

        // 交换位置
        anchorStore.set(currentPos)
      })
      onNavigate?.()
    }, [adapter, isSourceNavigation, navigateSource, onNavigate])

    return (
      <Tooltip
        content={hasAnchor ? t("jumpToAnchor") : t("noAnchor")}
        placement="top"
        triggerStyle={{ flex: "0 0 32px" }}>
        <button
          type="button"
          className="gh-interactive scroll-nav-btn anchor-btn gh-panel-footer-anchor"
          onClick={handleAnchorClick}
          disabled={!hasAnchor || !canNavigate}>
          {/* 动画目标：独立于按钮的 inline transform，key 变化强制重新挂载以重播动画 */}
          <span
            key={anchorTapId}
            className={`anchor-tap-wrapper${anchorTapId > 0 ? " is-tapping" : ""}`}
            onAnimationEnd={() => setAnchorTapId(0)}>
            <div className="gh-panel-footer-anchor-icon">
              <AnchorIcon size={14} />
            </div>
          </span>
        </button>
      </Tooltip>
    )
  },
)

const MainPanelComponent: React.FC<MainPanelProps> = ({
  onClose,
  isOpen,
  isDrawer = false,
  onNavigate,
  isLauncherPeeking = false,
  launcherPeekAnchorRect = null,
  isScrolling,
  promptManager,
  conversationManager,
  outlineManager,
  adapter,
  onThemeToggle,
  themeMode,
  selectedPromptId,
  onPromptSelect,
  edgeSnapState,
  isEdgePeeking = false,
  onEdgeSnap,
  onUnsnap,
  onInteractionStateChange,
  onOpenSettings,
  isHoverWidthSettingsPreviewActive = false,
  hoverWidthReleaseToken = 0,
  hasUnseenReleaseNotes = false,
  onOpenReleaseNotes,
  onMouseEnter,
  onMouseLeave,
}) => {
  const getButtonCenter = useCallback((button: HTMLButtonElement): ThemeTransitionOrigin => {
    const rect = button.getBoundingClientRect()
    return {
      clientX: rect.left + rect.width / 2,
      clientY: rect.top + rect.height / 2,
    }
  }, [])

  const siteId = adapter?.getSiteId() || "_default"
  const siteSettingsKey = adapter?.getSiteSettingsKey() || "_default"
  const updateNestedSetting = useSettingsStore((s) => s.updateNestedSetting)
  const {
    hasSettings,
    language: _language,
    tabOrderKey,
    promptsEnabled,
    conversationsEnabled,
    outlineEnabled,
    panelMode,
    edgeSnapThreshold,
    resizeOnHover,
    defaultPositionSetting,
    defaultEdgeDistanceSetting,
    edgeTriggerModeSetting,
    panelWidthSetting,
    hoverWidthSetting,
    panelHeightSetting,
    openInNewTab,
    currentCustomStyleCss,
  } = useSettingsStore(
    useShallow((state) => {
      const s = state.settings || DEFAULT_SETTINGS
      const siteTheme = getSiteTheme(s, siteSettingsKey)
      const resolvedMode = themeMode || (siteTheme.mode === "dark" ? "dark" : "light")
      const styleId =
        resolvedMode === "light"
          ? siteTheme.lightStyleId || "google-gradient"
          : siteTheme.darkStyleId || "classic-dark"
      const customStyle = Array.isArray(s.theme?.customStyles)
        ? s.theme.customStyles.find((style) => style.id === styleId)
        : null

      return {
        hasSettings: Boolean(state.settings),
        language: s.language,
        tabOrderKey: (s.features?.order || DEFAULT_SETTINGS.features.order).join(","),
        promptsEnabled: s.features?.prompts?.enabled ?? true,
        conversationsEnabled: s.features?.conversations?.enabled ?? true,
        outlineEnabled: s.features?.outline?.enabled ?? true,
        panelMode: s.panel?.panelMode,
        edgeSnapThreshold: s.panel?.edgeSnapThreshold ?? 30,
        resizeOnHover: s.panel?.resizeOnHover ?? false,
        defaultPositionSetting: s.panel?.defaultPosition,
        defaultEdgeDistanceSetting: s.panel?.defaultEdgeDistance,
        edgeTriggerModeSetting: s.panel?.edgeTriggerMode,
        panelWidthSetting: s.panel?.width,
        hoverWidthSetting: s.panel?.hoverWidth,
        panelHeightSetting: s.panel?.height,
        openInNewTab: Boolean(s.tab?.openInNewTab),
        currentCustomStyleCss: customStyle?.css ?? null,
      }
    }),
  )
  void _language
  const tabOrder = useMemo(
    () => (tabOrderKey ? tabOrderKey.split(",") : DEFAULT_SETTINGS.features.order),
    [tabOrderKey],
  )
  const featureCapabilitiesSignature = getFeatureCapabilitiesSignature(
    adapter?.getFeatureCapabilities() ?? [],
  )
  const featureCapabilities = useMemo(
    () => createFeatureCapabilitiesFromSignature(featureCapabilitiesSignature),
    [featureCapabilitiesSignature],
  )
  const enforceFeatureCapabilities = adapter?.getFeatureCapabilityPolicy() === "strict"
  const visibleTabs = useMemo(
    () =>
      getVisiblePanelTabIds(
        tabOrder,
        {
          prompts: { enabled: promptsEnabled },
          conversations: { enabled: conversationsEnabled },
          outline: { enabled: outlineEnabled },
        },
        featureCapabilities,
        enforceFeatureCapabilities,
      ),
    [
      conversationsEnabled,
      enforceFeatureCapabilities,
      featureCapabilities,
      outlineEnabled,
      promptsEnabled,
      tabOrder,
    ],
  )
  const canOpenNewTab = !enforceFeatureCapabilities || featureCapabilities.has("new-chat")
  const canShowOutlineUserQueries =
    !enforceFeatureCapabilities || featureCapabilities.has("outline-user-queries")
  const supportedPlatforms = useSupportedAiPlatforms()
  const currentPromptPlatform = useMemo(
    () => supportedPlatforms.find((platform) => platform.id === siteId) ?? null,
    [siteId, supportedPlatforms],
  )
  const defaultPromptPlatformFilter = useMemo(
    () => (currentPromptPlatform ? [currentPromptPlatform.id] : []),
    [currentPromptPlatform],
  )
  const [promptPlatformFiltersBySite, setPromptPlatformFiltersBySite] = useState<
    Record<string, string[]>
  >({})
  const selectedPromptPlatforms = promptPlatformFiltersBySite[siteId] ?? defaultPromptPlatformFilter
  const setSelectedPromptPlatforms = useCallback(
    (next: React.SetStateAction<string[]>) => {
      setPromptPlatformFiltersBySite((filters) => {
        const current = filters[siteId] ?? defaultPromptPlatformFilter
        const resolved = typeof next === "function" ? next(current) : next
        return { ...filters, [siteId]: resolved }
      })
    },
    [defaultPromptPlatformFilter, siteId],
  )
  // 面板顶栏采用 macOS 同调微染表面，品牌色彩集中体现在左侧星芒徽标上
  const panelSparkleColor = "brand"
  const [isPanelHovered, setIsPanelHovered] = useState(false)
  const [isPanelFocusWithin, setIsPanelFocusWithin] = useState(false)
  const [isHoverWidthRetained, setIsHoverWidthRetained] = useState(false)
  const [isHoverWidthModeSwitchSuppressed, setIsHoverWidthModeSwitchSuppressed] = useState(false)
  const [isHoverWidthResizeSuppressed, setIsHoverWidthResizeSuppressed] = useState(false)
  const [isPanelResizing, setIsPanelResizing] = useState(false)
  const [draftPanelWidth, setDraftPanelWidth] = useState<number | null>(null)
  const hoverWidthReleaseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const lastPanelPointerDownAtRef = useRef(0)
  const lastPanelPointerPositionRef = useRef<{ clientX: number; clientY: number } | null>(null)
  const resizeFrameRef = useRef<number | null>(null)
  const pendingResizeWidthRef = useRef<number | null>(null)
  const hoverWidthActivityRef = useRef({
    isFocused: false,
    isHovered: false,
    isResizing: false,
  })
  const resizeStateRef = useRef<{
    pointerId: number
    startX: number
    startWidth: number
    handleSide: "left" | "right"
    hasMoved: boolean
  } | null>(null)

  // 拖拽功能（高性能版本：直接 DOM 操作，不触发 React 渲染）；抽屉形态固定贴边，不可拖动
  const { panelRef, headerRef } = useDraggable({
    disabled: isDrawer,
    edgeSnapHide: !isLauncherPeeking && panelMode === "edge-snap",
    edgeSnapState: isLauncherPeeking ? null : edgeSnapState, // 传递当前吸附状态
    snapThreshold: edgeSnapThreshold,
    onEdgeSnap,
    onUnsnap,
  })

  const getPanelInteractionRoots = useCallback((): Array<Element | ShadowRoot> => {
    const roots: Array<Element | ShadowRoot> = []

    if (typeof document !== "undefined" && document.body) {
      roots.push(document.body)
    }

    const rootNode = panelRef.current?.getRootNode()
    if (typeof ShadowRoot !== "undefined" && rootNode instanceof ShadowRoot) {
      roots.push(rootNode)
    }

    return roots
  }, [panelRef])

  const hasOpenHoverWidthRetainLayer = useCallback(
    () => hasOphelHoverWidthRetainLayer(getPanelInteractionRoots()),
    [getPanelInteractionRoots],
  )

  const clearHoverWidthReleaseTimer = useCallback(() => {
    if (hoverWidthReleaseTimerRef.current) {
      clearTimeout(hoverWidthReleaseTimerRef.current)
      hoverWidthReleaseTimerRef.current = null
    }
  }, [])

  const setPanelHoveredState = useCallback((value: boolean) => {
    hoverWidthActivityRef.current.isHovered = value
    setIsPanelHovered(value)
  }, [])

  const setPanelFocusWithinState = useCallback((value: boolean) => {
    hoverWidthActivityRef.current.isFocused = value
    setIsPanelFocusWithin(value)
  }, [])

  const setPanelResizingState = useCallback((value: boolean) => {
    hoverWidthActivityRef.current.isResizing = value
    setIsPanelResizing(value)
  }, [])

  const prepareEdgeSnapToFloatingSwitch = useCallback(
    (suppressHoverWidth: boolean = true) => {
      clearHoverWidthReleaseTimer()
      setPanelHoveredState(false)
      setPanelFocusWithinState(false)
      setIsHoverWidthRetained(false)
      setIsHoverWidthModeSwitchSuppressed(suppressHoverWidth)
    },
    [clearHoverWidthReleaseTimer, setPanelFocusWithinState, setPanelHoveredState],
  )

  const releaseHoverWidthForExternalLayer = useCallback(() => {
    clearHoverWidthReleaseTimer()
    setPanelHoveredState(false)
    setPanelFocusWithinState(false)
    setIsHoverWidthRetained(false)
    setIsHoverWidthModeSwitchSuppressed(false)
    setIsHoverWidthResizeSuppressed(false)
  }, [clearHoverWidthReleaseTimer, setPanelFocusWithinState, setPanelHoveredState])

  const updatePanelPointerPosition = useCallback(
    (event: Pick<MouseEvent, "clientX" | "clientY">) => {
      lastPanelPointerPositionRef.current = {
        clientX: event.clientX,
        clientY: event.clientY,
      }
    },
    [],
  )

  const syncPanelHoveredStateFromPointer = useCallback(() => {
    const panel = panelRef.current
    const pointer = lastPanelPointerPositionRef.current

    if (!panel || !pointer) {
      setPanelHoveredState(false)
      return false
    }

    const rect = panel.getBoundingClientRect()
    const isPointerInsidePanel =
      pointer.clientX >= rect.left &&
      pointer.clientX <= rect.right &&
      pointer.clientY >= rect.top &&
      pointer.clientY <= rect.bottom

    setPanelHoveredState(isPointerInsidePanel)
    return isPointerInsidePanel
  }, [panelRef, setPanelHoveredState])

  const releaseHoverWidthIfIdle = useCallback(() => {
    const activity = hoverWidthActivityRef.current
    if (activity.isHovered || activity.isFocused || activity.isResizing) {
      return
    }

    if (hasOpenHoverWidthRetainLayer()) {
      setIsHoverWidthRetained(true)
      return
    }

    setIsHoverWidthRetained(false)
  }, [hasOpenHoverWidthRetainLayer])

  const scheduleHoverWidthRelease = useCallback(
    (delayMs: number = HOVER_WIDTH_RELEASE_DELAY_MS) => {
      clearHoverWidthReleaseTimer()
      hoverWidthReleaseTimerRef.current = setTimeout(() => {
        hoverWidthReleaseTimerRef.current = null
        releaseHoverWidthIfIdle()
      }, delayMs)
    },
    [clearHoverWidthReleaseTimer, releaseHoverWidthIfIdle],
  )

  useEffect(() => {
    return () => {
      clearHoverWidthReleaseTimer()
      if (resizeFrameRef.current !== null) {
        cancelAnimationFrame(resizeFrameRef.current)
        resizeFrameRef.current = null
      }
      if (resizeStateRef.current) {
        onInteractionStateChange?.(false)
      }
    }
  }, [clearHoverWidthReleaseTimer, onInteractionStateChange])

  useLayoutEffect(() => {
    if (hoverWidthReleaseToken <= 0) {
      return
    }

    releaseHoverWidthForExternalLayer()
  }, [hoverWidthReleaseToken, releaseHoverWidthForExternalLayer])

  const isEdgeSnapMode = (panelMode ?? "floating") === "edge-snap"
  const supportsHoverResize =
    typeof window !== "undefined" && window.matchMedia?.(HOVER_WIDTH_POINTER_QUERY).matches
  const isHoverResizeSettingEnabled = resizeOnHover && supportsHoverResize
  const canResizeOnHover = isHoverResizeSettingEnabled && !isLauncherPeeking && !isEdgeSnapMode

  useEffect(() => {
    if (canResizeOnHover) return
    clearHoverWidthReleaseTimer()
    hoverWidthActivityRef.current.isHovered = false
    hoverWidthActivityRef.current.isFocused = false
    setIsPanelHovered(false)
    setIsPanelFocusWithin(false)
    setIsHoverWidthRetained(false)
  }, [canResizeOnHover, clearHoverWidthReleaseTimer])

  useEffect(() => {
    if (!isHoverResizeSettingEnabled) return

    const handlePointerPosition = (event: PointerEvent) => {
      updatePanelPointerPosition(event)
    }

    window.addEventListener("pointermove", handlePointerPosition, true)
    window.addEventListener("pointerdown", handlePointerPosition, true)

    return () => {
      window.removeEventListener("pointermove", handlePointerPosition, true)
      window.removeEventListener("pointerdown", handlePointerPosition, true)
    }
  }, [isHoverResizeSettingEnabled, updatePanelPointerPosition])

  useEffect(() => {
    if (!canResizeOnHover || !isHoverWidthRetained || isPanelResizing) {
      return
    }

    const roots = getPanelInteractionRoots()
    let hadRetainLayer = hasOpenHoverWidthRetainLayer()
    const observer = new MutationObserver(() => {
      const hasRetainLayer = hasOpenHoverWidthRetainLayer()

      if (hasRetainLayer) {
        hadRetainLayer = true
        return
      }

      if (!hadRetainLayer) {
        return
      }

      hadRetainLayer = false
      syncPanelHoveredStateFromPointer()
      scheduleHoverWidthRelease()
    })

    roots.forEach((root) => observer.observe(root, { childList: true, subtree: true }))

    return () => observer.disconnect()
  }, [
    canResizeOnHover,
    getPanelInteractionRoots,
    hasOpenHoverWidthRetainLayer,
    isHoverWidthRetained,
    isPanelResizing,
    scheduleHoverWidthRelease,
    syncPanelHoveredStateFromPointer,
  ])

  // 模式切换时重置面板 DOM 位置
  // useDraggable 通过直接 DOM 操作设置了 left/top/right/transform，React 无法感知这些变化，
  // 所以需要在模式切换时手动重置
  const prevPanelModeRef = useRef(panelMode)
  // 保存面板可见位置，用于 edge peek 固定到悬浮时保留垂直位置
  const savedPeekingRectRef = useRef<DOMRect | null>(null)
  // (Generic tips have moved to MagicCodex)
  const pointerEventsTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  // 使用 useLayoutEffect 保证在浏览器绘制前完成定位，避免模式切换时闪烁
  useLayoutEffect(() => {
    const currentMode = panelMode
    const prevMode = prevPanelModeRef.current
    prevPanelModeRef.current = currentMode

    if (prevMode === currentMode || !panelRef.current) return

    const panel = panelRef.current
    panel.classList.remove("dragging")

    if (prevMode === "edge-snap" && currentMode === "floating") {
      // 恢复 pointer-events：floating→edge-snap 会临时禁用，
      // 若快速切回 floating，cleanup 已取消恢复定时器，需在此处手动恢复
      panel.removeAttribute("data-edge-snap-transitioning")
      panel.style.pointerEvents = ""

      const savedRect = savedPeekingRectRef.current
      savedPeekingRectRef.current = null

      // 优先使用 header 按钮保存的 peeking 位置，否则用面板当前 rect 判断可见性
      const fixRect = savedRect ?? panel.getBoundingClientRect()
      const pointer = lastPanelPointerPositionRef.current
      const isPointerInsideFixRect = pointer
        ? pointer.clientX >= fixRect.left &&
          pointer.clientX <= fixRect.right &&
          pointer.clientY >= fixRect.top &&
          pointer.clientY <= fixRect.bottom
        : false
      const shouldSuppressHoverWidth =
        isHoverWidthModeSwitchSuppressed ||
        hoverWidthActivityRef.current.isHovered ||
        hoverWidthActivityRef.current.isFocused ||
        isHoverWidthRetained ||
        isPointerInsideFixRect
      prepareEdgeSnapToFloatingSwitch(shouldSuppressHoverWidth)

      // 判断面板是否处于 peeking 展开态（至少 50% 宽度在视口内），排除吸附收缩（胶囊条）
      const visibleWidth = fixRect
        ? Math.min(fixRect.right, window.innerWidth) - Math.max(fixRect.left, 0)
        : 0
      const isVisible = fixRect.width > 0 && visibleWidth >= fixRect.width * 0.5

      if (isVisible) {
        // 面板可见（peeking 展开）：按吸附侧贴边固定，避免 hover 宽度回收后留下边缘间距
        const snappedSide = edgeSnapState ?? defaultPositionSetting ?? "right"
        panel.style.top = `${fixRect.top}px`
        panel.style.transform = "none"
        if (snappedSide === "left") {
          panel.style.left = "0px"
          panel.style.right = "auto"
        } else {
          panel.style.right = "0px"
          panel.style.left = "auto"
        }
      } else {
        // 面板不可见（吸附收缩态）：使用默认边距贴边展开，保留垂直位置（兜底）
        const pos = defaultPositionSetting ?? "right"
        const edgeDist = defaultEdgeDistanceSetting ?? 0
        const currentTop = fixRect ? fixRect.top : null

        if (currentTop !== null && currentTop >= 0 && currentTop < window.innerHeight) {
          panel.style.top = `${currentTop}px`
          panel.style.transform = "none"
        } else {
          panel.style.top = "50%"
          panel.style.transform = "translateY(-50%)"
        }
        if (pos === "left") {
          panel.style.left = `${edgeDist}px`
          panel.style.right = "auto"
        } else {
          panel.style.right = `${edgeDist}px`
          panel.style.left = "auto"
        }
      }
    } else if (prevMode === "floating" && currentMode === "edge-snap") {
      // 悬浮 → 吸附：先添加 CSS 吸附类，确保 !important 定位在清除 inline style 前生效
      const pos = defaultPositionSetting ?? "right"
      panel.classList.add(`edge-snapped-${pos}`)
      panel.setAttribute("data-edge-snap-transitioning", "true")
      panel.style.top = "50%"
      panel.style.transform = "translateY(-50%)"
      panel.style.left = ""
      panel.style.right = ""
      // 临时禁用 pointer-events，防止 CSS :hover 在鼠标仍在面板区域时阻止收缩动画
      panel.style.pointerEvents = "none"
      if (pointerEventsTimerRef.current) clearTimeout(pointerEventsTimerRef.current)
      pointerEventsTimerRef.current = setTimeout(() => {
        panel.removeAttribute("data-edge-snap-transitioning")
        panel.style.pointerEvents = ""
        pointerEventsTimerRef.current = null
      }, 400)
    }

    return () => {
      if (pointerEventsTimerRef.current) {
        clearTimeout(pointerEventsTimerRef.current)
        pointerEventsTimerRef.current = null
      }
      panel.removeAttribute("data-edge-snap-transitioning")
      panel.style.pointerEvents = ""
    }
  }, [
    panelMode,
    defaultEdgeDistanceSetting,
    defaultPositionSetting,
    edgeSnapState,
    isHoverWidthModeSwitchSuppressed,
    isHoverWidthRetained,
    panelRef,
    prepareEdgeSnapToFloatingSwitch,
  ])

  const prevEdgeDistanceRef = useRef(defaultEdgeDistanceSetting)
  const prevPositionRef = useRef(defaultPositionSetting)

  useLayoutEffect(() => {
    const currentDist = defaultEdgeDistanceSetting
    const prevDist = prevEdgeDistanceRef.current
    prevEdgeDistanceRef.current = currentDist

    const currentPos = defaultPositionSetting
    const prevPos = prevPositionRef.current
    prevPositionRef.current = currentPos

    const isDistChanged = currentDist !== prevDist
    const isPosChanged = currentPos !== prevPos

    // 只有当默认边距或默认位置发生变化，且处于悬浮模式时，才重置 DOM 样式进行实时预览
    if ((isDistChanged || isPosChanged) && panelRef.current && panelMode === "floating") {
      const panel = panelRef.current
      const pos = currentPos ?? "right"
      const dist = currentDist ?? 0

      if (pos === "left") {
        panel.style.left = `${dist}px`
        panel.style.right = "auto"
      } else {
        panel.style.right = `${dist}px`
        panel.style.left = "auto"
      }
      panel.style.top = "50%"
      panel.style.transform = "translateY(-50%)"
    }
  }, [defaultEdgeDistanceSetting, defaultPositionSetting, panelMode, panelRef])

  // 计算默认位置样式
  const defaultPosition = defaultPositionSetting ?? "right"
  const defaultEdgeDistance = defaultEdgeDistanceSetting ?? 40
  const isEdgeTriggerHidden =
    (edgeTriggerModeSetting ?? DEFAULT_SETTINGS.panel.edgeTriggerMode) === "hidden"
  const basePanelWidth = clampPanelWidth(
    draftPanelWidth ?? panelWidthSetting ?? PANEL_DEFAULT_WIDTH,
  )
  const hoverPanelWidth = clampPanelWidth(hoverWidthSetting ?? PANEL_DEFAULT_HOVER_WIDTH)
  const isHoverWidthActive =
    canResizeOnHover &&
    (isHoverWidthSettingsPreviewActive ||
      (!isHoverWidthModeSwitchSuppressed &&
        !isHoverWidthResizeSuppressed &&
        (isPanelHovered || isPanelFocusWithin || isHoverWidthRetained || isPanelResizing)))
  const panelWidth =
    isPanelResizing || !isHoverWidthActive
      ? basePanelWidth
      : Math.max(basePanelWidth, hoverPanelWidth)
  const panelHeightVh = panelHeightSetting ?? 85
  const resizeHandleSide: "left" | "right" =
    (edgeSnapState ?? defaultPosition) === "left" ? "right" : "left"
  const previousPanelWidthRef = useRef(panelWidth)

  useLayoutEffect(() => {
    const previousWidth = previousPanelWidthRef.current
    previousPanelWidthRef.current = panelWidth

    if (previousWidth === panelWidth || resizeHandleSide !== "left") {
      return
    }

    const panel = panelRef.current
    if (!panel) {
      return
    }

    const hasPixelLeftPosition =
      panel.style.left && panel.style.left !== "auto" && panel.style.transform === "none"
    if (!hasPixelLeftPosition) {
      return
    }

    const rect = panel.getBoundingClientRect()
    const anchoredRight = rect.left + previousWidth
    panel.style.left = `${anchoredRight - panelWidth}px`
    panel.style.right = "auto"
  }, [panelRef, panelWidth, resizeHandleSide])

  const launcherPeekPositionStyle = useMemo<React.CSSProperties>(() => {
    if (!isLauncherPeeking || !launcherPeekAnchorRect || typeof window === "undefined") {
      return {}
    }

    const viewportWidth = window.innerWidth
    const viewportHeight = window.innerHeight
    const viewportMargin = 10
    const estimatedPanelHeight = Math.max(500, (viewportHeight * panelHeightVh) / 100)
    const anchorCenterX = launcherPeekAnchorRect.left + launcherPeekAnchorRect.width / 2
    const anchorCenterY = launcherPeekAnchorRect.top + launcherPeekAnchorRect.height / 2
    const shouldOpenLeft = anchorCenterX > viewportWidth / 2

    const rawLeft = shouldOpenLeft
      ? launcherPeekAnchorRect.left - panelWidth
      : launcherPeekAnchorRect.right
    const maxLeft = Math.max(viewportMargin, viewportWidth - panelWidth - viewportMargin)
    const left = Math.min(Math.max(rawLeft, viewportMargin), maxLeft)

    const rawTop = anchorCenterY - estimatedPanelHeight / 2
    const maxTop = Math.max(viewportMargin, viewportHeight - estimatedPanelHeight - viewportMargin)
    const top = Math.min(Math.max(rawTop, viewportMargin), maxTop)

    return {
      left: `${left}px`,
      right: "auto",
      top: `${top}px`,
      transform: "none",
    }
  }, [isLauncherPeeking, launcherPeekAnchorRect, panelHeightVh, panelWidth])

  const panelPositionStyle = isLauncherPeeking
    ? launcherPeekPositionStyle
    : !isEdgeSnapMode
      ? defaultPosition === "left"
        ? { left: `${defaultEdgeDistance}px`, right: "auto" }
        : { right: `${defaultEdgeDistance}px`, left: "auto" }
      : { left: "", right: "" }

  const [isHeaderPressed, setIsHeaderPressed] = useState(false)
  const headerPressHintTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const headerPressStartRef = useRef<{ x: number; y: number } | null>(null)

  const clearHeaderPressHintTimer = useCallback(() => {
    if (headerPressHintTimerRef.current) {
      clearTimeout(headerPressHintTimerRef.current)
      headerPressHintTimerRef.current = null
    }
  }, [])

  const shouldShowHeaderPressHint = useCallback((target: EventTarget | null) => {
    if (!(target instanceof Element)) {
      return true
    }

    return !target.closest('.gh-panel-controls, [data-no-header-press-hint="true"]')
  }, [])

  const resetHeaderPressHint = useCallback(() => {
    clearHeaderPressHintTimer()
    headerPressStartRef.current = null
    setIsHeaderPressed(false)
  }, [clearHeaderPressHintTimer])

  useEffect(() => () => clearHeaderPressHintTimer(), [clearHeaderPressHintTimer])

  const handleHeaderPointerDown = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      // 抽屉不可拖动，按住顶栏也就没有拖拽提示可展示
      if (isDrawer || !shouldShowHeaderPressHint(event.target)) {
        resetHeaderPressHint()
        return
      }

      // 按住顶栏停留片刻才展示提示，避免点击、双击或拖拽时闪过遮挡
      headerPressStartRef.current = { x: event.clientX, y: event.clientY }
      clearHeaderPressHintTimer()
      headerPressHintTimerRef.current = setTimeout(() => {
        headerPressHintTimerRef.current = null
        setIsHeaderPressed(true)
      }, HEADER_PRESS_HINT_DELAY_MS)
    },
    [clearHeaderPressHintTimer, isDrawer, resetHeaderPressHint, shouldShowHeaderPressHint],
  )

  const handleHeaderPointerMove = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      const start = headerPressStartRef.current
      if (!start) return

      const distance = Math.hypot(event.clientX - start.x, event.clientY - start.y)
      if (distance > HEADER_PRESS_HINT_MOVE_TOLERANCE) {
        resetHeaderPressHint()
      }
    },
    [resetHeaderPressHint],
  )

  // 品牌区（logo）交互：未读更新日志时悬停短暂停留直接打开完整更新日志（打开即已读），
  // 已读后悬停无行为、点击打开
  const brandHoverTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const clearBrandHoverTimer = useCallback(() => {
    if (brandHoverTimerRef.current) {
      clearTimeout(brandHoverTimerRef.current)
      brandHoverTimerRef.current = null
    }
  }, [])

  const handleBrandMouseEnter = useCallback(() => {
    if (!hasUnseenReleaseNotes || !onOpenReleaseNotes) return
    clearBrandHoverTimer()
    brandHoverTimerRef.current = setTimeout(() => {
      brandHoverTimerRef.current = null
      onOpenReleaseNotes()
    }, 350)
  }, [clearBrandHoverTimer, hasUnseenReleaseNotes, onOpenReleaseNotes])

  const handleBrandMouseLeave = clearBrandHoverTimer

  const handleBrandClick = useCallback(() => {
    clearBrandHoverTimer()
    onOpenReleaseNotes?.()
  }, [clearBrandHoverTimer, onOpenReleaseNotes])

  // 卸载时清理悬停定时器，避免组件销毁后回调触发
  useEffect(() => clearBrandHoverTimer, [clearBrandHoverTimer])

  const handleBrandKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault()
        handleBrandClick()
      }
    },
    [handleBrandClick],
  )

  // Double click to toggle panel mode
  const handleHeaderDoubleClick = useCallback(
    (e: React.MouseEvent) => {
      // 抽屉形态不区分悬浮/吸附，双击切换模式没有可见效果，只会改动其他设备同步来的设置
      if (isDrawer) return
      // 忽略在控制按钮上的双击
      const target = e.target
      if (target instanceof Element && target.closest(".gh-panel-controls")) return

      const current = panelMode ?? "floating"
      if (current === "edge-snap" && panelRef.current) {
        savedPeekingRectRef.current = panelRef.current.getBoundingClientRect()
        prepareEdgeSnapToFloatingSwitch()
      }
      updateNestedSetting("panel", "panelMode", current === "edge-snap" ? "floating" : "edge-snap")
    },
    [panelMode, isDrawer, panelRef, prepareEdgeSnapToFloatingSwitch, updateNestedSetting],
  )

  useEffect(() => {
    return () => {
      if (brandHoverTimerRef.current) clearTimeout(brandHoverTimerRef.current)
    }
  }, [])

  // 初始化 activeTab（先用默认值，等 settings 加载后更新）
  const [activeTab, setActiveTab] = useState<TabId | "">(() =>
    visibleTabs.includes(TAB_IDS.PROMPTS) ? TAB_IDS.PROMPTS : visibleTabs[0] ?? "",
  )
  const [isInitialized, setIsInitialized] = useState(false)
  const [draggedPanelTab, setDraggedPanelTab] = useState<string | null>(null)
  const [dragOverPanelTab, setDragOverPanelTab] = useState<string | null>(null)
  const suppressPanelTabClickRef = useRef(false)

  // settings 加载完成后，设置为用户设置的首个 tab
  useEffect(() => {
    if (hasSettings && !isInitialized) {
      setActiveTab(visibleTabs[0] ?? "")
      setIsInitialized(true)
    }
  }, [hasSettings, isInitialized, visibleTabs])

  // 当设置或能力变化时，如果当前 activeTab 不可见，则切换到首个可见 tab
  useEffect(() => {
    if (isInitialized && (!activeTab || !visibleTabs.includes(activeTab))) {
      setActiveTab(visibleTabs[0] ?? "")
    }
  }, [visibleTabs, isInitialized, activeTab])

  // 监听快捷键触发的 tab 切换事件
  useEffect(() => {
    const handleSwitchToOutline = () => {
      if (visibleTabs.includes(TAB_IDS.OUTLINE)) {
        setActiveTab(TAB_IDS.OUTLINE)
      }
    }
    const handleSwitchToConversations = () => {
      if (visibleTabs.includes(TAB_IDS.CONVERSATIONS)) {
        setActiveTab(TAB_IDS.CONVERSATIONS)
      }
    }

    const handleSwitchTab = (e: CustomEvent<{ tabId: TabId }>) => {
      const tabId = e.detail?.tabId
      if (tabId && visibleTabs.includes(tabId)) {
        setActiveTab(tabId)
      }
    }

    window.addEventListener("ophel:locateOutline", handleSwitchToOutline)
    window.addEventListener("ophel:searchOutline", handleSwitchToOutline)
    window.addEventListener("ophel:locateConversation", handleSwitchToConversations)
    window.addEventListener("ophel:switchTab", handleSwitchTab as EventListener)

    return () => {
      window.removeEventListener("ophel:locateOutline", handleSwitchToOutline)
      window.removeEventListener("ophel:searchOutline", handleSwitchToOutline)
      window.removeEventListener("ophel:locateConversation", handleSwitchToConversations)
      window.removeEventListener("ophel:switchTab", handleSwitchTab as EventListener)
    }
  }, [visibleTabs])

  // 防止原生站点在面板输入时抢占焦点或吞掉按键
  useEffect(() => {
    if (!isOpen) {
      return
    }

    const panel = panelRef.current
    if (!panel) {
      return
    }

    // 直接在面板元素上监听，覆盖 Shadow DOM 内部的输入控件
    return attachEditableKeyboardFocusGuard(panel)
  }, [isOpen, panelRef])

  // 抽屉打开时 Esc 收起。挂在 document 捕获阶段：面板上的输入框守卫会截断冒泡；
  // 设置弹窗、提示词对话框等 Ophel 浮层打开时 Esc 交给最上层自己处理
  useEffect(() => {
    if (!isOpen || !isDrawer) return

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing || event.keyCode === 229) return
      if (isEventFromEscapeLayer(event) || hasOphelInteractionLayer(getPanelInteractionRoots())) {
        return
      }

      event.stopPropagation()
      onClose()
    }

    document.addEventListener("keydown", handleKeyDown, true)
    return () => document.removeEventListener("keydown", handleKeyDown, true)
  }, [getPanelInteractionRoots, isDrawer, isOpen, onClose])

  // === 大纲导航上下文（不订阅 anchorPosition，锚点状态由 PanelAnchorButton 独立订阅） ===
  const {
    isSourceNavigation,
    canNavigate,
    navigate: navigateSource,
  } = useOutlineNavigationContext(outlineManager)

  // === 加载状态（遮罩） ===
  const [isLoadingHistory, setIsLoadingHistory] = useState(false)
  const [loadingText, setLoadingText] = useState("")
  const abortLoadingRef = useRef(false)

  // 滚动到顶部（自动记录当前位置为锚点，使用 HistoryLoader 加载全部历史）
  const scrollToTop = useCallback(async () => {
    if (isSourceNavigation) {
      await navigateSource("top")
      return
    }
    await withAnchorOp(async (signal) => {
      const scrollInfo = await getScrollInfo(adapter || null)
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
      let overlayTimer: ReturnType<typeof setTimeout> | null = null
      if (!adapter?.usesVirtualOutlineFill?.() || asyncNavigation) {
        overlayTimer = setTimeout(() => {
          if (!abortLoadingRef.current) {
            setIsLoadingHistory(true)
            setLoadingText(t("loadingHistory"))
          }
        }, OVERLAY_DELAY_MS)
      }

      try {
        const result = await loadHistoryUntil({
          adapter: adapter || null,
          loadAll: true,
          signal: abortController.signal,
          allowShortCircuit: true, // 用户主动点击，启用短对话短路
          onProgress: (msg) => {
            setLoadingText(`${t("loadingHistory")} ${msg}`)
          },
        })
        // 已在顶部时不覆盖锚点，避免重复点击丢失原位置
        if (!scrollInfo.atTop && (!asyncNavigation || (result.success && !signal.aborted))) {
          anchorStore.set(scrollInfo.scrollTop)
        }

        // 清理遮罩
        if (overlayTimer) {
          clearTimeout(overlayTimer)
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
          clearTimeout(overlayTimer)
        }
      }
    })
  }, [adapter, isSourceNavigation, navigateSource])

  // 停止加载
  const stopLoading = useCallback(() => {
    abortLoadingRef.current = true
  }, [])

  // 滚动到底部（自动记录当前位置为锚点）
  const scrollToBottom = useCallback(async () => {
    if (isSourceNavigation) {
      await navigateSource("bottom")
      return
    }
    await withAnchorOp(async (signal) => {
      const scrollInfo = await getScrollInfo(adapter || null)
      const asyncNavigation = adapter?.supportsAsyncOutlineNavigation?.()
      const result = await smartScrollToBottom(
        adapter || null,
        asyncNavigation ? { signal } : undefined,
      )
      if (asyncNavigation && (signal.aborted || !result.virtualEdgeSettled)) return
      // 已在底部时不覆盖锚点，避免重复点击丢失原位置
      if (!scrollInfo.atBottom) {
        anchorStore.set(scrollInfo.scrollTop)
      }
    })
  }, [adapter, isSourceNavigation, navigateSource])

  // 记录锚点位置（每次跳转大纲时调用）
  const saveAnchor = useCallback(async () => {
    if (isSourceNavigation) {
      await navigateSource("save")
      return
    }
    const scrollInfo = await getScrollInfo(adapter || null)
    anchorStore.set(scrollInfo.scrollTop)
  }, [adapter, isSourceNavigation, navigateSource])

  const flushPendingResizeWidth = useCallback(() => {
    resizeFrameRef.current = null
    if (pendingResizeWidthRef.current === null) {
      return
    }

    setDraftPanelWidth(pendingResizeWidthRef.current)
  }, [])

  const handlePanelPointerDownCapture = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (!isHoverResizeSettingEnabled) return
      updatePanelPointerPosition(event)
      lastPanelPointerDownAtRef.current = performance.now()
    },
    [isHoverResizeSettingEnabled, updatePanelPointerPosition],
  )

  const handlePanelPointerEnter = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      if (isHoverResizeSettingEnabled) {
        updatePanelPointerPosition(event)
      }
      if (canResizeOnHover) {
        clearHoverWidthReleaseTimer()
        setPanelHoveredState(true)
        setIsHoverWidthRetained(true)
      }
      onMouseEnter?.(event)
    },
    [
      canResizeOnHover,
      clearHoverWidthReleaseTimer,
      isHoverResizeSettingEnabled,
      onMouseEnter,
      setPanelHoveredState,
      updatePanelPointerPosition,
    ],
  )

  const handlePanelPointerLeave = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      if (isHoverResizeSettingEnabled) {
        updatePanelPointerPosition(event)
      }
      if (canResizeOnHover) {
        setIsHoverWidthModeSwitchSuppressed(false)
        setIsHoverWidthResizeSuppressed(false)
        setPanelHoveredState(false)
        scheduleHoverWidthRelease()
      }
      onMouseLeave?.(event)
    },
    [
      canResizeOnHover,
      isHoverResizeSettingEnabled,
      onMouseLeave,
      scheduleHoverWidthRelease,
      setPanelHoveredState,
      updatePanelPointerPosition,
    ],
  )

  const handlePanelFocus = useCallback(
    (event: React.FocusEvent<HTMLDivElement>) => {
      if (!canResizeOnHover) return
      const target = event.target
      const isPointerFocus = performance.now() - lastPanelPointerDownAtRef.current < 600
      if (isPointerFocus || !(target instanceof HTMLElement) || !target.matches(":focus-visible")) {
        return
      }

      clearHoverWidthReleaseTimer()
      setPanelFocusWithinState(true)
      setIsHoverWidthRetained(true)
    },
    [canResizeOnHover, clearHoverWidthReleaseTimer, setPanelFocusWithinState],
  )

  const handlePanelBlur = useCallback(
    (event: React.FocusEvent<HTMLDivElement>) => {
      if (!canResizeOnHover) return
      const relatedTarget = event.relatedTarget
      if (relatedTarget instanceof Node && event.currentTarget.contains(relatedTarget)) {
        return
      }

      setPanelFocusWithinState(false)
      scheduleHoverWidthRelease()
    },
    [canResizeOnHover, scheduleHoverWidthRelease, setPanelFocusWithinState],
  )

  const handleResizePointerDown = useCallback(
    (event: React.PointerEvent<HTMLButtonElement>) => {
      if (event.button !== 0) {
        return
      }

      event.preventDefault()
      event.stopPropagation()

      const panel = panelRef.current
      // 直接操控当前可见边缘：hover-width 生效时也从可见宽度开始拖拽，
      // 结束后把拖拽结果写入基础宽度，避免 pointerdown 时手柄跳离指针。
      const measuredWidth = panel?.getBoundingClientRect().width
      const startWidth = clampPanelWidth(
        measuredWidth && measuredWidth > 0 ? measuredWidth : panelWidth,
      )

      resizeStateRef.current = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startWidth,
        handleSide: resizeHandleSide,
        hasMoved: false,
      }
      pendingResizeWidthRef.current = startWidth
      setDraftPanelWidth(startWidth)
      setPanelResizingState(true)
      setIsHoverWidthRetained(true)
      onInteractionStateChange?.(true)
      event.currentTarget.setPointerCapture(event.pointerId)
    },
    [onInteractionStateChange, panelRef, panelWidth, resizeHandleSide, setPanelResizingState],
  )

  const handleResizePointerMove = useCallback(
    (event: React.PointerEvent<HTMLButtonElement>) => {
      const state = resizeStateRef.current
      if (!state || state.pointerId !== event.pointerId) {
        return
      }

      event.preventDefault()
      event.stopPropagation()

      const deltaX = event.clientX - state.startX
      if (Math.abs(deltaX) >= 3) {
        state.hasMoved = true
      }
      const nextWidth =
        state.handleSide === "left"
          ? clampPanelWidth(state.startWidth - deltaX)
          : clampPanelWidth(state.startWidth + deltaX)

      pendingResizeWidthRef.current = nextWidth
      if (resizeFrameRef.current === null) {
        resizeFrameRef.current = requestAnimationFrame(flushPendingResizeWidth)
      }
    },
    [flushPendingResizeWidth],
  )

  const finishResize = useCallback(
    (event: React.PointerEvent<HTMLButtonElement>) => {
      const state = resizeStateRef.current
      if (!state || state.pointerId !== event.pointerId) {
        return
      }

      event.preventDefault()
      event.stopPropagation()

      if (resizeFrameRef.current !== null) {
        cancelAnimationFrame(resizeFrameRef.current)
        resizeFrameRef.current = null
      }

      const finalWidth = clampPanelWidth(pendingResizeWidthRef.current ?? state.startWidth)
      resizeStateRef.current = null
      pendingResizeWidthRef.current = null
      setDraftPanelWidth(null)
      setPanelResizingState(false)
      if (state.hasMoved) {
        setIsHoverWidthRetained(false)
        setIsHoverWidthResizeSuppressed(true)
        updateNestedSetting("panel", "width", finalWidth)
      }
      onInteractionStateChange?.(false)

      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId)
      }

      scheduleHoverWidthRelease()
    },
    [
      onInteractionStateChange,
      scheduleHoverWidthRelease,
      setPanelResizingState,
      updateNestedSetting,
    ],
  )

  const isHoverWidthPreviewActive =
    isHoverWidthActive && !isPanelResizing && panelWidth > basePanelWidth
  const panelAnchorSide = resizeHandleSide === "left" ? "right" : "left"

  // 面板在 Shadow DOM 内挂载/卸载时不会冒泡到主文档 body observer，
  // 在 React commit 完成后主动通知 LayoutManager 重新绑定 panel 观察器并重算避让。
  useEffect(() => {
    window.dispatchEvent(new CustomEvent("ophel:panelAvoidanceSync"))
  }, [isOpen, isDrawer])

  if (!isOpen) return null

  // 抽屉的定位、尺寸都由 .is-drawer 样式接管（!important 盖过拖拽等逻辑写入的行内定位），
  // 这里只传面板宽度给样式取值
  const panelClassName = isDrawer
    ? `gh-main-panel gh-interactive is-drawer drawer-${defaultPosition === "left" ? "left" : "right"}`
    : `gh-main-panel gh-interactive ${!isLauncherPeeking && edgeSnapState ? `edge-snapped-${edgeSnapState}` : ""} ${isEdgeTriggerHidden ? "edge-trigger-hidden" : ""} ${isLauncherPeeking ? "launcher-peek" : ""} ${isEdgePeeking ? "edge-peek" : ""} ${isScrolling ? "scroll-hidden" : ""} ${isPanelResizing ? "is-resizing" : ""} ${isHoverWidthActive && !isPanelResizing ? "hover-width-active" : ""}`
  const panelStyle: React.CSSProperties = isDrawer
    ? ({
        "--panel-width": `${basePanelWidth}px`,
        "--panel-base-width": `${basePanelWidth}px`,
      } as React.CSSProperties)
    : ({
        position: "fixed",
        top: "50%",
        // 仅在 floating 模式下通过 React style prop 设置位置；
        // edge-snap 模式下由 useLayoutEffect + CSS class 控制，避免切换首帧
        // 与后续重渲染写回 inline style 覆盖 CSS transition，导致动画抖动
        ...panelPositionStyle,
        transform: isLauncherPeeking ? "none" : "translateY(-50%)",
        width: `${panelWidth}px`,
        height: `${panelHeightVh}vh`,
        "--panel-width": `${panelWidth}px`,
        "--panel-base-width": `${basePanelWidth}px`,
        // 静态展示属性（圆角/阴影/边框/背景/层叠等）在 .gh-main-panel 类中定义
        // 面板定位由 useDraggable 通过直接 DOM 写入控制
      } as React.CSSProperties)

  // 页面滚动类操作完成后同样视为一次跳转
  const runPageJump = (action: () => Promise<void>) => async () => {
    await action()
    onNavigate?.()
  }

  const canDragPanelTabs = visibleTabs.length > 1

  const resetPanelTabDragState = () => {
    setDraggedPanelTab(null)
    setDragOverPanelTab(null)
  }

  const handlePanelTabDragStart = (event: React.DragEvent<HTMLButtonElement>, tab: string) => {
    if (!canDragPanelTabs) {
      event.preventDefault()
      return
    }

    setDraggedPanelTab(tab)
    setDragOverPanelTab(null)
    event.dataTransfer.effectAllowed = "move"
    event.dataTransfer.setData("text/plain", tab)
  }

  const handlePanelTabDragOver = (event: React.DragEvent<HTMLButtonElement>, tab: string) => {
    if (!canDragPanelTabs || !draggedPanelTab || draggedPanelTab === tab) {
      return
    }

    event.preventDefault()
    event.dataTransfer.dropEffect = "move"
    setDragOverPanelTab(tab)
  }

  const handlePanelTabDrop = (event: React.DragEvent<HTMLButtonElement>, targetTab: string) => {
    if (!canDragPanelTabs) {
      return
    }

    event.preventDefault()
    const sourceTab = draggedPanelTab || event.dataTransfer.getData("text/plain")
    if (!sourceTab || sourceTab === targetTab) {
      resetPanelTabDragState()
      return
    }

    const nextOrder = reorderVisiblePanelTabs(tabOrder, visibleTabs, sourceTab, targetTab)
    if (nextOrder !== tabOrder) {
      updateNestedSetting("features", "order", nextOrder)
    }

    suppressPanelTabClickRef.current = true
    window.setTimeout(() => {
      suppressPanelTabClickRef.current = false
    }, 0)
    resetPanelTabDragState()
  }

  const focusPanelTab = (tabListElement: HTMLElement | null, tab: string) => {
    window.requestAnimationFrame(() => {
      const nextTabId = `gh-panel-tab-${tab}`
      const nextTabButton = Array.from(
        tabListElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]') ?? [],
      ).find((button) => button.id === nextTabId)

      nextTabButton?.focus()
    })
  }

  const handlePanelTabClick = (tab: TabId) => {
    if (suppressPanelTabClickRef.current) {
      return
    }

    setActiveTab(tab)
  }

  const handlePanelTabKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, tab: TabId) => {
    if (suppressPanelTabClickRef.current || visibleTabs.length === 0) {
      return
    }

    const currentIndex = visibleTabs.indexOf(tab)
    if (currentIndex < 0) {
      return
    }

    let nextTab: TabId | null = null
    if (event.key === "ArrowLeft") {
      nextTab = visibleTabs[(currentIndex - 1 + visibleTabs.length) % visibleTabs.length]
    } else if (event.key === "ArrowRight") {
      nextTab = visibleTabs[(currentIndex + 1) % visibleTabs.length]
    } else if (event.key === "Home") {
      nextTab = visibleTabs[0]
    } else if (event.key === "End") {
      nextTab = visibleTabs[visibleTabs.length - 1]
    }

    if (!nextTab) {
      return
    }

    event.preventDefault()
    event.stopPropagation()
    setActiveTab(nextTab)
    focusPanelTab(event.currentTarget.parentElement, nextTab)
  }

  // 获取主题图标
  const getThemeIcon = () => {
    if (themeMode === "dark") {
      // 深色模式时显示太阳图标（点击切换到浅色）
      return <ThemeLightIcon size={14} />
    }
    // 浅色模式时显示月亮图标（点击切换到深色）
    return <ThemeDarkIcon size={14} />
  }

  return (
    <>
      {/* 加载历史遮罩 */}
      <LoadingOverlay isVisible={isLoadingHistory} text={loadingText} onStop={stopLoading} />
      {/* 抽屉遮罩：点按收起，同时挡住手势避免误操作背后的页面 */}
      {isDrawer && (
        <div
          className="gh-panel-drawer-scrim gh-interactive"
          aria-hidden="true"
          onClick={onClose}
        />
      )}
      <div
        ref={panelRef}
        onMouseEnter={handlePanelPointerEnter}
        onMouseLeave={handlePanelPointerLeave}
        onPointerDownCapture={handlePanelPointerDownCapture}
        onFocus={handlePanelFocus}
        onBlur={handlePanelBlur}
        className={panelClassName}
        data-panel-hover-width-active={isHoverWidthPreviewActive ? "true" : undefined}
        data-panel-base-width={basePanelWidth}
        data-panel-anchor-side={panelAnchorSide}
        data-panel-compact={panelWidth <= 340 ? "true" : undefined}
        data-panel-narrow={panelWidth < 280 ? "true" : undefined}
        style={panelStyle}>
        {/* 自定义 CSS 注入：根据当前站点的样式 ID 查找自定义样式 */}
        {currentCustomStyleCss ? <style>{currentCustomStyleCss}</style> : null}

        {!isDrawer && !isLauncherPeeking && !isEdgeSnapMode && (
          <button
            type="button"
            className={`gh-panel-resize-handle gh-panel-resize-handle-${resizeHandleSide}`}
            aria-label={t("panelResizeHandleLabel")}
            data-no-header-press-hint="true"
            onPointerDown={handleResizePointerDown}
            onPointerMove={handleResizePointerMove}
            onPointerUp={finishResize}
            onPointerCancel={finishResize}
            onLostPointerCapture={finishResize}
          />
        )}

        {/* Header - 拖拽区域 */}
        <div
          ref={headerRef}
          onPointerDown={handleHeaderPointerDown}
          onPointerMove={handleHeaderPointerMove}
          onPointerUp={resetHeaderPressHint}
          onPointerLeave={resetHeaderPressHint}
          onPointerCancel={resetHeaderPressHint}
          onDoubleClick={handleHeaderDoubleClick}
          className="gh-panel-header">
          {/* 左侧：图标 + 标题，未读更新日志时显示红点，悬停/点击查看 */}
          <div
            className="gh-panel-brand"
            onMouseEnter={handleBrandMouseEnter}
            onMouseLeave={handleBrandMouseLeave}>
            <div
              className="gh-interactive gh-panel-brand-trigger"
              role={onOpenReleaseNotes ? "button" : undefined}
              tabIndex={onOpenReleaseNotes ? 0 : undefined}
              aria-label={onOpenReleaseNotes ? t("releaseNotesOpen") : undefined}
              data-tip-target="header-title"
              data-no-header-press-hint="true"
              onClick={onOpenReleaseNotes ? handleBrandClick : undefined}
              onKeyDown={onOpenReleaseNotes ? handleBrandKeyDown : undefined}>
              <div className="gh-panel-brand-mark">
                <SparkleIcon size={16} color={panelSparkleColor} />
                {hasUnseenReleaseNotes && (
                  <span className="gh-panel-brand-unread" aria-hidden="true" />
                )}
              </div>
              <span className="gh-panel-brand-title">{t("panelTitle")}</span>
            </div>
          </div>

          {/* 右侧：按钮组 - 需要 gh-panel-controls 以排除拖拽 */}
          <div className="gh-panel-controls" data-no-header-press-hint="true">
            {/* 面板模式切换按钮：抽屉形态不区分悬浮/吸附，不展示 */}
            {!isDrawer && (
              <Tooltip
                content={
                  (panelMode ?? "floating") === "edge-snap" ? t("pinPanel") : t("snapToEdge")
                }>
                <button
                  type="button"
                  aria-label={
                    (panelMode ?? "floating") === "edge-snap" ? t("pinPanel") : t("snapToEdge")
                  }
                  onClick={() => {
                    const current = panelMode ?? "floating"
                    // 从吸附切换到悬浮时，保存当前可见位置用于保留垂直位置
                    if (current === "edge-snap" && panelRef.current) {
                      savedPeekingRectRef.current = panelRef.current.getBoundingClientRect()
                      prepareEdgeSnapToFloatingSwitch()
                    }
                    updateNestedSetting(
                      "panel",
                      "panelMode",
                      current === "edge-snap" ? "floating" : "edge-snap",
                    )
                  }}
                  className="gh-header-icon-btn">
                  {(panelMode ?? "floating") === "edge-snap" ? (
                    <FloatingModeIcon size={14} />
                  ) : (
                    <SnapToEdgeIcon size={14} />
                  )}
                </button>
              </Tooltip>
            )}

            {/* 主题切换按钮 */}
            {onThemeToggle && (
              <Tooltip content={t("toggleTheme")}>
                <button
                  id="theme-toggle-btn"
                  type="button"
                  aria-label={t("toggleTheme")}
                  onClick={(event) => {
                    onThemeToggle?.(getButtonCenter(event.currentTarget))
                  }}
                  className="gh-header-icon-btn">
                  {getThemeIcon()}
                </button>
              </Tooltip>
            )}

            {/* 新标签页按钮 - 受 openInNewTab 设置控制 */}
            {openInNewTab && canOpenNewTab && (
              <Tooltip content={t("newTabTooltip")}>
                <button
                  type="button"
                  aria-label={t("newTabTooltip")}
                  onClick={() => window.open(window.location.origin, "_blank")}
                  className="gh-header-icon-btn">
                  <NewTabIcon size={14} />
                </button>
              </Tooltip>
            )}

            {/* 设置按钮 - 打开设置模态框 */}
            <Tooltip content={t("tabSettings")}>
              <button
                type="button"
                aria-label={t("tabSettings")}
                data-tip-target="settings-btn"
                onClick={() => {
                  onOpenSettings?.()
                }}
                className="gh-header-icon-btn">
                <SettingsIcon size={14} />
              </button>
            </Tooltip>

            {/* 折叠按钮（收起面板） */}
            <Tooltip content={t("collapse")}>
              <button
                type="button"
                onClick={onClose}
                aria-label={t("collapse")}
                className="gh-header-icon-btn">
                <MinimizeIcon size={14} />
              </button>
            </Tooltip>
          </div>
        </div>

        {/* 拖拽/悬停 即时提示层 (幽灵模式)；抽屉不可拖动，不渲染 */}
        {!isDrawer && (
          <div className={`gh-panel-header-hint ${isHeaderPressed ? "is-visible" : ""}`}>
            <span className="gh-panel-header-hint-icon" aria-hidden="true">
              <DragIcon size={14} />
            </span>
            <span className="gh-panel-header-hint-text">
              {t("tip1", { modifier: isMacOS() ? "⌘ Cmd" : "Ctrl" })}
            </span>
          </div>
        )}
        {/* 仅在有多个功能 Tab 时展示切换栏；单功能时自动隐藏以节省垂直空间 */}
        {visibleTabs.length > 1 && (
          <div className="gh-panel-tabs" role="tablist" aria-label={t("panelTitle")}>
            {visibleTabs.map((tab) => {
              let IconComp: React.FC<{ size?: number }> | null = null
              if (tab === TAB_IDS.OUTLINE) IconComp = OutlineIcon
              else if (tab === TAB_IDS.PROMPTS) IconComp = PromptIcon
              else if (tab === TAB_IDS.CONVERSATIONS) IconComp = ConversationIcon

              return (
                <button
                  type="button"
                  key={tab}
                  id={`gh-panel-tab-${tab}`}
                  role="tab"
                  draggable={canDragPanelTabs}
                  aria-selected={activeTab === tab}
                  aria-controls={`gh-panel-tabpanel-${tab}`}
                  aria-grabbed={draggedPanelTab === tab}
                  className={`gh-panel-tab-btn ${activeTab === tab ? "active" : ""} ${canDragPanelTabs ? "is-draggable" : ""} ${draggedPanelTab === tab ? "is-dragging" : ""} ${dragOverPanelTab === tab ? "is-drag-over" : ""}`}
                  data-tip-target={
                    tab === TAB_IDS.OUTLINE
                      ? "outline-tab"
                      : tab === TAB_IDS.CONVERSATIONS
                        ? "conversations-tab"
                        : tab === TAB_IDS.PROMPTS
                          ? "prompts-tab"
                          : undefined
                  }
                  onClick={() => handlePanelTabClick(tab)}
                  onKeyDown={(event) => handlePanelTabKeyDown(event, tab)}
                  onDragStart={(event) => handlePanelTabDragStart(event, tab)}
                  onDragOver={(event) => handlePanelTabDragOver(event, tab)}
                  onDragEnter={(event) => handlePanelTabDragOver(event, tab)}
                  onDragLeave={() => {
                    if (dragOverPanelTab === tab) {
                      setDragOverPanelTab(null)
                    }
                  }}
                  onDrop={(event) => handlePanelTabDrop(event, tab)}
                  onDragEnd={resetPanelTabDragState}>
                  <span className="gh-panel-tab-btn-icon">
                    {IconComp && <IconComp size={16} />}
                  </span>
                  <span className="gh-panel-tab-btn-label">
                    {t(`tab${tab.charAt(0).toUpperCase() + tab.slice(1)}`)}
                  </span>
                </button>
              )
            })}
          </div>
        )}

        {/* Content - 内容区 */}
        {activeTab !== "" && visibleTabs.includes(activeTab) && (
          <div
            id={`gh-panel-tabpanel-${activeTab}`}
            className="gh-panel-content"
            role="tabpanel"
            aria-labelledby={`gh-panel-tab-${activeTab}`}>
            {activeTab === TAB_IDS.PROMPTS && (
              <PromptsTab
                manager={promptManager}
                adapter={adapter}
                currentPlatform={currentPromptPlatform}
                selectedPlatforms={selectedPromptPlatforms}
                setSelectedPlatforms={setSelectedPromptPlatforms}
                selectedPromptId={selectedPromptId}
                onPromptSelect={onPromptSelect}
                onPromptUsed={onNavigate}
              />
            )}
            {activeTab === TAB_IDS.CONVERSATIONS && (
              <ConversationsTab
                manager={conversationManager}
                onInteractionStateChange={onInteractionStateChange}
                onConversationOpen={onNavigate}
              />
            )}
            {activeTab === TAB_IDS.OUTLINE && (
              <OutlineTab
                manager={outlineManager}
                conversationManager={conversationManager}
                onJumpBefore={saveAnchor}
                onJumped={onNavigate}
                isPanelVisible={isDrawer || !edgeSnapState || isEdgePeeking || isLauncherPeeking}
                showUserQueryToggle={canShowOutlineUserQueries}
                allowBookmarks={adapter?.supportsOutlineBookmarks() ?? true}
                allowConversationExport={
                  !enforceFeatureCapabilities || featureCapabilities.has("export-basic")
                }
              />
            )}
          </div>
        )}

        {/* Footer - 底部固定按钮 */}
        <div className="gh-panel-footer">
          {/* 顶部按钮 */}
          <Tooltip
            content={t("scrollTop")}
            placement="top"
            showOnlyWhenTruncated
            triggerStyle={{ flex: 1, maxWidth: "120px", minWidth: 0 }}>
            <button
              type="button"
              className="gh-interactive scroll-nav-btn gh-panel-footer-action"
              disabled={!canNavigate}
              onClick={runPageJump(scrollToTop)}>
              <ScrollTopIcon size={14} />
              <span>{t("scrollTop")}</span>
            </button>
          </Tooltip>

          {/* 锚点按钮（返回之前位置，双向跳转） */}
          <PanelAnchorButton
            outlineManager={outlineManager}
            adapter={adapter}
            isSourceNavigation={isSourceNavigation}
            canNavigate={canNavigate}
            navigateSource={navigateSource}
            onNavigate={onNavigate}
          />

          {/* 底部按钮 */}
          <Tooltip
            content={t("scrollBottom")}
            placement="top"
            showOnlyWhenTruncated
            triggerStyle={{ flex: 1, maxWidth: "120px", minWidth: 0 }}>
            <button
              type="button"
              className="gh-interactive scroll-nav-btn gh-panel-footer-action"
              disabled={!canNavigate}
              onClick={runPageJump(scrollToBottom)}>
              <ScrollBottomIcon size={14} />
              <span>{t("scrollBottom")}</span>
            </button>
          </Tooltip>
        </div>
      </div>
    </>
  )
}

export const MainPanel = React.memo(MainPanelComponent)
