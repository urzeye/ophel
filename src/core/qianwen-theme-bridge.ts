/**
 * 通义千问主题桥（main world 侧）。
 *
 * 千问新版在 html 上挂载了 guardThemeAttributes()（MutationObserver），会立即还原外部对
 * data-theme / data-theme-actual 的修改，且主题单例不监听 storage 事件。
 * 必须进入页面主世界调用根部 ThemeContext.Provider 的 setTheme(mode)，并同步已激活的
 * 代码块高亮器（CodePreviewManager / CodePreviewManagerNew）。
 *
 * - 扩展端：src/contents/qianwen-theme-main.ts（world: "MAIN"）
 * - 油猴端：src/platform/userscript/entry.tsx 安装到 unsafeWindow
 */

export const QIANWEN_THEME_STORAGE_KEY = "tongyi-theme-preference"
export const QIANWEN_HIGHLIGHTER_THEME_KEY = "tongyi-high-lighter-theme"
export const QIANWEN_THEME_COOKIE_NAME = "theme-mode"

export const QIANWEN_THEME_BRIDGE_ATTR = "data-ophel-qianwen-theme-main"
export const QIANWEN_THEME_REQUEST_ATTR = "data-ophel-qianwen-theme-req"
export const QIANWEN_THEME_RESULT_ATTR = "data-ophel-qianwen-theme-res"
export const QIANWEN_THEME_EVENT = "ophel:qianwen-set-theme"

export type QianwenNativeThemeMode = "light" | "dark" | "auto"

export interface QianwenThemeBridgeWindow extends Window {
  __ophelQianwenThemeBridgeInstalled?: boolean
  __TONGYI_PORTSL_GLOBAL_CONTAINER__?: unknown
}

interface QianwenThemeContextValue {
  setTheme: (mode: QianwenNativeThemeMode) => void
  toggleTheme: () => string
  actualTheme: string
  mode: string
}

interface ReactFiberLike {
  memoizedProps?: { value?: unknown }
  return?: ReactFiberLike | null
  child?: ReactFiberLike | null
  sibling?: ReactFiberLike | null
}

const CODE_PREVIEW_TOKENS = new Set(["CodePreviewManager", "CodePreviewManagerNew"])

const isThemeContextValue = (value: unknown): value is QianwenThemeContextValue => {
  if (!value || typeof value !== "object") return false
  const rec = value as Record<string, unknown>
  return (
    typeof rec.setTheme === "function" &&
    typeof rec.toggleTheme === "function" &&
    typeof rec.actualTheme === "string" &&
    typeof rec.mode === "string"
  )
}

const getFiber = (node: Element | null): ReactFiberLike | null => {
  if (!node) return null
  const raw =
    (node as unknown as { wrappedJSObject?: Record<string, unknown> }).wrappedJSObject ??
    (node as unknown as Record<string, unknown>)
  for (const key of Object.keys(raw)) {
    if (key.startsWith("__reactFiber$")) return (raw[key] as ReactFiberLike) || null
    if (key.startsWith("__reactContainer$")) {
      const container = raw[key] as (ReactFiberLike & { current?: ReactFiberLike }) | null
      return container?.current ?? container ?? null
    }
  }
  return null
}

const findThemeContext = (doc: Document): QianwenThemeContextValue | null => {
  const rootEl = doc.getElementById("ice-container")
  let cur = getFiber(rootEl?.firstElementChild ?? null)
  for (let i = 0; cur && i < 64; i++) {
    const val = cur.memoizedProps?.value
    if (isThemeContextValue(val)) return val
    cur = cur.return ?? null
  }

  const rootFiber = getFiber(rootEl)
  if (!rootFiber) return null
  const queue: ReactFiberLike[] = [rootFiber]
  for (let visited = 0; queue.length > 0 && visited < 500; visited++) {
    const node = queue.shift()!
    const val = node.memoizedProps?.value
    if (isThemeContextValue(val)) return val
    if (node.child) queue.push(node.child)
    if (node.sibling) queue.push(node.sibling)
  }
  return null
}

