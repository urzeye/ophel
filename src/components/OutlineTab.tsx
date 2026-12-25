import { isIgnoredMutation } from "~utils/dom-mutations"
import { MagicCodex } from "~components/MagicCodex"
import { TOUCH_INPUT_MEDIA_QUERY } from "~constants"
import { isMacOS } from "~constants/shortcuts"
import { useMediaQuery } from "~hooks/useMediaQuery"
import { buildStructuredTips } from "~utils/build-structured-tips"
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react"

import {
  CheckIcon,
  ChevronDownIcon,
  ClearIcon,
  CollapseAllIcon,
  CopyIcon,
  ExpandAllIcon,
  ExportIcon,
  LocateIcon,
  OutlineDocumentIcon,
  ScrollBottomIcon,
  ScrollTopIcon,
  SearchIcon,
  SparkleIcon,
  StarIcon,
  UserQueryIcon,
} from "~components/icons"
import { Tooltip } from "~components/ui/Tooltip"
import type { ConversationManager } from "~core/conversation-manager"
import { markExportDiscoveredQuiet, useExportDiscovered } from "~hooks/useExportDiscovered"
import { useHasUnseenReleaseNotes } from "~hooks/useHasUnseenReleaseNotes"
import { signalReadingHistoryUserNavigation } from "~utils/reading-history-navigation"
import type { OutlineManager, OutlineNode } from "~core/outline-manager"
import type { OutlineSource } from "~adapters/base"
import { useSettingsStore } from "~stores/settings-store"
import {
  createOutlineTextFromExportMessages,
  createOutlineTextFromOutlineTree,
} from "~utils/export-outline"
import { buildVisibilityMaps } from "~utils/outline-visibility"
import { cleanOutlineTitle } from "~utils/outline-text"
import { t, getCurrentLang } from "~utils/i18n"
import { APP_VERSION } from "~utils/config"
import { formatWordCount } from "~utils/format"
import { showToast } from "~utils/toast"

interface OutlineTabProps {
  manager: OutlineManager
  conversationManager: ConversationManager
  onJumpBefore?: () => void
  // 点击大纲条目并已滚动到目标后调用；触屏抽屉据此收起，让用户看到跳转结果
  onJumped?: () => void
  // 面板当前是否处于可见展开/呼出状态（边缘吸附折叠态下跳过后台 getClientRects 重排）
  isPanelVisible?: boolean
  showUserQueryToggle?: boolean
  allowConversationExport?: boolean
  allowBookmarks?: boolean
}

const countOutlineNodes = (nodes: OutlineNode[]): number => {
  let count = 0
  for (const node of nodes) {
    count += 1
    if (node.children.length > 0) {
      count += countOutlineNodes(node.children)
    }
  }
  return count
}

const getOutlineSourceLabel = (source: OutlineSource): string => {
  if (source.kind === "conversation") {
    if (source.label && source.label !== "对话" && source.label !== "Conversation") {
      return source.label
    }
    return t("outlineSourceConversation")
  }
  if (source.kind === "document") {
    if (source.label && source.label !== "文档" && source.label !== "Document") {
      return source.label
    }
    return t("outlineSourceDocument")
  }
  return source.label
}

const writeClipboardText = async (text: string): Promise<void> => {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text)
    return
  }

  const textArea = document.createElement("textarea")
  textArea.value = text
  textArea.style.position = "fixed"
  textArea.style.left = "-9999px"
  textArea.style.top = "0"
  document.body.appendChild(textArea)
  textArea.select()

  try {
    const copied = document.execCommand("copy")
    if (!copied) {
      throw new Error("execCommand copy returned false")
    }
  } finally {
    textArea.remove()
  }
}

const getConversationCopyHeadingLevel = (expandLevel: number, showUserQueries: boolean): number => {
  // When user queries are hidden and expandLevel is 0, we should still copy all visible headings
  // because the panel shows AI response headings even when expandLevel is 0
  if (!showUserQueries && expandLevel === 0) {
    return 6 // Copy all heading levels (H1-H6)
  }
  return showUserQueries ? expandLevel : Math.max(1, expandLevel)
}

const OUTLINE_ITEM_LINE_HEIGHT = 24
const OUTLINE_ITEM_VERTICAL_PADDING = 12
const OUTLINE_ITEM_VERTICAL_BORDER = 2
const OUTLINE_ITEM_HEIGHT =
  OUTLINE_ITEM_LINE_HEIGHT + OUTLINE_ITEM_VERTICAL_PADDING + OUTLINE_ITEM_VERTICAL_BORDER
const OUTLINE_ROW_GAP = 2
const OUTLINE_USER_QUERY_TOP_GAP = 2
const OUTLINE_USER_QUERY_BOTTOM_GAP = 2
const OUTLINE_VIRTUAL_OVERSCAN = 10
const OUTLINE_FALLBACK_VIEWPORT_HEIGHT = 420
const OUTLINE_HEIGHT_DRIFT_TOLERANCE = 1
const OUTLINE_LOCATE_HIGHLIGHT_MS = 3000
const OUTLINE_LOCATE_RETRY_DELAY_MS = 50
const OUTLINE_LOCATE_MAX_RETRIES = 20
export const OUTLINE_SCROLL_SYNC_GENERATING_DELAY_MS = 300
export const OUTLINE_SCROLL_SYNC_IDLE_DELAY_MS = 120

export interface OutlineScrollSyncTimerSlot {
  timer: ReturnType<typeof setTimeout> | null
}

export interface OutlineScrollSyncObserverOptions {
  isPanelVisible: () => boolean
  isSiteGenerating: () => boolean
  onSync: () => void
  ignoredSelector?: string
  sharedTimer?: OutlineScrollSyncTimerSlot
}

/**
 * 构建大纲滚动同步 MutationObserver：
 * 监听 childList / subtree / characterData 以感知纯文本流式撑高带来的坐标漂移，
 * 在后台或面板折叠时早退，前台恢复为 300ms（生成中）/ 120ms（空闲）节流同步。
 */
export function createOutlineScrollSyncObserver(
  root: Node,
  options: OutlineScrollSyncObserverOptions,
): { disconnect: () => void } {
  const {
    isPanelVisible,
    isSiteGenerating,
    onSync,
    ignoredSelector = ".gh-inline-bookmark",
    sharedTimer,
  } = options

  const timerSlot: OutlineScrollSyncTimerSlot = sharedTimer ?? { timer: null }

  const observer = new MutationObserver((mutations) => {
    // 面板折叠在边缘或页面不可见时直接早退，跳过每批 mutation 的 isIgnoredMutation 遍历
    if (!isPanelVisible() || document.hidden) {
      return
    }
    if (timerSlot.timer !== null) return
    if (mutations.every((mutation) => isIgnoredMutation(mutation, ignoredSelector))) {
      return
    }

    const syncDelay = isSiteGenerating()
      ? OUTLINE_SCROLL_SYNC_GENERATING_DELAY_MS
      : OUTLINE_SCROLL_SYNC_IDLE_DELAY_MS
    timerSlot.timer = setTimeout(() => {
      timerSlot.timer = null
      if (!isPanelVisible() || document.hidden) return
      onSync()
    }, syncDelay)
  })

  observer.observe(root, { childList: true, subtree: true, characterData: true })

  return {
    disconnect: () => {
      observer.disconnect()
      if (timerSlot.timer !== null) {
        clearTimeout(timerSlot.timer)
        timerSlot.timer = null
      }
    },
  }
}

type OutlineScrollBlock = "start" | "center" | "end" | "nearest"

export interface OutlineVisibilityHighlightSyncParams {
  followMode: string
  isPanelVisible: boolean
  isDocumentHidden: boolean
  activeNode: OutlineNode | null
  activeIndex: number | null
  visibleHighlightIndex: number | null
  isUserScrollingOutline: boolean
  isCurrentVisibilityNode: (node: OutlineNode | null) => boolean
  hasPositionlessOutlineNodes: () => boolean
  getScrollContainer: () => HTMLElement | null
  findMountedActiveNode: (container: HTMLElement) => OutlineNode | null
  holdsVirtualHighlight: () => boolean
  isOutlineNavigationActive?: () => boolean
  findRetainedOutlineNode: (previous: OutlineNode | null) => OutlineNode | null
  getVisibleHeadingHighlightIndex: (node: OutlineNode | null) => number | null
  getVisibleHighlightIndex: (idx: number | null) => number | null
  updateActiveIndex: (idx: number | null, node?: OutlineNode | null) => void
  updateVisibleHighlightIndex: (idx: number | null) => void
  scrollOutlineNodeIntoView: (nodeIndex: number, block?: OutlineScrollBlock) => boolean
}

/**
 * 大纲可见性/树重建后的高亮同步：
 * - 仅对 followMode === "current" 的 DOM 坐标测量分支做可见性门控，避免折叠/后台期间触发 getClientRects 重排；
 * - 纯内存 Map 映射（manual/latest 或当前有效节点）始终即时执行，不被可见性门控误拦；
 * - 恢复可见时对虚拟滚动站点（holdsVirtualHighlight）按稳定 id 找回重建后节点完成自愈。
 */
export function syncOutlineVisibilityHighlight(params: OutlineVisibilityHighlightSyncParams): void {
  const {
    followMode,
    isPanelVisible,
    isDocumentHidden,
    activeNode,
    activeIndex,
    visibleHighlightIndex,
    isUserScrollingOutline,
    isCurrentVisibilityNode,
    hasPositionlessOutlineNodes,
    getScrollContainer,
    findMountedActiveNode,
    holdsVirtualHighlight,
    findRetainedOutlineNode,
    getVisibleHeadingHighlightIndex,
    getVisibleHighlightIndex,
    updateActiveIndex,
    updateVisibleHighlightIndex,
    scrollOutlineNodeIntoView,
  } = params

  const nodeIsCurrent = activeNode !== null && isCurrentVisibilityNode(activeNode)
  const hasPositionless = hasPositionlessOutlineNodes()

  // 树重建后旧节点对象与 index 一并失效（AI 回复标题并入会让同一 index
  // 指向完全不同的条目，而根节点数不变不会触发滚动同步重跑）：跟随模式下
  // 按页面当前阅读位置重算高亮，不能沿用旧 index，否则高亮停在错位条目上。
  // 虚拟滚动回填场景节点对象按 index 复用（回填条目换成同 index 的挂载条目），
  // 对象仍“有效”但高亮停在旧位置；且跳转换挂载的瞬时窗口内滚动间谍可能
  // 已把高亮清成 null——这两种情况都按页面位置重算自愈。
  // 普通站点 hasPositionlessOutlineNodes 恒为 false，行为不变
  if (
    followMode === "current" &&
    !params.isOutlineNavigationActive?.() &&
    (activeIndex !== null || hasPositionless) &&
    (!nodeIsCurrent || hasPositionless)
  ) {
    if (!isPanelVisible || isDocumentHidden) {
      // 隐藏态跳过 DOM 坐标测量，但对仍属于当前树的节点先同步纯内存可见祖先映射，
      // 防止后台折叠层级后切回前台停留在无标题区时高亮错位。
      if (nodeIsCurrent && activeNode) {
        updateVisibleHighlightIndex(getVisibleHeadingHighlightIndex(activeNode))
      }
      return
    }
    const container = getScrollContainer()
    const freshActive = container ? findMountedActiveNode(container) : null
    if (!freshActive && holdsVirtualHighlight()) {
      const retained = findRetainedOutlineNode(activeNode)
      if (retained) {
        const retainedVisible = getVisibleHeadingHighlightIndex(retained)
        const retainedChanged = retainedVisible !== visibleHighlightIndex
        updateActiveIndex(retained.index, retained)
        updateVisibleHighlightIndex(retainedVisible)
        if (retainedChanged && retainedVisible !== null && !isUserScrollingOutline) {
          scrollOutlineNodeIntoView(retainedVisible, "center")
        }
      } else {
        updateActiveIndex(null, null)
        updateVisibleHighlightIndex(null)
      }
      return
    }
    const freshVisible = getVisibleHeadingHighlightIndex(freshActive)
    const visibleChanged = freshVisible !== visibleHighlightIndex
    updateActiveIndex(freshActive?.index ?? null, freshActive)
    updateVisibleHighlightIndex(freshVisible)
    if (visibleChanged && freshVisible !== null && !isUserScrollingOutline) {
      scrollOutlineNodeIntoView(freshVisible, "center")
    }
    return
  }

  if (nodeIsCurrent && activeNode) {
    updateVisibleHighlightIndex(getVisibleHeadingHighlightIndex(activeNode))
    return
  }

  updateVisibleHighlightIndex(getVisibleHighlightIndex(activeIndex))
}

