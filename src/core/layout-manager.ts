import type { LayoutCapability, SiteAdapter, WidthSelectorConfig } from "~adapters/base"
import { useSettingsStore } from "~stores/settings-store"
import { DOMToolkit } from "~utils/dom-toolkit"
import { INTER_LOCAL_FONT_FACE, getPlatformFontFamily } from "~utils/font"
import { t } from "~utils/i18n"
import type { PageWidthConfig, ZenModeConfig } from "~utils/storage"
import { createSafeHTML } from "~utils/trusted-types"

import { AutoHideInputController } from "./layout/auto-hide-input"
import { PanelAvoidanceManager } from "./layout/panel-avoidance"
import { safeQuerySelector, safeQuerySelectorAll } from "./layout/selector-utils"
import {
  LAYOUT_STYLE_IDS,
  LIGHT_STYLE_PRIORITY_ORDER,
  SHADOW_STYLE_PRIORITY_ORDER,
  buildStyleRulesCSS,
  buildWidthCSSFromSelectors,
  removeOrderedStyle,
  upsertOrderedStyle,
} from "./layout/style-registry"

const ZEN_MODE_EXIT_HOST_ID = "gh-zen-mode-exit-host"

const DEFAULT_ZEN_MODE_CONFIG: ZenModeConfig = {
  enabled: false,
  showExitButton: true,
}

/** 窄屏断点（CSS 逻辑像素），低于此值时内容宽度自动切换为近满屏，避免百分比宽度在手机上过窄 */
const NARROW_SCREEN_BREAKPOINT = 480

/**
 * 页面布局管理器
 * 负责动态注入页面宽度和用户问题宽度样式，支持 Shadow DOM，并编排避让与输入框自动隐藏协作者。
 */
export class LayoutManager {
  private siteAdapter: SiteAdapter
  private pageWidthConfig: PageWidthConfig
  private userQueryWidthConfig: PageWidthConfig | null = null

  private pageWidthStyle: HTMLStyleElement | null = null
  private userQueryWidthStyle: HTMLStyleElement | null = null
  private zenModeStyle: HTMLStyleElement | null = null
  private zenModeConfig: ZenModeConfig = DEFAULT_ZEN_MODE_CONFIG
  private zenModeEnabled = false
  private zenModeExitHost: HTMLElement | null = null
  private zenModeRootClassState: {
    selector: string
    className: string
    removeOnDisable: boolean
  } | null = null

  private cleanModeStyle: HTMLStyleElement | null = null
  private cleanModeEnabled = false

  private panelAvoidanceStarted = false
  private panelAvoidance: PanelAvoidanceManager
  private autoHideInput: AutoHideInputController

  private processedShadowRoots = new WeakSet<ShadowRoot>()
  private shadowCheckInterval: ReturnType<typeof setInterval> | null = null

  constructor(siteAdapter: SiteAdapter, pageWidthConfig: PageWidthConfig) {
    this.siteAdapter = siteAdapter
    this.pageWidthConfig = pageWidthConfig

    this.autoHideInput = new AutoHideInputController(siteAdapter)
    this.panelAvoidance = new PanelAvoidanceManager({
      siteAdapter,
      getPageWidthConfig: () => this.pageWidthConfig,
      onAvoidanceApplied: (changed) => {
        if (changed) {
          this.autoHideInput.scheduleResync()
        }
      },
      onShadowStyleChanged: () => {
        this.syncPanelAvoidanceShadowStyles()
      },
    })
  }

  private getLayoutCapability(): LayoutCapability | undefined {
    return this.siteAdapter.getCapabilities().layout
  }

  private getWidthSelectors(): WidthSelectorConfig[] {
    return this.getLayoutCapability()?.getWidthSelectors?.() ?? this.siteAdapter.getWidthSelectors()
  }

  private getUserQueryWidthSelectors(): WidthSelectorConfig[] {
    return (
      this.getLayoutCapability()?.getUserQueryWidthSelectors?.() ??
      this.siteAdapter.getUserQueryWidthSelectors()
    )
  }

  // ==================== 页面宽度 ====================

  updateConfig(config: PageWidthConfig): void {
    this.pageWidthConfig = config
    this.panelAvoidance.updatePageWidthConfig(config)
    this.apply()
  }

