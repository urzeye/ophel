/**
 * 无 React 依赖的 DOM tooltip 实现。
 * 适配器等非 UI 代码必须从这里引用，避免把 ReactDOM 带进核心 bundle。
 */
const GLOBAL_TOOLTIP_STYLE_ID = "ophel-global-tooltip-styles"
export const DEFAULT_TOOLTIP_DELAY_MS = 300
export const DEFAULT_TOOLTIP_MAX_WIDTH = 260
const DEFAULT_TOOLTIP_GAP = 8
const DEFAULT_VIEWPORT_PADDING = 10
const SKIP_DELAY_WINDOW_MS = 300
const TRIGGER_MOVE_THRESHOLD_PX = 1
export const FOCUSABLE_SELECTOR = 'button, a[href], input, [tabindex], [role="button"]'

interface TooltipRuntimeState {
  // 连续悬停免延迟：一个 tooltip 刚关闭的短窗口内，相邻触发器立即显示。
  // 等价于 Radix 的 skipDelayDuration，天然覆盖同组按钮互扫场景。
  lastTooltipHiddenAt: number
  // 用户显式取消序号（Escape / 窗口失焦 / 切后台）：
  // 用于在无活动 tooltip 的间隙清空免延迟窗口，并防止菜单因 Escape 关闭后触发器（disabled: true -> false）自发补弹。
  userCancelSeq: number
  // Escape 关闭菜单/弹窗时常通过 restoreFocusRef.focus() 把焦点还给触发器；
  // 因 Escape 是键盘事件，浏览器会给恢复的焦点挂上 :focus-visible，需在下一帧前抑制此类被动聚焦误弹。
  suppressFocusFromEscape: boolean
  // 切换标签页/窗口回来时浏览器会自动恢复焦点到上次聚焦的元素，在此期间屏蔽 element focus 事件。
  suppressFocusFromWindowRestoration: boolean
  escapeFocusTimerId: ReturnType<typeof setTimeout> | null
  escapeFocusRafId: number | null
  // 单活协调：同一时刻页面内至多展示一个 Ophel tooltip（覆盖 React Tooltip 与 DOM tooltip 两条路径），
  // 避免键盘聚焦与鼠标悬停并存时出现双气泡重叠。
  activeTooltipDismiss: (() => void) | null
  cleanupGlobalListeners: (() => void) | null
}

function createTooltipRuntimeState(): TooltipRuntimeState {
  return {
    lastTooltipHiddenAt: 0,
    userCancelSeq: 0,
    suppressFocusFromEscape: false,
    suppressFocusFromWindowRestoration: false,
    escapeFocusTimerId: null,
    escapeFocusRafId: null,
    activeTooltipDismiss: null,
    cleanupGlobalListeners: null,
  }
}

const fallbackTooltipRuntime: TooltipRuntimeState = createTooltipRuntimeState()

// 将协调状态挂到 window 共享对象：油猴模式下 adapters-vendor（@require）与主包各自打包一份 dom-tooltip，
// 共享同一 runtime 可确保跨 React/DOM 的单活协调、免延迟窗口、Escape 焦点抑制与全局取消监听一致生效。
function getTooltipRuntime(): TooltipRuntimeState {
  if (typeof window === "undefined") {
    return fallbackTooltipRuntime
  }
  const win = window
  if (!win.__ophelTooltipRuntime__) {
    win.__ophelTooltipRuntime__ = createTooltipRuntimeState()
  }
  return win.__ophelTooltipRuntime__
}

export function markTooltipHidden(): void {
  getTooltipRuntime().lastTooltipHiddenAt = Date.now()
}

export function clearSkipTooltipDelay(): void {
  getTooltipRuntime().lastTooltipHiddenAt = 0
}

export function getUserCancelSeq(): number {
  return getTooltipRuntime().userCancelSeq
}

export function clearEscapeFocusSuppression(): void {
  const runtime = getTooltipRuntime()
  runtime.suppressFocusFromEscape = false
  if (runtime.escapeFocusRafId !== null && typeof cancelAnimationFrame === "function") {
    cancelAnimationFrame(runtime.escapeFocusRafId)
    runtime.escapeFocusRafId = null
  }
  if (runtime.escapeFocusTimerId !== null) {
    clearTimeout(runtime.escapeFocusTimerId)
    runtime.escapeFocusTimerId = null
  }
}

