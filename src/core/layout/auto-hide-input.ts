import type { AutoHideInputConfig, SiteAdapter } from "~adapters/base"

import {
  OPHEL_UI_HOST_SELECTOR,
  safeClosest,
  safeMatches,
  safeQuerySelector,
} from "./selector-utils"
import {
  LAYOUT_STYLE_IDS,
  LIGHT_STYLE_PRIORITY_ORDER,
  buildStyleRulesCSS,
  removeOrderedStyle,
  upsertOrderedStyle,
} from "./style-registry"

const AUTO_HIDE_FLOAT_CLASS = "gh-ahi-float"
const AUTO_HIDE_HIDDEN_CLASS = "gh-ahi-hidden"
const AUTO_HIDE_NO_ANIM_CLASS = "gh-ahi-no-anim"
const DEFAULT_AUTO_HIDE_REVEAL_DISTANCE_PX = 210
const DEFAULT_AUTO_HIDE_HIDE_DISTANCE_PX = DEFAULT_AUTO_HIDE_REVEAL_DISTANCE_PX + 180
const DEFAULT_AUTO_HIDE_HIDDEN_OFFSET_PX = 28
const DEFAULT_AUTO_HIDE_Z_INDEX = 30
const AUTO_HIDE_POINTER_THROTTLE_MS = 50
const AUTO_HIDE_SCROLL_THROTTLE_MS = 100
const AUTO_HIDE_RESYNC_DEBOUNCE_MS = 120
const AUTO_HIDE_HIDE_DELAY_MS = 200
const AUTO_HIDE_SETTLE_DELAY_MS = 350
const AUTO_HIDE_FOCUS_GESTURE_WINDOW_MS = 500
const AUTO_HIDE_DEFAULT_SPACER_HEIGHT = 33
const AUTO_HIDE_CSS_VARS = [
  "--gh-ahi-top",
  "--gh-ahi-left",
  "--gh-ahi-width",
  "--gh-ahi-footer",
  "--gh-ahi-bg",
] as const

/**
 * 输入框自动隐藏控制器
 */
export class AutoHideInputController {
  private siteAdapter: SiteAdapter
  private style: HTMLStyleElement | null = null
  private enabled = false
  private config: AutoHideInputConfig | null = null
  private container: HTMLElement | null = null
  private hidden: boolean | null = null
  private lastPointer: PointerEvent | null = null
  private listenersBound = false
  private resizeObserver: ResizeObserver | null = null
  private observedTarget: HTMLElement | null = null
  private mutationObserver: MutationObserver | null = null
  private coarsePointer: MediaQueryList | null = null
  private pointerTimer: ReturnType<typeof setTimeout> | null = null
  private scrollTimer: ReturnType<typeof setTimeout> | null = null
  private resyncTimer: ReturnType<typeof setTimeout> | null = null
  private hideTimer: ReturnType<typeof setTimeout> | null = null
  private settleTimer: ReturnType<typeof setTimeout> | null = null
  private focusReveal = false
  private lastPageGestureAt = 0
  private pointerInOphelUi = false

  constructor(siteAdapter: SiteAdapter) {
    this.siteAdapter = siteAdapter
  }

  update(enabled: boolean): void {
    if (enabled === this.enabled) return
    this.enabled = enabled
    this.apply()
  }

  apply(): void {
    if (!this.enabled) {
      removeOrderedStyle(document, LAYOUT_STYLE_IDS.AUTO_HIDE_INPUT)
      this.style = null
      this.teardown()
      return
    }

    const config = this.siteAdapter.getAutoHideInputConfig()
    if (!config) {
      removeOrderedStyle(document, LAYOUT_STYLE_IDS.AUTO_HIDE_INPUT)
      this.style = null
      this.teardown()
      return
    }

    this.config = config
    this.style = upsertOrderedStyle(
      document,
      LAYOUT_STYLE_IDS.AUTO_HIDE_INPUT,
      this.generateCSS(config),
      LIGHT_STYLE_PRIORITY_ORDER,
    )
    this.bindListeners()
    this.startMutationObserver()
    this.container = safeQuerySelector(document, config.container)
    this.updateVisibility()
  }

