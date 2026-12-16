import { isThemeTransitionActive } from "~utils/theme-transition"

export const getChatgptNativeThemeCss = (): string => `
/* =============================================
 * ChatGPT 站点原生主题适配器 (ChatGPT Theme Adapter)
 * ============================================= */
:root, .dark, .light {
  /* 1. 侧边栏容器 */
  --sidebar-surface-primary: color-mix(in srgb, var(--gh-primary) 1%, var(--gh-bg)) !important;

  /* 悬浮层、气泡和弹窗 */
  --bg-elevated-primary: var(--gh-bg-secondary) !important;
  --bg-elevated-secondary: var(--gh-bg-tertiary) !important;

  /* 底层遮罩 */
  --bg-scrim: var(--gh-overlay-bg) !important;

  /* 2. 文本与图标层级 */
  --icon-primary: var(--gh-text) !important;
  --icon-secondary: var(--gh-text-secondary) !important;
  --icon-tertiary: var(--gh-text-tertiary) !important;

  /* 3. 边框 (使用极其微弱的透明度保持原生通透感) */
  --border-default: color-mix(in srgb, var(--gh-primary) 15%, transparent) !important;
  --border-heavy: color-mix(in srgb, var(--gh-primary) 25%, transparent) !important;
  --border-light: color-mix(in srgb, var(--gh-primary) 8%, transparent) !important;

  /* 4. 品牌高亮/突出显示（绑定 Ophel 主题色） */
  --bg-accent-static: var(--gh-primary) !important;
  --text-accent: var(--gh-primary) !important;
  --icon-accent: var(--gh-primary) !important;
  --interactive-label-accent-default: var(--gh-primary) !important;
  --interactive-label-accent-hover: var(--gh-primary) !important;
  --interactive-label-accent-press: var(--gh-primary) !important;
  --interactive-label-accent-inactive: var(--gh-primary) !important;
  --interactive-label-accent-selected: var(--gh-primary) !important;
  --interactive-icon-accent-default: var(--gh-primary) !important;

  /* 5. 交互状态 (按钮 Hover 等) */
  /* - 次级交互（普通按钮/Icon Hover） */
  --interactive-bg-secondary-hover: var(--gh-hover) !important;
  --interactive-bg-secondary-press: var(--gh-active-bg) !important;
  --interactive-bg-secondary-selected: var(--gh-active-bg) !important;

  /* - 第三级交互（如模型选择器等） */
  --interactive-bg-tertiary-default: var(--gh-bg-secondary) !important;
  --interactive-bg-tertiary-hover: var(--gh-hover) !important;
  --interactive-bg-tertiary-press: var(--gh-active-bg) !important;

  /* 6. 其他小细节 */
  --utility-scrollbar: var(--gh-border) !important;
  /* 行内代码块背景 */
  --gray-100: var(--gh-bg-tertiary) !important;
}

/* 按钮颜色 */
.composer-btn {
  color: var(--gh-primary) !important;
}

/* 链接颜色 */
a.decorated-link:where(:not(.not-markdown *)) {
  color: var(--gh-primary) !important;
}
`

export const chatgptNativeThemeCss = /*#__PURE__*/ getChatgptNativeThemeCss()

/**
 * App shell 只内联当前主题的 lightningcss 开关规则，需补全另一方向才能即时换肤。
 * 使用原生 CSS 的 data-theme 作为锚点，避免依赖已更名的 appearance 属性。
 */
export const CHATGPT_THEME_TOGGLE_STYLE_ID = "gh-chatgpt-theme-toggle"