export function recordTooltipUserCancel(suppressRestoredFocus = false): void {
  const runtime = getTooltipRuntime()
  runtime.lastTooltipHiddenAt = 0
  runtime.userCancelSeq += 1
  if (suppressRestoredFocus) {
    clearEscapeFocusSuppression()
    runtime.suppressFocusFromEscape = true
    if (typeof requestAnimationFrame === "function") {
      runtime.escapeFocusRafId = requestAnimationFrame(() => {
        runtime.escapeFocusRafId = null
        runtime.escapeFocusTimerId = setTimeout(() => {
          runtime.escapeFocusTimerId = null
          runtime.suppressFocusFromEscape = false
        }, 0)
      })
    } else {
      runtime.escapeFocusTimerId = setTimeout(() => {
        runtime.escapeFocusTimerId = null
        runtime.suppressFocusFromEscape = false
      }, 0)
    }
  }
}

export function shouldSkipTooltipDelay(): boolean {
  return Date.now() - getTooltipRuntime().lastTooltipHiddenAt < SKIP_DELAY_WINDOW_MS
}

export function claimActiveTooltip(dismiss: () => void): void {
  const runtime = getTooltipRuntime()
  if (runtime.activeTooltipDismiss && runtime.activeTooltipDismiss !== dismiss) {
    const previousDismiss = runtime.activeTooltipDismiss
    runtime.activeTooltipDismiss = dismiss
    previousDismiss()
    return
  }
  runtime.activeTooltipDismiss = dismiss
}

export function releaseActiveTooltip(dismiss: () => void): void {
  const runtime = getTooltipRuntime()
  if (runtime.activeTooltipDismiss === dismiss) {
    runtime.activeTooltipDismiss = null
  }
}

export function addAriaDescribedBy(el: HTMLElement, id: string): void {
  const existing = el.getAttribute("aria-describedby")
  if (!existing) {
    el.setAttribute("aria-describedby", id)
    return
  }
  const tokens = existing.split(/\s+/).filter(Boolean)
  if (!tokens.includes(id)) {
    tokens.push(id)
    el.setAttribute("aria-describedby", tokens.join(" "))
  }
}

export function removeAriaDescribedBy(el: HTMLElement, id: string): void {
  const existing = el.getAttribute("aria-describedby")
  if (!existing) return
  const tokens = existing.split(/\s+/).filter((token) => token && token !== id)
  if (tokens.length === 0) {
    el.removeAttribute("aria-describedby")
  } else {
    el.setAttribute("aria-describedby", tokens.join(" "))
  }
}

export interface TriggerOrigin {
  top: number
  left: number
}

export function hasTriggerMoved(trigger: Element, origin: TriggerOrigin): boolean {
  if (!trigger.isConnected) return true
  const rect = trigger.getBoundingClientRect()
  if (rect.width === 0 && rect.height === 0) return true
  return (
    Math.abs(rect.top - origin.top) > TRIGGER_MOVE_THRESHOLD_PX ||
    Math.abs(rect.left - origin.left) > TRIGGER_MOVE_THRESHOLD_PX
  )
}

// 判断本次 scroll 事件是否作用于当前触发器：
// 1. 触发器相对视口已位移（覆盖文档滚动与任意容器滚动）；
// 2. 仅当触发器正处于免延迟瞬开排队（cancelOnAncestorScroll=true）且滚动源是其真实祖先元素时
//    也视为受影响，用于拦截“滚出旧行触发 pointerleave → 同帧滚入新行误走 0ms 瞬开 → 同帧随后派发 scroll”
//    的频闪，同时不误伤“先 scrollIntoView 再立即悬停”的正常交互。
export function isScrollAffectingTrigger(
  event: Event,
  trigger: Element,
  origin: TriggerOrigin,
  cancelOnAncestorScroll = false,
): boolean {
  if (hasTriggerMoved(trigger, origin)) return true
  if (!cancelOnAncestorScroll) return false
  const target = event.target
  return typeof Element !== "undefined" && target instanceof Element && target.contains(trigger)
}

// scroll 事件在元素上不冒泡也不穿透 Shadow DOM（composed: false），
// 仅监听 window 捕获不到 Shadow DOM 内部列表（大纲/对话/提示词/设置弹窗等）的滚动。
// 沿节点所在 ShadowRoot 链逐层注册 capture + passive 监听，并补齐 window。
export function addScrollListeners(node: Node | null, listener: EventListener): () => void {
  const targets: EventTarget[] = []
  if (typeof window !== "undefined") {
    targets.push(window)
  }

  let current: Node | null = node
  while (current) {
    const root = current.getRootNode?.()
    if (typeof ShadowRoot !== "undefined" && root instanceof ShadowRoot) {
      if (!targets.includes(root)) {
        targets.push(root)
      }
      current = root.host
    } else {
      break
    }
  }

  for (const target of targets) {
    target.addEventListener("scroll", listener, { capture: true, passive: true })
  }

  return () => {
    for (const target of targets) {
      target.removeEventListener("scroll", listener, true)
    }
  }
}

