import { collectChangedElements } from "~utils/dom-mutations"
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react"

import type { QuickQuoteSupportMode, SiteAdapter } from "~adapters/base"
import { CheckIcon, CopyIcon, MoreHorizontalIcon } from "~components/icons"
import { QuoteIcon } from "~components/icons/QuoteIcon"
import { SafeSvgMarkup, Tooltip } from "~components/ui"
import { VariableInputDialog } from "~components/VariableInputDialog"
import { QUICK_QUOTE_REPLY_CHAIN_ID } from "~constants"
import {
  buildPromptChainQueueInputs,
  buildPromptChainAutoValues,
  extractPromptChainVariables,
  resolvePromptChainSteps,
  type ResolvedPromptChainStep,
  type PromptChainSelectionContext,
} from "~core/prompt-chain-runner"
import type { PromptChain, PromptQuoteReference } from "~core/prompt-action-types"
import type { PromptManager } from "~core/prompt-manager"
import {
  appendQuickQuoteMarker,
  extractQuickQuoteMarkerEntriesFromElement,
  rememberQuickQuoteReferenceForContent,
  removeQuickQuoteMarkerNodes,
  resolvePendingQuickQuoteMarkerEntriesFromElement,
} from "~core/quick-quote-marker"
import { createPromptQuoteReference, scrollToQuoteReference } from "~core/quick-quote-utils"
import { usePromptChainsStore } from "~stores/prompt-chains-store"
import { usePromptsStore } from "~stores/prompts-store"
import { useQueueStore } from "~stores/queue-store"
import { useSettingsStore } from "~stores/settings-store"
import {
  DOMToolkit,
  OPHEL_INTERACTION_LAYER_SELECTOR,
  isEditableKeyboardTarget,
} from "~utils/dom-toolkit"
import { t } from "~utils/i18n"
import { formatMarkdownQuote, type ParsedVariable } from "~utils/prompt-variables"
import { showToast } from "~utils/toast"

interface QuickQuoteActionsProps {
  adapter: SiteAdapter
  promptManager: PromptManager
}

interface SelectionState {
  text: string
  range: Range
  rect: DOMRect
}

interface PendingChainRun {
  chain: PromptChain
  selection: PromptChainSelectionContext
  variables: ParsedVariable[]
}

interface PendingQueueGateRun {
  chain: PromptChain
  selection: PromptChainSelectionContext
}

const MAX_SELECTION_LENGTH = 8000
const POPOVER_MARGIN = 10
const QUICK_QUOTE_STYLE_ID = "gh-quick-quote-host-styles"
const QUICK_QUOTE_PRIMARY_CHAIN_LIMIT = 3
const QUICK_QUOTE_CHIP_ROW_SELECTOR = ".gh-quick-quote-chip-row"
const QUICK_QUOTE_CHIP_SELECTOR = "button.gh-quick-quote-chip"
const OPHEL_QUICK_QUOTE_IGNORE_SELECTOR =
  "plasmo-csui, #ophel-userscript-root, #plasmo-shadow-container, .gh-root, .gh-main-panel"
const MAX_QUICK_QUOTE_SHADOW_DEPTH = 12

const safeMatchesSelector = (element: Element, selector: string): boolean => {
  if (!selector) return false
  try {
    return element.matches(selector)
  } catch {
    return false
  }
}

const isOphelOwnShadowHost = (host: Element): boolean => {
  const id = host.id || ""
  if (id === "ophel-userscript-root" || id === "plasmo-shadow-container") return true
  const tag = host.tagName?.toLowerCase()
  if (tag === "plasmo-csui") return true
  if (host.classList?.contains("gh-root") || host.classList?.contains("gh-main-panel")) return true
  if (host.hasAttribute("data-ophel-export-renderer")) return true
  return false
}

const shouldSkipQuickQuoteShadowHost = (
  host: Element,
  assistantResponseSelector?: string,
  checkAncestors = true,
): boolean => {
  if (isOphelOwnShadowHost(host)) return true
  if (!assistantResponseSelector) return false
  return checkAncestors
    ? isElementInsideSelectorAcrossShadow(host, assistantResponseSelector)
    : safeMatchesSelector(host, assistantResponseSelector)
}

const isElementInsideSelectorAcrossShadow = (element: Element, selector: string): boolean => {
  let current: Element | null = element
  while (current) {
    try {
      if (current.closest(selector)) return true
    } catch {
      return false
    }
    const root = current.getRootNode?.()
    if (
      typeof ShadowRoot !== "undefined" &&
      root instanceof ShadowRoot &&
      root.host instanceof Element
    ) {
      current = root.host
    } else {
      return false
    }
  }
  return false
}

/**
 * 收集受 mutation 影响的用户消息并使其快照缓存失效（含等待期内纯文本与非 <a> 子节点变化）。
 */
export function invalidateQuickQuoteSnapshotsForMutations(
  mutations: MutationRecord[],
  userQuerySelector: string,
  plainMessageSnapshots: WeakMap<HTMLElement, string>,
  options?: { shadow?: boolean; ignoreSelector?: string },
): Set<Element> {
  const invalidatedElements = collectChangedElements(
    mutations,
    userQuerySelector,
    options?.ignoreSelector || QUICK_QUOTE_CHIP_ROW_SELECTOR,
    { shadow: options?.shadow },
  )
  invalidatedElements.forEach((el) => {
    if (el instanceof HTMLElement) {
      plainMessageSnapshots.delete(el)
    }
  })
  return invalidatedElements
}

export interface ObserveQuickQuoteTargetRootsOptions {
  userQuerySelector: string
  assistantResponseSelector?: string
  shouldSkipMutationWork?: () => boolean
}

export interface QuickQuoteTargetObserverHandle {
  disconnect: () => void
  syncShadowRoots: () => void
}

/**
 * 为 QuickQuote 挂载目标根观察器：
 * - 非 Shadow DOM 站点：单观察器监听 target；
 * - Shadow DOM 站点：跳过 AI 回复子树，外层容器仅监听 childList（禁止对全页 AI 回复挂 characterData），
 *   仅对用户提问容器内部的 ShadowRoot 启用 characterData/属性监听，防抖等待期内直接早退避免双遍全子树扫描。
 */
