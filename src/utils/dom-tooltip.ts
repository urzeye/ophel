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

// 连续悬停免延迟：一个 tooltip 刚关闭的短窗口内，相邻触发器立即显示。
// 模块级共享，等价于 Radix 的 skipDelayDuration，天然覆盖同组按钮互扫场景。
let lastTooltipHiddenAt = 0

// 单活协调：同一时刻页面内至多展示一个 Ophel tooltip（覆盖 React Tooltip 与 DOM tooltip 两条路径），
// 避免键盘聚焦与鼠标悬停并存时出现双气泡重叠。
let activeTooltipDismiss: (() => void) | null = null

export function markTooltipHidden(): void {
  lastTooltipHiddenAt = Date.now()
}

export function shouldSkipTooltipDelay(): boolean {
  return Date.now() - lastTooltipHiddenAt < SKIP_DELAY_WINDOW_MS
}

export function claimActiveTooltip(dismiss: () => void): void {
  if (activeTooltipDismiss && activeTooltipDismiss !== dismiss) {
    const previousDismiss = activeTooltipDismiss
    activeTooltipDismiss = dismiss
    previousDismiss()
    return
  }
  activeTooltipDismiss = dismiss
}

export function releaseActiveTooltip(dismiss: () => void): void {
  if (activeTooltipDismiss === dismiss) {
    activeTooltipDismiss = null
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

export function hasTriggerMoved(trigger: HTMLElement, origin: TriggerOrigin): boolean {
  if (!trigger.isConnected) return true
  const rect = trigger.getBoundingClientRect()
  if (rect.width === 0 && rect.height === 0) return true
  return (
    Math.abs(rect.top - origin.top) > TRIGGER_MOVE_THRESHOLD_PX ||
    Math.abs(rect.left - origin.left) > TRIGGER_MOVE_THRESHOLD_PX
  )
}

// 切换标签页/窗口回来时浏览器会自动恢复焦点到上次聚焦的元素，
// 触发 onFocus → showTooltip，导致 tooltip 凭空出现。
// 用模块级 flag 标记“刚从 window.focus 恢复”，在此期间屏蔽 element focus 事件。
// 广播防重：用 window 属性标记，避免 HMR/多次导入时重复注册。
export function isFocusFromWindowRestoration(): boolean {
  return window.__ophelTooltipSuppressFocusFromWindowRestoration__ === true
}

;(function registerWindowFocusSuppressionListener() {
  if (typeof window === "undefined") return
  const win = window
  if (typeof win.__ophelTooltipSuppressFocusFromWindowRestoration__ !== "boolean") {
    win.__ophelTooltipSuppressFocusFromWindowRestoration__ = false
  }
  if (win.__ophelTooltipWindowFocusListenerRegistered__) return
  win.__ophelTooltipWindowFocusListenerRegistered__ = true
  window.addEventListener("focus", () => {
    window.__ophelTooltipSuppressFocusFromWindowRestoration__ = true
    requestAnimationFrame(() => {
      window.__ophelTooltipSuppressFocusFromWindowRestoration__ = false
    })
  })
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
  const isClipped = (el: Element): boolean => {
    const style = window.getComputedStyle(el)
    const lineClamp = style.webkitLineClamp
    const hasLineClamp = lineClamp !== "" && lineClamp !== "none"
    if (hasLineClamp) {
      return el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1
    }
    if (style.textOverflow === "ellipsis") {
      return el.scrollWidth > el.clientWidth + 1
    }
    return false
  }

  if (isClipped(root)) return true
  for (const el of Array.from(root.querySelectorAll("*"))) {
    if (isClipped(el)) return true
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

  private readonly dismissActive = () => {
    this.hide(undefined, false)
  }

  private readonly handleScroll = () => {
    if (!this.activeTrigger || !this.triggerOrigin) return
    if (hasTriggerMoved(this.activeTrigger, this.triggerOrigin)) {
      this.hide(undefined, false)
    }
  }

  private readonly handleResize = () => {
    this.positionTooltip(false)
  }

  private readonly handleWindowBlur = () => {
    this.hide(undefined, false)
  }

  private readonly handleVisibilityChange = () => {
    if (document.hidden) {
      this.hide(undefined, false)
    }
  }

  private readonly handleKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      this.hide(undefined, false)
    }
  }

  shouldSkipDelay(): boolean {
    return shouldSkipTooltipDelay()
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
    this.attachGlobalListeners()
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

    const tooltipRect = this.tooltipEl.getBoundingClientRect()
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

  private attachGlobalListeners(): void {
    window.addEventListener("scroll", this.handleScroll, true)
    window.addEventListener("resize", this.handleResize)
    window.addEventListener("blur", this.handleWindowBlur)
    window.addEventListener("keydown", this.handleKeyDown)
    document.addEventListener("visibilitychange", this.handleVisibilityChange)
  }

  private detachGlobalListeners(): void {
    window.removeEventListener("scroll", this.handleScroll, true)
    window.removeEventListener("resize", this.handleResize)
    window.removeEventListener("blur", this.handleWindowBlur)
    window.removeEventListener("keydown", this.handleKeyDown)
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

  const detachPendingListeners = () => {
    window.removeEventListener("scroll", handlePendingScroll, true)
    window.removeEventListener("keydown", handlePendingKeyDown)
    window.removeEventListener("blur", cancelPending)
    document.removeEventListener("visibilitychange", handlePendingVisibilityChange)
  }

  const clearTimer = () => {
    if (timerId) {
      clearTimeout(timerId)
      timerId = null
    }
    pendingOrigin = null
    detachPendingListeners()
  }

  const cancelPending = () => {
    clearTimer()
  }

  const handlePendingScroll = () => {
    if (pendingOrigin && hasTriggerMoved(trigger, pendingOrigin)) {
      clearTimer()
    }
  }

  const handlePendingKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      clearTimer()
    }
  }

  const handlePendingVisibilityChange = () => {
    if (document.hidden) {
      clearTimer()
    }
  }

  const hide = (recordHiddenAt = false) => {
    clearTimer()
    domTooltipManager.hide(trigger, recordHiddenAt)
  }

  const hideWithSweepWindow = () => {
    hide(true)
  }

  const hideImmediately = () => {
    hide(false)
  }

  const show = () => {
    clearTimer()
    if (resolveDisabled(options.disabled)) return

    const rect = trigger.getBoundingClientRect()
    if (rect.width === 0 && rect.height === 0) return

    const instant = domTooltipManager.shouldSkipDelay()
    const effectiveDelay = instant ? 0 : options.delay ?? DEFAULT_TOOLTIP_DELAY_MS

    pendingOrigin = { top: rect.top, left: rect.left }
    window.addEventListener("scroll", handlePendingScroll, true)
    window.addEventListener("keydown", handlePendingKeyDown)
    window.addEventListener("blur", cancelPending)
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
  trigger.addEventListener("pointerleave", hideWithSweepWindow)
  trigger.addEventListener("focus", showFromFocus)
  trigger.addEventListener("blur", hideWithSweepWindow)
  trigger.addEventListener("pointerdown", hideImmediately)
  trigger.addEventListener("click", hideImmediately)

  return {
    hide: hideImmediately,
    destroy: () => {
      trigger.removeEventListener("pointerenter", showFromPointer)
      trigger.removeEventListener("pointerleave", hideWithSweepWindow)
      trigger.removeEventListener("focus", showFromFocus)
      trigger.removeEventListener("blur", hideWithSweepWindow)
      trigger.removeEventListener("pointerdown", hideImmediately)
      trigger.removeEventListener("click", hideImmediately)
      hideImmediately()
    },
  }
}