export const getChatgptThemeToggleCss = (): string => `
html[data-theme="dark"],
html[data-theme="dark"] [data-theme="dark"]:not(plasmo-csui):not(#ophel-userscript-root),
html[data-theme="dark"] .messaging-root {
  --theme-variant: dark;
  --lightningcss-light: ;
  --lightningcss-dark: initial;
  color-scheme: dark;
}
html[data-theme="light"],
html[data-theme="light"] [data-theme="light"]:not(plasmo-csui):not(#ophel-userscript-root),
html[data-theme="light"] .messaging-root {
  --theme-variant: light;
  --lightningcss-light: initial;
  --lightningcss-dark: ;
  color-scheme: light;
}
/* ChatGPT Dots (/dots/*) 由 React 将初始主题的 RGB 色值写死在 .messaging-root 与外层包裹节点的
 * 内联 style 中；即时切换主题时通过 .gh-chatgpt-dots-theme-scope 精准重绑到 App-Shell 实时变量，
 * 避免 [style*="--color-background-primary"] 在常规 ChatGPT 长对话上触发全树属性子串扫描。 */
html[data-theme="dark"] .messaging-root,
html[data-theme="dark"] .gh-chatgpt-dots-theme-scope {
  --color-background-primary: var(--color-surface, #181818) !important;
  --color-background-secondary: var(--app-color-background-elevated-primary, #212121) !important;
  --color-background-tertiary: var(--app-color-background-surface-under, #131313) !important;
  --color-background-inverse: var(--app-color-text-foreground, #dfdfdf) !important;
  --color-background-info: var(--app-color-background-accent-active, #00284d) !important;
  --color-background-danger: color-mix(in srgb, var(--red-300, #ff6764) 14%, transparent) !important;
  --color-background-success: color-mix(in srgb, var(--green-300, #40c977) 14%, var(--color-surface, #181818)) !important;
  --color-background-warning: color-mix(in srgb, var(--orange-500, #e25507) 16%, var(--color-surface, #181818)) !important;
  --color-background-disabled: var(--app-color-background-elevated-secondary-opaque, #212121) !important;
  --color-text-primary: var(--app-color-text-foreground, #dfdfdf) !important;
  --color-text-secondary: var(--app-color-text-secondary, var(--gray-700, #afafaf)) !important;
  --color-text-tertiary: var(--app-color-text-foreground-tertiary, var(--gray-600, #8f8f8f)) !important;
  --color-text-inverse: var(--app-color-text-button-primary, #0d0d0d) !important;
  --color-text-ghost: var(--app-color-text-foreground-tertiary, var(--gray-600, #8f8f8f)) !important;
  --color-text-info: var(--blue-300, #339cff) !important;
  --color-text-danger: var(--red-300, #ff6764) !important;
  --color-text-success: var(--green-300, #40c977) !important;
  --color-text-warning: var(--yellow-400, #ffc300) !important;
  --color-text-disabled: var(--app-color-text-foreground-tertiary, var(--gray-600, #8f8f8f)) !important;
  --color-border-primary: var(--app-color-border-heavy, rgba(255, 255, 255, 0.15)) !important;
  --color-border-secondary: var(--app-color-border, rgba(255, 255, 255, 0.1)) !important;
  --color-border-tertiary: var(--app-color-border-light, rgba(255, 255, 255, 0.08)) !important;
  --color-border-inverse: var(--app-color-text-foreground, #dfdfdf) !important;
  --color-border-disabled: var(--app-color-border, rgba(255, 255, 255, 0.12)) !important;
  --color-ring-primary: var(--color-ring-accent, var(--app-color-text-accent, #339cff)) !important;
  --color-ring-secondary: var(--color-ring-accent, var(--app-color-text-accent, #339cff)) !important;
  --color-ring-inverse: var(--color-ring-accent, var(--app-color-text-accent, #339cff)) !important;
  --color-ring-info: var(--color-ring-accent, var(--app-color-text-accent, #339cff)) !important;
  --shadow-hairline: rgba(255, 255, 255, 0.12) 0px 0px 0px 0.5px !important;
  --shadow-sm: rgba(0, 0, 0, 0.35) 0px 1px 2px -1px !important;
  --shadow-md: rgba(0, 0, 0, 0.4) 0px 2px 4px -1px !important;
  --shadow-lg: rgba(0, 0, 0, 0.45) 0px 4px 8px -2px !important;
}
html[data-theme="light"] .messaging-root,
html[data-theme="light"] .gh-chatgpt-dots-theme-scope {
  --color-background-primary: var(--color-surface, #fcfcfc) !important;
  --color-background-secondary: var(--app-color-background-elevated-primary, #ffffff) !important;
  --color-background-tertiary: var(--app-color-background-surface-under, #fcfcfc) !important;
  --color-background-inverse: var(--app-color-text-foreground, #0d0d0d) !important;
  --color-background-info: var(--app-color-background-accent-active, #fbe8db) !important;
  --color-background-danger: color-mix(in srgb, var(--red-400, #fa423e) 8%, transparent) !important;
  --color-background-success: color-mix(in srgb, var(--green-500, #00a240) 12%, var(--color-surface, #fcfcfc)) !important;
  --color-background-warning: color-mix(in srgb, var(--orange-500, #e25507) 12%, var(--color-surface, #fcfcfc)) !important;
  --color-background-disabled: var(--app-color-background-elevated-secondary-opaque, #f3f3f3) !important;
  --color-text-primary: var(--app-color-text-foreground, #0d0d0d) !important;
  --color-text-secondary: var(--app-color-text-secondary, var(--gray-500, #5d5d5d)) !important;
  --color-text-tertiary: var(--app-color-text-foreground-tertiary, #8f8f8f) !important;
  --color-text-inverse: var(--app-color-text-button-primary, #ffffff) !important;
  --color-text-ghost: var(--app-color-text-foreground-tertiary, #8f8f8f) !important;
  --color-text-info: var(--blue-500, #0169cc) !important;
  --color-text-danger: var(--red-400, #fa423e) !important;
  --color-text-success: var(--green-500, #00a240) !important;
  --color-text-warning: #923b0f !important;
  --color-text-disabled: var(--app-color-text-foreground-tertiary, #8f8f8f) !important;
  --color-border-primary: var(--app-color-border-heavy, rgba(0, 0, 0, 0.15)) !important;
  --color-border-secondary: var(--app-color-border, rgba(0, 0, 0, 0.1)) !important;
  --color-border-tertiary: var(--app-color-border-light, rgba(0, 0, 0, 0.1)) !important;
  --color-border-inverse: var(--app-color-text-foreground, #0d0d0d) !important;
  --color-border-disabled: var(--app-color-border, rgba(0, 0, 0, 0.15)) !important;
  --color-ring-primary: var(--color-ring-accent, var(--app-color-text-accent, #87401d)) !important;
  --color-ring-secondary: var(--color-ring-accent, var(--app-color-text-accent, #87401d)) !important;
  --color-ring-inverse: var(--color-ring-accent, var(--app-color-text-accent, #87401d)) !important;
  --color-ring-info: var(--color-ring-accent, var(--app-color-text-accent, #87401d)) !important;
  --shadow-hairline: rgba(0, 0, 0, 0.1) 0px 0px 0px 0.5px !important;
  --shadow-sm: rgba(0, 0, 0, 0.08) 0px 1px 2px -1px !important;
  --shadow-md: rgba(0, 0, 0, 0.08) 0px 2px 4px -1px !important;
  --shadow-lg: rgba(0, 0, 0, 0.1) 0px 4px 8px -2px !important;
}
`