  apply(): void {
    if (!this.pageWidthConfig?.enabled) {
      removeOrderedStyle(document, LAYOUT_STYLE_IDS.PAGE_WIDTH)
      this.pageWidthStyle = null
      this.refreshShadowInjection()
      this.autoHideInput.scheduleResync()
      return
    }

    const css = this.generatePageWidthCSS()
    this.pageWidthStyle = upsertOrderedStyle(
      document,
      LAYOUT_STYLE_IDS.PAGE_WIDTH,
      css,
      LIGHT_STYLE_PRIORITY_ORDER,
    )
    this.refreshShadowInjection()
    this.autoHideInput.scheduleResync()
  }

  // ==================== 面板安全区避让 ====================

  startPanelAvoidance(): void {
    if (this.panelAvoidanceStarted) return
    this.panelAvoidance.refreshAdapterConfig()
    this.panelAvoidanceStarted = true
    this.panelAvoidance.start()
    this.refreshShadowInjection()
  }

  /** 面板展开/模式切换等轻量触发入口：不重算页面宽度，仅重调度避让测量 */
  refreshPanelAvoidance(): void {
    this.panelAvoidance.refresh()
  }

  stopPanelAvoidance(): void {
    this.panelAvoidanceStarted = false
    this.panelAvoidance.stop()
    this.refreshShadowInjection()
  }

  /**
   * 完全停止并释放布局副作用（适配器切换 / 站点离开时使用）。
   */
  stop(): void {
    this.stopPanelAvoidance()

    removeOrderedStyle(document, LAYOUT_STYLE_IDS.PAGE_WIDTH)
    this.pageWidthStyle = null
    removeOrderedStyle(document, LAYOUT_STYLE_IDS.USER_QUERY_WIDTH)
    this.userQueryWidthStyle = null
    removeOrderedStyle(document, LAYOUT_STYLE_IDS.ZEN_MODE)
    this.zenModeStyle = null
    removeOrderedStyle(document, LAYOUT_STYLE_IDS.CLEAN_MODE)
    this.cleanModeStyle = null

    this.cleanupZenModeRootClass()
    this.unmountZenModeExitButton()
    this.zenModeEnabled = false
    this.cleanModeEnabled = false
    this.autoHideInput.teardown()

    this.stopShadowInjection()
    this.clearAllShadowStyles()
  }

  // ==================== 用户问题宽度 ====================

  updateUserQueryConfig(config: PageWidthConfig): void {
    this.userQueryWidthConfig = config
    this.applyUserQueryWidth()
  }

  applyUserQueryWidth(): void {
    if (!this.userQueryWidthConfig?.enabled) {
      removeOrderedStyle(document, LAYOUT_STYLE_IDS.USER_QUERY_WIDTH)
      this.userQueryWidthStyle = null
      this.refreshShadowInjection()
      this.panelAvoidance.refresh()
      this.autoHideInput.scheduleResync()
      return
    }

    const css = this.generateUserQueryWidthCSS()
    this.userQueryWidthStyle = upsertOrderedStyle(
      document,
      LAYOUT_STYLE_IDS.USER_QUERY_WIDTH,
      css,
      LIGHT_STYLE_PRIORITY_ORDER,
    )
    this.refreshShadowInjection()
    this.panelAvoidance.refresh()
    this.autoHideInput.scheduleResync()
  }

  // ==================== Zen Mode ====================

  updateZenMode(config: boolean | ZenModeConfig): void {
    this.zenModeConfig =
      typeof config === "boolean"
        ? { ...this.zenModeConfig, enabled: config }
        : { ...DEFAULT_ZEN_MODE_CONFIG, ...config }
    this.zenModeEnabled = this.zenModeConfig.enabled
    this.applyZenMode()
  }

  applyZenMode(): void {
    if (!this.zenModeEnabled) {
      removeOrderedStyle(document, LAYOUT_STYLE_IDS.ZEN_MODE)
      this.zenModeStyle = null
      this.cleanupZenModeRootClass()
      this.unmountZenModeExitButton()
      this.refreshShadowInjection()
      this.panelAvoidance.refresh()
      this.autoHideInput.scheduleResync()
      return
    }

    this.syncZenModeRootClass()

    const css = this.generateZenModeCSS()
    if (css) {
      this.zenModeStyle = upsertOrderedStyle(
        document,
        LAYOUT_STYLE_IDS.ZEN_MODE,
        css,
        LIGHT_STYLE_PRIORITY_ORDER,
      )
    } else {
      removeOrderedStyle(document, LAYOUT_STYLE_IDS.ZEN_MODE)
      this.zenModeStyle = null
    }
    if (this.zenModeConfig.showExitButton === false) {
      this.unmountZenModeExitButton()
    } else {
      this.mountZenModeExitButton()
    }
    this.refreshShadowInjection()
    this.panelAvoidance.refresh()
    this.autoHideInput.scheduleResync()
  }

