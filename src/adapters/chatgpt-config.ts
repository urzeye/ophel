import { SITE_IDS } from "~constants/defaults"

import type {
  ExportConfig,
  ModelSwitcherConfig,
  NetworkMonitorConfig,
  WidthSelectorConfig,
  ZenModeConfig,
} from "./base"
import type {
  BuiltinSiteConfig,
  SitePackConversationConfig,
  SitePackGeneratingConfig,
  SitePackInputConfig,
  SitePackSelectors,
  SitePrivateSelectors,
} from "./declarative"
import { BUILTIN_FEATURE_CAPABILITIES } from "./feature-capabilities"

interface ChatGPTSiteSelectors extends SitePackSelectors {
  textarea: string[]
  submitButton: string[]
  responseContainer: string
  chatContent: string[]
  userQuery: string
  assistantResponse: string
  stopButton: string[]
  scrollContainer: string[]
  sidebarScrollContainer: string
}

type ChatGPTPrivateSelectors = SitePrivateSelectors & {
  nativeQuotePopover: string[]
  conversationTitleFallback: string[]
  conversationActionButton: string
  conversationActionIndicator: string
  conversationMenu: string
  conversationMenuItem: string
  dotsMessageContainer: string
  dotsMessageText: string
  dotsUserMessageActions: string
  dotsSidebarActiveItem: string
  dotsProfileTitle: string
  validTextarea: string
  userQueryText: string
  srOnly: string
  srOnlyFallback: string
  assistantMarkdown: string
  exportCleanup: string
  exportTurnContainer: string
  exportMountedMessage: string
  exportImageContainer: string
  exportFileTile: string
  exportFileLabel: string
  exportFileName: string
  deepResearchIframe: string
  markdownFixerParagraph: string
  userQueryWidthRoot: string
  panelScope: string
  panelObstacle: string[]
  panelThreadContentWidth: string
  panelThreadLegacyWidth: string
  panelComposerFormWidth: string
  modelMenu: string
  modelMenuItem: string
  modelMessageSlug: string
  modelNameContainer: string
  modelSelectedIndicator: string
  modelSelectorName: string
}

export interface ChatGPTSiteConfig extends BuiltinSiteConfig {
  selectors: ChatGPTSiteSelectors
  input: SitePackInputConfig
  conversation: SitePackConversationConfig
  generating: SitePackGeneratingConfig
  networkMonitor: NetworkMonitorConfig
  modelSwitcher: Omit<ModelSwitcherConfig, "targetModelKeyword">
  export: ExportConfig
  widthSelectors: WidthSelectorConfig[]
  zenMode: ZenModeConfig
  cleanMode: ZenModeConfig
  mermaidSupport: NonNullable<BuiltinSiteConfig["mermaidSupport"]>
  quickQuote: NonNullable<BuiltinSiteConfig["quickQuote"]>
  supportsHostThemeSync: boolean
  sitePrivateSelectors: ChatGPTPrivateSelectors
}

/** 内置修复修改默认配置时必须递增，使旧缓存 patch 自动失效。 */
export const CHATGPT_CONFIG_VERSION = 14

export const CHATGPT_NEW_UX_SCOPE =
  'main[data-app-shell-main-surface]:has([data-app-action-timeline-scroll], [data-thread-user-message-navigation-content="true"], [data-role="messages-scroll"])'
export const CHATGPT_HOME_COMPOSER_SELECTOR =
  'form[data-composer-placement="home"]:is([data-chatgpt-composer], [data-thread-find-composer="true"])'
export const CHATGPT_HOME_UX_SCOPE = `main[data-app-shell-main-surface]:has(${CHATGPT_HOME_COMPOSER_SELECTOR})`
export const CHATGPT_PAGE_WIDTH_SCOPE = `:is(${CHATGPT_NEW_UX_SCOPE}, ${CHATGPT_HOME_UX_SCOPE})`
// Normalize local width owners so nested rows and margins stay aligned.
export const CHATGPT_NEW_UX_WIDTH_SELECTORS: Omit<WidthSelectorConfig, "transformValue">[] = [
  {
    selector: `${CHATGPT_PAGE_WIDTH_SCOPE} [class*="--thread-content-responsive-max-width:"]`,
    property: "max-width",
    value: "none",
    extraCss:
      "--thread-content-responsive-max-width: 100% !important; width: 100% !important; min-width: 0 !important; margin-left: 0 !important; margin-right: 0 !important;",
    noCenter: true,
  },
  {
    selector: `${CHATGPT_PAGE_WIDTH_SCOPE} [class*="thread-content-max-width"]:not([class*="--thread-body-max-width:"])`,
    property: "max-width",
    value: "100%",
    extraCss:
      "--thread-content-max-width: 100% !important; width: 100% !important; min-width: 0 !important; margin-left: 0 !important; margin-right: 0 !important;",
    noCenter: true,
  },
  {
    selector: `${CHATGPT_PAGE_WIDTH_SCOPE} [class*="--thread-body-max-width:"]`,
    property: "max-width",
    extraCss:
      "--thread-content-max-width: 100% !important; --thread-body-max-width: 100% !important; width: 100% !important; min-width: 0 !important;",
  },
  {
    // Project homes have no body-width owner; constrain only the content owner containing the composer.
    selector: `${CHATGPT_HOME_UX_SCOPE} [data-chatgpt-project-conversation-drop-target] [class~="max-w-[var(--thread-content-max-width)]"]:has(${CHATGPT_HOME_COMPOSER_SELECTOR})`,
    property: "max-width",
    extraCss:
      "width: 100% !important; min-width: 0 !important; margin-left: auto !important; margin-right: auto !important;",
  },
]