export const chatgptThemeToggleCss = /*#__PURE__*/ getChatgptThemeToggleCss()

const CHATGPT_NESTED_THEME_SELECTOR = '[data-theme="light"], [data-theme="dark"]'
const OPHEL_OWNED_THEME_SELECTOR = ".gh-usage-monitor-root, .gh-export-document"
const CHATGPT_DOTS_THEME_SCOPE_CLASS = "gh-chatgpt-dots-theme-scope"

let nestedThemeObserver: MutationObserver | null = null
let observedNestedThemeBody: Element | null = null
let chatGPTThemeToggled = false
let lastSyncedNestedThemeMode: "light" | "dark" | null = null
let cachedDotsMessagingRoot: Element | null = null

const isChatGPTDotsPath = (): boolean => {
  if (typeof window === "undefined") return false
  const pathname = (window.location?.pathname || "").toLowerCase()
  return pathname === "/dots" || pathname.startsWith("/dots/")
}

const isChatGPTAppShellDocument = (): boolean => {
  const root = document.documentElement
  return (
    root.hasAttribute("data-theme") ||
    root.hasAttribute("data-appearance-mode") ||
    root.hasAttribute("data-appearance-theme")
  )
}

const syncChatGPTDotsThemeScopeFromRoot = (messagingRoot: Element): void => {
  cachedDotsMessagingRoot = messagingRoot
  const surface = messagingRoot.closest("main[data-app-shell-main-surface]")
  let cursor = messagingRoot.parentElement
  while (cursor && cursor !== surface && cursor !== document.body) {
    if (cursor.style.getPropertyValue("--color-background-primary")) {
      cursor.classList.add(CHATGPT_DOTS_THEME_SCOPE_CLASS)
    }
    cursor = cursor.parentElement
  }
  if (
    surface instanceof HTMLElement &&
    surface.style.getPropertyValue("--color-background-primary")
  ) {
    surface.classList.add(CHATGPT_DOTS_THEME_SCOPE_CLASS)
  }
  for (const el of Array.from(
    messagingRoot.querySelectorAll('[style*="--color-background-primary"]'),
  )) {
    el.classList.add(CHATGPT_DOTS_THEME_SCOPE_CLASS)
  }
}