export interface VirtualScrollSyncHighlightParams {
  currentActiveNode: OutlineNode | null
  visibleHighlightIndex: number | null
  isUserScrollingOutline: boolean
  isCurrentVisibilityNode: (node: OutlineNode | null) => boolean
  findRetainedOutlineNode: (previous: OutlineNode | null) => OutlineNode | null
  getVisibleHeadingHighlightIndex: (node: OutlineNode | null) => number | null
  updateActiveIndex: (idx: number | null, node?: OutlineNode | null) => void
  updateVisibleHighlightIndex: (idx: number | null) => void
  scheduleOutlineAutoScroll: (visibleIdx: number) => void
  cancelOutlineAutoScroll: () => void
}

/**
 * 虚拟滚动站点在当前视口无挂载标题时的保留高亮自愈：
 * - 节点因后台树重建失效时，按稳定 id 找回新树节点并同步可见高亮；
 * - 节点仍有效但折叠/层级变化导致可见祖先索引漂移时，同步更新 visibleHighlightIndex。
 */
export function reconcileVirtualScrollSyncHighlight(
  params: VirtualScrollSyncHighlightParams,
): void {
  const {
    currentActiveNode,
    visibleHighlightIndex,
    isUserScrollingOutline,
    isCurrentVisibilityNode,
    findRetainedOutlineNode,
    getVisibleHeadingHighlightIndex,
    updateActiveIndex,
    updateVisibleHighlightIndex,
    scheduleOutlineAutoScroll,
    cancelOutlineAutoScroll,
  } = params

  if (!currentActiveNode) return

  if (!isCurrentVisibilityNode(currentActiveNode)) {
    const retained = findRetainedOutlineNode(currentActiveNode)
    if (retained) {
      const retainedVisible = getVisibleHeadingHighlightIndex(retained)
      const retainedChanged = retainedVisible !== visibleHighlightIndex
      updateActiveIndex(retained.index, retained)
      updateVisibleHighlightIndex(retainedVisible)
      if (retainedVisible === null) {
        cancelOutlineAutoScroll()
      } else if (retainedChanged && !isUserScrollingOutline) {
        scheduleOutlineAutoScroll(retainedVisible)
      }
    } else {
      updateActiveIndex(null, null)
      updateVisibleHighlightIndex(null)
      cancelOutlineAutoScroll()
    }
    return
  }

  const nextVisible = getVisibleHeadingHighlightIndex(currentActiveNode)
  if (nextVisible !== visibleHighlightIndex) {
    updateVisibleHighlightIndex(nextVisible)
    if (nextVisible === null) {
      cancelOutlineAutoScroll()
    } else if (!isUserScrollingOutline) {
      scheduleOutlineAutoScroll(nextVisible)
    }
  }
}

type OutlineScrollSnapshot = {
  scrollTop: number
  viewportHeight: number
  scrollState: "top" | "bottom"
  rangeStart: number
  rangeEnd: number
}

interface VisibleOutlineItem {
  node: OutlineNode
  depth: number
}

interface OutlineVirtualMetrics {
  rowOffsets: number[]
  rowHeights: number[]
  totalHeight: number
  itemIndexByNodeIndex: Map<number, number>
}

const flattenVisibleOutlineTree = (
  tree: OutlineNode[],
  visibleMap: Record<number, boolean>,
): VisibleOutlineItem[] => {
  const items: VisibleOutlineItem[] = []

  const traverse = (nodes: OutlineNode[], depth: number) => {
    for (const node of nodes) {
      if (!(visibleMap[node.index] ?? true)) continue

      items.push({ node, depth })

      if (node.children.length > 0) {
        traverse(node.children, depth + 1)
      }
    }
  }

  traverse(tree, 0)
  return items
}

const getOutlineVirtualRowSpacing = (item: VisibleOutlineItem, rowIndex: number) => {
  if (item.node.isUserQuery) {
    return {
      top: rowIndex === 0 ? 0 : OUTLINE_USER_QUERY_TOP_GAP,
      bottom: OUTLINE_USER_QUERY_BOTTOM_GAP,
    }
  }

  return { top: 0, bottom: OUTLINE_ROW_GAP }
}

const buildOutlineVirtualMetrics = (items: VisibleOutlineItem[]): OutlineVirtualMetrics => {
  const rowOffsets: number[] = []
  const rowHeights: number[] = []
  const itemIndexByNodeIndex = new Map<number, number>()
  let totalHeight = 0

  items.forEach((item, index) => {
    const spacing = getOutlineVirtualRowSpacing(item, index)
    const rowHeight = OUTLINE_ITEM_HEIGHT + spacing.top + spacing.bottom

    rowOffsets.push(totalHeight)
    rowHeights.push(rowHeight)
    itemIndexByNodeIndex.set(item.node.index, index)
    totalHeight += rowHeight
  })

  return {
    rowOffsets,
    rowHeights,
    totalHeight,
    itemIndexByNodeIndex,
  }
}

const findOutlineRowAtOffset = (rowOffsets: number[], offset: number): number => {
  if (rowOffsets.length === 0) return 0

  let low = 0
  let high = rowOffsets.length - 1
  let result = 0

  while (low <= high) {
    const mid = Math.floor((low + high) / 2)
    if (rowOffsets[mid] <= offset) {
      result = mid
      low = mid + 1
    } else {
      high = mid - 1
    }
  }

  return result
}

const getOutlineVirtualRange = (
  metrics: OutlineVirtualMetrics,
  scrollTop: number,
  viewportHeight: number,
) => {
  const itemCount = metrics.rowOffsets.length
  if (itemCount === 0) return { start: 0, end: 0 }

  const effectiveViewportHeight = Math.max(viewportHeight, OUTLINE_FALLBACK_VIEWPORT_HEIGHT)
  const startIndex = findOutlineRowAtOffset(metrics.rowOffsets, Math.max(0, scrollTop))
  const viewportBottom = scrollTop + effectiveViewportHeight
  let endIndex = startIndex

  while (endIndex < itemCount && metrics.rowOffsets[endIndex] < viewportBottom) {
    endIndex += 1
  }

  return {
    start: Math.max(0, startIndex - OUTLINE_VIRTUAL_OVERSCAN),
    end: Math.min(itemCount, endIndex + OUTLINE_VIRTUAL_OVERSCAN),
  }
}

const isOutlineVirtualHeightDebugEnabled = (): boolean => {
  if (typeof document !== "undefined") {
    const value = document.documentElement.dataset.ophelDebugOutlineVirtualHeights
    if (value === "true" || value === "1") return true
  }

  try {
    return (
      typeof window !== "undefined" &&
      window.localStorage?.getItem("ophel.debugOutlineVirtualHeights") === "1"
    )
  } catch {
    return false
  }
}

// 单行大纲节点视图。树形可见性由上层 flattenVisibleOutlineTree 统一处理。
const OutlineNodeView: React.FC<{
  node: OutlineNode
  onToggle: (node: OutlineNode) => void
  onClick: (node: OutlineNode) => void
  onToggleBookmark: (e: React.MouseEvent, node: OutlineNode) => void
  setItemRef: (index: number, el: HTMLElement | null) => void
  searchQuery: string
  extractUserQueryText?: (element: Element) => string // Used for full text extraction
  tabIndex: number
  positionInSet: number
  setSize: number
  onFocusNode: (index: number) => void
  onKeyboardNavigate: (index: number, key: "ArrowUp" | "ArrowDown" | "Home" | "End") => void
}> = ({
  node,
  onToggle,
  onClick,
  onToggleBookmark,
  setItemRef,
  searchQuery,
  extractUserQueryText,
  tabIndex,
  positionInSet,
  setSize,
  onFocusNode,
  onKeyboardNavigate,
}) => {
  const hasChildren = node.children && node.children.length > 0
  // 只要有子节点就显示箭头，允许手动展开查看不匹配的子节点
  const isExpanded = hasChildren && !node.collapsed

  // ===== 展示文本（仅展示层清洗，node.text 始终保留原文供复制/书签/跳转匹配使用）=====
  const cleanUserQueryTitles = useSettingsStore(
    (s) => s.settings.content?.userQueryMarkdown ?? true,
  )
  const displayText = useMemo(
    () => (node.isUserQuery && cleanUserQueryTitles ? cleanOutlineTitle(node.text) : node.text),
    [node.isUserQuery, node.text, cleanUserQueryTitles],
  )

  // ===== 复制处理 (阻止冒泡) =====
  const [copySuccess, setCopySuccess] = useState(false)

  const handleCopy = async (e: React.MouseEvent) => {
    e.stopPropagation()
    e.preventDefault()

    // 智能获取文本
    let textToCopy = node.text

    // 尝试从 DOM 获取完整文本
    if (node.element && node.element.isConnected) {
      if (node.isUserQuery && extractUserQueryText) {
        // 用户提问：使用专门提取逻辑 (处理 <br> 等)
        const fullText = extractUserQueryText(node.element)
        if (fullText) textToCopy = fullText
      } else {
        // 普通标题：直接取 textContent
        const fullText = node.element.textContent
        if (fullText) textToCopy = fullText.trim()
      }
    }

    try {
      // 优先使用 Clipboard API
      await navigator.clipboard.writeText(textToCopy)
      setCopySuccess(true)
      setTimeout(() => setCopySuccess(false), 1500)
    } catch (err) {
      console.error("[OutlineTab] Clipboard API failed, trying fallback:", err)
      // 备用方案：使用 execCommand
      try {
        const textArea = document.createElement("textarea")
        textArea.value = textToCopy
        textArea.style.position = "fixed"
        textArea.style.left = "-9999px"
        document.body.appendChild(textArea)
        textArea.select()
        document.execCommand("copy")
        document.body.removeChild(textArea)
        setCopySuccess(true)
        setTimeout(() => setCopySuccess(false), 1500)
      } catch (fallbackErr) {
        console.error("[OutlineTab] Fallback copy also failed:", fallbackErr)
      }
    }
  }

  // ===== 状态控制：鼠标悬停在操作按钮时不显示主 Tooltip =====
  const [isHoveringAction, setIsHoveringAction] = useState(false)
  const handleItemRef = useCallback(
    (el: HTMLDivElement | null) => {
      setItemRef(node.index, el)
    },
    [setItemRef, node.index],
  )

  // ===== CSS 类名 =====
  const itemClassName = [
    "outline-item",
    `outline-level-${node.relativeLevel}`,
    node.isUserQuery ? "user-query-node" : "",
    node.isGhost ? "ghost-node" : "", // Add ghost styling class
  ]
    .filter(Boolean)
    .join(" ")

  // ===== 搜索高亮处理 =====
  const renderTextWithHighlight = () => {
    if (searchQuery && node.isMatch) {
      try {
        const escapedQuery = searchQuery.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
        const regex = new RegExp(`(${escapedQuery})`, "gi")
        const parts = displayText.split(regex)
        return (
          <>
            {parts.map((part, i) =>
              part.toLowerCase() === searchQuery.toLowerCase() ? (
                <mark
                  key={i}
                  style={{
                    backgroundColor: "var(--gh-search-highlight-bg)",
                    color: "inherit",
                    padding: 0,
                    borderRadius: "2px",
                  }}>
                  {part}
                </mark>
              ) : (
                part
              ),
            )}
          </>
        )
      } catch {
        return displayText
      }
    }
    return displayText
  }

  return (
    // 开启字数统计时 tooltip 带有字数增量信息，不做截断门控
    <Tooltip
      content={
        node.wordCount && node.wordCount > 0 ? (
          <div>
            {displayText}
            <div style={{ fontSize: "12px", opacity: 0.8, marginTop: "2px" }}>
              ({formatWordCount(node.wordCount, getCurrentLang())} {t("words")})
            </div>
          </div>
        ) : (
          displayText
        )
      }
      disabled={isHoveringAction}
      triggerStyle={{ width: "100%", display: "block" }}
      showOnlyWhenTruncated={!(node.wordCount && node.wordCount > 0)}
      delay={500}>
      <div
        className={itemClassName}
        role="treeitem"
        tabIndex={tabIndex}
        aria-level={Math.max(1, node.relativeLevel + 1)}
        aria-expanded={hasChildren ? isExpanded : undefined}
        aria-posinset={positionInSet}
        aria-setsize={setSize}
        data-index={node.index}
        data-level={node.relativeLevel}
        ref={handleItemRef}
        onClick={() => onClick(node)}
        onFocus={() => onFocusNode(node.index)}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget) return
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault()
            onClick(node)
          } else if (e.key === "ArrowRight" && hasChildren && !isExpanded) {
            e.preventDefault()
            onToggle(node)
          } else if (e.key === "ArrowLeft" && hasChildren && isExpanded) {
            e.preventDefault()
            onToggle(node)
          } else if (
            e.key === "ArrowDown" ||
            e.key === "ArrowUp" ||
            e.key === "Home" ||
            e.key === "End"
          ) {
            e.preventDefault()
            onKeyboardNavigate(node.index, e.key)
          }
        }}>
        {/* 折叠箭头 - 使用 hasChildren 显示箭头，允许手动展开 */}
        <span
          className={`outline-item-toggle ${hasChildren ? (isExpanded ? "expanded" : "") : "invisible"}`}
          aria-hidden="true"
          onClick={(e) => {
            if (hasChildren) {
              e.stopPropagation()
              onToggle(node)
            }
          }}>
          <ChevronDownIcon size={16} style={{ transform: "rotate(-90deg)" }} />
        </span>

        {/* 用户提问: 徽章 (图标+角标数字) */}
        {node.isUserQuery && (
          <span className="user-query-badge">
            <span className="user-query-badge-icon">💬</span>
            <span className="user-query-badge-number">{node.queryIndex}</span>
          </span>
        )}

        {/* 文字 (带搜索高亮) */}
        <span className={`outline-item-text ${node.isGhost ? "ghost-text" : ""}`}>
          {renderTextWithHighlight()}
        </span>

        {/* Bookmark Button (Hover or Bookmarked) */}
        <span className={`outline-item-bookmark-wrapper ${node.isBookmarked ? "active" : ""}`}>
          <Tooltip content={node.isBookmarked ? t("removeBookmark") : t("addBookmark")}>
            <button
              type="button"
              className={`outline-item-bookmark-btn ${node.isBookmarked ? "active" : ""}`}
              aria-label={node.isBookmarked ? t("removeBookmark") : t("addBookmark")}
              aria-pressed={Boolean(node.isBookmarked)}
              onClick={(e) => onToggleBookmark(e, node)}
              onMouseEnter={() => setIsHoveringAction(true)}
              onMouseLeave={() => setIsHoveringAction(false)}>
              <StarIcon
                size={14}
                filled={node.isBookmarked}
                color={node.isBookmarked ? "#f59e0b" : "currentColor"}
              />
            </button>
          </Tooltip>
        </span>

        {/* 复制按钮 (所有节点显示) */}
        <Tooltip content={t("copy")} triggerClassName="outline-item-copy-anchor">
          <button
            type="button"
            className="outline-item-copy-btn"
            aria-label={t("copy")}
            onClick={handleCopy}
            onMouseEnter={() => setIsHoveringAction(true)}
            onMouseLeave={() => setIsHoveringAction(false)}>
            {copySuccess ? (
              // 成功对号图标
              <CheckIcon size={14} color="#10b981" />
            ) : (
              // 复制图标
              <CopyIcon size={14} />
            )}
          </button>
        </Tooltip>
      </div>
    </Tooltip>
  )
}