  scheduleResync = (): void => {
    if (!this.enabled) return
    if (this.resyncTimer) {
      clearTimeout(this.resyncTimer)
    }
    this.resyncTimer = setTimeout(() => {
      this.resyncTimer = null
      if (!this.enabled) return
      if (this.hidden === true) {
        this.syncLayout()
      } else {
        const config = this.config
        const container = config ? safeQuerySelector(document, config.container) : null
        if (container) this.container = container
      }
      this.updateVisibility()
    }, AUTO_HIDE_RESYNC_DEBOUNCE_MS)
  }

  teardown(): void {
    this.enabled = false
    removeOrderedStyle(document, LAYOUT_STYLE_IDS.AUTO_HIDE_INPUT)
    this.style = null
    this.unbindListeners()
    this.mutationObserver?.disconnect()
    this.mutationObserver = null
    if (this.resyncTimer) {
      clearTimeout(this.resyncTimer)
      this.resyncTimer = null
    }
    this.unfloat()
    this.resizeObserver = null
    for (const name of AUTO_HIDE_CSS_VARS) {
      document.documentElement?.style?.removeProperty(name)
    }
    this.config = null
    this.lastPointer = null
    this.focusReveal = false
    this.lastPageGestureAt = 0
    this.pointerInOphelUi = false
  }

  private generateCSS(config: AutoHideInputConfig): string {
    const container = config.container
    const hiddenOffset = config.hiddenOffsetPx ?? DEFAULT_AUTO_HIDE_HIDDEN_OFFSET_PX
    const zIndex = config.zIndex ?? DEFAULT_AUTO_HIDE_Z_INDEX
    const floatCss = `
html.${AUTO_HIDE_FLOAT_CLASS} ${container} {
  position: fixed !important;
  top: var(--gh-ahi-top) !important;
  left: var(--gh-ahi-left) !important;
  width: var(--gh-ahi-width) !important;
  max-width: var(--gh-ahi-width) !important;
  padding-bottom: var(--gh-ahi-footer, 0px) !important;
  margin: 0 !important;
  box-sizing: border-box;
  overflow: visible !important;
  z-index: ${zIndex} !important;
  background: var(--gh-ahi-bg, transparent) !important;
  transform: translateY(0);
  opacity: 1;
  transition:
    transform 0.3s cubic-bezier(0.2, 0.8, 0.2, 1),
    opacity 0.3s cubic-bezier(0.2, 0.8, 0.2, 1);
  will-change: transform, opacity;
}
html.${AUTO_HIDE_FLOAT_CLASS}.${AUTO_HIDE_HIDDEN_CLASS} ${container} {
  transform: translateY(calc(100% + ${hiddenOffset}px)) !important;
  opacity: 0.01 !important;
  pointer-events: none !important;
}
html.${AUTO_HIDE_FLOAT_CLASS}.${AUTO_HIDE_NO_ANIM_CLASS} ${container} {
  transition: none !important;
}
`.trim()

    const spacerCss = config.scrollContainer
      ? `
html.${AUTO_HIDE_FLOAT_CLASS} ${config.scrollContainer}::after {
  content: "";
  display: block;
  flex-shrink: 0;
  width: 100%;
  height: ${config.spacerHeight ?? AUTO_HIDE_DEFAULT_SPACER_HEIGHT}px;
  pointer-events: none;
}`.trim()
      : ""

    return [floatCss, spacerCss, buildStyleRulesCSS(config.styles || [])].filter(Boolean).join("\n")
  }