// ChatGPT DIL 表格用继承的 --thread-content-max-width 计算表格宽度（min(100cqw, var(...))）。
// 宽度规则把容器上的该变量改成 100% 后会把表格拉满 container query 容器（issue #1037）。
// 这里把表格组件上的变量钉回目标内容列宽：px 目标（面板避让）原样使用；
// % 目标（页面宽度）换算成 cqw，等价于内容列相对 container 的百分比，避免百分比
// 在表格包含块上形成循环依赖。
export const CHATGPT_DIL_TABLE_WIDTH_SELECTOR: WidthSelectorConfig = {
  selector: `${CHATGPT_PAGE_WIDTH_SCOPE} [data-d-component="table"][data-d-column-sizing="auto"]`,
  property: "--thread-content-max-width",
  transformValue: (value) => value.replace(/%$/, "cqw"),
  noCenter: true,
}

const createChatGPTConfig = (): ChatGPTSiteConfig => {
  // 消息单元选择器：
  // [LEGACY-CHATGPT-V1] / [CHATGPT-APP-SHELL]: [data-message-author-role="user|assistant"]，待全量后清理
  // [CHATGPT-TURN-KEY]: 新结构无 author-role，改用 data-content-search-unit-key="<turn>:<idx>:<role>"
  // [CHATGPT-DOTS]: /dots/<id>（Orbit/Calpico 消息流）用 article.message-row 区分 .self 与 Dot 消息
  const dotsMessageContainer = '.messaging-root [data-role="messages-scroll"]'
  const dotsMessageText = ".message-text"
  const dotsUserMessage =
    '.messaging-root article.message-row.self:not(.assistant):not([data-dot-message="true"])[data-message-id] .message-body'
  const dotsAssistantMessage =
    '.messaging-root article.message-row:is([data-dot-message="true"], .assistant, :not(.self))[data-message-id] .message-body'
  const userMessage = [
    '[data-message-author-role="user"]',
    '[data-content-search-unit-key$=":user"]',
    dotsUserMessage,
  ].join(", ")
  const assistantMessage = [
    '[data-message-author-role="assistant"]',
    '[data-content-search-unit-key$=":assistant"]',
    dotsAssistantMessage,
  ].join(", ")
  const userQueryText = ".whitespace-pre-wrap"
  const srOnly = ".sr-only"
  // 侧边栏对话项选择器（App-Shell 架构，以带 conversation-key / pinned-key 的 div 渲染）
  const conversationItem = [
    "div[data-sidebar-chatgpt-conversation-key]",
    "div[data-pinned-content-tab-drop-key]",
  ].join(", ")
  const stopButton = [
    // App-Shell 停止生成按钮
    'form[data-chatgpt-composer] button[aria-label*="Stop"]',
    'form[data-chatgpt-composer] button[aria-label*="停止"]',
    'form[data-thread-find-composer="true"] button[aria-label*="Stop"]',
    'form[data-thread-find-composer="true"] button[aria-label*="停止"]',
    // Dots 底部 composer 停止按钮
    '[data-codex-composer-root] button[aria-label*="Stop"]',
    '[data-codex-composer-root] button[aria-label*="停止"]',
  ]
  const modelSelectorButton = [
    // App-Shell 模型切换/推理强度菜单按钮
    'button[data-composer-navigation-target="reasoning"][aria-haspopup="menu"]',
    'button[data-codex-intelligence-trigger="true"][aria-haspopup="menu"]',
    'button[aria-label*="模型"][aria-haspopup="menu"]',
    'button[aria-label*="Model" i][aria-haspopup="menu"]',
  ]
  const modelMenu = '[data-radix-popper-content-wrapper] [role="menu"][data-radix-menu-content]'
  const deepResearchIframe =
    'iframe[title="internal://deep-research"], iframe[src*="connector_openai_deep_research"]'

  return {
    capabilities: [...BUILTIN_FEATURE_CAPABILITIES[SITE_IDS.CHATGPT]],
    // 新版 App-Shell 切换对话可能只是 surface 显隐切换、没有 childList 变更，
    // MutationObserver 链路不保证触发；开启周期性保底刷新让大纲收敛到当前对话。
    // apiFirstExport：会话页可走 conversations 接口导出全量历史，
    // 不依赖 DOM 历史预加载（运行时收窄见 canSkipExportHistoryPreload）。
    // virtualOutlineFill：新版长对话采用虚拟窗口 + 服务端分页，大纲由 API 回填离屏条目，
    // 需在跳转落定后即时刷新并启用虚拟列表高亮与锚点恢复路径（同时保留默认 historyLazyLoad=true）。
    traits: { periodicOutlineRefresh: true, apiFirstExport: true, virtualOutlineFill: true },
    selectors: {
      textarea: [
        'div[data-composer-markdown][contenteditable="true"]',
        'div.ProseMirror[contenteditable="true"]',
        '[contenteditable="true"]',
      ],
      submitButton: [
        // App-Shell 表单发送按钮
        'form[data-chatgpt-composer] button[aria-label*="发送"]',
        'form[data-chatgpt-composer] button[aria-label*="Send"]',
        'form[data-thread-find-composer="true"] button[aria-label*="发送"]',
        'form[data-thread-find-composer="true"] button[aria-label*="Send"]',
        "form[data-chatgpt-composer] button.bg-composer-primary",
        // Dots 底部 composer 发送按钮
        '[data-codex-composer-root] button[aria-label*="发送"]',
        '[data-codex-composer-root] button[aria-label*="Send"]',
        "[data-codex-composer-root] button.bg-composer-primary",
      ],
      responseContainer: [
        "main[data-app-shell-main-surface]",
        'div[data-app-shell-main-content-layout] [role="main"]',
        'div[role="main"]',
      ].join(", "),
      chatContent: [assistantMessage, userMessage, ".markdown"],
      userQuery: userMessage,
      assistantResponse: assistantMessage,
      stopButton: [...stopButton],
      scrollContainer: [
        // 会话滚动容器优先，避免被外层非滚动节点抢先匹配
        ".thread-scroll-container[data-app-action-timeline-scroll]",
        "div[data-app-action-timeline-scroll]",
        'div[role="main"][class*="overflow-y-auto"]',
        'div[data-app-shell-main-content-layout] [role="main"]',
        // Dots 对话滚动容器
        dotsMessageContainer,
      ],
      sidebarScrollContainer: "div[data-app-action-sidebar-scroll]",
    },
    input: { mode: "contenteditable", submitKey: "Enter" },
    conversation: {
      itemSelector: conversationItem,
      idFrom: {
        attr: "href",
        regex: "(?:^|/)c/([a-z0-9-]+)(?:[/?#]|$)",
      },
      titleSelector: ".truncate [dir='auto']",
      urlTemplate: "/c/{id}",
      activeMatch: '[data-app-action-sidebar-thread-selected="true"], [aria-current="page"]',
      shadow: false,
    },
    generating: {
      existsSelectors: [
        ...stopButton,
        '.messaging-root .typing-indicator[data-visible="true"]',
        '.messaging-root .working-indicator[data-visible="true"]',
      ],
    },
    networkMonitor: {
      urlPatterns: ["backend-api/f/conversation"],
      urlPathEndsWith: ["backend-api/f/conversation"],
      silenceThreshold: 3000,
      requestBodyRules: [
        {
          type: "json-field-exists",
          field: "thinking_effort",
          metadata: {
            domCompletionRequired: true,
          },
        },
      ],
    },
    modelSwitcher: {
      selectorButtonSelectors: [...modelSelectorButton],
      menuItemSelector:
        '[data-radix-collection-item][data-testid^="model-switcher-"], [role="menuitemradio"][data-testid^="model-switcher-"], [role="menuitem"][data-testid^="model-switcher-"]',
      checkInterval: 1000,
      maxAttempts: 15,
      menuRenderDelay: 500,
    },
    export: {
      userQuerySelector: userMessage,
      assistantResponseSelector: assistantMessage,
      // [CHATGPT-APP-SHELL]: conversation-turn-N；[CHATGPT-TURN-KEY]: div[data-turn-key]；[CHATGPT-DOTS]: article.message-row[data-message-id]
      turnSelector:
        '[data-testid^="conversation-turn"], [data-turn-key], .messaging-root article.message-row[data-message-id]',
      useShadowDOM: false,
    },
    widthSelectors: [
      // 只修改对话/输入区；设置页也复用了 thread 宽度变量，不能全局匹配。
      ...CHATGPT_NEW_UX_WIDTH_SELECTORS,
      CHATGPT_DIL_TABLE_WIDTH_SELECTOR,
    ],
    zenMode: {
      hide: [
        // App-Shell 侧栏容器（含内部调整宽度分隔条；不要用外层 app-shell 根 frame，否则整页会消失）
        "aside.app-shell-left-panel",
      ],
    },
    cleanMode: {
      preserveFlow: [
        'main[data-app-shell-main-surface] div.text-codex-description[data-markdown-copy="exclude"]',
      ],
      hide: [
        'div.border-token-border-default.border-t.py-4.text-sm:has(button[aria-label="Ad options"]):has([role="link"][tabindex="0"])',
      ],
    },
    mermaidSupport: "native",
    quickQuote: "native",
    supportsHostThemeSync: true,
    sitePrivateSelectors: {
      nativeQuotePopover: [
        'div[aria-live="polite"].start-0.top-0.select-none.absolute',
        'div[style*="transform: translate3d"] .shadow-long',
        "button.btn-secondary.rounded-none.border-none",
      ],
      conversationTitleFallback: [
        '[data-marquee-content="true"] [dir="auto"]',
        ".truncate span",
        ".truncate",
        "span",
      ],
      conversationActionButton: [
        'button[aria-label="聊天操作"]',
        'button[aria-label*="Chat options" i]',
        'button[aria-haspopup="menu"]',
        'button[aria-label*="More" i]',
        'button[aria-label*="更多"]',
        'button[data-testid*="menu"]',
      ].join(", "),
      conversationActionIndicator:
        'button[aria-label="聊天操作"], button[aria-label*="Chat options" i], button[aria-haspopup="menu"]',
      conversationMenu: '[role="menu"]',
      conversationMenuItem: '[role="menuitem"], [data-radix-collection-item][role="menuitem"]',
      dotsMessageContainer,
      dotsMessageText,
      dotsUserMessageActions: ".message-inline-actions",
      dotsSidebarActiveItem:
        'button[data-sidebar-destination^="builtin:orbit:"][aria-current="page"]',
      dotsProfileTitle: "[data-orbit-profile-trigger] ~ div .truncate",
      validTextarea:
        'div[data-composer-markdown][contenteditable="true"], div.ProseMirror[contenteditable="true"], [contenteditable="true"]',
      userQueryText,
      srOnly,
      srOnlyFallback: "[class*='sr-only']",
      // [CHATGPT-TURN-KEY]: 新结构助手正文容器为 [data-markdown-text-style="assistant-message"]（MarkdownRoot）
      assistantMarkdown:
        '.markdown, .prose, [class*="prose"], [data-markdown-text-style="assistant-message"]',
      exportCleanup: `${srOnly}, [data-markdown-copy="exclude"], button, [role="button"], svg, [aria-hidden="true"]`,
      exportTurnContainer:
        'section[data-turn], [data-testid^="conversation-turn"], [data-turn-id-container], [data-turn-key], .messaging-root article.message-row[data-message-id]',
      // [CHATGPT-TURN-KEY]: 新结构无 author-role，挂载态消息单元为 [data-content-search-unit-key]
      exportMountedMessage: "[data-message-author-role], [data-content-search-unit-key]",
      exportImageContainer: '[class*="imagegen-image"], [data-testid*="image-gen"]',
      exportFileTile: '[role="group"][aria-label], [class*="file-tile"]',
      exportFileLabel: "[aria-label]",
      exportFileName: ".truncate.font-semibold",
      deepResearchIframe,
      markdownFixerParagraph: [
        '[data-message-author-role="assistant"] p',
        '[data-content-search-unit-key$=":assistant"] p',
        `${dotsAssistantMessage} ${dotsMessageText} p`,
      ].join(", "),
      userQueryWidthRoot: ":root",
      panelScope: "main[data-app-shell-main-surface], main",
      panelObstacle: [deepResearchIframe],
      panelThreadContentWidth: `${CHATGPT_NEW_UX_SCOPE} [class*="--thread-content-max-width:"]`,
      panelThreadLegacyWidth: `${CHATGPT_NEW_UX_SCOPE} [class*="--thread-body-max-width:"]`,
      panelComposerFormWidth: 'form[data-chatgpt-composer], form[data-thread-find-composer="true"]',
      modelMenu,
      modelMenuItem: `${modelMenu} [data-testid^="model-switcher-"]`,
      modelMessageSlug: "[data-message-model-slug]",
      modelNameContainer: ".min-w-0",
      modelSelectedIndicator: ".trailing svg, .trailing use",
      modelSelectorName: "span.truncate, span[class*='truncate']",
    },
  }
}

export const CHATGPT_CONFIG = createChatGPTConfig()
