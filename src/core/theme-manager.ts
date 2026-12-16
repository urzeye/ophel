/**
 * 主题管理器
 * 负责两类主题同步：
 * 1. 宿主页（host page）的亮/暗模式联动、监听与必要 fallback
 * 2. Ophel 面板 / Shadow DOM 的主题变量注入与切换动画
 */

import type { SiteAdapter } from "~adapters/base"
import { SITE_IDS } from "~constants/defaults"
import { DOMToolkit } from "~utils/dom-toolkit"
import type { CustomStyle } from "~utils/storage"
import {
  getPreset,
  parseThemeVariablesFromCSS,
  themeVariablesToCSS,
  type ThemeVariables,
} from "~utils/themes"
import {
  THEME_TRANSITION_ATTR,
  THEME_TRANSITION_END_EVENT,
  clearDeferredThemeTransitionTasks,
  flushDeferredThemeTransitionTasks,
  isThemeTransitionActive,
  runAfterThemeTransition,
} from "~utils/theme-transition"

export type ThemeMode = "light" | "dark"
export type ThemePreference = "light" | "dark" | "system"
export type ThemeTransitionOrigin = Pick<MouseEvent, "clientX" | "clientY">
type ThemeTransitionDirection = "expand" | "shrink"

export interface ThemeSetModeOptions {
  /**
   * 可选预置覆盖：在过渡回调内原子切换目标明暗对应的预置 ID，
   * 避免设置页异色切预置时先用旧预置播完动画再二次跳变。
   */
  presetId?: string
  /**
   * 由调用方自行合并持久化设置时跳过 onModeChange，避免重复触发两次 setSettings。
   */
  skipOnModeChange?: boolean
}

/**
 * 从交互事件提取主题过渡动画中心坐标；键盘触发（detail === 0）时回退到触发控件几何中心
 */
export function getThemeTransitionOriginFromEvent(event?: {
  clientX: number
  clientY: number
  detail?: number
  currentTarget?: EventTarget | null
}): ThemeTransitionOrigin | undefined {
  if (!event) return undefined
  if (
    event.detail === 0 &&
    event.currentTarget &&
    typeof (event.currentTarget as Element).getBoundingClientRect === "function"
  ) {
    const rect = (event.currentTarget as Element).getBoundingClientRect()
    return {
      clientX: rect.left + rect.width / 2,
      clientY: rect.top + rect.height / 2,
    }
  }
  return {
    clientX: event.clientX,
    clientY: event.clientY,
  }
}

// Extend Document interface for View Transitions API
declare global {
  interface ViewTransition {
    readonly finished: Promise<void>
    readonly ready: Promise<void>
    readonly updateCallbackDone: Promise<void>
    skipTransition(): void
  }

  interface Document {
    startViewTransition?(callback?: () => void | Promise<void>): ViewTransition
  }
}

// 主题变化回调类型
export type ThemeModeChangeCallback = (mode: ThemeMode, preference: ThemePreference) => void

// 订阅者类型
type Listener = () => void

const DEFAULT_LIGHT_PRESET_ID = "google-gradient"
const DEFAULT_DARK_PRESET_ID = "classic-dark"
const HOST_THEME_OVERRIDE_STYLE_ID = "ophel-native-adaptive-style"
const PORTAL_THEME_VARS_STYLE_ID = "gh-portal-theme-vars"
const VT_TRANSITION_FREEZE_STYLE_ID = "gh-vt-transition-freeze"
const SHADOW_HOST_SELECTOR = "plasmo-csui, #ophel-userscript-root"
const PORTAL_THEME_VARS_SELECTOR = [
  "[data-ophel-portal]",
  ".gh-toast",
  ".ophel-tooltip",
  ".gh-quick-quote-popover",
  ".gh-quick-quote-chip-row",
  ".gh-usage-monitor-root",
  ".gh-assistant-mermaid",
  ".gh-inline-bookmark",
].join(", ")
const VT_NAMED_CANDIDATE_SELECTOR =
  'header, nav, main, aside, footer, [data-app-shell-main-surface], [style*="view-transition-name"]'
const VT_SKIP_SUBTREE_SELECTOR =
  "article, [data-message-author-role], infinite-scroller, model-response, user-query, plasmo-csui, #ophel-userscript-root"
