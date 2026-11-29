import type { PanelAvoidanceConfig, PanelAvoidanceInsetConfig, SiteAdapter } from "~adapters/base"
import { useSettingsStore } from "~stores/settings-store"
import type { PageWidthConfig } from "~utils/storage"

import {
  OPHEL_INJECTED_CONTENT_SELECTOR,
  OPHEL_PANEL_SHADOW_HOST_SELECTOR,
  OPHEL_UI_HOST_SELECTOR,
  compileSupportedSelector,
  safeClosest,
  safeMatches,
  safeQuerySelector,
  safeQuerySelectorAll,
  splitTopLevelSelectors,
} from "./selector-utils"
import {
  LAYOUT_STYLE_IDS,
  LIGHT_STYLE_PRIORITY_ORDER,
  SHADOW_STYLE_PRIORITY_ORDER,
  buildWidthCSSFromSelectors,
  removeOrderedStyle,
  upsertOrderedStyle,
} from "./style-registry"

const DEFAULT_PANEL_AVOIDANCE_GAP = 16
const DEFAULT_PANEL_AVOIDANCE_MIN_VISIBLE_WIDTH = 120
const DEFAULT_PANEL_AVOIDANCE_MIN_SAFE_WIDTH = 360
const DEFAULT_PANEL_AVOIDANCE_MIN_VIEWPORT_WIDTH = 768
const PANEL_HOVER_WIDTH_ACTIVE_ATTR = "data-panel-hover-width-active"
const PANEL_BASE_WIDTH_ATTR = "data-panel-base-width"
const PANEL_ANCHOR_SIDE_ATTR = "data-panel-anchor-side"
const PANEL_HOVER_WIDTH_AVOIDANCE_SUPPRESSION_MS = 260
const PANEL_AVOIDANCE_SCOPE_ATTR = "data-gh-panel-avoidance-scope"
let panelAvoidanceScopeToken = 0

interface PanelReservation {
  targetWidth: number
  leftInset: number
  rightInset: number
  leftEdgeInset: number
  rightEdgeInset: number
}

interface HorizontalRect {
  left: number
  right: number
  width: number
}

interface PanelAvoidanceObstacle {
  element: HTMLElement
  rect: DOMRect
}

interface ScopeGeometryMetric {
  width: number
  left: number
}

export interface PanelAvoidanceDependencies {
  siteAdapter: SiteAdapter
  getPageWidthConfig: () => PageWidthConfig
  onAvoidanceApplied?: (changed: boolean) => void
  onShadowStyleChanged?: (shadowCss: string) => void
}

/**
 * 面板安全区避让管理器
 * 独立于 AutoHideInput，仅在避让 CSS 实际变更时通过回调通知外层。
 */
export class PanelAvoidanceManager {
  private deps: PanelAvoidanceDependencies
  private config: PanelAvoidanceConfig | null = null

  private started = false
  private rafId: number | null = null
  private lightStyle: HTMLStyleElement | null = null
  private lightCss = ""
  private shadowCss = ""

  private hostObserver: MutationObserver | null = null
  private shadowRootObservers = new Map<ShadowRoot, MutationObserver>()
  private panelObserver: MutationObserver | null = null
  private panelResizeObserver: ResizeObserver | null = null
  private scopeResizeObserver: ResizeObserver | null = null

  private observedPanel: HTMLElement | null = null
  private observedScope: HTMLElement | null = null
  private observedScopes: HTMLElement[] = []
  private lastExternalObstacles: HTMLElement[] = []

  private scopeMetrics = new WeakMap<Element, ScopeGeometryMetric>()
  private scopeMarkers = new Map<HTMLElement, { token: string; previousValue: string | null }>()
  private scopeCache = new Map<string, HTMLElement | null>()
  private hoverWidthSuppressedUntil = 0

  // host/shadow observer 回调每批 mutation 都会用到，预编译缓存避免反复解析选择器
  private contentSelector = ""
  private obstacleSelector = ""
  private layoutSelector = ""
  private selectorPathname = ""

  constructor(deps: PanelAvoidanceDependencies) {
    this.deps = deps
    this.config = this.readAdapterConfig()
    this.rebuildMutationSelectors()
  }

  private readAdapterConfig(): PanelAvoidanceConfig | null {
    return (
      this.deps.siteAdapter.getCapabilities().layout?.getPanelAvoidanceConfig?.() ??
      this.deps.siteAdapter.getPanelAvoidanceConfig()
    )
  }

  private rebuildMutationSelectors(): void {
    this.selectorPathname = window.location?.pathname ?? ""
    this.contentSelector = compileSupportedSelector([
      ...this.deps.siteAdapter.getChatContentSelectors(),
      this.deps.siteAdapter.getUserQuerySelector(),
    ])
    const config = this.config
    const allObstacleSelectors = [
      ...(config?.obstacleSelectors || []),
      ...(config?.insetSelectors || []).flatMap((inset) => inset.obstacleSelectors || []),
    ]
    this.obstacleSelector = compileSupportedSelector(allObstacleSelectors)
    this.layoutSelector = compileSupportedSelector([
      config?.scopeSelector,
      ...allObstacleSelectors,
      ...(config?.insetSelectors || []).map((inset) => inset.scopeSelector),
    ])
  }

