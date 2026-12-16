/**
 * Queue Overlay - Ghost Overlay UI
 *
 * 悬浮在原生输入框上方的队列管理浮层。
 * 独立于平台 DOM 树，通过 position: fixed 定位。
 * 仅在 settings.features.prompts.promptQueue 为 true 时渲染。
 */

import React, { useCallback, useEffect, useRef, useState } from "react"
import { createPortal } from "react-dom"

import type { SiteAdapter } from "~adapters/base"
import {
  AddToQueueIcon,
  CleanupIcon,
  ClearIcon,
  PromptQueueIcon,
  RefreshIcon,
  VariableIcon,
} from "~components/icons"
import {
  CountdownUndoNotice,
  DEFAULT_UNDO_DURATION_MS,
  DialogOverlay,
  Tooltip,
} from "~components/ui"
import {
  extractVariables,
  replaceVariables,
  VariableInputDialog,
} from "~components/VariableInputDialog"
import { formatShortcut, normalizeShortcutBinding } from "~constants/shortcuts"
import type { QueueDispatcher } from "~core/queue-dispatcher"
import { appendQuickQuoteMarker, stripQuickQuoteMarkers } from "~core/quick-quote-marker"
import { usePromptsStore } from "~stores/prompts-store"
import { useSettingsStore } from "~stores/settings-store"
import type { QueueItem } from "~stores/queue-store"
import { useQueueItems, useQueueStore, useQueueUndoBatch } from "~stores/queue-store"
import {
  attachEditableKeyboardFocusGuard,
  OPHEL_INTERACTION_LAYER_SELECTOR,
} from "~utils/dom-toolkit"
import { t } from "~utils/i18n"
import { createWeakModalRegistry, isViewportCovering } from "~utils/page-modal-policy"
import { parseQueueBatchInput, splitQueueLines, type QueueBatchSplitMode } from "~utils/queue-batch"
import type { Prompt } from "~utils/storage"
import { showToast } from "~utils/toast"

import "~styles/queue-overlay.css"

interface QueueOverlayProps {
  adapter: SiteAdapter
  dispatcher: QueueDispatcher
}

const BATCH_PREVIEW_LIMIT = 5
const BATCH_LIBRARY_LIST_LIMIT = 80
const INPUT_CONTAINER_GAP_PX = 6
type QueueBatchSource = "text" | "library"
type QueueLibraryMode = "single" | "line"

// 一个提示词变成队列项：「每个提示词一条」或「按行拆分」；内容为空时返回空数组
const toBatchItems = (content: string, mode: QueueLibraryMode): string[] =>
  mode === "line" ? splitQueueLines(content) : [content.trim()].filter(Boolean)