const VirtualizedOutlineTree: React.FC<{
  items: VisibleOutlineItem[]
  metrics: OutlineVirtualMetrics
  scrollTop: number
  viewportHeight: number
  onToggle: (node: OutlineNode) => void
  onClick: (node: OutlineNode) => void
  onToggleBookmark: (e: React.MouseEvent, node: OutlineNode) => void
  setItemRef: (index: number, el: HTMLElement | null) => void
  searchQuery: string
  extractUserQueryText?: (element: Element) => string
  focusedNodeIndex: number | null
  onFocusNode: (index: number) => void
  onKeyboardNavigate: (index: number, key: "ArrowUp" | "ArrowDown" | "Home" | "End") => void
}> = ({
  items,
  metrics,
  scrollTop,
  viewportHeight,
  onToggle,
  onClick,
  onToggleBookmark,
  setItemRef,
  searchQuery,
  extractUserQueryText,
  focusedNodeIndex,
  onFocusNode,
  onKeyboardNavigate,
}) => {
  const virtualListRef = useRef<HTMLDivElement>(null)
  const warnedHeightDriftKeysRef = useRef<Set<string>>(new Set())
  const range = getOutlineVirtualRange(metrics, scrollTop, viewportHeight)
  const renderedItems = items.slice(range.start, range.end)
  // Roving tabindex：仅当前聚焦项（或聚焦项被裁剪时的首个渲染项）进入 Tab 序列，
  // 避免长对话中每行都成为 Tab 停靠点
  const renderedHasFocusTarget = renderedItems.some((item) => item.node.index === focusedNodeIndex)
  const virtualListStyle = {
    "--gh-outline-item-height": `${OUTLINE_ITEM_HEIGHT}px`,
    height: metrics.totalHeight,
    position: "relative",
  } as React.CSSProperties

  useEffect(() => {
    if (!isOutlineVirtualHeightDebugEnabled()) return

    const root = virtualListRef.current
    if (!root) return

    const frame = window.requestAnimationFrame(() => {
      root.querySelectorAll<HTMLElement>(".outline-virtual-row").forEach((row) => {
        const item = row.querySelector<HTMLElement>(".outline-item")
        if (!item) return

        const nodeIndex = item.dataset.index || "unknown"
        const itemHeight = item.getBoundingClientRect().height
        const rowHeight = row.getBoundingClientRect().height
        const expectedRowHeight = Number(row.dataset.expectedRowHeight || OUTLINE_ITEM_HEIGHT)
        const itemOverflow = item.scrollHeight - item.clientHeight
        const itemDrift = Math.abs(itemHeight - OUTLINE_ITEM_HEIGHT)
        const rowDrift = Math.abs(rowHeight - expectedRowHeight)

        if (
          itemDrift <= OUTLINE_HEIGHT_DRIFT_TOLERANCE &&
          rowDrift <= OUTLINE_HEIGHT_DRIFT_TOLERANCE &&
          itemOverflow <= OUTLINE_HEIGHT_DRIFT_TOLERANCE
        ) {
          return
        }

        const warningKey = [
          nodeIndex,
          itemHeight.toFixed(2),
          rowHeight.toFixed(2),
          expectedRowHeight,
          itemOverflow,
        ].join(":")
        if (warnedHeightDriftKeysRef.current.has(warningKey)) return
        warnedHeightDriftKeysRef.current.add(warningKey)

        console.debug("[OutlineTab] Virtual outline row height drift", {
          nodeIndex,
          nodeKind: row.dataset.nodeKind,
          itemHeight,
          expectedItemHeight: OUTLINE_ITEM_HEIGHT,
          rowHeight,
          expectedRowHeight,
          itemOverflow,
        })
      })
    })

    return () => window.cancelAnimationFrame(frame)
  }, [range.start, range.end, metrics.totalHeight])

  return (
    <div
      ref={virtualListRef}
      role="tree"
      aria-label={t("tabOutline")}
      className="outline-list outline-list-virtual"
      style={virtualListStyle}>
      {renderedItems.map((item, offset) => {
        const rowIndex = range.start + offset
        const spacing = getOutlineVirtualRowSpacing(item, rowIndex)
        const isRovingTarget =
          item.node.index === focusedNodeIndex || (!renderedHasFocusTarget && offset === 0)

        return (
          <div
            key={item.node.index}
            className="outline-virtual-row"
            data-depth={item.depth}
            data-node-kind={item.node.isUserQuery ? "user-query" : "heading"}
            data-expected-row-height={metrics.rowHeights[rowIndex]}
            style={{
              position: "absolute",
              top: metrics.rowOffsets[rowIndex],
              left: 0,
              right: 0,
              height: metrics.rowHeights[rowIndex],
              paddingTop: spacing.top,
              paddingBottom: spacing.bottom,
              boxSizing: "border-box",
            }}>
            <OutlineNodeView
              node={item.node}
              onToggle={onToggle}
              onClick={onClick}
              onToggleBookmark={onToggleBookmark}
              setItemRef={setItemRef}
              searchQuery={searchQuery}
              extractUserQueryText={extractUserQueryText}
              tabIndex={isRovingTarget ? 0 : -1}
              positionInSet={rowIndex + 1}
              setSize={items.length}
              onFocusNode={onFocusNode}
              onKeyboardNavigate={onKeyboardNavigate}
            />
          </div>
        )
      })}
    </div>
  )
}