const NATIVE_THEME_GH_VAR_REGEX = /var\(\s*(--gh-[a-z0-9-]+)/gi
const HTML_THEME_OBSERVER_ATTRIBUTES = [
  "class",
  "data-theme",
  "data-mode",
  "data-appearance-mode",
  "data-appearance-theme",
  "yb-theme-mode",
]
const THEME_TRANSITION_DURATION_MS = 380

interface CookieStoreChangeEventLike {
  readonly changed?: ReadonlyArray<{ readonly name?: string }>
  readonly deleted?: ReadonlyArray<{ readonly name?: string }>
}

interface CookieStoreLike {
  addEventListener(type: "change", listener: (event: CookieStoreChangeEventLike) => void): void
  removeEventListener(type: "change", listener: (event: CookieStoreChangeEventLike) => void): void
}

function getWindowCookieStore(): CookieStoreLike | null {
  if (typeof window === "undefined") return null
  const candidate = (window as Window & { cookieStore?: CookieStoreLike }).cookieStore
  if (
    candidate &&
    typeof candidate.addEventListener === "function" &&
    typeof candidate.removeEventListener === "function"
  ) {
    return candidate
  }
  return null
}
// 浅->深（expand）与深->浅（shrink）均采用指数减速曲线，点击后立刻响应并轻柔落位
const THEME_TRANSITION_EXPAND_EASING = "cubic-bezier(0.22, 1, 0.36, 1)"
const THEME_TRANSITION_SHRINK_EASING = "cubic-bezier(0.22, 1, 0.36, 1)"
const EVENT_THEME_SYNC_TIMEOUT_MS = 100
const ASYNC_UI_THEME_SYNC_TIMEOUT_MS = 2200
const ASYNC_UI_DOM_SETTLE_TIMEOUT_MS = 400

export interface GlobalThemeManagerOptions {
  mode: ThemePreference | string
  onModeChange?: ThemeModeChangeCallback
  adapter?: SiteAdapter | null
  lightPresetId?: string
  darkPresetId?: string
  // 沿用 settings 里的历史字段名；仅控制站点原生颜色覆盖 CSS。
  syncNativePageTheme?: boolean
  apply?: boolean
}

export class ThemeManager {
  private mode: ThemeMode
  private preference: ThemePreference
  private lightPresetId: string
  private darkPresetId: string
  private hostThemeObserver: MutationObserver | null = null
  private storageListener: ((event: StorageEvent) => void) | null = null
  private cookieStoreListener: ((event: CookieStoreChangeEventLike) => void) | null = null
  private observedThemeCookieName: string | null = null
  private onModeChange?: ThemeModeChangeCallback
  private adapter?: SiteAdapter | null
  private nativeThemeOverrideEnabled: boolean
  private customStyles: CustomStyle[] = [] // 存储自定义样式列表
  private rootVariableKeys: string[] = [] // 上一次写到 :root 的预置变量名，换预置时据此清掉新预置没有的
  private rootVariableValues = new Map<string, string>() // 缓存已写入 <html> 的变量值，跳过未变写入
  private nativeThemeVarCache: { css: string; keys: string[] } | null = null
  private lastSyncedUiSignature = "" // 上一次同步到插件 UI（:root + Shadow DOM）的签名，用于无变化早退
  private lastCachedThemeCss = "" // 上一次写入 localStorage 预注入缓存的 CSS，避免重复写盘
  private pendingThemeCacheCss: string | null = null // 过渡窗口内延后落盘的缓存 CSS
  private themeCacheFlushHandle: { type: "idle" | "timeout"; id: number } | null = null
  private deferredHostTasksHandle: { type: "idle" | "timeout"; id: number } | null = null
  private transitionFreezeRemovalHandle: { type: "raf" | "timeout"; id: number } | null = null
  private isFlushingDeferredHostTasks = false
  private ignoreCookieStoreUntil = 0
  private suppressedViewTransitionElements: Array<{
    element: HTMLElement
    value: string
    priority: string
  }> = []
  private pendingModeChange: {
    mode: ThemeMode
    preference: ThemePreference
    emitChange?: boolean
  } | null = null
  private modeChangeTimer: number | null = null
  private skipNextDetection = false // 标志：跳过下一次主题检测，避免 toggle 后被 observer 立即反写
  private transitionId = 0 // 递增过渡序号，管 View Transition DOM 生命周期（防止旧过渡清理干扰新过渡）
  private modeRequestId = 0 // 递增模式切换请求序号，与 transitionId 解耦（同模式快速路径也能取代旧请求）
  private inFlightTargetMode: ThemeMode | null = null // 在途过渡的目标模式，供连点 toggle/setMode 与热更新及时感知
  private activeViewTransition: ViewTransition | null = null // 当前在途原生 ViewTransition 引用，中止/销毁时显式 skipTransition
  private inFlightTransitionPromise: Promise<void> | null = null // 当前在途过渡完成信号，供同目标请求等待落位后再持久化
  private activeInFlightResolve: (() => void) | null = null
  private activeHostModeWaitCancel: (() => void) | null = null // 当前等待宿主页 DOM 落位的取消句柄
  private transitionAnimations = new Set<Animation>() // 由 Ophel 创建的伪元素动画集合，替代全树 getAnimations({ subtree: true })
  private listeners: Set<Listener> = new Set() // 订阅者集合
  private systemMediaQuery: MediaQueryList | null = null
  private handleShadowHostMounted = () => {
    this.syncPluginUiTheme()
    if (this.isTransitioning()) {
      this.setShadowHostsTransitionActive(true)
    }
  }
  private handleSystemChange = (event: MediaQueryListEvent) => {
    if (this.preference !== "system") return
    // Cookie 存储主题偏好的站点在系统同色下切为显式亮/暗时不会改动 DOM，
    // 在无 cookieStore 的浏览器里需先核对最新 Cookie，避免反写覆盖用户的显式选择。
    if (this.isHostThemeSyncActive() && this.adapter?.getHostThemeCookieName?.()) {
      const hostPreference = this.adapter.detectHostThemePreference()
      if (hostPreference === "light" || hostPreference === "dark") {
        if (this.inFlightTargetMode !== null || this.isTransitioning()) {
          this.modeRequestId++
          this.clearPendingModeChange()
          this.abortInFlightTransition(false)
          this.skipNextDetection = true
          this.startThemeMonitoring()
        }
        this.preference = hostPreference
        if (this.mode !== hostPreference) {
          this.mode = hostPreference
          this.syncPluginUiTheme(hostPreference)
        }
        this.emitChange()
        if (this.onModeChange) {
          this.onModeChange(this.mode, this.preference)
        }
        return
      }
    }
    const nextMode: ThemeMode = event.matches ? "dark" : "light"
    if (this.inFlightTargetMode !== null || this.isTransitioning()) {
      if (this.inFlightTargetMode === nextMode) return
      this.modeRequestId++
      this.clearPendingModeChange()
      this.abortInFlightTransition(false)
      this.mode = nextMode
      this.emitChange()
      void this.syncHostTheme(nextMode, "system")
      this.skipNextDetection = true
      this.startThemeMonitoring()
      if (this.onModeChange) {
        this.onModeChange(nextMode, this.preference)
      }
      return
    }
    if (this.mode === nextMode) return
    this.mode = nextMode
    this.emitChange()
    void this.syncHostTheme(nextMode, "system")
    if (this.onModeChange) {
      this.onModeChange(nextMode, this.preference)
    }
  }

  constructor(
    mode: ThemePreference | string,
    onModeChange?: ThemeModeChangeCallback,
    adapter?: SiteAdapter | null,
    lightPresetId: string = "google-gradient",
    darkPresetId: string = "classic-dark",
    syncNativePageTheme: boolean = true,
  ) {
    const normalizedPreference: ThemePreference =
      mode === "system" ? "system" : mode === "dark" ? "dark" : "light"
    this.preference = normalizedPreference
    this.mode = this.resolveMode(normalizedPreference)
    this.lightPresetId = lightPresetId
    this.darkPresetId = darkPresetId
    this.onModeChange = onModeChange
    this.adapter = adapter
    this.nativeThemeOverrideEnabled = syncNativePageTheme

    // 注入全局动画样式 (View Transitions 需要在主文档生效)
    this.injectGlobalStyles()
    this.ensureSystemListener()
    if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
      window.addEventListener("ophel:shadowHostMounted", this.handleShadowHostMounted)
    }
  }

  private ensureSystemListener() {
    if (this.systemMediaQuery || typeof window === "undefined" || !window.matchMedia) {
      return
    }
    this.systemMediaQuery = window.matchMedia("(prefers-color-scheme: dark)")
    if (typeof this.systemMediaQuery.addEventListener === "function") {
      this.systemMediaQuery.addEventListener("change", this.handleSystemChange)
    } else if (typeof this.systemMediaQuery.addListener === "function") {
      this.systemMediaQuery.addListener(this.handleSystemChange)
    }
  }

  private getSystemMode(): ThemeMode {
    if (typeof window === "undefined" || !window.matchMedia) {
      return "light"
    }
    return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"
  }

  private resolveMode(preference: ThemePreference): ThemeMode {
    if (preference === "system") {
      return this.getSystemMode()
    }
    return preference
  }

  private isHostThemeSyncActive(): boolean {
    return this.adapter?.supportsHostThemeSync() ?? true
  }

  private isNativeThemeOverrideActive(): boolean {
    return this.nativeThemeOverrideEnabled && this.isHostThemeSyncActive()
  }

  /**
   * 将 Ophel 的主题偏好同步到宿主页。
   * 这一步可能调用站点 adapter 的原生切换逻辑，也可能退回到通用 DOM fallback。
   * 返回的 Promise 用于 async-ui 站点等待宿主页异步切换完成后再恢复监听。
   */
  private syncHostTheme(
    targetMode: ThemeMode,
    preference: ThemePreference = targetMode,
  ): Promise<void> {
    if (!this.isHostThemeSyncActive()) {
      this.applyTheme(targetMode)
      return Promise.resolve()
    }

    let pendingAdapterToggle: Promise<unknown> | null = null

    if (preference === "system") {
      const result = this.applySystemPreferenceToHost(targetMode)
      if (result.pending) {
        pendingAdapterToggle = result.pending
      } else if (
        !result.handled &&
        this.adapter &&
        typeof this.adapter.toggleTheme === "function"
      ) {
        // 声明支持 system 语义的适配器（如声明式 themeSync、内置支持 system 的站点）直接传 "system"，
        // 其余适配器只接受已解析的 light/dark，传解析值避免回归。
        if (this.adapter.acceptsSystemThemePreference()) {
          pendingAdapterToggle = (
            this.adapter as SiteAdapter & {
              toggleTheme: (targetMode: "light" | "dark" | "system") => Promise<boolean>
            }
          )
            .toggleTheme("system")
            .catch(() => {})
        } else {
          pendingAdapterToggle = this.adapter.toggleTheme(targetMode).catch(() => {})
        }
      }
    } else if (this.adapter && typeof this.adapter.toggleTheme === "function") {
      pendingAdapterToggle = this.adapter.toggleTheme(preference).catch(() => {})
    }
    this.applyTheme(targetMode)

    if (!pendingAdapterToggle) return Promise.resolve()
    return pendingAdapterToggle.then(
      () => undefined,
      () => undefined,
    )
  }

  /**
   * 站点处于“跟随系统”偏好时，尝试把宿主页切到对应的实际明暗模式。
   * 返回 handled 表示该站点已由此分支完整处理；pending 透传异步 toggleTheme 句柄。
   */
  private applySystemPreferenceToHost(targetMode: ThemeMode): {
    handled: boolean
    pending?: Promise<unknown>
  } {
    if (!this.adapter) return { handled: false }
    const siteId = this.adapter.getSiteId()
    try {
      switch (siteId) {
        case SITE_IDS.ZAI: {
          localStorage.setItem("theme", "system")
          document.documentElement.classList.remove("light", "dark")
          document.documentElement.classList.add(targetMode)
          document.documentElement.style.colorScheme = targetMode
          document.body.style.colorScheme = targetMode
          runAfterThemeTransition(() => {
            window.dispatchEvent(
              new StorageEvent("storage", {
                key: "theme",
                newValue: "system",
                storageArea: localStorage,
              }),
            )
          }, "storage:theme")
          return { handled: true }
        }
        case SITE_IDS.GROK: {
          localStorage.setItem("theme", "system")
          document.documentElement.classList.remove("light", "dark")
          document.documentElement.classList.add(targetMode)
          document.documentElement.style.colorScheme = targetMode
          // 同 GrokAdapter.toggleTheme：新版 Grok 监听同文档 storage 事件即时重渲染，必须派发
          window.dispatchEvent(
            new StorageEvent("storage", {
              key: "theme",
              newValue: "system",
              storageArea: localStorage,
            }),
          )
          return { handled: true }
        }
        case SITE_IDS.QWENAI: {
          const previousTheme = localStorage.getItem("theme")
          localStorage.setItem("theme", "system")
          document.documentElement.classList.remove("light", "dark")
          document.documentElement.classList.add(targetMode)
          document.documentElement.setAttribute("data-theme", targetMode)
          document.documentElement.style.colorScheme = targetMode
          if (document.body) {
            document.body.setAttribute("data-theme", targetMode)
            document.body.style.colorScheme = targetMode
          }
          const meta = document.querySelector('meta[name="color-scheme"]')
          if (meta) {
            meta.setAttribute("content", targetMode)
          }

          if (previousTheme !== "system" && this.adapter?.toggleTheme) {
            const pending = (
              this.adapter as SiteAdapter & {
                toggleTheme: (targetMode: "light" | "dark" | "system") => Promise<boolean>
              }
            )
              .toggleTheme("system")
              .catch(() => {})
            return { handled: true, pending }
          } else {
            runAfterThemeTransition(() => {
              window.dispatchEvent(
                new StorageEvent("storage", {
                  key: "theme",
                  newValue: "system",
                  storageArea: localStorage,
                }),
              )
            }, "storage:theme")
          }
          return { handled: true }
        }
        case SITE_IDS.AISTUDIO: {
          const prefStr = localStorage.getItem("aiStudioUserPreference") || "{}"
          let pref: Record<string, unknown> = {}
          try {
            pref = JSON.parse(prefStr)
          } catch {
            pref = {}
          }
          pref.theme = "system"
          const nextValue = JSON.stringify(pref)
          localStorage.setItem("aiStudioUserPreference", nextValue)

          const body = document.body
          if (targetMode === "dark") {
            body.classList.add("dark-theme")
            body.classList.remove("light-theme")
          } else {
            body.classList.remove("dark-theme")
            body.classList.add("light-theme")
          }
          body.style.colorScheme = targetMode

          runAfterThemeTransition(() => {
            window.dispatchEvent(
              new StorageEvent("storage", {
                key: "aiStudioUserPreference",
                newValue: nextValue,
                storageArea: localStorage,
              }),
            )
          }, "storage:aiStudioUserPreference")

          runAfterThemeTransition(() => {
            const appRoot = document.querySelector("app-root, ms-app, body")
            if (appRoot) {
              appRoot.dispatchEvent(
                new CustomEvent("themechange", { detail: { theme: targetMode } }),
              )
            }
          }, "event:aistudio:themechange")
          return { handled: true }
        }
        case SITE_IDS.DEEPSEEK: {
          if (this.adapter && typeof this.adapter.toggleTheme === "function") {
            const pending = (
              this.adapter as SiteAdapter & {
                toggleTheme: (targetMode: "light" | "dark" | "system") => Promise<boolean>
              }
            )
              .toggleTheme("system")
              .catch(() => {})
            return { handled: true, pending }
          }
          return { handled: false }
        }
        case SITE_IDS.CHATGLM: {
          if (this.adapter && typeof this.adapter.toggleTheme === "function") {
            const pending = (
              this.adapter as SiteAdapter & {
                toggleTheme: (targetMode: "light" | "dark" | "system") => Promise<boolean>
              }
            )
              .toggleTheme("system")
              .catch(() => {})
            return { handled: true, pending }
          }
          return { handled: false }
        }
        case SITE_IDS.GEMINI: {
          localStorage.removeItem("Bard-Color-Theme")
          if (targetMode === "dark") {
            document.body.classList.add("dark-theme")
            document.body.classList.remove("light-theme")
          } else {
            document.body.classList.remove("dark-theme")
            document.body.classList.add("light-theme")
          }
          document.body.style.colorScheme = targetMode
          runAfterThemeTransition(() => {
            window.dispatchEvent(
              new StorageEvent("storage", {
                key: "Bard-Color-Theme",
                newValue: null,
                storageArea: localStorage,
              }),
            )
          }, "storage:Bard-Color-Theme")
          return { handled: true }
        }
        case SITE_IDS.CLAUDE: {
          if (this.adapter && typeof this.adapter.toggleTheme === "function") {
            const pending = (
              this.adapter as SiteAdapter & {
                toggleTheme: (targetMode: "light" | "dark" | "system") => Promise<boolean>
              }
            )
              .toggleTheme("system")
              .catch(() => {})
            return { handled: true, pending }
          }
          return { handled: false }
        }
        case SITE_IDS.GEMINI_ENTERPRISE: {
          if (this.adapter && typeof this.adapter.toggleTheme === "function") {
            const pending = (
              this.adapter as SiteAdapter & {
                toggleTheme: (targetMode: "light" | "dark" | "system") => Promise<boolean>
              }
            )
              .toggleTheme("system")
              .catch(() => {})
            return { handled: true, pending }
          }
          return { handled: false }
        }
        case SITE_IDS.DOUBAO: {
          if (this.adapter && typeof this.adapter.toggleTheme === "function") {
            const pending = (
              this.adapter as SiteAdapter & {
                toggleTheme: (targetMode: "light" | "dark" | "system") => Promise<boolean>
              }
            )
              .toggleTheme("system")
              .catch(() => {})
            return { handled: true, pending }
          }
          return { handled: false }
        }
        case SITE_IDS.YUANBAO: {
          localStorage.setItem("yb_web_theme_mode", "system")
          window.dispatchEvent(
            new StorageEvent("storage", {
              key: "yb_web_theme_mode",
              newValue: "system",
              storageArea: localStorage,
            }),
          )
          // 清除之前 toggleTheme 写入的 colorScheme，让浏览器跟随系统
          document.documentElement.style.colorScheme = ""
          return { handled: true }
        }
        default:
          return { handled: false }
      }
    } catch {
      return { handled: false }
    }
  }

  /**
   * 注入全局样式到主文档 head
   * 主要是 View Transitions 相关的样式，因为它们必须在 document context 下才生效。
   * 通过 html[data-gh-vt] 限定在 Ophel 主题过渡期间生效，避免干扰宿主页自身的 View Transitions：
   * - 冻结宿主页 CSS transition 与暂停背景动画（使用 paused 而非 none，防止重置加载态与保留动效）
   * - 将宿主页子元素 view-transition-name 归零并锁定 html 为唯一 root 视口槽位，
   *   根治 ChatGPT 等站点局部命名槽位导致的动画穿帮，避免超长 body 快照重绘
   * - expand（浅 -> 深）：新深色视图在顶层从点击点向外圆形扩散
   * - shrink（深 -> 浅）：旧深色快照在顶层向点击点圆形收缩，露出底层新浅色视图
   */
  private injectGlobalStyles() {
    let style = document.getElementById("gh-global-styles") as HTMLStyleElement | null
    if (!style) {
      style = document.createElement("style")
      style.id = "gh-global-styles"
      document.head.appendChild(style)
    }
    // 仅作用于 html[data-gh-vt] 与 root 伪元素，彻底移除 html[data-gh-vt] * 避免进入/退出各触发一次全树样式失效；
    // 宿主 transition 冻结移入 startViewTransition 回调内与主题切换同帧合并，宿主命名槽位按实测节点精确归零。
    style.textContent = `
      html[data-gh-vt] {
        view-transition-name: root !important;
      }

      html[data-gh-vt]::view-transition-group(root) {
        animation: none;
      }

      html[data-gh-vt]::view-transition-old(root),
      html[data-gh-vt]::view-transition-new(root) {
        animation: none;
        mix-blend-mode: normal;
      }

      html[data-gh-vt="expand"]::view-transition-old(root) {
        z-index: 1;
      }

      html[data-gh-vt="expand"]::view-transition-new(root) {
        z-index: 2;
        clip-path: circle(0px at 0px 0px);
      }

      html[data-gh-vt="shrink"]::view-transition-new(root) {
        z-index: 1;
      }

      html[data-gh-vt="shrink"]::view-transition-old(root) {
        z-index: 2;
      }
    `
  }

  private getNativeThemeReferencedVarKeys(): string[] {
    if (!this.adapter || !this.isNativeThemeOverrideActive()) return []
    const css = this.adapter.getNativeThemeCss() || ""
    if (!css) return []
    if (this.nativeThemeVarCache?.css === css) {
      return this.nativeThemeVarCache.keys
    }
    const keys = new Set<string>()
    NATIVE_THEME_GH_VAR_REGEX.lastIndex = 0
    let match: RegExpExecArray | null
    while ((match = NATIVE_THEME_GH_VAR_REGEX.exec(css)) !== null) {
      keys.add(match[1])
    }
    const result = Array.from(keys)
    this.nativeThemeVarCache = { css, keys: result }
    return result
  }

  private syncRootThemeVariables(root: HTMLElement, vars: ThemeVariables | null) {
    if (!vars) return
    // 第三方 Shadow DOM 站点（如 Gemini Enterprise）无法被主文档作用域样式穿透，保留全量 :root 变量继承；
    // 其余站点仅向 <html> 写入原生主题适配器实际引用的 9–11 个变量（关闭原生主题同步时零写入）。
    const requiredKeys = this.adapter?.usesShadowDOM()
      ? Object.keys(vars)
      : this.getNativeThemeReferencedVarKeys()
    const requiredSet = new Set(requiredKeys)

    for (const key of this.rootVariableKeys) {
      if (!requiredSet.has(key) || !(key in vars)) {
        root.style.removeProperty(key)
        this.rootVariableValues.delete(key)
      }
    }

    const nextKeys: string[] = []
    for (const key of requiredKeys) {
      const value = vars[key as keyof ThemeVariables]
      if (typeof value !== "string") continue
      nextKeys.push(key)
      if (this.rootVariableValues.get(key) !== value) {
        root.style.setProperty(key, value)
        this.rootVariableValues.set(key, value)
      }
    }
    this.rootVariableKeys = nextKeys
  }

  private syncPortalThemeVariables(
    vars: ThemeVariables | null,
    currentMode: ThemeMode,
    uiSignature: string,
  ) {
    if (!vars || !document.head) return
    const cssVars = themeVariablesToCSS(vars)
    const portalCss = `${PORTAL_THEME_VARS_SELECTOR} {\n${cssVars}\ncolor-scheme: ${currentMode};\n}\n`
    let styleEl = document.getElementById(PORTAL_THEME_VARS_STYLE_ID) as HTMLStyleElement | null
    if (!styleEl) {
      styleEl = document.createElement("style")
      styleEl.id = PORTAL_THEME_VARS_STYLE_ID
      document.head.appendChild(styleEl)
    }
    if (styleEl.textContent !== portalCss) {
      styleEl.textContent = portalCss
    }
    styleEl.dataset.ghThemeSig = uiSignature
  }

  /**
   * 注入站点声明的宿主页主题覆盖 CSS。
   * 由各站点 adapter 自行声明，初始化时一次性挂载。
   */
  private injectNativeThemeOverrideCss() {
    if (!this.adapter || !this.isNativeThemeOverrideActive()) return

    // 如果 adapter 未声明覆盖样式或已注入，则跳过
    const cssContent = this.adapter.getNativeThemeCss()
    if (!cssContent || document.getElementById(HOST_THEME_OVERRIDE_STYLE_ID)) return

    const styleEl = document.createElement("style")
    styleEl.id = HOST_THEME_OVERRIDE_STYLE_ID
    styleEl.textContent = cssContent

    // 添加到宿主页 head 中，对站点原生变量/组件形成覆盖
    document.head.appendChild(styleEl)
  }

  private removeNativeThemeOverrideCss() {
    document.getElementById(HOST_THEME_OVERRIDE_STYLE_ID)?.remove()
  }

  private syncNativeThemeOverrideCssState() {
    if (!this.isNativeThemeOverrideActive()) {
      this.removeNativeThemeOverrideCss()
      return
    }
    this.injectNativeThemeOverrideCss()
  }

  /**
   * 设置当前站点适配器，并同步站点声明的主题覆盖 CSS。
   */
  setAdapter(adapter: SiteAdapter | null) {
    if (this.adapter && this.adapter !== adapter) {
      this.adapter.cleanupHostThemeSync?.()
    }
    this.adapter = adapter
    this.syncNativeThemeOverrideCssState()

    if (!this.isHostThemeSyncActive()) {
      this.stopThemeMonitoring()
      this.syncPluginUiTheme(this.mode)
    }
  }

  /**
   * 清理当前适配器挂接的宿主页主题同步守卫（站点停用/卸载时由外部显式调用）。
   */
  cleanupHostThemeSync() {
    this.adapter?.cleanupHostThemeSync?.()
  }

  /**
   * 动态设置主题变化回调（用于 React 组件动态注册）
   * 这使得单一 ThemeManager 实例可以在扩展启动后，由 App.tsx 动态注册回调
   */
  setOnModeChange(callback: ThemeModeChangeCallback | undefined) {
    // 若动画尾帧的延迟持久化尚未触发，在解绑或切换回调前同步冲刷，避免卸载/切路由时丢失状态
    if (this.pendingModeChange && this.onModeChange && this.onModeChange !== callback) {
      this.flushPendingModeChange()
    }
    this.onModeChange = callback
  }

  /**
   * 控制是否注入站点声明的原生颜色覆盖 CSS。
   * 不影响宿主页亮/暗模式联动；联动能力由 adapter.supportsHostThemeSync() 决定。
   */
  setNativeThemeOverrideEnabled(enabled: boolean) {
    const nextEnabled = enabled !== false

    this.nativeThemeOverrideEnabled = nextEnabled
    this.syncNativeThemeOverrideCssState()
    this.syncPluginUiTheme()
  }

  /**
   * 直接用给定偏好刷新内部状态，并立即应用到宿主页 / 插件 UI。
   * 主要用于 hydration 或外部状态回放，不带显式用户交互语义。
   */
  applyModePreference(mode: ThemePreference | string) {
    const normalizedPreference: ThemePreference =
      mode === "system" ? "system" : mode === "dark" ? "dark" : "light"
    this.modeRequestId++
    this.clearPendingModeChange()
    const nextMode = this.resolveMode(normalizedPreference)
    if (this.inFlightTargetMode !== null || this.isTransitioning()) {
      this.abortInFlightTransition()
    }
    this.preference = normalizedPreference
    this.mode = nextMode
    this.emitChange()
    if (this.preference === "system") {
      this.syncHostTheme(this.mode, "system")
      return
    }
    this.applyTheme(this.mode)
  }

  /**
   * 通用宿主页 fallback。
   * 仅用于未提供站点自定义 toggleTheme() 的场景，直接改 body class / color-scheme。
   */
  private applyGenericHostThemeFallback(mode: ThemeMode) {
    if (!document.body) return
    const isGeminiStandard = this.adapter?.getSiteId() === SITE_IDS.GEMINI

    if (mode === "dark") {
      document.body.classList.add("dark-theme")
      document.body.classList.remove("light-theme")
      document.body.style.colorScheme = "dark"
      return
    }

    document.body.classList.remove("dark-theme")
    document.body.style.colorScheme = "light"
    if (isGeminiStandard) {
      document.body.classList.add("light-theme")
    } else {
      document.body.classList.remove("light-theme")
    }
  }

  /**
   * 检测当前宿主页实际呈现出的亮/暗模式。
   * 优先级：html[yb-theme-mode]（值为 system 时按当前系统偏好解析） > html[data-mode] (Claude Hub) > html Class (ChatGPT) > body Class (Gemini) > Data Attribute > Style (colorScheme)
   */
  private detectHostThemeMode(): ThemeMode {
    // 0. html[yb-theme-mode] 属性（元宝使用自定义属性而非 class；system 需解析为当前实际模式）
    const ybThemeMode = document.documentElement.getAttribute("yb-theme-mode")
    if (ybThemeMode === "dark") return "dark"
    if (ybThemeMode === "light") return "light"
    if (ybThemeMode === "system") return this.getSystemMode()

    // 0.5. html[data-mode] 属性（Claude Hub 仅维护 data-mode="light"|"dark"，不清除兼容写入的 html.dark）
    const htmlDataMode = document.documentElement.dataset.mode
    if (htmlDataMode === "dark") return "dark"
    if (htmlDataMode === "light") return "light"

    // 1. html 元素的 class（ChatGPT 使用 html.dark / html.light）
    // 按空白分词精确匹配，避免命中 Grok 常驻工具类（scheme-light / dark:scheme-dark）
    const htmlClasses = document.documentElement.classList
    if (htmlClasses.contains("dark")) {
      return "dark"
    } else if (htmlClasses.contains("light")) {
      return "light"
    }

    // 2. body 元素的 class（Gemini 标准版使用 body.dark-theme）
    const body = document.body
    const bodyClass = body?.className || ""
    if (/\bdark-theme\b/i.test(bodyClass)) {
      return "dark"
    } else if (/\blight-theme\b/i.test(bodyClass)) {
      return "light"
    }

    // 3. Data 属性
    const dataTheme = body?.dataset?.theme || document.documentElement.dataset.theme
    if (dataTheme === "dark") {
      return "dark"
    } else if (dataTheme === "light") {
      return "light"
    }

    // 4. Style colorScheme (Gemini Enterprise 使用这种方式)
    if (body?.style?.colorScheme === "dark") {
      return "dark"
    }

    return "light"
  }

  /**
   * 从宿主页持久化状态中推断主题偏好（light / dark / system）。
   */
  private detectHostThemePreference(): ThemePreference | null {
    if (!this.adapter) return null
    const siteId = this.adapter.getSiteId()
    try {
      switch (siteId) {
        case SITE_IDS.GROK:
        case SITE_IDS.ZAI:
        case SITE_IDS.QWENAI: {
          const storedTheme = localStorage.getItem("theme")
          if (storedTheme === "light" || storedTheme === "dark" || storedTheme === "system") {
            return storedTheme
          }
          return null
        }
        case SITE_IDS.AISTUDIO: {
          const prefStr = localStorage.getItem("aiStudioUserPreference")
          if (!prefStr) return null
          let pref: Record<string, unknown> = {}
          try {
            pref = JSON.parse(prefStr)
          } catch {
            pref = {}
          }
          const theme = pref.theme
          if (theme === "light" || theme === "dark" || theme === "system") {
            return theme
          }
          return null
        }
        case SITE_IDS.DEEPSEEK: {
          const raw = localStorage.getItem("__appKit_@deepseek/chat_themePreference")
          if (!raw) return null
          let data: Record<string, unknown> = {}
          try {
            data = JSON.parse(raw)
          } catch {
            data = {}
          }
          const value = data.value
          if (value === "light" || value === "dark" || value === "system") {
            return value
          }
          return null
        }
        case SITE_IDS.CHATGLM: {
          const storedMode = localStorage.getItem("SKIN_MODE")
          if (storedMode === "1") return "light"
          if (storedMode === "2") return "dark"
          if (storedMode === "3") return "system"
          return null
        }
        case SITE_IDS.GEMINI: {
          const storedTheme = localStorage.getItem("Bard-Color-Theme")
          if (!storedTheme) return "system"
          if (/dark/i.test(storedTheme)) return "dark"
          if (/light/i.test(storedTheme)) return "light"
          return null
        }
        case SITE_IDS.CLAUDE: {
          const raw = localStorage.getItem("LSS-userThemeMode")
          if (!raw) return null
          let data: Record<string, unknown> = {}
          try {
            data = JSON.parse(raw)
          } catch {
            data = {}
          }
          const value = data.value
          if (value === "auto" || value === "system") return "system"
          if (value === "dark" || value === "light") return value
          return null
        }
        case SITE_IDS.GEMINI_ENTERPRISE: {
          const tabs = DOMToolkit.query("md-primary-tab", { all: true, shadow: true }) as Element[]
          if (!tabs || tabs.length === 0) return null
          type Candidate = { icon: "computer" | "light_mode" | "dark_mode"; selected: boolean }
          const candidates: Candidate[] = []
          for (const tab of tabs) {
            let iconEl = tab.querySelector("md-icon")
            if (!iconEl) {
              iconEl = DOMToolkit.query("md-icon", { parent: tab, shadow: true }) as Element | null
            }
            const icon = iconEl?.textContent?.trim()
            if (icon !== "computer" && icon !== "light_mode" && icon !== "dark_mode") {
              continue
            }
            const tabElement = tab as HTMLElement & { selected?: boolean; active?: boolean }
            const selected = Boolean(
              tabElement.selected || tabElement.active || tabElement.tabIndex === 0,
            )
            candidates.push({ icon, selected } as Candidate)
          }
          const selected = candidates.find((item) => item.selected)
          if (!selected) return null
          if (selected.icon === "computer") return "system"
          if (selected.icon === "dark_mode") return "dark"
          return "light"
        }
        case SITE_IDS.DOUBAO: {
          const storedTheme = localStorage.getItem("dbx-web-theme")
          if (storedTheme === "light" || storedTheme === "dark" || storedTheme === "system") {
            return storedTheme
          }
          return null
        }
        case SITE_IDS.YUANBAO: {
          const storedTheme = localStorage.getItem("yb_web_theme_mode")
          if (storedTheme === "light" || storedTheme === "dark" || storedTheme === "system") {
            return storedTheme
          }
          return null
        }
        default:
          return null
      }
    } catch {
      return null
    }
  }

  /**
   * 应用当前主题状态。
   * 这一步会先按需处理宿主页 fallback，再同步 Ophel 面板 / Shadow DOM 的主题变量。
   */
  applyTheme(targetMode?: ThemeMode) {
    const mode = targetMode || this.mode

    if (this.isHostThemeSyncActive() && (!this.adapter || !this.adapter.hasCustomToggleTheme())) {
      this.applyGenericHostThemeFallback(mode)
    }

    // 同步插件 UI 主题
    this.syncPluginUiTheme(mode)
  }

  /**
   * 获取当前 UI 应呈现的有效明暗模式（过渡期间以在途目标模式为准，防止热更新倒刷旧模式变量）
   */
  private getEffectiveUiMode(): ThemeMode {
    return this.inFlightTargetMode ?? this.mode
  }

  /**
   * 更新主题预置 ID
   */
  setPresets(lightPresetId: string, darkPresetId: string) {
    this.lightPresetId = lightPresetId
    this.darkPresetId = darkPresetId
    this.syncPluginUiTheme()
  }

  /**
   * 设置自定义样式列表
   */
  setCustomStyles(styles: CustomStyle[]) {
    const currentId = this.getEffectiveUiMode() === "dark" ? this.darkPresetId : this.lightPresetId
    const wasUsingCustom = this.customStyles.some((s) => s.id === currentId)
    this.customStyles = styles || []
    // 编辑或删除当前正在使用的自定义样式时都必须立即刷新（删除时自动回退至内置默认预置）
    const isUsingCustom = this.customStyles.some((s) => s.id === currentId)
    if (wasUsingCustom || isUsingCustom) {
      this.syncPluginUiTheme()
    }
  }

  private areBodyAndShadowHostsAligned(
    currentMode: ThemeMode,
    uiSignature: string,
    shadowHosts: NodeListOf<Element>,
  ): boolean {
    const body = document.body
    if (!body) return false

    const bodyAligned =
      currentMode === "dark" ? body.dataset.ghMode === "dark" : body.dataset.ghMode === undefined
    if (!bodyAligned) return false

    const portalStyleEl = document.getElementById(
      PORTAL_THEME_VARS_STYLE_ID,
    ) as HTMLStyleElement | null
    if (!portalStyleEl || portalStyleEl.dataset.ghThemeSig !== uiSignature) {
      return false
    }

    for (const host of Array.from(shadowHosts)) {
      const shadowRoot = host.shadowRoot
      if (!shadowRoot) continue
      if ((host as HTMLElement).dataset.theme !== currentMode) return false
      const styleEl = shadowRoot.querySelector("#gh-theme-vars") as HTMLStyleElement | null
      if (
        !styleEl ||
        styleEl.dataset.ghThemeSig !== uiSignature ||
        shadowRoot.lastElementChild !== styleEl
      ) {
        return false
      }
    }
    return true
  }

  /**
   * 同步插件 UI 的主题状态
   * 从主题预置读取 CSS 变量值，注入到 Shadow DOM
   * 会临时断开宿主页 observer，避免自身 DOM 写入被误判为页面主题变化。
   */
  private syncPluginUiTheme(mode?: ThemeMode) {
    const currentMode = mode || this.getEffectiveUiMode()
    const root = document.documentElement

    // 从预置系统获取当前主题的 CSS 变量
    const presetId = currentMode === "dark" ? this.darkPresetId : this.lightPresetId

    // 尝试在自定义样式中查找
    const customStyle = this.customStyles.find((s) => s.id === presetId)

    // 轻量无变化早退守卫：模式/预置/自定义样式/原生覆盖开关与 DOM/ShadowHost 均已对齐时直接跳过重绘
    const nativeScopeKey = this.adapter?.usesShadowDOM()
      ? "shadow"
      : this.isNativeThemeOverrideActive()
        ? `native:${this.adapter?.getSiteId() ?? "default"}`
        : "none"
    const uiSignature = `${currentMode}|${presetId}|${nativeScopeKey}|${customStyle ? `custom:${customStyle.css}` : "preset"}`
    const shadowHosts = document.querySelectorAll(SHADOW_HOST_SELECTOR)
    if (
      this.lastSyncedUiSignature === uiSignature &&
      this.areBodyAndShadowHostsAligned(currentMode, uiSignature, shadowHosts)
    ) {
      return
    }

    // 预置变量（如果不是自定义样式）
    let vars: ThemeVariables | null = null

    if (customStyle) {
      // 自定义样式直接注入 Shadow DOM；同时以当前明暗基准预置 + 自定义 --gh-* 变量同步到 <html>，
      // 防止 Portal 弹窗在自定义深色样式下残留上一套浅色变量或退回硬编码浅色 fallback。
      const fallbackPresetId =
        currentMode === "dark" ? DEFAULT_DARK_PRESET_ID : DEFAULT_LIGHT_PRESET_ID
      const baseVars = getPreset(fallbackPresetId, currentMode).variables
      vars = {
        ...baseVars,
        ...parseThemeVariablesFromCSS(customStyle.css, currentMode),
      } as ThemeVariables
    } else {
      // 否则从预置系统获取
      try {
        const preset = getPreset(presetId, currentMode)
        vars = preset.variables
      } catch (e) {
        console.error("[ThemeManager] getPreset FAILED:", e)
        return
      }
    }

    // 暂时断开 MutationObserver，避免循环触发
    // 因为下面的 DOM 修改会触发 observer，导致 onModeChange 被意外调用
    const wasObserving = this.hostThemeObserver !== null
    if (wasObserving) {
      this.hostThemeObserver?.disconnect()
    }

    // 设置 body 属性，供插件自身样式选择器使用
    if (document.body) {
      if (currentMode === "dark") {
        document.body.dataset.ghMode = "dark"
      } else {
        delete document.body.dataset.ghMode
      }
    }

    // 拆分 --gh-* 变量作用域：
    // 1. <html> 仅保留当前站点原生主题适配器实际引用的 9–11 个变量（关闭原生主题同步时零写入）
    // 2. 全量 67 个变量写入 #gh-portal-theme-vars 作用域样式（覆盖 body Portal 弹窗与主文档浮层）与 Shadow DOM :host
    this.syncRootThemeVariables(root, vars)
    this.syncPortalThemeVariables(vars, currentMode, uiSignature)

    // 提前构建主题 CSS 字符串（供注入和缓存复用）
    let themeCSS = ""
    if (customStyle) {
      themeCSS = customStyle.css
    } else if (vars) {
      const cssVars = themeVariablesToCSS(vars)
      themeCSS = `:host {
${cssVars}
color-scheme: ${currentMode};
}

:host([data-theme="dark"]),
:host .gh-root[data-theme="dark"] {
${cssVars}
}
`
    }

    // 注入到所有 Shadow Host：支持 Plasmo 扩展 (plasmo-csui) 和油猴脚本 (#ophel-userscript-root)
    shadowHosts.forEach((host) => {
      const shadowRoot = host.shadowRoot
      if (shadowRoot) {
        // 在 Shadow Root 内查找 style 标签或创建一个
        let styleEl = shadowRoot.querySelector("#gh-theme-vars") as HTMLStyleElement
        if (!styleEl) {
          styleEl = document.createElement("style")
          styleEl.id = "gh-theme-vars"
        }

        if (themeCSS && styleEl.textContent !== themeCSS) {
          styleEl.textContent = themeCSS
        }
        styleEl.dataset.ghThemeSig = uiSignature

        // 设置 host 元素的 data-theme 属性
        ;(host as HTMLElement).dataset.theme = currentMode

        // 始终确保样式标签位于 Shadow Root 末尾，覆盖 Plasmo 静态注入的默认浅色主题变量
        if (shadowRoot.lastElementChild !== styleEl) {
          shadowRoot.append(styleEl)
        }
      }
    })

    if (document.body) {
      this.lastSyncedUiSignature = uiSignature
    }

    // 将主题 CSS 缓存到 localStorage，供 getStyle() 预注入，消除下次页面刷新时的主题闪烁
    // 过渡窗口内仅暂存，待过渡结束后在空闲帧落盘，避免在快照准备期同步写盘 4~5KB 字符串
    if (themeCSS) {
      if (themeCSS === this.lastCachedThemeCss) {
        // 过渡期内又切回已落盘的同一套主题时，丢弃先前暂存的中间态缓存
        this.pendingThemeCacheCss = null
      } else if (this.isTransitioning()) {
        this.pendingThemeCacheCss = themeCSS
      } else {
        this.writeThemeCache(themeCSS)
      }
    }

    // 恢复 MutationObserver
    if (wasObserving && this.hostThemeObserver) {
      // 重新观察 body 和 html 元素
      if (document.body) {
        this.hostThemeObserver.observe(document.body, {
          attributes: true,
          attributeFilter: ["class", "data-theme", "style"],
        })
      }
      // 同时监听 html 元素的 class、data-theme、data-appearance-mode、data-appearance-theme、yb-theme-mode 属性
      // yb-theme-mode 是元宝新版使用的自定义主题属性
      this.hostThemeObserver.observe(document.documentElement, {
        attributes: true,
        attributeFilter: HTML_THEME_OBSERVER_ATTRIBUTES,
      })
    }
  }

  private writeThemeCache(themeCSS: string) {
    if (!themeCSS || themeCSS === this.lastCachedThemeCss) return
    try {
      // 浏览器扩展与油猴脚本使用不同的 key，避免同时启用时互相覆盖
      const cacheKey =
        typeof chrome !== "undefined" && chrome.runtime?.id
          ? "ophel_ext_theme_cache"
          : "ophel_us_theme_cache"
      localStorage.setItem(cacheKey, themeCSS)
      this.lastCachedThemeCss = themeCSS
    } catch {}
  }

  private cancelScheduledThemeCacheFlush() {
    if (!this.themeCacheFlushHandle) return
    const handle = this.themeCacheFlushHandle
    this.themeCacheFlushHandle = null
    if (handle.type === "idle" && typeof window.cancelIdleCallback === "function") {
      window.cancelIdleCallback(handle.id)
    } else if (handle.type === "timeout") {
      window.clearTimeout(handle.id)
    }
  }

  private flushPendingThemeCache() {
    this.cancelScheduledThemeCacheFlush()
    const css = this.pendingThemeCacheCss
    this.pendingThemeCacheCss = null
    if (css) {
      this.writeThemeCache(css)
    }
  }

  private scheduleFlushPendingThemeCache() {
    if (!this.pendingThemeCacheCss) return
    this.cancelScheduledThemeCacheFlush()
    if (typeof window.requestIdleCallback === "function") {
      const id = window.requestIdleCallback(
        () => {
          this.themeCacheFlushHandle = null
          this.flushPendingThemeCache()
        },
        { timeout: 500 },
      )
      this.themeCacheFlushHandle = { type: "idle", id }
      return
    }
    const id = window.setTimeout(() => {
      this.themeCacheFlushHandle = null
      this.flushPendingThemeCache()
    }, 0)
    this.themeCacheFlushHandle = { type: "timeout", id }
  }

  private clearPendingModeChange() {
    if (this.modeChangeTimer !== null) {
      window.clearTimeout(this.modeChangeTimer)
      this.modeChangeTimer = null
    }
    this.pendingModeChange = null
  }

  private flushPendingModeChange() {
    const pending = this.pendingModeChange
    this.clearPendingModeChange()
    if (!pending) return
    if (this.onModeChange) {
      this.onModeChange(pending.mode, pending.preference)
    }
    if (pending.emitChange) {
      this.emitChange()
    }
  }

  private scheduleModeChangeNotification(
    mode: ThemeMode,
    preference: ThemePreference,
    defer: boolean,
    emitChangeWithNotification = false,
  ) {
    this.clearPendingModeChange()
    if (!this.onModeChange) {
      if (emitChangeWithNotification) {
        this.emitChange()
      }
      return
    }
    if (!defer) {
      this.onModeChange(mode, preference)
      if (emitChangeWithNotification) {
        this.emitChange()
      }
      return
    }
    // 动画尾帧与解除冻结错峰，并把 emitChange() 与 onModeChange(setSettings) 合并在同一宏任务内，
    // 避免尾帧连续触发两次整棵 <App> React 重渲染
    this.pendingModeChange = { mode, preference, emitChange: emitChangeWithNotification }
    this.modeChangeTimer = window.setTimeout(() => {
      this.flushPendingModeChange()
    }, 0)
  }

  /**
   * 启动宿主页主题监听。
   * 当站点自身主题变化时，会把变化同步回 Ophel 的内部主题状态。
   */
  startThemeMonitoring() {
    if (!this.isHostThemeSyncActive()) {
      this.stopThemeMonitoring()
      this.syncPluginUiTheme(this.mode)
      return
    }

    const reconcileObservedTheme = () => {
      if (this.isFlushingDeferredHostTasks) return
      // 如果是 toggle() 主动触发后的首次恢复，跳过检测以避免覆盖用户意图
      if (this.skipNextDetection) {
        this.skipNextDetection = false
        return
      }

      // 适配器按自身存储语义读回优先；返回 null 时回退到站点特定/通用 DOM 检测
      const detectedMode = this.adapter?.detectHostThemeMode() ?? this.detectHostThemeMode()
      const detectedPreference =
        this.adapter?.detectHostThemePreference() ?? this.detectHostThemePreference()
      const nextPreference: ThemePreference = detectedPreference ?? detectedMode
      const nextMode: ThemeMode =
        nextPreference === "system" ? this.getSystemMode() : nextPreference

      if (nextPreference === "system") {
        this.ensureSystemListener()
        if (detectedMode !== nextMode) {
          this.syncHostTheme(nextMode, "system")
        } else {
          this.syncPluginUiTheme(nextMode)
        }
      } else {
        // 同步到插件 UI (ghMode)
        this.syncPluginUiTheme(nextMode)
      }

      // 如果检测到的模式或偏好发生变化，更新并触发回调
      if (this.mode !== nextMode || this.preference !== nextPreference) {
        this.mode = nextMode
        this.preference = nextPreference
        this.emitChange()
        if (this.onModeChange) {
          this.onModeChange(nextMode, nextPreference)
        }
      }
    }

    // 首次检查
    reconcileObservedTheme()

    // 如果已有 Observer，不重复创建
    if (!this.hostThemeObserver) {
      this.hostThemeObserver = new MutationObserver(() => {
        reconcileObservedTheme()
      })

      // 监听 body 的 class、data-theme、style 属性变化
      if (document.body) {
        this.hostThemeObserver.observe(document.body, {
          attributes: true,
          attributeFilter: ["class", "data-theme", "style"],
        })
      }

      // 同时监听 html 元素的 class、data-theme、data-appearance-mode、data-appearance-theme、yb-theme-mode 属性
      // yb-theme-mode 是元宝新版使用的自定义主题属性
      this.hostThemeObserver.observe(document.documentElement, {
        attributes: true,
        attributeFilter: HTML_THEME_OBSERVER_ATTRIBUTES,
      })
    }

    // 豆包主题偏好写在 localStorage，跨标签或同页合成 storage 事件时 DOM 可能不变。
    // 仅在豆包上监听 dbx-web-theme，避免 ChatGPT/Grok/元宝多一次全站 reconcile。
    if (
      !this.storageListener &&
      this.adapter?.getSiteId() === SITE_IDS.DOUBAO &&
      typeof window !== "undefined" &&
      typeof window.addEventListener === "function"
    ) {
      this.storageListener = (event: StorageEvent) => {
        if (event.key === "dbx-web-theme") {
          reconcileObservedTheme()
        }
      }
      window.addEventListener("storage", this.storageListener)
    }

    // Cookie 存储主题偏好的站点（如 ChatGPT 的 codex_appearance_theme、Perplexity 的 colorScheme）
    // 在同色下切换 system <-> explicit 时不一定会改 DOM；若环境支持 CookieStore，监听该 Cookie 变更实时对齐。
    const themeCookieName = this.adapter?.getHostThemeCookieName?.() ?? null
    const cookieStore = themeCookieName ? getWindowCookieStore() : null
    if (this.cookieStoreListener && this.observedThemeCookieName !== themeCookieName) {
      getWindowCookieStore()?.removeEventListener("change", this.cookieStoreListener)
      this.cookieStoreListener = null
      this.observedThemeCookieName = null
    }
    if (!this.cookieStoreListener && themeCookieName && cookieStore) {
      this.observedThemeCookieName = themeCookieName
      this.cookieStoreListener = (event: CookieStoreChangeEventLike) => {
        if (
          this.inFlightTargetMode !== null ||
          this.isTransitioning() ||
          this.isFlushingDeferredHostTasks ||
          performance.now() < this.ignoreCookieStoreUntil
        ) {
          return
        }
        const matched =
          event.changed?.some((item) => item.name === themeCookieName) ||
          event.deleted?.some((item) => item.name === themeCookieName)
        if (matched) {
          reconcileObservedTheme()
        }
      }
      cookieStore.addEventListener("change", this.cookieStoreListener)
    }

    this.adapter?.resumeHostThemeSync?.()
  }

  /**
   * 停止宿主页主题监听
   */
  stopThemeMonitoring() {
    if (this.hostThemeObserver) {
      this.hostThemeObserver.disconnect()
      this.hostThemeObserver = null
    }
    if (
      this.storageListener &&
      typeof window !== "undefined" &&
      typeof window.removeEventListener === "function"
    ) {
      window.removeEventListener("storage", this.storageListener)
      this.storageListener = null
    }
    if (this.cookieStoreListener) {
      getWindowCookieStore()?.removeEventListener("change", this.cookieStoreListener)
      this.cookieStoreListener = null
      this.observedThemeCookieName = null
    }
    this.adapter?.cleanupHostThemeSync?.()
  }

  private findFallbackThemeButton(): HTMLElement | null {
    const selectors = ["#theme-toggle-btn", "#quick-theme-btn"]
    const width = window.innerWidth || 1
    const height = window.innerHeight || 1

    const isVisibleInViewport = (el: Element | null): el is HTMLElement => {
      if (!(el instanceof HTMLElement)) return false
      if (el.closest(".edge-snapped-left:not(.edge-peek), .edge-snapped-right:not(.edge-peek)")) {
        return false
      }
      const rect = el.getBoundingClientRect()
      if (rect.width <= 0 || rect.height <= 0) return false
      const centerX = rect.left + rect.width / 2
      const centerY = rect.top + rect.height / 2
      if (centerX < 0 || centerX > width || centerY < 0 || centerY > height) return false
      const computed = window.getComputedStyle(el)
      return computed.visibility !== "hidden" && Number.parseFloat(computed.opacity || "1") > 0
    }

    const shadowHosts = document.querySelectorAll(SHADOW_HOST_SELECTOR)
    for (const selector of selectors) {
      for (const host of Array.from(shadowHosts)) {
        const candidate = host.shadowRoot?.querySelector(selector) ?? null
        if (isVisibleInViewport(candidate)) {
          return candidate
        }
      }
      const docCandidate = document.querySelector(selector)
      if (isVisibleInViewport(docCandidate)) {
        return docCandidate
      }
    }
    return null
  }

  private getTransitionOrigin(event?: ThemeTransitionOrigin): { x: number; y: number } {
    const width = window.innerWidth || 1
    const height = window.innerHeight || 1
    if (event && Number.isFinite(event.clientX) && Number.isFinite(event.clientY)) {
      return { x: event.clientX, y: event.clientY }
    }

    const themeBtn = this.findFallbackThemeButton()
    if (themeBtn) {
      const rect = themeBtn.getBoundingClientRect()
      return {
        x: rect.left + rect.width / 2,
        y: rect.top + rect.height / 2,
      }
    }
    return { x: width * 0.95, y: height * 0.05 }
  }

  /**
   * 当前是否正处于 Ophel 主题 View Transition 过渡窗口内
   */
  isTransitioning(): boolean {
    return isThemeTransitionActive()
  }

  private setShadowHostsTransitionActive(active: boolean) {
    const shadowHosts = document.querySelectorAll(SHADOW_HOST_SELECTOR)
    for (const host of Array.from(shadowHosts)) {
      if (active) {
        ;(host as HTMLElement).setAttribute(THEME_TRANSITION_ATTR, "1")
      } else {
        ;(host as HTMLElement).removeAttribute(THEME_TRANSITION_ATTR)
      }
    }
  }

  /**
   * 取消由 Ophel 创建的 View Transition Web Animation。
   * fill: "forwards" 的伪元素动画在过渡结束后不会被浏览器自动销毁；
   * 通过内部 Set 精确追踪并 cancel()，在保留防残留黑屏语义的同时彻底避免
   * documentElement.getAnimations({ subtree: true }) 的全树同步遍历开销。
   */
  private cancelTransitionAnimations() {
    for (const anim of this.transitionAnimations) {
      try {
        anim.cancel()
      } catch {
        // 忽略已失效动画的 cancel 异常
      }
    }
    this.transitionAnimations.clear()
  }

  private resolveInFlightTransition() {
    const resolve = this.activeInFlightResolve
    this.activeInFlightResolve = null
    this.inFlightTransitionPromise = null
    resolve?.()
  }

  private skipActiveViewTransition() {
    const active = this.activeViewTransition
    this.activeViewTransition = null
    if (!active) return
    try {
      active.skipTransition()
    } catch {
      // 忽略已结束或已被浏览器中止的过渡
    }
  }

  private cancelScheduledDeferredHostTasks() {
    if (!this.deferredHostTasksHandle) return
    const handle = this.deferredHostTasksHandle
    this.deferredHostTasksHandle = null
    if (handle.type === "idle" && typeof window.cancelIdleCallback === "function") {
      window.cancelIdleCallback(handle.id)
    } else if (handle.type === "timeout") {
      window.clearTimeout(handle.id)
    }
  }

  private runDeferredHostTasksSafely() {
    this.cancelScheduledDeferredHostTasks()
    const wasObserving = this.hostThemeObserver !== null
    this.isFlushingDeferredHostTasks = true
    this.ignoreCookieStoreUntil = performance.now() + 450
    if (wasObserving) {
      this.hostThemeObserver?.disconnect()
    }
    try {
      flushDeferredThemeTransitionTasks()
    } finally {
      this.isFlushingDeferredHostTasks = false
      if (wasObserving && this.hostThemeObserver) {
        if (document.body) {
          this.hostThemeObserver.observe(document.body, {
            attributes: true,
            attributeFilter: ["class", "data-theme", "style"],
          })
        }
        this.hostThemeObserver.observe(document.documentElement, {
          attributes: true,
          attributeFilter: HTML_THEME_OBSERVER_ATTRIBUTES,
        })
      }
    }
  }

  private scheduleDeferredHostTasksFlush() {
    this.cancelScheduledDeferredHostTasks()
    if (typeof window.requestIdleCallback === "function") {
      const id = window.requestIdleCallback(
        () => {
          this.deferredHostTasksHandle = null
          this.runDeferredHostTasksSafely()
        },
        { timeout: 150 },
      )
      this.deferredHostTasksHandle = { type: "idle", id }
      return
    }
    const id = window.setTimeout(() => {
      this.deferredHostTasksHandle = null
      this.runDeferredHostTasksSafely()
    }, 16)
    this.deferredHostTasksHandle = { type: "timeout", id }
  }

  private cancelScheduledTransitionFreezeRemoval() {
    if (!this.transitionFreezeRemovalHandle) return
    const handle = this.transitionFreezeRemovalHandle
    this.transitionFreezeRemovalHandle = null
    if (handle.type === "raf") {
      window.cancelAnimationFrame(handle.id)
    } else {
      window.clearTimeout(handle.id)
    }
  }

  private enableHostTransitionFreeze() {
    this.cancelScheduledTransitionFreezeRemoval()
    if (!document.head || document.getElementById(VT_TRANSITION_FREEZE_STYLE_ID)) return
    const style = document.createElement("style")
    style.id = VT_TRANSITION_FREEZE_STYLE_ID
    style.textContent = `*, *::before, *::after { transition: none !important; animation-play-state: paused !important; }`
    document.head.appendChild(style)
  }

  private removeHostTransitionFreezeNow() {
    this.cancelScheduledTransitionFreezeRemoval()
    document.getElementById(VT_TRANSITION_FREEZE_STYLE_ID)?.remove()
  }

  private scheduleHostTransitionFreezeRemoval() {
    this.cancelScheduledTransitionFreezeRemoval()
    if (!document.getElementById(VT_TRANSITION_FREEZE_STYLE_ID)) return
    const rafId = window.requestAnimationFrame(() => {
      const timeoutId = window.setTimeout(() => {
        this.transitionFreezeRemovalHandle = null
        document.getElementById(VT_TRANSITION_FREEZE_STYLE_ID)?.remove()
      }, 0)
      this.transitionFreezeRemovalHandle = { type: "timeout", id: timeoutId }
    })
    this.transitionFreezeRemovalHandle = { type: "raf", id: rafId }
  }

  private suppressHostViewTransitionNames() {
    this.restoreHostViewTransitionNames()
    if (!document.body || typeof window.getComputedStyle !== "function") return

    const candidates = new Set<HTMLElement>()
    candidates.add(document.body)

    try {
      for (const el of Array.from(document.querySelectorAll(VT_NAMED_CANDIDATE_SELECTOR))) {
        if (el instanceof HTMLElement) candidates.add(el)
      }
    } catch {
      // 忽略异常选择器环境
    }

    // 浅层 BFS 扫描应用壳层节点（depth <= 5、上限 120 节点，跳过对话正文子树），
    // 精准捕获 ChatGPT 等站点的 page-shell / page-header 命名槽位而无需全树通配 *
    const queue: Array<{ el: HTMLElement; depth: number }> = [{ el: document.body, depth: 0 }]
    let visited = 0
    while (queue.length > 0 && visited < 120) {
      const current = queue.shift()!
      if (current.depth >= 5) continue
      for (
        let child = current.el.firstElementChild;
        child && visited < 120;
        child = child.nextElementSibling
      ) {
        if (!(child instanceof HTMLElement)) continue
        if (child.matches(VT_SKIP_SUBTREE_SELECTOR)) continue
        visited++
        candidates.add(child)
        queue.push({ el: child, depth: current.depth + 1 })
      }
    }

    for (const el of candidates) {
      const vtName = window.getComputedStyle(el).getPropertyValue("view-transition-name").trim()
      if (!vtName || vtName === "none") continue
      this.suppressedViewTransitionElements.push({
        element: el,
        value: el.style.getPropertyValue("view-transition-name"),
        priority: el.style.getPropertyPriority("view-transition-name"),
      })
      el.style.setProperty("view-transition-name", "none", "important")
    }
  }

  private restoreHostViewTransitionNames() {
    if (this.suppressedViewTransitionElements.length === 0) return
    const items = this.suppressedViewTransitionElements.splice(
      0,
      this.suppressedViewTransitionElements.length,
    )
    for (const { element, value, priority } of items) {
      if (!element.isConnected) continue
      if (value) {
        element.style.setProperty("view-transition-name", value, priority)
      } else {
        element.style.removeProperty("view-transition-name")
      }
    }
  }

  private cleanupTransitionSnapshotTarget(options?: {
    discardDeferredTasks?: boolean
    skipActiveTransition?: boolean
  }) {
    if (options?.skipActiveTransition) {
      this.skipActiveViewTransition()
    }
    this.cancelTransitionAnimations()
    const hadTransitionAttr = document.documentElement.hasAttribute(THEME_TRANSITION_ATTR)
    document.documentElement.removeAttribute(THEME_TRANSITION_ATTR)
    this.restoreHostViewTransitionNames()
    this.setShadowHostsTransitionActive(false)
    if (options?.discardDeferredTasks) {
      // 被中止的过渡不得将其过期中间态通知（StorageEvent 等）或缓存冲刷到宿主页
      this.removeHostTransitionFreezeNow()
      this.cancelScheduledDeferredHostTasks()
      clearDeferredThemeTransitionTasks()
      this.cancelScheduledThemeCacheFlush()
      this.pendingThemeCacheCss = null
    } else {
      // 将移除主文档 transition 冻结与宿主后置通知（Cookie / StorageEvent）推迟到尾帧之后，
      // 避免与 transition.finished 尾帧提交和 React 更新堆叠；写入窗口内会屏蔽自触发回写。
      this.scheduleHostTransitionFreezeRemoval()
      this.scheduleDeferredHostTasksFlush()
    }
    if (hadTransitionAttr && typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent(THEME_TRANSITION_END_EVENT))
    }
    if (!options?.discardDeferredTasks) {
      this.scheduleFlushPendingThemeCache()
    }
  }

  /**
   * 准备 View Transition 的目标伪元素与根/Shadow Host 冻结标记。
   * - 精准将宿主页壳层命名槽位 view-transition-name 归零并锁定 html 为唯一 root 视口槽位
   * - 同步标记 Shadow Host[data-gh-vt="1"]，冻结面板与设置弹窗内的 CSS transition、循环动画与 backdrop-filter
   * - expand（浅 -> 深）裁剪 ::view-transition-new(root)；shrink（深 -> 浅）裁剪 ::view-transition-old(root)
   */
  private prepareTransitionSnapshotTarget(direction: ThemeTransitionDirection): {
    pseudoElement: string
  } {
    const phase = direction === "shrink" ? "old" : "new"
    this.suppressHostViewTransitionNames()
    document.documentElement.setAttribute(THEME_TRANSITION_ATTR, direction)
    this.setShadowHostsTransitionActive(true)

    return {
      pseudoElement: `::view-transition-${phase}(root)`,
    }
  }

  private waitWithTimeout(promise: Promise<unknown>, timeoutMs: number): Promise<void> {
    return new Promise((resolve) => {
      let settled = false
      const finish = () => {
        if (settled) return
        settled = true
        window.clearTimeout(timer)
        resolve()
      }
      const timer = window.setTimeout(finish, timeoutMs)
      promise.then(finish, finish)
    })
  }

  /**
   * 针对依赖 StorageEvent 或异步 UI 更新 DOM 的站点（如元宝、Gemini Enterprise），
   * 短暂等待宿主页 DOM 切换至目标模式（已匹配时 0ms 立即返回，被新过渡取代或超时自动兜底）。
   */
  private waitForHostThemeMode(targetMode: ThemeMode, timeoutMs: number): Promise<void> {
    const getObservedMode = () => this.adapter?.detectHostThemeMode() ?? this.detectHostThemeMode()

    if (getObservedMode() === targetMode) {
      return Promise.resolve()
    }

    this.activeHostModeWaitCancel?.()

    return new Promise((resolve) => {
      let settled = false
      let observer: MutationObserver | null = null
      const finish = () => {
        if (settled) return
        settled = true
        if (this.activeHostModeWaitCancel === finish) {
          this.activeHostModeWaitCancel = null
        }
        observer?.disconnect()
        window.clearTimeout(timer)
        resolve()
      }
      this.activeHostModeWaitCancel = finish
      const timer = window.setTimeout(finish, timeoutMs)

      if (typeof MutationObserver === "function") {
        observer = new MutationObserver(() => {
          if (getObservedMode() === targetMode) {
            finish()
          }
        })
        observer.observe(document.documentElement, {
          attributes: true,
          attributeFilter: HTML_THEME_OBSERVER_ATTRIBUTES,
        })
        if (document.body) {
          observer.observe(document.body, {
            attributes: true,
            attributeFilter: ["class", "data-theme", "style"],
          })
        }
      }
    })
  }

  private abortInFlightTransition(resumeMonitoring = true) {
    this.transitionId++
    this.inFlightTargetMode = null
    this.activeHostModeWaitCancel?.()
    this.activeHostModeWaitCancel = null
    this.cleanupTransitionSnapshotTarget({
      discardDeferredTasks: true,
      skipActiveTransition: true,
    })
    this.resolveInFlightTransition()
    if (resumeMonitoring) {
      this.skipNextDetection = true
      this.startThemeMonitoring()
    }
  }

  private async runHostSyncWithoutTransition(
    targetMode: ThemeMode,
    preference: ThemePreference,
  ): Promise<void> {
    if (this.getEffectiveThemeTransitionMode() !== "async-ui") {
      await this.syncHostTheme(targetMode, preference)
      return
    }

    const wasMonitoring = Boolean(
      this.hostThemeObserver || this.storageListener || this.cookieStoreListener,
    )
    if (wasMonitoring) {
      this.stopThemeMonitoring()
    }
    try {
      await this.waitWithTimeout(
        this.syncHostTheme(targetMode, preference),
        ASYNC_UI_THEME_SYNC_TIMEOUT_MS,
      )
      await this.waitForHostThemeMode(targetMode, ASYNC_UI_DOM_SETTLE_TIMEOUT_MS)
    } finally {
      if (wasMonitoring) {
        this.skipNextDetection = true
        this.startThemeMonitoring()
      }
    }
  }

  private getEffectiveThemeTransitionMode(): "sync" | "event" | "async-ui" {
    if (!this.isHostThemeSyncActive()) return "sync"
    return this.adapter?.getThemeTransitionMode() ?? "sync"
  }

  private applyPresetOverride(targetMode: ThemeMode, presetId?: string) {
    if (!presetId) return
    if (targetMode === "dark") {
      this.darkPresetId = presetId
    } else {
      this.lightPresetId = presetId
    }
  }

  /**
   * 统一执行带圆形过渡的主题切换：
   * - 切换到深色（targetMode === "dark"）：从点击点向外圆形扩散新深色界面
   * - 切换到浅色（targetMode === "light"）：将旧深色快照向点击点圆形收缩
   * - async-ui 站点（如 Gemini Enterprise / ChatGLM）：跳过全屏快照冻结，等待异步 UI 切换与 DOM 落位后再恢复监听
   */
  private async applyWithTransition(
    action: () => Promise<void> | void,
    targetMode: ThemeMode,
    event?: ThemeTransitionOrigin,
  ): Promise<{ animated: boolean; superseded: boolean }> {
    const currentTransitionId = ++this.transitionId
    // 唤醒并让渡先前在途过渡的等待者（它们将通过 modeRequestId 识别自己已被取代）
    this.resolveInFlightTransition()
    let resolveInFlight!: () => void
    const currentInFlightPromise = new Promise<void>((resolve) => {
      resolveInFlight = resolve
    })
    this.inFlightTransitionPromise = currentInFlightPromise
    this.activeInFlightResolve = resolveInFlight
    this.inFlightTargetMode = targetMode
    this.activeHostModeWaitCancel?.()
    this.activeHostModeWaitCancel = null
    this.cancelTransitionAnimations()
    this.cancelScheduledDeferredHostTasks()
    const { x, y } = this.getTransitionOrigin(event)

    // 暂停 MutationObserver，防止在 View Transition / 异步切换期间触发误判回写
    this.stopThemeMonitoring()

    const transitionMode = this.getEffectiveThemeTransitionMode()
    let animated = false
    try {
      const prefersReducedMotion =
        typeof window.matchMedia === "function" &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches
      if (!document.startViewTransition || prefersReducedMotion || transitionMode === "async-ui") {
        // 若此前中断了带快照的过渡，进入无快照分支前跳过旧原生过渡并丢弃过期延迟通知
        if (
          this.activeViewTransition ||
          document.documentElement.hasAttribute(THEME_TRANSITION_ATTR)
        ) {
          this.cleanupTransitionSnapshotTarget({
            discardDeferredTasks: true,
            skipActiveTransition: true,
          })
        }
        const result = action()
        if (result && typeof result.then === "function") {
          await this.waitWithTimeout(result, ASYNC_UI_THEME_SYNC_TIMEOUT_MS)
        }
        if (transitionMode === "async-ui" && currentTransitionId === this.transitionId) {
          // 点击菜单选项后宿主可能异步更新 colorScheme/class，短暂等待落位后再恢复 observer 防闪回
          await this.waitForHostThemeMode(targetMode, ASYNC_UI_DOM_SETTLE_TIMEOUT_MS)
        }
      } else {
        const isShrink = targetMode === "light"
        const direction: ThemeTransitionDirection = isShrink ? "shrink" : "expand"
        const transitionTarget = this.prepareTransitionSnapshotTarget(direction)

        let transition: ViewTransition | null = null
        try {
          transition = document.startViewTransition(
            transitionMode === "event"
              ? async () => {
                  // 在回调内与宿主页主题切换同帧冻结 transition，消除旧快照前的整树 Recalc #1
                  this.enableHostTransitionFreeze()
                  void action()
                  await this.waitForHostThemeMode(targetMode, EVENT_THEME_SYNC_TIMEOUT_MS)
                }
              : () => {
                  this.enableHostTransitionFreeze()
                  void action()
                },
          )
        } catch {
          void action()
        }

        if (transition) {
          this.activeViewTransition = transition
          animated = true
          transition.ready
            .then(() => {
              if (currentTransitionId !== this.transitionId) return

              const right = window.innerWidth - x
              const bottom = window.innerHeight - y
              const maxRadius = Math.hypot(Math.max(x, right), Math.max(y, bottom))

              const collapsedCircle = `circle(0px at ${x}px ${y}px)`
              const expandedCircle = `circle(${maxRadius}px at ${x}px ${y}px)`
              const clipPath = isShrink
                ? [expandedCircle, collapsedCircle]
                : [collapsedCircle, expandedCircle]

              this.cancelTransitionAnimations()
              const animation = document.documentElement.animate(
                {
                  clipPath,
                },
                {
                  duration: THEME_TRANSITION_DURATION_MS,
                  easing: isShrink
                    ? THEME_TRANSITION_SHRINK_EASING
                    : THEME_TRANSITION_EXPAND_EASING,
                  pseudoElement: transitionTarget.pseudoElement,
                  fill: "forwards",
                },
              )
              this.transitionAnimations.add(animation)
            })
            .catch(() => {
              // 忽略被中断或跳过的过渡
            })

          await transition.finished.catch(() => {
            // 忽略动画错误或连点中断
          })
          if (this.activeViewTransition === transition) {
            this.activeViewTransition = null
          }
        }
      }

      const superseded = currentTransitionId !== this.transitionId
      if (!superseded) {
        // 恢复监听会读取当前模式，必须先提交目标模式。
        this.mode = targetMode
      }
      return { animated, superseded }
    } finally {
      if (currentTransitionId === this.transitionId) {
        this.inFlightTargetMode = null
        this.activeViewTransition = null
        this.cleanupTransitionSnapshotTarget()
        this.skipNextDetection = true
        this.startThemeMonitoring()
        this.resolveInFlightTransition()
      } else {
        resolveInFlight()
      }
    }
  }

  private async switchToMode(
    nextMode: ThemeMode,
    event?: ThemeTransitionOrigin,
    options?: ThemeSetModeOptions,
    requestId = ++this.modeRequestId,
  ): Promise<{ mode: ThemeMode; animated: boolean; superseded?: boolean }> {
    this.preference = nextMode

    const { animated, superseded } = await this.applyWithTransition(
      () => {
        this.applyPresetOverride(nextMode, options?.presetId)
        return this.syncHostTheme(nextMode, nextMode)
      },
      nextMode,
      event,
    )

    if (superseded) {
      return { mode: this.mode, animated, superseded: true }
    }

    if (requestId !== this.modeRequestId) {
      this.emitChange()
      return { mode: this.mode, animated, superseded: true }
    }

    if (options?.skipOnModeChange) {
      this.clearPendingModeChange()
      this.emitChange()
    } else {
      // 动画场景下将 emitChange() 与 onModeChange(setSettings) 合并到同一宏任务，消除尾帧两次整树重渲染
      this.scheduleModeChangeNotification(nextMode, this.preference, animated, true)
    }
    return { mode: nextMode, animated, superseded: false }
  }

  /**
   * 切换主题（User Action）- 浅到深圆形扩散，深到浅反向圆形收缩
   * @param event 可选的鼠标事件，用于确定动画中心
   */
  async toggle(event?: ThemeTransitionOrigin): Promise<ThemeMode> {
    // 存在在途过渡时优先以在途目标为准，确保非宿主同步站点与异步站点连点可立刻反向切回
    const currentMode =
      this.inFlightTargetMode ??
      (this.preference === "system" || !this.isHostThemeSyncActive()
        ? this.mode
        : this.adapter?.detectHostThemeMode() ?? this.detectHostThemeMode())
    const nextMode: ThemeMode = currentMode === "dark" ? "light" : "dark"

    const { mode } = await this.switchToMode(nextMode, event)
    return mode
  }

  /**
   * 设置主题模式（绝对操作）
   * 与 toggle() 不同，此方法明确指定目标模式，无论调用多少次结果都是确定的
   * @param targetMode 目标模式
   * @param event 可选的鼠标事件，用于确定动画中心
   * @param options 可选预置覆盖与持久化控制
   * @returns 包含最终模式、是否触发了动画以及是否被后续切换取代
   */
  async setMode(
    targetMode: ThemePreference,
    event?: ThemeTransitionOrigin,
    options?: ThemeSetModeOptions,
  ): Promise<{ mode: ThemeMode; animated: boolean; superseded?: boolean }> {
    const requestId = ++this.modeRequestId
    const normalizedPreference: ThemePreference =
      targetMode === "system" ? "system" : targetMode === "dark" ? "dark" : "light"

    if (normalizedPreference === "system") {
      this.preference = "system"
      this.ensureSystemListener()
      const resolved = this.getSystemMode()
      const effectiveCurrentMode = this.inFlightTargetMode ?? this.mode
      const modeChanged = effectiveCurrentMode !== resolved
      const shouldAnimate = Boolean(event) && modeChanged
      let animated = false
      if (shouldAnimate) {
        const result = await this.applyWithTransition(
          () => {
            this.applyPresetOverride(resolved, options?.presetId)
            return this.syncHostTheme(resolved, "system")
          },
          resolved,
          event,
        )
        animated = result.animated
        if (result.superseded) {
          return { mode: this.mode, animated, superseded: true }
        }
        if (requestId !== this.modeRequestId) {
          if (modeChanged) {
            this.mode = resolved
            this.emitChange()
          }
          return { mode: this.mode, animated, superseded: true }
        }
        if (modeChanged) {
          this.mode = resolved
        }
        if (options?.skipOnModeChange) {
          this.clearPendingModeChange()
          if (modeChanged) this.emitChange()
        } else {
          this.scheduleModeChangeNotification(resolved, this.preference, animated, modeChanged)
        }
        return { mode: resolved, animated, superseded: false }
      } else {
        const abortedConflictingTransition =
          this.inFlightTargetMode !== null && this.inFlightTargetMode !== resolved
        if (abortedConflictingTransition) {
          this.abortInFlightTransition(false)
        }
        const pendingInFlight = this.inFlightTransitionPromise
        this.applyPresetOverride(resolved, options?.presetId)
        await this.runHostSyncWithoutTransition(resolved, "system")
        if (pendingInFlight) {
          await pendingInFlight
        }
        if (abortedConflictingTransition && requestId === this.modeRequestId) {
          this.skipNextDetection = true
          this.startThemeMonitoring()
        }
        if (requestId !== this.modeRequestId) {
          return { mode: this.mode, animated: false, superseded: true }
        }
        if (this.inFlightTargetMode === null && this.mode !== resolved) {
          this.mode = resolved
          this.emitChange()
        }
      }
      if (options?.skipOnModeChange) {
        this.clearPendingModeChange()
      } else {
        this.scheduleModeChangeNotification(resolved, this.preference, animated)
      }
      return { mode: resolved, animated, superseded: false }
    }

    const currentMode =
      this.inFlightTargetMode ??
      (this.isHostThemeSyncActive()
        ? this.adapter?.detectHostThemeMode() ?? this.detectHostThemeMode()
        : this.mode)

    // 如果已经是目标模式（含正在向该目标过渡中），立即刷新预置并在存在在途过渡时等待其落位后再返回持久化
    if (currentMode === normalizedPreference) {
      const preferenceChanged = this.preference !== normalizedPreference
      const pendingInFlight = this.inFlightTransitionPromise
      this.preference = normalizedPreference
      this.applyPresetOverride(normalizedPreference, options?.presetId)
      if (preferenceChanged) {
        await this.runHostSyncWithoutTransition(normalizedPreference, normalizedPreference)
      } else {
        this.syncPluginUiTheme(normalizedPreference)
      }
      if (pendingInFlight) {
        await pendingInFlight
      }
      if (requestId !== this.modeRequestId) {
        return { mode: this.mode, animated: false, superseded: true }
      }
      if (this.inFlightTargetMode === null && this.mode !== normalizedPreference) {
        this.mode = normalizedPreference
        this.emitChange()
      }
      if (options?.skipOnModeChange) {
        this.clearPendingModeChange()
      } else {
        this.scheduleModeChangeNotification(normalizedPreference, this.preference, false)
      }
      return { mode: normalizedPreference, animated: false, superseded: false }
    }

    // 否则执行切换动画
    return this.switchToMode(normalizedPreference, event, options, requestId)
  }

  /**
   * 获取当前模式
   */
  getMode(): ThemeMode {
    return this.mode
  }

  /**
   * 获取当前主题偏好（light/dark/system）
   */
  getPreference(): ThemePreference {
    return this.preference
  }

  /**
   * 获取当前模式快照（用于 useSyncExternalStore）
   */
  getSnapshot = (): ThemeMode => {
    return this.mode
  }

  /**
   * 订阅模式变化（用于 useSyncExternalStore）
   * @returns 取消订阅函数
   */
  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  /**
   * 通知所有订阅者模式已变化
   */
  private emitChange() {
    for (const listener of this.listeners) {
      listener()
    }
  }

  /**
   * 销毁，清理资源
   */
  destroy() {
    const hadInFlightTransition =
      this.inFlightTargetMode !== null ||
      this.activeViewTransition !== null ||
      this.isTransitioning()
    this.modeRequestId++
    this.transitionId++
    this.inFlightTargetMode = null
    this.activeHostModeWaitCancel?.()
    this.activeHostModeWaitCancel = null
    this.flushPendingModeChange()
    if (!hadInFlightTransition) {
      this.flushPendingThemeCache()
      this.runDeferredHostTasksSafely()
    }
    this.removeHostTransitionFreezeNow()
    this.cleanupTransitionSnapshotTarget({
      discardDeferredTasks: hadInFlightTransition,
      skipActiveTransition: true,
    })
    this.resolveInFlightTransition()
    this.stopThemeMonitoring()
    if (typeof window !== "undefined" && typeof window.removeEventListener === "function") {
      window.removeEventListener("ophel:shadowHostMounted", this.handleShadowHostMounted)
    }
    this.listeners.clear()
    // 注销系统主题偏好监听，避免实例销毁后回调仍持有引用
    if (this.systemMediaQuery) {
      if (typeof this.systemMediaQuery.removeEventListener === "function") {
        this.systemMediaQuery.removeEventListener("change", this.handleSystemChange)
      } else if (typeof this.systemMediaQuery.removeListener === "function") {
        this.systemMediaQuery.removeListener(this.handleSystemChange)
      }
      this.systemMediaQuery = null
    }
  }
}