  // ==================== Clean Mode ====================

  updateCleanMode(enabled: boolean): void {
    this.cleanModeEnabled = enabled
    this.applyCleanMode()
  }

  applyCleanMode(): void {
    if (!this.cleanModeEnabled) {
      removeOrderedStyle(document, LAYOUT_STYLE_IDS.CLEAN_MODE)
      this.cleanModeStyle = null
      this.refreshShadowInjection()
      this.panelAvoidance.refresh()
      this.autoHideInput.scheduleResync()
      return
    }

    const css = this.generateCleanModeCSS()
    if (css) {
      this.cleanModeStyle = upsertOrderedStyle(
        document,
        LAYOUT_STYLE_IDS.CLEAN_MODE,
        css,
        LIGHT_STYLE_PRIORITY_ORDER,
      )
    } else {
      removeOrderedStyle(document, LAYOUT_STYLE_IDS.CLEAN_MODE)
      this.cleanModeStyle = null
    }
    this.refreshShadowInjection()
    this.panelAvoidance.refresh()
    this.autoHideInput.scheduleResync()
  }

  // ==================== Auto Hide Input ====================

  updateAutoHideInput(enabled: boolean): void {
    this.autoHideInput.update(enabled)
  }

  applyAutoHideInput(): void {
    this.autoHideInput.apply()
  }

  // ==================== CSS 生成 ====================

  private generatePageWidthCSS(): string {
    const width = `${this.pageWidthConfig.value}${this.pageWidthConfig.unit}`
    const selectors = this.getWidthSelectors()
    const mainCss = buildWidthCSSFromSelectors(selectors, width, true)

    if (this.pageWidthConfig.unit === "%") {
      const narrowCss = buildWidthCSSFromSelectors(selectors, "95%", true)
      return `${mainCss}\n@media (max-width: ${NARROW_SCREEN_BREAKPOINT}px) {\n${narrowCss}\n}`
    }

    return mainCss
  }

  private generateUserQueryWidthCSS(): string {
    if (!this.userQueryWidthConfig) return ""
    const value = this.userQueryWidthConfig.value || "81"
    const unit = this.userQueryWidthConfig.unit || "%"
    const width = `${value}${unit}`
    const selectors = this.getUserQueryWidthSelectors()
    return buildWidthCSSFromSelectors(selectors, width, false)
  }

  private generateZenModeCSS(): string {
    const zenConfig = this.siteAdapter.getZenModeConfig()
    const cleanConfig = this.siteAdapter.getCleanModeConfig()
    if (!zenConfig && !cleanConfig) return ""

    const allHide = [...(zenConfig?.hide || []), ...(cleanConfig?.hide || [])]
    const allPreserveFlow = [
      ...(zenConfig?.preserveFlow || []),
      ...(cleanConfig?.preserveFlow || []),
    ]
    const allStyles = [...(zenConfig?.styles || []), ...(cleanConfig?.styles || [])]

    const hideCss = allHide
      .map((selector) => `${selector} { display: none !important; }`)
      .join("\n")
    const preserveFlowCss = allPreserveFlow
      .map(
        (selector) =>
          `${selector} { visibility: hidden !important; pointer-events: none !important; user-select: none !important; }`,
      )
      .join("\n")
    const styleCss = buildStyleRulesCSS(allStyles)

    return [hideCss, preserveFlowCss, styleCss].filter(Boolean).join("\n")
  }

  private generateCleanModeCSS(): string {
    const config = this.siteAdapter.getCleanModeConfig()
    if (!config) return ""

    const hideCss = (config.hide || [])
      .map((selector) => `${selector} { display: none !important; }`)
      .join("\n")
    const preserveFlowCss = (config.preserveFlow || [])
      .map(
        (selector) =>
          `${selector} { visibility: hidden !important; pointer-events: none !important; user-select: none !important; }`,
      )
      .join("\n")
    const styleCss = buildStyleRulesCSS(config.styles || [])

    return [hideCss, preserveFlowCss, styleCss].filter(Boolean).join("\n")
  }

  // ==================== Zen Mode UI & 类名 ====================