export function observeQuickQuoteTargetRoots(
  target: Node,
  usesShadowDOM: boolean,
  observerOptions: MutationObserverInit,
  onMutations: (mutations: MutationRecord[]) => void,
  extraOptions?: ObserveQuickQuoteTargetRootsOptions,
): QuickQuoteTargetObserverHandle {
  if (!usesShadowDOM) {
    const observer = new MutationObserver(onMutations)
    observer.observe(target, observerOptions)
    return {
      disconnect: () => {
        observer.disconnect()
      },
      syncShadowRoots: () => {},
    }
  }

  const userQuerySelector = extraOptions?.userQuerySelector || ""
  const assistantResponseSelector = extraOptions?.assistantResponseSelector
  const shouldSkipMutationWork = extraOptions?.shouldSkipMutationWork
  const structuralOnlyOptions: MutationObserverInit = { childList: true, subtree: true }
  const userQueryLeafOptions: MutationObserverInit = {
    attributes: observerOptions.attributes,
    attributeFilter: observerOptions.attributeFilter,
    characterData: observerOptions.characterData,
    subtree: observerOptions.subtree ?? true,
  }
  const observersByRoot = new Map<Node, MutationObserver>()
  let shadowRootsDirty = false

  const getOptionsForRoot = (root: Node): MutationObserverInit => {
    if (userQuerySelector) {
      if (root instanceof Element && safeMatchesSelector(root, userQuerySelector)) {
        // childList 已由其所在外层根（target 或外层 ShadowRoot）统一覆盖，避免双重触发
        return root === target ? observerOptions : userQueryLeafOptions
      }
      if (
        typeof ShadowRoot !== "undefined" &&
        root instanceof ShadowRoot &&
        root.host instanceof Element &&
        isElementInsideSelectorAcrossShadow(root.host, userQuerySelector)
      ) {
        return observerOptions
      }
    }
    return structuralOnlyOptions
  }

  const walkNonSkippedSubtree = (node: Node, depth: number) => {
    if (depth > MAX_QUICK_QUOTE_SHADOW_DEPTH) return

    if (node instanceof Element) {
      // 遇到 AI 回复或 Ophel 自身宿主立即剪枝，绝不递归遍历其子树与嵌套 ShadowRoot
      if (shouldSkipQuickQuoteShadowHost(node, assistantResponseSelector, false)) {
        return
      }
      if (userQuerySelector && safeMatchesSelector(node, userQuerySelector)) {
        observeRoot(node)
      }
      if (node.shadowRoot) {
        observeRoot(node.shadowRoot)
        walkNonSkippedSubtree(node.shadowRoot, depth + 1)
      }
    }

    const children =
      (node as ParentNode).children && (node as ParentNode).children.length > 0
        ? Array.from((node as ParentNode).children)
        : Array.from(node.childNodes || []).filter(
            (child): child is Element => child instanceof Element,
          )

    for (const child of children) {
      walkNonSkippedSubtree(child, depth)
    }
  }

  const observeSubtreeShadowRoots = (root: Node) => {
    if (
      root instanceof Element &&
      shouldSkipQuickQuoteShadowHost(root, assistantResponseSelector, true)
    ) {
      return
    }
    walkNonSkippedSubtree(root, 0)
  }

  const pruneDisconnectedShadowObservers = () => {
    for (const [root, observer] of observersByRoot.entries()) {
      if (root === target) continue
      if (typeof ShadowRoot !== "undefined" && root instanceof ShadowRoot) {
        if (!root.host || !root.host.isConnected) {
          observer.disconnect()
          observersByRoot.delete(root)
        }
      } else if (root instanceof Element && !root.isConnected) {
        observer.disconnect()
        observersByRoot.delete(root)
      }
    }
  }

  const observeRoot = (root: Node) => {
    if (observersByRoot.has(root)) return
    const observer = new MutationObserver((mutations) => {
      // 防抖等待期内直接早退；若发生结构变更则记脏，待 renderReferenceChips 完成后统一补绑与清理
      if (shouldSkipMutationWork?.()) {
        if (mutations.some((mutation) => mutation.type === "childList")) {
          shadowRootsDirty = true
        }
        return
      }

      let hasRemovedNodes = false
      for (const mutation of mutations) {
        if (mutation.type !== "childList") continue
        if (mutation.removedNodes.length > 0) {
          hasRemovedNodes = true
        }
        for (const addedNode of mutation.addedNodes) {
          if (
            addedNode instanceof Element &&
            !shouldSkipQuickQuoteShadowHost(addedNode, assistantResponseSelector, true)
          ) {
            observeSubtreeShadowRoots(addedNode)
          }
        }
      }
      if (hasRemovedNodes) {
        pruneDisconnectedShadowObservers()
      }
      onMutations(mutations)
    })
    observer.observe(root, getOptionsForRoot(root))
    observersByRoot.set(root, observer)
  }

  const syncShadowRoots = () => {
    if (!shadowRootsDirty) return
    shadowRootsDirty = false
    pruneDisconnectedShadowObservers()
    observeSubtreeShadowRoots(target)
  }

  observeRoot(target)
  observeSubtreeShadowRoots(target)

  return {
    disconnect: () => {
      observersByRoot.forEach((observer) => observer.disconnect())
      observersByRoot.clear()
    },
    syncShadowRoots,
  }
}

const canUseOphelQuickQuote = (
  enabledSetting: boolean,
  adapterMode: QuickQuoteSupportMode,
): boolean => {
  if (!enabledSetting) return false
  // enabled 模式：完全启用 chips 和 popover
  if (adapterMode === "enabled") return true
  // native 模式：也启用 chips（用户主动使用 Ophel chain 时需要渲染锚点）
  // 虽然 native 站点有原生引用，但用户选择 Ophel chain 时，应该渲染 Ophel 的锚点
  if (adapterMode === "native") return true
  return false
}

const canUseQuickQuoteSelectionActions = (
  enabledSetting: boolean,
  adapterMode: QuickQuoteSupportMode,
  hasVisibleChains: boolean,
): boolean => {
  if (!enabledSetting) return false
  // enabled 模式：完全启用
  if (adapterMode === "enabled") return true
  // native 模式：有自定义 chains 时仍然显示（但会智能避让原生悬浮框）
  if (adapterMode === "native" && hasVisibleChains) return true
  return false
}

/**
 * 检查元素是否在视口中可见
 */
const isVisibleInViewport = (element: Element): boolean => {
  if (!(element instanceof HTMLElement)) return false
  const style = window.getComputedStyle(element)
  if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") {
    return false
  }
  const rect = element.getBoundingClientRect()
  return rect.width > 0 && rect.height > 0
}

const isInsideOphel = (element: Element | null): boolean =>
  Boolean(element?.closest(".gh-root, .gh-main-panel, " + OPHEL_INTERACTION_LAYER_SELECTOR))

/**
 * 计算 Ophel 悬浮框位置，智能避让原生悬浮框
 * @param rect 选区位置
 * @param adapter 站点适配器
 * @returns 悬浮框的 left 和 top 位置
 */