// 可见态重算位置（如 resize 或内容动态更新）可能落在入场 scale(0.97) 动画期间，
// 此时优先取不受 CSS transform 影响的布局尺寸；首次隐藏态测量仍取 getBoundingClientRect 以保留亚像素精度。
export function measureTooltipSize(tooltipEl: HTMLElement): Pick<DOMRect, "width" | "height"> {
  if (
    tooltipEl.hasAttribute("data-visible") &&
    tooltipEl.offsetWidth > 0 &&
    tooltipEl.offsetHeight > 0
  ) {
    return { width: tooltipEl.offsetWidth, height: tooltipEl.offsetHeight }
  }
  const rect = tooltipEl.getBoundingClientRect()
  return { width: rect.width, height: rect.height }
}

// 切换标签页/窗口回来或 Escape 关菜单恢复焦点期间，屏蔽 element focus 触发的 tooltip 误弹。
export function isFocusFromWindowRestoration(): boolean {
  const runtime = getTooltipRuntime()
  return runtime.suppressFocusFromWindowRestoration || runtime.suppressFocusFromEscape
}

;(function registerGlobalTooltipListeners() {
  if (typeof window === "undefined" || typeof window.addEventListener !== "function") return
  const win = window
  const runtime = getTooltipRuntime()

  // HMR 或油猴双 bundle 重复加载时先清理旧监听，新监听仍读写同一个 window.__ophelTooltipRuntime__
  runtime.cleanupGlobalListeners?.()

  let windowFocusRafId: number | null = null
  const handleGlobalWindowFocus = () => {
    runtime.suppressFocusFromWindowRestoration = true
    if (windowFocusRafId !== null && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(windowFocusRafId)
    }
    if (typeof requestAnimationFrame === "function") {
      windowFocusRafId = requestAnimationFrame(() => {
        windowFocusRafId = null
        runtime.suppressFocusFromWindowRestoration = false
      })
    } else {
      runtime.suppressFocusFromWindowRestoration = false
    }
  }
  // 全局取消监听：即使当前没有可见/排队的 tooltip（例如离开 A 后的 300ms 间隙或菜单展开 disabled 期），
  // Escape / 窗口失焦 / 切后台也必须清空免延迟窗口并推进取消序号；capture 阶段先于弹窗 stopPropagation 观测。
  const handleGlobalKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      recordTooltipUserCancel(true)
    } else if (runtime.suppressFocusFromEscape) {
      // 用户紧接着按 Tab / 方向键等主动导航时立即解除抑制，不耽误键盘导航聚焦
      clearEscapeFocusSuppression()
    }
  }
  const handleGlobalWindowBlur = () => {
    recordTooltipUserCancel(false)
  }
  const handleGlobalVisibilityChange = () => {
    if (typeof document !== "undefined" && document.hidden) {
      recordTooltipUserCancel(false)
    }
  }

  win.addEventListener("focus", handleGlobalWindowFocus)
  win.addEventListener("keydown", handleGlobalKeyDown, true)
  win.addEventListener("blur", handleGlobalWindowBlur)
  const hasDocListener =
    typeof document !== "undefined" && typeof document.addEventListener === "function"
  if (hasDocListener) {
    document.addEventListener("visibilitychange", handleGlobalVisibilityChange)
  }

  runtime.cleanupGlobalListeners = () => {
    clearEscapeFocusSuppression()
    runtime.suppressFocusFromWindowRestoration = false
    if (windowFocusRafId !== null && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(windowFocusRafId)
      windowFocusRafId = null
    }
    win.removeEventListener("focus", handleGlobalWindowFocus)
    win.removeEventListener("keydown", handleGlobalKeyDown, true)
    win.removeEventListener("blur", handleGlobalWindowBlur)
    if (hasDocListener) {
      document.removeEventListener("visibilitychange", handleGlobalVisibilityChange)
    }
  }
})()