  private syncLayout(): void {
    const config = this.config
    const container = config ? safeQuerySelector(document, config.container) : null
    const root = document.documentElement
    if (!root) return

    root.classList.add(AUTO_HIDE_NO_ANIM_CLASS)
    try {
      if (!config || !container) {
        this.unfloat()
        return
      }

      if (root.classList.contains(AUTO_HIDE_FLOAT_CLASS)) {
        root.classList.remove(AUTO_HIDE_FLOAT_CLASS)
        void container.offsetHeight
      }

      const rect = container.getBoundingClientRect()
      if (rect.width <= 0 || rect.height <= 0) {
        this.unfloat()
        return
      }

      const footerPad = Math.max(0, Math.ceil(window.innerHeight - rect.bottom))
      root.style.setProperty("--gh-ahi-top", `${rect.top}px`)
      root.style.setProperty("--gh-ahi-left", `${rect.left}px`)
      root.style.setProperty("--gh-ahi-width", `${rect.width}px`)
      root.style.setProperty("--gh-ahi-footer", `${footerPad}px`)
      root.style.setProperty("--gh-ahi-bg", this.resolveBackground(container))
      root.classList.add(AUTO_HIDE_FLOAT_CLASS)

      void container.offsetHeight

      this.container = container
      this.observeContainer(container)
    } finally {
      root.classList.remove(AUTO_HIDE_NO_ANIM_CLASS)
    }
  }

  private resolveBackground(container: HTMLElement): string {
    let current: HTMLElement | null = container
    while (current) {
      const bg = getComputedStyle(current).backgroundColor
      if (bg && bg !== "transparent" && bg !== "rgba(0, 0, 0, 0)") return bg
      current = current.parentElement
    }
    if (document.body) {
      return getComputedStyle(document.body).backgroundColor || "transparent"
    }
    return "transparent"
  }

  private unfloat(): void {
    const root = document.documentElement
    root?.classList.remove(AUTO_HIDE_FLOAT_CLASS)
    root?.classList.remove(AUTO_HIDE_HIDDEN_CLASS)
    this.hidden = null
    this.container = null
    this.cancelHideTimer()
    this.cancelSettleTimer()
    this.resizeObserver?.disconnect()
    this.observedTarget = null
  }

  private observeContainer(container: HTMLElement): void {
    if (this.observedTarget === container) return
    if (!this.resizeObserver && typeof ResizeObserver !== "undefined") {
      this.resizeObserver = new ResizeObserver(() => {
        this.scheduleResync()
      })
    }
    if (!this.resizeObserver) return
    this.resizeObserver.disconnect()
    this.resizeObserver.observe(container)
    this.observedTarget = container
  }

  private startMutationObserver(): void {
    if (this.mutationObserver || !document.body || typeof MutationObserver === "undefined") return

    this.mutationObserver = new MutationObserver((mutations) => {
      const config = this.config
      if (!config) return
      const container = this.container
      if (!container || !container.isConnected) {
        if (mutations.some((mutation) => mutation.addedNodes.length > 0)) {
          this.scheduleResync()
        }
        return
      }
      const touchesContainer = mutations.some((mutation) => {
        const target = mutation.target
        return (
          target === container ||
          container.contains(target) ||
          (target instanceof Element && target.contains(container))
        )
      })
      if (touchesContainer && !safeMatches(container, config.container)) {
        this.scheduleResync()
      }
    })
    this.mutationObserver.observe(document.body, { childList: true, subtree: true })
  }

  private isInputFocused(): boolean {
    return !!(
      this.container &&
      document.activeElement &&
      this.container.contains(document.activeElement)
    )
  }

  private isFocusRevealed(): boolean {
    return this.focusReveal && this.isInputFocused()
  }

  private hasDraft(): boolean {
    return this.siteAdapter.hasInputDraft()
  }

  private updateVisibility = (event?: PointerEvent): void => {
    if (!this.enabled) return

    if (this.hasDraft()) {
      this.pointerInOphelUi = false
      this.cancelHideTimer()
      this.setHidden(false)
      return
    }

    if (this.isInteractionFrozen()) {
      this.cancelHideTimer()
      return
    }

    if (this.shouldReveal(event)) {
      this.cancelHideTimer()
      this.setHidden(false)
      return
    }

    if (this.shouldHide(event)) {
      this.scheduleHide()
      return
    }

    this.cancelHideTimer()
  }

  private isInteractionFrozen(): boolean {
    return this.pointerInOphelUi || this.isOphelUiActive() || this.isWindowUnfocused()
  }

