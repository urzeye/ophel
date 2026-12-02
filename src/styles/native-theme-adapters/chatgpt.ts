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
html[data-theme="dark"] [data-theme="dark"]:not(plasmo-csui):not(#ophel-userscript-root) {
  --theme-variant: dark;
  --lightningcss-light: ;
  --lightningcss-dark: initial;
  color-scheme: dark;
}
html[data-theme="light"],
html[data-theme="light"] [data-theme="light"]:not(plasmo-csui):not(#ophel-userscript-root) {
  --theme-variant: light;
  --lightningcss-light: initial;
  --lightningcss-dark: ;
  color-scheme: light;
}
`

export const chatgptThemeToggleCss = /*#__PURE__*/ getChatgptThemeToggleCss()

const CHATGPT_NESTED_THEME_SELECTOR = '[data-theme="light"], [data-theme="dark"]'
const OPHEL_OWNED_THEME_SELECTOR = ".gh-usage-monitor-root, .gh-export-document"

let nestedThemeObserver: MutationObserver | null = null
let observedNestedThemeBody: Element | null = null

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
    for (const record of records) {
      if (record.type === "attributes") {
        if (record.target === document.documentElement) {
          if (!syncedWholeBody && document.body) {
            syncedWholeBody = true
            syncNestedThemeSubtree(document.body, rootMode)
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
            syncNestedThemeSubtree(node as Element, rootMode)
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
}

/** 若本页曾由 Ophel 注入过主题开关补丁（如从隐藏路径恢复），重新对齐内层节点并恢复监听。 */
export const resumeChatGPTNestedThemeObserver = (): void => {
  if (typeof document === "undefined" || !document.body) return
  if (!document.getElementById(CHATGPT_THEME_TOGGLE_STYLE_ID)) return
  const rootMode = document.documentElement.getAttribute("data-theme")
  if (rootMode !== "light" && rootMode !== "dark") return
  syncNestedThemeSubtree(document.body, rootMode)
  ensureChatGPTNestedThemeObserver()
}

/** 幂等注入主题开关补丁样式。 */
const ensureChatGPTThemeToggleStyle = (): void => {
  if (document.getElementById(CHATGPT_THEME_TOGGLE_STYLE_ID)) return
  const style = document.createElement("style")
  style.id = CHATGPT_THEME_TOGGLE_STYLE_ID
  style.textContent = getChatgptThemeToggleCss()
  document.head.appendChild(style)
}

/** 手动切换与跟随系统共用同一条宿主页主题更新路径。 */
export const applyChatGPTThemeMode = (mode: "light" | "dark"): void => {
  const root = document.documentElement
  const appearanceAttributes = ["data-appearance-mode", "data-appearance-theme"]
  if (
    root.hasAttribute("data-theme") ||
    appearanceAttributes.some((key) => root.hasAttribute(key))
  ) {
    ensureChatGPTThemeToggleStyle()
    root.setAttribute("data-theme", mode)
    for (const attribute of appearanceAttributes) {
      if (root.hasAttribute(attribute)) root.setAttribute(attribute, mode)
    }
    if (document.body) {
      syncNestedThemeSubtree(document.body, mode)
      ensureChatGPTNestedThemeObserver()
    }
  }

  // 保留 chatgpt-theme 等宿主页类名，同时兼容旧版 class 主题和新版的 class 读回。
  root.classList.remove("light", "dark")
  root.classList.add(mode)
}