export const getGlobalTooltipStyleText = (): string => `
  .ophel-tooltip {
    /* 与 src/style.css 的 .ophel-tooltip 保持一致：反色派生，跟随主题变量 */
    box-sizing: border-box;
    background-color: color-mix(in srgb, var(--gh-text, rgb(24, 24, 28)) 94%, transparent);
    color: var(--gh-bg, #ffffff);
    padding: 5px 9px;
    border-radius: 6px;
    font-family: var(
      --gh-font-family,
      Inter,
      -apple-system,
      BlinkMacSystemFont,
      "Segoe UI",
      Roboto,
      sans-serif
    );
    font-size: 12px;
    font-weight: 500;
    font-style: normal;
    line-height: 1.4;
    letter-spacing: normal;
    text-transform: none;
    text-align: left;
    -webkit-font-smoothing: antialiased;
    z-index: 2147483647;
    pointer-events: none;
    white-space: pre-wrap;
    word-wrap: break-word;
    overflow-wrap: break-word;
    box-shadow:
      0 4px 14px -2px rgba(0, 0, 0, 0.22),
      0 2px 6px -1px rgba(0, 0, 0, 0.12);
    border: 1px solid color-mix(in srgb, var(--gh-bg, rgb(255, 255, 255)) 14%, transparent);
    backdrop-filter: blur(8px);
    visibility: hidden;
    opacity: 0;
    transform: none;
  }

  .ophel-tooltip[data-visible="true"] {
    visibility: visible;
    opacity: 1;
    animation: tooltip-fade-in 0.14s cubic-bezier(0.16, 1, 0.3, 1);
  }

  .ophel-tooltip[data-placement="top"] {
    --ophel-tooltip-shift-x: 0px;
    --ophel-tooltip-shift-y: 4px;
  }

  .ophel-tooltip[data-placement="bottom"] {
    --ophel-tooltip-shift-x: 0px;
    --ophel-tooltip-shift-y: -4px;
  }

  .ophel-tooltip[data-placement="left"] {
    --ophel-tooltip-shift-x: 4px;
    --ophel-tooltip-shift-y: 0px;
  }

  .ophel-tooltip[data-placement="right"] {
    --ophel-tooltip-shift-x: -4px;
    --ophel-tooltip-shift-y: 0px;
  }

  .ophel-tooltip[data-visible="true"][data-instant="true"] {
    animation: none;
  }

  @keyframes tooltip-fade-in {
    from {
      opacity: 0;
      transform: translate3d(
          var(--ophel-tooltip-shift-x, 0px),
          var(--ophel-tooltip-shift-y, 0px),
          0
        )
        scale(0.97);
    }
    to {
      opacity: 1;
      transform: translate3d(0, 0, 0) scale(1);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .ophel-tooltip[data-visible="true"] {
      animation: none;
    }
  }
`

export const GLOBAL_TOOLTIP_STYLE_TEXT = /*#__PURE__*/ getGlobalTooltipStyleText()

export type ResolvedTooltipPlacement = "top" | "bottom" | "left" | "right"
export type TooltipPlacement = ResolvedTooltipPlacement | "auto"

export interface TooltipPositionOptions {
  preferredPlacement?: TooltipPlacement
  gap?: number
  viewportPadding?: number
}

export interface TooltipCoordinates {
  top: number
  left: number
  placement: ResolvedTooltipPlacement
}

export interface DomTooltipBinding {
  hide: () => void
  destroy: () => void
}

export interface DomTooltipOptions extends TooltipPositionOptions {
  getContent: () => string
  delay?: number
  maxWidth?: number | string
  disabled?: boolean | (() => boolean)
}

// 文本截断检测：只统计“具备文本裁剪能力”的元素（ellipsis / line-clamp），
// 忽略徽章、图标等有意的视觉溢出（如大纲提问徽章绝对定位超出自身盒）；
// 单行 ellipsis 只判横向溢出，避免行高略紧或行内图标引发误判，多行 line-clamp 判纵向与横向。
export function hasTruncatedText(root: HTMLElement): boolean {
  const isSvgElement = (el: Element): boolean =>
    typeof SVGElement !== "undefined" && el instanceof SVGElement

  const isClipped = (el: Element): boolean => {
    if (isSvgElement(el)) return false
    // 先用几何溢出早退：未溢出节点不可能触发 ellipsis 或 line-clamp 截断，避免无谓的 getComputedStyle()
    const horizontalOverflow = el.scrollWidth > el.clientWidth + 1
    const verticalOverflow = el.scrollHeight > el.clientHeight + 1
    if (!horizontalOverflow && !verticalOverflow) return false

    const style = window.getComputedStyle(el)
    const rawLineClamp =
      style.webkitLineClamp ||
      (style as CSSStyleDeclaration & { lineClamp?: string }).lineClamp ||
      style.getPropertyValue?.("-webkit-line-clamp") ||
      ""
    const lineClamp = rawLineClamp.trim()
    const hasLineClamp = lineClamp !== "" && lineClamp !== "none"
    if (hasLineClamp) {
      return verticalOverflow || horizontalOverflow
    }
    if (style.textOverflow === "ellipsis") {
      return horizontalOverflow
    }
    return false
  }

  if (isClipped(root)) return true

  // 迭代遍历子元素并跳过整棵 SVG 子树，避免 querySelectorAll("*") 分配与拷贝
  const stack: Element[] = []
  for (let child = root.lastElementChild; child; child = child.previousElementSibling) {
    if (!isSvgElement(child)) {
      stack.push(child)
    }
  }

  while (stack.length > 0) {
    const el = stack.pop()!
    if (isClipped(el)) return true
    for (let child = el.lastElementChild; child; child = child.previousElementSibling) {
      if (!isSvgElement(child)) {
        stack.push(child)
      }
    }
  }
  return false
}