export const QueueOverlay: React.FC<QueueOverlayProps> = ({ adapter, dispatcher }) => {
  const [isExpanded, setIsExpanded] = useState(false)
  const [isGenerating, setIsGenerating] = useState(false)
  const [inputValue, setInputValue] = useState("")
  const [isBatchDialogOpen, setIsBatchDialogOpen] = useState(false)
  const [batchInputValue, setBatchInputValue] = useState("")
  const [batchSource, setBatchSource] = useState<QueueBatchSource>("library")
  const [batchSplitMode, setBatchSplitMode] = useState<QueueBatchSplitMode>("line")
  const [batchDelimiter, setBatchDelimiter] = useState("")
  const [librarySearchQuery, setLibrarySearchQuery] = useState("")
  const [libraryMode, setLibraryMode] = useState<QueueLibraryMode>("single")
  const [selectedPromptIds, setSelectedPromptIds] = useState<string[]>([])
  // 含变量的提示词逐个填写：queue 是还没填的，contents 是已填好并替换完变量的内容
  const [variableFill, setVariableFill] = useState<{
    queue: Prompt[]
    contents: Record<string, string>
  } | null>(null)
  const [editingItemId, setEditingItemId] = useState<string | null>(null)
  const [editValue, setEditValue] = useState("")
  const [position, setPosition] = useState<{
    bottom: number
    right: number
    width: number
  } | null>(null)

  const items = useQueueItems()
  const undoBatch = useQueueUndoBatch()
  const store = useQueueStore()
  const prompts = usePromptsStore((state) => state.prompts)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const inputValueRef = useRef("")
  const batchTextareaRef = useRef<HTMLTextAreaElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const isBatchSubmittingRef = useRef(false)
  const batchProcessTimerRef = useRef<number | null>(null)

  const updateInputValue = useCallback((value: string) => {
    inputValueRef.current = value
    setInputValue(value)
  }, [])

  const displayItems = items.filter(
    (i) => i.status === "pending" || i.status === "sending" || i.status === "failed",
  )
  const firstPendingItemId = displayItems.find((i) => i.status === "pending")?.id ?? null
  const pendingCount = items.filter((i) => i.status === "pending").length
  const activeCount = displayItems.length
  const displayCount = displayItems.length

  const submitShortcut = useSettingsStore(
    (state) => state.settings.features?.prompts?.submitShortcut ?? "enter",
  )

  const shortcuts = useSettingsStore((state) => state.settings?.shortcuts)
  const queueBinding = shortcuts?.keybindings?.togglePromptQueue

  const submitKeyDisplay = React.useMemo(() => {
    if (submitShortcut === "ctrlEnter") {
      return "Ctrl+Enter"
    }
    return "Enter"
  }, [submitShortcut])

  const shortcutText = React.useMemo(() => {
    if (shortcuts?.enabled === false || queueBinding === null) return ""
    const isMac = navigator.userAgent.toLowerCase().includes("mac")
    if (queueBinding) {
      const normalizedBinding = normalizeShortcutBinding(queueBinding)
      return normalizedBinding ? formatShortcut(normalizedBinding, isMac) : ""
    }
    return isMac ? "⌥J" : "Alt+J"
  }, [shortcuts?.enabled, queueBinding])

  const filteredLibraryPrompts = React.useMemo(() => {
    const query = librarySearchQuery.trim().toLowerCase()
    const source = query
      ? prompts.filter(
          (prompt) =>
            prompt.title.toLowerCase().includes(query) ||
            prompt.content.toLowerCase().includes(query) ||
            prompt.category?.toLowerCase().includes(query),
        )
      : prompts

    return [...source].sort((a, b) => {
      if (a.pinned && !b.pinned) return -1
      if (!a.pinned && b.pinned) return 1
      return (b.lastUsedAt || 0) - (a.lastUsedAt || 0)
    })
  }, [librarySearchQuery, prompts])

  const selectedLibraryPrompts = React.useMemo(() => {
    const selectedIds = new Set(selectedPromptIds)
    return prompts.filter((prompt) => selectedIds.has(prompt.id))
  }, [prompts, selectedPromptIds])

  const libraryPreviewItems = React.useMemo(() => {
    return selectedLibraryPrompts.flatMap((prompt) => toBatchItems(prompt.content, libraryMode))
  }, [libraryMode, selectedLibraryPrompts])

  const textPreviewItems = React.useMemo(
    () => parseQueueBatchInput(batchInputValue, batchSplitMode, batchDelimiter),
    [batchDelimiter, batchInputValue, batchSplitMode],
  )

  const batchPreviewItems = batchSource === "library" ? libraryPreviewItems : textPreviewItems

  const libraryRows = React.useMemo(
    () =>
      filteredLibraryPrompts.map((prompt) => ({
        prompt,
        hasVariables: extractVariables(prompt.content).length > 0,
      })),
    [filteredLibraryPrompts],
  )
  const visibleLibraryRows = libraryRows.slice(0, BATCH_LIBRARY_LIST_LIMIT)
  const hiddenLibraryCount = libraryRows.length - visibleLibraryRows.length
  const hasVariableLibraryRows = visibleLibraryRows.some((row) => row.hasVariables)

  // 「全选」只作用于当前列表里看得到的提示词（受搜索与 80 条上限影响）
  const visiblePromptIds = visibleLibraryRows.map(({ prompt }) => prompt.id)
  const selectedVisibleCount = visiblePromptIds.filter((id) =>
    selectedPromptIds.includes(id),
  ).length
  const allVisibleSelected =
    visiblePromptIds.length > 0 && selectedVisibleCount === visiblePromptIds.length
  const someVisibleSelected = selectedVisibleCount > 0 && !allVisibleSelected

  const toggleAllVisiblePrompts = () =>
    setSelectedPromptIds((prev) =>
      allVisibleSelected
        ? prev.filter((id) => !visiblePromptIds.includes(id))
        : [...prev, ...visiblePromptIds.filter((id) => !prev.includes(id))],
    )

  const isDelimiterMissing =
    batchSource === "text" && batchSplitMode === "delimiter" && !batchDelimiter.trim()

  // 预览为空时说明下一步该做什么，而不是只说"暂无内容"
  let batchPreviewEmptyKey = "queueBatchPreviewEmptyText"
  if (batchSource === "library") {
    batchPreviewEmptyKey = "queueBatchPreviewEmptyLibrary"
  } else if (isDelimiterMissing) {
    batchPreviewEmptyKey = "queueBatchDelimiterRequired"
  }

  // ==================== 位置计算 ====================

  const findInputContainer = useCallback((textarea: HTMLElement): Element => {
    let inputContainer: Element = textarea
    let parent = textarea.parentElement

    for (let i = 0; i < 10 && parent && parent !== document.body; i++) {
      const style = window.getComputedStyle(parent)
      if (style.borderRadius && parseFloat(style.borderRadius) > 0) {
        inputContainer = parent
        break
      }
      parent = parent.parentElement
    }

    return inputContainer
  }, [])

  const updatePosition = useCallback(() => {
    const inputEl = adapter.getTextareaElement()

    if (!inputEl) {
      setPosition(null)
      return
    }

    const inputContainer = findInputContainer(inputEl)
    const rect = inputContainer.getBoundingClientRect()

    // 胶囊/面板中心对齐到输入框右缘内侧 20px 处
    // 因为悬浮层不是被挂载在 document.body，而是放在 App 的容器里
    // 导致 position: fixed 是相对于容器计算的（如果容器有 transform）。
    // 所以这里的 top/left 必须算上容器的自身坐标去抵消！

    // 我们将挂载到最外层具有样式隔离和主题变量的容器
    // 通常是 .ophel-container 或者是全局根节点

    // 如果找到了局部父容器，并且决定把 Portal 挂载到其内部（比如避免 Shadow DOM 被穿透），我们要计算其相对坐标。
    // 但是这里为了既享受 CSS 变量又绕开局部 overflow:hidden 限制，
    // 我们只要确保 Portal 挂在带有 .gh-root 的层级即可。
    // 如果它挂在 .gh-root，而 .gh-root 本身是 fixed 的（占满全屏），那么 bottom/right 的表现等同于 window 视口

    // 下面恢复基于窗口绝对视口的计算方式（最稳定）
    const bottomPos = window.innerHeight - rect.top + INPUT_CONTAINER_GAP_PX

    // 修复定位偏移 bug: 使用 left 定位，避免右侧滚动条出现/消失导致的 right 坐标跳动。
    const overlayWidth = Math.min(420, window.innerWidth - 40)
    let leftPos = rect.right - 20 - overlayWidth

    // 如果 left 溢出屏幕左侧，强制贴着左侧边缘
    if (leftPos < 20) leftPos = 20

    // 将稳定的 left 的坐标转换为相应的 right 属性，以满足接口定义
    const finalRight = window.innerWidth - (leftPos + overlayWidth)

    setPosition((prev) =>
      prev && prev.bottom === bottomPos && prev.right === finalRight && prev.width === overlayWidth
        ? prev
        : {
            bottom: bottomPos,
            right: finalRight,
            width: overlayWidth,
          },
    )
  }, [adapter, findInputContainer])

  // ResizeObserver 精准监听输入框位置/大小变化
  useEffect(() => {
    updatePosition()

    let observer: ResizeObserver | null = null
    let targetEl: HTMLElement | null = null

    const initObserver = () => {
      targetEl = adapter.getTextareaElement()

      if (targetEl) {
        const inputContainer = findInputContainer(targetEl)
        observer = new ResizeObserver(() => {
          updatePosition()
        })
        observer.observe(targetEl)
        observer.observe(inputContainer)
        if (targetEl.parentElement) {
          observer.observe(targetEl.parentElement) // 监听父级尺寸变化
        }
      }
    }

    // 初次尝试初始化
    initObserver()

    // 兜底轮询（防止页面动态加载输入框）
    const intervalId = setInterval(() => {
      updatePosition()
      if (!observer && !targetEl) {
        initObserver()
      }
    }, 2000)

    window.addEventListener("resize", updatePosition)

    return () => {
      clearInterval(intervalId)
      window.removeEventListener("resize", updatePosition)
      if (observer) {
        observer.disconnect()
      }
    }
  }, [updatePosition, adapter, findInputContainer])

  // ==================== 生成状态监控 ====================

  useEffect(() => {
    setIsGenerating(adapter.isGenerating())
    const intervalId = setInterval(() => {
      setIsGenerating(adapter.isGenerating())
    }, 1000)
    return () => clearInterval(intervalId)
  }, [adapter, isExpanded])

  // ==================== 自定义快捷键 ====================

  useEffect(() => {
    const handleToggle = () => {
      setIsExpanded((prev) => !prev)
    }

    window.addEventListener("ophel:togglePromptQueue", handleToggle)
    return () => window.removeEventListener("ophel:togglePromptQueue", handleToggle)
  }, [])

  // ==================== 原生弹窗避让 ====================

  // 胶囊/面板通过 portal 直接挂在页面 body 下,z-index(9998/9999)高于多数站点的
  // 弹窗层级,会遮挡站点自身的对话框。这里监听页面 DOM,检测到站点原生弹窗出现时
  // 临时隐藏队列悬浮层,弹窗关闭后自动恢复。
  const [isPageModalOpen, setIsPageModalOpen] = useState(false)
  // 隐藏前焦点是否在队列输入框内,供恢复显示时决定是否还回焦点
  const hadInputFocusRef = useRef(false)

  useEffect(() => {
    // :modal 低版本浏览器不支持,探测失败则弃用该选择器
    let modalDialogSupported = true
    try {
      document.querySelector("dialog:modal")
    } catch {
      modalDialogSupported = false
    }

    // 强信号仅 dialog:modal:showModal() 会让页面其余部分 inert,外部交互事件
    // 根本到不了 document,下方的宽恕机制不可能被误触发,可见即算页面弹窗。
    // aria-modal / role="alertdialog" 只是语义声明,站点可能误标在常驻容器上,
    // 一律走 weakModals 注册表;popover 在 top layer,天然绘制在 overlay 之上,
    // 不存在遮挡问题,不检测。
    const strongModalSelector = modalDialogSupported ? "dialog:modal" : ""
    const modalSelector = 'dialog[open], [role="dialog"], [role="alertdialog"], [aria-modal="true"]'

    // 扩展自身 UI(批量导入弹窗、提示词编辑器等也 portal 在 body 下)不算页面弹窗
    const ownUiSelector = `${OPHEL_INTERACTION_LAYER_SELECTOR}, .gh-queue-capsule, .gh-queue-panel`

    const weakModals = createWeakModalRegistry()

    const isBackdropLike = (el: HTMLElement): boolean => {
      // 已知盲区:站点主布局容器若为 absolute/fixed 且铺满视口,点在其空白处会
      // 被误认为点在遮罩上而不放行;此时任意一次按键仍会触发宽恕恢复 overlay,
      // 影响温和,暂不加更复杂的启发式
      const style = window.getComputedStyle(el)
      if (style.position !== "fixed" && style.position !== "absolute") return false
      return isViewportCovering(el.getBoundingClientRect(), {
        width: window.innerWidth,
        height: window.innerHeight,
      })
    }

    // 本地镜像 open 状态,用于识别跳变
    let modalOpen = false

    const checkPageModal = () => {
      let open = false
      const weakVisible: HTMLElement[] = []
      for (const el of document.querySelectorAll(modalSelector)) {
        if (!(el instanceof HTMLElement)) continue
        if (el.closest(ownUiSelector)) continue
        // display:none / 零面积的挂点容器(误标 aria-modal 等)不算可见
        const rect = el.getBoundingClientRect()
        if (rect.width === 0 || rect.height === 0) continue
        if (window.getComputedStyle(el).visibility === "hidden") continue
        if (strongModalSelector && el.matches(strongModalSelector)) {
          open = true
        } else {
          weakVisible.push(el)
        }
      }
      if (weakModals.update(weakVisible)) open = true
      if (open && !modalOpen) {
        // 此刻 portal 尚未卸载,可读到隐藏前的真实焦点;若站点弹窗已主动
        // focus() 把焦点抢进弹窗,则保守记为不在输入框——宁可不还原,也不抢页面焦点
        hadInputFocusRef.current = document.activeElement === inputRef.current
      }
      modalOpen = open
      setIsPageModalOpen((prev) => (prev === open ? prev : open))
    }

    // 聊天页流式输出会频繁触发 DOM 变化,合并为 150ms 一次检查
    let timer: number | null = null
    const scheduleCheck = () => {
      if (timer !== null) return
      timer = window.setTimeout(() => {
        timer = null
        checkPageModal()
      }, 150)
    }

    // 模态弹窗会阻断页面交互;用户在弱信号元素之外成功点击/按键,说明它
    // 不阻断页面,放行这些元素。点在全屏遮罩上除外——那通常是真实弹窗的 backdrop
    const handleInteraction = (e: Event) => {
      // Escape 的语义是关闭弹窗而非与页面交互;弹窗未聚焦时 target 落在 body 上,
      // 不能作为"弹窗不阻断页面"的证据
      if (e.type === "keydown" && (e as KeyboardEvent).key === "Escape") return
      const target = e.target
      const changed = weakModals.forgiveOnOutsideInteraction(
        target instanceof Element ? target : null,
        {
          onBackdrop:
            e.type === "pointerdown" && target instanceof HTMLElement && isBackdropLike(target),
        },
      )
      if (changed) scheduleCheck()
    }

    checkPageModal()
    const observer = new MutationObserver(scheduleCheck)
    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["open", "hidden", "class", "style", "aria-hidden", "aria-modal"],
    })
    document.addEventListener("pointerdown", handleInteraction, true)
    document.addEventListener("keydown", handleInteraction, true)
    return () => {
      observer.disconnect()
      document.removeEventListener("pointerdown", handleInteraction, true)
      document.removeEventListener("keydown", handleInteraction, true)
      if (timer !== null) window.clearTimeout(timer)
    }
  }, [])

  // 展开时聚焦输入框
  useEffect(() => {
    if (isExpanded && inputRef.current) {
      setTimeout(() => inputRef.current?.focus(), 100)
    }
  }, [isExpanded])

  // 站点弹窗关闭后 portal 重新挂载,输入框是全新节点。仅当隐藏前焦点就在
  // 输入框内时才还回焦点,避免抢夺用户在页面上的焦点
  useEffect(() => {
    if (isPageModalOpen || !isExpanded || !hadInputFocusRef.current) return
    hadInputFocusRef.current = false
    setTimeout(() => inputRef.current?.focus(), 100)
  }, [isExpanded, isPageModalOpen])

  useEffect(() => {
    if (!isBatchDialogOpen || batchSource !== "text") return
    const timeoutId = window.setTimeout(() => batchTextareaRef.current?.focus(), 60)
    return () => window.clearTimeout(timeoutId)
  }, [batchSource, isBatchDialogOpen, isPageModalOpen])

  const hasPosition = position !== null

  useEffect(() => {
    const panel = panelRef.current
    if (!panel) {
      return
    }

    // 队列输入依赖本地 Enter / Escape 逻辑，改为冒泡阶段拦截以避免吞掉自身键盘处理。
    return attachEditableKeyboardFocusGuard(panel, { capture: false })
    // 依赖 isPageModalOpen / hasPosition：隐藏后恢复显示时 panel 是全新节点，必须重新挂监听
  }, [isExpanded, isPageModalOpen, hasPosition])

  // 点击外部关闭
  useEffect(() => {
    if (!isExpanded || isBatchDialogOpen) return

    const handleClickOutside = (e: MouseEvent) => {
      const panel = panelRef.current
      if (!panel) return

      // Shadow DOM 内事件冒泡到 document 时会被 retarget 为 shadow host，
      // 必须通过 composedPath 穿透判断真实点击路径是否在面板内
      const path = typeof e.composedPath === "function" ? e.composedPath() : []
      if (path.length > 0) {
        const isInside = path.some((node) => {
          if (node === panel || (node instanceof Node && panel.contains(node))) {
            return true
          }
          if (
            node instanceof HTMLElement &&
            node.closest?.(".gh-dialog-overlay, .gh-queue-batch-dialog, .gh-queue-capsule")
          ) {
            return true
          }
          return false
        })
        if (!isInside) {
          setIsExpanded(false)
        }
        return
      }

      const target = e.target as Node | null
      if (target && !panel.contains(target)) {
        setIsExpanded(false)
      }
    }

    // 延迟注册以避免展开时的点击立即触发关闭
    const timeoutId = setTimeout(() => {
      document.addEventListener("mousedown", handleClickOutside)
    }, 100)

    return () => {
      clearTimeout(timeoutId)
      document.removeEventListener("mousedown", handleClickOutside)
    }
  }, [isBatchDialogOpen, isExpanded])

  // ==================== 提交逻辑 ====================

  const handleSubmit = useCallback(async () => {
    // 通过同步 ref 消费并立即清空当前输入，防止同一帧内双击发送按钮或连续 Enter
    // 在 React 提交 setInputValue("") 前读到旧 inputValue 导致重复入队，
    // 同时允许用户在上一条仍在 sendImmediately 期间输入新内容继续正常入队。
    const content = inputValueRef.current.trim()
    if (!content) return

    updateInputValue("")

    const currentState = useQueueStore.getState()
    const hasQueuedItems = currentState.items.some(
      (item) => item.status === "pending" || item.status === "sending" || item.status === "failed",
    )
    const generatingNow = adapter.isGenerating()
    setIsGenerating(generatingNow)

    if (generatingNow || hasQueuedItems || dispatcher.isBusy() || currentState.isPaused) {
      // AI 正在生成、调度器忙碌或已有排队/失败项 -> 按 FIFO 加入队列
      currentState.enqueue(content)
      // 确保调度器在运行
      if (!dispatcher.isRunning()) {
        dispatcher.start()
      }
      if (!generatingNow && !dispatcher.isBusy() && !currentState.isPaused) {
        void dispatcher.processNextNow()
      }
    } else {
      // AI 空闲且队列为空 -> 直接发送；若插入或提交失败（且编辑器未清空），
      // 在调度临界区内直接登记为 failed 项并关联插入前编辑器快照，避免提示词丢失或残缺文本卡死重试/移除
      await dispatcher.sendImmediately(content, submitShortcut, undefined, {
        recordFailureInQueue: true,
      })
    }
  }, [adapter, dispatcher, submitShortcut, updateInputValue])

  // 队列输入框键盘事件处理（使用捕获阶段，避免被 Guard 拦截）
  useEffect(() => {
    const textarea = inputRef.current
    if (!textarea || !isExpanded) return

    const handleKeyDownCapture = (e: KeyboardEvent) => {
      // 中文/日文等 IME 组词阶段按 Enter/Escape 应交由输入法处理，避免误提交或关闭浮层
      if (e.isComposing || e.keyCode === 229) return

      if (e.key === "Enter" && !e.shiftKey) {
        // 根据 submitShortcut 设置判断是否应该发送（与 App.tsx 一致，忽略 Meta/Alt 组合键）
        const needsModifier = submitShortcut === "ctrlEnter"
        const hasCtrlOnly = e.ctrlKey && !e.metaKey && !e.altKey
        const hasNoModifier = !e.ctrlKey && !e.metaKey && !e.altKey

        // submitShortcut 为 "enter" 时：仅 Enter 发送，Ctrl+Enter 换行
        // submitShortcut 为 "ctrlEnter" 时：仅 Ctrl+Enter 发送，Enter 换行
        const shouldSubmit = needsModifier ? hasCtrlOnly : hasNoModifier

        if (shouldSubmit) {
          e.preventDefault()
          e.stopPropagation()
          void handleSubmit()
        }
        // 如果不应该发送，让 Enter 正常换行（不 preventDefault）
      }
      if (e.key === "Escape") {
        e.stopPropagation()
        setIsExpanded(false)
      }
    }

    // 使用捕获阶段，在 Guard 之前处理
    textarea.addEventListener("keydown", handleKeyDownCapture, true)

    return () => {
      textarea.removeEventListener("keydown", handleKeyDownCapture, true)
    }
    // isPageModalOpen / hasPosition 变化导致 portal 重挂时 textarea 是全新节点，必须重新挂监听
  }, [isExpanded, isPageModalOpen, hasPosition, submitShortcut, handleSubmit])

  const handleRemoveItem = useCallback(
    (id: string) => {
      setEditingItemId((prev) => (prev === id ? null : prev))
      void dispatcher.removeItem(id, { withUndo: true })
    },
    [dispatcher],
  )

  const handleForceSend = useCallback(
    async (item: QueueItem) => {
      const generatingNow = adapter.isGenerating()
      setIsGenerating(generatingNow)
      await dispatcher.forceSendItem(item.id, submitShortcut)
      setIsGenerating(adapter.isGenerating())
    },
    [adapter, dispatcher, submitShortcut],
  )

  const handleRetryItem = useCallback(
    (id: string) => {
      void dispatcher.retryItem(id)
    },
    [dispatcher],
  )

  const handleClearAll = useCallback(() => {
    setEditingItemId(null)
    void dispatcher.clearAll({ withUndo: true })
  }, [dispatcher])

  const handleUndoRemove = useCallback(() => {
    const restoredCount = useQueueStore.getState().undoRemove()
    if (restoredCount === 0) return
    if (!dispatcher.isRunning()) {
      dispatcher.start()
    }
    showToast(t("queueUndoRestored", { count: restoredCount }))
  }, [dispatcher])

  const handleExpireUndo = useCallback((revision: number) => {
    useQueueStore.getState().expireUndo(revision)
  }, [])

  useEffect(() => {
    if (!isExpanded) {
      useQueueStore.getState().clearUndo()
    }
  }, [isExpanded])

  useEffect(() => {
    return () => {
      useQueueStore.getState().clearUndo()
    }
  }, [])

  const resetBatchImportState = useCallback(() => {
    setBatchInputValue("")
    setBatchSource("library")
    setBatchSplitMode("line")
    setBatchDelimiter("")
    setLibrarySearchQuery("")
    setLibraryMode("single")
    setSelectedPromptIds([])
    setIsBatchDialogOpen(false)
  }, [])

  // Esc / × 只收起弹窗并保留已填内容；"取消"和导入成功才清空
  const closeBatchDialog = useCallback(() => setIsBatchDialogOpen(false), [])

  const openQueueSettings = useCallback(() => {
    window.dispatchEvent(
      new CustomEvent("ophel:navigateSettingsPage", { detail: { settingId: "prompt-queue" } }),
    )
  }, [])

  const toggleLibraryPrompt = useCallback((promptId: string) => {
    setSelectedPromptIds((prev) =>
      prev.includes(promptId) ? prev.filter((id) => id !== promptId) : [...prev, promptId],
    )
  }, [])

  useEffect(() => {
    if (!isBatchDialogOpen) {
      isBatchSubmittingRef.current = false
    }
  }, [isBatchDialogOpen])

  useEffect(() => {
    return () => {
      if (batchProcessTimerRef.current !== null) {
        window.clearTimeout(batchProcessTimerRef.current)
        batchProcessTimerRef.current = null
      }
    }
  }, [])

  const enqueueBatchItems = useCallback(
    (batchItems: string[]) => {
      if (isBatchSubmittingRef.current) return
      isBatchSubmittingRef.current = true

      let didCloseDialog = false
      try {
        const importedItems = useQueueStore.getState().enqueueMany(batchItems)
        if (importedItems.length === 0) {
          showToast(t("queueBatchImportEmpty"), 2500)
          return
        }

        if (!dispatcher.isRunning()) {
          dispatcher.start()
        }

        showToast(t("queueBatchImportSuccess", { count: String(importedItems.length) }), 2500)
        resetBatchImportState()
        didCloseDialog = true

        // 先关闭批量弹窗，等 DialogOverlay 完成卸载和焦点恢复后再触发首条发送，
        // 避免弹窗关闭抢回焦点干扰输入框写入，或确认期间弹窗迟迟不关导致重复点击。
        if (batchProcessTimerRef.current !== null) {
          window.clearTimeout(batchProcessTimerRef.current)
        }
        batchProcessTimerRef.current = window.setTimeout(() => {
          batchProcessTimerRef.current = null
          if (!adapter.isGenerating()) {
            void dispatcher.processNextNow()
          }
        }, 50)
      } finally {
        // 导入成功时保持提交锁直到 React 提交关闭弹窗（isBatchDialogOpen -> false），
        // 防止同帧双击确认按钮重复批量入队；空列表或异常时立即释放锁以便重试。
        if (!didCloseDialog) {
          isBatchSubmittingRef.current = false
        }
      }
    },
    [adapter, dispatcher, resetBatchImportState],
  )

  const handleBatchImportConfirm = useCallback(() => {
    if (isBatchSubmittingRef.current) return

    if (isDelimiterMissing) {
      showToast(t("queueBatchDelimiterRequired"), 2500)
      return
    }

    if (batchPreviewItems.length === 0) {
      showToast(t("queueBatchImportEmpty"), 2500)
      return
    }

    // 含变量的提示词：先逐个让用户填写变量，全部填完再统一入队
    const promptsWithVariables =
      batchSource === "library"
        ? selectedLibraryPrompts.filter((prompt) => extractVariables(prompt.content).length > 0)
        : []
    if (promptsWithVariables.length > 0) {
      setVariableFill({ queue: promptsWithVariables, contents: {} })
      return
    }

    enqueueBatchItems(batchPreviewItems)
  }, [
    batchPreviewItems,
    batchSource,
    enqueueBatchItems,
    isDelimiterMissing,
    selectedLibraryPrompts,
  ])

  const handleVariableFillConfirm = useCallback(
    (values: Record<string, string>) => {
      if (!variableFill || isBatchSubmittingRef.current) return

      const [current, ...rest] = variableFill.queue
      const filledContent = replaceVariables(current.content, values)
      // 变量全部留空时内容可能变成空：留在变量弹窗里并说明是哪一项，不要事后静默丢掉
      if (toBatchItems(filledContent, libraryMode).length === 0) {
        showToast(t("queueBatchVariableFillEmpty", { title: current.title }), 3000)
        return
      }

      const contents = { ...variableFill.contents, [current.id]: filledContent }
      if (rest.length > 0) {
        setVariableFill({ queue: rest, contents })
        return
      }

      setVariableFill(null)
      const filledItems = selectedLibraryPrompts.flatMap((prompt) =>
        toBatchItems(contents[prompt.id] ?? prompt.content, libraryMode),
      )
      enqueueBatchItems(filledItems)
    },
    [enqueueBatchItems, libraryMode, selectedLibraryPrompts, variableFill],
  )

  const handleVariableFillCancel = useCallback(() => setVariableFill(null), [])

  const handleEditClick = useCallback((id: string, content: string) => {
    setEditingItemId(id)
    setEditValue(stripQuickQuoteMarkers(content))
  }, [])

  const handleEditSave = useCallback(
    (id: string) => {
      if (editValue.trim()) {
        const item = store.items.find((item) => item.id === id)
        const markerKind = item?.metadata?.quoteMarkerKind
        store.updateContent(
          id,
          appendQuickQuoteMarker(
            editValue.trim(),
            item?.metadata?.quoteRef,
            markerKind ? { kind: markerKind } : undefined,
          ),
        )
      }
      setEditingItemId(null)
    },
    [editValue, store],
  )

  const handleEditCancel = useCallback(() => {
    setEditingItemId(null)
  }, [])

  // 自动调整输入框高度
  const adjustTextareaHeight = useCallback(() => {
    if (inputRef.current) {
      inputRef.current.style.height = "0px" // Reset first to allow shrinking
      inputRef.current.style.height = Math.min(inputRef.current.scrollHeight, 120) + "px"
    }
  }, [])

  useEffect(() => {
    adjustTextareaHeight()
    // 展开、弹窗关闭或输入框重定位重挂时 textarea 是全新节点，内联高度丢失，需要重算
  }, [inputValue, isExpanded, isPageModalOpen, hasPosition, adjustTextareaHeight])

  const handleInputChange = useCallback(
    (e: React.ChangeEvent<HTMLTextAreaElement>) => {
      updateInputValue(e.target.value)
    },
    [updateInputValue],
  )

  // ==================== 渲染 ====================

  if (!position || isPageModalOpen) return null

  // 挂载到 document.body，确保与 DialogOverlay 弹窗样式环境一致
  // （.gh-root 在 Shadow DOM 内，document.querySelector 取不到，历史上恒为 body）
  const targetContainer = document.body

  const capsuleStyle: React.CSSProperties = {
    bottom: position.bottom,
    right: position.right,
  }

  const panelStyle: React.CSSProperties = {
    bottom: position.bottom,
    right: position.right,
    width: position.width,
  }

  // 折叠态：胶囊
  if (!isExpanded) {
    const capsuleLabel =
      activeCount > 0 ? t("queueInQueue", { count: String(activeCount) }) : t("queueQuickAsk")

    return createPortal(
      <Tooltip
        content={shortcutText || t("queueQuickAsk")}
        placement="top"
        disabled={!shortcutText && activeCount === 0}
        triggerClassName="gh-queue-capsule-anchor"
        triggerStyle={capsuleStyle}>
        <div
          className="gh-queue-capsule gh-interactive"
          data-ophel-portal="true"
          role="button"
          tabIndex={0}
          aria-label={capsuleLabel}
          onClick={() => setIsExpanded(true)}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault()
              setIsExpanded(true)
            }
          }}>
          <span className="gh-queue-capsule-icon">
            <PromptQueueIcon size={18} color="currentColor" />
          </span>
          <span>{capsuleLabel}</span>
        </div>
      </Tooltip>,
      targetContainer,
    )
  }

  // 展开态：面板
  return (
    <>
      {createPortal(
        <div
          className="gh-queue-panel gh-interactive"
          data-ophel-portal="true"
          style={panelStyle}
          ref={panelRef}>
          {/* 头部 */}
          <div className="gh-queue-header">
            <div className="gh-queue-header-title">
              <span>
                <PromptQueueIcon size={18} color="currentColor" />
              </span>
              <span>{t("queueTitle")}</span>
              {pendingCount > 0 && <span className="gh-queue-capsule-badge">{pendingCount}</span>}
            </div>
            <div className="gh-queue-header-actions">
              <Tooltip content={t("queueBatchImport")}>
                <button
                  className="gh-queue-header-btn"
                  aria-label={t("queueBatchImport")}
                  onClick={() => setIsBatchDialogOpen(true)}>
                  <AddToQueueIcon size={16} color="currentColor" accentColor="currentColor" />
                </button>
              </Tooltip>
              {displayCount > 0 && (
                <Tooltip content={t("queueClearAll")}>
                  <button
                    className="gh-queue-header-btn"
                    aria-label={t("queueClearAll")}
                    onClick={handleClearAll}>
                    <CleanupIcon size={16} color="currentColor" />
                  </button>
                </Tooltip>
              )}
              <Tooltip content={t("collapse")}>
                <button
                  className="gh-queue-header-btn"
                  aria-label={t("collapse")}
                  onClick={() => setIsExpanded(false)}>
                  <svg
                    viewBox="0 0 24 24"
                    width="16"
                    height="16"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round">
                    <line x1="5" y1="12" x2="19" y2="12"></line>
                  </svg>
                </button>
              </Tooltip>
            </div>
          </div>

          {/* 撤销提示条 */}
          {undoBatch && (
            <CountdownUndoNotice
              key={undoBatch.revision}
              className="gh-queue-undo-notice"
              message={t(undoBatch.kind === "clear" ? "queueUndoCleared" : "queueUndoRemoved", {
                count: undoBatch.entries.length,
              })}
              actionLabel={t("conversationsCleanupUndo")}
              hint={t("conversationsCleanupUndoHint", { seconds: DEFAULT_UNDO_DURATION_MS / 1000 })}
              paused={isBatchDialogOpen}
              onUndo={handleUndoRemove}
              onExpire={() => handleExpireUndo(undoBatch.revision)}
            />
          )}

          {/* 队列列表 */}
          <div className="gh-queue-list">
            {displayItems.length === 0 ? (
              <div className="gh-queue-empty">
                <div>{t("queueEmpty", { key: submitKeyDisplay })}</div>
                <Tooltip content={t("queueSettingDesc")}>
                  <button type="button" className="gh-queue-empty-link" onClick={openQueueSettings}>
                    {t("queueDisableHint")}
                  </button>
                </Tooltip>
              </div>
            ) : (
              displayItems.map((item, index) => (
                <div key={item.id} className="gh-queue-item" data-status={item.status}>
                  <span className="gh-queue-item-index">{index + 1}</span>
                  {editingItemId === item.id ? (
                    <div className="gh-queue-item-edit-area">
                      <textarea
                        className="gh-queue-item-edit-input"
                        value={editValue}
                        onChange={(e) => {
                          setEditValue(e.target.value)
                          const target = e.target as HTMLTextAreaElement
                          target.style.height = "0px"
                          target.style.height = Math.min(target.scrollHeight, 120) + "px"
                        }}
                        onKeyDownCapture={(e) => {
                          if (e.nativeEvent.isComposing || e.keyCode === 229) return
                          if (
                            e.key === "Enter" &&
                            !e.shiftKey &&
                            !e.ctrlKey &&
                            !e.metaKey &&
                            !e.altKey
                          ) {
                            e.preventDefault()
                            handleEditSave(item.id)
                          }
                          if (e.key === "Escape") {
                            handleEditCancel()
                          }
                        }}
                        autoFocus
                      />
                      <div className="gh-queue-item-edit-actions-row">
                        <Tooltip content={t("queueEditSave")}>
                          <button
                            className="gh-queue-item-edit-btn-save"
                            aria-label={t("queueEditSave")}
                            onClick={() => handleEditSave(item.id)}>
                            <svg
                              viewBox="0 0 24 24"
                              width="14"
                              height="14"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="2"
                              strokeLinecap="round"
                              strokeLinejoin="round">
                              <polyline points="20 6 9 17 4 12"></polyline>
                            </svg>
                          </button>
                        </Tooltip>
                        <Tooltip content={t("queueEditCancel")}>
                          <button
                            className="gh-queue-item-edit-btn-cancel"
                            aria-label={t("queueEditCancel")}
                            onClick={handleEditCancel}>
                            <svg
                              viewBox="0 0 24 24"
                              width="14"
                              height="14"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="2"
                              strokeLinecap="round"
                              strokeLinejoin="round">
                              <line x1="18" y1="6" x2="6" y2="18"></line>
                              <line x1="6" y1="6" x2="18" y2="18"></line>
                            </svg>
                          </button>
                        </Tooltip>
                      </div>
                    </div>
                  ) : (
                    <>
                      <span className="gh-queue-item-main">
                        {item.metadata?.chainTitle && (
                          <span className="gh-queue-item-chain">
                            {t("quickQuoteChainQueueSource", {
                              title: item.metadata.chainTitle,
                              index: String(item.metadata.stepIndex || index + 1),
                              total: String(item.metadata.stepTotal || 1),
                            })}
                          </span>
                        )}
                        <span className="gh-queue-item-content">
                          {stripQuickQuoteMarkers(item.content)}
                        </span>
                        {item.status === "failed" && (
                          <span className="gh-queue-item-failed-hint">{t("queueItemFailed")}</span>
                        )}
                      </span>
                      <div className="gh-queue-item-actions">
                        {(item.status === "pending" || item.status === "failed") && (
                          <Tooltip content={t("queueEdit")}>
                            <button
                              className="gh-queue-item-edit"
                              aria-label={t("queueEdit")}
                              onClick={() => handleEditClick(item.id, item.content)}>
                              <svg
                                viewBox="0 0 24 24"
                                width="14"
                                height="14"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth="2"
                                strokeLinecap="round"
                                strokeLinejoin="round">
                                <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path>
                                <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path>
                              </svg>
                            </button>
                          </Tooltip>
                        )}
                        {item.status === "failed" && (
                          <Tooltip content={t("queueRetry")}>
                            <button
                              className="gh-queue-item-retry"
                              aria-label={t("queueRetry")}
                              onClick={() => handleRetryItem(item.id)}>
                              <RefreshIcon size={15} color="currentColor" />
                            </button>
                          </Tooltip>
                        )}
                        {item.status === "pending" &&
                          (!isGenerating || item.id !== firstPendingItemId) && (
                            <Tooltip
                              content={isGenerating ? t("queueMoveToFront") : t("queueForceSend")}>
                              <button
                                className="gh-queue-item-force-send"
                                aria-label={
                                  isGenerating ? t("queueMoveToFront") : t("queueForceSend")
                                }
                                onClick={() => handleForceSend(item)}>
                                <svg
                                  viewBox="0 0 24 24"
                                  width="14"
                                  height="14"
                                  fill="none"
                                  stroke="currentColor"
                                  strokeWidth="2"
                                  strokeLinecap="round"
                                  strokeLinejoin="round">
                                  <line x1="12" y1="19" x2="12" y2="5"></line>
                                  <polyline points="5 12 12 5 19 12"></polyline>
                                </svg>
                              </button>
                            </Tooltip>
                          )}
                        <Tooltip content={t("queueRemove")}>
                          <button
                            className="gh-queue-item-remove"
                            aria-label={t("queueRemove")}
                            onClick={() => handleRemoveItem(item.id)}>
                            <svg
                              viewBox="0 0 24 24"
                              width="14"
                              height="14"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="2"
                              strokeLinecap="round"
                              strokeLinejoin="round">
                              <line x1="18" y1="6" x2="6" y2="18"></line>
                              <line x1="6" y1="6" x2="18" y2="18"></line>
                            </svg>
                          </button>
                        </Tooltip>
                      </div>
                    </>
                  )}
                </div>
              ))
            )}
          </div>

          {/* 输入区 */}
          <div className="gh-queue-input-area">
            <div className="gh-queue-input-wrapper">
              <textarea
                ref={inputRef}
                className="gh-queue-input"
                value={inputValue}
                onChange={handleInputChange}
                placeholder={
                  isGenerating
                    ? t("queuePlaceholderBusy", { key: submitKeyDisplay })
                    : t("queuePlaceholderIdle", { key: submitKeyDisplay })
                }
                rows={1}
              />
              <Tooltip content={submitKeyDisplay}>
                <button
                  className="gh-queue-send-btn"
                  aria-label={isGenerating || activeCount > 0 ? t("queueEnqueue") : t("queueSend")}
                  onClick={handleSubmit}
                  disabled={!inputValue.trim()}>
                  <svg
                    viewBox="0 0 24 24"
                    width="16"
                    height="16"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                    strokeLinejoin="round">
                    <line x1="12" y1="19" x2="12" y2="5"></line>
                    <polyline points="5 12 12 5 19 12"></polyline>
                  </svg>
                </button>
              </Tooltip>
            </div>
          </div>

          {/* 状态栏 */}
          <div className="gh-queue-status">
            <span
              className="gh-queue-status-dot"
              data-generating={isGenerating ? "true" : "false"}
            />
            <span>{isGenerating ? t("queueStatusBusy") : t("queueStatusIdle")}</span>
            {shortcutText && <span className="gh-queue-shortcut-hint">{shortcutText}</span>}
          </div>
        </div>,
        targetContainer,
      )}

      {isBatchDialogOpen && (
        <DialogOverlay
          onClose={closeBatchDialog}
          closeOnOverlayClick={false}
          closeOnEscape={!variableFill}
          dialogClassName="gh-dialog-frame gh-queue-batch-dialog"
          dialogStyle={{ maxWidth: 560, width: "min(560px, calc(100vw - 32px))" }}
          ariaLabel={t("queueBatchImportTitle")}>
          <div className="gh-dialog-frame-header">
            <div>
              <div className="gh-dialog-frame-title">{t("queueBatchImportTitle")}</div>
              <div className="gh-dialog-frame-subtitle">
                {t(
                  batchSource === "library"
                    ? "queueBatchImportDescLibrary"
                    : "queueBatchImportDesc",
                )}
              </div>
            </div>
            <button
              className="gh-dialog-frame-close"
              aria-label={t("close")}
              onClick={closeBatchDialog}>
              <ClearIcon size={18} />
            </button>
          </div>

          <div className="gh-dialog-frame-body gh-queue-batch-body">
            <div className="gh-queue-batch-tabs" role="tablist">
              <button
                className="gh-queue-batch-tab"
                role="tab"
                aria-selected={batchSource === "library"}
                data-active={batchSource === "library"}
                onClick={() => setBatchSource("library")}>
                {t("queueBatchLibraryTab")}
              </button>
              <button
                className="gh-queue-batch-tab"
                role="tab"
                aria-selected={batchSource === "text"}
                data-active={batchSource === "text"}
                onClick={() => setBatchSource("text")}>
                {t("queueBatchTextTab")}
              </button>
            </div>

            {batchSource === "text" && (
              <>
                <div className="gh-queue-batch-section">
                  <div className="gh-queue-batch-label">{t("queueBatchSplitModeLabel")}</div>
                  <div
                    className="gh-queue-batch-mode-group"
                    role="group"
                    aria-label={t("queueBatchSplitModeLabel")}>
                    <button
                      className="gh-queue-batch-mode-btn"
                      aria-pressed={batchSplitMode === "line"}
                      data-active={batchSplitMode === "line"}
                      onClick={() => setBatchSplitMode("line")}>
                      {t("queueBatchSplitModeLine")}
                    </button>
                    <button
                      className="gh-queue-batch-mode-btn"
                      aria-pressed={batchSplitMode === "delimiter"}
                      data-active={batchSplitMode === "delimiter"}
                      onClick={() => setBatchSplitMode("delimiter")}>
                      {t("queueBatchSplitModeDelimiter")}
                    </button>
                  </div>
                </div>

                {batchSplitMode === "delimiter" && (
                  <div className="gh-queue-batch-section">
                    <div className="gh-queue-batch-label">{t("queueBatchDelimiterLabel")}</div>
                    <input
                      className="gh-dialog-input gh-queue-batch-delimiter-input"
                      value={batchDelimiter}
                      onChange={(e) => setBatchDelimiter(e.target.value)}
                      placeholder={t("queueBatchDelimiterPlaceholder")}
                    />
                  </div>
                )}

                <div className="gh-queue-batch-section">
                  <div className="gh-queue-batch-label">{t("queueBatchInputLabel")}</div>
                  <textarea
                    ref={batchTextareaRef}
                    className="gh-queue-batch-textarea"
                    value={batchInputValue}
                    onChange={(e) => setBatchInputValue(e.target.value)}
                    placeholder={t("queueBatchInputPlaceholder")}
                  />
                </div>
              </>
            )}

            {batchSource === "library" && (
              <>
                <div className="gh-queue-batch-section">
                  <div className="gh-queue-batch-label">{t("queueBatchLibraryModeLabel")}</div>
                  <div
                    className="gh-queue-batch-mode-group"
                    role="group"
                    aria-label={t("queueBatchLibraryModeLabel")}>
                    <button
                      className="gh-queue-batch-mode-btn"
                      aria-pressed={libraryMode === "single"}
                      data-active={libraryMode === "single"}
                      onClick={() => setLibraryMode("single")}>
                      {t("queueBatchLibraryModeSingle")}
                    </button>
                    <button
                      className="gh-queue-batch-mode-btn"
                      aria-pressed={libraryMode === "line"}
                      data-active={libraryMode === "line"}
                      onClick={() => setLibraryMode("line")}>
                      {t("queueBatchLibraryModeLine")}
                    </button>
                  </div>
                </div>

                <div className="gh-queue-batch-section">
                  <div className="gh-queue-batch-label">{t("queueBatchLibrarySearchLabel")}</div>
                  <input
                    className="gh-dialog-input gh-queue-batch-library-search"
                    value={librarySearchQuery}
                    onChange={(e) => setLibrarySearchQuery(e.target.value)}
                    placeholder={t("queueBatchLibrarySearchPlaceholder")}
                  />
                  {hasVariableLibraryRows && (
                    <div className="gh-queue-batch-hint gh-queue-batch-hint-above">
                      {t("queueBatchLibraryVariablePrompt")}
                    </div>
                  )}
                  <div className="gh-queue-batch-library-toolbar">
                    <label className="gh-queue-batch-select-all">
                      <input
                        type="checkbox"
                        checked={allVisibleSelected}
                        disabled={visiblePromptIds.length === 0}
                        ref={(element) => {
                          if (element) element.indeterminate = someVisibleSelected
                        }}
                        onChange={toggleAllVisiblePrompts}
                      />
                      {t("queueBatchLibrarySelectAll")}
                    </label>
                    <span>
                      {t("queueBatchLibrarySelectedCount", {
                        selected: String(selectedLibraryPrompts.length),
                        total: String(prompts.length),
                      })}
                    </span>
                  </div>
                  <div className="gh-queue-batch-library-list">
                    {visibleLibraryRows.length === 0 ? (
                      <div className="gh-queue-batch-library-empty">
                        {t("queueBatchLibraryEmpty")}
                      </div>
                    ) : (
                      visibleLibraryRows.map(({ prompt, hasVariables }) => (
                        <label key={prompt.id} className="gh-queue-batch-library-item">
                          <input
                            type="checkbox"
                            checked={selectedPromptIds.includes(prompt.id)}
                            onChange={() => toggleLibraryPrompt(prompt.id)}
                          />
                          <span className="gh-queue-batch-library-main">
                            <span className="gh-queue-batch-library-title">{prompt.title}</span>
                            <span className="gh-queue-batch-library-content">{prompt.content}</span>
                          </span>
                          <span className="gh-queue-batch-library-tags">
                            {hasVariables && (
                              <span className="gh-queue-batch-library-badge">
                                <VariableIcon size={11} />
                                {t("queueBatchLibraryVariableBadge")}
                              </span>
                            )}
                            <span className="gh-queue-batch-library-category">
                              {prompt.category || t("uncategorized")}
                            </span>
                          </span>
                        </label>
                      ))
                    )}
                  </div>
                  {hiddenLibraryCount > 0 && (
                    <div className="gh-queue-batch-hint">
                      {t("queueBatchLibraryLimitHint", { count: String(BATCH_LIBRARY_LIST_LIMIT) })}
                    </div>
                  )}
                </div>
              </>
            )}

            <div className="gh-queue-batch-preview">
              <div className="gh-queue-batch-preview-header">
                <span>{t("queueBatchPreviewTitle")}</span>
                <span>
                  {t("queueBatchPreviewCount", { count: String(batchPreviewItems.length) })}
                </span>
              </div>

              <div className="gh-queue-batch-preview-body">
                {batchPreviewItems.length === 0 ? (
                  <div className="gh-queue-batch-preview-empty">{t(batchPreviewEmptyKey)}</div>
                ) : (
                  <>
                    <ol className="gh-queue-batch-preview-list">
                      {batchPreviewItems.slice(0, BATCH_PREVIEW_LIMIT).map((item, index) => (
                        <li
                          key={`${index}-${item.slice(0, 20)}`}
                          className="gh-queue-batch-preview-item">
                          {item}
                        </li>
                      ))}
                    </ol>
                    {batchPreviewItems.length > BATCH_PREVIEW_LIMIT && (
                      <div className="gh-queue-batch-preview-more">
                        {t("queueBatchPreviewMore", {
                          count: String(batchPreviewItems.length - BATCH_PREVIEW_LIMIT),
                        })}
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="gh-dialog-frame-footer">
            <button
              className="gh-dialog-btn gh-dialog-btn-secondary"
              onClick={resetBatchImportState}>
              {t("cancel")}
            </button>
            <button
              className="gh-dialog-btn gh-dialog-btn-primary"
              onClick={handleBatchImportConfirm}
              disabled={batchPreviewItems.length === 0 || isDelimiterMissing}>
              {t("queueBatchImportAction")}
            </button>
          </div>
        </DialogOverlay>
      )}

      {variableFill && (
        <VariableInputDialog
          key={variableFill.queue[0].id}
          variables={extractVariables(variableFill.queue[0].content)}
          subtitle={variableFill.queue[0].title}
          onConfirm={handleVariableFillConfirm}
          onCancel={handleVariableFillCancel}
        />
      )}
    </>
  )
}