const OutlineTabComponent: React.FC<OutlineTabProps> = ({
  manager,
  conversationManager,
  onJumpBefore,
  onJumped,
  isPanelVisible = true,
  showUserQueryToggle = true,
  allowConversationExport = true,
  allowBookmarks = true,
}) => {
  const isPanelVisibleRef = useRef(isPanelVisible)
  isPanelVisibleRef.current = isPanelVisible
  const hasMountedVisibilityRef = useRef(false)
  const triggerScrollSyncRef = useRef<(() => void) | null>(null)
  const ensureScrollContainerBoundRef = useRef<((forceCheck?: boolean) => void) | null>(null)
  const triggerLocateCurrentRef = useRef<(() => void) | null>(null)
  // 细粒度订阅所需设置，避免无关设置变更（如面板宽度/主题/其他功能开关）触发整个大纲重渲染
  const outlineFollowMode = useSettingsStore(
    (s) => s.settings?.features?.outline?.followMode || "current",
  )
  const panelBookmarkMode = useSettingsStore(
    (s) => s.settings?.features?.outline?.panelBookmarkMode || "always",
  )
  const language = useSettingsStore((s) => s.settings?.language)
  const keybindingsSignature = useSettingsStore((s) =>
    JSON.stringify(s.settings?.shortcuts?.keybindings ?? null),
  )
  const isMac = React.useMemo(() => isMacOS(), [])
  const shortcutNotSetLabel = t("shortcutNotSet")

  // 当前版本更新日志未读时，在主空态显示更新横幅
  const hasUnseenReleaseNotes = useHasUnseenReleaseNotes()

  // 导出按钮流光引导：仅在用户从未触发过导出时展示
  const exportDiscovered = useExportDiscovered()

  const openReleaseNotesFromBanner = useCallback(() => {
    window.dispatchEvent(new CustomEvent("ophel:openReleaseNotes"))
  }, [])

  const isTouchInput = useMediaQuery(TOUCH_INPUT_MEDIA_QUERY)
  const structuredTips = React.useMemo(() => {
    void language
    void keybindingsSignature
    const keybindings = useSettingsStore.getState().settings?.shortcuts?.keybindings
    return buildStructuredTips(keybindings, isMac, shortcutNotSetLabel, {
      includeKeyboardTips: !isTouchInput,
    })
  }, [keybindingsSignature, language, isMac, isTouchInput, shortcutNotSetLabel])

  // Initialize state from manager to prevent flicker
  const initialState = manager.getState()

  const [tree, setTree] = useState<OutlineNode[]>(initialState.tree)
  const [searchQuery, setSearchQuery] = useState(manager.getSearchQuery())
  const [isAllExpanded, setIsAllExpanded] = useState(initialState.isAllExpanded)
  const [showUserQueries, setShowUserQueries] = useState(initialState.includeUserQueries)
  const [scrollState, setScrollState] = useState<"top" | "bottom">("bottom")
  const [expandLevel, setExpandLevel] = useState(initialState.expandLevel ?? 6)
  const [levelCounts, setLevelCounts] = useState<Record<number, number>>(initialState.levelCounts)
  const [displayLevel, setDisplayLevel] = useState(initialState.displayLevel)
  const [minRelativeLevel, setMinRelativeLevel] = useState(initialState.minRelativeLevel)
  const [searchLevelManual, setSearchLevelManual] = useState(initialState.searchLevelManual)
  const [matchCount, setMatchCount] = useState(initialState.matchCount)
  const [bookmarkMode, setBookmarkMode] = useState(initialState.bookmarkMode)
  const [outlineSources, setOutlineSources] = useState<OutlineSource[]>(initialState.sources)
  const [activeSourceId, setActiveSourceId] = useState(initialState.activeSourceId)
  const navigationScopeKey = manager.getNavigationContext()?.key ?? activeSourceId
  const [isCopyingFullOutline, setIsCopyingFullOutline] = useState(false)
  const [outlineScrollTop, setOutlineScrollTop] = useState(0)
  const [outlineViewportHeight, setOutlineViewportHeight] = useState(0)

  const listRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const prevTreeLengthRef = useRef<number>(0) // 用 ref 追踪上一次树长度
  const shouldScrollToBottomRef = useRef<boolean>(false) // 标记是否需要滚动
  const activeIndexRef = useRef<number | null>(null)
  const activeNodeRef = useRef<OutlineNode | null>(null)
  const visibleHighlightRef = useRef<number | null>(null)
  const itemRefMap = useRef<Map<number, HTMLElement>>(new Map())
  const virtualMetricsRef = useRef<OutlineVirtualMetrics>({
    rowOffsets: [],
    rowHeights: [],
    totalHeight: 0,
    itemIndexByNodeIndex: new Map(),
  })
  const jumpRequestIdRef = useRef(0)
  const activeLocateHighlightRef = useRef<{
    index: number
    requestId: number
    timer: ReturnType<typeof setTimeout>
  } | null>(null)
  const pendingLocateHighlightRef = useRef<{
    index: number
    requestId: number
  } | null>(null)
  const locateHighlightRequestIdRef = useRef(0)
  const locateRetryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const userScrollingOutlineRef = useRef(false)
  const userScrollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const outlineScrollFrameRef = useRef<number | null>(null)
  const outlineScrollSnapshotRef = useRef<OutlineScrollSnapshot>({
    scrollTop: 0,
    viewportHeight: 0,
    scrollState: "bottom",
    rangeStart: 0,
    rangeEnd: 0,
  })
  const visibilityMapsRef = useRef<{
    parentMap: Record<number, number | null>
    parentNodeMap: WeakMap<OutlineNode, OutlineNode | null>
    visibleMap: Record<number, boolean>
    visibleNodeSet: WeakSet<OutlineNode>
    hasData: boolean
  }>({
    parentMap: {},
    parentNodeMap: new WeakMap<OutlineNode, OutlineNode | null>(),
    visibleMap: {},
    visibleNodeSet: new WeakSet<OutlineNode>(),
    hasData: false,
  })

  // Tab 激活状态管理：跟随面板可见性启停；从折叠态滑出恢复可见时先同步刷新大纲再同步滚动高亮，
  // 若折叠态或未挂载期间按下了 Alt+L（待定位标记仍保留），在此统一消费并执行定位。
  useEffect(() => {
    const isInitialMount = !hasMountedVisibilityRef.current
    hasMountedVisibilityRef.current = true
    manager.setActive(isPanelVisible)
    let locateTimer: ReturnType<typeof setTimeout> | null = null
    if (isPanelVisible) {
      triggerScrollSyncRef.current?.()
      if (window.__ophelPendingLocateOutline) {
        window.__ophelPendingLocateOutline = false
        // 首次挂载等待 100ms 确保虚拟列表完成测高，从边缘折叠恢复可见则立即在下一拍定位
        locateTimer = setTimeout(
          () => {
            triggerLocateCurrentRef.current?.()
          },
          isInitialMount ? 100 : 0,
        )
      }
    }
    return () => {
      if (locateTimer) clearTimeout(locateTimer)
      manager.setActive(false)
    }
  }, [manager, isPanelVisible])

  // 监听并执行搜索聚焦
  useEffect(() => {
    const handleSearchOutline = () => {
      if (inputRef.current) {
        inputRef.current.focus()
        inputRef.current.select()
      }
    }

    window.addEventListener("ophel:searchOutline", handleSearchOutline)

    // 检查是否有待处理的搜索请求
    if (window.__ophelPendingSearchOutline) {
      window.__ophelPendingSearchOutline = false
      // 延迟确保渲染完成
      setTimeout(handleSearchOutline, 100)
    }

    return () => {
      window.removeEventListener("ophel:searchOutline", handleSearchOutline)
    }
  }, [])

  // 订阅 Manager 更新
  useEffect(() => {
    const update = () => {
      const state = manager.getState()

      const newTotalNodes = countOutlineNodes(state.tree)
      const prevTotalNodes = prevTreeLengthRef.current

      // 根据 followMode 决定是否自动滚动
      // followMode === 'latest'：自动滚动到最新消息
      // followMode === 'current' 或 'manual'：不自动滚动
      const followMode = outlineFollowMode

      if (followMode === "latest" && newTotalNodes > prevTotalNodes) {
        // 跟随最新消息模式：有新节点就滚动
        shouldScrollToBottomRef.current = true
      }

      setTree([...state.tree])
      setSearchQuery(manager.getSearchQuery())

      setIsAllExpanded(state.isAllExpanded)
      setExpandLevel(state.expandLevel ?? 6)
      setLevelCounts(state.levelCounts || {})
      setShowUserQueries(state.includeUserQueries)
      // New state sync
      setDisplayLevel(state.displayLevel)
      setMinRelativeLevel(state.minRelativeLevel)
      setSearchLevelManual(state.searchLevelManual)
      setMatchCount(state.matchCount)
      setBookmarkMode(state.bookmarkMode)
      setOutlineSources(state.sources)
      setActiveSourceId(state.activeSourceId)

      // 更新 ref 以供下次比较（现在是总节点数）
      const treeCountChanged = newTotalNodes !== prevTotalNodes
      prevTreeLengthRef.current = newTotalNodes
      // 仅在条目数变化时复核容器更换，避免搜索输入、展开/折叠节点等纯面板交互触发全页容器查询
      if (treeCountChanged) {
        ensureScrollContainerBoundRef.current?.(true)
      }
    }
    update() // 初始加载
    return manager.subscribe(update)
  }, [manager, outlineFollowMode]) // 添加 followMode 依赖

  // 智能滚动：在 tree 渲染完成后执行滚动
  useEffect(() => {
    if (shouldScrollToBottomRef.current && listRef.current) {
      const listEl = listRef.current
      // 使用 requestAnimationFrame 确保 DOM 完全渲染
      requestAnimationFrame(() => {
        listEl.scrollTo({ top: listEl.scrollHeight, behavior: "smooth" })
      })
      shouldScrollToBottomRef.current = false
    }
  }, [tree]) // 依赖 tree，当 tree 变化（渲染完成）后执行

  const syncOutlineScrollState = useCallback((force = false) => {
    const el = listRef.current
    if (!el) return

    const scrollTop = el.scrollTop
    const viewportHeight = el.clientHeight
    const isAtBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 10
    const nextScrollState = isAtBottom ? "top" : "bottom"
    const nextRange = getOutlineVirtualRange(virtualMetricsRef.current, scrollTop, viewportHeight)
    const previous = outlineScrollSnapshotRef.current
    const rangeChanged =
      nextRange.start !== previous.rangeStart || nextRange.end !== previous.rangeEnd
    const viewportChanged = viewportHeight !== previous.viewportHeight
    const scrollStateChanged = nextScrollState !== previous.scrollState

    outlineScrollSnapshotRef.current = {
      scrollTop,
      viewportHeight,
      scrollState: nextScrollState,
      rangeStart: nextRange.start,
      rangeEnd: nextRange.end,
    }

    if (force || scrollStateChanged) {
      setScrollState(nextScrollState)
    }
    if (force || rangeChanged || viewportChanged) {
      setOutlineScrollTop(scrollTop)
      setOutlineViewportHeight(viewportHeight)
    }
  }, [])

  const scheduleOutlineScrollStateSync = useCallback(() => {
    if (outlineScrollFrameRef.current !== null) return

    outlineScrollFrameRef.current = requestAnimationFrame(() => {
      outlineScrollFrameRef.current = null
      syncOutlineScrollState()
    })
  }, [syncOutlineScrollState])

  const scrollOutlineNodeIntoView = useCallback(
    (
      nodeIndex: number,
      block: OutlineScrollBlock = "nearest",
      behavior: ScrollBehavior = "instant" as ScrollBehavior,
    ): boolean => {
      const el = listRef.current
      const metrics = virtualMetricsRef.current
      const rowIndex = metrics.itemIndexByNodeIndex.get(nodeIndex)

      if (!el || rowIndex === undefined) return false

      const rowTop = metrics.rowOffsets[rowIndex]
      const rowBottom = rowTop + metrics.rowHeights[rowIndex]
      const viewportTop = el.scrollTop
      const viewportBottom = viewportTop + el.clientHeight
      let nextTop = viewportTop

      if (block === "start") {
        nextTop = rowTop
      } else if (block === "center") {
        nextTop = rowTop - (el.clientHeight - metrics.rowHeights[rowIndex]) / 2
      } else if (block === "end") {
        nextTop = rowBottom - el.clientHeight
      } else if (rowTop < viewportTop) {
        nextTop = rowTop
      } else if (rowBottom > viewportBottom) {
        nextTop = rowBottom - el.clientHeight
      } else {
        syncOutlineScrollState(true)
        return true
      }

      const maxTop = Math.max(0, el.scrollHeight - el.clientHeight)
      const clampedTop = Math.max(0, Math.min(nextTop, maxTop))

      if (Math.abs(clampedTop - el.scrollTop) > 1) {
        el.scrollTo({ top: clampedTop, behavior })
        syncOutlineScrollState(true)
      }

      return true
    },
    [syncOutlineScrollState],
  )

  const removeOutlineItemClasses = useCallback((...classNames: string[]) => {
    if (classNames.length === 0) return

    const removeClasses = (item: Element) => {
      item.classList.remove(...classNames)
    }

    itemRefMap.current.forEach(removeClasses)
    const selector = classNames.map((className) => `.outline-item.${className}`).join(", ")
    listRef.current?.querySelectorAll(selector).forEach(removeClasses)
  }, [])

  const removeOutlineItemClass = useCallback(
    (className: string) => {
      removeOutlineItemClasses(className)
    },
    [removeOutlineItemClasses],
  )

  const applySingleSyncHighlight = useCallback((idx: number | null) => {
    const target = idx !== null ? itemRefMap.current.get(idx) || null : null
    itemRefMap.current.forEach((item) => {
      if (item !== target) item.classList.remove("sync-highlight", "sync-highlight-visible")
    })
    listRef.current
      ?.querySelectorAll(".outline-item.sync-highlight, .outline-item.sync-highlight-visible")
      .forEach((item) => {
        if (item !== target) item.classList.remove("sync-highlight", "sync-highlight-visible")
      })

    if (target) {
      target.classList.remove("sync-highlight-visible")
      target.classList.add("sync-highlight")
    }
  }, [])

  // 滚动同步高亮：直接操作 DOM class，不触发 React re-render
  const updateActiveIndex = useCallback((idx: number | null, node: OutlineNode | null = null) => {
    activeIndexRef.current = idx
    activeNodeRef.current = node
  }, [])

  const updateVisibleHighlightIndex = useCallback(
    (idx: number | null) => {
      applySingleSyncHighlight(idx)
      visibleHighlightRef.current = idx
    },
    [applySingleSyncHighlight],
  )

  const cancelLocateRetry = useCallback(() => {
    if (locateRetryTimerRef.current) {
      clearTimeout(locateRetryTimerRef.current)
      locateRetryTimerRef.current = null
    }
  }, [])

  // 用户手动滚动中止定位时，清理未激活的 pending 高亮与 forceVisible，
  // 避免目标行之后挂载时延迟触发高亮；已激活的高亮不受影响
  const abortPendingLocate = useCallback(() => {
    const pending = pendingLocateHighlightRef.current
    if (!pending) return
    if (activeLocateHighlightRef.current?.requestId === pending.requestId) return

    locateHighlightRequestIdRef.current += 1
    pendingLocateHighlightRef.current = null
    manager.clearForceVisible()
  }, [manager])

  const applyPendingLocateHighlight = useCallback(
    (index: number): boolean => {
      const pending = pendingLocateHighlightRef.current
      if (!pending || pending.index !== index) {
        return activeLocateHighlightRef.current?.index === index
      }

      if (activeLocateHighlightRef.current?.requestId === pending.requestId) {
        return true
      }

      const outlineItem = itemRefMap.current.get(index)
      if (!outlineItem) return false

      outlineItem.classList.add("highlight")
      const requestId = pending.requestId
      const timer = setTimeout(() => {
        removeOutlineItemClass("highlight")
        if (activeLocateHighlightRef.current?.requestId === requestId) {
          activeLocateHighlightRef.current = null
        }
        if (pendingLocateHighlightRef.current?.requestId === requestId) {
          pendingLocateHighlightRef.current = null
        }
        manager.clearForceVisible()
      }, OUTLINE_LOCATE_HIGHLIGHT_MS)

      activeLocateHighlightRef.current = { index, requestId, timer }
      return true
    },
    [manager, removeOutlineItemClass],
  )

  const setItemRef = useCallback(
    (index: number, el: HTMLElement | null) => {
      const map = itemRefMap.current
      if (el) {
        map.set(index, el)
        if (index !== visibleHighlightRef.current) {
          el.classList.remove("sync-highlight", "sync-highlight-visible")
        }
        // 树重建后 DOM 元素更新，重新应用当前高亮 class
        if (index === visibleHighlightRef.current) {
          applySingleSyncHighlight(index)
        }
        if (activeLocateHighlightRef.current?.index === index) {
          el.classList.add("highlight")
        } else if (pendingLocateHighlightRef.current?.index === index) {
          if (applyPendingLocateHighlight(index)) {
            cancelLocateRetry()
          }
        }
      } else {
        map.delete(index)
      }
    },
    [applyPendingLocateHighlight, applySingleSyncHighlight, cancelLocateRetry],
  )

  const clearLocateHighlight = useCallback(
    (options?: { clearForceVisible?: boolean }) => {
      locateHighlightRequestIdRef.current += 1
      pendingLocateHighlightRef.current = null
      cancelLocateRetry()

      const current = activeLocateHighlightRef.current
      if (current) {
        clearTimeout(current.timer)
        activeLocateHighlightRef.current = null
      }

      removeOutlineItemClass("highlight")

      if (options?.clearForceVisible) {
        manager.clearForceVisible()
      }
    },
    [cancelLocateRetry, manager, removeOutlineItemClass],
  )

  const getVisibleHighlightIndex = useCallback((idx: number | null): number | null => {
    if (idx === null) return null
    const { parentMap, visibleMap, hasData } = visibilityMapsRef.current
    if (!hasData) return idx
    let current: number | null | undefined = idx
    while (current !== null && current !== undefined) {
      if (visibleMap[current]) return current
      current = parentMap[current]
    }
    return null
  }, [])

  const getVisibleHeadingHighlightIndex = useCallback((node: OutlineNode | null): number | null => {
    if (!node) return null
    const { parentNodeMap, visibleNodeSet, hasData } = visibilityMapsRef.current
    if (!hasData) return node.index

    let current: OutlineNode | null | undefined = node
    while (current) {
      if (visibleNodeSet.has(current)) {
        return current.index
      }
      current = parentNodeMap.get(current)
    }

    return null
  }, [])

  const isCurrentVisibilityNode = useCallback((node: OutlineNode | null): boolean => {
    if (!node) return false
    const { parentNodeMap, hasData } = visibilityMapsRef.current
    return !hasData || parentNodeMap.has(node)
  }, [])

  const visibilityMaps = useMemo(
    () =>
      buildVisibilityMaps(
        tree,
        displayLevel,
        minRelativeLevel,
        searchQuery,
        searchLevelManual,
        bookmarkMode,
      ),
    [tree, displayLevel, minRelativeLevel, searchQuery, searchLevelManual, bookmarkMode],
  )

  const { parentMap, parentNodeMap, visibleMap, visibleNodeSet } = visibilityMaps
  const visibleItems = useMemo(
    () => flattenVisibleOutlineTree(tree, visibleMap),
    [tree, visibleMap],
  )
  const virtualMetrics = useMemo(() => buildOutlineVirtualMetrics(visibleItems), [visibleItems])

  // ===== 大纲树键盘导航（roving tabindex）=====
  // 树内仅聚焦项进入 Tab 序列；上下/Home/End 在可见项间移动焦点
  const [focusedNodeIndex, setFocusedNodeIndex] = useState<number | null>(null)
  const pendingFocusNodeRef = useRef<number | null>(null)

  const focusOutlineItemAt = useCallback(
    (position: number) => {
      const item = visibleItems[position]
      if (!item) return
      const el = itemRefMap.current.get(item.node.index)
      if (el) {
        el.focus()
        return
      }
      // 目标行被虚拟化裁剪：先滚动到对应行，渲染完成后由下方 effect 补焦点
      pendingFocusNodeRef.current = item.node.index
      listRef.current?.scrollTo({ top: virtualMetrics.rowOffsets[position] })
    },
    [visibleItems, virtualMetrics],
  )

  const handleTreeKeyboardNavigate = useCallback(
    (nodeIndex: number, key: "ArrowUp" | "ArrowDown" | "Home" | "End") => {
      const position = visibleItems.findIndex((item) => item.node.index === nodeIndex)
      if (position < 0) return
      let target = position
      if (key === "ArrowDown") target = Math.min(visibleItems.length - 1, position + 1)
      else if (key === "ArrowUp") target = Math.max(0, position - 1)
      else if (key === "Home") target = 0
      else if (key === "End") target = visibleItems.length - 1
      if (target === position) return
      focusOutlineItemAt(target)
    },
    [visibleItems, focusOutlineItemAt],
  )

  useEffect(() => {
    const pending = pendingFocusNodeRef.current
    if (pending == null) return
    const el = itemRefMap.current.get(pending)
    if (!el) return
    pendingFocusNodeRef.current = null
    el.focus()
  }, [outlineScrollTop, visibleItems])

  const outlineSourceOptions = useMemo(
    () => outlineSources.filter((source) => source.available),
    [outlineSources],
  )

  const hasVisibleNodes = useMemo(() => {
    const checkVisible = (nodes: OutlineNode[]): boolean => {
      for (const node of nodes) {
        if (visibleMap[node.index]) {
          return true
        }
        if (node.children && node.children.length > 0 && checkVisible(node.children)) {
          return true
        }
      }
      return false
    }

    return checkVisible(tree)
  }, [tree, visibleMap])

  visibilityMapsRef.current = {
    parentMap,
    parentNodeMap,
    visibleMap,
    visibleNodeSet,
    hasData: tree.length > 0,
  }
  virtualMetricsRef.current = virtualMetrics

  useEffect(() => {
    syncOutlineVisibilityHighlight({
      followMode: outlineFollowMode,
      isPanelVisible,
      isDocumentHidden: document.hidden,
      activeNode: activeNodeRef.current,
      activeIndex: activeIndexRef.current,
      visibleHighlightIndex: visibleHighlightRef.current,
      isUserScrollingOutline: userScrollingOutlineRef.current,
      isCurrentVisibilityNode,
      hasPositionlessOutlineNodes: () => manager.hasPositionlessOutlineNodes(),
      getScrollContainer: () => manager.getScrollContainer(),
      findMountedActiveNode: (container) => manager.findMountedActiveNode(container),
      holdsVirtualHighlight: () => manager.holdsVirtualHighlight(),
      isOutlineNavigationActive: () => manager.isOutlineNavigationActive(),
      findRetainedOutlineNode: (previous) => manager.findRetainedOutlineNode(previous),
      getVisibleHeadingHighlightIndex,
      getVisibleHighlightIndex,
      updateActiveIndex,
      updateVisibleHighlightIndex,
      scrollOutlineNodeIntoView,
    })
  }, [
    isPanelVisible,
    parentMap,
    visibleMap,
    tree.length,
    manager,
    outlineFollowMode,
    isCurrentVisibilityNode,
    getVisibleHeadingHighlightIndex,
    getVisibleHighlightIndex,
    scrollOutlineNodeIntoView,
    updateActiveIndex,
    updateVisibleHighlightIndex,
  ])

  // Scroll sync highlight (data-driven)
  // Falls back to nearest visible ancestor when the target is hidden
  const hasOutlineItems = tree.length > 0
  useEffect(() => {
    const followMode = outlineFollowMode
    // 大纲为空（新对话页、非对话页）时没有可高亮的条目，不轮询查找滚动容器；
    // 仅在空/非空状态切换（hasOutlineItems）时重建监听，避免流式期每新增标题就拆装全部 Observer/scroll 监听
    if (followMode !== "current" || !hasOutlineItems) {
      updateActiveIndex(null)
      updateVisibleHighlightIndex(null)
      return
    }

    let scrollContainer: HTMLElement | null = null
    let retryCount = 0
    let retryTimer: ReturnType<typeof setTimeout> | null = null
    let resizeObserver: ResizeObserver | null = null
    let scrollSyncFrame: number | null = null
    let outlineAutoScrollFrame: number | null = null
    const contentSyncTimerSlot: OutlineScrollSyncTimerSlot = { timer: null }
    const mutationObservers = new Map<Node, { disconnect: () => void }>()

    const handleResize = () => {
      if (!isPanelVisibleRef.current || document.hidden) return
      ensureBound(false)
      handleScroll()
    }

    const observeRoot = (root: Node) => {
      if (mutationObservers.has(root)) return

      const observerHandle = createOutlineScrollSyncObserver(root, {
        isPanelVisible: () => isPanelVisibleRef.current,
        isSiteGenerating: () => manager.isSiteGenerating(),
        onSync: () => handleScroll(),
        sharedTimer: contentSyncTimerSlot,
      })
      mutationObservers.set(root, observerHandle)
    }

    const attachMutationObservers = (container: HTMLElement) => {
      try {
        observeRoot(container)
      } catch (e) {
        console.warn("[OutlineTab] Failed to attach MutationObserver:", e)
      }
    }

    const cancelOutlineAutoScroll = () => {
      if (outlineAutoScrollFrame !== null) {
        cancelAnimationFrame(outlineAutoScrollFrame)
        outlineAutoScrollFrame = null
      }
    }

    const scheduleOutlineAutoScroll = (visibleIdx: number) => {
      if (outlineAutoScrollFrame !== null) {
        cancelOutlineAutoScroll()
      }

      outlineAutoScrollFrame = requestAnimationFrame(() => {
        outlineAutoScrollFrame = null
        if (userScrollingOutlineRef.current) return
        const listContainer = listRef.current
        if (!listContainer) return

        const outlineItem = itemRefMap.current.get(visibleIdx) || null
        if (!outlineItem) {
          scrollOutlineNodeIntoView(visibleIdx, "center")
          return
        }

        const wrapperRect = listContainer.getBoundingClientRect()
        const itemRect = outlineItem.getBoundingClientRect()
        if (itemRect.top < wrapperRect.top || itemRect.bottom > wrapperRect.bottom) {
          scrollOutlineNodeIntoView(visibleIdx, "center")
        }
      })
    }

    const runScrollSync = () => {
      if (!scrollContainer || !isPanelVisibleRef.current || document.hidden) return
      if (manager.isOutlineNavigationActive()) return

      const activeNode = manager.findMountedActiveNode(scrollContainer)
      const idx = activeNode?.index ?? null

      if (idx === null) {
        // 虚拟列表当前屏幕没有可测标题时保持上一次高亮，避免用离屏缓存跳到别的条目；
        // 但若 activeNode 已因后台期间树重建失效或折叠层级变化，按当前树同步自愈。
        if (manager.holdsVirtualHighlight()) {
          reconcileVirtualScrollSyncHighlight({
            currentActiveNode: activeNodeRef.current,
            visibleHighlightIndex: visibleHighlightRef.current,
            isUserScrollingOutline: userScrollingOutlineRef.current,
            isCurrentVisibilityNode,
            findRetainedOutlineNode: (previous) => manager.findRetainedOutlineNode(previous),
            getVisibleHeadingHighlightIndex,
            updateActiveIndex,
            updateVisibleHighlightIndex,
            scheduleOutlineAutoScroll,
            cancelOutlineAutoScroll,
          })
          return
        }
        if (activeIndexRef.current !== null) {
          updateActiveIndex(null)
        }
        if (visibleHighlightRef.current !== null) {
          updateVisibleHighlightIndex(null)
        }
        cancelOutlineAutoScroll()
        return
      }

      if (idx !== activeIndexRef.current || activeNode !== activeNodeRef.current) {
        updateActiveIndex(idx, activeNode)
      }

      const visibleIdx = getVisibleHeadingHighlightIndex(activeNode)

      const previousVisibleIdx = visibleHighlightRef.current
      const visibleIdxChanged = visibleIdx !== previousVisibleIdx

      if (visibleIdxChanged) {
        updateVisibleHighlightIndex(visibleIdx)
      }

      if (visibleIdx === null) {
        cancelOutlineAutoScroll()
      } else if (visibleIdxChanged) {
        scheduleOutlineAutoScroll(visibleIdx)
      }
    }

    const handleScroll = () => {
      if (!isPanelVisibleRef.current || document.hidden) return
      if (scrollSyncFrame !== null) return

      scrollSyncFrame = requestAnimationFrame(() => {
        scrollSyncFrame = null
        runScrollSync()
      })
    }

    triggerScrollSyncRef.current = () => {
      ensureBound(false)
      handleScroll()
    }

    const handleVisibilityChange = () => {
      if (!document.hidden && isPanelVisibleRef.current) {
        ensureBound(false)
        handleScroll()
      }
    }

    const detachContainerListeners = () => {
      if (scrollContainer) {
        scrollContainer.removeEventListener("scroll", handleScroll)
        scrollContainer = null
      }
      mutationObservers.forEach((observer) => observer.disconnect())
      mutationObservers.clear()
      if (contentSyncTimerSlot.timer !== null) {
        clearTimeout(contentSyncTimerSlot.timer)
        contentSyncTimerSlot.timer = null
      }
      if (resizeObserver) {
        resizeObserver.disconnect()
        resizeObserver = null
      }
    }

    const bindContainer = (container: HTMLElement) => {
      if (retryTimer !== null) {
        clearTimeout(retryTimer)
        retryTimer = null
      }
      detachContainerListeners()
      scrollContainer = container
      scrollContainer.addEventListener("scroll", handleScroll, { passive: true })
      attachMutationObservers(container)
      if (typeof ResizeObserver !== "undefined") {
        resizeObserver = new ResizeObserver(() => {
          if (!isPanelVisibleRef.current || document.hidden) return
          handleScroll()
        })
        resizeObserver.observe(scrollContainer)
      }
      runScrollSync()
    }

    const ensureBound = (forceCheck = false) => {
      if (!forceCheck && scrollContainer?.isConnected) return
      const latest = manager.getScrollContainer()
      if (!latest) {
        if (scrollContainer && !scrollContainer.isConnected) {
          detachContainerListeners()
        }
        return
      }
      if (scrollContainer === latest && scrollContainer.isConnected) return
      bindContainer(latest)
    }

    ensureScrollContainerBoundRef.current = ensureBound
    window.addEventListener("resize", handleResize, { passive: true })
    document.addEventListener("visibilitychange", handleVisibilityChange)

    const initListener = () => {
      retryTimer = null
      const container = manager.getScrollContainer()
      if (container) {
        bindContainer(container)
      } else if (retryCount < 20) {
        retryCount++
        retryTimer = setTimeout(initListener, 300)
      } else {
        console.debug("[OutlineTab] Failed to find scroll container after retries")
      }
    }

    initListener()

    return () => {
      triggerScrollSyncRef.current = null
      ensureScrollContainerBoundRef.current = null
      detachContainerListeners()
      window.removeEventListener("resize", handleResize)
      document.removeEventListener("visibilitychange", handleVisibilityChange)
      if (scrollSyncFrame !== null) {
        cancelAnimationFrame(scrollSyncFrame)
        scrollSyncFrame = null
      }
      if (outlineAutoScrollFrame !== null) {
        cancelOutlineAutoScroll()
      }
      if (retryTimer !== null) {
        clearTimeout(retryTimer)
        retryTimer = null
      }
    }
  }, [
    manager,
    hasOutlineItems,
    navigationScopeKey,
    outlineFollowMode,
    isCurrentVisibilityNode,
    getVisibleHeadingHighlightIndex,
    scrollOutlineNodeIntoView,
    updateActiveIndex,
    updateVisibleHighlightIndex,
  ])

  // 大纲列表滚动监听 (Dynamic Scroll Button state)
  useEffect(() => {
    const el = listRef.current
    if (!el) return

    el.addEventListener("scroll", scheduleOutlineScrollStateSync, { passive: true })

    let resizeObserver: ResizeObserver | null = null
    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(scheduleOutlineScrollStateSync)
      resizeObserver.observe(el)
    }

    // Initial check
    syncOutlineScrollState(true)

    return () => {
      el.removeEventListener("scroll", scheduleOutlineScrollStateSync)
      if (outlineScrollFrameRef.current !== null) {
        cancelAnimationFrame(outlineScrollFrameRef.current)
        outlineScrollFrameRef.current = null
      }
      resizeObserver?.disconnect()
    }
  }, [scheduleOutlineScrollStateSync, syncOutlineScrollState]) // listRef is stable after mount

  useEffect(() => {
    const el = listRef.current
    if (!el) return

    const maxTop = Math.max(0, el.scrollHeight - el.clientHeight)
    if (el.scrollTop > maxTop) {
      el.scrollTop = maxTop
    }
    syncOutlineScrollState(true)
  }, [syncOutlineScrollState, virtualMetrics.totalHeight])

  // 用户手动滚动大纲面板时，暂停自动定位与跟随，并立即取消正在进行的定位重试，避免强制拉回造成抖动
  useEffect(() => {
    const el = listRef.current
    if (!el) return

    const handleUserScroll = () => {
      userScrollingOutlineRef.current = true
      cancelLocateRetry()
      abortPendingLocate()
      if (userScrollTimerRef.current) clearTimeout(userScrollTimerRef.current)
      userScrollTimerRef.current = setTimeout(() => {
        userScrollingOutlineRef.current = false
      }, 1500)
    }

    el.addEventListener("wheel", handleUserScroll, { passive: true })
    el.addEventListener("pointerdown", handleUserScroll, { passive: true })
    el.addEventListener("touchstart", handleUserScroll, { passive: true })
    el.addEventListener("touchmove", handleUserScroll, { passive: true })

    return () => {
      el.removeEventListener("wheel", handleUserScroll)
      el.removeEventListener("pointerdown", handleUserScroll)
      el.removeEventListener("touchstart", handleUserScroll)
      el.removeEventListener("touchmove", handleUserScroll)
      if (userScrollTimerRef.current) clearTimeout(userScrollTimerRef.current)
    }
  }, [abortPendingLocate, cancelLocateRetry])

  const handleToggle = useCallback(
    (node: OutlineNode) => {
      manager.toggleNode(node)
    },
    [manager],
  )

  const handleClick = useCallback(
    async (node: OutlineNode) => {
      signalReadingHistoryUserNavigation()
      const jumpRequestId = ++jumpRequestIdRef.current
      clearLocateHighlight({ clearForceVisible: true })
      updateVisibleHighlightIndex(getVisibleHighlightIndex(activeIndexRef.current))
      let targetElement = node.element
      let anchorCaptured = false
      const asyncNavigation = manager.supportsAsyncOutlineNavigation()

      // 元素失效时重新查找
      if (!targetElement || !targetElement.isConnected) {
        if (onJumpBefore) {
          await onJumpBefore()
          anchorCaptured = true
        }

        if (asyncNavigation && jumpRequestId !== jumpRequestIdRef.current) return
        const found = await manager.resolveOutlineTarget(node, node.queryIndex)
        if (found) {
          targetElement = found as HTMLElement
          node.element = targetElement
        }
      }

      if (jumpRequestId !== jumpRequestIdRef.current) {
        return
      }

      if (targetElement && targetElement.isConnected) {
        // 方案 A：目标标题已在容器顶部附近，跳转不会引起实际滚动，
        // 此时跳过锚点保存，避免重复点击同一标题把锚点覆盖为当前位置
        let skipAnchor = false
        if (onJumpBefore && !anchorCaptured) {
          const container = manager.getScrollContainer()
          if (container) {
            const offset =
              (targetElement as HTMLElement).getBoundingClientRect().top -
              container.getBoundingClientRect().top
            skipAnchor = Math.abs(offset - manager.getOutlineTargetTopMargin()) < 4
          }
        }

        // 等待锚点保存完成后再跳转（instant 模式必须）
        if (onJumpBefore && !anchorCaptured && !skipAnchor) {
          await onJumpBefore()
        }

        if (jumpRequestId !== jumpRequestIdRef.current) {
          return
        }

        // 通过 adapter 滚动——避免 scrollIntoView 在 Shadow DOM 场景下
        // 意外滚动外层容器（如 Gemini Enterprise 的 mat-sidenav-content）
        const pending = manager.scrollToOutlineTarget(targetElement as HTMLElement)
        let activeNode: OutlineNode | null = node
        if (pending) {
          // 只在落定后提交高亮与完成回调。失败时仍保留原高亮，手动模式也无需回滚。
          const settled = await pending
          if (jumpRequestId !== jumpRequestIdRef.current) return
          if (!settled) {
            triggerScrollSyncRef.current?.()
            return
          }
          activeNode = manager.findRetainedOutlineNode(node)
          targetElement = activeNode?.element ?? targetElement
        }
        if (activeNode) {
          updateActiveIndex(activeNode.index, activeNode)
          updateVisibleHighlightIndex(getVisibleHighlightIndex(activeNode.index))
        } else if (asyncNavigation) {
          triggerScrollSyncRef.current?.()
        }

        // 即便刷新后大纲不再包含该标题，已成功的页面跳转仍应反馈并收起抽屉。
        if (targetElement.isConnected) {
          targetElement.classList.add("outline-highlight")
          setTimeout(() => targetElement?.classList.remove("outline-highlight"), 2000)
        }
        onJumped?.()
      } else if (
        node.isGhost &&
        node.scrollTop !== undefined &&
        manager.scrollToOutlinePosition(node.scrollTop)
      ) {
        // Ghost 节点（收藏对应内容不存在）：使用保存的 scrollTop 回退
        updateActiveIndex(node.index, node)
        updateVisibleHighlightIndex(getVisibleHighlightIndex(node.index))
        showToast(t("bookmarkContentMissing"), 3000)
        onJumped?.()
      } else if (asyncNavigation) {
        triggerScrollSyncRef.current?.()
      }
    },
    [
      clearLocateHighlight,
      getVisibleHighlightIndex,
      manager,
      onJumpBefore,
      onJumped,
      updateActiveIndex,
      updateVisibleHighlightIndex,
    ],
  )

  const handleCopyFullOutline = useCallback(async () => {
    if (isCopyingFullOutline) return

    setIsCopyingFullOutline(true)
    try {
      let result: ReturnType<typeof createOutlineTextFromExportMessages>
      const isInactive = !manager.getIsActive()
      if (isInactive) {
        manager.ensureFresh()
      }
      const freshState = isInactive ? manager.getState() : null
      const effectiveSourceId = freshState ? freshState.activeSourceId : activeSourceId
      const effectiveIncludeUserQueries = freshState
        ? freshState.includeUserQueries
        : showUserQueries
      const effectiveExpandLevel = freshState ? freshState.expandLevel : expandLevel

      if (effectiveSourceId === "conversation" && allowConversationExport) {
        const messages = await conversationManager.collectCurrentConversationExportMessages()
        if (!messages || messages.length === 0) {
          showToast(t("outlineEmpty"))
          return
        }

        result = createOutlineTextFromExportMessages(messages, {
          includeUserQueries: effectiveIncludeUserQueries,
          maxHeadingLevel: getConversationCopyHeadingLevel(
            effectiveExpandLevel,
            effectiveIncludeUserQueries,
          ),
        })
      } else {
        // 面板折叠态暂停了后台刷新，导出非对话大纲源前基于最新 manager 状态重算可见映射
        const currentTree = freshState ? freshState.tree : tree
        const currentVisibleMap = freshState
          ? buildVisibilityMaps(
              currentTree,
              freshState.displayLevel,
              freshState.minRelativeLevel,
              manager.getSearchQuery(),
              freshState.searchLevelManual,
              freshState.bookmarkMode,
            ).visibleMap
          : visibleMap
        result = createOutlineTextFromOutlineTree(currentTree, {
          includeUserQueries: effectiveIncludeUserQueries,
          isIncluded: (node) => currentVisibleMap[node.index ?? -1] ?? true,
        })
      }

      if (!result.text) {
        showToast(t("outlineEmpty"))
        return
      }

      await writeClipboardText(result.text)
      showToast(t("outlineFullCopySuccess").replace("{count}", String(result.count)))
    } catch (error) {
      console.error("[OutlineTab] Failed to copy outline:", error)
      showToast(t("copyFailed"))
    } finally {
      setIsCopyingFullOutline(false)
    }
  }, [
    activeSourceId,
    allowConversationExport,
    conversationManager,
    expandLevel,
    isCopyingFullOutline,
    manager,
    showUserQueries,
    tree,
    visibleMap,
  ])

  const copyFullOutlineRef = useRef(handleCopyFullOutline)
  copyFullOutlineRef.current = handleCopyFullOutline

  // 大纲 tab 挂载期间把"复制大纲"暴露给导出对话框（对话框在 App 层，tab 未挂载时隐藏该入口）；
  // 使用稳定包装函数避免随大纲刷新频繁重建 effect，且清理时赋 undefined 而非 delete，
  // 防止严格模式下触发 Violentmonkey 沙箱 window Proxy 的 deleteProperty 异常
  useEffect(() => {
    const invokeCopyFullOutline = () => copyFullOutlineRef.current()
    window.__ophelCopyFullOutline = invokeCopyFullOutline
    return () => {
      if (window.__ophelCopyFullOutline === invokeCopyFullOutline) {
        window.__ophelCopyFullOutline = undefined
      }
    }
  }, [])

  // 用于提取完整用户提问文本（当显示被截断时）
  const extractUserQueryText = useCallback(
    (element: Element): string => manager.extractUserQueryText(element),
    [manager],
  )

  const handleSearchChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      manager.setSearchQuery(e.target.value)
    },
    [manager],
  )

  const handleSearchClear = useCallback(() => {
    manager.setSearchQuery("")
  }, [manager])

  const handleExpandAll = useCallback(() => {
    if (isAllExpanded) {
      manager.collapseAll()
    } else {
      manager.expandAll()
    }
  }, [manager, isAllExpanded])

  const handleToggleBookmark = useCallback(
    (e: React.MouseEvent, node: OutlineNode) => {
      e.stopPropagation()
      manager.toggleBookmark(node)
    },
    [manager],
  )

  const handleToggleBookmarkMode = useCallback(() => {
    manager.toggleBookmarkMode()
  }, [manager])

  const handleGroupModeToggle = useCallback(() => {
    manager.toggleGroupMode()
  }, [manager])

  const handleDynamicScroll = useCallback(() => {
    const el = listRef.current
    if (!el) return
    if (scrollState === "bottom") {
      el.scrollTo({ top: el.scrollHeight, behavior: "smooth" })
    } else {
      el.scrollTo({ top: 0, behavior: "smooth" })
    }
  }, [scrollState])

  // 定位当前阅读位置
  const handleLocateCurrent = useCallback(() => {
    // 面板处于边缘折叠或刚唤起尚未激活时先同步保底刷新，避免读到过期大纲树
    if (!manager.getIsActive()) {
      manager.ensureFresh()
    }
    const scrollContainer = manager.getScrollContainer()
    if (!scrollContainer) return

    // 用户主动触发定位时解除手动滚动锁定，避免被 1.5s 抑制窗口静默拦截
    userScrollingOutlineRef.current = false
    if (userScrollTimerRef.current) {
      clearTimeout(userScrollTimerRef.current)
      userScrollTimerRef.current = null
    }

    // 0. 如果在搜索模式，先清除搜索
    if (searchQuery || manager.getSearchQuery()) {
      manager.setSearchQuery("")
      // 同步 UI 状态
      setSearchQuery("")
    }

    // 1. 收集所有大纲项（直接读取最新 manager 树结构，避免闭包内 React tree 未提交）
    const latestTree = manager.getState().tree
    const flattenTree = (items: OutlineNode[]): OutlineNode[] => {
      const result: OutlineNode[] = []
      items.forEach((item) => {
        result.push(item)
        if (item.children && item.children.length > 0) {
          result.push(...flattenTree(item.children))
        }
      })
      return result
    }
    const allItems = flattenTree(latestTree)

    // 2. 找到当前可视区域中的第一个大纲元素
    const containerRect = scrollContainer.getBoundingClientRect()
    const viewportTop = containerRect.top
    const viewportBottom = containerRect.bottom

    const findCurrentItem = (items: OutlineNode[]): OutlineNode | null => {
      const mountedActiveIndex = manager.findMountedActiveItemIndex(scrollContainer)
      let found =
        mountedActiveIndex !== null
          ? items.find((item) => item.index === mountedActiveIndex) || null
          : null

      if (!found) {
        for (const item of items) {
          if (!item.element || !item.element.isConnected) continue

          const rect = item.element.getBoundingClientRect()
          if (rect.top >= viewportTop && rect.top < viewportBottom) {
            found = item
            break
          }
          if (rect.top < viewportTop && rect.bottom > viewportTop) {
            found = item
            break
          }
        }
      }

      if (!found) {
        // 找最接近视口顶部的元素
        let minDistance = Infinity
        for (const item of items) {
          if (!item.element || !item.element.isConnected) continue
          const rect = item.element.getBoundingClientRect()
          const distance = Math.abs(rect.top - viewportTop)
          if (distance < minDistance) {
            minDistance = distance
            found = item
          }
        }
      }

      return found
    }

    let currentItem = findCurrentItem(allItems)

    if (!currentItem && manager.hasPositionlessOutlineNodes()) {
      // 虚拟滚动回填站点：树可能冻结在跳转前的旧视口（元素全部卸载），
      // 立即刷新后基于最新树重找一次
      manager.refresh(undefined, true)
      currentItem = findCurrentItem(flattenTree(manager.getState().tree))
    }

    if (!currentItem) return

    clearLocateHighlight({ clearForceVisible: true })

    // 3. 展开目标项的所有父级节点
    manager.revealNode(currentItem.index)
    const locateHighlightRequestId = ++locateHighlightRequestIdRef.current
    pendingLocateHighlightRef.current = {
      index: currentItem.index,
      requestId: locateHighlightRequestId,
    }

    // 4. 虚拟列表需要先滚动到目标行，等待该行挂载后再加高亮
    const tryScrollAndHighlight = (attempt: number) => {
      if (locateHighlightRequestId !== locateHighlightRequestIdRef.current) return
      if (userScrollingOutlineRef.current) {
        cancelLocateRetry()
        abortPendingLocate()
        return
      }

      // 如果高亮已经成功激活，说明目标已定位并展示，无需再滚动或重试
      if (activeLocateHighlightRef.current?.requestId === locateHighlightRequestId) {
        cancelLocateRetry()
        return
      }

      scrollOutlineNodeIntoView(currentItem!.index, "center")

      requestAnimationFrame(() => {
        if (locateHighlightRequestId !== locateHighlightRequestIdRef.current) return
        if (userScrollingOutlineRef.current) {
          cancelLocateRetry()
          abortPendingLocate()
          return
        }

        if (applyPendingLocateHighlight(currentItem!.index)) {
          cancelLocateRetry()
          return
        }

        if (attempt < OUTLINE_LOCATE_MAX_RETRIES) {
          locateRetryTimerRef.current = setTimeout(
            () => tryScrollAndHighlight(attempt + 1),
            OUTLINE_LOCATE_RETRY_DELAY_MS,
          )
        } else {
          cancelLocateRetry()
          if (pendingLocateHighlightRef.current?.requestId === locateHighlightRequestId) {
            pendingLocateHighlightRef.current = null
            manager.clearForceVisible()
          }
        }
      })
    }

    locateRetryTimerRef.current = setTimeout(
      () => tryScrollAndHighlight(0),
      OUTLINE_LOCATE_RETRY_DELAY_MS,
    )
  }, [
    searchQuery,
    manager,
    abortPendingLocate,
    applyPendingLocateHighlight,
    cancelLocateRetry,
    clearLocateHighlight,
    scrollOutlineNodeIntoView,
  ])

  useEffect(
    () => () => {
      cancelLocateRetry()
      clearLocateHighlight({ clearForceVisible: true })
    },
    [cancelLocateRetry, clearLocateHighlight],
  )

  const handleLevelClick = useCallback(
    (level: number) => {
      manager.setLevel(level)
    },
    [manager],
  )

  // 层级滑块拖拽：拖动过程中只更新视觉预览（进度条与高亮点），
  // 松手后才真正应用层级，避免快速拖过多个层级时反复重建大纲树
  const [levelDragPreview, setLevelDragPreview] = useState<number | null>(null)
  const levelDotsRef = useRef<HTMLDivElement>(null)
  const sliderLevel = levelDragPreview ?? expandLevel
  const isOutlineEmpty = tree.length === 0 && !searchQuery
  const isSliderDisabled = bookmarkMode || isOutlineEmpty

  const getLevelFromClientX = useCallback((clientX: number): number => {
    const el = levelDotsRef.current
    if (!el) return 0
    const rect = el.getBoundingClientRect()
    // 圆点按 space-between 分布：首点中心在 dotSize/2，末点中心在 width - dotSize/2
    const dotSize = 14
    const usableWidth = rect.width - dotSize
    if (usableWidth <= 0) return 0
    const ratio = (clientX - rect.left - dotSize / 2) / usableWidth
    return Math.min(6, Math.max(0, Math.round(ratio * 6)))
  }, [])

  const handleLevelPointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      // 只响应主键：右键/中键不应触发层级调整，也避免吞掉右键菜单
      if (e.button !== 0) return
      if (isSliderDisabled) return
      e.preventDefault()
      e.currentTarget.setPointerCapture(e.pointerId)
      setLevelDragPreview(getLevelFromClientX(e.clientX))
    },
    [isSliderDisabled, getLevelFromClientX],
  )

  const handleLevelPointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!e.currentTarget.hasPointerCapture(e.pointerId)) return
      setLevelDragPreview(getLevelFromClientX(e.clientX))
    },
    [getLevelFromClientX],
  )

  const finishLevelDrag = useCallback(
    (e: React.PointerEvent<HTMLDivElement>, commit: boolean) => {
      if (!e.currentTarget.hasPointerCapture(e.pointerId)) return
      e.currentTarget.releasePointerCapture(e.pointerId)
      if (commit) {
        handleLevelClick(getLevelFromClientX(e.clientX))
      }
      setLevelDragPreview(null)
    },
    [getLevelFromClientX, handleLevelClick],
  )

  const handleLevelKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (isSliderDisabled) return
      if (e.key === "ArrowLeft" || e.key === "ArrowDown") {
        e.preventDefault()
        handleLevelClick(Math.max(0, expandLevel - 1))
      } else if (e.key === "ArrowRight" || e.key === "ArrowUp") {
        e.preventDefault()
        handleLevelClick(Math.min(6, expandLevel + 1))
      } else if (e.key === "Home") {
        e.preventDefault()
        handleLevelClick(0)
      } else if (e.key === "End") {
        e.preventDefault()
        handleLevelClick(6)
      }
    },
    [isSliderDisabled, expandLevel, handleLevelClick],
  )

  triggerLocateCurrentRef.current = handleLocateCurrent

  // 监听快捷键触发的定位事件（挂载与折叠恢复的待定位标记已由上方可见性 effect 统一消费）
  useEffect(() => {
    const handleLocateEvent = () => {
      // 边缘吸附折叠态下按 Alt+L 时，onShowSnappedPanel 刚触发尚未完成可见态切换：
      // 保留 __ophelPendingLocateOutline，留待 isPanelVisible 变 true 并同步刷新后执行定位
      if (!isPanelVisibleRef.current) {
        return
      }
      // 清除全局标记
      window.__ophelPendingLocateOutline = false
      handleLocateCurrent()
    }

    window.addEventListener("ophel:locateOutline", handleLocateEvent)
    return () => {
      window.removeEventListener("ophel:locateOutline", handleLocateEvent)
    }
  }, [handleLocateCurrent])

  return (
    <div
      className="gh-outline-tab"
      style={{
        display: "flex",
        flexDirection: "column",
        height: "100%",
      }}>
      {/* Fixed Toolbar */}
      <div className="outline-fixed-toolbar gh-panel-tool-stack">
        {/* Row 1: Buttons & Search */}
        <div className="gh-panel-toolbar">
          <div className="gh-panel-toolbar-group">
            {/* Group Mode */}
            {showUserQueryToggle && activeSourceId === "conversation" && (
              <Tooltip content={t("outlineShowUserQueries")}>
                <button
                  type="button"
                  onClick={handleGroupModeToggle}
                  aria-label={t("outlineShowUserQueries")}
                  aria-pressed={showUserQueries}
                  className={`outline-toolbar-btn ${showUserQueries ? "active-subtle" : ""}`}>
                  <UserQueryIcon size={15} />
                </button>
              </Tooltip>
            )}

            {/* Bookmark Mode Toggle */}
            {allowBookmarks && (
              <Tooltip content={t("bookmarkMode")}>
                <button
                  type="button"
                  onClick={handleToggleBookmarkMode}
                  aria-label={t("bookmarkMode")}
                  aria-pressed={bookmarkMode}
                  className={`outline-toolbar-btn ${bookmarkMode ? "active-subtle" : ""}`}>
                  <StarIcon size={16} filled={bookmarkMode} color="currentColor" />
                </button>
              </Tooltip>
            )}

            {/* Expand/Collapse */}
            <Tooltip
              content={
                bookmarkMode
                  ? t("bookmarkModeDisabled")
                  : isOutlineEmpty
                    ? t("outlineEmpty")
                    : isAllExpanded
                      ? t("outlineCollapseAll")
                      : t("outlineExpandAll")
              }>
              <button
                type="button"
                onClick={isSliderDisabled ? undefined : handleExpandAll}
                disabled={isSliderDisabled}
                aria-label={
                  bookmarkMode
                    ? t("bookmarkModeDisabled")
                    : isOutlineEmpty
                      ? t("outlineEmpty")
                      : isAllExpanded
                        ? t("outlineCollapseAll")
                        : t("outlineExpandAll")
                }
                className="outline-toolbar-btn outline-narrow-optional">
                {isAllExpanded ? <CollapseAllIcon size={18} /> : <ExpandAllIcon size={18} />}
              </button>
            </Tooltip>

            {/* Locate Current */}
            <Tooltip content={isOutlineEmpty ? t("outlineEmpty") : t("outlineLocateCurrent")}>
              <button
                type="button"
                onClick={isOutlineEmpty ? undefined : handleLocateCurrent}
                disabled={isOutlineEmpty}
                aria-label={t("outlineLocateCurrent")}
                className="outline-toolbar-btn">
                <LocateIcon size={16} />
              </button>
            </Tooltip>

            {/* Dynamic Scroll (Top/Bottom) */}
            <Tooltip
              content={
                isOutlineEmpty
                  ? t("outlineEmpty")
                  : scrollState === "bottom"
                    ? t("outlineScrollBottom")
                    : t("outlineScrollTop")
              }>
              <button
                type="button"
                onClick={isOutlineEmpty ? undefined : handleDynamicScroll}
                disabled={isOutlineEmpty}
                aria-label={
                  scrollState === "bottom" ? t("outlineScrollBottom") : t("outlineScrollTop")
                }
                className="outline-toolbar-btn outline-narrow-optional outline-compact-optional">
                {scrollState === "bottom" ? (
                  <ScrollBottomIcon size={16} />
                ) : (
                  <ScrollTopIcon size={16} />
                )}
              </button>
            </Tooltip>

            {/* Export Conversation: 复用全局导出入口，按设置弹出选项弹窗或一键直出 */}
            {allowConversationExport && (
              <>
                <span className="outline-toolbar-divider" aria-hidden="true" />
                <Tooltip content={t("exportConversationTitle")}>
                  <button
                    type="button"
                    onClick={() => {
                      // 只有点击大纲工具栏的导出按钮才视为发现了该入口，停用流光引导
                      markExportDiscoveredQuiet()
                      window.dispatchEvent(new CustomEvent("ophel:openExportDialog"))
                    }}
                    aria-label={t("exportConversationTitle")}
                    className={`outline-toolbar-btn export-accent ${exportDiscovered ? "" : "export-shimmer"}`}>
                    <ExportIcon size={16} />
                  </button>
                </Tooltip>
              </>
            )}
          </div>

          {/* Search Input */}
          <div className="outline-search-wrapper gh-panel-search">
            <span className="gh-panel-search-icon" aria-hidden="true">
              <SearchIcon size={15} />
            </span>
            <input
              ref={inputRef}
              type="text"
              className="outline-search-input gh-panel-search-input"
              placeholder={t("outlineSearch")}
              aria-label={t("outlineSearch")}
              value={searchQuery}
              onChange={handleSearchChange}
            />
            {searchQuery && (
              <Tooltip content={t("clear")} triggerClassName="gh-panel-search-action-anchor">
                <button
                  type="button"
                  className="outline-search-clear gh-panel-search-action"
                  onClick={handleSearchClear}
                  aria-label={t("clear")}>
                  <ClearIcon size={14} />
                </button>
              </Tooltip>
            )}
          </div>
        </div>

        {/* Row 2: Level Slider */}
        <div className="outline-level-slider-container">
          {/* Level Dots */}
          <div
            ref={levelDotsRef}
            role="slider"
            tabIndex={isSliderDisabled ? -1 : 0}
            aria-label={t("outlineExpandAll")}
            aria-valuemin={0}
            aria-valuemax={6}
            aria-valuenow={sliderLevel}
            aria-disabled={isSliderDisabled || undefined}
            className={`outline-level-dots ${isSliderDisabled ? "disabled" : ""}`}
            onKeyDown={handleLevelKeyDown}
            onPointerDown={handleLevelPointerDown}
            onPointerMove={handleLevelPointerMove}
            onPointerUp={(e) => {
              // 拖拽中副键抬起不提交，等主键抬起再应用层级
              if (e.button === 0) finishLevelDrag(e, true)
            }}
            onPointerCancel={(e) => finishLevelDrag(e, false)}>
            {/* Background Line */}
            <div className="outline-level-line-bg" />
            {/* Progress Line */}
            <div
              className={`outline-level-progress ${isSliderDisabled ? "disabled" : ""}`}
              style={{
                width: `calc((${sliderLevel} / 6) * (100% - 8px))`,
              }}
            />

            {/* Dots */}
            {[0, 1, 2, 3, 4, 5, 6].map((lvl) => {
              // Tooltip Text
              let title = ""
              if (bookmarkMode) {
                title = t("bookmarkModeDisabled")
              } else if (isOutlineEmpty) {
                title = t("outlineEmpty")
              } else if (lvl === 0) {
                const userQueryCount = tree.filter((node) => node.isUserQuery).length
                title =
                  showUserQueries && userQueryCount > 0
                    ? t("outlineLevelQueryTooltip", { count: userQueryCount })
                    : t("outlineCollapseAll")
              } else {
                title = t("outlineLevelTooltip", {
                  level: lvl,
                  count: levelCounts[lvl] || 0,
                })
              }

              const isActive = lvl <= sliderLevel
              return (
                <Tooltip key={lvl} content={title} disabled={levelDragPreview !== null}>
                  <div
                    className={`outline-level-dot ${isActive ? "active" : ""} ${isSliderDisabled ? "disabled" : ""}`}
                    data-level={lvl}
                  />
                </Tooltip>
              )
            })}
          </div>
          <Tooltip
            content={
              bookmarkMode
                ? t("bookmarkModeDisabled")
                : isOutlineEmpty
                  ? t("outlineEmpty")
                  : sliderLevel === 0
                    ? showUserQueries && tree.some((node) => node.isUserQuery)
                      ? t("outlineLevelQueryTooltip", {
                          count: tree.filter((node) => node.isUserQuery).length,
                        })
                      : t("outlineCollapseAll")
                    : t("outlineLevelTooltip", {
                        level: sliderLevel,
                        count: levelCounts[sliderLevel] || 0,
                      })
            }>
            <span
              className={`outline-level-badge ${isSliderDisabled ? "disabled" : ""}`}
              aria-hidden="true">
              {sliderLevel === 0 ? (
                showUserQueries && tree.some((node) => node.isUserQuery) ? (
                  <svg
                    viewBox="0 0 1024 1024"
                    width={12}
                    height={12}
                    fill="currentColor"
                    className="outline-level-badge-icon"
                    aria-hidden="true">
                    <path d="M592.6912 941.056h-430.08c-36.2496 0-65.536-30.3104-65.536-67.7888V150.7328c0-37.4784 29.4912-67.584 65.536-67.584h700.6208c36.2496 0 65.536 30.3104 65.536 67.584v167.5264c0 19.0464 14.9504 34.4064 33.1776 34.4064 18.6368-0.4096 33.5872-15.5648 33.1776-34.2016v-167.936C995.328 75.5712 936.1408 14.336 863.232 14.336H162.6112C89.7024 14.336 30.3104 75.5712 30.3104 150.7328v722.5344c0 75.1616 59.392 136.3968 132.3008 136.3968h430.08c9.0112-0.2048 17.408-3.8912 23.7568-10.24 6.144-6.3488 9.6256-15.1552 9.4208-23.9616 0-19.0464-14.9504-34.4064-33.1776-34.4064z m0 0" />
                    <path d="M804.2496 258.4576c0-20.8896-16.384-37.6832-36.6592-37.6832h-522.24c-20.48 0.4096-36.864 17.2032-36.6592 37.6832 0 20.8896 16.384 37.6832 36.6592 37.6832h522.24c20.6848-0.2048 37.0688-17.2032 36.6592-37.6832zM245.5552 461.824c-9.8304 0.2048-19.2512 4.3008-26.2144 11.264-6.7584 7.168-10.6496 16.5888-10.4448 26.4192 0 20.8896 16.384 37.6832 36.6592 37.6832h282.4192c20.48-0.4096 36.864-17.2032 36.6592-37.6832 0-20.8896-16.384-37.6832-36.6592-37.6832H245.5552zM763.2896 963.1744c0-18.0224 9.6256-34.816 25.3952-43.8272 15.5648-9.0112 35.0208-9.0112 50.5856 0 15.5648 9.0112 25.3952 25.8048 25.3952 43.8272 0 28.0576-22.7328 46.4896-50.5856 46.4896-28.2624 0-50.7904-18.6368-50.7904-46.4896zM813.8752 878.1824c-18.6368 0-33.792-15.1552-33.792-33.792v-57.1392c0-55.296 42.1888-97.4848 79.4624-134.7584 27.2384-27.2384 55.5008-55.5008 55.5008-78.0288 0-56.32-45.4656-101.9904-101.376-101.9904-56.7296 0-101.1712 43.8272-101.1712 99.7376-0.6144 18.2272-15.5648 32.768-33.792 32.768s-33.1776-14.5408-33.792-32.768c0-92.16 75.776-167.3216 168.7552-167.3216 92.9792 0 168.7552 75.9808 168.7552 169.5744 0 50.5856-38.2976 88.8832-75.3664 125.7472-29.4912 29.2864-59.8016 59.5968-59.8016 86.8352v57.1392c0 9.0112-3.4816 17.6128-9.8304 23.9616-5.9392 6.3488-14.5408 10.0352-23.552 10.0352zM245.5552 705.3312c-9.8304 0.2048-19.2512 4.3008-26.2144 11.264-6.7584 7.168-10.6496 16.5888-10.4448 26.4192 0 20.8896 16.384 37.6832 36.6592 37.6832h282.4192c20.48-0.4096 36.864-17.2032 36.6592-37.6832 0-20.8896-16.384-37.6832-36.6592-37.6832H245.5552z" />
                  </svg>
                ) : (
                  "H0"
                )
              ) : (
                `H${sliderLevel}`
              )}
            </span>
          </Tooltip>
        </div>
      </div>

      {/* 搜索结果条 (Sticky) */}
      {searchQuery && (
        <div className={`outline-result-bar ${matchCount === 0 ? "is-empty" : ""}`}>
          {matchCount} {t("outlineSearchResult")}
        </div>
      )}

      {outlineSourceOptions.length > 1 && !searchQuery && (
        <div
          className="outline-source-switch"
          role="group"
          aria-label={t("outlineSourceSwitchLabel")}>
          {outlineSourceOptions.map((source) => (
            <button
              key={source.id}
              type="button"
              className={`outline-source-switch-option ${
                activeSourceId === source.id ? "active" : ""
              }`}
              aria-pressed={activeSourceId === source.id}
              onClick={() => manager.setActiveSource(source.id)}>
              <span>{getOutlineSourceLabel(source)}</span>
            </button>
          ))}
        </div>
      )}

      {/* 大纲树 */}
      <div
        ref={listRef}
        className={`gh-outline-tree-container gh-panel-bookmark-mode-${allowBookmarks ? panelBookmarkMode : "hidden"}`}
        style={{
          flex: 1,
          overflowY: "auto",
          padding: searchQuery ? "0 8px 8px 8px" : "8px", // 搜索时顶部 padding 为 0 (依赖 ResultBar 的视觉分隔或紧凑布局)
        }}>
        {/* 搜索结果条 */}

        {(() => {
          // Helper: recursively check if node has bookmark
          const hasBookmarkedNode = (nodes: OutlineNode[]): boolean => {
            return nodes.some(
              (node) =>
                node.isBookmarked ||
                (node.children && node.children.length > 0 && hasBookmarkedNode(node.children)),
            )
          }
          const hasVisibleBookmarks = hasBookmarkedNode(tree)
          const isTreeEmpty = tree.length === 0
          const isOutlineVisuallyEmpty = !searchQuery && (isTreeEmpty || !hasVisibleNodes)
          const hasUserQueriesInTree = tree.some((node) => node.isUserQuery)
          const emptyDescription =
            showUserQueries && hasUserQueriesInTree && displayLevel === 0
              ? t("outlineEmptyDescUserQueryOnly")
              : t("outlineEmptyDescDefault")
          const zhCommaIndex = emptyDescription.indexOf("，")
          const enCommaIndex = emptyDescription.indexOf(",")
          let splitIndex = -1
          if (zhCommaIndex >= 0 && enCommaIndex >= 0) {
            splitIndex = Math.min(zhCommaIndex, enCommaIndex)
          } else {
            splitIndex = Math.max(zhCommaIndex, enCommaIndex)
          }

          const emptyDescriptionFirstLine =
            splitIndex >= 0 ? emptyDescription.slice(0, splitIndex).trim() : emptyDescription
          const emptyDescriptionSecondLine =
            splitIndex >= 0 ? emptyDescription.slice(splitIndex + 1).trim() : ""

          if (bookmarkMode && !hasVisibleBookmarks && !searchQuery) {
            return (
              <div className="outline-empty-state">
                <div className="outline-empty-state-icon is-bookmark" aria-hidden="true">
                  <StarIcon size={20} filled={true} color="currentColor" />
                </div>
                <div className="outline-empty-state-title">{t("outlineNoBookmarks")}</div>
                <div className="outline-empty-state-desc">{t("outlineAddBookmarkHint")}</div>

                <div className="outline-empty-state-codex">
                  <MagicCodex
                    isOpen={true}
                    onClose={() => {}}
                    tips={structuredTips}
                    isStatic={true}
                    collapsible={true}
                  />
                </div>
              </div>
            )
          }

          if (isOutlineVisuallyEmpty) {
            return (
              <div className="outline-empty-state">
                <div className="outline-empty-state-icon" aria-hidden="true">
                  <OutlineDocumentIcon size={20} color="currentColor" />
                </div>
                <div className="outline-empty-state-title">{t("outlineEmpty")}</div>
                <div className="outline-empty-state-desc">
                  <span className="outline-empty-state-desc-line">{emptyDescriptionFirstLine}</span>
                  {emptyDescriptionSecondLine && (
                    <span className="outline-empty-state-desc-line">
                      {emptyDescriptionSecondLine}
                    </span>
                  )}
                </div>

                {hasUnseenReleaseNotes && (
                  <button
                    type="button"
                    className="outline-release-banner gh-interactive"
                    onClick={openReleaseNotesFromBanner}>
                    <SparkleIcon size={13} color="currentColor" />
                    <span>{t("outlineReleaseBanner", { version: APP_VERSION })}</span>
                  </button>
                )}

                <div className="outline-empty-state-codex">
                  <MagicCodex
                    isOpen={true}
                    onClose={() => {}}
                    tips={structuredTips}
                    isStatic={true}
                    collapsible={true}
                  />
                </div>
              </div>
            )
          }

          return (
            <VirtualizedOutlineTree
              items={visibleItems}
              metrics={virtualMetrics}
              scrollTop={outlineScrollTop}
              viewportHeight={outlineViewportHeight}
              onToggle={handleToggle}
              onClick={handleClick}
              onToggleBookmark={handleToggleBookmark}
              setItemRef={setItemRef}
              searchQuery={searchQuery}
              extractUserQueryText={extractUserQueryText}
              focusedNodeIndex={focusedNodeIndex}
              onFocusNode={setFocusedNodeIndex}
              onKeyboardNavigate={handleTreeKeyboardNavigate}
            />
          )
        })()}
      </div>
    </div>
  )
}

export const OutlineTab = React.memo(OutlineTabComponent)