function resolveDisabled(disabled: DomTooltipOptions["disabled"]): boolean {
  return typeof disabled === "function" ? disabled() : Boolean(disabled)
}

export function resolveTooltipPortalContainer(
  triggerNode: Node | null,
): Element | DocumentFragment | null {
  if (!triggerNode || typeof document === "undefined") {
    return null
  }

  const root = triggerNode.getRootNode?.()
  if (root instanceof ShadowRoot) {
    return root
  }

  return document.body
}

export function ensureGlobalTooltipStyles(container: Element | DocumentFragment | null): void {
  if (typeof document === "undefined" || !container || container instanceof ShadowRoot) {
    return
  }

  if (document.getElementById(GLOBAL_TOOLTIP_STYLE_ID)) {
    return
  }

  const style = document.createElement("style")
  style.id = GLOBAL_TOOLTIP_STYLE_ID
  style.textContent = getGlobalTooltipStyleText()
  document.head.appendChild(style)
}

export function calculateTooltipPosition(
  triggerRect: DOMRect,
  tooltipRect: Pick<DOMRect, "width" | "height">,
  options: TooltipPositionOptions = {},
): TooltipCoordinates {
  const {
    preferredPlacement = "auto",
    gap = DEFAULT_TOOLTIP_GAP,
    viewportPadding = DEFAULT_VIEWPORT_PADDING,
  } = options

  if (typeof window === "undefined") {
    return { top: 0, left: 0, placement: "bottom" }
  }

  const spaceTop = triggerRect.top - viewportPadding
  const spaceBottom = window.innerHeight - triggerRect.bottom - viewportPadding
  const spaceLeft = triggerRect.left - viewportPadding
  const spaceRight = window.innerWidth - triggerRect.right - viewportPadding

  const neededHeight = tooltipRect.height + gap
  const neededWidth = tooltipRect.width + gap

  let resolvedPlacement: ResolvedTooltipPlacement = "bottom"

  if (preferredPlacement === "top") {
    if (spaceTop >= neededHeight) {
      resolvedPlacement = "top"
    } else if (spaceBottom >= neededHeight) {
      resolvedPlacement = "bottom"
    } else if (spaceLeft >= neededWidth) {
      resolvedPlacement = "left"
    } else if (spaceRight >= neededWidth) {
      resolvedPlacement = "right"
    } else {
      resolvedPlacement = spaceTop >= spaceBottom ? "top" : "bottom"
    }
  } else if (preferredPlacement === "bottom") {
    if (spaceBottom >= neededHeight) {
      resolvedPlacement = "bottom"
    } else if (spaceTop >= neededHeight) {
      resolvedPlacement = "top"
    } else if (spaceLeft >= neededWidth) {
      resolvedPlacement = "left"
    } else if (spaceRight >= neededWidth) {
      resolvedPlacement = "right"
    } else {
      resolvedPlacement = spaceBottom >= spaceTop ? "bottom" : "top"
    }
  } else if (preferredPlacement === "left") {
    if (spaceLeft >= neededWidth) {
      resolvedPlacement = "left"
    } else if (spaceRight >= neededWidth) {
      resolvedPlacement = "right"
    } else if (spaceBottom >= neededHeight) {
      resolvedPlacement = "bottom"
    } else if (spaceTop >= neededHeight) {
      resolvedPlacement = "top"
    } else {
      resolvedPlacement = spaceLeft >= spaceRight ? "left" : "right"
    }
  } else if (preferredPlacement === "right") {
    if (spaceRight >= neededWidth) {
      resolvedPlacement = "right"
    } else if (spaceLeft >= neededWidth) {
      resolvedPlacement = "left"
    } else if (spaceBottom >= neededHeight) {
      resolvedPlacement = "bottom"
    } else if (spaceTop >= neededHeight) {
      resolvedPlacement = "top"
    } else {
      resolvedPlacement = spaceRight >= spaceLeft ? "right" : "left"
    }
  } else {
    // "auto": vertical first if space suffices, prefer bottom unless bottom is too tight
    if (spaceBottom >= neededHeight) {
      resolvedPlacement = "bottom"
    } else if (spaceTop >= neededHeight) {
      resolvedPlacement = "top"
    } else if (spaceLeft >= neededWidth) {
      resolvedPlacement = "left"
    } else if (spaceRight >= neededWidth) {
      resolvedPlacement = "right"
    } else {
      resolvedPlacement = spaceBottom >= spaceTop ? "bottom" : "top"
    }
  }

  let top = 0
  let left = 0

  if (resolvedPlacement === "top" || resolvedPlacement === "bottom") {
    top =
      resolvedPlacement === "top"
        ? triggerRect.top - tooltipRect.height - gap
        : triggerRect.bottom + gap

    // Clamp top to viewport bounds
    top = Math.max(
      viewportPadding,
      Math.min(window.innerHeight - tooltipRect.height - viewportPadding, top),
    )

    // Center horizontally and clamp to viewport bounds
    left = triggerRect.left + triggerRect.width / 2 - tooltipRect.width / 2
    left = Math.max(
      viewportPadding,
      Math.min(window.innerWidth - tooltipRect.width - viewportPadding, left),
    )
  } else {
    // "left" or "right"
    left =
      resolvedPlacement === "left"
        ? triggerRect.left - tooltipRect.width - gap
        : triggerRect.right + gap

    // Clamp left to viewport bounds
    left = Math.max(
      viewportPadding,
      Math.min(window.innerWidth - tooltipRect.width - viewportPadding, left),
    )

    // Center vertically and clamp to viewport bounds
    top = triggerRect.top + triggerRect.height / 2 - tooltipRect.height / 2
    top = Math.max(
      viewportPadding,
      Math.min(window.innerHeight - tooltipRect.height - viewportPadding, top),
    )
  }

  return { top, left, placement: resolvedPlacement }
}