const calculatePopoverPosition = (
  rect: DOMRect,
  adapter: SiteAdapter,
): { left: number; top: number } => {
  const margin = POPOVER_MARGIN
  const defaultLeft = Math.min(
    window.innerWidth - margin,
    Math.max(margin, rect.left + rect.width / 2),
  )
  const defaultTop = Math.max(margin, rect.top - 48)

  // 仅在 native 模式下检测原生悬浮框
  const mode = adapter.getQuickQuoteSupportMode()
  if (mode !== "native") {
    return { left: defaultLeft, top: defaultTop }
  }

  // 查找原生悬浮框
  const nativeSelectors = adapter.getNativeQuotePopoverSelectors()
  if (nativeSelectors.length === 0) {
    return { left: defaultLeft, top: defaultTop }
  }

  let nativePopover: Element | null = null
  for (const selector of nativeSelectors) {
    const element = document.querySelector(selector)
    if (element && isVisibleInViewport(element)) {
      nativePopover = element
      break
    }
  }

  if (!nativePopover) {
    return { left: defaultLeft, top: defaultTop }
  }

  // 原生悬浮框存在，计算避让位置
  const nativeRect = nativePopover.getBoundingClientRect()

  // 策略 1: 如果原生悬浮框在选区上方，Ophel 放在选区下方
  if (nativeRect.bottom < rect.top) {
    return {
      left: defaultLeft,
      top: Math.min(window.innerHeight - margin - 48, rect.bottom + margin),
    }
  }

  // 策略 2: 如果原生悬浮框在选区下方，Ophel 放在选区上方
  if (nativeRect.top > rect.bottom) {
    return { left: defaultLeft, top: defaultTop }
  }

  // 策略 3: 如果原生悬浮框在选区左侧，Ophel 放在选区右侧
  if (nativeRect.right < rect.left) {
    return {
      left: Math.min(window.innerWidth - margin, rect.right + margin),
      top: Math.max(margin, rect.top),
    }
  }

  // 策略 4: 如果原生悬浮框在选区右侧，Ophel 放在选区左侧
  if (nativeRect.left > rect.right) {
    return {
      left: Math.max(margin, rect.left - 200), // 假设 Ophel 宽度约 200px
      top: Math.max(margin, rect.top),
    }
  }

  // 策略 5: 如果完全重叠，尝试放在右侧
  return {
    left: Math.min(window.innerWidth - margin, nativeRect.right + margin),
    top: Math.max(margin, rect.top),
  }
}

const isEditableElement = (element: HTMLElement): boolean => isEditableKeyboardTarget(element)

const getElementFromNode = (node: Node | null): HTMLElement | null => {
  if (!node) return null
  const element = node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement
  return element instanceof HTMLElement ? element : null
}

const isSelectionInConversation = (range: Range, adapter: SiteAdapter): boolean => {
  const element = getElementFromNode(range.commonAncestorContainer)
  if (!element) return false
  if (isInsideOphel(element)) return false
  if (isEditableElement(element)) return false
  if (element.closest("input, textarea, select, [contenteditable='true'], .ProseMirror"))
    return false

  const chatSelector = adapter.getChatContentSelectors().join(", ")
  if (chatSelector && element.closest(chatSelector)) return true

  const userQuerySelector = adapter.getUserQuerySelector()
  if (userQuerySelector && element.closest(userQuerySelector)) return true

  const responseSelector = adapter.getResponseContainerSelector()
  if (!responseSelector) return true

  return Array.from(document.querySelectorAll(responseSelector)).some((container) =>
    container.contains(element),
  )
}

const getSelectionRect = (range: Range): DOMRect | null => {
  const rects = Array.from(range.getClientRects()).filter(
    (rect) => rect.width > 0 && rect.height > 0,
  )
  return rects[rects.length - 1] || range.getBoundingClientRect() || null
}

const truncateText = (text: string, max = 72): string => {
  const normalized = text.replace(/\s+/g, " ").trim()
  return normalized.length > max ? `${normalized.slice(0, max)}...` : normalized
}

const findQuickQuoteChipHost = (message: HTMLElement, adapter: SiteAdapter): HTMLElement => {
  const host = adapter.getQuickQuoteChipHost(message)
  if (host instanceof HTMLElement && message.contains(host)) return host
  return message
}

const createQuickQuoteMessageScopeKey = (index: number, text: string): string => {
  const normalized = text.replace(/\s+/g, " ").trim()
  return `${index}:${normalized.length}:${normalized.slice(0, 120)}:${normalized.slice(-120)}`
}

const isDefaultQuickQuoteReplyChain = (chain: PromptChain): boolean =>
  chain.id === QUICK_QUOTE_REPLY_CHAIN_ID

// 选区工具栏按钮的悬浮说明：用户写了描述就用描述；内置的「引用回复」没有描述，用内置说明；其余只显示标题
const getChainTooltip = (chain: PromptChain): string =>
  chain.description?.trim() ||
  (isDefaultQuickQuoteReplyChain(chain) ? t("quickQuoteReplyHint") : chain.title)

// 有说明文字时 tooltip 始终可用；只有标题时仅在标题被截断才显示
const hasChainExplanation = (chain: PromptChain): boolean =>
  Boolean(chain.description?.trim()) || isDefaultQuickQuoteReplyChain(chain)

const canRunChainWithoutPromptQueue = (chain: PromptChain): boolean =>
  chain.steps.length > 0 && chain.steps.every((step) => step.runMode === "insert")

const buildDirectInsertChainContent = (resolvedSteps: ResolvedPromptChainStep[]): string => {
  let hasFullQuoteMarker = false

  return resolvedSteps
    .map((resolvedStep) => {
      const quoteMarkerKind = resolvedStep.quoteRef
        ? hasFullQuoteMarker
          ? "ref"
          : "full"
        : undefined

      if (quoteMarkerKind === "full") {
        hasFullQuoteMarker = true
      }

      return appendQuickQuoteMarker(
        resolvedStep.content,
        resolvedStep.quoteRef,
        quoteMarkerKind ? { kind: quoteMarkerKind } : undefined,
      )
    })
    .join("\n\n")
}

const getQuickQuoteChipRow = (message: HTMLElement, host: HTMLElement): HTMLElement => {
  const existing = message.querySelector(QUICK_QUOTE_CHIP_ROW_SELECTOR)
  const row = existing instanceof HTMLElement ? existing : document.createElement("span")

  row.className = "gh-quick-quote-chip-row"

  if (row.parentElement !== host || host.firstElementChild !== row) {
    host.prepend(row)
  }

  return row
}

const LETTER_COLORS = [
  "#4285f4",
  "#ea4335",
  "#fbbc04",
  "#34a853",
  "#ff6d01",
  "#46bdc6",
  "#7b61ff",
  "#e91e63",
]

const ChainLetterFallback: React.FC<{ title: string }> = ({ title }) => {
  const letter = title.trim().charAt(0) || "C"
  let hash = 0
  for (let i = 0; i < title.length; i++) hash = title.charCodeAt(i) + ((hash << 5) - hash)
  const color = LETTER_COLORS[Math.abs(hash) % LETTER_COLORS.length]
  return (
    <span className="gh-quick-quote-letter" style={{ background: color }}>
      {letter}
    </span>
  )
}