  refreshAdapterConfig(): void {
    this.config = this.readAdapterConfig()
    this.rebuildMutationSelectors()
  }

  updatePageWidthConfig(_config: PageWidthConfig): void {
    this.refreshAdapterConfig()
    this.scheduleUpdate()
  }

  getShadowCss(): string {
    return this.shadowCss
  }

  start(): void {
    if (this.started) return

    this.config = this.readAdapterConfig()
    if (!this.config) return
    this.rebuildMutationSelectors()

    this.started = true
    window.addEventListener("resize", this.scheduleUpdate)
    window.visualViewport?.addEventListener("resize", this.scheduleUpdate)
    window.addEventListener("ophel:shadowHostMounted", this.scheduleUpdate)
    window.addEventListener("ophel:panelAvoidanceSync", this.scheduleUpdate)
    document.addEventListener("visibilitychange", this.handleVisibilityChange)

    if (document.body) {
      this.hostObserver = new MutationObserver(this.handleHostMutations)
      this.hostObserver.observe(document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["class", "style", "hidden", "aria-hidden", "inert", "data-state"],
      })
    }

    this.scheduleUpdate()
  }

  refresh(): void {
    this.scheduleUpdate()
  }

  stop(): void {
    if (!this.started) {
      this.clearStyle()
      return
    }

    this.started = false
    window.removeEventListener("resize", this.scheduleUpdate)
    window.visualViewport?.removeEventListener("resize", this.scheduleUpdate)
    window.removeEventListener("ophel:shadowHostMounted", this.scheduleUpdate)
    window.removeEventListener("ophel:panelAvoidanceSync", this.scheduleUpdate)
    document.removeEventListener("visibilitychange", this.handleVisibilityChange)

    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId)
      this.rafId = null
    }

    this.hostObserver?.disconnect()
    this.hostObserver = null
    this.syncShadowRootObservers(new Set())
    this.panelObserver?.disconnect()
    this.panelObserver = null
    this.panelResizeObserver?.disconnect()
    this.panelResizeObserver = null
    this.scopeResizeObserver?.disconnect()
    this.scopeResizeObserver = null

    this.observedPanel = null
    this.observedScope = null
    this.observedScopes = []
    this.lastExternalObstacles = []
    this.hoverWidthSuppressedUntil = 0
    this.clearStyle()
  }

  syncToShadowRoots(shadowRoots: Iterable<ShadowRoot>): void {
    for (const shadowRoot of shadowRoots) {
      if (this.shadowCss) {
        upsertOrderedStyle(
          shadowRoot,
          LAYOUT_STYLE_IDS.PANEL_AVOIDANCE_SHADOW,
          this.shadowCss,
          SHADOW_STYLE_PRIORITY_ORDER,
        )
      } else {
        removeOrderedStyle(shadowRoot, LAYOUT_STYLE_IDS.PANEL_AVOIDANCE_SHADOW)
      }
    }
  }

  onShadowRootsDiscovered(shadowRoots: Iterable<ShadowRoot>): void {
    const roots = Array.from(shadowRoots)
    if (roots.length === 0) return

    this.syncToShadowRoots(roots)
    if (this.started && !this.hasConnectedScope()) {
      this.scheduleUpdate()
    }
  }

  private hasConnectedScope(): boolean {
    return (
      Boolean(this.observedScope?.isConnected) ||
      this.observedScopes.some((scope) => scope.isConnected)
    )
  }

  private scheduleUpdate = (): void => {
    if (!this.started || !this.config) return
    if (this.rafId !== null) return

    this.rafId = window.requestAnimationFrame(() => {
      this.rafId = null
      this.syncStyle()
    })
  }

  private handleVisibilityChange = (): void => {
    if (document.visibilityState !== "hidden") {
      this.scheduleUpdate()
    }
  }

  // ==================== 测量与 CSS 生成 ====================

  private generateCSS(
    panel: HTMLElement,
    reservation: PanelReservation | null,
    useGlobalSelector = true,
    measuredScope?: HTMLElement,
    scopeMarker?: string,
  ): string {
    const config = this.config
    if (!config) return ""

    const widthCss = reservation
      ? buildWidthCSSFromSelectors(
          measuredScope && scopeMarker
            ? config.widthSelectors
                .filter((rule) =>
                  this.hasTarget(measuredScope, rule.globalSelector || rule.selector),
                )
                .map((rule) => ({
                  ...rule,
                  selector: this.scopeSelector(rule.globalSelector || rule.selector, scopeMarker),
                  globalSelector: undefined,
                }))
            : config.widthSelectors,
          `${Math.max(0, Math.floor(reservation.targetWidth))}px`,
          useGlobalSelector,
        )
      : ""

    const insetCss = (config.insetSelectors || [])
      .map((insetConfig) => {
        if (measuredScope && !this.hasTarget(measuredScope, insetConfig.selector)) {
          return ""
        }
        const insetReservation = this.getInsetReservation(
          panel,
          insetConfig,
          reservation,
          measuredScope,
        )
        if (!insetReservation) return ""

        return this.buildInsetCSS(
          scopeMarker
            ? {
                ...insetConfig,
                selector: this.scopeSelector(insetConfig.selector, scopeMarker),
              }
            : insetConfig,
          `${Math.max(
            0,
            Math.floor(
              insetConfig.insetMode === "edge"
                ? insetReservation.leftEdgeInset
                : insetReservation.leftInset,
            ),
          )}px`,
          `${Math.max(
            0,
            Math.floor(
              insetConfig.insetMode === "edge"
                ? insetReservation.rightEdgeInset
                : insetReservation.rightInset,
            ),
          )}px`,
        )
      })
      .join("\n")

    return [widthCss, insetCss].filter(Boolean).join("\n")
  }

  private getInsetReservation(
    panel: HTMLElement,
    config: PanelAvoidanceInsetConfig,
    fallbackReservation: PanelReservation | null,
    measuredScope?: HTMLElement,
  ): PanelReservation | null {
    if (!config.scopeSelector) return fallbackReservation

    const scope = measuredScope
      ? [measuredScope, ...safeQuerySelectorAll(measuredScope, config.scopeSelector)].find(
          (candidate): candidate is HTMLElement =>
            candidate instanceof HTMLElement &&
            safeMatches(candidate, config.scopeSelector!) &&
            this.isScopeVisible(candidate),
        )
      : this.findScope(config.scopeSelector)
    if (!scope) return null

    return this.getPanelReservation(
      panel,
      this.getScopeRect(scope),
      config.obstacleSelectors,
      config.minSafeWidth,
    )
  }

  private buildInsetCSS(
    config: PanelAvoidanceInsetConfig,
    leftInset: string,
    rightInset: string,
  ): string {
    const applySide = config.applySide || "both"
    const leftProperty = config.leftProperty || "padding-left"
    const rightProperty = config.rightProperty || "padding-right"
    const extra = config.extraCss || ""
    const leftCss = applySide === "right" ? "" : `${leftProperty}: ${leftInset} !important;`
    const rightCss = applySide === "left" ? "" : `${rightProperty}: ${rightInset} !important;`

    return `${config.selector} { ${leftCss} ${rightCss} ${extra} }`
  }

  private getBaseWidth(scopeWidth: number): number {
    const pageWidthConfig = this.deps.getPageWidthConfig()
    const rawWidth = pageWidthConfig?.enabled
      ? `${pageWidthConfig.value}${pageWidthConfig.unit}`
      : this.config?.defaultWidth
    const parsedWidth = this.parseWidth(rawWidth, scopeWidth)

    return parsedWidth ?? scopeWidth
  }

  private parseWidth(rawWidth: string | undefined, scopeWidth: number): number | null {
    if (!rawWidth) return null

    const width = rawWidth.trim()
    const numericValue = Number.parseFloat(width)
    if (!Number.isFinite(numericValue) || numericValue <= 0) return null

    if (width.endsWith("%")) {
      return (scopeWidth * numericValue) / 100
    }
    if (width.endsWith("px")) {
      return numericValue
    }

    return numericValue
  }

  private findMainPanel(): HTMLElement | null {
    if (this.observedPanel?.isConnected) {
      return this.observedPanel
    }

    const shadowHosts = safeQuerySelectorAll(document, OPHEL_PANEL_SHADOW_HOST_SELECTOR)
    for (const host of shadowHosts) {
      const candidate = host.shadowRoot?.querySelector(".gh-main-panel")
      if (candidate instanceof HTMLElement) {
        return candidate
      }
    }

    return safeQuerySelector(document, ".gh-main-panel")
  }

  private findScope(selector = this.config?.scopeSelector): HTMLElement | null {
    if (!selector) return null

    if (this.scopeCache.has(selector)) {
      return this.scopeCache.get(selector) ?? null
    }

    const findVisible = (candidates: Iterable<HTMLElement>): HTMLElement | null => {
      for (const candidate of candidates) {
        const rect = candidate.getBoundingClientRect()
        if (rect.width > 0 && rect.height > 0) return candidate
      }
      return null
    }

    const scope =
      findVisible(safeQuerySelectorAll(document, selector)) ||
      (this.deps.siteAdapter.usesShadowDOM()
        ? findVisible(safeQuerySelectorAll(document, selector, { shadow: true }))
        : null)
    this.scopeCache.set(selector, scope)
    return scope
  }

  private isScopeVisible(scope: HTMLElement): boolean {
    const rect = scope.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0 || rect.right <= 0 || rect.left >= window.innerWidth) {
      return false
    }
    if (safeClosest(scope, '[hidden], [aria-hidden="true"], [inert]')) return false
    const style = window.getComputedStyle(scope)
    return (
      style.display !== "none" && style.visibility !== "hidden" && style.visibility !== "collapse"
    )
  }

  private hasTarget(scope: HTMLElement, selector: string): boolean {
    return safeMatches(scope, selector) || Boolean(safeQuerySelector(scope, selector))
  }

  private scopeSelector(selector: string, marker: string): string {
    const compiled = compileSupportedSelector(selector)
    if (!compiled) return ""
    return splitTopLevelSelectors(compiled)
      .map((branch) => `${marker}:is(${branch}), ${marker} :is(${branch})`)
      .join(", ")
  }

  private clearScopeMarkers(keep = new Set<HTMLElement>()): void {
    for (const [scope, { token, previousValue }] of this.scopeMarkers) {
      if (keep.has(scope)) continue
      if (scope.getAttribute(PANEL_AVOIDANCE_SCOPE_ATTR) === token) {
        if (previousValue === null) scope.removeAttribute(PANEL_AVOIDANCE_SCOPE_ATTR)
        else scope.setAttribute(PANEL_AVOIDANCE_SCOPE_ATTR, previousValue)
      }
      this.scopeMarkers.delete(scope)
    }
  }

  private getScopeRect(scope: HTMLElement | null): HorizontalRect {
    if (!scope) {
      return {
        left: 0,
        right: window.innerWidth,
        width: window.innerWidth,
      }
    }

    const rect = scope.getBoundingClientRect()
    const left = Math.max(0, rect.left)
    const right = Math.min(window.innerWidth, rect.right)

    return {
      left,
      right,
      width: Math.max(0, right - left),
    }
  }

  private isViewportTooNarrow(): boolean {
    const minViewportWidth =
      this.config?.minViewportWidth ?? DEFAULT_PANEL_AVOIDANCE_MIN_VIEWPORT_WIDTH
    const viewportWidth = Math.min(
      window.innerWidth,
      window.visualViewport?.width ?? window.innerWidth,
    )

    return viewportWidth < minViewportWidth
  }

  private getPanelReservation(
    panel: HTMLElement,
    scopeRect: HorizontalRect,
    obstacleSelectors = this.config?.obstacleSelectors,
    minSafeWidth?: number,
  ): PanelReservation | null {
    const config = this.config
    if (!config || !panel.isConnected) return null

    const root = safeClosest(panel, ".gh-root")
    if (root?.classList.contains("gh-pass-through")) return null
    if (this.isSuppressedByPanelState(panel)) return null

    const obstacles = this.getObstacles(panel, obstacleSelectors)
    if (obstacles.length === 0) return null
    return this.getReservationFromObstacles(obstacles, scopeRect, minSafeWidth)
  }

  private getObstacles(
    panel: HTMLElement,
    obstacleSelectors = this.config?.obstacleSelectors,
  ): PanelAvoidanceObstacle[] {
    const obstacles: PanelAvoidanceObstacle[] = []
    const panelRect = this.getVisibleObstacleRect(panel, {
      minWidth: this.config?.minVisiblePanelWidth,
      minHeight: 120,
    })

    if (!panelRect) return obstacles
    obstacles.push({ element: panel, rect: panelRect })

    const usesShadow = this.deps.siteAdapter.usesShadowDOM()
    for (const selector of obstacleSelectors || []) {
      const candidates = safeQuerySelectorAll(document, selector, { shadow: usesShadow })

      for (const candidate of candidates) {
        if (
          candidate === panel ||
          panel.contains(candidate) ||
          safeClosest(candidate, ".gh-root")
        ) {
          continue
        }

        if (!this.lastExternalObstacles.includes(candidate)) {
          this.lastExternalObstacles.push(candidate)
        }

        const rect = this.getVisibleObstacleRect(candidate, {
          minWidth: 80,
          minHeight: 120,
        })
        if (!rect) continue

        obstacles.push({ element: candidate, rect })
      }
    }

    return this.dedupeObstacles(obstacles)
  }

  private getVisibleObstacleRect(
    element: HTMLElement,
    options: { minWidth?: number; minHeight?: number },
  ): DOMRect | null {
    const style = window.getComputedStyle(element)
    if (
      style.display === "none" ||
      style.visibility === "hidden" ||
      Number.parseFloat(style.opacity || "1") <= 0.1
    ) {
      return null
    }

    const rect = this.getObstacleRect(element)
    const visibleLeft = Math.max(0, rect.left)
    const visibleRight = Math.min(window.innerWidth, rect.right)
    const visibleWidth = Math.max(0, visibleRight - visibleLeft)
    const minVisibleWidth = options.minWidth ?? DEFAULT_PANEL_AVOIDANCE_MIN_VISIBLE_WIDTH
    const minVisibleHeight = options.minHeight ?? 0

    if (visibleWidth < minVisibleWidth || rect.height < minVisibleHeight) return null

    return rect
  }

  private getObstacleRect(element: HTMLElement): DOMRect {
    const rect = element.getBoundingClientRect()
    if (
      !element.classList.contains("gh-main-panel") ||
      element.getAttribute(PANEL_HOVER_WIDTH_ACTIVE_ATTR) !== "true"
    ) {
      return rect
    }

    const baseWidth = Number.parseFloat(element.getAttribute(PANEL_BASE_WIDTH_ATTR) || "")
    if (!Number.isFinite(baseWidth) || baseWidth <= 0 || baseWidth >= rect.width) {
      return rect
    }

    const anchorSide = element.getAttribute(PANEL_ANCHOR_SIDE_ATTR)
    const left = anchorSide === "right" ? rect.right - baseWidth : rect.left
    return new DOMRect(left, rect.top, baseWidth, rect.height)
  }

  private dedupeObstacles(obstacles: PanelAvoidanceObstacle[]): PanelAvoidanceObstacle[] {
    const deduped: PanelAvoidanceObstacle[] = []

    for (const obstacle of obstacles) {
      const duplicate = deduped.some(
        (existing) =>
          existing.element === obstacle.element ||
          (existing.element.contains(obstacle.element) &&
            this.areRectsSimilar(existing.rect, obstacle.rect)) ||
          (obstacle.element.contains(existing.element) &&
            this.areRectsSimilar(existing.rect, obstacle.rect)),
      )
      if (!duplicate) deduped.push(obstacle)
    }

    return deduped
  }

  private areRectsSimilar(left: DOMRect, right: DOMRect): boolean {
    return (
      Math.abs(left.left - right.left) < 2 &&
      Math.abs(left.right - right.right) < 2 &&
      Math.abs(left.top - right.top) < 2 &&
      Math.abs(left.bottom - right.bottom) < 2
    )
  }

  private getReservationFromObstacles(
    obstacles: PanelAvoidanceObstacle[],
    scopeRect: HorizontalRect,
    minSafeWidthOverride?: number,
  ): PanelReservation | null {
    const config = this.config
    if (!config || scopeRect.width <= 0) return null

    let reservedLeft = 0
    let reservedRight = 0
    const scopeCenter = scopeRect.left + scopeRect.width / 2

    for (const { rect } of obstacles) {
      const visibleLeft = Math.max(0, rect.left)
      const visibleRight = Math.min(window.innerWidth, rect.right)
      const overlapLeft = Math.max(scopeRect.left, visibleLeft)
      const overlapRight = Math.min(scopeRect.right, visibleRight)
      const overlapWidth = Math.max(0, overlapRight - overlapLeft)
      if (overlapWidth <= 0) continue

      const obstacleCenter = overlapLeft + overlapWidth / 2
      if (obstacleCenter < scopeCenter) {
        reservedLeft = Math.max(reservedLeft, overlapRight - scopeRect.left)
      } else {
        reservedRight = Math.max(reservedRight, scopeRect.right - overlapLeft)
      }
    }

    if (reservedLeft <= 0 && reservedRight <= 0) return null

    const gap = config.gap ?? DEFAULT_PANEL_AVOIDANCE_GAP
    const minSafeWidth =
      minSafeWidthOverride ?? config.minSafeWidth ?? DEFAULT_PANEL_AVOIDANCE_MIN_SAFE_WIDTH
    const leftGap = reservedLeft > 0 ? gap : 0
    const rightGap = reservedRight > 0 ? gap : 0
    const safeLeft = scopeRect.left + reservedLeft + leftGap
    const safeRight = scopeRect.right - reservedRight - rightGap
    const safeWidth = safeRight - safeLeft

    if (safeWidth < minSafeWidth) return null

    const baseWidth = this.getBaseWidth(scopeRect.width)
    const targetWidth = Math.min(baseWidth, safeWidth)
    const leftEdgeInset = Math.max(0, safeLeft - scopeRect.left)
    const rightEdgeInset = Math.max(0, scopeRect.right - safeRight)
    const leftover = Math.max(0, safeWidth - targetWidth) / 2
    const leftInset = leftEdgeInset + leftover
    const rightInset = rightEdgeInset + leftover

    return {
      targetWidth,
      leftInset,
      rightInset,
      leftEdgeInset,
      rightEdgeInset,
    }
  }

  private isSuppressedByPanelState(panel: HTMLElement): boolean {
    const panelMode = useSettingsStore.getState().settings?.panel?.panelMode ?? "floating"

    if (panelMode !== "floating") return true

    return (
      panel.classList.contains("launcher-peek") ||
      panel.classList.contains("edge-snapped-left") ||
      panel.classList.contains("edge-snapped-right")
    )
  }

  private markHoverWidthSuppressed(): void {
    this.hoverWidthSuppressedUntil = Math.max(
      this.hoverWidthSuppressedUntil,
      performance.now() + PANEL_HOVER_WIDTH_AVOIDANCE_SUPPRESSION_MS,
    )
  }

  private isHoverWidthSuppressed(panel: HTMLElement | null): boolean {
    if (panel?.classList.contains("dragging")) {
      return false
    }

    return (
      panel?.getAttribute(PANEL_HOVER_WIDTH_ACTIVE_ATTR) === "true" ||
      performance.now() < this.hoverWidthSuppressedUntil
    )
  }

  // ==================== 观测器管理 ====================

  private handlePanelMutation = (records: MutationRecord[]): void => {
    const panel = this.observedPanel
    const hasHoverWidthMutation = records.some(
      (record) =>
        record.type === "attributes" &&
        record.target === panel &&
        record.attributeName === PANEL_HOVER_WIDTH_ACTIVE_ATTR,
    )

    if (hasHoverWidthMutation || this.isHoverWidthSuppressed(panel)) {
      this.markHoverWidthSuppressed()
      return
    }

    this.scheduleUpdate()
  }

  private handlePanelResize = (): void => {
    if (this.isHoverWidthSuppressed(this.observedPanel)) {
      this.markHoverWidthSuppressed()
      return
    }

    this.scheduleUpdate()
  }

  private syncObservers(
    panel: HTMLElement | null,
    scope: HTMLElement | null,
    scopes?: HTMLElement[],
  ): void {
    if (this.observedPanel !== panel) {
      this.panelObserver?.disconnect()
      this.panelObserver = null
      this.panelResizeObserver?.disconnect()
      this.panelResizeObserver = null
      this.observedPanel = panel

      if (panel) {
        this.panelObserver = new MutationObserver(this.handlePanelMutation)
        this.panelObserver.observe(panel, {
          attributes: true,
          attributeFilter: [
            "class",
            "style",
            "data-edge-snap-transitioning",
            PANEL_HOVER_WIDTH_ACTIVE_ATTR,
            PANEL_BASE_WIDTH_ATTR,
            PANEL_ANCHOR_SIDE_ATTR,
          ],
        })

        if (typeof ResizeObserver !== "undefined") {
          this.panelResizeObserver = new ResizeObserver(this.handlePanelResize)
          this.panelResizeObserver.observe(panel)
        }
      }
    }

    const activeScopes = scopes ?? (scope ? [scope] : [])
    if (scopes) this.syncMultiScopeObservers(scopes)
    else this.syncSingleScopeObserver(scope)

    if (this.deps.siteAdapter.usesShadowDOM()) {
      const targetRoots = this.collectElementShadowRoots([
        ...activeScopes,
        ...this.lastExternalObstacles,
      ])
      this.syncShadowRootObservers(targetRoots)
    } else {
      this.syncShadowRootObservers(new Set())
    }
  }

  private handleScopeResize = (entries: ResizeObserverEntry[]): void => {
    let geometryChanged = false

    for (const entry of entries) {
      const rect = entry.target.getBoundingClientRect()
      // 优先使用 borderBoxSize 隔离 padding 变更引发的 contentRect.width 自激，
      // 同步记录 rect.left 以捕获外部侧栏推挤产生的水平平移。
      const borderBoxWidth = entry.borderBoxSize?.[0]?.inlineSize
      const rawWidth =
        typeof borderBoxWidth === "number" && borderBoxWidth > 0 ? borderBoxWidth : rect.width
      const nextWidth = Math.round(rawWidth)
      const nextLeft = Math.round(rect.left)

      const prev = this.scopeMetrics.get(entry.target)
      this.scopeMetrics.set(entry.target, { width: nextWidth, left: nextLeft })

      if (
        prev === undefined ||
        Math.abs(prev.width - nextWidth) >= 1 ||
        Math.abs(prev.left - nextLeft) >= 1
      ) {
        geometryChanged = true
      }
    }

    if (geometryChanged) {
      this.scheduleUpdate()
    }
  }

  private syncMultiScopeObservers(scopes: HTMLElement[]): void {
    if (
      this.observedScope === null &&
      scopes.length === this.observedScopes.length &&
      scopes.every((scope, index) => scope === this.observedScopes[index])
    ) {
      return
    }
    this.scopeResizeObserver?.disconnect()
    this.scopeResizeObserver = null
    this.observedScope = null
    this.observedScopes = scopes
    if (!scopes.length || typeof ResizeObserver === "undefined") return

    this.scopeResizeObserver = new ResizeObserver(this.handleScopeResize)
    scopes.forEach((scope) => this.scopeResizeObserver!.observe(scope))
  }

  private syncSingleScopeObserver(scope: HTMLElement | null): void {
    if (this.observedScope === scope && !this.observedScopes.length) return

    this.scopeResizeObserver?.disconnect()
    this.scopeResizeObserver = null
    this.observedScope = scope
    this.observedScopes = []

    if (!scope || typeof ResizeObserver === "undefined") return

    this.scopeResizeObserver = new ResizeObserver(this.handleScopeResize)
    this.scopeResizeObserver.observe(scope)
  }

  private collectObservedScopes(primaryScope: HTMLElement | null): HTMLElement[] {
    const scopes: HTMLElement[] = []
    const seen = new Set<HTMLElement>()
    const addScope = (candidate: HTMLElement | null) => {
      if (!candidate || seen.has(candidate)) return
      seen.add(candidate)
      scopes.push(candidate)
    }

    addScope(primaryScope)
    for (const inset of this.config?.insetSelectors || []) {
      if (!inset.scopeSelector) continue
      addScope(this.findScope(inset.scopeSelector))
    }
    return scopes
  }

  private collectElementShadowRoots(
    elements: Iterable<Element | null | undefined>,
  ): Set<ShadowRoot> {
    const roots = new Set<ShadowRoot>()
    const ShadowRootCtor = typeof ShadowRoot !== "undefined" ? ShadowRoot : null
    if (!ShadowRootCtor) return roots

    for (const el of elements) {
      if (!el || !el.isConnected) continue
      let root: Node | null = el.getRootNode()
      while (root instanceof ShadowRootCtor) {
        if (root.host && !this.deps.siteAdapter.shouldInjectIntoShadow(root.host)) {
          break
        }
        roots.add(root)
        root = root.host?.getRootNode?.() ?? null
      }
    }
    return roots
  }

  private syncShadowRootObservers(targetRoots: Set<ShadowRoot>): void {
    for (const [root, observer] of this.shadowRootObservers) {
      const hostDisconnected = root.host ? root.host.isConnected === false : false
      if (!targetRoots.has(root) || hostDisconnected) {
        observer.disconnect()
        this.shadowRootObservers.delete(root)
      }
    }

    if (typeof MutationObserver === "undefined") return

    for (const root of targetRoots) {
      if (this.shadowRootObservers.has(root)) continue
      if (root.host && root.host.isConnected === false) continue

      const observer = new MutationObserver(this.handleShadowRootMutations)
      observer.observe(root, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["class", "style", "hidden", "aria-hidden", "inert", "data-state"],
      })
      this.shadowRootObservers.set(root, observer)
    }
  }

  // ==================== 样式应用与清理 ====================

  private syncStyle(): void {
    this.scopeCache.clear()
    this.lastExternalObstacles = []

    if (!this.config) {
      this.syncShadowRootObservers(new Set())
      this.clearStyle()
      return
    }

    if (this.isViewportTooNarrow()) {
      this.syncShadowRootObservers(new Set())
      this.clearStyle()
      return
    }

    const panel = this.findMainPanel()
    if (this.config.scopeEachMatch) {
      this.syncEachScope(panel)
      return
    }

    this.clearScopeMarkers()
    const scope = this.findScope()
    if (this.config.scopeSelector && !scope) {
      this.syncObservers(panel, null)
      this.clearStyle()
      return
    }

    const scopeRect = this.getScopeRect(scope)
    const observedScopes = this.collectObservedScopes(scope)

    const reservation = panel ? this.getPanelReservation(panel, scopeRect) : null
    if (!panel) {
      this.syncObservers(
        panel,
        observedScopes.length > 1 ? null : observedScopes[0] ?? null,
        observedScopes.length > 1 ? observedScopes : undefined,
      )
      this.clearStyle()
      return
    }

    const css = this.generateCSS(panel, reservation, true)

    // 先把已收集的 scope + externalObstacles 同步给局部观察器（含 ShadowRoot 局部观察）
    if (observedScopes.length > 1) {
      this.syncObservers(panel, null, observedScopes)
    } else {
      this.syncObservers(panel, observedScopes[0] ?? null)
    }

    if (!css) {
      this.clearStyle()
      return
    }

    const shadowCss = this.deps.siteAdapter.usesShadowDOM()
      ? this.generateCSS(panel, reservation, false)
      : ""

    this.applyResolvedCss(css, shadowCss)
  }

  private syncEachScope(panel: HTMLElement | null): void {
    const selector = this.config?.scopeSelector
    const scopes = selector
      ? safeQuerySelectorAll(document, selector).filter((scope) => this.isScopeVisible(scope))
      : []

    if (!panel) {
      this.syncObservers(panel, null, scopes)
      this.clearStyle()
      return
    }

    const activeScopes = new Set<HTMLElement>()
    const rules: string[] = []
    for (const scope of scopes) {
      const existing = this.scopeMarkers.get(scope)
      const token = existing?.token ?? `pane-${++panelAvoidanceScopeToken}`
      const marker = `[${PANEL_AVOIDANCE_SCOPE_ATTR}="${token}"]`
      const reservation = this.getPanelReservation(panel, this.getScopeRect(scope))
      const css = this.generateCSS(panel, reservation, true, scope, marker).trim()
      if (!css) continue

      if (!existing) {
        this.scopeMarkers.set(scope, {
          token,
          previousValue: scope.getAttribute(PANEL_AVOIDANCE_SCOPE_ATTR),
        })
        scope.setAttribute(PANEL_AVOIDANCE_SCOPE_ATTR, token)
      }
      activeScopes.add(scope)
      rules.push(css)
    }

    this.syncObservers(panel, null, scopes)
    this.clearScopeMarkers(activeScopes)

    if (!rules.length) {
      this.clearStyle()
      return
    }

    this.applyResolvedCss(rules.join("\n"), "")
  }

  private applyResolvedCss(nextLightCss: string, nextShadowCss: string): void {
    const lightChanged = this.lightCss !== nextLightCss || !this.lightStyle?.isConnected
    const shadowChanged = this.shadowCss !== nextShadowCss

    this.lightCss = nextLightCss
    this.shadowCss = nextShadowCss

    this.lightStyle = upsertOrderedStyle(
      document,
      LAYOUT_STYLE_IDS.PANEL_AVOIDANCE,
      nextLightCss,
      LIGHT_STYLE_PRIORITY_ORDER,
    )

    if (shadowChanged) {
      this.deps.onShadowStyleChanged?.(nextShadowCss)
    }

    if (lightChanged || shadowChanged) {
      this.deps.onAvoidanceApplied?.(true)
    }
  }

  private clearStyle(): void {
    this.clearScopeMarkers()
    const hadLight = Boolean(this.lightCss) || Boolean(this.lightStyle?.isConnected)
    const hadShadow = Boolean(this.shadowCss)

    this.lightCss = ""
    this.shadowCss = ""
    this.lightStyle = null
    removeOrderedStyle(document, LAYOUT_STYLE_IDS.PANEL_AVOIDANCE)

    if (hadShadow) {
      this.deps.onShadowStyleChanged?.("")
    }

    if (hadLight || hadShadow) {
      this.deps.onAvoidanceApplied?.(true)
    }
  }

  // ==================== Mutation 过滤 ====================

  private isOphelOwnedNode(node: Node): boolean {
    if (!(node instanceof Element)) return false
    return (
      safeClosest(node, OPHEL_UI_HOST_SELECTOR) !== null ||
      safeClosest(node, OPHEL_INJECTED_CONTENT_SELECTOR) !== null
    )
  }

  private isOphelShadowStyleNode(node: Node): boolean {
    if (!(node instanceof Element)) return false
    const id = node.id
    if (id && id.startsWith("gh-")) return true
    if (node.hasAttribute("data-ophel-lazy-style")) return true
    return false
  }

  private nodeMatchesOrContainsSelector(node: Node, selector: string): boolean {
    if (!(node instanceof Element)) return false
    if (safeMatches(node, selector)) return true
    return node.childElementCount > 0 && safeQuerySelector(node, selector) !== null
  }

  private evaluateMutations(mutations: MutationRecord[], isShadowRootScope: boolean): boolean {
    if ((window.location?.pathname ?? "") !== this.selectorPathname) {
      this.rebuildMutationSelectors()
    }
    const contentSelector = this.contentSelector
    const obstacleSelector = this.obstacleSelector
    const layoutSelector = this.layoutSelector
    const hasConnectedPanel = Boolean(this.observedPanel?.isConnected)
    const hasConnectedScope = this.hasConnectedScope()

    const ShadowRootCtor = typeof ShadowRoot !== "undefined" ? ShadowRoot : null

    return mutations.some((mutation) => {
      const isShadowRootTarget =
        isShadowRootScope && ShadowRootCtor !== null && mutation.target instanceof ShadowRootCtor

      const target =
        mutation.target instanceof Element ? mutation.target : mutation.target.parentElement

      if (target) {
        if (this.isOphelOwnedNode(target)) return false
        if (isShadowRootScope && this.isOphelShadowStyleNode(target)) return false
      } else if (!isShadowRootTarget) {
        return false
      }

      if (mutation.type === "childList") {
        let hasElementChange = false
        let allElementChangesAreOphel = true
        let allElementChangesAreChatContent = Boolean(contentSelector)
        let touchesLayoutSelector = false

        const inspectNodes = (nodes: NodeList, isAdded: boolean) => {
          for (const node of nodes) {
            if (!(node instanceof Element)) continue
            hasElementChange = true

            if (
              !isShadowRootScope &&
              isAdded &&
              !hasConnectedPanel &&
              safeMatches(node, OPHEL_PANEL_SHADOW_HOST_SELECTOR)
            ) {
              touchesLayoutSelector = true
              return
            }

            if (this.isOphelOwnedNode(node)) continue
            if (isShadowRootScope && this.isOphelShadowStyleNode(node)) continue
            allElementChangesAreOphel = false

            if (layoutSelector && this.nodeMatchesOrContainsSelector(node, layoutSelector)) {
              touchesLayoutSelector = true
              return
            }

            if (allElementChangesAreChatContent && !safeMatches(node, contentSelector)) {
              allElementChangesAreChatContent = false
            }
          }
        }

        inspectNodes(mutation.addedNodes, true)
        if (!touchesLayoutSelector) {
          inspectNodes(mutation.removedNodes, false)
        }

        if (touchesLayoutSelector) return true
        if (!hasElementChange || allElementChangesAreOphel) return false
        if (target && contentSelector && safeClosest(target, contentSelector)) return false
        if (hasConnectedScope && allElementChangesAreChatContent) return false
        return true
      }

      // attributes 变更
      if (!target) return false

      if (contentSelector && safeClosest(target, contentSelector)) {
        return Boolean(layoutSelector && safeMatches(target, layoutSelector))
      }

      // 障碍容器自身或其子孙节点的显隐/状态切换（已在 contentSelector 隔离之后）
      if (obstacleSelector && safeClosest(target, obstacleSelector) !== null) {
        return true
      }

      if (layoutSelector && hasConnectedScope) {
        if (
          mutation.attributeName === "aria-hidden" ||
          mutation.attributeName === "inert" ||
          mutation.attributeName === "hidden"
        ) {
          return true
        }
        if (
          safeMatches(target, layoutSelector) ||
          (target.childElementCount > 0 && safeQuerySelector(target, layoutSelector) !== null)
        ) {
          return true
        }
        const tag = target.tagName
        return tag === "ASIDE" || tag === "NAV" || tag === "MAIN" || tag === "BODY"
      }

      return true
    })
  }

  private handleHostMutations = (mutations: MutationRecord[]): void => {
    if (this.evaluateMutations(mutations, false)) {
      this.scheduleUpdate()
    }
  }

  private handleShadowRootMutations = (mutations: MutationRecord[]): void => {
    if (this.evaluateMutations(mutations, true)) {
      this.scheduleUpdate()
    }
  }
}