class DomTooltipManager {
  private tooltipEl: HTMLDivElement | null = null
  private activeTrigger: HTMLElement | null = null
  private triggerOrigin: TriggerOrigin | null = null
  private positionOptions: TooltipPositionOptions = {}
  private openedInstantly = false
  private removeScrollListeners: (() => void) | null = null

  private readonly dismissActive = () => {
    this.hide(undefined, false)
  }

  private readonly handleScroll = (event: Event) => {
    if (!this.activeTrigger || !this.triggerOrigin) return
    if (isScrollAffectingTrigger(event, this.activeTrigger, this.triggerOrigin)) {
      clearSkipTooltipDelay()
      this.hide(undefined, false)
    }
  }

  private readonly handleResize = () => {
    this.positionTooltip(false)
  }

  private readonly handleWindowBlur = () => {
    clearSkipTooltipDelay()
    this.hide(undefined, false)
  }

  private readonly handleVisibilityChange = () => {
    if (document.hidden) {
      clearSkipTooltipDelay()
      this.hide(undefined, false)
    }
  }

  private readonly handleKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      clearSkipTooltipDelay()
      this.hide(undefined, false)
    }
  }

  shouldSkipDelay(): boolean {
    return shouldSkipTooltipDelay()
  }

  isActiveTrigger(trigger: HTMLElement): boolean {
    return this.activeTrigger === trigger && Boolean(this.tooltipEl?.isConnected)
  }

  show(
    trigger: HTMLElement,
    content: string,
    maxWidth: number | string = DEFAULT_TOOLTIP_MAX_WIDTH,
    positionOptions: TooltipPositionOptions = {},
    instant = false,
  ): void {
    if (!content || !trigger.isConnected) {
      this.hide(trigger, false)
      return
    }

    const initialTriggerRect = trigger.getBoundingClientRect()
    if (initialTriggerRect.width === 0 && initialTriggerRect.height === 0) {
      this.hide(trigger, false)
      return
    }

    const container = resolveTooltipPortalContainer(trigger)
    if (!container) return

    ensureGlobalTooltipStyles(container)
    claimActiveTooltip(this.dismissActive)

    const tooltipEl = this.ensureTooltipElement(container)
    if (this.activeTrigger && this.activeTrigger !== trigger) {
      removeAriaDescribedBy(this.activeTrigger, tooltipEl.id)
    }

    this.activeTrigger = trigger
    this.positionOptions = positionOptions
    this.openedInstantly = instant

    // 先以隐藏且无 transform 状态挂入 (0, 0) 精确测量真实尺寸，避免缩放入场造成测量偏差和右边缘换行畸变
    tooltipEl.removeAttribute("data-visible")
    tooltipEl.removeAttribute("data-placement")
    tooltipEl.removeAttribute("data-instant")
    tooltipEl.style.top = "0px"
    tooltipEl.style.left = "0px"
    tooltipEl.textContent = content
    tooltipEl.style.maxWidth = typeof maxWidth === "number" ? `${maxWidth}px` : maxWidth

    addAriaDescribedBy(trigger, tooltipEl.id)
    this.attachGlobalListeners(trigger)
    this.positionTooltip(true)
  }

  hide(trigger?: HTMLElement, recordHiddenAt = false): void {
    if (trigger && this.activeTrigger && trigger !== this.activeTrigger) {
      return
    }

    if (this.activeTrigger) {
      if (this.tooltipEl) {
        removeAriaDescribedBy(this.activeTrigger, this.tooltipEl.id)
      }
      if (recordHiddenAt) {
        markTooltipHidden()
      }
    }

    this.activeTrigger = null
    this.triggerOrigin = null
    this.positionOptions = {}
    this.openedInstantly = false
    this.detachGlobalListeners()
    releaseActiveTooltip(this.dismissActive)

    if (this.tooltipEl) {
      this.tooltipEl.removeAttribute("data-visible")
      this.tooltipEl.removeAttribute("data-placement")
      this.tooltipEl.removeAttribute("data-instant")
      if (this.tooltipEl.parentNode) {
        this.tooltipEl.parentNode.removeChild(this.tooltipEl)
      }
    }
  }

  private ensureTooltipElement(container: Element | DocumentFragment): HTMLDivElement {
    if (!this.tooltipEl) {
      this.tooltipEl = document.createElement("div")
      this.tooltipEl.className = "ophel-tooltip"
      this.tooltipEl.id = `ophel-tooltip-${Math.random().toString(36).slice(2, 9)}`
      this.tooltipEl.setAttribute("role", "tooltip")
      this.tooltipEl.style.position = "fixed"
      this.tooltipEl.style.top = "0px"
      this.tooltipEl.style.left = "0px"
      this.tooltipEl.style.pointerEvents = "none"
      this.tooltipEl.style.zIndex = "2147483647"
    }

    if (this.tooltipEl.parentNode !== container || !this.tooltipEl.isConnected) {
      container.appendChild(this.tooltipEl)
    }

    return this.tooltipEl
  }

  private positionTooltip(reveal: boolean): void {
    if (!this.tooltipEl || !this.activeTrigger || !this.tooltipEl.isConnected) {
      return
    }

    if (!this.activeTrigger.isConnected) {
      this.hide(undefined, false)
      return
    }

    const triggerRect = this.activeTrigger.getBoundingClientRect()
    if (triggerRect.width === 0 && triggerRect.height === 0) {
      this.hide(undefined, false)
      return
    }

    // 重算前先移回 (0, 0)，避免视口 resize 缩窄时旧 left 把气泡挤压折行
    this.tooltipEl.style.top = "0px"
    this.tooltipEl.style.left = "0px"
    const tooltipRect = measureTooltipSize(this.tooltipEl)
    const { top, left, placement } = calculateTooltipPosition(
      triggerRect,
      tooltipRect,
      this.positionOptions,
    )

    this.triggerOrigin = { top: triggerRect.top, left: triggerRect.left }
    this.tooltipEl.style.top = `${top}px`
    this.tooltipEl.style.left = `${left}px`
    this.tooltipEl.setAttribute("data-placement", placement)
    if (reveal) {
      if (this.openedInstantly) {
        this.tooltipEl.setAttribute("data-instant", "true")
      } else {
        this.tooltipEl.removeAttribute("data-instant")
      }
      this.tooltipEl.setAttribute("data-visible", "true")
    }
  }

  private attachGlobalListeners(trigger: HTMLElement): void {
    this.removeScrollListeners?.()
    this.removeScrollListeners = addScrollListeners(trigger, this.handleScroll)
    window.addEventListener("resize", this.handleResize)
    window.addEventListener("blur", this.handleWindowBlur)
    window.addEventListener("keydown", this.handleKeyDown, true)
    document.addEventListener("visibilitychange", this.handleVisibilityChange)
  }

  private detachGlobalListeners(): void {
    this.removeScrollListeners?.()
    this.removeScrollListeners = null
    window.removeEventListener("resize", this.handleResize)
    window.removeEventListener("blur", this.handleWindowBlur)
    window.removeEventListener("keydown", this.handleKeyDown, true)
    document.removeEventListener("visibilitychange", this.handleVisibilityChange)
  }
}