const injectQuickQuoteHostStyles = (root: Document | ShadowRoot) => {
  if (root.querySelector(`#${QUICK_QUOTE_STYLE_ID}`)) return

  const style = document.createElement("style")
  style.id = QUICK_QUOTE_STYLE_ID
  style.textContent = `
    .gh-quick-quote-chip-row {
      box-sizing: border-box !important;
      display: flex !important;
      align-items: center !important;
      justify-content: flex-start !important;
      flex-wrap: wrap !important;
      gap: 4px !important;
      width: fit-content !important;
      max-width: 100% !important;
      margin: 0 0 6px !important;
      padding: 0 !important;
      pointer-events: auto !important;
    }
    button.gh-quick-quote-chip {
      all: unset !important;
      box-sizing: border-box !important;
      display: inline-flex !important;
      align-items: center !important;
      gap: 6px !important;
      width: fit-content !important;
      max-width: min(360px, 100%) !important;
      margin: 0 !important;
      padding: 4px 8px !important;
      border: 1px solid rgba(66, 133, 244, 0.28) !important;
      border-radius: 8px !important;
      background: rgba(66, 133, 244, 0.07) !important;
      color: var(--gh-primary, #2563eb) !important;
      font: 500 12px/1.35 system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif !important;
      letter-spacing: 0 !important;
      vertical-align: baseline !important;
      cursor: pointer !important;
      user-select: none !important;
    }
    button.gh-quick-quote-chip::before {
      content: "";
      width: 2px;
      height: 14px;
      flex: 0 0 2px;
      border-radius: 999px;
      background: rgba(66, 133, 244, 0.72);
    }
    button.gh-quick-quote-chip:hover {
      background: rgba(66, 133, 244, 0.12) !important;
      border-color: rgba(66, 133, 244, 0.45) !important;
      color: #1d4ed8 !important;
    }
    .gh-quick-quote-chip-text {
      min-width: 0 !important;
      overflow: hidden !important;
      text-overflow: ellipsis !important;
      white-space: nowrap !important;
    }
    .gh-quick-quote-source-highlight {
      outline: 2px solid rgba(66, 133, 244, 0.75) !important;
      outline-offset: 4px !important;
      animation: gh-quick-quote-source-pulse 2.4s ease;
    }
    ::highlight(gh-quick-quote-source-text) {
      background: rgba(66, 133, 244, 0.28);
      color: inherit;
    }
    @media (prefers-color-scheme: dark) {
      button.gh-quick-quote-chip {
        background: rgba(96, 165, 250, 0.13) !important;
        border-color: rgba(147, 197, 253, 0.34) !important;
        color: #bfdbfe !important;
      }
      button.gh-quick-quote-chip:hover {
        background: rgba(96, 165, 250, 0.2) !important;
        color: #dbeafe !important;
      }
      ::highlight(gh-quick-quote-source-text) {
        background: rgba(96, 165, 250, 0.34);
        color: inherit;
      }
    }
    @keyframes gh-quick-quote-source-pulse {
      0%, 100% { box-shadow: 0 0 0 rgba(66, 133, 244, 0); }
      30% { box-shadow: 0 0 0 8px rgba(66, 133, 244, 0.16); }
    }
  `

  if (root instanceof Document) {
    root.head.appendChild(style)
  } else {
    root.prepend(style)
  }
}