  private syncZenModeRootClass(): void {
    const rootClass = this.siteAdapter.getZenModeConfig()?.rootClass
    if (!rootClass) return

    const currentState = this.zenModeRootClassState
    if (
      !currentState ||
      currentState.selector !== rootClass.selector ||
      currentState.className !== rootClass.className
    ) {
      const element = safeQuerySelector(document, rootClass.selector)
      if (!element) return

      this.zenModeRootClassState = {
        selector: rootClass.selector,
        className: rootClass.className,
        removeOnDisable: !element.classList.contains(rootClass.className),
      }
    }

    safeQuerySelectorAll(document, rootClass.selector).forEach((element) => {
      if (!element.classList.contains(rootClass.className)) {
        element.classList.add(rootClass.className)
      }
    })
  }

  private cleanupZenModeRootClass(): void {
    if (!this.zenModeRootClassState?.removeOnDisable) {
      this.zenModeRootClassState = null
      return
    }

    const { selector, className } = this.zenModeRootClassState
    safeQuerySelectorAll(document, selector).forEach((element) => {
      element.classList.remove(className)
    })

    this.zenModeRootClassState = null
  }

  private mountZenModeExitButton(): void {
    if (!document.body) return

    if (this.zenModeExitHost?.isConnected) {
      return
    }

    const existingHost = document.getElementById(ZEN_MODE_EXIT_HOST_ID)
    if (existingHost instanceof HTMLElement) {
      existingHost.remove()
    }

    const host = document.createElement("div")
    host.id = ZEN_MODE_EXIT_HOST_ID
    host.style.cssText = ["position: fixed", "z-index: 2147483647", "pointer-events: auto"].join(
      ";",
    )

    const primary = this.siteAdapter.getThemeColors().primary || "#2563eb"
    const exitLabel = t("zenModeExitButton")
    const shadowRoot = host.attachShadow({ mode: "open" })
    shadowRoot.innerHTML = createSafeHTML(`
      <style>
        ${INTER_LOCAL_FONT_FACE}
        :host {
          all: initial;
          display: block;
          position: fixed;
          top: 24px;
          left: 50%;
          transform: translateX(-50%);
          z-index: 2147483647;
          pointer-events: auto;
          animation: ghSlideDown 0.5s cubic-bezier(0.16, 1, 0.3, 1) forwards;
        }

        @keyframes ghSlideDown {
          0% {
            opacity: 0;
            transform: translateY(-24px) translateX(-50%) scale(0.92);
          }
          100% {
            opacity: 1;
            transform: translateY(0) translateX(-50%) scale(1);
          }
        }

        .zen-exit-btn {
          appearance: none;
          background: var(--gh-bg, rgba(255, 255, 255, 0.92));
          border: 1px solid var(--gh-border, rgba(128, 128, 128, 0.25));
          border-radius: 9999px;
          box-shadow:
            var(--gh-shadow-lg, 0 10px 40px rgba(0, 0, 0, 0.15)),
            0 0 0 1px rgba(255, 255, 255, 0.1) inset;
          color: var(--gh-text, #1f2937);
          cursor: pointer;
          display: inline-flex;
          align-items: center;
          gap: 12px;
          font-family: ${getPlatformFontFamily()};
          font-size: 14px;
          font-weight: 500;
          line-height: 1;
          padding: 10px 18px 10px 12px;
          backdrop-filter: blur(24px) saturate(180%);
          -webkit-backdrop-filter: blur(24px) saturate(180%);
          transition: all 0.3s cubic-bezier(0.16, 1, 0.3, 1);
        }

        .zen-exit-btn:hover {
          transform: translateY(-2px) scale(1.02);
          box-shadow:
            var(--gh-shadow-lg, 0 20px 60px rgba(0, 0, 0, 0.2)),
            0 0 0 1px var(--gh-primary, ${primary}) inset,
            0 0 20px rgba(255, 255, 255, 0.1) inset;
          background: var(--gh-bg, rgba(255, 255, 255, 0.97));
        }

        .zen-exit-btn:active {
          transform: translateY(1px) scale(0.98);
          transition-duration: 0.1s;
        }

        .zen-exit-btn:focus-visible {
          outline: 2px solid var(--gh-primary, ${primary});
          outline-offset: 4px;
        }

        .zen-exit-icon {
          width: 24px;
          height: 24px;
          border-radius: 50%;
          display: flex;
          align-items: center;
          justify-content: center;
          background: var(--gh-primary, ${primary});
          color: var(--gh-text-on-primary, #ffffff);
          flex-shrink: 0;
          transition: transform 0.4s cubic-bezier(0.34, 1.56, 0.64, 1);
        }

        .zen-exit-btn:hover .zen-exit-icon {
          transform: rotate(90deg) scale(1.1);
        }

        .zen-exit-text {
          white-space: nowrap;
          letter-spacing: 0.2px;
        }

        @media (max-width: 768px) {
          :host {
            top: auto !important;
            bottom: 32px;
            animation-name: ghSlideUp;
          }

          @keyframes ghSlideUp {
            0% {
              opacity: 0;
              transform: translateY(24px) translateX(-50%) scale(0.92);
            }
            100% {
              opacity: 1;
              transform: translateY(0) translateX(-50%) scale(1);
            }
          }
        }
      </style>
      <button class="zen-exit-btn" type="button" aria-label="${exitLabel}">
        <span class="zen-exit-icon" aria-hidden="true">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">
            <path d="M18 6L6 18M6 6l12 12"/>
          </svg>
        </span>
        <span class="zen-exit-text">${exitLabel}</span>
      </button>
    `)

    const button = shadowRoot.querySelector(".zen-exit-btn") as HTMLButtonElement | null
    button?.addEventListener("click", this.handleZenModeExit)

    document.body.appendChild(host)
    this.zenModeExitHost = host
  }

