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

interface ClaudeSiteSelectors extends SitePackSelectors {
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

type ClaudePrivateSelectors = SitePrivateSelectors & {
  nativeQuotePopover: string[]
  validTextarea: string
  sidebarScrollFallback: string
  conversationGroup: string
  conversationGroupHeading: string
  conversationGroupList: string
  conversationPinnedList: string
  conversationActionButton: string
  conversationMenu: string
  conversationMenuItem: string
  conversationMenuItemFallback: string
  conversationDialog: string
  documentRoot: string
  hiddenAncestor: string
  responseMarkdown: string
  documentViewer: string
  documentPanelTitle: string
  documentBackButton: string
  documentContentTitle: string
  artifactCell: string
  artifactMetadata: string
  artifactTitle: string
  artifactContainer: string
  artifactViewButton: string
  virtualSizer: string
  virtualRow: string
  virtualArticle: string
  outlineIgnoredHeading: string
  srOnly: string
  userQueryText: string
  userMessageBubble: string
  userMessageBoundary: string
  userFileThumbnail: string
  thoughtToggle: string
  thoughtStatus: string
  layoutScope: string
  panelScope: string
  panelObstacle: string
  panelScrollSafeArea: string
  panelNewChatSafeArea: string
  panelCanvasScope: string
  panelFilePreviewScope: string
  userQueryWidth: string
}

export interface ClaudeSiteConfig extends BuiltinSiteConfig {
  selectors: ClaudeSiteSelectors
  input: SitePackInputConfig
  conversation: SitePackConversationConfig
  generating: SitePackGeneratingConfig
  networkMonitor: NetworkMonitorConfig
  modelSwitcher: Omit<ModelSwitcherConfig, "targetModelKeyword">
  export: ExportConfig
  widthSelectors: Omit<WidthSelectorConfig, "transformValue">[]
  zenMode: ZenModeConfig
  cleanMode: ZenModeConfig
  mermaidSupport: NonNullable<BuiltinSiteConfig["mermaidSupport"]>
  quickQuote: NonNullable<BuiltinSiteConfig["quickQuote"]>
  supportsHostThemeSync: boolean
  sitePrivateSelectors: ClaudePrivateSelectors
}

/** 内置修复修改默认配置时必须递增，使旧缓存 patch 自动失效。 */
export const CLAUDE_CONFIG_VERSION = 10

const createClaudeConfig = (): ClaudeSiteConfig => {
  // dframe 布局中侧栏列表容器是 div#frame-peek-popover（不再是 nav），
  // 用标签无关的 [data-testid="sidebar"] 同时覆盖新旧两代结构
  const conversationItem = '[data-testid="sidebar"] a[href*="/chat/"]'
  const userQuery = '[data-testid="user-message"]'
  const assistantResponse = ':is([data-testid="assistant-message"], .font-claude-response)'
  const documentRoot = "#wiggle-file-content"
  const responseMarkdown = ".standard-markdown, .progressive-markdown"
  const artifactCell = ".artifact-block-cell"
  const userFileThumbnail = '[data-testid="file-thumbnail"]'
  const thoughtToggle = "button[aria-expanded]"
  const thoughtStatus =
    ':is([data-cds="TurnStatus"] > [data-cds-row-title], span[role="status"][aria-live="polite"])'
  const stopButton = ['button[aria-label="Stop response"]']
  // Hub 布局同时存在 #page[data-shows="banners"] 内的占位 main[data-perf-region="main"] 与
  // 实际聊天列 main#main-content；排除横幅外壳，同时兼容 dframe 与旧版主容器。
  const layoutScope =
    ':is(main[data-perf-region="main"]:not([data-shows="banners"] *), #main-content)'
  // Hub 布局下 #main-content 直接包含 > [data-autoscroll-container="true"]；
  // 合并 chat-header/page-header 并去掉冗余子选择器，保持 panelScope <= 500 字符校验上限。
  const chatColumnScope = [
    '#main-content:has(> [data-autoscroll-container="true"])',
    `${layoutScope} :is(div:has(> [data-testid="chat-header"], > [data-testid="page-header"]):has([data-autoscroll-container="true"]), [data-testid="chat-column-body"]:has(> [data-autoscroll-container="true"]))`,
  ].join(", ")
  const panelScope = [
    chatColumnScope,
    `${layoutScope}:not(:has([data-autoscroll-container="true"]))`,
  ].join(", ")
  // 右侧面板打开态：Hub 布局抽屉挂在 [data-stage="true"] > [data-drawer-pane] 下，
  // dframe/旧版使用 chat-side-pane、skill 文件查看器或 div.contents；打开时给整行加右 padding。
  const panelRowRightPaneOpen = [
    '[data-skill-file-viewer="true"]',
    "> div.contents > div:not([inert])",
  ].join(", ")
  const panelCanvasScope = [
    '[data-stage="true"]:has(> [data-drawer-pane] > div:not([hidden], [inert], [aria-hidden="true"]))',
    `${layoutScope} :is([data-testid="chat-stale-nav-frame"], [data-testid="chat-stale-nav-inert"]) > div > div:not([aria-hidden="true"])` +
      `:is(:has(> [data-testid="chat-side-pane"]:not([inert], [aria-hidden="true"])), :not(:has(> [data-testid="chat-side-pane"])):has(${panelRowRightPaneOpen}))`,
  ].join(", ")
  // 文档/文件预览面板（打开时头部带 close-file-preview 关闭按钮）打开后 Artifacts
  // 侧栏会被藏在视口右侧，整行左移会把它带回来，所以只给预览面板自身加右 padding。
  const panelFilePreviewScope = ["chat-stale-nav-frame", "chat-stale-nav-inert"]
    .map(
      (host) =>
        `${layoutScope} [data-testid="${host}"] > div > div > div:has([data-testid="close-file-preview"])`,
    )
    .join(", ")
  const panelObstacle = [
    documentRoot,
    '[data-testid="artifact-panel"]',
    '[data-testid="artifact-sidebar"]',
  ].join(", ")

  return {
    capabilities: [...BUILTIN_FEATURE_CAPABILITIES[SITE_IDS.CLAUDE]],
    // virtualOutlineFill：长对话虚拟滚动，离屏标题由会话接口回填
    // apiFirstExport：会话接口可导出全量历史，不依赖 DOM 历史预加载；
    // 接口失败时的 DOM 回退会自行全量扫屏（收集不全直接抛错），无需补预加载
    traits: { historyLazyLoad: false, virtualOutlineFill: true, apiFirstExport: true },
    selectors: {
      textarea: ['[contenteditable="true"]', ".ProseMirror", 'div[role="textbox"]'],
      submitButton: [
        'button[data-testid="chat-input-send"]',
        'button[aria-label="Send Message"]',
        'button[aria-label="Send message"]',
        'button[data-testid="send-button"]',
        'button[aria-label="Send"]',
      ],
      responseContainer: assistantResponse,
      chatContent: [`div${userQuery}`, `div${assistantResponse}`],
      userQuery,
      assistantResponse,
      stopButton: [...stopButton],
      scrollContainer: [
        '[data-autoscroll-container="true"]',
        `${layoutScope} .overflow-y-scroll`,
        "#root .overflow-y-auto.overflow-x-hidden",
      ],
      sidebarScrollContainer: '[data-testid="sidebar"], nav',
    },
    input: { mode: "contenteditable", submitKey: "Enter" },
    conversation: {
      itemSelector: conversationItem,
      idFrom: { attr: "href", regex: "/chat/([a-f0-9-]+)" },
      // Hub 布局侧栏链接内直接放裸 <span dir="auto">，保留 dframe 与旧版选择器优先兼容
      titleSelector:
        ".dframe-fade-label, span.truncate, span[dir], span:not([aria-hidden='true']):not([data-cds='Icon'])",
      urlTemplate: "/chat/{id}",
      shadow: false,
    },
    generating: {
      existsSelectors: [
        ...stopButton,
        '[data-is-streaming="true"]',
        '[class*="streaming"], [class*="typing"]',
      ],
    },
    networkMonitor: {
      urlPatterns: ["/api/"],
      urlPathEndsWith: ["/completion"],
      silenceThreshold: 500,
    },
    modelSwitcher: {
      selectorButtonSelectors: ['button[data-testid="model-selector-dropdown"]'],
      menuItemSelector: '[role="menuitem"], [role="menuitemradio"]',
      checkInterval: 1000,
      maxAttempts: 20,
      subMenuSelector: '[aria-haspopup="menu"]',
      subMenuTriggers: ["more models", "更多模型"],
    },
    export: {
      userQuerySelector: userQuery,
      assistantResponseSelector: assistantResponse,
      turnSelector: null,
      useShadowDOM: false,
    },
    widthSelectors: [
      {
        // Hub 布局：正文与输入框均由 --transcript-width（默认 48rem）控制；
        // 直接写入容器自定义属性，保留容器相对百分比并与智能避让的 px 覆盖自然衔接
        selector: '#main-content[data-testid="chat-column"]',
        property: "--transcript-width",
        noCenter: true,
      },
      {
        // Hub 布局的 .shell-turn 与内层 article[data-transcript-row="true"] 同时读取
        // --transcript-width，百分比模式下需将内层固定为 100%，避免二次叠加缩放
        selector: '#main-content[data-testid="chat-column"] article[data-transcript-row="true"]',
        property: "max-width",
        value: "100%",
        noCenter: true,
      },
      {
        // #dock 是 [data-autoscroll-container] 的直接子节点，缺少 [data-turns] 的左右 var(--rim) 内边距；
        // 百分比模式下由 claude.ts 扣除 2 * var(--rim)，保证输入框与正文 0px 对齐
        selector:
          '#main-content[data-testid="chat-column"] > [data-autoscroll-container="true"] > #dock',
        property: "--transcript-width",
        noCenter: true,
      },
      {
        // dframe 布局新增的最外层宽度约束（max-w-[50.5rem]），
        // transcript 与输入框都在其内部，必须一起放宽
        selector: `${layoutScope} [data-testid="chat-column"]`,
        property: "max-width",
        extraCss: "width: 100% !important; min-width: 0 !important;",
      },
      {
        selector: `${layoutScope} .max-w-screen-md`,
        property: "max-width",
        extraCss: "width: 100% !important; min-width: 0 !important;",
      },
      {
        selector: `${layoutScope} .max-w-3xl`,
        property: "max-width",
        extraCss: "width: 100% !important; min-width: 0 !important;",
      },
      {
        selector: `${layoutScope} .max-w-4xl`,
        property: "max-width",
        extraCss: "width: 100% !important; min-width: 0 !important;",
      },
    ],
    zenMode: {
      // Hub 布局侧栏外壳为 aside[data-app-frame-sidebar]，保留 dframe 与旧版入口兼容
      hide: ["aside[data-app-frame-sidebar]", "aside.dframe-sidebar", '[data-testid="sidebar"]'],
      styles: [
        {
          // dframe 布局的侧栏是 position:absolute，宽度靠 .dframe-content-inner 的
          // padding-left（--df-sidebar-clearance）预留；隐藏侧栏后归还这块空间
          selector: 'main[data-perf-region="main"] .dframe-content-inner',
          property: "padding-left",
          value: "var(--df-content-gutter, 8px)",
        },
      ],
    },
    cleanMode: {
      preserveFlow: ['[data-disclaimer="true"]'],
    },
    mermaidSupport: "native",
    quickQuote: "native",
    supportsHostThemeSync: true,
    sitePrivateSelectors: {
      nativeQuotePopover: ['[data-selection-tooltip="true"]'],
      validTextarea: '[contenteditable="true"], .ProseMirror, [role="textbox"]',
      sidebarScrollFallback:
        "nav.dframe-nav-scroll, nav[data-nav-list], #frame-peek-popover, div.overflow-y-auto",
      conversationGroup: "[class*='group/nsh'], div.flex.flex-col",
      conversationGroupHeading: "span[role=button], h3",
      conversationGroupList: "ul",
      conversationPinnedList: "ul[data-pinned-rows], ul.-mx-1\\.5",
      conversationActionButton: [
        'button[aria-haspopup="menu"]',
        'button[data-testid*="menu"]',
        'button[aria-label*="more"]',
        'button[aria-label*="More"]',
        'button[aria-label*="options"]',
        'button[aria-label*="Options"]',
        'button[aria-label*="更多"]',
        'button[aria-label*="选项"]',
        'button[aria-label*="選項"]',
      ].join(", "),
      conversationMenu: '[role="menu"], [data-radix-menu-content], [data-state="open"]',
      conversationMenuItem: '[role="menuitem"], button',
      conversationMenuItemFallback: '[role="menuitem"], [role="menu"] button',
      conversationDialog: '[role="dialog"], [aria-modal="true"], [data-state="open"]',
      documentRoot,
      hiddenAncestor: '[aria-hidden="true"]',
      responseMarkdown,
      documentViewer: '[data-skill-file-viewer="true"]',
      documentPanelTitle: "h2[title]",
      documentBackButton: 'button[aria-label="Go back"]',
      documentContentTitle: "h1",
      artifactCell,
      artifactMetadata: ".text-text-400",
      artifactTitle: ".line-clamp-1",
      artifactContainer: ".group\\/artifact-block, [class*='group/artifact-block']",
      artifactViewButton: 'button[aria-label="View Document"]',
      virtualSizer: "[data-rocksteady-sizer]",
      virtualRow: "[data-rs-index][data-index]",
      virtualArticle: '[role="article"][aria-setsize]',
      outlineIgnoredHeading: ".pointer-events-none",
      srOnly: ".sr-only",
      userQueryText: "p.whitespace-pre-wrap",
      userMessageBubble: "[data-cds='UserMessage'], [data-user-message-bubble='true']",
      userMessageBoundary: `${assistantResponse}, main, [role='main']`,
      userFileThumbnail,
      thoughtToggle,
      thoughtStatus,
      layoutScope,
      panelScope,
      panelObstacle,
      panelScrollSafeArea: `${layoutScope} [data-autoscroll-container="true"]`,
      panelNewChatSafeArea: `${layoutScope}:has(.ProseMirror):not(:has([data-autoscroll-container="true"]))`,
      panelCanvasScope,
      panelFilePreviewScope,
      userQueryWidth:
        '[data-cds="UserMessage"] > div:has([data-testid="user-message"]), [data-testid="user-message"]:not([data-cds="UserMessage"] *)',
    },
  }
}

export const CLAUDE_CONFIG = createClaudeConfig()