export const QuickQuoteRenderer: React.FC<{ adapter: SiteAdapter; enabled: boolean }> = ({
  adapter,
  enabled,
}) => {
  const renderTimeoutRef = useRef<number | null>(null)
  const syncShadowRootsRef = useRef<(() => void) | null>(null)
  const isRenderingRef = useRef(false)
  const quoteReferenceRegistryRef = useRef(new Map<string, PromptQuoteReference>())
  const knownUserMessageElementsRef = useRef(new WeakSet<HTMLElement>())
  const knownUserMessageKeysRef = useRef(new Set<string>())
  const plainMessageSnapshotsRef = useRef(new WeakMap<HTMLElement, string>())
  const hasRenderedOnceRef = useRef(false)
  const renderedSessionIdRef = useRef<string | null>(null)

  const removeRenderedChips = useCallback(() => {
    const userQuerySelector = adapter.getUserQuerySelector()
    if (!userQuerySelector) return

    const userMessages =
      (DOMToolkit.query(userQuerySelector, {
        all: true,
        shadow: adapter.usesShadowDOM(),
      }) as Element[]) || []
    userMessages.forEach((message) => {
      if (!(message instanceof HTMLElement)) return
      message.querySelectorAll(QUICK_QUOTE_CHIP_ROW_SELECTOR).forEach((row) => row.remove())
      delete message.dataset.ghQuickQuoteRefs
    })
  }, [adapter])

  const resetRenderedState = useCallback(() => {
    removeRenderedChips()
    knownUserMessageElementsRef.current = new WeakSet<HTMLElement>()
    knownUserMessageKeysRef.current = new Set<string>()
    plainMessageSnapshotsRef.current = new WeakMap<HTMLElement, string>()
    quoteReferenceRegistryRef.current.clear()
    renderedSessionIdRef.current = null
    hasRenderedOnceRef.current = false
  }, [removeRenderedChips])

  const renderReferenceChips = useCallback(() => {
    if (!enabled) return
    // 防止并发渲染
    if (isRenderingRef.current) return
    isRenderingRef.current = true

    try {
      const userQuerySelector = adapter.getUserQuerySelector()
      if (!userQuerySelector) return

      const sessionId = adapter.getSessionId()
      const siteId = adapter.getSiteId()
      if (renderedSessionIdRef.current !== sessionId) {
        renderedSessionIdRef.current = sessionId
        knownUserMessageElementsRef.current = new WeakSet<HTMLElement>()
        knownUserMessageKeysRef.current = new Set<string>()
        plainMessageSnapshotsRef.current = new WeakMap<HTMLElement, string>()
        quoteReferenceRegistryRef.current.clear()
        hasRenderedOnceRef.current = false
      }

      injectQuickQuoteHostStyles(document)

      const userMessages =
        (DOMToolkit.query(userQuerySelector, {
          all: true,
          shadow: adapter.usesShadowDOM(),
        }) as Element[]) || []
      const knownElements = knownUserMessageElementsRef.current
      const knownKeys = knownUserMessageKeysRef.current
      const plainMessageSnapshots = plainMessageSnapshotsRef.current
      const usesShadowDOM = adapter.usesShadowDOM()
      const messageSnapshots: Array<{
        message: HTMLElement
        visibleText: string
        scopeKey: string
        isKnown: boolean
      }> = []

      userMessages.forEach((message, index) => {
        if (!(message instanceof HTMLElement)) return

        const rawText = message.textContent || ""
        // 历史已验证不含引用标记的普通提问且文本未变更时直接跳过，避免长对话每轮对旧消息重复 cloneNode 提取文本；
        // Shadow DOM 站点（如 Gemini Enterprise）真实文本在 ShadowRoot 内，外层 textContent 恒空，不走该快路径。
        if (
          !usesShadowDOM &&
          hasRenderedOnceRef.current &&
          knownElements.has(message) &&
          !message.dataset.ghQuickQuoteRefs &&
          plainMessageSnapshots.get(message) === rawText
        ) {
          return
        }

        const visibleText = adapter.extractUserQueryText(message)
        const scopeKey = createQuickQuoteMessageScopeKey(index, visibleText || rawText)
        messageSnapshots.push({
          message,
          visibleText,
          scopeKey,
          isKnown: knownElements.has(message) || knownKeys.has(scopeKey),
        })
      })

      if (messageSnapshots.length === 0) {
        hasRenderedOnceRef.current = true
        return
      }

      const markerEntriesByMessage = new Map<
        HTMLElement,
        ReturnType<typeof extractQuickQuoteMarkerEntriesFromElement>
      >()
      const quoteReferenceRegistry = quoteReferenceRegistryRef.current
      const messageSnapshotsInReverse = [...messageSnapshots].reverse()

      messageSnapshotsInReverse.forEach(({ message, visibleText, scopeKey, isKnown }) => {
        const markerEntries = extractQuickQuoteMarkerEntriesFromElement(message)
        const fallbackEntries =
          markerEntries.length === 0
            ? resolvePendingQuickQuoteMarkerEntriesFromElement(message, visibleText, {
                allowMarkerlessMatch: hasRenderedOnceRef.current && !isKnown,
                currentSessionId: sessionId,
                currentSiteId: siteId,
                markerlessScopeKey: scopeKey,
              })
            : []
        const allMarkerEntries = [...markerEntries, ...fallbackEntries]
        markerEntriesByMessage.set(message, allMarkerEntries)
        allMarkerEntries.forEach((entry) => {
          if (entry.reference) {
            quoteReferenceRegistry.set(entry.id, entry.reference)
          }
        })
      })

      messageSnapshots.forEach(({ message }) => {
        const renderedIds = new Set(
          Array.from(message.querySelectorAll<HTMLButtonElement>(QUICK_QUOTE_CHIP_SELECTOR))
            .map((chip) => chip.dataset.ghQuickQuoteRefId)
            .filter((id): id is string => Boolean(id)),
        )
        const markerEntries = markerEntriesByMessage.get(message) || []
        const markerReferences = markerEntries
          .map((entry) => entry.reference || quoteReferenceRegistry.get(entry.id))
          .filter((reference): reference is PromptQuoteReference => Boolean(reference))
        const hasUnresolvedRef = markerEntries.some(
          (entry) => !entry.reference && !quoteReferenceRegistry.has(entry.id),
        )
        if (!hasUnresolvedRef) {
          removeQuickQuoteMarkerNodes(message)
        }

        const referencesToRender = markerReferences.filter(
          (reference, index, source) =>
            !renderedIds.has(reference.id) &&
            source.findIndex((item) => item.id === reference.id) === index,
        )

        const existingChipRow = message.querySelector(QUICK_QUOTE_CHIP_ROW_SELECTOR)
        if (existingChipRow instanceof HTMLElement && renderedIds.size > 0) {
          getQuickQuoteChipRow(message, findQuickQuoteChipHost(message, adapter))
        }

        if (referencesToRender.length === 0) return

        const chipRow = getQuickQuoteChipRow(message, findQuickQuoteChipHost(message, adapter))

        const root = message.getRootNode()
        if (root instanceof Document || root instanceof ShadowRoot) {
          injectQuickQuoteHostStyles(root)
        }

        const fragment = document.createDocumentFragment()
        referencesToRender.forEach((reference) => {
          const chip = document.createElement("button")
          chip.type = "button"
          chip.className = "gh-quick-quote-chip"
          chip.dataset.ghQuickQuoteRefId = reference.id
          chip.title = t("quickQuoteJumpToSource")
          const label = document.createElement("span")
          label.className = "gh-quick-quote-chip-text"
          label.textContent = truncateText(reference.selectedText)
          chip.append(label)
          chip.addEventListener("click", (event) => {
            event.preventDefault()
            event.stopPropagation()
            const ok = scrollToQuoteReference(reference, adapter)
            if (!ok) showToast(t("quickQuoteSourceNotFound"), 2400)
          })

          fragment.append(chip)
          renderedIds.add(reference.id)
        })

        chipRow.append(fragment)
        message.dataset.ghQuickQuoteRefs = Array.from(renderedIds).join(",")
      })

      messageSnapshots.forEach(({ message, scopeKey }) => {
        knownElements.add(message)
        knownKeys.add(scopeKey)
        const entries = markerEntriesByMessage.get(message) || []
        if (!usesShadowDOM && entries.length === 0 && !message.dataset.ghQuickQuoteRefs) {
          // 读取 removeQuickQuoteMarkerNodes 清理后的最新文本，避免残留标记被删后下轮多扫一次
          plainMessageSnapshots.set(message, message.textContent || "")
        } else {
          plainMessageSnapshots.delete(message)
        }
      })
      hasRenderedOnceRef.current = true
    } finally {
      isRenderingRef.current = false
      // 放在 finally 中，确保即便当前轮无消息早退也能补绑防抖等待期内新挂载的外层 ShadowHost
      syncShadowRootsRef.current?.()
    }
  }, [adapter, enabled])

  // 防抖渲染函数
  const debouncedRender = useCallback(() => {
    if (renderTimeoutRef.current !== null) return
    renderTimeoutRef.current = window.setTimeout(() => {
      renderTimeoutRef.current = null
      renderReferenceChips()
    }, 100)
  }, [renderReferenceChips])

  useEffect(() => {
    if (!enabled) {
      resetRenderedState()
      return
    }

    // 初始渲染
    renderReferenceChips()

    const usesShadowDOM = adapter.usesShadowDOM()
    const responseSelector = adapter.getResponseContainerSelector()
    const target =
      adapter.getObserveTarget() ||
      (responseSelector
        ? (DOMToolkit.query(responseSelector, { shadow: usesShadowDOM }) as Element | null)
        : null) ||
      document.body

    const userQuerySelector = adapter.getUserQuerySelector()
    if (!userQuerySelector) return

    const assistantResponseSelector = adapter.getExportConfig()?.assistantResponseSelector || ""
    const ignoreSelector = assistantResponseSelector
      ? `${QUICK_QUOTE_CHIP_ROW_SELECTOR}, ${OPHEL_QUICK_QUOTE_IGNORE_SELECTOR}, ${assistantResponseSelector}`
      : `${QUICK_QUOTE_CHIP_ROW_SELECTOR}, ${OPHEL_QUICK_QUOTE_IGNORE_SELECTOR}`

    const observerHandle = observeQuickQuoteTargetRoots(
      target,
      usesShadowDOM,
      // 引用标记只出现在文本、子节点或 a[href][title]，不监听高频的 class/style 属性变更
      {
        attributes: true,
        attributeFilter: ["href", "title"],
        characterData: true,
        childList: true,
        subtree: true,
      },
      (mutations) => {
        // 等待期内：Shadow DOM 站点不使用 plainMessageSnapshots 快路径，直接早退避免重复全子树扫描；
        // 非 Shadow DOM 站点仅做轻量级快照失效（不穿透 Shadow、无 querySelectorAll("*")）。
        if (renderTimeoutRef.current !== null) {
          if (!usesShadowDOM) {
            invalidateQuickQuoteSnapshotsForMutations(
              mutations,
              userQuerySelector,
              plainMessageSnapshotsRef.current,
              { shadow: false, ignoreSelector },
            )
          }
          return
        }
        // 引用标记只存在于用户消息，AI 逐字输出和我们自己的 chip 不需要重扫历史。
        const changedElements = invalidateQuickQuoteSnapshotsForMutations(
          mutations,
          userQuerySelector,
          plainMessageSnapshotsRef.current,
          { shadow: usesShadowDOM, ignoreSelector },
        )
        if (changedElements.size > 0) {
          debouncedRender()
        }
      },
      {
        userQuerySelector,
        assistantResponseSelector: assistantResponseSelector || undefined,
        shouldSkipMutationWork: () => renderTimeoutRef.current !== null,
      },
    )
    syncShadowRootsRef.current = observerHandle.syncShadowRoots

    return () => {
      syncShadowRootsRef.current = null
      observerHandle.disconnect()
      if (renderTimeoutRef.current !== null) {
        window.clearTimeout(renderTimeoutRef.current)
        renderTimeoutRef.current = null
      }
    }
  }, [adapter, debouncedRender, enabled, renderReferenceChips, resetRenderedState])

  return null
}