  private unmountZenModeExitButton(): void {
    if (this.zenModeExitHost?.shadowRoot) {
      const button = this.zenModeExitHost.shadowRoot.querySelector(
        ".zen-exit-btn",
      ) as HTMLButtonElement | null
      button?.removeEventListener("click", this.handleZenModeExit)
    }

    this.zenModeExitHost?.remove()
    this.zenModeExitHost = null
  }

  private handleZenModeExit = (): void => {
    const siteSettingsKey = this.siteAdapter.getSiteSettingsKey()
    const nextZenMode = { ...this.zenModeConfig, enabled: false }
    this.updateZenMode(nextZenMode)
    useSettingsStore.getState().updateDeepSetting("layout", "zenMode", siteSettingsKey, nextZenMode)
  }

  // ==================== 国际化支持 ====================

  refreshLocalizedTexts(): void {
    if (!this.zenModeEnabled || !this.zenModeExitHost?.shadowRoot) return

    const exitLabel = t("zenModeExitButton")
    const textSpan = this.zenModeExitHost.shadowRoot.querySelector(".zen-exit-text")
    const btn = this.zenModeExitHost.shadowRoot.querySelector(".zen-exit-btn")

    if (textSpan) {
      textSpan.textContent = exitLabel
    }
    if (btn) {
      btn.setAttribute("aria-label", exitLabel)
    }
  }

  // ==================== Shadow DOM 支持 ====================

  private refreshShadowInjection(): void {
    const hasAnyEnabled =
      this.pageWidthConfig?.enabled ||
      this.userQueryWidthConfig?.enabled ||
      this.panelAvoidanceStarted ||
      this.zenModeEnabled ||
      this.cleanModeEnabled

    if (!hasAnyEnabled) {
      this.stopShadowInjection()
      this.clearAllShadowStyles()
      return
    }

    this.startShadowInjection()
  }

  private startShadowInjection(): void {
    this.injectToAllShadows()

    if (!this.siteAdapter.usesShadowDOM() && !this.zenModeEnabled) {
      this.stopShadowInjection()
      return
    }

    if (!this.shadowCheckInterval) {
      this.shadowCheckInterval = setInterval(() => this.injectToAllShadows(), 1000)
    }
  }

  private stopShadowInjection(): void {
    if (this.shadowCheckInterval) {
      clearInterval(this.shadowCheckInterval)
      this.shadowCheckInterval = null
    }
  }