const syncChatGPTDotsThemeScope = (): void => {
  const messagingRoot = cachedDotsMessagingRoot?.isConnected
    ? cachedDotsMessagingRoot
    : document.querySelector(".messaging-root")
  if (!messagingRoot) {
    cachedDotsMessagingRoot = null
    return
  }
  syncChatGPTDotsThemeScopeFromRoot(messagingRoot)
}

const syncChatGPTDotsThemeScopeForAddedNode = (node: Element, isDotsRoute: boolean): void => {
  if (cachedDotsMessagingRoot && !cachedDotsMessagingRoot.isConnected) {
    cachedDotsMessagingRoot = null
  }

  // 已命中 Dots 根节点时仅做局部包含判定（O(depth)，零文档级遍历）
  if (cachedDotsMessagingRoot) {
    if (node === cachedDotsMessagingRoot) {
      syncChatGPTDotsThemeScopeFromRoot(node)
      return
    }
    if (
      typeof cachedDotsMessagingRoot.contains === "function" &&
      cachedDotsMessagingRoot.contains(node)
    ) {
      if (
        node instanceof HTMLElement &&
        node.style.getPropertyValue("--color-background-primary")
      ) {
        node.classList.add(CHATGPT_DOTS_THEME_SCOPE_CLASS)
      }
      if (node.firstElementChild !== null && typeof node.querySelectorAll === "function") {
        for (const el of Array.from(
          node.querySelectorAll('[style*="--color-background-primary"]'),
        )) {
          el.classList.add(CHATGPT_DOTS_THEME_SCOPE_CLASS)
        }
      }
      return
    }
  }

  // 直接挂载 .messaging-root 自身时 O(1) 命中（无需文档扫描）
  if (node.classList?.contains("messaging-root")) {
    syncChatGPTDotsThemeScopeFromRoot(node)
    return
  }

  // 常规 ChatGPT 对话（非 /dots 路径）在此 O(1) 早退，避免流式输出时触发文档级遍历
  if (!isDotsRoute) return

  if (node.firstElementChild !== null && typeof node.querySelector === "function") {
    const messagingRoot = node.querySelector(".messaging-root")
    if (messagingRoot) {
      syncChatGPTDotsThemeScopeFromRoot(messagingRoot)
    }
  }
}

const isChatGPTNestedThemeElement = (el: Element): boolean => {
  // 跳过自定义元素（plasmo-csui 及其他扩展宿主）与 Ophel 自身 DOM
  if (el.tagName.includes("-")) return false
  if (el.id === "ophel-userscript-root") return false
  if (typeof el.closest === "function" && el.closest(OPHEL_OWNED_THEME_SELECTOR)) return false
  return true
}

const syncNestedThemeAttribute = (el: Element, mode: "light" | "dark"): void => {
  if (!isChatGPTNestedThemeElement(el)) return
  const current = el.getAttribute("data-theme")
  if (current !== "light" && current !== "dark") return
  if (current !== mode) {
    el.setAttribute("data-theme", mode)
  }
}

const syncNestedThemeSubtree = (root: Element, mode: "light" | "dark"): void => {
  syncNestedThemeAttribute(root, mode)
  if (root.firstElementChild === null || typeof root.querySelectorAll !== "function") return
  for (const el of Array.from(root.querySelectorAll(CHATGPT_NESTED_THEME_SELECTOR))) {
    syncNestedThemeAttribute(el, mode)
  }
}

/**
 * ChatGPT App-Shell 会在每条 AI 回复外层的 DIL 容器（如 <div data-theme="dark">）上
 * 独立声明 data-theme，站点样式会在该节点重新计算 --app-color-text-foreground 与 --color-text-prose。
 * Ophel 切换主题后，ChatGPT 内存态仍可能按旧主题挂载新回复或回写该属性；
 * 这里以 html[data-theme] 为单一真相源，仅在新增节点或 data-theme 变更时增量对齐。
 */