  private isWindowUnfocused(): boolean {
    return typeof document.hasFocus === "function" && !document.hasFocus()
  }

  private shouldReveal(event?: PointerEvent): boolean {
    if (this.isCoarsePointer() || this.isFocusRevealed() || this.hasDraft()) {
      return true
    }
    const pointer = event ?? this.lastPointer
    if (!pointer) return false
    const revealDistance = this.config?.revealDistancePx ?? DEFAULT_AUTO_HIDE_REVEAL_DISTANCE_PX
    return window.innerHeight - pointer.clientY <= revealDistance
  }

  private shouldHide(event?: PointerEvent): boolean {
    const pointer = event ?? this.lastPointer
    if (!pointer) return true
    const revealDistance = this.config?.revealDistancePx ?? DEFAULT_AUTO_HIDE_REVEAL_DISTANCE_PX
    const hideDistance = Math.max(
      this.config?.hideDistancePx ?? DEFAULT_AUTO_HIDE_HIDE_DISTANCE_PX,
      revealDistance + 1,
    )
    return window.innerHeight - pointer.clientY >= hideDistance
  }

  private scheduleHide(): void {
    if (this.hideTimer) return
    this.hideTimer = setTimeout(() => {
      this.hideTimer = null
      if (!this.enabled) return
      if (this.isInteractionFrozen()) return
      if (this.shouldReveal()) return
      this.setHidden(true)
    }, AUTO_HIDE_HIDE_DELAY_MS)
  }

  private cancelHideTimer(): void {
    if (!this.hideTimer) return
    clearTimeout(this.hideTimer)
    this.hideTimer = null
  }

  private isOphelUiEvent(event: Event): boolean {
    const target = event.target as Element | null
    if (!target || typeof target.closest !== "function") return false
    return safeClosest(target, OPHEL_UI_HOST_SELECTOR) !== null
  }

  private isOphelUiActive(): boolean {
    const active = document.activeElement
    return !!active && safeMatches(active, OPHEL_UI_HOST_SELECTOR)
  }

  private isCoarsePointer(): boolean {
    if (typeof window.matchMedia !== "function") return false
    if (!this.coarsePointer) {
      this.coarsePointer = window.matchMedia("(pointer: coarse)")
    }
    return this.coarsePointer.matches
  }

  private setHidden(hidden: boolean): void {
    const currentlyHidden = this.hidden === true
    if (hidden === currentlyHidden) {
      this.hidden = hidden
      return
    }
    this.hidden = hidden
    if (hidden) {
      this.cancelSettleTimer()
      this.syncLayout()
      if (document.documentElement?.classList.contains(AUTO_HIDE_FLOAT_CLASS)) {
        document.documentElement.classList.add(AUTO_HIDE_HIDDEN_CLASS)
      } else {
        this.hidden = false
      }
      return
    }
    this.syncLayout()
    if (document.documentElement?.classList.contains(AUTO_HIDE_FLOAT_CLASS)) {
      document.documentElement.classList.remove(AUTO_HIDE_HIDDEN_CLASS)
      this.scheduleSettle()
    } else {
      this.hidden = false
    }
  }

  private scheduleSettle(): void {
    this.cancelSettleTimer()
    this.settleTimer = setTimeout(() => {
      this.settleTimer = null
      if (this.hidden !== false) return
      if (!this.enabled) return
      document.documentElement?.classList.remove(AUTO_HIDE_FLOAT_CLASS)
    }, AUTO_HIDE_SETTLE_DELAY_MS)
  }

  private cancelSettleTimer(): void {
    if (!this.settleTimer) return
    clearTimeout(this.settleTimer)
    this.settleTimer = null
  }

  private handlePointerMove = (event: PointerEvent): void => {
    const inOphelUi = this.isOphelUiEvent(event)
    this.pointerInOphelUi = inOphelUi
    this.lastPointer = inOphelUi ? null : event
    if (this.pointerTimer) return
    this.pointerTimer = setTimeout(() => {
      this.pointerTimer = null
      this.updateVisibility(this.lastPointer ?? undefined)
    }, AUTO_HIDE_POINTER_THROTTLE_MS)
  }

