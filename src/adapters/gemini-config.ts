import { SITE_IDS } from "~constants/defaults"

import type {
  AutoHideInputConfig,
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

interface GeminiSiteSelectors extends SitePackSelectors {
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

type GeminiPrivateSelectors = SitePrivateSelectors & {
  accountIdentity: string[]
  myStuffMediaHost: string
  myStuffMediaCard: string
  myStuffMediaCardContainer: string
  myStuffDocumentHost: string
  myStuffJslogHost: string
  myStuffTitle: string
  myStuffThumbnail: string
  deepResearchPanel: string
  canvasCodePanel: string
  canvasDocumentPanel: string
  panelToolbarActions: string
  deepResearchPanelExportButton: string
  deepResearchPanelCloseButton: string
  canvasPanelDownloadButton: string
  panelThinking: string
  panelToolbarTitle: string
  canvasPanelTitle: string
  canvasPanelCloseButton: string
  chatsExpandableSection: string
  chatsExpandableSectionFallback: string
  chatsExpandableSectionHost: string
  conversationList: string
  historyLoadingSpinner: string
  conversationAnchor: string
  conversationPinnedIcon: string
  conversationActiveTitle: string
  shareTitle: string
  conversationActionButton: string
  conversationMoreIcon: string
  conversationDeleteIcon: string
  conversationMenuAction: string
  conversationMenuContainer: string
  conversationConfirmButton: string
  conversationDialog: string
  shareResponseContainer: string
  markdownFixerParagraph: string
  markdownFixerSource: string[]
  validTextarea: string
  visuallyHidden: string
  userQueryText: string
  userQueryLine: string
  exportMessageSource: string
  immersivePanel: string
  exportImageScope: string[]
  userQueryImage: string[]
  uploadedFile: string
  sharePage: string
  shareTurn: string
  shareAssistantMarkdown: string
  assistantExportNoise: string[]
  decorativeImage: string[]
  generatedImageControls: string[]
  generatedImageButton: string
  driveViewer: string
  driveViewerOwner: string
  driveViewerTextContent: string
  driveViewerError: string
  driveViewerTextCandidate: string
  driveViewerName: string
  driveActiveItemInfo: string
  driveViewerCloseButton: string
  uploadedFileName: string[]
  uploadedFileAriaAction: string
  uploadedFileType: string
  uploadedFileIcon: string
  deepResearchDocumentShare: string
  deepResearchArtifactShare: string
  deepResearchConfirmation: string
  deepResearchPanelMarkdown: string[]
  deepResearchAppDocumentMarkdown: string[]
  deepResearchAppTrigger: string
  deepResearchIcon: string[]
  deepResearchConfirmationTitle: string
  deepResearchConfirmationSteps: string
  deepResearchStepDescription: string
  deepResearchStepTitle: string
  canvasCodeIcon: string[]
  canvasDocumentIcon: string[]
  canvasCard: string
  canvasInlinePreview: string
  canvasSidePanel: string
  canvasPrevVersionButton: string
  canvasNextVersionButton: string
  canvasVersionDisabled: string
  canvasShareArtifact: string
  canvasArtifactContainer: string
  canvasEntryChip: string
  canvasCodeTab: string
  canvasTabGroup: string
  canvasTabToggle: string
  canvasCodeBlock: string
  canvasCodeEditor: string
  canvasDocumentMarkdown: string[]
  canvasTabButton: string
  canvasTabRadio: string
  canvasTabSelected: string
  canvasHidden: string
  canvasCodeContent: string
  canvasMonacoEditor: string
  canvasMonacoTextarea: string
  canvasMonacoScrollable: string
  canvasMonacoLine: string
  canvasMonacoContentHeight: string
  canvasTitle: string
  canvasNestedTitle: string
  canvasCodeLanguage: string
  canvasMode: string
  outlineMessageContent: string
  outlineUserMetadataButton: string
  outlineAssistantMarkdown: string
  outlineThoughts: string
  modelName: string
  layoutScope: string
  immersiveLayout: string
  chatColumnScope: string
  messageSafeArea: string
  inputSafeArea: string
  newChatInputSafeArea: string
  userQueryWidth: string
}

export interface GeminiSiteConfig extends BuiltinSiteConfig {
  selectors: GeminiSiteSelectors
  input: SitePackInputConfig
  conversation: SitePackConversationConfig
  generating: SitePackGeneratingConfig
  networkMonitor: NetworkMonitorConfig
  modelSwitcher: Omit<ModelSwitcherConfig, "targetModelKeyword">
  export: ExportConfig
  widthSelectors: Omit<WidthSelectorConfig, "transformValue">[]
  zenMode: ZenModeConfig
  cleanMode: ZenModeConfig
  autoHideInput: AutoHideInputConfig
  mermaidSupport: NonNullable<BuiltinSiteConfig["mermaidSupport"]>
  quickQuote: NonNullable<BuiltinSiteConfig["quickQuote"]>
  supportsHostThemeSync: boolean
  sitePrivateSelectors: GeminiPrivateSelectors
}

/** 内置修复修改默认配置时递增（相对上一 release 版本 +1），使旧缓存 patch 自动失效。一次发版周期内无需重复递增。 */
export const GEMINI_CONFIG_VERSION = 14

const createGeminiConfig = (): GeminiSiteConfig => {
  // 兼容旧版 Angular 自定义元素与新版 React/Base-UI（data-chat-island-root）双架构；
  // 使用 :is(...) 包裹以便在后代组合器与伪元素选择器中安全复用。
  const userQuery = ':is(user-query, section[data-test-id="user-query"])'
  const assistantResponse = ':is(model-response, section[data-test-id="model-response"])'
  const responseContainer = ":is(infinite-scroller.chat-history, [data-chat-scrollport])"
  const shareResponseContainer = "div.content-container"
  const conversationItem =
    'gem-nav-list-item[data-test-id="conversation"], div[data-test-id="conversation"]'
  const conversationList =
    'conversations-list[data-test-id="all-conversations"], [data-test-id="side-nav"] section nav:has([data-test-id="conversation"])'
  const conversationTitle = '.title-text, [data-test-id="conversation-title"]'
  const immersivePanel = "immersive-panel"
  const sharePage = "share-landing-page"
  const visuallyHidden = ".cdk-visually-hidden"
  const canvasCard = 'gem-processing-card, [data-test-id="gem-processing-card"]'
  const canvasEntryChip = "immersive-entry-chip"
  const deepResearchPanel =
    ":is(deep-research-immersive-panel, immersive-panel deep-research-immersive-panel)"
  const canvasInlinePreview = "inline-preview, .inline-preview-container"
  const canvasSidePanel =
    "immersive-panel code-immersive-panel, code-immersive-panel, immersive-panel extended-response-panel:has(.code-editor), immersive-panel extended-response-panel:has(canvas-create-button)"
  const canvasCodePanel = `${canvasInlinePreview}, immersive-entry-chip inline-preview, ${canvasSidePanel}`
  const inlineCanvasDocumentPanel =
    'section[data-testid="inline-doc-sandbox"]:has([data-testid="doc-prosemirror-content"])'
  const canvasDocumentPanel = `extended-response-panel:has(canvas-create-button), ${inlineCanvasDocumentPanel}`
  const canvasPrevVersionButton =
    'button[data-testid="panel-previous-version"], gem-icon-button[arialabel*="上一版本" i] button, gem-icon-button[arialabel*="Previous version" i] button, button[aria-label*="上一版本" i], button[aria-label*="Previous version" i], gem-icon-button[fonticonname="undo"] button'
  const canvasNextVersionButton =
    'button[data-testid="panel-next-version"], gem-icon-button[arialabel*="下一版本" i] button, gem-icon-button[arialabel*="Next version" i] button, button[aria-label*="下一版本" i], button[aria-label*="Next version" i], gem-icon-button[fonticonname="redo"] button'
  const canvasVersionDisabled =
    '.gem-button-disabled, .gem-icon-button-disabled, [disabled], [aria-disabled="true"], [inert]'
  const shareAssistantMarkdown = "message-content .markdown"
  const deepResearchDocumentShare = `${sharePage} immersive-share-landing-page structured-content-container[data-test-id="deep-research-block"]`
  const deepResearchArtifactShare = `${sharePage} structured-content-container[data-test-id="immersive-artifact-content"]`
  const canvasArtifactContainer = ".immersive-artifact-container"
  const canvasCodeBlock = "code-block"
  const canvasCodeEditor =
    'xap-code-editor[data-test-id="code-editor"], xap-code-editor, [data-test-id="code-editor"], code-editor, .code-editor, .monaco-editor'
  const messageWidth =
    ".conversation-container, conversation-container, [data-chat-scrollport] article > div:not(:empty)"
  const inputWidth = ".input-area-container, [data-chat-composer-dock] > div:has(form)"
  const layoutScope =
    "bard-sidenav-content, body:not(:has(bard-sidenav-content)) main.chat-app, body:not(:has(bard-sidenav-content)) [data-chat-island-root]"
  const markdownFixerSourceAttributeKeywords = [
    "source",
    "sources",
    "citation",
    "citations",
    "reference",
    "references",
    "grounding",
    "footnote",
    "link",
    "fonte",
    "fontes",
    "fuente",
    "fuentes",
    "quelle",
    "quellen",
    "referencia",
    "referencias",
    "referência",
    "referências",
    "riferimento",
    "riferimenti",
    "来源",
    "引用",
    "链接",
    "出典",
    "参照",
    "출처",
    "참조",
    "источник",
    "источники",
    "ссылка",
    "ссылки",
  ]

  return {
    capabilities: [...BUILTIN_FEATURE_CAPABILITIES[SITE_IDS.GEMINI]],
    selectors: {
      textarea: [
        'div[data-test-id="prompt-input"][contenteditable="true"]',
        '[data-test-id="prompt-input"]',
        'div[contenteditable="true"].ql-editor',
        'form div[contenteditable="true"]',
        'div[contenteditable="true"]:not([data-testid="doc-prosemirror-content"]):not(.ProseMirror)',
        '[role="textbox"]:not([data-testid="doc-prosemirror-content"]):not(.ProseMirror)',
        '[aria-label*="Enter a prompt"]',
      ],
      submitButton: [
        'button[data-test-id="send-button"]',
        "gem-icon-button.send-button.submit:not(.stop) button",
        "button.send-button.submit:not(.stop)",
        '[data-test-id="send-button-container"] .send-button:not(.stop) button',
        ".send-button-container .send-button:not(.stop) button",
        '[data-test-id="send-button-container"] button:has(mat-icon[fonticon="arrow_upward"])',
        '[data-test-id="send-button-container"] button:has(mat-icon[data-mat-icon-name="arrow_upward"])',
        '.input-area-container button:has(mat-icon[fonticon="send"]):not(.stop)',
        '.input-area-container button:has(mat-icon[data-mat-icon-name="send"]):not(.stop)',
        '[data-test-id="send-button-container"] button[aria-label*="Send"]:not(.stop)',
        '[data-test-id="send-button-container"] button[aria-label*="发送"]:not(.stop)',
        '.send-button-container button[aria-label*="Send"]:not(.stop)',
        '.send-button-container button[aria-label*="发送"]:not(.stop)',
        '.input-area-container button[aria-label*="Send"]:not(.stop)',
        '.input-area-container button[aria-label*="发送"]:not(.stop)',
      ],
      responseContainer,
      chatContent: [
        "[data-model-response-turn-id]",
        'section[data-test-id="model-response"]',
        ".model-response-container",
        assistantResponse,
        ".response-container",
        "[data-message-id]",
        "message-content",
      ],
      userQuery,
      assistantResponse,
      stopButton: [
        'button[data-test-id="stop-button"]',
        "gem-icon-button.send-button.stop button",
        '[data-test-id="send-button-container"] .send-button.stop button',
        "button.send-button.stop",
        '[data-test-id="send-button-container"] button:has(mat-icon[fonticon="stop"])',
        '[data-test-id="send-button-container"] button:has(mat-icon[data-mat-icon-name="stop"])',
        'button:has(mat-icon[fonticon="stop"])',
        'button:has(mat-icon[data-mat-icon-name="stop"])',
        '[data-test-id*="stop-button"]',
      ],
      scrollContainer: ["infinite-scroller.chat-history", "[data-chat-scrollport]"],
      sidebarScrollContainer: conversationList,
    },
    input: { mode: "contenteditable", submitKey: "Enter" },
    conversation: {
      itemSelector: conversationItem,
      // 侧边栏 jslog 中的会话 id 已改为 base64 编码，稳定来源是内部 <a> 的 href（/app/<id>）
      idFrom: { attr: "href", regex: "/app/([a-f0-9]+)" },
      titleSelector: conversationTitle,
      urlTemplate: "/app/{id}",
      activeMatch: 'a.mdc-list-item--activated, a[data-status="active"], a[aria-current="page"]',
      shadow: false,
    },
    generating: {
      existsSelectors: [
        'button[data-test-id="stop-button"]',
        'section[data-test-id="model-response"][data-turn-status="pending"]',
        'section[data-test-id="model-response"][data-turn-status="streaming"]',
        "gem-icon-button.send-button.stop",
        "button.send-button.stop",
        ".send-button.stop",
        '[data-test-id="send-button-container"] mat-icon[fonticon="stop"]',
        '[data-test-id="send-button-container"] mat-icon[data-mat-icon-name="stop"]',
        '.input-area-container mat-icon[fonticon="stop"]',
        '.input-area-container mat-icon[data-mat-icon-name="stop"]',
        '[data-test-id*="stop-button"]',
      ],
    },
    networkMonitor: {
      // 仅监听旧版 Angular 一次性流式 POST；新版 React UI 的 executeGraphqlStream 存在输入预热长连接
      // （bidi_prewarm / candidateWarmSession）且与 oxygenChatTransport 并存，纳入会导致 NetworkMonitor 卡在 generating。
      // 新版直接由 generating.existsSelectors（stop-button / data-turn-status）驱动 DOM 生成与完成检测。
      urlPatterns: ["BardFrontendService", "StreamGenerate"],
      silenceThreshold: 3000,
    },
    modelSwitcher: {
      selectorButtonSelectors: [
        ".input-area-switch-label",
        '[data-test-id="bard-mode-menu-button"]',
        ".model-selector",
        '[data-test-id="model-selector"]',
        '[aria-label*="model"]',
        'button[aria-haspopup="menu"]',
      ],
      menuItemSelector:
        '.bard-mode-list-button, .mode-title, [role="menu"]:not([data-closed]) [role="menuitemradio"], [role="menu"]:not([data-closed]) [role="menuitem"], [role="menuitem"], [role="option"]',
      checkInterval: 1000,
      maxAttempts: 15,
      menuRenderDelay: 300,
    },
    export: {
      userQuerySelector: userQuery,
      assistantResponseSelector: `${assistantResponse}, .model-response-container .markdown`,
      turnSelector:
        ".conversation-container, conversation-container, .conversation-turn, [data-chat-scrollport] article > div > div[id]",
      useShadowDOM: false,
    },
    widthSelectors: [
      {
        selector: messageWidth,
        property: "max-width",
        extraCss: "width: 100% !important; min-width: 0 !important;",
      },
      {
        selector: inputWidth,
        property: "max-width",
        extraCss: "width: 100% !important; min-width: 0 !important;",
      },
      {
        selector:
          ".md-content > *, message-content .markdown > *, thinking-overlay, spark-thinking-steps, .spark-thinking-container, .response-footer, .response-container-header, .response-container-footer, model-response-disclaimers, election-info-disclaimer, finance-info-disclaimer",
        property: "max-width",
        value: "100%",
        noCenter: true,
      },
      {
        selector: "message-actions",
        property: "max-width",
        value: "100%",
        noCenter: true,
        extraCss: "margin-inline-start: 0 !important;",
      },
      {
        selector: ".table-block.new-table-style",
        property: "max-width",
        value: "100%",
        noCenter: true,
        extraCss: "width: 100% !important;",
      },
      {
        // 仅针对旧版 Angular <user-query>（横向 flex）；新版 section[data-test-id="user-query"] 为纵向列布局且自带右对齐，不叠加 justify-content
        selector: "user-query",
        property: "max-width",
        value: "100%",
        noCenter: true,
        extraCss: "display: flex !important; justify-content: flex-end !important;",
      },
      {
        selector: ".user-query-container",
        property: "max-width",
        value: "100%",
        noCenter: true,
        extraCss: "justify-content: flex-end !important;",
      },
    ],
    zenMode: {
      hide: ["bard-sidenav", "div.sidenav-with-history-container"],
    },
    cleanMode: {
      preserveFlow: [
        "hallucination-disclaimer",
        ".hallucination-disclaimer",
        "condensed-tos-disclaimer",
        "model-response-disclaimers",
        "election-info-disclaimer",
        "finance-info-disclaimer",
        "freemium-rag-disclaimer",
        "freemium-file-upload-near-quota-disclaimer",
        "freemium-file-upload-quota-exceeded-disclaimer",
        "[data-chat-composer-dock] > p",
      ],
      hide: [
        "sensitive-memories-banner",
        "bot-banner",
        "g1-dynamic-upsell-button",
        '[data-test-id="g1-dynamic-advanced-upsell-button"]',
        ".share-viewer_footer_disclaimer",
        'share-landing-page immersive-share-landing-page .page:has(structured-content-container[data-test-id="deep-research-block"]) > .footer',
      ],
    },
    autoHideInput: {
      // 仅浮层化活跃对话的输入容器；新对话页的零态居中输入（旧版 .is-zero-state、新版 data-composer-backing="none"）保持原样。
      // 使用 :is(...) 包裹以保证 LayoutManager 拼接 `html.gh-auto-hide-float ${container}` 时作用域不泄露。
      container:
        ':is(input-container:has(.input-area-container:not(.is-zero-state)):not(.center-input-layout input-container, .zero-state-theme input-container), [data-chat-composer-dock]:not([data-composer-backing="none"]):has(form))',
      // 滚动末尾占位用 ::after 伪元素注入，不往滚动容器里塞真实 DOM 节点
      scrollContainer: responseContainer,
      styles: [
        {
          selector: ".conversation-container",
          property: "min-height",
          value: "0",
        },
        {
          selector: "infinite-scroller.chat-history",
          property: "mask-image",
          value: "none",
          extraCss:
            "overflow-anchor: none; -webkit-mask-image: none !important; --bottom-gradient-color: transparent !important;",
        },
      ],
    },
    mermaidSupport: "native",
    quickQuote: "enabled",
    supportsHostThemeSync: true,
    sitePrivateSelectors: {
      accountIdentity: [
        "[data-email]",
        '[data-identifier*="@"]',
        '[aria-label*="@"]',
        '[title*="@"]',
      ],
      myStuffMediaHost: "library-item-card",
      myStuffMediaCard: ".library-item-card",
      myStuffMediaCardContainer: ".library-item-card-container",
      myStuffDocumentHost: "library-list-item",
      myStuffJslogHost: "[jslog]",
      myStuffTitle: ".title, .gds-title-m, .text-content .title",
      myStuffThumbnail: "img",
      deepResearchPanel,
      canvasCodePanel,
      canvasDocumentPanel,
      panelToolbarActions: "toolbar .action-buttons",
      deepResearchPanelExportButton: '[data-test-id="export-menu-button"]',
      deepResearchPanelCloseButton: [
        "deep-research-immersive-panel toolbar .close-button button",
        'deep-research-immersive-panel toolbar button:has(mat-icon[fonticon="close"])',
        'deep-research-immersive-panel toolbar button[aria-label*="关闭"]',
        'deep-research-immersive-panel toolbar button[aria-label*="close" i]',
        'deep-research-immersive-panel [data-test-id="close-button"]',
        `${immersivePanel} [data-test-id="close-button"]`,
      ].join(", "),
      canvasPanelDownloadButton: '[data-test-id="download-preview-button"]',
      panelThinking: "thinking-panel",
      panelToolbarTitle:
        'toolbar h2.title-text, section[data-testid="inline-doc-sandbox"] header h2',
      canvasPanelTitle:
        'section[data-testid="inline-doc-sandbox"] header h2, toolbar h2.title-text, .title-wrapper .title, .title-container .title, .title-text, .title',
      canvasPanelCloseButton: [
        ".close-button button",
        'button[aria-label*="关闭"]',
        'button[aria-label*="close" i]',
        'gem-icon-button[fonticonname="close"] button',
        'gem-icon-button[arialabel*="关闭"] button',
        'button:has(mat-icon[fonticon="close"])',
        'button:has(mat-icon[data-mat-icon-name="close"])',
        '[data-test-id="close-button"]',
      ].join(", "),
      chatsExpandableSection: 'expandable-section[data-test-id="chats-expandable-section"]',
      chatsExpandableSectionFallback:
        'expandable-section[storagekey="chats"], [data-test-id="side-nav"] section:has([data-test-id="conversation"]), [data-test-id="side-nav"] section:has(button[aria-expanded][aria-controls]):has(button[aria-haspopup="menu"]:not([data-test-id="actions-menu-button"]))',
      chatsExpandableSectionHost: 'expandable-section, [data-test-id="side-nav"] section',
      conversationList,
      // 加载中 spinner 的 test-id 已由 loading-history-spinner 更名为 loading-content-spinner
      historyLoadingSpinner:
        '[data-test-id="loading-content-spinner"], [data-test-id="loading-history-spinner"]',
      conversationAnchor: "a",
      conversationPinnedIcon: 'mat-icon[fonticon="push_pin"]',
      conversationActiveTitle:
        ':is(a.mdc-list-item--activated, a[data-status="active"], a[aria-current="page"]) :is(.title-text, [data-test-id="conversation-title"])',
      shareTitle: "h1.headline, h1[class*='headline']",
      conversationActionButton: [
        'button[data-test-id="actions-menu-button"]',
        'button[aria-haspopup="menu"]',
        'button[aria-label*="More"]',
        'button[aria-label*="more"]',
        'button[aria-label*="更多"]',
        'button[aria-label*="选项"]',
        'button[title*="More"]',
        'button[title*="more"]',
        'button[data-test-id*="menu"]',
        'button[data-testid*="menu"]',
        "button",
      ].join(", "),
      conversationMoreIcon: 'mat-icon[fonticon="more_vert"], mat-icon[fonticon="more_horiz"]',
      conversationDeleteIcon:
        'mat-icon[fonticon="delete"], mat-icon[data-mat-icon-name="delete"], [data-test-id="delete-button"]',
      conversationMenuAction:
        '[role="menu"]:not([data-closed]) [role="menuitem"], [role="menuitem"], [role="menu"] button, .mat-mdc-menu-panel button',
      conversationMenuContainer:
        '[role="menu"]:not([data-closed]), .mat-mdc-menu-panel, .mat-menu-panel',
      conversationConfirmButton:
        'button[data-test-id="confirm-button"], button[data-testid="confirm-button"]',
      conversationDialog:
        '[role="dialog"], [role="alertdialog"], mat-dialog-container, .mat-mdc-dialog-container',
      shareResponseContainer,
      markdownFixerParagraph: "message-content p, [data-model-response-turn-id] p",
      markdownFixerSource: [
        [
          "source-chip",
          "source-card",
          "source-footnote",
          "citation-source",
          "citation-chip",
          "citation-marker",
          "grounding-chip",
          "grounding-source",
          "web-source",
          "[data-source]",
          "[data-source-id]",
          "[data-citation]",
          "[data-citation-id]",
          "[data-ved]",
          "[decode-data-ved]",
        ].join(", "),
        [
          "[cdkoverlayorigin]",
          "[mattooltip]",
          "[data-mdc-tooltip]",
          "mat-icon[fonticon]",
          "mat-icon[data-mat-icon-name]",
          "[fonticon*='link' i]",
          "[data-mat-icon-name*='link' i]",
          "button",
          "[role='button']",
          "[aria-haspopup]:not([aria-haspopup='false'])",
          "sup a",
        ].join(", "),
        ...markdownFixerSourceAttributeKeywords.map((keyword) =>
          [
            `[aria-label*='${keyword}' i]`,
            `[title*='${keyword}' i]`,
            `[data-test-id*='${keyword}' i]`,
          ].join(", "),
        ),
      ],
      validTextarea:
        '[data-test-id="prompt-input"], [contenteditable="true"]:not([data-testid="doc-prosemirror-content"]):not(.ProseMirror), [role="textbox"]:not([data-testid="doc-prosemirror-content"]):not(.ProseMirror), .ql-editor',
      visuallyHidden,
      userQueryText: '.query-text, [data-testid="user-prompt-content"]',
      userQueryLine: '.query-text-line, [data-testid="user-prompt-content"] p',
      exportMessageSource:
        "message-content, [data-model-response-turn-id], .conversation-container, conversation-container, .conversation-turn, [data-chat-scrollport] article > div > div[id]",
      immersivePanel,
      exportImageScope: [
        ".attachment-container.generated-images",
        "response-element",
        "generated-image",
        "single-image.generated-image",
        ".image-container.replace-fife-images-at-export",
        "[data-image-attachment-index]",
      ],
      userQueryImage: ["img[data-test-id='uploaded-img']", ".preview-image"],
      uploadedFile:
        '[data-test-id="uploaded-file"], user-query-file-preview, .new-file-preview-container',
      sharePage,
      shareTurn: `${sharePage} .share-turn-viewer`,
      shareAssistantMarkdown,
      assistantExportNoise: [
        visuallyHidden,
        "model-thoughts",
        "thinking-overlay",
        "spark-thinking-steps",
        ".spark-thinking-container",
        "sources-list",
        "deep-research-source-lists",
        ".deep-research-source-lists",
        ".end-of-report-marker",
        '[data-test-id="used-sources-button"]',
        '[data-test-id="used-sources-list"]',
        '[aria-controls="used-sources-list"]',
        ".used-sources",
        '[data-test-id="collapsible-thinking-button"]',
        ".collapsible-thinking-button",
        canvasEntryChip,
        "gem-processing-card",
        canvasCard,
        '[data-test-id="time-estimation-message"]',
        ".time-estimation-message",
        "source-footnote",
        "sources-carousel-inline",
        "sources-carousel",
        "mat-icon",
        "share-button",
        "copy-button",
        "message-actions",
        '[data-testid="chat-response-action-bar"]',
        '[data-testid="elicitation"]',
        "[data-hide-from-message-actions]",
        inlineCanvasDocumentPanel,
        '[data-stream-block="assistant_boq_bard_application_ast_ImmersiveEntryPoint"]:has(section[data-testid="inline-doc-sandbox"] [data-testid="doc-prosemirror-content"])',
        '[data-testid="response-language-live-region"]',
        "download-generated-image-button",
        ".generated-image-controls",
        ".loader",
      ],
      decorativeImage: [
        "img.katex-svg",
        "img.favicon",
        "img.google-icon",
        'img[data-test-id="favicon"]',
        'img[data-test-id="file-icon"]',
        'img[data-test-id="luminous-file-icon"]',
        'img[src*="faviconV2"]',
        'img[src*="drive-thirdparty.googleusercontent.com/32/type/"]',
        'img[src*="google_logo_icon"]',
      ],
      generatedImageControls: [
        "share-button",
        "copy-button",
        "download-generated-image-button",
        ".generated-image-controls",
        ".loader",
      ],
      generatedImageButton: "button.image-button",
      driveViewer: `${immersivePanel} .drive-viewer, .drive-viewer, drive-viewer, [data-test-id="drive-viewer"]`,
      driveViewerOwner: ".drive-viewer, drive-viewer",
      driveViewerTextContent: ".drive-viewer-text-content",
      driveViewerError: ".drive-viewer-msg-error",
      driveViewerTextCandidate: ".drive-viewer-text-content pre, .drive-viewer-text-content",
      driveViewerName: ".drive-viewer-toolstrip-name",
      driveActiveItemInfo: '[id="drive-active-item-info"], div[style*="display:none"]',
      driveViewerCloseButton: [
        ".drive-viewer-close-button",
        "toolbar .close-button button",
        'toolbar button:has(mat-icon[fonticon="close"])',
        'toolbar button:has(mat-icon[data-mat-icon-name="close"])',
        'button[aria-label*="关闭"]',
        'button[aria-label*="close" i]',
        '[data-test-id="close-button"]',
      ].join(", "),
      uploadedFileName: ['[data-test-id="filename-label"]', ".filename-label", ".new-file-name"],
      uploadedFileAriaAction: "a[aria-label], button[aria-label]",
      uploadedFileType: ".new-file-type",
      uploadedFileIcon: '[data-test-id="luminous-file-icon"]',
      deepResearchDocumentShare,
      deepResearchArtifactShare,
      deepResearchConfirmation: "deep-research-confirmation-widget",
      deepResearchPanelMarkdown: [
        "structured-content-container #extended-response-markdown-content",
        "structured-content-container message-content .markdown",
        "structured-content-container message-content",
        "structured-content-container",
        "#extended-response-markdown-content",
        "message-content#extended-response-message-content .markdown",
        shareAssistantMarkdown,
      ],
      deepResearchAppDocumentMarkdown: [
        `${deepResearchPanel} structured-content-container #extended-response-markdown-content`,
        `${deepResearchPanel} structured-content-container message-content .markdown`,
        `${deepResearchPanel} structured-content-container message-content`,
        `${deepResearchPanel} structured-content-container`,
        "deep-research-immersive-panel structured-content-container #extended-response-markdown-content",
        "deep-research-immersive-panel structured-content-container message-content .markdown",
        "deep-research-immersive-panel structured-content-container",
        `${deepResearchPanel} #extended-response-markdown-content`,
        `${deepResearchPanel} message-content#extended-response-message-content .markdown`,
        `${deepResearchPanel} message-content .markdown`,
        `${deepResearchPanel} ${shareAssistantMarkdown}`,
        "#extended-response-markdown-content",
      ],
      deepResearchAppTrigger: `${assistantResponse} :is(${canvasCard}, ${canvasEntryChip})`,
      deepResearchIcon: [
        'mat-icon[data-mat-icon-name="travel_explore"]',
        'mat-icon[fonticon="travel_explore"]',
      ],
      deepResearchConfirmationTitle: '[data-test-id="title"]',
      deepResearchConfirmationSteps: '[data-test-id="research-steps"] .research-step',
      deepResearchStepDescription: ".research-step-description",
      deepResearchStepTitle: ".research-step-title",
      canvasCodeIcon: [
        'mat-icon[fonticon="code_blocks"]',
        'mat-icon[data-mat-icon-name="code_blocks"]',
      ],
      canvasDocumentIcon: [
        'mat-icon[fonticon="article"]',
        'mat-icon[data-mat-icon-name="article"]',
      ],
      canvasCard,
      canvasInlinePreview,
      canvasSidePanel,
      canvasPrevVersionButton,
      canvasNextVersionButton,
      canvasVersionDisabled,
      canvasShareArtifact: `${sharePage} ${canvasArtifactContainer}`,
      canvasArtifactContainer,
      canvasEntryChip,
      canvasCodeTab: 'mat-button-toggle[value="code"]',
      canvasTabGroup: "mat-button-toggle-group.tab-group",
      canvasTabToggle: "mat-button-toggle",
      canvasCodeBlock,
      canvasCodeEditor,
      canvasDocumentMarkdown: [
        '[data-testid="doc-prosemirror-content"]',
        '[data-testid="doc-prosemirror-editor"] .ProseMirror',
        "#extended-response-markdown-content .ProseMirror",
        'immersive-editor[data-test-id="immersive-editor"] .ProseMirror',
        "immersive-editor .ProseMirror",
        "#extended-response-markdown-content",
      ],
      canvasTabButton: "button",
      canvasTabRadio: "button[role='radio']",
      canvasTabSelected: ".mat-button-toggle-checked",
      canvasHidden: ".hidden",
      canvasCodeContent:
        '[data-test-id="code-content"], .code-content:not(web-preview):not(.hidden), pre code, code',
      canvasMonacoEditor: ".monaco-editor",
      canvasMonacoTextarea: "textarea.inputarea",
      canvasMonacoScrollable: ".monaco-scrollable-element",
      canvasMonacoLine: ".view-lines .view-line",
      canvasMonacoContentHeight: ".view-lines, .margin-view-overlays, .margin",
      canvasTitle:
        'section[data-testid="inline-doc-sandbox"] header h2, .title-wrapper .title, .title-container .title, .title-text, .card-title, .title',
      canvasNestedTitle:
        'section[data-testid="inline-doc-sandbox"] header h2, .title-wrapper .title, .title-container .title, .title-text, .title',
      canvasCodeLanguage: ".code-block-decoration span",
      canvasMode: "[data-mode-id]",
      outlineMessageContent: "message-content, [data-model-response-turn-id]",
      outlineUserMetadataButton: 'button[jslog*="BardVeMetadataKey"], [jslog*="BardVeMetadataKey"]',
      outlineAssistantMarkdown:
        ".model-response-text, message-content, [data-model-response-turn-id]",
      outlineThoughts:
        "model-thoughts, thinking-overlay, spark-thinking-steps, .spark-thinking-container",
      modelName: '.input-area-switch-label, button[data-test-id="bard-mode-menu-button"]',
      layoutScope,
      immersiveLayout:
        'chat-window.immersives-mode:not(.mobile-device), [data-testid="chat-split-layout"][data-panel-open="true"]',
      chatColumnScope: 'chat-window .chat-container, [data-testid="chat-split-transcript-column"]',
      messageSafeArea: "infinite-scroller.chat-history, [data-chat-scrollport]",
      inputSafeArea:
        'input-container, [data-chat-composer-dock]:not([data-composer-backing="none"])',
      newChatInputSafeArea:
        'chat-window.center-input-layout .input-area-container.is-zero-state, .center-input-layout .input-area-container, .zero-state-theme .input-area-container, [data-chat-composer-dock][data-composer-backing="none"] > div:has(form)',
      userQueryWidth:
        '.user-query-bubble-with-background:not(.edit-mode), section[data-test-id="user-query"] > div:has([data-testid="user-prompt-bubble"])',
    },
  }
}

export const GEMINI_CONFIG = createGeminiConfig()