const domTooltipManager = new DomTooltipManager()

export function bindDomTooltip(
  trigger: HTMLElement,
  options: DomTooltipOptions,
): DomTooltipBinding {
  let timerId: ReturnType<typeof setTimeout> | null = null
  let pendingOrigin: TriggerOrigin | null = null
  let pendingInstant = false
  let removePendingScroll: (() => void) | null = null

  const detachPendingListeners = () => {
    removePendingScroll?.()
    removePendingScroll = null
    window.removeEventListener("keydown", handlePendingKeyDown, true)
    window.removeEventListener("blur", cancelPendingAndClearSkipDelay)
    document.removeEventListener("visibilitychange", handlePendingVisibilityChange)
  }

  const clearTimer = () => {
    if (timerId) {
      clearTimeout(timerId)
      timerId = null
    }
    pendingOrigin = null
    pendingInstant = false
    detachPendingListeners()
  }

  const cancelPendingAndClearSkipDelay = () => {
    clearSkipTooltipDelay()
    clearTimer()
  }

  const handlePendingScroll = (event: Event) => {
    if (pendingOrigin && isScrollAffectingTrigger(event, trigger, pendingOrigin, pendingInstant)) {
      cancelPendingAndClearSkipDelay()
    }
  }

  const handlePendingKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      cancelPendingAndClearSkipDelay()
    }
  }

  const handlePendingVisibilityChange = () => {
    if (document.hidden) {
      cancelPendingAndClearSkipDelay()
    }
  }

  const hide = (recordHiddenAt = false) => {
    clearTimer()
    domTooltipManager.hide(trigger, recordHiddenAt)
  }

  const hideWithSweepWindow = () => {
    hide(true)
  }

  const hideFromPointerLeave = (event: PointerEvent) => {
    if (event.pointerType === "touch") return
    hide(true)
  }

  const hideImmediately = () => {
    hide(false)
  }

  const hideFromUserAction = () => {
    clearSkipTooltipDelay()
    hide(false)
  }

  const show = () => {
    if (resolveDisabled(options.disabled)) {
      clearTimer()
      return
    }
    // 同一触发器已显示或已在排队计时时不重置，避免 hover + focus 叠加触发重播入场动画
    if (domTooltipManager.isActiveTrigger(trigger) || timerId !== null) return

    const rect = trigger.getBoundingClientRect()
    if (rect.width === 0 && rect.height === 0) return

    const instant = domTooltipManager.shouldSkipDelay()
    const effectiveDelay = instant ? 0 : options.delay ?? DEFAULT_TOOLTIP_DELAY_MS

    pendingOrigin = { top: rect.top, left: rect.left }
    pendingInstant = instant
    removePendingScroll = addScrollListeners(trigger, handlePendingScroll)
    window.addEventListener("keydown", handlePendingKeyDown, true)
    window.addEventListener("blur", cancelPendingAndClearSkipDelay)
    document.addEventListener("visibilitychange", handlePendingVisibilityChange)

    timerId = setTimeout(() => {
      clearTimer()
      if (document.hidden || !trigger.isConnected || resolveDisabled(options.disabled)) return
      const content = options.getContent()
      domTooltipManager.show(
        trigger,
        content,
        options.maxWidth ?? DEFAULT_TOOLTIP_MAX_WIDTH,
        options,
        instant,
      )
    }, effectiveDelay)
  }

  const showFromPointer = (event: PointerEvent) => {
    if (event.pointerType === "touch") return
    show()
  }

  // 仅在键盘导航聚焦（:focus-visible）时显示；
  // 切回标签页或弹窗关闭后程序化恢复焦点不触发，避免 tooltip 凭空出现
  const showFromFocus = () => {
    if (isFocusFromWindowRestoration()) return
    if (!trigger.matches(":focus-visible")) return
    show()
  }

  trigger.addEventListener("pointerenter", showFromPointer)
  trigger.addEventListener("pointerleave", hideFromPointerLeave)
  trigger.addEventListener("focus", showFromFocus)
  trigger.addEventListener("blur", hideWithSweepWindow)
  // capture 阶段监听，防止子节点 stopPropagation 导致点击/回车激活后提示残留或免延迟未重置
  trigger.addEventListener("pointerdown", hideFromUserAction, true)
  trigger.addEventListener("click", hideFromUserAction, true)

  return {
    hide: hideImmediately,
    destroy: () => {
      trigger.removeEventListener("pointerenter", showFromPointer)
      trigger.removeEventListener("pointerleave", hideFromPointerLeave)
      trigger.removeEventListener("focus", showFromFocus)
      trigger.removeEventListener("blur", hideWithSweepWindow)
      trigger.removeEventListener("pointerdown", hideFromUserAction, true)
      trigger.removeEventListener("click", hideFromUserAction, true)
      hideImmediately()
    },
  }
}