export const QuickQuoteActions: React.FC<QuickQuoteActionsProps> = ({ adapter, promptManager }) => {
  const chains = usePromptChainsStore((state) => state.chains)
  const updateChainLastUsed = usePromptChainsStore((state) => state.updateLastUsed)
  const prompts = usePromptsStore((state) => state.prompts)
  const promptQueueEnabled = useSettingsStore(
    (state) => state.settings.features?.prompts?.promptQueue ?? false,
  )
  const quickQuoteEnabledSetting = useSettingsStore(
    (state) => state.settings.features?.prompts?.quickQuoteEnabled ?? true,
  )
  const updatePromptQueueSetting = useSettingsStore((state) => state.updateDeepSetting)
  const enqueueMany = useQueueStore((state) => state.enqueueMany)
  const [selectionState, setSelectionState] = useState<SelectionState | null>(null)
  const [pendingChainRun, setPendingChainRun] = useState<PendingChainRun | null>(null)
  const [pendingQueueGateRun, setPendingQueueGateRun] = useState<PendingQueueGateRun | null>(null)
  const [chainMenuOpen, setChainMenuOpen] = useState(false)
  const [queueGateVisible, setQueueGateVisible] = useState(false)
  const [copySucceeded, setCopySucceeded] = useState(false)
  const isMouseSelectingRef = useRef(false)
  const copyFeedbackTimerRef = useRef<number | null>(null)

  const visibleChains = useMemo(
    () =>
      chains
        .map((chain, index) => ({ chain, index }))
        .filter(({ chain }) => chain.showInSelectionPopover)
        .sort((a, b) => {
          const lastUsedDiff = (b.chain.lastUsedAt ?? 0) - (a.chain.lastUsedAt ?? 0)
          return lastUsedDiff || a.index - b.index
        })
        .map(({ chain }) => chain),
    [chains],
  )
  const primaryChains = visibleChains.slice(0, QUICK_QUOTE_PRIMARY_CHAIN_LIMIT)
  const overflowChains = visibleChains.slice(QUICK_QUOTE_PRIMARY_CHAIN_LIMIT)
  const hasUserVisibleChains = visibleChains.some((chain) => !isDefaultQuickQuoteReplyChain(chain))
  const quickQuoteSupportMode = useMemo(() => adapter.getQuickQuoteSupportMode(), [adapter])
  const quickQuoteEnabled = useMemo(
    () => canUseOphelQuickQuote(quickQuoteEnabledSetting, quickQuoteSupportMode),
    [quickQuoteEnabledSetting, quickQuoteSupportMode],
  )
  const selectionActionsEnabled = useMemo(
    () =>
      canUseQuickQuoteSelectionActions(
        quickQuoteEnabledSetting,
        quickQuoteSupportMode,
        hasUserVisibleChains,
      ),
    [hasUserVisibleChains, quickQuoteEnabledSetting, quickQuoteSupportMode],
  )

  const clearSelection = useCallback(() => {
    setSelectionState(null)
    const selection = window.getSelection()
    selection?.removeAllRanges()
  }, [])

  const refreshSelection = useCallback(() => {
    if (!selectionActionsEnabled) {
      setSelectionState(null)
      return
    }

    const selection = window.getSelection()
    if (!selection || selection.rangeCount === 0 || selection.isCollapsed) {
      setSelectionState(null)
      return
    }

    const text = selection.toString().trim()
    if (!text || text.length > MAX_SELECTION_LENGTH) {
      setSelectionState(null)
      return
    }

    const range = selection.getRangeAt(0).cloneRange()
    if (!isSelectionInConversation(range, adapter)) {
      setSelectionState(null)
      return
    }

    const rect = getSelectionRect(range)
    if (!rect || rect.width === 0 || rect.height === 0) {
      setSelectionState(null)
      return
    }

    // Native 模式：延迟显示 Ophel 悬浮框，给原生悬浮框优先渲染的机会
    const mode = adapter.getQuickQuoteSupportMode()
    if (mode === "native") {
      setTimeout(() => {
        // 再次检查选区是否仍然有效
        const currentSelection = window.getSelection()
        if (
          currentSelection &&
          !currentSelection.isCollapsed &&
          currentSelection.toString().trim() === text
        ) {
          setSelectionState({ text, range, rect })
        }
      }, 100)
    } else {
      setSelectionState({ text, range, rect })
    }
  }, [adapter, selectionActionsEnabled])

  useEffect(() => {
    if (!selectionState || overflowChains.length === 0) {
      setChainMenuOpen(false)
    }
  }, [overflowChains.length, selectionState])

  useEffect(() => {
    setCopySucceeded(false)
    if (copyFeedbackTimerRef.current !== null) {
      window.clearTimeout(copyFeedbackTimerRef.current)
      copyFeedbackTimerRef.current = null
    }
  }, [selectionState?.text])

  useEffect(
    () => () => {
      if (copyFeedbackTimerRef.current !== null) {
        window.clearTimeout(copyFeedbackTimerRef.current)
      }
    },
    [],
  )

  useEffect(() => {
    if (!selectionState) {
      setQueueGateVisible(false)
      setPendingQueueGateRun(null)
      return
    }

    if (promptQueueEnabled) {
      setQueueGateVisible(false)
      setPendingQueueGateRun(null)
    }
  }, [promptQueueEnabled, selectionState])

  useEffect(() => {
    if (!selectionActionsEnabled) {
      setSelectionState(null)
      setPendingChainRun(null)
      return
    }

    const clearCollapsedSelection = () => {
      const selection = window.getSelection()
      if (!selection || selection.rangeCount === 0 || selection.isCollapsed) {
        setSelectionState(null)
      }
    }
    const hidePopover = () => setSelectionState(null)
    const handleMouseDown = (event: MouseEvent) => {
      if (event.button !== 0) return
      const target = event.target instanceof Element ? event.target : null
      if (isInsideOphel(target)) return
      isMouseSelectingRef.current = true
      setSelectionState(null)
    }
    const handleMouseUp = (event: MouseEvent) => {
      if (event.button !== 0 || !isMouseSelectingRef.current) return
      isMouseSelectingRef.current = false
      window.setTimeout(refreshSelection, 0)
    }
    const scheduleKeyboardRefresh = () => window.setTimeout(refreshSelection, 0)

    document.addEventListener("selectionchange", clearCollapsedSelection)
    document.addEventListener("mousedown", handleMouseDown)
    document.addEventListener("mouseup", handleMouseUp)
    document.addEventListener("keyup", scheduleKeyboardRefresh)
    window.addEventListener("scroll", hidePopover, true)
    window.addEventListener("resize", hidePopover)

    return () => {
      document.removeEventListener("selectionchange", clearCollapsedSelection)
      document.removeEventListener("mousedown", handleMouseDown)
      document.removeEventListener("mouseup", handleMouseUp)
      document.removeEventListener("keyup", scheduleKeyboardRefresh)
      window.removeEventListener("scroll", hidePopover, true)
      window.removeEventListener("resize", hidePopover)
    }
  }, [refreshSelection, selectionActionsEnabled])

  const createSelectionContext = useCallback((): PromptChainSelectionContext | null => {
    if (!selectionState) return null
    const quoteRef = quickQuoteEnabled
      ? createPromptQuoteReference({
          selectedText: selectionState.text,
          adapter,
          range: selectionState.range,
        })
      : null

    return {
      selectedText: selectionState.text,
      quoteText: formatMarkdownQuote(selectionState.text),
      quoteRef: quoteRef || undefined,
    }
  }, [adapter, quickQuoteEnabled, selectionState])

  const openPromptQueueSettings = useCallback(() => {
    setQueueGateVisible(false)
    setPendingQueueGateRun(null)
    window.dispatchEvent(
      new CustomEvent("ophel:navigateSettingsPage", {
        detail: { settingId: "prompt-queue" },
      }),
    )
  }, [])

  const handleCopy = useCallback(async () => {
    if (!selectionState) return

    try {
      await navigator.clipboard.writeText(selectionState.text)
      setCopySucceeded(true)
      showToast(t("copySuccess"), 1500)
      if (copyFeedbackTimerRef.current !== null) {
        window.clearTimeout(copyFeedbackTimerRef.current)
      }
      copyFeedbackTimerRef.current = window.setTimeout(() => {
        setCopySucceeded(false)
        copyFeedbackTimerRef.current = null
      }, 1500)
    } catch (error) {
      console.error("[QuickQuote] Copy failed:", error)
      showToast(t("copyFailed"), 1800)
    }
  }, [selectionState])

  const handleQuote = useCallback(async () => {
    if (!selectionState) return

    const content = formatMarkdownQuote(selectionState.text) + "\n\n"
    const selection = createSelectionContext()
    rememberQuickQuoteReferenceForContent(content, selection?.quoteRef)
    const contentWithMarker = appendQuickQuoteMarker(content, selection?.quoteRef)
    const inserted = await promptManager.insertPrompt(contentWithMarker)
    if (!inserted) {
      showToast(t("insertFailed"))
      return
    }

    showToast(t("quickQuoteInserted"), 1800)
    clearSelection()
  }, [clearSelection, createSelectionContext, promptManager, selectionState])

  const runChain = useCallback(
    async (
      chain: PromptChain,
      selection: PromptChainSelectionContext,
      values: Record<string, string>,
    ) => {
      const resolvedSteps = resolvePromptChainSteps({ chain, prompts, selection, values })
      if (resolvedSteps.length === 0) {
        showToast(t("promptEnqueueEmpty"), 2500)
        return
      }

      const isInsertOnly = resolvedSteps.every(
        (resolvedStep) => resolvedStep.step.runMode === "insert",
      )
      if (isInsertOnly) {
        const visibleContent = resolvedSteps
          .map((resolvedStep) => resolvedStep.content)
          .join("\n\n")
        const quoteRef = resolvedSteps.find((resolvedStep) => resolvedStep.quoteRef)?.quoteRef
        rememberQuickQuoteReferenceForContent(visibleContent, quoteRef)
        const inserted = await promptManager.insertPrompt(
          buildDirectInsertChainContent(resolvedSteps),
        )
        if (!inserted) {
          showToast(t("insertFailed"))
          return
        }

        updateChainLastUsed(chain.id)
        showToast(t("quickQuoteInserted"), 1800)
        clearSelection()
        return
      }

      const isPromptQueueEnabled =
        useSettingsStore.getState().settings.features?.prompts?.promptQueue ?? false
      if (!isPromptQueueEnabled) {
        setPendingQueueGateRun({ chain, selection })
        setQueueGateVisible(true)
        return
      }

      const queueInputs = buildPromptChainQueueInputs(chain, resolvedSteps)
      const items = enqueueMany(queueInputs)
      updateChainLastUsed(chain.id)
      showToast(t("quickQuoteChainQueued", { count: String(items.length) }), 2500)
      clearSelection()
    },
    [clearSelection, enqueueMany, promptManager, prompts, updateChainLastUsed],
  )

  const prepareChainRun = useCallback(
    (chain: PromptChain, selection: PromptChainSelectionContext) => {
      const autoValues = buildPromptChainAutoValues(selection)
      const variables = extractPromptChainVariables(chain, prompts, autoValues)
      if (variables.length > 0) {
        setPendingChainRun({ chain, selection, variables })
        return
      }

      runChain(chain, selection, {})
    },
    [prompts, runChain],
  )

  const enablePromptQueue = useCallback(() => {
    const pendingRun = pendingQueueGateRun
    updatePromptQueueSetting("features", "prompts", "promptQueue", true)
    setQueueGateVisible(false)
    setPendingQueueGateRun(null)
    showToast(t("chainQueueEnabledToast"), 1800)

    if (pendingRun) {
      prepareChainRun(pendingRun.chain, pendingRun.selection)
    }
  }, [pendingQueueGateRun, prepareChainRun, updatePromptQueueSetting])

  const handleRunChain = useCallback(
    (chain: PromptChain) => {
      if (!selectionState) return
      setChainMenuOpen(false)

      const selection = createSelectionContext()
      if (!selection) return

      if (!promptQueueEnabled && !canRunChainWithoutPromptQueue(chain)) {
        setPendingChainRun(null)
        setPendingQueueGateRun({ chain, selection })
        setQueueGateVisible(true)
        return
      }

      prepareChainRun(chain, selection)
    },
    [createSelectionContext, prepareChainRun, promptQueueEnabled, selectionState],
  )

  const popoverStyle = useMemo<React.CSSProperties>(() => {
    if (!selectionState) return {}
    const { left, top } = calculatePopoverPosition(selectionState.rect, adapter)
    return { left, top }
  }, [selectionState, adapter])

  // 动态调整位置以避让原生悬浮框（延迟检测）
  useEffect(() => {
    if (!selectionState) return
    const mode = adapter.getQuickQuoteSupportMode()
    if (mode !== "native") return

    const adjustPosition = () => {
      const nativeSelectors = adapter.getNativeQuotePopoverSelectors()
      if (nativeSelectors.length === 0) return

      let nativePopover: Element | null = null
      for (const selector of nativeSelectors) {
        const element = document.querySelector(selector)
        if (element && isVisibleInViewport(element)) {
          nativePopover = element
          break
        }
      }

      if (nativePopover) {
        // 检测到原生悬浮框，重新计算位置
        const popoverElement = document.querySelector(".gh-quick-quote-popover")
        if (popoverElement instanceof HTMLElement) {
          const { left, top } = calculatePopoverPosition(selectionState.rect, adapter)
          popoverElement.style.left = `${left}px`
          popoverElement.style.top = `${top}px`
        }
      }
    }

    // 延迟检测，给原生悬浮框渲染时间
    const timer = setTimeout(adjustPosition, 100)
    return () => clearTimeout(timer)
  }, [selectionState, adapter])

  if (!selectionState && !pendingChainRun) {
    return <QuickQuoteRenderer adapter={adapter} enabled={quickQuoteEnabled} />
  }

  return (
    <>
      <QuickQuoteRenderer adapter={adapter} enabled={quickQuoteEnabled} />
      {selectionState && (
        <div
          className="gh-quick-quote-popover gh-interactive"
          style={popoverStyle}
          onMouseDown={(event) => {
            event.preventDefault()
            event.stopPropagation()
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") setChainMenuOpen(false)
          }}>
          {quickQuoteEnabled && (
            <>
              <Tooltip
                content={copySucceeded ? t("copySuccess") : t("copy")}
                triggerStyle={{ flex: "0 0 auto" }}>
                <button
                  className={`gh-quick-quote-action gh-quick-quote-copy-action${
                    copySucceeded ? " active" : ""
                  }`}
                  aria-label={copySucceeded ? t("copySuccess") : t("copy")}
                  onClick={() => void handleCopy()}>
                  {copySucceeded ? <CheckIcon size={15} /> : <CopyIcon size={15} />}
                </button>
              </Tooltip>
              <Tooltip content={t("quickQuoteQuoteHint")} triggerStyle={{ flex: "0 0 auto" }}>
                <button className="gh-quick-quote-action" onClick={() => void handleQuote()}>
                  <QuoteIcon size={15} />
                  <span>{t("quickQuoteQuote")}</span>
                </button>
              </Tooltip>
            </>
          )}
          {quickQuoteEnabled && primaryChains.length > 0 && (
            <span className="gh-quick-quote-divider" />
          )}
          {primaryChains.map((chain) => (
            <Tooltip
              key={chain.id}
              content={getChainTooltip(chain)}
              showOnlyWhenTruncated={!hasChainExplanation(chain)}
              triggerStyle={{ flex: "0 1 110px", maxWidth: "120px", minWidth: 0 }}>
              <button
                className="gh-quick-quote-action icon-only"
                style={{ width: "100%" }}
                onClick={() => handleRunChain(chain)}>
                <SafeSvgMarkup
                  className="gh-quick-quote-svg"
                  svg={chain.iconSvg}
                  fallback={<ChainLetterFallback title={chain.title} />}
                />
                <span>{chain.title}</span>
              </button>
            </Tooltip>
          ))}
          {overflowChains.length > 0 && (
            <span className="gh-quick-quote-more-wrap">
              <Tooltip
                content={`${t("floatingToolbarMore")} (${overflowChains.length})`}
                triggerStyle={{ flex: "0 0 auto" }}>
                <button
                  type="button"
                  className={`gh-quick-quote-action gh-quick-quote-more-trigger${
                    chainMenuOpen ? " active" : ""
                  }`}
                  aria-haspopup="menu"
                  aria-expanded={chainMenuOpen}
                  onClick={() => setChainMenuOpen((open) => !open)}>
                  <MoreHorizontalIcon size={15} />
                  <span>+{overflowChains.length}</span>
                </button>
              </Tooltip>
              {chainMenuOpen && (
                <div className="gh-quick-quote-more-menu" role="menu">
                  {overflowChains.map((chain) => (
                    <Tooltip
                      key={chain.id}
                      content={getChainTooltip(chain)}
                      showOnlyWhenTruncated={!hasChainExplanation(chain)}
                      triggerStyle={{ display: "block" }}>
                      <button
                        type="button"
                        className="gh-quick-quote-more-item"
                        role="menuitem"
                        onClick={() => handleRunChain(chain)}>
                        <SafeSvgMarkup
                          className="gh-quick-quote-svg"
                          svg={chain.iconSvg}
                          fallback={<ChainLetterFallback title={chain.title} />}
                        />
                        <span>{chain.title}</span>
                      </button>
                    </Tooltip>
                  ))}
                </div>
              )}
            </span>
          )}
          {queueGateVisible && (
            <div className="gh-quick-quote-queue-gate">
              <div className="gh-quick-quote-queue-gate-copy">
                <div className="gh-quick-quote-queue-gate-title">
                  {t("chainQueueRequiredTitle")}
                </div>
                <div className="gh-quick-quote-queue-gate-description">
                  {t("chainQueueRunRequiredDescription")}
                </div>
              </div>
              <div className="gh-quick-quote-queue-gate-actions">
                <button type="button" onClick={enablePromptQueue}>
                  {t("chainQueueEnableAndRun")}
                </button>
                <button type="button" onClick={openPromptQueueSettings}>
                  {t("chainQueueViewSettings")}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {pendingChainRun && (
        <VariableInputDialog
          variables={pendingChainRun.variables}
          onConfirm={(values) => {
            const { chain, selection } = pendingChainRun
            setPendingChainRun(null)
            runChain(chain, selection, values)
          }}
          onCancel={() => setPendingChainRun(null)}
        />
      )}
    </>
  )
}