const syncCodeHighlighters = (pageWindow: QianwenThemeBridgeWindow, isDark: boolean): void => {
  try {
    pageWindow.localStorage?.setItem(QIANWEN_HIGHLIGHTER_THEME_KEY, String(isDark))
  } catch {}

  const map = (
    pageWindow.__TONGYI_PORTSL_GLOBAL_CONTAINER__ as
      | { container?: { _bindingDictionary?: { _map?: Map<unknown, unknown[]> } } }
      | undefined
  )?.container?._bindingDictionary?._map
  map?.forEach((bindings, token) => {
    if (typeof token !== "symbol" || !CODE_PREVIEW_TOKENS.has(token.description ?? "")) return
    if (!Array.isArray(bindings)) return
    for (const item of bindings) {
      const b = item as { activated?: boolean; cache?: { setIsDark?: (dark: boolean) => void } }
      if (b?.activated && typeof b.cache?.setIsDark === "function") {
        try {
          b.cache.setIsDark(isDark)
        } catch {}
      }
    }
  })
}

export function installQianwenThemeBridge(pageWindow: QianwenThemeBridgeWindow): void {
  if (pageWindow.__ophelQianwenThemeBridgeInstalled) return
  pageWindow.__ophelQianwenThemeBridgeInstalled = true

  const markReady = () => {
    try {
      pageWindow.document?.documentElement?.setAttribute(QIANWEN_THEME_BRIDGE_ATTR, "1")
    } catch {}
  }

  const handleRequest = () => {
    const doc = pageWindow.document
    const html = doc?.documentElement
    if (!doc || !html) return

    const mode = html.getAttribute(QIANWEN_THEME_REQUEST_ATTR)
    if (mode !== "light" && mode !== "dark" && mode !== "auto") {
      html.setAttribute(QIANWEN_THEME_RESULT_ATTR, "0")
      return
    }

    const themeCtx = findThemeContext(doc)
    if (!themeCtx) {
      html.setAttribute(QIANWEN_THEME_RESULT_ATTR, "0")
      return
    }

    const actualMode: "light" | "dark" =
      mode === "auto"
        ? pageWindow.matchMedia?.("(prefers-color-scheme: dark)").matches
          ? "dark"
          : "light"
        : mode

    // 以持久化存储与当前 DOM 为准判断是否真实切换，不信任可能指向旧 alternate 的 fiber.memoizedProps
    let prevStored: string | null = null
    try {
      prevStored = pageWindow.localStorage?.getItem(QIANWEN_THEME_STORAGE_KEY) ?? null
    } catch {}
    const shouldSyncHighlighter =
      prevStored !== mode || html.getAttribute("data-theme") !== actualMode

    try {
      themeCtx.setTheme(mode)
    } catch {
      html.setAttribute(QIANWEN_THEME_RESULT_ATTR, "0")
      return
    }

    let nextStored: string | null = null
    try {
      nextStored = pageWindow.localStorage?.getItem(QIANWEN_THEME_STORAGE_KEY) ?? null
    } catch {}
    if (html.getAttribute("data-theme") !== actualMode || nextStored !== mode) {
      html.setAttribute(QIANWEN_THEME_RESULT_ATTR, "0")
      return
    }

    if (shouldSyncHighlighter) {
      syncCodeHighlighters(pageWindow, actualMode === "dark")
    }
    html.style.colorScheme = actualMode
    doc.body?.style.setProperty(
      "--background-primary",
      actualMode === "dark" ? "rgb(34, 34, 34)" : "rgb(255, 255, 255)",
    )
    html.setAttribute(QIANWEN_THEME_RESULT_ATTR, "1")
  }

  markReady()
  if (!pageWindow.document?.documentElement && typeof pageWindow.addEventListener === "function") {
    pageWindow.addEventListener("DOMContentLoaded", markReady, { once: true })
  }
  pageWindow.document?.addEventListener(QIANWEN_THEME_EVENT, handleRequest)
}