const ensureChatGPTNestedThemeObserver = (): void => {
  const body = document.body
  const root = document.documentElement
  if (!body || !root || typeof MutationObserver !== "function") return
  if (nestedThemeObserver && observedNestedThemeBody === body) return

  nestedThemeObserver?.disconnect()
  observedNestedThemeBody = body
  nestedThemeObserver = new MutationObserver((records) => {
    const rootMode = document.documentElement.getAttribute("data-theme")
    if (rootMode !== "light" && rootMode !== "dark") return

    let syncedWholeBody = false
    const isDotsRoute = isChatGPTDotsPath()
    for (const record of records) {
      if (record.type === "attributes") {
        if (record.target === document.documentElement) {
          if (!syncedWholeBody && document.body) {
            syncedWholeBody = true
            syncNestedThemeSubtree(document.body, rootMode)
            lastSyncedNestedThemeMode = rootMode
          }
          continue
        }
        if ((record.target as Node | null)?.nodeType === 1) {
          syncNestedThemeAttribute(record.target as Element, rootMode)
        }
        continue
      }

      if (record.type === "childList" && record.addedNodes.length > 0) {
        for (const node of Array.from(record.addedNodes)) {
          if (node.nodeType === 1) {
            const el = node as Element
            syncNestedThemeSubtree(el, rootMode)
            syncChatGPTDotsThemeScopeForAddedNode(el, isDotsRoute)
          }
        }
      }
    }
  })

  nestedThemeObserver.observe(root, {
    attributes: true,
    attributeFilter: ["data-theme"],
  })
  nestedThemeObserver.observe(body, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ["data-theme"],
  })
}

export const disconnectChatGPTNestedThemeObserver = (): void => {
  nestedThemeObserver?.disconnect()
  nestedThemeObserver = null
  observedNestedThemeBody = null
  cachedDotsMessagingRoot = null
  // 非主题过渡窗口的显式停用（如进入 hiddenPaths / 切换适配器 / 销毁）必须清空已同步标记，
  // 确保后续 resumeChatGPTNestedThemeObserver 时重新对齐停用期间挂载的过期 data-theme 节点。
  if (!isThemeTransitionActive()) {
    lastSyncedNestedThemeMode = null
  }
}

/** 幂等预注入主题开关补丁样式，避免首次点击切主题时在 ViewTransition 回调内同步解析插表。 */
export const ensureChatGPTThemeToggleStyle = (): void => {
  if (typeof document === "undefined" || !document.head) return
  if (document.getElementById(CHATGPT_THEME_TOGGLE_STYLE_ID)) return
  const style = document.createElement("style")
  style.id = CHATGPT_THEME_TOGGLE_STYLE_ID
  style.textContent = getChatgptThemeToggleCss()
  document.head.appendChild(style)
}

/** 若本页曾由 Ophel 切换过主题，恢复内层节点监听并仅在模式漂移时对齐子树，消除尾帧重复全树扫描。 */
export const resumeChatGPTNestedThemeObserver = (): void => {
  if (typeof document === "undefined" || !document.body) return
  if (isChatGPTAppShellDocument()) {
    ensureChatGPTThemeToggleStyle()
  }
  if (!chatGPTThemeToggled) return
  const rootMode = document.documentElement.getAttribute("data-theme")
  if (rootMode !== "light" && rootMode !== "dark") return
  if (lastSyncedNestedThemeMode !== rootMode) {
    syncNestedThemeSubtree(document.body, rootMode)
    lastSyncedNestedThemeMode = rootMode
  }
  ensureChatGPTNestedThemeObserver()
}

/** 手动切换与跟随系统共用同一条宿主页主题更新路径。 */
export const applyChatGPTThemeMode = (mode: "light" | "dark"): void => {
  const root = document.documentElement
  const appearanceAttributes = ["data-appearance-mode", "data-appearance-theme"]
  if (isChatGPTAppShellDocument()) {
    chatGPTThemeToggled = true
    ensureChatGPTThemeToggleStyle()
    syncChatGPTDotsThemeScope()
    root.setAttribute("data-theme", mode)
    for (const attribute of appearanceAttributes) {
      if (root.hasAttribute(attribute)) root.setAttribute(attribute, mode)
    }
    if (document.body) {
      syncNestedThemeSubtree(document.body, mode)
      lastSyncedNestedThemeMode = mode
      // 主题过渡窗口内延后重挂 nestedThemeObserver 至尾帧 startThemeMonitoring，避免动画期监听扰动
      if (!isThemeTransitionActive()) {
        ensureChatGPTNestedThemeObserver()
      }
    }
  }

  // 保留 chatgpt-theme 等宿主页类名，同时兼容旧版 class 主题和新版的 class 读回。
  root.classList.remove("light", "dark")
  root.classList.add(mode)
}