  private handleScroll = (): void => {
    if (this.scrollTimer) return
    this.scrollTimer = setTimeout(() => {
      this.scrollTimer = null
      this.updateVisibility()
    }, AUTO_HIDE_SCROLL_THROTTLE_MS)
  }

  private handleFocusIn = (event: FocusEvent): void => {
    if (this.isOphelUiEvent(event)) {
      this.cancelHideTimer()
      return
    }
    if (this.isWindowUnfocused()) return
    const target = event.target as Element | null
    const intoContainer = !!(target && this.container && this.container.contains(target))
    if (intoContainer && Date.now() - this.lastPageGestureAt <= AUTO_HIDE_FOCUS_GESTURE_WINDOW_MS) {
      this.focusReveal = true
    }
    this.updateVisibility()
  }

  private handleFocusOut = (event: FocusEvent): void => {
    if (this.isOphelUiEvent(event)) return
    const target = event.target as Element | null
    setTimeout(() => {
      if (this.isWindowUnfocused()) return
      if (this.isOphelUiActive()) {
        this.cancelHideTimer()
        return
      }
      if (target && this.container?.contains(target)) {
        this.focusReveal = false
      }
      this.updateVisibility()
    }, 0)
  }

  private handlePointerDown = (event: PointerEvent): void => {
    if (this.isOphelUiEvent(event)) {
      this.pointerInOphelUi = true
      this.lastPointer = null
      this.cancelHideTimer()
      return
    }
    this.pointerInOphelUi = false
    this.lastPointer = event
    this.lastPageGestureAt = Date.now()
    const target = event.target as Element | null
    if (target && this.container?.contains(target)) {
      this.focusReveal = true
    }
    this.updateVisibility(event)
  }

  private handleKeyDown = (event: KeyboardEvent): void => {
    if (this.isOphelUiEvent(event)) return
    this.lastPageGestureAt = Date.now()
    const target = event.target as Element | null
    if (target && this.container?.contains(target)) {
      this.focusReveal = true
      this.pointerInOphelUi = false
      this.updateVisibility()
    }
  }

  private handleWindowBlur = (): void => {
    this.cancelHideTimer()
  }

  private handleInputEvent = (event: Event): void => {
    if (this.isOphelUiEvent(event)) return
    this.updateVisibility()
  }

  private handleWindowResize = (): void => {
    this.scheduleResync()
  }

  private bindListeners(): void {
    if (this.listenersBound) return
    document.addEventListener("pointermove", this.handlePointerMove, { passive: true })
    document.addEventListener("pointerdown", this.handlePointerDown, true)
    document.addEventListener("keydown", this.handleKeyDown, true)
    document.addEventListener("scroll", this.handleScroll, { passive: true, capture: true })
    document.addEventListener("focusin", this.handleFocusIn, true)
    document.addEventListener("focusout", this.handleFocusOut, true)
    document.addEventListener("input", this.handleInputEvent, true)
    window.addEventListener("resize", this.handleWindowResize, { passive: true })
    window.addEventListener("blur", this.handleWindowBlur)
    this.listenersBound = true
  }

  private unbindListeners(): void {
    if (!this.listenersBound) return
    document.removeEventListener("pointermove", this.handlePointerMove)
    document.removeEventListener("pointerdown", this.handlePointerDown, true)
    document.removeEventListener("keydown", this.handleKeyDown, true)
    document.removeEventListener("scroll", this.handleScroll, true)
    document.removeEventListener("focusin", this.handleFocusIn, true)
    document.removeEventListener("focusout", this.handleFocusOut, true)
    document.removeEventListener("input", this.handleInputEvent, true)
    window.removeEventListener("resize", this.handleWindowResize)
    window.removeEventListener("blur", this.handleWindowBlur)
    this.listenersBound = false
    if (this.pointerTimer) {
      clearTimeout(this.pointerTimer)
      this.pointerTimer = null
    }
    if (this.scrollTimer) {
      clearTimeout(this.scrollTimer)
      this.scrollTimer = null
    }
  }
}
