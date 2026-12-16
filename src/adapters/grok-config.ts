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

interface GrokSiteSelectors extends SitePackSelectors {
  textarea: string[]
  submitButton: string[]
  responseContainer: string
  chatContent: string[]
  userQuery: string
  assistantResponse: string
  stopButton: string[]
}

type GrokPrivateSelectors = SitePrivateSelectors & {
  nativeQuotePopover: string[]
  sidebarScrollContainer: string
  mainScrollContainer: string
  fallbackScrollContainers: string
  viewAllButton: string
  cmdkList: string
  cmdkItem: string
  sidebarMenuButton: string
  sidebarMenuItem: string
  actionDialog: string
  cmdkRoot: string
  actionIconNodes: string
  conversationTitle: string
  messageBubble: string
  userMessageActions: string
  userQueryNoise: string
  responseMarkdown: string
  responseRoot: string
  exportDecoration: string
  attachmentCardCandidates: string
  inlineCodeSpan: string
  modelName: string
  appLayoutScope: string
  panelAvoidanceScope: string
  chatSafeArea: string
  newChatLogoSafeArea: string
  inputSafeArea: string
  canvasSafeArea: string
}

export interface GrokSiteConfig extends BuiltinSiteConfig {
  selectors: GrokSiteSelectors
  input: SitePackInputConfig
  conversation: SitePackConversationConfig
  generating: SitePackGeneratingConfig
  networkMonitor: NetworkMonitorConfig
  modelSwitcher: Omit<ModelSwitcherConfig, "targetModelKeyword">
  export: ExportConfig
  widthSelectors: Omit<WidthSelectorConfig, "transformValue">[]
  zenMode: ZenModeConfig
  quickQuote: NonNullable<BuiltinSiteConfig["quickQuote"]>
  sitePrivateSelectors: GrokPrivateSelectors
}

/** 内置修复修改默认配置时必须递增，使旧缓存 patch 自动失效。 */
export const GROK_CONFIG_VERSION = 10