  private injectToAllShadows(): void {
    if (!document.body) return

    if (this.zenModeEnabled) {
      this.syncZenModeRootClass()
    }

    if (!this.siteAdapter.usesShadowDOM()) return

    const siteAdapter = this.siteAdapter
    const discoveredRoots: ShadowRoot[] = []

    DOMToolkit.walkShadowRoots((shadowRoot, host) => {
      if (host && !siteAdapter.shouldInjectIntoShadow(host)) return

      discoveredRoots.push(shadowRoot)

      // 页面宽度
      if (this.pageWidthConfig?.enabled) {
        const width = `${this.pageWidthConfig.value}${this.pageWidthConfig.unit}`
        const selectors = this.getWidthSelectors()
        let css = buildWidthCSSFromSelectors(selectors, width, false)
        if (this.pageWidthConfig.unit === "%") {
          const narrowCss = buildWidthCSSFromSelectors(selectors, "95%", false)
          css = `${css}\n@media (max-width: ${NARROW_SCREEN_BREAKPOINT}px) {\n${narrowCss}\n}`
        }
        upsertOrderedStyle(
          shadowRoot,
          LAYOUT_STYLE_IDS.PAGE_WIDTH_SHADOW,
          css,
          SHADOW_STYLE_PRIORITY_ORDER,
        )
      } else {
        removeOrderedStyle(shadowRoot, LAYOUT_STYLE_IDS.PAGE_WIDTH_SHADOW)
      }

      // 用户问题宽度
      if (this.userQueryWidthConfig?.enabled) {
        const value = this.userQueryWidthConfig.value || "81"
        const unit = this.userQueryWidthConfig.unit || "%"
        const css = buildWidthCSSFromSelectors(
          this.getUserQueryWidthSelectors(),
          `${value}${unit}`,
          false,
        )
        upsertOrderedStyle(
          shadowRoot,
          LAYOUT_STYLE_IDS.USER_QUERY_WIDTH_SHADOW,
          css,
          SHADOW_STYLE_PRIORITY_ORDER,
        )
      } else {
        removeOrderedStyle(shadowRoot, LAYOUT_STYLE_IDS.USER_QUERY_WIDTH_SHADOW)
      }

      // Zen Mode
      if (this.zenModeEnabled) {
        const css = this.generateZenModeCSS()
        if (css) {
          upsertOrderedStyle(
            shadowRoot,
            LAYOUT_STYLE_IDS.ZEN_MODE_SHADOW,
            css,
            SHADOW_STYLE_PRIORITY_ORDER,
          )
        } else {
          removeOrderedStyle(shadowRoot, LAYOUT_STYLE_IDS.ZEN_MODE_SHADOW)
        }
      } else {
        removeOrderedStyle(shadowRoot, LAYOUT_STYLE_IDS.ZEN_MODE_SHADOW)
      }

      // Clean Mode
      if (this.cleanModeEnabled) {
        const css = this.generateCleanModeCSS()
        if (css) {
          upsertOrderedStyle(
            shadowRoot,
            LAYOUT_STYLE_IDS.CLEAN_MODE_SHADOW,
            css,
            SHADOW_STYLE_PRIORITY_ORDER,
          )
        } else {
          removeOrderedStyle(shadowRoot, LAYOUT_STYLE_IDS.CLEAN_MODE_SHADOW)
        }
      } else {
        removeOrderedStyle(shadowRoot, LAYOUT_STYLE_IDS.CLEAN_MODE_SHADOW)
      }

      this.processedShadowRoots.add(shadowRoot)
    })

    if (discoveredRoots.length > 0) {
      this.panelAvoidance.onShadowRootsDiscovered(discoveredRoots)
    }
  }

  private syncPanelAvoidanceShadowStyles(): void {
    if (!document.body || !this.siteAdapter.usesShadowDOM()) return

    const siteAdapter = this.siteAdapter
    const roots: ShadowRoot[] = []
    DOMToolkit.walkShadowRoots((shadowRoot, host) => {
      if (host && !siteAdapter.shouldInjectIntoShadow(host)) return
      roots.push(shadowRoot)
    })

    this.panelAvoidance.syncToShadowRoots(roots)
  }

  private clearAllShadowStyles(): void {
    if (!document.body) return

    DOMToolkit.walkShadowRoots((shadowRoot) => {
      removeOrderedStyle(shadowRoot, LAYOUT_STYLE_IDS.PAGE_WIDTH_SHADOW)
      removeOrderedStyle(shadowRoot, LAYOUT_STYLE_IDS.USER_QUERY_WIDTH_SHADOW)
      removeOrderedStyle(shadowRoot, LAYOUT_STYLE_IDS.PANEL_AVOIDANCE_SHADOW)
      removeOrderedStyle(shadowRoot, LAYOUT_STYLE_IDS.ZEN_MODE_SHADOW)
      removeOrderedStyle(shadowRoot, LAYOUT_STYLE_IDS.CLEAN_MODE_SHADOW)
      this.processedShadowRoots.delete(shadowRoot)
    })
  }
}