/**
 * 确保 window 上始终只有一个 ThemeManager 实例
 * userscript 场景下，App 可能会比核心模块更早渲染，
 * 这里统一复用同一个实例，避免 fallback、observer 与正式实例互相打架。
 */
export function ensureGlobalThemeManager(options: GlobalThemeManagerOptions): ThemeManager {
  const {
    mode,
    onModeChange,
    adapter,
    lightPresetId = DEFAULT_LIGHT_PRESET_ID,
    darkPresetId = DEFAULT_DARK_PRESET_ID,
    syncNativePageTheme = true,
    apply = false,
  } = options

  const themeManager =
    window.__ophelThemeManager ||
    new ThemeManager(mode, onModeChange, adapter, lightPresetId, darkPresetId, syncNativePageTheme)

  if (!window.__ophelThemeManager) {
    window.__ophelThemeManager = themeManager
  }

  themeManager.setAdapter(adapter ?? null)
  themeManager.setNativeThemeOverrideEnabled(syncNativePageTheme)
  themeManager.setPresets(lightPresetId, darkPresetId)

  if (onModeChange !== undefined) {
    themeManager.setOnModeChange(onModeChange)
  }

  const normalizedPreference: ThemePreference =
    mode === "system" ? "system" : mode === "dark" ? "dark" : "light"

  if (themeManager.getPreference() !== normalizedPreference) {
    themeManager.applyModePreference(normalizedPreference)
  } else if (apply) {
    themeManager.applyTheme()
  }

  return themeManager
}
