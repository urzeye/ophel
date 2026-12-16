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
export const GEMINI_CONFIG_VERSION = 12

const createGeminiConfig = (): GeminiSiteConfig => {
  const userQuery = "user-query"
  const assistantResponse = "model-response"
  const responseContainer = "infinite-scroller.chat-history"
  const shareResponseContainer = "div.content-container"
  const conversationItem = 'gem-nav-list-item[data-test-id="conversation"]'
  const conversationList = 'conversations-list[data-test-id="all-conversations"]'
  const conversationTitle = ".title-text"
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
  const canvasDocumentPanel =
    "immersive-panel extended-response-panel:has(canvas-create-button), extended-response-panel:has(canvas-create-button)"
  const canvasPrevVersionButton =
    'gem-icon-button[arialabel*="上一版本" i] button, gem-icon-button[arialabel*="Previous version" i] button, button[aria-label*="上一版本" i], button[aria-label*="Previous version" i], gem-icon-button[fonticonname="undo"] button'
  const canvasNextVersionButton =
    'gem-icon-button[arialabel*="下一版本" i] button, gem-icon-button[arialabel*="Next version" i] button, button[aria-label*="下一版本" i], button[aria-label*="Next version" i], gem-icon-button[fonticonname="redo"] button'
  const canvasVersionDisabled =
    '.gem-button-disabled, .gem-icon-button-disabled, [disabled], [aria-disabled="true"], [inert]'
  const shareAssistantMarkdown = "message-content .markdown"
  const deepResearchDocumentShare = `${sharePage} immersive-share-landing-page structured-content-container[data-test-id="deep-research-block"]`
  const deepResearchArtifactShare = `${sharePage} structured-content-container[data-test-id="immersive-artifact-content"]`
  const canvasArtifactContainer = ".immersive-artifact-container"
  const canvasCodeBlock = "code-block"
  const canvasCodeEditor =
    'xap-code-editor[data-test-id="code-editor"], xap-code-editor, [data-test-id="code-editor"], code-editor, .code-editor, .monaco-editor'
  const messageWidth = ".conversation-container, conversation-container"
  const inputWidth = ".input-area-container"
  const layoutScope = "bard-sidenav-content, body:not(:has(bard-sidenav-content)) main.chat-app"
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
        'div[contenteditable="true"].ql-editor',
        'div[contenteditable="true"]',
        '[role="textbox"]',
        '[aria-label*="Enter a prompt"]',
      ],
      submitButton: [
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
        ".model-response-container",
        assistantResponse,
        ".response-container",
        "[data-message-id]",
        "message-content",
      ],
      userQuery,
      assistantResponse,
      stopButton: [
        "gem-icon-button.send-button.stop button",
        '[data-test-id="send-button-container"] .send-button.stop button',
        "button.send-button.stop",
        '[data-test-id="send-button-container"] button:has(mat-icon[fonticon="stop"])',
        '[data-test-id="send-button-container"] button:has(mat-icon[data-mat-icon-name="stop"])',
        'button:has(mat-icon[fonticon="stop"])',
        'button:has(mat-icon[data-mat-icon-name="stop"])',
        '[data-test-id*="stop-button"]',
      ],
      scrollContainer: [responseContainer],
      sidebarScrollContainer: conversationList,
    },
    input: { mode: "contenteditable", submitKey: "Enter" },
    conversation: {
      itemSelector: conversationItem,
      // 侧边栏 jslog 中的会话 id 已改为 base64 编码，稳定来源是内部 <a> 的 href（/app/<id>）
      idFrom: { attr: "href", regex: "/app/([a-f0-9]+)" },
      titleSelector: conversationTitle,
      urlTemplate: "/app/{id}",
      activeMatch: "a.mdc-list-item--activated",
      shadow: false,
    },
    generating: {
      existsSelectors: [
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
      menuItemSelector: '.bard-mode-list-button, .mode-title, [role="menuitem"], [role="option"]',
      checkInterval: 1000,
      maxAttempts: 15,
      menuRenderDelay: 300,
    },
    export: {
      userQuerySelector: userQuery,
      assistantResponseSelector: `${assistantResponse}, .model-response-container .markdown`,
      turnSelector: ".conversation-container, conversation-container, .conversation-turn",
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
        selector: userQuery,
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
      ],
      hide: [
        "sensitive-memories-banner",
        "bot-banner",
        "g1-dynamic-upsell-button",
        ".share-viewer_footer_disclaimer",
        'share-landing-page immersive-share-landing-page .page:has(structured-content-container[data-test-id="deep-research-block"]) > .footer',
      ],
    },
    autoHideInput: {
      // 仅浮层化活跃对话的输入容器；新对话页的零态居中输入（.input-area-container.is-zero-state）保持原样。
      // 内部结构屡次变动（input-area-container 从 fieldset 挪到 wrapper div、2026-10 又新增
      // input-area-v2 > .input-area 包裹层），选择器不得依赖内部层级，只用「input-container 内
      // 含非零态输入区」作活跃对话判定，零态排除再以祖先主题类兜底。
      container:
        "input-container:has(.input-area-container:not(.is-zero-state)):not(.center-input-layout input-container, .zero-state-theme input-container)",
      // 滚动末尾占位用 ::after 伪元素注入，不往 infinite-scroller 里塞真实 DOM 节点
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
    mermaidSupport: "fallback",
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
      panelToolbarTitle: "toolbar h2.title-text",
      canvasPanelTitle:
        "toolbar h2.title-text, .title-wrapper .title, .title-container .title, .title-text, .title",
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
      chatsExpandableSectionFallback: 'expandable-section[storagekey="chats"]',
      chatsExpandableSectionHost: "expandable-section",
      conversationList,
      // 加载中 spinner 的 test-id 已由 loading-history-spinner 更名为 loading-content-spinner
      historyLoadingSpinner:
        '[data-test-id="loading-content-spinner"], [data-test-id="loading-history-spinner"]',
      conversationAnchor: "a",
      conversationPinnedIcon: 'mat-icon[fonticon="push_pin"]',
      conversationActiveTitle: `a.mdc-list-item--activated ${conversationTitle}`,
      shareTitle: "h1.headline, h1[class*='headline']",
      conversationActionButton: [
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
      conversationDeleteIcon: 'mat-icon[fonticon="delete"], mat-icon[data-mat-icon-name="delete"]',
      conversationMenuAction: '[role="menuitem"], [role="menu"] button, .mat-mdc-menu-panel button',
      conversationMenuContainer: '[role="menu"], .mat-mdc-menu-panel, .mat-menu-panel',
      conversationConfirmButton:
        'button[data-test-id="confirm-button"], button[data-testid="confirm-button"]',
      conversationDialog: '[role="dialog"], mat-dialog-container, .mat-mdc-dialog-container',
      shareResponseContainer,
      markdownFixerParagraph: "message-content p",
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
          "sup a",
          "sup button",
          "sup [role='button']",
        ].join(", "),
        ...markdownFixerSourceAttributeKeywords.map((keyword) =>
          [
            `[aria-label*='${keyword}' i]`,
            `[title*='${keyword}' i]`,
            `[data-test-id*='${keyword}' i]`,
          ].join(", "),
        ),
      ],
      validTextarea: '[contenteditable="true"], [role="textbox"], .ql-editor',
      visuallyHidden,
      userQueryText: ".query-text",
      userQueryLine: ".query-text-line",
      exportMessageSource:
        "message-content, .conversation-container, conversation-container, .conversation-turn",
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
      deepResearchAppTrigger: `${assistantResponse} ${canvasCard}, ${assistantResponse} ${canvasEntryChip}`,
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
        ".title-wrapper .title, .title-container .title, .title-text, .card-title, .title",
      canvasNestedTitle: ".title-wrapper .title, .title-container .title, .title-text, .title",
      canvasCodeLanguage: ".code-block-decoration span",
      canvasMode: "[data-mode-id]",
      outlineMessageContent: "message-content",
      outlineUserMetadataButton: 'button[jslog*="BardVeMetadataKey"]',
      outlineAssistantMarkdown: ".model-response-text, message-content",
      outlineThoughts:
        "model-thoughts, thinking-overlay, spark-thinking-steps, .spark-thinking-container",
      modelName: ".input-area-switch-label",
      layoutScope,
      immersiveLayout: "chat-window.immersives-mode:not(.mobile-device)",
      chatColumnScope: "chat-window .chat-container",
      messageSafeArea: "infinite-scroller.chat-history",
      inputSafeArea: "input-container",
      newChatInputSafeArea:
        "chat-window.center-input-layout .input-area-container.is-zero-state, .center-input-layout .input-area-container, .zero-state-theme .input-area-container",
      userQueryWidth: ".user-query-bubble-with-background:not(.edit-mode)",
    },
  }
}

export const GEMINI_CONFIG = createGeminiConfig()