const createGrokConfig = (): GrokSiteConfig => {
  const sidebarScrollContainer = '#app-sidebar [data-slot="sidebar-scrollport"]'
  const conversationItem = 'a[href^="/c/"], a[href^="https://grok.com/c/"]'
  const cmdkItem = "[cmdk-item]"
  const messageBubble =
    '[data-message-bubble], [data-testid="user-message"], [data-testid="assistant-message"]'
  const userQuery = '[data-testid="user-message"]'
  const assistantResponse = '[data-testid="assistant-message"]'
  const responseMarkdown = ':is([data-response-markdown="true"], .response-content-markdown)'
  const stopButton = ['button[aria-label*="停止"]', 'button[aria-label*="Stop"]']
  const appLayoutScope = "#grok-app-root"
  // 现版布局主区域是 div#grok-content-area[role="main"]，通过 CSS 变量 --grok-page-max-width 控制内容与输入区宽度
  const contentAreaScope = "#grok-content-area"
  const panelAvoidanceScope = `${contentAreaScope}, [role="main"]`

  return {
    capabilities: [...BUILTIN_FEATURE_CAPABILITIES[SITE_IDS.GROK]],
    // virtualOutlineFill：长对话虚拟滚动，离屏轮次的提问与回答标题由
    // response-node / load-responses 接口回填
    // apiFirstExport：response-node / load-responses 接口可导出全量历史，
    // 不依赖 DOM 历史预加载；接口失败回退 DOM 时由导出流程补做预加载
    traits: { historyLazyLoad: false, virtualOutlineFill: true, apiFirstExport: true },
    selectors: {
      textarea: [
        ".tiptap.ProseMirror[contenteditable='true']",
        '[contenteditable="true"].ProseMirror',
        ".query-bar [contenteditable='true']",
        "form [contenteditable='true']",
      ],
      submitButton: [
        'button[type="submit"]',
        'form button[type="submit"]',
        '.query-bar button[type="submit"]',
      ],
      responseContainer: "#grok-content-area, [role='main']",
      chatContent: ['[class*="prose"]', '[dir="ltr"]'],
      userQuery,
      assistantResponse,
      stopButton,
    },
    input: { mode: "contenteditable", submitKey: "Enter" },
    conversation: {
      itemSelector: conversationItem,
      idFrom: { attr: "href", regex: "/c/([a-zA-Z0-9-]+)" },
      titleSelector: "span.flex-1, span.truncate, span",
      urlTemplate: "/c/{id}",
      activeMatch: ".bg-button-ghost-hover",
      shadow: false,
    },
    generating: {
      existsSelectors: [stopButton.join(", "), '[class*="loading"], [class*="animate-pulse"]'],
    },
    networkMonitor: {
      urlPatterns: ["/rest/app-chat/conversations/"],
      urlPathEndsWith: ["/responses"],
      silenceThreshold: 500,
    },
    modelSwitcher: {
      selectorButtonSelectors: ["#model-select-trigger"],
      menuItemSelector: '[role="menuitem"], [role="option"]',
      checkInterval: 1000,
      maxAttempts: 15,
      menuRenderDelay: 500,
    },
    export: {
      userQuerySelector: userQuery,
      assistantResponseSelector: `${assistantResponse} ${responseMarkdown}`,
      turnSelector: null,
      useShadowDOM: false,
    },
    widthSelectors: [
      { selector: contentAreaScope, property: "--grok-page-max-width", noCenter: true },
    ],
    zenMode: {
      hide: ["aside#app-sidebar"],
    },
    quickQuote: "native",
    sitePrivateSelectors: {
      nativeQuotePopover: [
        ".absolute.bg-surface-l2.p-1.rounded-full.shadow-lg",
        ".absolute.bg-surface-l2.p-1.rounded-full",
        "button svg.lucide-text-quote",
        ".absolute.bg-surface-l2.p-1.rounded-full button",
      ],
      sidebarScrollContainer,
      mainScrollContainer: '[data-testid="chat-transcript-scroller"], [class*="overflow-auto"]',
      fallbackScrollContainers: '[class*="overflow-y-auto"], [class*="overflow-auto"]',
      viewAllButton: "button.w-full.justify-start.text-xs.text-secondary.font-semibold",
      cmdkList: '[cmdk-list-sizer=""], [cmdk-list]',
      cmdkItem,
      sidebarMenuButton: '[data-sidebar="menu-button"]',
      sidebarMenuItem: '[data-sidebar="menu-item"]',
      actionDialog: '[role="dialog"]',
      cmdkRoot: "[cmdk-root]",
      actionIconNodes: "svg, path, use, [data-icon], [class*='icon'], [aria-label]",
      conversationTitle: '[data-testid="conversation-title"]',
      messageBubble,
      userMessageActions: '[data-testid="user-message-actions"]',
      // 新版用户消息里的非正文节点：屏读说话人标题（h2 "You"）与空的签名 span，
      // 提取用户问题文本/导出前剔除，避免大纲出现 "You" 前缀
      userQueryNoise: 'h2[data-no-copy="true"], span[data-signature]',
      responseMarkdown,
      responseRoot: '[id^="response-"]',
      exportDecoration: 'button, [role="button"], svg, [aria-hidden="true"]',
      attachmentCardCandidates:
        'a[href], [role="group"], [aria-label], [title], [class*="file"], [class*="attachment"]',
      inlineCodeSpan: "span.rounded-sm.font-mono, span.rounded-sm.\\!font-mono",
      modelName: ".font-semibold",
      appLayoutScope,
      panelAvoidanceScope,
      chatSafeArea: '[data-testid="chat-transcript-scroller"]',
      newChatLogoSafeArea: `${contentAreaScope} .flex.flex-col.items-center.justify-center.w-full.max-w-breakout:has(svg[variant="hero"])`,
      inputSafeArea: `${contentAreaScope} div:has([data-testid="chat-transcript-scroller"]) + div:has(form[data-composer]), ${contentAreaScope} .absolute.inset-x-0.bottom-0.mx-auto.max-w-breakout`,
      canvasSafeArea: `${appLayoutScope} aside:has(iframe.w-full.flex-1)`,
    },
  }
}

export const GROK_CONFIG = createGrokConfig()
