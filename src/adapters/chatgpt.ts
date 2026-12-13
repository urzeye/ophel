/**
 * ChatGPT 适配器 (chatgpt.com)
 */
import { SITE_IDS } from "~constants"
import { CHATGPT_CM_BATCH_MOUNT_QUEUED_DATASET_KEY } from "~core/chatgpt-cm-batch-mount"
import {
  applyChatGPTThemeMode,
  disconnectChatGPTNestedThemeObserver,
  getChatgptNativeThemeCss,
  resumeChatGPTNestedThemeObserver,
} from "~styles/native-theme-adapters/chatgpt"
import { isInsideOphelUi } from "~utils/dom-toolkit"
import {
  createExportAssetCollector,
  escapeMarkdownLinkText,
  formatExportFileAttachments,
  formatExportImageMarkdown,
  isDownloadableExportAssetUrl,
  normalizeExportAssetUrl,
  type ExportAssetCollector,
} from "~utils/export-assets"
import { htmlToMarkdown, type ExportBundle, type ExportMessage } from "~utils/exporter"
import type { LoadHistoryOptions, LoadHistoryResult } from "~utils/history-loader"
import {
  EVENT_OUTLINE_DATA_UPDATED,
  EVENT_OUTLINE_JUMP_COMPLETED,
  EVENT_PAGE_URL_CHANGE,
} from "~utils/messaging"
import {
  isApiOutlineStale,
  mergeByBranchMessageOrder,
  shouldAttemptApiOutlineFetch,
  type BranchMergeEntry,
} from "~utils/outline-api-source"
import { signalReadingHistoryUserNavigation } from "~utils/reading-history-navigation"
import { hashTextForCache } from "~utils/text-hash"
import type {
  VirtualOutlinePositionSnapshot,
  VirtualPositionAnchor,
} from "~utils/virtual-outline-position"
import { settleVirtualScroll } from "~utils/virtual-scroll-settle"

import {
  SiteAdapter,
  type AnchorData,
  type ConversationDeleteTarget,
  type ConversationInfo,
  type ConversationObserverConfig,
  type ExportCollectionReport,
  type ExportConfig,
  type ExportLifecycleContext,
  type MarkdownFixerConfig,
  type ModelSwitcherConfig,
  type NetworkMonitorConfig,
  type OutlineItem,
  type PanelAvoidanceConfig,
  type SiteDeleteConversationResult,
  type ZenModeConfig,
} from "./base"
import type { BuiltinSiteConfig } from "./declarative"
import {
  parseChatGPTHistoryExport,
  parseChatGPTHistoryPage,
  type ChatGPTHistoryExportMessage,
} from "./chatgpt-history-export"
import {
  extractChatGPTMessageIdFromRef,
  normalizeChatGPTUserQueryText,
  parseChatGPTApiHeadingNavId,
  parseChatGPTApiUserNavId,
  parseChatGPTHistoryOutline,
  type ChatGPTHistoryOutlineData,
  type ChatGPTHistoryOutlineHeading,
} from "./chatgpt-history-outline"
import {
  CHATGPT_CONFIG,
  CHATGPT_CONFIG_VERSION,
  CHATGPT_DIL_TABLE_WIDTH_SELECTOR,
  CHATGPT_HOME_UX_SCOPE,
  CHATGPT_NEW_UX_SCOPE,
  CHATGPT_NEW_UX_WIDTH_SELECTORS,
  type ChatGPTSiteConfig,
} from "./chatgpt-config"

const DEFAULT_TITLE = "ChatGPT"

// 账号/空间隔离标识：JSON 数组，[0] 为空间 ID（个人/团队/不同账号互不相同），[1] 为登录用户 ID
const CID_STORAGE_KEY = "precise_location_identity"

// ChatGPT 主题偏好 Cookie（值为 "system" | "dark" | "light"）
const CHATGPT_THEME_COOKIE_NAME = "codex_appearance_theme"
const CHATGPT_THEME_COOKIE_MAX_AGE = 31536000

// Firefox insertText 修复：把纯文本按行转为 ProseMirror 可解析的段落 HTML
const escapeHtmlForInsert = (value: string): string =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")

const buildParagraphHtml = (content: string): string =>
  content
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) => `<p>${line === "" ? "<br>" : escapeHtmlForInsert(line)}</p>`)
    .join("")

const DELETE_CONFIRM_KEYWORDS = [
  "delete",
  "remove",
  "删除",
  "刪除",
  "supprimer",
  "eliminar",
  "löschen",
  "削除",
  "삭제",
  "удалить",
  "excluir",
]

const DELETE_REASON = {
  UI_FAILED: "delete_ui_failed",
  BATCH_ABORTED_AFTER_UI_FAILURE: "delete_batch_aborted_after_ui_failure",
  API_TOKEN_MISSING: "delete_api_token_missing",
  API_REQUEST_FAILED: "delete_api_request_failed",
  API_NOT_FOUND_BUT_VISIBLE: "delete_api_not_found_but_visible",
} as const

const KNOWN_LANGUAGES = new Set([
  "yaml",
  "yml",
  "json",
  "js",
  "javascript",
  "ts",
  "typescript",
  "py",
  "python",
  "bash",
  "sh",
  "shell",
  "html",
  "css",
  "sql",
  "cpp",
  "c++",
  "c",
  "cs",
  "csharp",
  "java",
  "go",
  "rust",
  "php",
  "rb",
  "ruby",
  "pl",
  "perl",
  "swift",
  "kotlin",
  "scala",
  "xml",
  "md",
  "markdown",
  "diff",
  "dockerfile",
  "ini",
  "toml",
  "powershell",
  "ps1",
  "r",
  "dart",
  "groovy",
  "haskell",
  "lua",
  "objectivec",
  "objc",
  "ocaml",
  "tex",
  "latex",
  "vhdl",
  "verilog",
  "wasm",
])

const CHATGPT_MODEL_LOCK_REENTRY_COOLDOWN_MS = 1_200
const CHATGPT_HOME_SUBMIT_FORM_SELECTOR =
  'form[data-chatgpt-composer][data-composer-placement="home"]'

// ==================== 导出快照 ====================
// ChatGPT 长对话采用虚拟滚动：滚出视口的消息内容会被卸载，
// 只剩 [data-turn-id-container] 占位符。直接 querySelectorAll 会漏掉这些消息，
// 导致导出内容缺失；而某些情况下旧版本/重生成的消息节点仍残留在 DOM 中，
// 不去重又会让同一条消息出现多次。
// 解决方案：导出前滚动遍历整个对话，按 message-id 去重收集快照，
// 挂载到隐藏 DOM 后切换 ExportConfig 指向快照节点。

const CHATGPT_EXPORT_ROOT_ATTR = "data-gh-chatgpt-export-root"
const CHATGPT_EXPORT_TURN_ATTR = "data-gh-chatgpt-export-turn"
const CHATGPT_EXPORT_ROLE_ATTR = "data-gh-chatgpt-export-role"
const CHATGPT_EXPORT_ROLE_USER = "user"
const CHATGPT_EXPORT_ROLE_ASSISTANT = "assistant"
const CHATGPT_EXPORT_TURN_SELECTOR = `[${CHATGPT_EXPORT_ROOT_ATTR}="1"] [${CHATGPT_EXPORT_TURN_ATTR}="1"]`
const CHATGPT_EXPORT_USER_SELECTOR = `[${CHATGPT_EXPORT_ROOT_ATTR}="1"] [${CHATGPT_EXPORT_ROLE_ATTR}="${CHATGPT_EXPORT_ROLE_USER}"]`
const CHATGPT_EXPORT_ASSISTANT_SELECTOR = `[${CHATGPT_EXPORT_ROOT_ATTR}="1"] [${CHATGPT_EXPORT_ROLE_ATTR}="${CHATGPT_EXPORT_ROLE_ASSISTANT}"]`
// 新版结构：离屏 turn 只剩外层占位 div[data-turn-id-container]，挂载后内层才出现
// section[data-turn][data-testid=conversation-turn-N]。提取内容前要先解析到内层。
// [CHATGPT-TURN-KEY]: 最新结构外层为 div[data-turn-key]，挂载后内层出现
// div[data-content-search-turn-key]，消息单元为 [data-content-search-unit-key]。
const CHATGPT_EXPORT_MOUNTED_TURN_SELECTOR =
  'section[data-turn], [data-testid^="conversation-turn"], [data-content-search-turn-key]'

// conversations 接口导出 / 大纲：每页拉取的 turn 数与分页上限（防止游标链断裂时无限翻页）
const CHATGPT_API_PAGE_TURNS = 100
const CHATGPT_API_EXPORT_MAX_PAGES = 50

// API 大纲拉取与虚拟滚动导航常量
const CHATGPT_API_OUTLINE_FETCH_BACKOFF_MS = 5000
const CHATGPT_API_OUTLINE_FAILURE_BACKOFF_MS = 8000
const CHATGPT_API_OUTLINE_RECHECK_MS = 30_000
const CHATGPT_API_OUTLINE_MAX_RECHECK_MS = 300_000
const CHATGPT_API_OUTLINE_BOTTOM_TOLERANCE_PX = 160

// 目标对齐顶部安全余量：避开顶部渐变遮罩，同时严格 < 48px <= OutlineManager 最小 anchorY
const CHATGPT_TARGET_TOP_MARGIN_PX = 24
const CHATGPT_PROBE_MAX_ATTEMPTS = 24
const CHATGPT_PROBE_SETTLE_MAX_MS = 280
const CHATGPT_PROBE_SETTLE_POLL_MS = 35
const CHATGPT_TOP_PAGINATION_WAIT_MS = 2200
const CHATGPT_TOP_PAGINATION_ACTIVE_WAIT_MS = 6000
const CHATGPT_TOP_PAGINATION_MAX_WAITS = 12
const CHATGPT_SHELL_MOUNT_WAIT_MS = 900
const CHATGPT_DIL_CARD_SELECTOR = '[data-dil-response] [data-d-component="grid-item"]'

// Stage 3 前台短确认参数（首次瞬时对齐 + 捕获首波即时抖动/CM 批挂，随后无缝交接给后台守护）
const CHATGPT_STAGE3_FOREGROUND_MIN_MS = 180
const CHATGPT_STAGE3_FOREGROUND_MAX_MS = 750
const CHATGPT_STAGE3_FOREGROUND_STABLE_FRAMES = 4
const CHATGPT_STAGE3_FOREGROUND_QUIET_MS = 120
const CHATGPT_STAGE3_TOLERANCE_PX = 2
const CHATGPT_STAGE3_MAX_REACQUIRE = 3

// 后台持久事件驱动锚定守护参数（对抗 .thread-scroll-container overflow-anchor: none 下的延迟水合撑高）
const CHATGPT_BG_GUARD_MAX_MS = 8000
const CHATGPT_BG_GUARD_QUIET_MS = 1500
const CHATGPT_BG_GUARD_PENDING_RECHECK_MS = 350
const CHATGPT_BG_GUARD_TOLERANCE_PX = 2
const CHATGPT_BG_GUARD_MAX_ADJUSTMENTS = 80
const CHATGPT_BG_GUARD_BURST_WINDOW_MS = 16
const CHATGPT_BG_GUARD_MAX_BURST_ADJUSTMENTS = 4
const CHATGPT_BG_GUARD_RESIZE_TURN_LIMIT = 8
const CHATGPT_BG_GUARD_HYDRATION_CHECK_TURN_LIMIT = 3
const CHATGPT_BG_GUARD_HYDRATION_MAX_DISTANCE_PX = 6000
const CHATGPT_BG_GUARD_HYDRATION_MIN_PLAIN_LENGTH = 120
const CHATGPT_BG_GUARD_HYDRATION_MIN_WEIGHT = 360
const CHATGPT_BG_GUARD_UNHYDRATED_HEIGHT_PX = 48
const CHATGPT_BG_GUARD_HYDRATED_LARGE_HEIGHT_PX = 180
const CHATGPT_BG_GUARD_UNHYDRATED_TEXT_LENGTH = 24
const CHATGPT_BG_GUARD_EXTERNAL_SCROLL_THRESHOLD_PX = 16

// 精确消息 UUID 属性优先级（独立 closest，避免逗号选择器被外层 turn 容器遮蔽）
const CHATGPT_MESSAGE_ID_ATTRS = [
  "data-message-id",
  "data-dil-message-id",
  "data-dil-source-message-id",
  "data-chatgpt-selection-message-id",
  "data-response-body",
  "data-accepted-prompt-id",
  "data-chatgpt-search-message-ids",
] as const

const CHATGPT_NAV_CANCEL_KEYS = new Set([
  "ArrowUp",
  "ArrowDown",
  "PageUp",
  "PageDown",
  "Home",
  "End",
  " ",
  "Escape",
])

interface ChatGPTNavTargetSpec {
  kind: "user" | "heading" | "message"
  messageId: string | null
  turnKey: string | null
  visibleSlot: number | null
  level: number
  orderInMessage?: number
  occurrence?: number
  text: string
  queryIndex?: number
}

interface ChatGPTActiveNavState {
  sessionId: string
  controller: AbortController
  userAborted: boolean
  cleanupListeners: () => void
}

interface ChatGPTBackgroundAnchorGuard {
  sessionId: string
  startedAt: number
  lastActivityAt: number
  scrollContainer: HTMLElement
  observeRoot: HTMLElement
  currentTarget: HTMLElement
  spec: ChatGPTNavTargetSpec | null
  apiData: ChatGPTHistoryOutlineData | null
  controller: AbortController
  mutationObserver: MutationObserver | null
  resizeObserver: ResizeObserver | null
  observedResizeTargets: Set<Element>
  precedingResizeTargets: Set<Element>
  observedSizes: WeakMap<Element, number>
  quietTimer: ReturnType<typeof setTimeout> | null
  maxTimer: ReturnType<typeof setTimeout> | null
  deferredRafId: number | null
  expectedScrollTop: number
  lastTargetContentTop: number | null
  lastScrollHeight: number
  adjustmentCount: number
  burstWindowStart: number
  burstAdjustments: number
  reacquireCount: number
  reacquiring: boolean
  isAdjusting: boolean
  cleanupListeners: () => void
}

interface ChatGPTMountedSlotAnchor {
  messageId: string
  slot: number
  top: number
  bottom: number
  height: number
  element: HTMLElement
}

interface ChatGPTExportMessageSnapshot {
  role: "user" | "assistant"
  /** 去重键：优先用 turnId */
  turnKey: string
  /**
   * 排序键：优先用 ChatGPT 自带的 `data-testid="conversation-turn-N"` 的 N
   * （全局单调、虚拟滚动期间也不变）；缺失时为 Number.MAX_SAFE_INTEGER，
   * 由 collect 阶段的 first-seen 兜底计数器二次排序。
   */
  order: number
  content: string
}

interface ChatGPTOutlineWordCountCacheEntry {
  signature: string
  count: number
}

export class ChatGPTAdapter extends SiteAdapter {
  protected config: ChatGPTSiteConfig = CHATGPT_CONFIG
  private sessionAccessToken: string | null = null
  private sessionAccessTokenExpiresAt = 0
  private lastModelLockAttemptAt = 0
  private lastModelLockAttemptKeyword = ""
  private cachedModelDisplayNamesBySlug = new Map<string, string>()
  // 菜单打开时读到的当前选中模型 slug，菜单关闭后仍可用于本地化匹配（如 "think" vs "思考"）
  // 绑定 contextKey，切换对话/账号后自动失效；新对话页路径始终为 "/" 无法区分对话，額外用 TTL 兼容
  private lastKnownModelSlug: string | null = null
  private lastKnownModelSlugContextKey = ""
  private lastKnownModelSlugObservedAt = 0
  private outlineWordCountCache = new WeakMap<Element, ChatGPTOutlineWordCountCacheEntry>()

  // 导出快照（参考 deepseek / aistudio 方案）：避免虚拟滚动导致漏抓或重复抓取
  private exportSnapshotRoot: HTMLElement | null = null
  private exportSnapshotActive = false
  private exportBundle: ExportBundle | null = null
  // 导出采集完整性报告（通过 getExportCollectionReport 暴露给 manager）
  private exportCollectionReport: ExportCollectionReport | null = null
  // turnKey 内容兜底的唯一后缀：避免无 turnId 且内容前缀相同的 turn 在去重 Map 中互相覆盖
  private exportTurnFallbackIds = new WeakMap<HTMLElement, number>()
  private exportTurnFallbackIdCounter = 0

  // API 大纲数据源状态（单飞、冷却、解析失败熔断）
  private apiOutlineData: ChatGPTHistoryOutlineData | null = null
  private apiOutlineSessionId = ""
  private apiOutlineFetchPromise: Promise<void> | null = null
  private apiOutlineLastFetchAt = 0
  private apiOutlineLastFetchFailed = false
  private apiOutlineParseFailures = 0
  private apiOutlineRecheck: { key: string; delayMs: number; retryAt: number } | null = null

  // 四阶段精准导航状态、Stage 3 接力上下文与后台持久锚定守护
  private activeNavState: ChatGPTActiveNavState | null = null
  private backgroundAnchorGuard: ChatGPTBackgroundAnchorGuard | null = null
  private pendingStage3Target: {
    element: HTMLElement
    spec: ChatGPTNavTargetSpec
    resolvedAt: number
  } | null = null

  match(): boolean {
    return window.location.hostname.includes("chatgpt.com")
  }

  getSiteId(): string {
    return SITE_IDS.CHATGPT
  }

  getName(): string {
    return "ChatGPT"
  }

  getBuiltinConfig(): ChatGPTSiteConfig {
    return CHATGPT_CONFIG
  }

  getBuiltinConfigVersion(): number {
    return CHATGPT_CONFIG_VERSION
  }

  applyMergedConfig(config: BuiltinSiteConfig): void {
    this.config = config as ChatGPTSiteConfig
  }

  getThemeColors(): { primary: string; secondary: string } {
    return { primary: "#10a37f", secondary: "#1a7f64" }
  }

  getNativeThemeCss(): string | null {
    return getChatgptNativeThemeCss()
  }

  getQuickQuoteSupportMode() {
    return this.config.quickQuote
  }

  getNativeQuotePopoverSelectors(): string[] {
    return [...this.config.sitePrivateSelectors.nativeQuotePopover]
  }

  supportsHostThemeSync(): boolean {
    return this.config.supportsHostThemeSync
  }

  getNewTabUrl(): string {
    return "https://chatgpt.com"
  }

  getSessionId(): string {
    const conversationMatch = window.location.pathname.match(/\/c\/([a-z0-9-]+)(?:\/|$)/i)
    if (conversationMatch?.[1]) {
      return conversationMatch[1]
    }
    const dotsMatch = window.location.pathname.match(/^\/dots\/([^/]+)(?:\/|$)/i)
    if (dotsMatch?.[1]) {
      return dotsMatch[1]
    }
    return super.getSessionId()
  }

  isNewConversation(): boolean {
    const path = window.location.pathname
    return path === "/" || path === ""
  }

  isSharePage(): boolean {
    // 自有对话：/c/ID    分享对话：/share/e/ID
    return window.location.pathname.startsWith("/share/")
  }

  private isDotsRoute(): boolean {
    return /^\/dots(?:\/|$)/i.test(window.location.pathname)
  }

  private isDotsPage(): boolean {
    return /^\/dots\/[^/]+(?:\/|$)/i.test(window.location.pathname)
  }

  private isStandardConversationApiPage(): boolean {
    if (this.isSharePage()) return false
    const path = window.location.pathname
    // GPTs/项目会话挂在 /g/<gizmo>/c/<cid> 下，与 /c/<cid> 一样是用户自有对话，
    // conversations 接口导出同样可用（getSessionId 的非锚定匹配已能取出 cid）
    return (
      /^\/c\/[a-z0-9-]+(?:\/|$)/i.test(path) ||
      /^\/g\/[a-z0-9-]+\/c\/[a-z0-9-]+(?:\/|$)/i.test(path)
    )
  }

  isUserConversationPage(): boolean {
    return this.isStandardConversationApiPage() || this.isDotsPage()
  }

  override supportsAsyncOutlineNavigation(): boolean {
    return this.isStandardConversationApiPage()
  }

  override usesVirtualOutlineFill(): boolean {
    return this.isStandardConversationApiPage() && super.usesVirtualOutlineFill()
  }

  override canReclaimOutlineBookmark(signature: string, item: OutlineItem): boolean {
    if (!this.supportsAsyncOutlineNavigation()) return true
    // 旧版以挂载单元的 key 为前缀。只迁移同一单元的旧签名，不按标题猜测消息归属。
    const unit = item.element
      ?.closest("[data-content-search-unit-key]")
      ?.getAttribute("data-content-search-unit-key")
    if (!unit || !item.id) return false
    const suffix = item.id.indexOf("::h")
    return signature === unit + (suffix < 0 ? "" : item.id.slice(suffix))
  }

  /**
   * 获取当前账户标识（用于对话隔离）
   * ChatGPT 通过 localStorage.precise_location_identity 的第一个元素（空间 ID）区分，
   * 个人/团队空间互不相同，同一浏览器下不同账号也不同；_account 已无法区分个人与团队
   */
  getCurrentCid(): string | undefined {
    try {
      const raw = localStorage.getItem(CID_STORAGE_KEY)
      if (!raw) return undefined
      const parsed: unknown = JSON.parse(raw)
      if (!Array.isArray(parsed)) return undefined
      const spaceId = parsed[0]
      return typeof spaceId === "string" && spaceId.trim() ? spaceId : undefined
    } catch {
      return undefined
    }
  }

  /**
   * 旧版 cid 取自 localStorage._account（个人/团队同值，已无法用作隔离标识）。
   * 存量对话的 cid 即该值，供 ConversationManager 迁移识别。
   * 旧值可能与新的个人空间 ID 重合，迁移必须同时检查记录的归属版本。
   * 解析口径与旧版 getCurrentCid 严格一致（含非 JSON 裸字符串），否则漏迁。
   */
  getLegacyCid(): string | null {
    try {
      const account = localStorage.getItem("_account")
      if (!account) return null
      let parsed: unknown = account
      try {
        parsed = JSON.parse(account)
      } catch {
        // 非 JSON 裸字符串按原值处理
      }
      if (typeof parsed !== "string" || !parsed || parsed === "personal") {
        return null
      }
      return parsed
    } catch {
      return null
    }
  }

  // ==================== 对话管理 ====================

  private getChatGPTConversationLinks(): HTMLElement[] {
    return Array.from(
      document.querySelectorAll<HTMLElement>(this.config.conversation.itemSelector),
    ).filter((el): el is HTMLElement => Boolean(this.getChatGPTConversationId(el)))
  }

  private getChatGPTConversationId(el: Element): string | null {
    // [CHATGPT-APP-SHELL]: 优先从新版外层或自身 data-* 属性中提取 conversation ID
    const closestKey =
      typeof el.closest === "function"
        ? el
            .closest("[data-sidebar-chatgpt-conversation-key]")
            ?.getAttribute("data-sidebar-chatgpt-conversation-key") ||
          el
            .closest("[data-pinned-content-tab-drop-key]")
            ?.getAttribute("data-pinned-content-tab-drop-key")
        : null
    const dataKey =
      el.getAttribute("data-sidebar-chatgpt-conversation-key") ||
      el.getAttribute("data-pinned-content-tab-drop-key") ||
      closestKey
    if (dataKey) {
      const match = dataKey.match(/(?:^|:)conversation:([a-z0-9-]+)/i)
      if (match) return match[1]
    }

    // [LEGACY-CHATGPT-V1]: 旧版从 href 属性提取，待新版全量后清理
    const href = el.getAttribute(this.config.conversation.idFrom.attr ?? "href") || ""
    return href.match(new RegExp(this.config.conversation.idFrom.regex, "i"))?.[1] || null
  }

  private getChatGPTConversationPath(el: Element, id: string): string {
    const selector = `a[href*="/c/${id}"]`
    const link = el.closest(selector) || el.querySelector(selector)
    return link?.getAttribute("href") || this.config.conversation.urlTemplate.replace("{id}", id)
  }

  private getChatGPTConversationTitleElement(el: Element): Element | null {
    // [CHATGPT-APP-SHELL]: 新版在 .sidebar-item 或自身节点上带有 aria-label 标题
    const sidebarItem = el.matches(".sidebar-item") ? el : el.querySelector(".sidebar-item")
    if (sidebarItem?.getAttribute("aria-label")) {
      return sidebarItem
    }
    if (el.getAttribute("aria-label")) {
      return el
    }

    // [CHATGPT-APP-SHELL]: 新版跑马灯内容节点
    const marqueeTitle = el.querySelector('[data-marquee-content="true"] [dir="auto"]')
    if (marqueeTitle) return marqueeTitle

    // [LEGACY-CHATGPT-V1]: 旧版标题选择器，待新版全量后清理
    const primarySelector = this.config.conversation.titleSelector
    if (primarySelector) {
      const primary = el.querySelector(primarySelector)
      if (primary) return primary
    }

    for (const selector of this.config.sitePrivateSelectors.conversationTitleFallback) {
      const fallback = el.querySelector(selector)
      if (fallback) return fallback
    }

    return null
  }

  private extractConversationInfoFromLink(el: Element, cid?: string): ConversationInfo | null {
    const id = this.getChatGPTConversationId(el)
    if (!id) return null

    const titleEl = this.getChatGPTConversationTitleElement(el)
    const title = (titleEl?.getAttribute("aria-label") || titleEl?.textContent || "").trim()
    const isActive = this.config.conversation.activeMatch
      ? el.matches(this.config.conversation.activeMatch) ||
        Boolean(el.querySelector(this.config.conversation.activeMatch))
      : false
    const path = this.getChatGPTConversationPath(el, id)

    return {
      id,
      cid,
      title,
      url: new URL(path, this.getNewTabUrl()).href,
      isActive,
      isPinned: this.isChatGPTConversationPinned(el),
    }
  }

  private isChatGPTConversationPinned(el: Element): boolean {
    // [CHATGPT-APP-SHELL]: 新版通过 data-pinned-content-tab-drop-key 或取消置顶按钮判断
    const hasPinnedKey =
      Boolean(el.getAttribute("data-pinned-content-tab-drop-key")) ||
      (typeof el.closest === "function" &&
        Boolean(el.closest("[data-pinned-content-tab-drop-key]"))) ||
      Boolean(el.querySelector('button[aria-label*="取消置顶"], button[aria-label*="Unpin" i]'))
    if (hasPinnedKey) {
      return true
    }

    // [LEGACY-CHATGPT-V1]: 旧版置顶项不在 #history 内或含有多个 trailing 图标，待全量后清理
    const privateSelectors = this.config.sitePrivateSelectors
    const historySelector = this.config.selectors.sidebarScrollContainer
    const history = historySelector ? document.querySelector(historySelector) : null
    if (history && !history.contains(el)) {
      return true
    }

    const trailingPair = el.querySelector(privateSelectors.conversationPinnedTrailingPair)
    const trailingIcons =
      trailingPair?.querySelectorAll(privateSelectors.conversationPinnedTrailingIcon) || []
    return trailingIcons.length > 1
  }

  getConversationList(): ConversationInfo[] {
    const cid = this.getCurrentCid() || undefined
    const seenIds = new Set<string>()
    const conversations: ConversationInfo[] = []

    this.getChatGPTConversationLinks().forEach((el) => {
      const info = this.extractConversationInfoFromLink(el, cid)
      if (!info || seenIds.has(info.id)) return
      seenIds.add(info.id)
      conversations.push(info)
    })

    return conversations
  }

  getSidebarScrollContainer(): Element | null {
    // [CHATGPT-APP-SHELL]: 优先匹配新版专用侧边栏滚动容器
    const newSidebarScroll = document.querySelector("div[data-app-action-sidebar-scroll]")
    if (newSidebarScroll) return newSidebarScroll

    // [LEGACY-CHATGPT-V1]: 侧边栏滚动容器 - 通过 #history 向上查找最近的 nav 元素，待全量后清理
    const historySelector = this.config.selectors.sidebarScrollContainer
    const history = historySelector ? document.querySelector(historySelector) : null
    if (history) {
      const nav = history.closest("nav")
      if (nav) return nav
    }
    const conversationLink = this.getChatGPTConversationLinks()[0]
    const nav = conversationLink?.closest("nav")
    if (nav) return nav
    return null
  }

  getConversationObserverConfig(): ConversationObserverConfig {
    return {
      selector: this.config.conversation.itemSelector,
      shadow: this.config.conversation.shadow ?? false,
      extractInfo: (el) => {
        const cid = this.getCurrentCid() || undefined
        return this.extractConversationInfoFromLink(el, cid)
      },
      getTitleElement: (el) => this.getChatGPTConversationTitleElement(el) || el,
    }
  }

  navigateToConversation(id: string, url?: string): boolean {
    this.stopBackgroundAnchorGuard()
    this.abortActiveOutlineNavigation(true)
    const targetUrl =
      url || this.config.conversation.urlTemplate.replace("{id}", encodeURIComponent(id))
    if (this.navigateViaHistory(targetUrl)) return true
    return super.navigateToConversation(id, targetUrl)
  }

  override startNewConversation(): boolean {
    this.stopBackgroundAnchorGuard()
    this.abortActiveOutlineNavigation(true)
    return super.startNewConversation()
  }

  async deleteConversationOnSite(
    target: ConversationDeleteTarget,
  ): Promise<SiteDeleteConversationResult> {
    return this.deleteConversationOnSiteInternal(target)
  }

  async deleteConversationsOnSite(
    targets: ConversationDeleteTarget[],
  ): Promise<SiteDeleteConversationResult[]> {
    const results: SiteDeleteConversationResult[] = []
    for (let index = 0; index < targets.length; index++) {
      const target = targets[index]
      const result = await this.deleteConversationOnSiteInternal(target)
      results.push(result)

      // Failsafe: if UI fallback failed once, stop batch to avoid cascading wrong deletions.
      if (!result.success && result.reason === DELETE_REASON.UI_FAILED) {
        for (let i = index + 1; i < targets.length; i++) {
          results.push({
            id: targets[i].id,
            success: false,
            method: "none",
            reason: DELETE_REASON.BATCH_ABORTED_AFTER_UI_FAILURE,
          })
        }
        break
      }
    }
    return results
  }

  private async deleteConversationOnSiteInternal(
    target: ConversationDeleteTarget,
  ): Promise<SiteDeleteConversationResult> {
    const nativeApiResult = await this.tryDeleteViaNativeApi(target.id)
    if (nativeApiResult.success) return nativeApiResult

    const uiSuccess = await this.deleteConversationViaUi(target.id)
    return {
      id: target.id,
      success: uiSuccess,
      method: uiSuccess ? "ui" : "none",
      reason: uiSuccess ? undefined : nativeApiResult.reason || DELETE_REASON.UI_FAILED,
    }
  }

  private clearSessionAccessToken() {
    this.sessionAccessToken = null
    this.sessionAccessTokenExpiresAt = 0
  }

  private async getSessionAccessToken(forceRefresh = false): Promise<string | null> {
    const now = Date.now()
    if (
      !forceRefresh &&
      this.sessionAccessToken &&
      this.sessionAccessTokenExpiresAt > now + 5 * 1000
    ) {
      return this.sessionAccessToken
    }

    try {
      const response = await fetch("/api/auth/session", {
        method: "GET",
        credentials: "include",
      })
      if (!response.ok) {
        this.clearSessionAccessToken()
        return null
      }

      const data = (await response.json()) as Record<string, unknown>
      const tokenCandidates = [
        data?.accessToken,
        data?.access_token,
        data?.token,
        (data?.user as Record<string, unknown> | undefined)?.accessToken,
      ]
      const token =
        tokenCandidates.find((value) => typeof value === "string" && value.length > 0) || null

      if (typeof token === "string" && token.length > 0) {
        this.sessionAccessToken = token
        this.sessionAccessTokenExpiresAt = this.getAccessTokenCacheExpiresAt(token, now)
        return token
      }

      this.clearSessionAccessToken()
      return null
    } catch {
      this.clearSessionAccessToken()
      return null
    }
  }

  /**
   * access token 的缓存截止：取 JWT payload 的 exp（服务端真实有效期，实测约 10 天），
   * 预留 5 分钟余量避免边界时刻用到将过期 token；解析失败回退 5 分钟短缓存。
   * token 真失效由调用方 401/403 强制刷新重试兜底（fetchConversationApiPage / 删除链路）。
   */
  private getAccessTokenCacheExpiresAt(token: string, now: number): number {
    const fallback = now + 5 * 60 * 1000
    try {
      const payload = token.split(".")[1]
      if (!payload) return fallback
      const base64 = payload.replace(/-/g, "+").replace(/_/g, "/")
      const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4)
      const decoded = JSON.parse(atob(padded)) as { exp?: unknown }
      if (typeof decoded.exp === "number" && decoded.exp > 0) {
        return decoded.exp * 1000 - 5 * 60 * 1000
      }
    } catch {
      // 非 JWT 形态（不透明 token）：回退短缓存
    }
    return fallback
  }

  private getCookieValues(name: string): string[] {
    if (typeof document === "undefined" || !document.cookie) return []
    const prefix = `${name}=`
    const values: string[] = []
    for (const part of document.cookie.split(";")) {
      const trimmed = part.trim()
      if (!trimmed.startsWith(prefix)) continue
      const raw = trimmed.slice(prefix.length)
      try {
        values.push(decodeURIComponent(raw))
      } catch {
        values.push(raw)
      }
    }
    return values
  }

  private getCookieValue(name: string): string | null {
    return this.getCookieValues(name)[0] ?? null
  }

  private writeThemeCookie(preference: "light" | "dark" | "system"): void {
    const secureAttr =
      typeof window !== "undefined" && window.location?.protocol === "https:" ? "; Secure" : ""
    const baseAttrs = `path=/; SameSite=Lax${secureAttr}`
    const encoded = encodeURIComponent(preference)

    document.cookie = `${CHATGPT_THEME_COOKIE_NAME}=${encoded}; ${baseAttrs}; max-age=${CHATGPT_THEME_COOKIE_MAX_AGE}`

    // 若站点原先以 domain=.chatgpt.com 写入同名 cookie，host-only 写入会产生两个同名 cookie，
    // 且旧 domain cookie 按创建顺序排在前面覆盖新值；检测到重复时清掉 host-only 并原地更新 domain cookie。
    if (this.getCookieValues(CHATGPT_THEME_COOKIE_NAME).length > 1) {
      const hostname = typeof window !== "undefined" ? window.location?.hostname || "" : ""
      if (hostname === "chatgpt.com" || hostname.endsWith(".chatgpt.com")) {
        document.cookie = `${CHATGPT_THEME_COOKIE_NAME}=; ${baseAttrs}; max-age=0`
        document.cookie = `${CHATGPT_THEME_COOKIE_NAME}=${encoded}; domain=.chatgpt.com; ${baseAttrs}; max-age=${CHATGPT_THEME_COOKIE_MAX_AGE}`
      }
    }
  }

  private resolveSystemThemeMode(): "light" | "dark" {
    return typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-color-scheme: dark)").matches
      ? "dark"
      : "light"
  }

  private getChatgptAccountId(): string | null {
    try {
      const raw = localStorage.getItem("_account")
      if (!raw) return null
      const parsed = JSON.parse(raw)
      if (typeof parsed !== "string" || !parsed || parsed === "personal") {
        return null
      }
      return parsed
    } catch {
      return null
    }
  }

  /** 站点原生 backend-api 请求头（删除/导出共用同一认证链路） */
  private buildNativeApiHeaders(
    token: string,
    options?: { json?: boolean },
  ): Record<string, string> {
    const headers: Record<string, string> = {
      accept: "*/*",
      authorization: `Bearer ${token}`,
    }

    if (options?.json) {
      headers["content-type"] = "application/json"
    }

    const accountId = this.getChatgptAccountId()
    if (accountId) {
      headers["chatgpt-account-id"] = accountId
    }

    const deviceId = this.getCookieValue("oai-did")
    if (deviceId) {
      headers["oai-device-id"] = deviceId
    }

    const language = document.documentElement.lang || navigator.language
    if (language) {
      headers["oai-language"] = language
    }

    return headers
  }

  private async performNativeDeleteRequest(
    endpoint: string,
    token: string,
    method: "PATCH" | "DELETE" = "PATCH",
  ): Promise<Response> {
    const headers = this.buildNativeApiHeaders(token, { json: method === "PATCH" })

    return fetch(endpoint, {
      method,
      headers,
      body: method === "PATCH" ? JSON.stringify({ is_visible: false }) : undefined,
      credentials: "include",
    })
  }

  private async isConversationAlreadyGone(id: string): Promise<boolean> {
    const row = await this.findConversationRowWithRetry(id)
    return !row
  }

  private syncSidebarAfterRemoteDelete(id: string) {
    const row = this.findConversationRow(id)
    if (!row) return
    // [LEGACY-CHATGPT-V1] li / [CHATGPT-APP-SHELL] [role='listitem']
    const container = row.closest("li, [role='listitem']") || row
    container.remove()
  }

  private toDeleteApiHttpReason(status: number): string {
    switch (status) {
      case 401:
      case 403:
        return "delete_api_unauthorized"
      case 404:
        return "delete_api_not_found"
      case 429:
        return "delete_api_rate_limited"
      default:
        return `delete_api_http_${status}`
    }
  }

  private async tryDeleteViaNativeApi(id: string): Promise<SiteDeleteConversationResult> {
    let token = await this.getSessionAccessToken()
    if (!token) {
      return {
        id,
        success: false,
        method: "none",
        reason: DELETE_REASON.API_TOKEN_MISSING,
      }
    }

    const requestWithRetry = async (
      endpoint: string,
      method: "PATCH" | "DELETE" = "PATCH",
    ): Promise<Response> => {
      let response = await this.performNativeDeleteRequest(endpoint, token, method)
      if (response.status === 401 || response.status === 403) {
        token = await this.getSessionAccessToken(true)
        if (!token) {
          this.clearSessionAccessToken()
          return response
        }
        response = await this.performNativeDeleteRequest(endpoint, token, method)
      }
      return response
    }

    const encodedId = encodeURIComponent(id)
    const endpoints = [
      `/backend-api/conversation/${encodedId}`,
      `/backend-api/conversations/${encodedId}`,
    ]

    try {
      let lastStatus: number | null = null

      for (const endpoint of endpoints) {
        let response = await requestWithRetry(endpoint, "PATCH")
        lastStatus = response.status

        if (response.ok) {
          this.syncSidebarAfterRemoteDelete(id)
          return { id, success: true, method: "api" }
        }

        if (response.status === 405) {
          response = await requestWithRetry(endpoint, "DELETE")
          lastStatus = response.status
          if (response.ok) {
            this.syncSidebarAfterRemoteDelete(id)
            return { id, success: true, method: "api" }
          }
        }

        if (response.status === 404) {
          continue
        }

        if (response.status === 401 || response.status === 403) {
          this.clearSessionAccessToken()
        }

        return {
          id,
          success: false,
          method: "api",
          reason: this.toDeleteApiHttpReason(response.status),
        }
      }

      if (lastStatus === 404 && (await this.isConversationAlreadyGone(id))) {
        this.syncSidebarAfterRemoteDelete(id)
        return { id, success: true, method: "api" }
      }

      return {
        id,
        success: false,
        method: "api",
        reason:
          lastStatus === 404
            ? DELETE_REASON.API_NOT_FOUND_BUT_VISIBLE
            : this.toDeleteApiHttpReason(lastStatus ?? 0),
      }
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") {
        return {
          id,
          success: false,
          method: "api",
          reason: "delete_api_timeout",
        }
      }
      return {
        id,
        success: false,
        method: "api",
        reason: DELETE_REASON.API_REQUEST_FAILED,
      }
    }
  }

  private async deleteConversationViaUi(id: string): Promise<boolean> {
    const row = await this.findConversationRowWithRetry(id)
    if (!row) return false

    const menuButton = await this.findConversationMenuButton(row, id)
    if (!menuButton) return false

    document.body.click()
    await this.sleep(50)
    this.simulateClick(menuButton)

    const deleteMenuItem = await this.waitForDeleteMenuItem(menuButton)
    if (!deleteMenuItem) return false
    this.simulateClick(deleteMenuItem)

    const confirmButton = await this.waitForDeleteConfirmButton()
    if (confirmButton) {
      this.simulateClick(confirmButton)
    }

    return this.waitForConversationRemoved(id, 4000)
  }

  private async findConversationRowWithRetry(id: string): Promise<HTMLElement | null> {
    const firstTry = this.findConversationRow(id)
    if (firstTry) return firstTry

    await this.loadAllConversations()
    await this.sleep(200)
    return this.findConversationRow(id)
  }

  private findConversationRow(id: string): HTMLElement | null {
    // 新版侧边栏的 href 可能是绝对 URL（https://chatgpt.com/c/...），
    // 统一按对话 ID 匹配，兼容相对与绝对两种写法。
    return (
      this.getChatGPTConversationLinks().find(
        (link) => this.getChatGPTConversationId(link) === id,
      ) || null
    )
  }

  private async findConversationMenuButton(
    row: HTMLElement,
    id: string,
  ): Promise<HTMLElement | null> {
    const actionSelectors = this.config.sitePrivateSelectors.conversationActionButton

    const itemContainer = this.findConversationItemContainer(row, id)
    const rawCandidates = [
      itemContainer,
      // [LEGACY-CHATGPT-V1] li / [CHATGPT-APP-SHELL] [role='listitem']
      row.closest("li, [role='listitem']"),
      row.parentElement,
      row,
    ] as Array<Element | null>
    const candidates = rawCandidates.filter(
      (node, index, all) => !!node && all.indexOf(node) === index,
    ) as HTMLElement[]

    for (let attempt = 0; attempt < 8; attempt++) {
      candidates.forEach((element) => {
        element.dispatchEvent(new MouseEvent("mouseenter", { bubbles: true }))
        element.dispatchEvent(new MouseEvent("mousemove", { bubbles: true }))
      })

      for (const candidate of candidates) {
        const button = this.findFirstInScope(candidate, actionSelectors, (el) =>
          this.isMenuButtonForConversation(el, id, itemContainer || candidate),
        )
        if (button) return button
      }
      await this.sleep(100)
    }
    return null
  }

  private findConversationItemContainer(row: HTMLElement, id: string): HTMLElement | null {
    let current: HTMLElement | null = row
    let fallback: HTMLElement | null = null

    for (let depth = 0; depth < 8 && current; depth++) {
      const links = Array.from(
        current.querySelectorAll<HTMLElement>(this.config.conversation.itemSelector),
      )
      // 如果当前节点自身即为匹配项（如 App-Shell 的 div[data-sidebar-chatgpt-conversation-key]）
      if (
        typeof current.matches === "function" &&
        current.matches(this.config.conversation.itemSelector)
      ) {
        links.push(current)
      }
      const hasTargetLink = links.some((link) => this.getChatGPTConversationId(link) === id)
      if (hasTargetLink) {
        if (!fallback && links.length === 1) {
          fallback = current
        }

        const hasActionButton = !!current.querySelector(
          this.config.sitePrivateSelectors.conversationActionIndicator,
        )
        if (links.length === 1 && hasActionButton) {
          return current
        }
      }

      // [LEGACY-CHATGPT-V1]: current.id === "history" 待全量后清理
      // [CHATGPT-APP-SHELL]: data-app-action-sidebar-scroll
      if (
        current.id === "history" ||
        Boolean(current.getAttribute("data-app-action-sidebar-scroll"))
      )
        break
      current = current.parentElement
    }

    // [LEGACY-CHATGPT-V1] li / [CHATGPT-APP-SHELL] [role='listitem']
    return (
      fallback ||
      (row.closest("li, [role='listitem']") as HTMLElement | null) ||
      row.parentElement ||
      row
    )
  }

  private findFirstInScope(
    scope: ParentNode,
    selector: string,
    predicate?: (element: HTMLElement) => boolean,
  ): HTMLElement | null {
    const elements = Array.from(scope.querySelectorAll(selector)) as HTMLElement[]
    for (const element of elements) {
      if (!this.isVisible(element)) continue
      if (predicate && !predicate(element)) continue
      return element
    }
    return null
  }

  private isMenuButtonForConversation(
    button: HTMLElement,
    id: string,
    container: HTMLElement,
  ): boolean {
    if (!container.contains(button)) return false

    const targetRow = this.findConversationRow(id)

    // [LEGACY-CHATGPT-V1]: li 待全量后清理
    // [CHATGPT-APP-SHELL]: [role="listitem"]
    const owner = button.closest("li, [role='listitem']")
    if (owner) {
      if (targetRow && (owner === targetRow || owner.contains(targetRow))) {
        return true
      }
      const ownerLinks = Array.from(
        owner.querySelectorAll<HTMLElement>(this.config.conversation.itemSelector),
      )
      if (
        ownerLinks.length === 1 &&
        this.getChatGPTConversationId(ownerLinks[0]) === id &&
        owner.contains(targetRow || button)
      ) {
        return true
      }
    }

    if (targetRow && (container === targetRow || container.contains(targetRow))) {
      return true
    }

    const linksInContainer = Array.from(
      container.querySelectorAll<HTMLElement>(this.config.conversation.itemSelector),
    )
    return (
      linksInContainer.length === 1 && this.getChatGPTConversationId(linksInContainer[0]) === id
    )
  }

  private getMenuContainerFromTrigger(trigger: HTMLElement): HTMLElement | null {
    const controlledId = trigger.getAttribute("aria-controls") || trigger.getAttribute("aria-owns")
    if (controlledId) {
      const controlled = document.getElementById(controlledId)
      if (controlled) return controlled
    }

    const visibleMenus = Array.from(
      document.querySelectorAll(this.config.sitePrivateSelectors.conversationMenu),
    ) as HTMLElement[]
    let nearest: HTMLElement | null = null
    let nearestDistance = Number.POSITIVE_INFINITY
    const triggerRect = trigger.getBoundingClientRect()
    const triggerCenterX = triggerRect.left + triggerRect.width / 2
    const triggerCenterY = triggerRect.top + triggerRect.height / 2

    for (const menu of visibleMenus) {
      if (!this.isVisible(menu)) continue
      const rect = menu.getBoundingClientRect()
      const centerX = rect.left + rect.width / 2
      const centerY = rect.top + rect.height / 2
      const distance = Math.hypot(centerX - triggerCenterX, centerY - triggerCenterY)
      if (distance < nearestDistance) {
        nearestDistance = distance
        nearest = menu
      }
    }

    return nearest
  }

  private async waitForDeleteMenuItem(
    menuTrigger: HTMLElement,
    timeout = 2500,
  ): Promise<HTMLElement | null> {
    const start = Date.now()
    while (Date.now() - start < timeout) {
      const menuScope = this.getMenuContainerFromTrigger(menuTrigger)
      const scopedMenuItems = menuScope
        ? (Array.from(
            menuScope.querySelectorAll(this.config.sitePrivateSelectors.conversationMenuItem),
          ) as HTMLElement[])
        : []
      const fallbackMenuItems = Array.from(
        document.querySelectorAll(this.config.sitePrivateSelectors.conversationMenuItem),
      ) as HTMLElement[]
      const menuItems = scopedMenuItems.length > 0 ? scopedMenuItems : fallbackMenuItems

      for (const item of menuItems) {
        if (!this.isVisible(item)) continue
        const text = (item.textContent || "").trim().toLowerCase()
        if (DELETE_CONFIRM_KEYWORDS.some((keyword) => text.includes(keyword.toLowerCase()))) {
          return item
        }
      }
      await this.sleep(80)
    }
    return null
  }

  private async waitForDeleteConfirmButton(timeout = 2500): Promise<HTMLElement | null> {
    const start = Date.now()
    while (Date.now() - start < timeout) {
      const buttons = Array.from(document.querySelectorAll("button")) as HTMLElement[]
      for (const button of buttons) {
        if (!this.isVisible(button)) continue
        const text = (button.textContent || "").trim().toLowerCase()
        if (DELETE_CONFIRM_KEYWORDS.some((keyword) => text.includes(keyword.toLowerCase()))) {
          return button
        }
      }
      await this.sleep(80)
    }
    return null
  }

  private async waitForConversationRemoved(id: string, timeout = 3000): Promise<boolean> {
    const start = Date.now()
    while (Date.now() - start < timeout) {
      if (!this.findConversationRow(id)) {
        return true
      }
      await this.sleep(80)
    }
    return false
  }

  private isVisible(element: Element | null): element is HTMLElement {
    if (!(element instanceof HTMLElement)) return false
    if (!element.isConnected) return false
    const style = window.getComputedStyle(element)
    if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0) {
      return false
    }
    const rect = element.getBoundingClientRect()
    return rect.width > 0 && rect.height > 0
  }

  private async sleep(ms: number): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, ms))
  }

  getSessionName(): string | null {
    // 尝试从页面标题获取
    const title = this.getDocumentConversationTitle(DEFAULT_TITLE)
    if (title && title !== DEFAULT_TITLE) {
      return title.replace(` | ${DEFAULT_TITLE}`, "").replace(` - ${DEFAULT_TITLE}`, "").trim()
    }
    return super.getSessionName()
  }

  getConversationTitle(): string | null {
    if (this.isDotsRoute()) {
      const { dotsSidebarActiveItem, dotsProfileTitle } = this.config.sitePrivateSelectors
      const sidebarItem = document.querySelector(dotsSidebarActiveItem)
      const sidebarTitle = (
        sidebarItem?.querySelector(".text-fade-truncate")?.textContent || sidebarItem?.textContent
      )?.trim()
      if (sidebarTitle) return sidebarTitle

      const profileTitles = Array.from(document.querySelectorAll(dotsProfileTitle))
      const visibleProfileTitle = profileTitles
        .find((el) => el instanceof HTMLElement && this.isResponseContainerVisible(el))
        ?.textContent?.trim()
      if (visibleProfileTitle) return visibleProfileTitle

      return this.getSessionName()
    }

    // 从侧边栏获取当前选中项
    const activeMatch = this.config.conversation.activeMatch
    // [CHATGPT-TURN-KEY]: 新结构 aria-current="page" 挂在内层 .sidebar-item 上，
    // 外层会话项自身 matches 不到，需要同时查后代
    const selected = activeMatch
      ? this.getChatGPTConversationLinks().find(
          (link) => link.matches(activeMatch) || link.querySelector(activeMatch),
        )
      : undefined
    const title = selected
      ? this.getChatGPTConversationTitleElement(selected)?.textContent?.trim()
      : null
    if (title) return title
    return this.getSessionName()
  }

  getLatestReplyText(): string | null {
    const container = this.findCurrentResponseContainer()
    if (!container) return null

    // ChatGPT 的回复通常在 [data-message-author-role="assistant"] 中
    const responses = container.querySelectorAll(this.config.selectors.assistantResponse)
    if (responses.length === 0) return null

    const lastResponse = responses[responses.length - 1]
    const markdownContainer =
      lastResponse.querySelector(this.config.sitePrivateSelectors.assistantMarkdown) || lastResponse
    const clone = markdownContainer.cloneNode(true) as HTMLElement
    clone
      .querySelectorAll(this.config.sitePrivateSelectors.exportCleanup)
      .forEach((node) => node.remove())
    this.normalizeChatGPTCodeBlocksForExport(clone)

    const markdown = htmlToMarkdown(clone).trim()
    if (markdown) {
      return markdown
    }

    return this.extractTextWithLineBreaks(clone)
  }

  // ==================== 页面宽度控制 ====================

  getWidthSelectors() {
    return this.config.widthSelectors.map((selector) => ({ ...selector }))
  }

  getUserQueryWidthSelectors() {
    // ChatGPT 用户消息气泡使用 CSS 变量 --user-chat-width 控制宽度
    // 需要在 :root 级别设置变量，然后会自动应用到 .user-message-bubble-color
    return [
      {
        selector: this.config.sitePrivateSelectors.userQueryWidthRoot,
        property: "--user-chat-width",
        noCenter: true,
      },
      {
        selector: `${CHATGPT_NEW_UX_SCOPE} [data-user-message-bubble="true"]`,
        property: "--user-chat-width",
        noCenter: true,
      },
    ]
  }

  getPanelAvoidanceConfig(): PanelAvoidanceConfig {
    const privateSelectors = this.config.sitePrivateSelectors
    return {
      scopeSelector: `:is(${privateSelectors.panelScope}):not(main main)`,
      scopeEachMatch: true,
      obstacleSelectors: [...privateSelectors.panelObstacle],
      widthSelectors: [
        {
          selector: privateSelectors.panelThreadContentWidth,
          property: "max-width",
          extraCss: "width: 100% !important; min-width: 0 !important;",
        },
        {
          selector: privateSelectors.panelThreadLegacyWidth,
          property: "max-width",
          extraCss: "width: 100% !important; min-width: 0 !important;",
        },
        {
          selector: privateSelectors.panelComposerFormWidth,
          property: "max-width",
          extraCss: "width: 100% !important; min-width: 0 !important;",
        },
        {
          selector: privateSelectors.panelLibraryComposerFormWidth,
          property: "max-width",
          extraCss: "width: 100% !important; min-width: 0 !important;",
        },
        ...CHATGPT_NEW_UX_WIDTH_SELECTORS,
        // 避免避让规则里继承的 --thread-content-max-width: 100% 把 DIL 表格拉满
        // container query 容器（issue #1037）；px 目标值原样生效。
        CHATGPT_DIL_TABLE_WIDTH_SELECTOR,
      ],
      insetSelectors: [
        {
          selector: `${CHATGPT_HOME_UX_SCOPE} [role="main"][class*="[container-name:home-main-content]"]`,
          insetMode: "edge",
          extraCss:
            "box-sizing: border-box !important; width: 100% !important; max-width: 100% !important; min-width: 0 !important;",
        },
        {
          selector: `${CHATGPT_NEW_UX_SCOPE} .thread-scroll-container[data-app-action-timeline-scroll]`,
          insetMode: "edge",
          extraCss:
            "box-sizing: border-box !important; width: 100% !important; max-width: 100% !important; min-width: 0 !important;",
        },
        {
          selector: `${CHATGPT_NEW_UX_SCOPE} [data-thread-scroll-footer="true"]`,
          leftProperty: "left",
          rightProperty: "right",
          insetMode: "edge",
          extraCss:
            "width: auto !important; max-width: none !important; min-width: 0 !important; box-sizing: border-box !important;",
        },
        {
          selector: `${CHATGPT_NEW_UX_SCOPE} .messaging-root > .workspace`,
          insetMode: "edge",
          extraCss:
            "box-sizing: border-box !important; width: 100% !important; max-width: 100% !important; min-width: 0 !important;",
        },
        {
          selector: privateSelectors.panelNewChatHeadingInset,
          insetMode: "edge",
          extraCss:
            "box-sizing: border-box; width: 100% !important; max-width: 100% !important; min-width: 0 !important;",
        },
        {
          selector: privateSelectors.panelThreadInset,
          insetMode: "edge",
          extraCss:
            "box-sizing: border-box; width: 100% !important; max-width: 100% !important; min-width: 0 !important;",
        },
        {
          selector: privateSelectors.panelCanvasDialogInset,
          applySide: "right",
          insetMode: "edge",
          extraCss: "box-sizing: border-box !important; min-width: 0 !important;",
        },
        {
          selector: privateSelectors.panelLibraryShellInset,
          insetMode: "edge",
          extraCss: "box-sizing: border-box !important; min-width: 0 !important;",
        },
        {
          selector: privateSelectors.panelLibraryComposerWrapperInset,
          leftProperty: "left",
          rightProperty: "right",
          insetMode: "edge",
          extraCss:
            "translate: none !important; transform: none !important; width: auto !important; max-width: none !important; min-width: 0 !important; box-sizing: border-box !important;",
        },
      ],
      defaultWidth: "768px",
      gap: 16,
    }
  }

  getZenModeConfig() {
    return this.cloneZenModeConfig(this.config.zenMode)
  }

  getCleanModeConfig(): ZenModeConfig | null {
    return this.cloneZenModeConfig(this.config.cleanMode)
  }

  private cloneZenModeConfig(config: ZenModeConfig): ZenModeConfig {
    const { hide, preserveFlow, rootClass, styles } = config
    return {
      ...(hide ? { hide: [...hide] } : {}),
      ...(preserveFlow ? { preserveFlow: [...preserveFlow] } : {}),
      ...(rootClass ? { rootClass: { ...rootClass } } : {}),
      ...(styles ? { styles: styles.map((style) => ({ ...style })) } : {}),
    }
  }

  getMarkdownFixerConfig(): MarkdownFixerConfig {
    return {
      selector: this.config.sitePrivateSelectors.markdownFixerParagraph,
      fixSpanContent: false,
      shouldSkip: (element) => {
        if (!this.isGenerating()) return false

        // 查找当前元素所属的消息容器
        const messageContainer = element.closest(this.config.selectors.assistantResponse)
        if (!messageContainer) return false

        // 查找页面上最后一个 AI 消息容器（即正在生成的那个）
        const allMessages = document.querySelectorAll(this.config.selectors.assistantResponse)
        const lastMessage = allMessages[allMessages.length - 1]

        // 如果当前元素位于正在生成的消息中，强制跳过（等待生成结束后通过重试机制修复）
        return messageContainer === lastMessage
      },
    }
  }

  // ==================== 输入框操作 ====================

  getTextareaSelectors(): string[] {
    return [...this.config.selectors.textarea]
  }

  getSubmitKeyConfig(): { key: "Enter" | "Ctrl+Enter" } {
    return { key: this.config.input.submitKey ?? "Enter" }
  }

  getSubmitButtonSelectors(): string[] {
    return [...this.config.selectors.submitButton]
  }

  private resolveHomeSubmitFormToSuppress(submitButton: HTMLElement): HTMLFormElement | null {
    const button =
      submitButton.tagName.toUpperCase() === "BUTTON"
        ? submitButton
        : (submitButton.closest("button") as HTMLElement | null)
    if (!button) return null

    const explicitType = (button as Partial<HTMLButtonElement>).type || button.getAttribute("type")
    if (explicitType && explicitType.toLowerCase() !== "submit") {
      return null
    }

    const associatedForm = (button as Partial<HTMLButtonElement>).form ?? button.closest("form")
    if (!associatedForm || !associatedForm.matches(CHATGPT_HOME_SUBMIT_FORM_SELECTOR)) {
      return null
    }

    return associatedForm
  }

  /**
   * 点击提交按钮。
   * ChatGPT 新版 App-Shell 首页（data-composer-placement="home"）中，发送按钮的 React onClick
   * 会直接调用 submitControlPrompt 且未 preventDefault()；同步 JS click() 在非空调用栈上运行，
   * 浏览器会紧接着同步派发原生 form submit，导致二次空提交并损坏首页草稿锁（#1040）。
   * 注意：已有会话页（data-composer-placement="thread"）与旧版 composer 依赖 form submit 发送，
   * 因此仅在首页 composer 的 submit 按钮同步 click 期间临时拦截 form submit，并在 finally 立即移除。
   */
  clickSubmitButton(submitButton: HTMLElement): void {
    const homeForm = this.resolveHomeSubmitFormToSuppress(submitButton)
    if (!homeForm) {
      submitButton.click()
      return
    }

    const suppressFormSubmit = (event: Event) => {
      event.preventDefault()
      event.stopImmediatePropagation()
    }

    homeForm.addEventListener("submit", suppressFormSubmit, true)
    try {
      submitButton.click()
    } finally {
      homeForm.removeEventListener("submit", suppressFormSubmit, true)
    }
  }

  isValidTextarea(element: HTMLElement): boolean {
    if (!this.isTextareaVisible(element)) return false
    if (isInsideOphelUi(element)) return false
    return element.matches(this.config.sitePrivateSelectors.validTextarea)
  }

  insertPrompt(content: string): boolean {
    // ChatGPT 使用 contenteditable div 作为输入框
    const editor = this.textarea
    if (!editor) return false

    if (!editor.isConnected) {
      this.textarea = null
      return false
    }

    editor.focus()
    if (document.activeElement !== editor && !editor.contains(document.activeElement)) {
      console.warn("[Ophel] insertPrompt: focus failed")
      return false
    }

    try {
      // 输入框为空时跳过 selectAll：空选择是全文档样式重算的触发点之一，
      // 长对话页面上单次可达数十毫秒
      const hasExistingContent =
        editor.tagName === "TEXTAREA"
          ? (editor as HTMLTextAreaElement).value.length > 0
          : (editor.textContent?.length ?? 0) > 0
      if (hasExistingContent) {
        document.execCommand("selectAll", false, undefined)
      }
      // Firefox 的 insertText 不会把 \n 拆成段落节点，ProseMirror 重新解析 DOM 时换行会被折叠丢失，
      // 改为显式插入 <p> 段落结构；Chrome 的 insertText 行为正常，保持原路径避免回归
      const isFirefox = /firefox/i.test(navigator.userAgent)
      const success =
        isFirefox && editor.tagName !== "TEXTAREA"
          ? document.execCommand("insertHTML", false, buildParagraphHtml(content))
          : document.execCommand("insertText", false, content)
      if (!success) throw new Error("execCommand returned false")
    } catch {
      // 回退：直接设置内容
      if (editor.tagName === "TEXTAREA") {
        ;(editor as HTMLTextAreaElement).value = content
      } else {
        editor.textContent = content
      }
      editor.dispatchEvent(new Event("input", { bubbles: true }))
    }
    return true
  }

  clearTextarea(): void {
    if (!this.textarea) return
    if (!this.textarea.isConnected) {
      this.textarea = null
      return
    }

    this.textarea.focus()
    if (this.textarea.tagName === "TEXTAREA") {
      ;(this.textarea as HTMLTextAreaElement).value = ""
    } else {
      document.execCommand("selectAll", false, undefined)
      document.execCommand("delete", false, undefined)
    }
    this.textarea.dispatchEvent(new Event("input", { bubbles: true }))
  }

  // ==================== 滚动容器 ====================

  private isScrollableOverflowY(element: HTMLElement): boolean {
    const overflowY = window.getComputedStyle(element).overflowY
    return overflowY === "auto" || overflowY === "scroll" || overflowY === "overlay"
  }

  getScrollContainer(): HTMLElement | null {
    // ChatGPT 聊天内容的滚动容器
    // 保留的旧对话 surface 是 0x0 零尺寸但 scrollHeight 仍大于 clientHeight，
    // 且在 DOM 序上先于当前对话，必须先按可见性过滤；同时校验 overflowY，
    // 避免命中带 scrollbar-gutter 类名但不可滚的外层容器。
    const seen = new Set<HTMLElement>()
    const visibleCandidates: HTMLElement[] = []
    for (const selector of this.config.selectors.scrollContainer) {
      for (const el of Array.from(document.querySelectorAll(selector))) {
        if (!(el instanceof HTMLElement) || seen.has(el)) continue
        seen.add(el)
        if (!this.isResponseContainerVisible(el)) continue
        if (el.closest("nav, aside")) continue
        if (el.scrollHeight <= el.clientHeight) continue
        visibleCandidates.push(el)
      }
    }

    const explicitScrollable = visibleCandidates.find((el) => this.isScrollableOverflowY(el))
    if (explicitScrollable) {
      return explicitScrollable
    }
    if (visibleCandidates.length > 0) {
      return visibleCandidates[0]
    }

    // 回退：查找 scrollHeight 最大的可滚动 div
    const allDivs = document.querySelectorAll("div")
    let bestContainer: HTMLElement | null = null
    let maxScrollHeight = 0
    for (const div of Array.from(allDivs)) {
      if (!(div instanceof HTMLElement)) continue
      if (!this.isResponseContainerVisible(div)) continue
      if (div.closest("nav, aside")) continue
      if (
        this.isScrollableOverflowY(div) &&
        div.scrollHeight > div.clientHeight &&
        div.scrollHeight > maxScrollHeight
      ) {
        maxScrollHeight = div.scrollHeight
        bestContainer = div
      }
    }
    return bestContainer
  }

  /**
   * 统一程序化瞬时滚动原语：
   * 通过 __bypassLock 绕过主世界 preventAutoScroll 劫持，避免滚动被拦截导致定位回弹，
   * 并主动派发 scroll 事件唤醒 ChatGPT 虚拟列表窗口重算。
   */
  private scrollContainerInstant(
    container: HTMLElement,
    top: number,
    options?: { dispatchScrollEvent?: boolean },
  ): number {
    const maxScroll = Math.max(0, container.scrollHeight - container.clientHeight)
    const clamped = Math.min(maxScroll, Math.max(0, Number.isFinite(top) ? top : 0))
    if (typeof container.scrollTo === "function") {
      container.scrollTo({
        top: clamped,
        behavior: "instant",
        ...({ __bypassLock: true } as Record<string, unknown>),
      } as ScrollToOptions)
    } else {
      container.scrollTop = clamped
    }
    if (options?.dispatchScrollEvent !== false) {
      container.dispatchEvent(new Event("scroll", { bubbles: true }))
    }
    return container.scrollTop
  }

  getResponseContainerSelector(): string {
    return this.config.selectors.responseContainer
  }

  getChatContentSelectors(): string[] {
    return [...this.config.selectors.chatContent]
  }

  // ==================== 大纲提取 ====================

  getUserQuerySelector(): string {
    if (this.isCodexTaskPage()) {
      return `${this.config.selectors.userQuery}, ${this.config.sitePrivateSelectors.codexTaskUserQuery}`
    }

    return this.config.selectors.userQuery
  }

  getInlineBookmarkStyles(): string | null {
    const actions = this.config.sitePrivateSelectors.dotsUserMessageActions.trim()
    if (!actions) return null

    // ChatGPT Dots 用户气泡的原生操作栏（回复/表情回应）绝对定位在气泡左侧（right: calc(100% + 9px)），
    // 与页内收藏星标（left: -24px; width: 20px）重叠；仅在注入星标时将操作栏左移让位。
    return `
      .messaging-root article.message-row.self:not(.assistant):not([data-dot-message="true"]) .message-body[data-gh-inline-bookmark] > :is(${actions}) {
        margin-right: 28px !important;
      }
    `
  }

  private isCodexTaskPage(): boolean {
    return /^\/(?:s\/cd_[^/]+|codex\/cloud\/tasks\/task_[^/]+)/i.test(window.location.pathname)
  }

  private getDotsOutlineContainer(): HTMLElement | null {
    if (!this.isDotsRoute()) return null

    const matches = Array.from(
      document.querySelectorAll(this.config.sitePrivateSelectors.dotsMessageContainer),
    ).filter((el): el is HTMLElement => el instanceof HTMLElement)
    return matches.find((el) => this.isResponseContainerVisible(el)) ?? matches[0] ?? null
  }

  private getCodexTaskOutlineContainer(): Element | null {
    if (!this.isCodexTaskPage()) return null

    const markdown = document.querySelector(this.config.sitePrivateSelectors.codexTaskMarkdown)
    if (!markdown) return null

    const parent = markdown.parentElement
    if (parent?.querySelector(this.config.sitePrivateSelectors.codexTaskUserQuery)) {
      return parent
    }

    return markdown
  }

  /**
   * 新版 App-Shell 切换对话后会把上一个对话的 main surface 隐藏保留在 DOM 里，
   * querySelector 首个匹配会命中旧对话容器，导致大纲/导出永远停在第一个对话。
   * 统一从所有匹配中挑第一个可见容器；都不可见时退回首个匹配，保持旧行为兜底。
   */
  private findCurrentResponseContainer(): HTMLElement | null {
    const dotsContainer = this.getDotsOutlineContainer()
    if (dotsContainer) return dotsContainer

    const matches = Array.from(
      document.querySelectorAll(this.getResponseContainerSelector()),
    ).filter((el): el is HTMLElement => el instanceof HTMLElement)
    return matches.find((el) => this.isResponseContainerVisible(el)) ?? matches[0] ?? null
  }

  private isResponseContainerVisible(el: HTMLElement): boolean {
    if (el.closest('[hidden], [aria-hidden="true"], [inert]')) return false
    // 实测：切换对话后旧 surface 以 0x0 零尺寸占位保留（display 仍为 flex），
    // display/visibility 判定无法识别，必须用实际布局尺寸
    const rect = el.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return false
    const style = window.getComputedStyle(el)
    return (
      style.display !== "none" && style.visibility !== "hidden" && style.visibility !== "collapse"
    )
  }

  /**
   * 新版界面切换对话会隐藏/替换整个 main surface：观察固定容器会在切换后失效，
   * 改为观察 body（mutation 回调本身有防抖），保证任何容器替换都能触发大纲刷新。
   */
  getObserveTarget(): Element | null {
    return document.body
  }

  private getOutlineExtractionContainer(): Element | null {
    return this.getCodexTaskOutlineContainer() || this.findCurrentResponseContainer()
  }

  private findUserQueryTextContainer(element: Element): {
    container: Element
    isDotsMessage: boolean
  } | null {
    const userQueryTextSelector = this.config.sitePrivateSelectors.userQueryText
    if (userQueryTextSelector) {
      if (element.matches(userQueryTextSelector)) {
        return { container: element, isDotsMessage: false }
      }
      const nested = element.querySelector(userQueryTextSelector)
      if (nested) return { container: nested, isDotsMessage: false }
    }

    const dotsMessageTextSelector = this.config.sitePrivateSelectors.dotsMessageText
    if (dotsMessageTextSelector) {
      if (element.matches(dotsMessageTextSelector)) {
        return { container: element, isDotsMessage: true }
      }
      const nested = element.querySelector(dotsMessageTextSelector)
      if (nested) return { container: nested, isDotsMessage: true }
    }

    return null
  }

  extractUserQueryText(element: Element): string {
    const matched = this.findUserQueryTextContainer(element)

    if (matched) {
      if (matched.isDotsMessage) {
        return this.extractTextWithLineBreaks(matched.container, true).trim()
      }
      return this.extractTextWithLineBreaks(matched.container).trim()
    }

    return this.extractTextWithLineBreaks(element).trim()
  }

  extractUserQueryMarkdown(element: Element): string {
    const matched = this.findUserQueryTextContainer(element)
    if (!matched) {
      return this.extractUserQueryText(element).trim()
    }

    const clone = matched.container.cloneNode(true) as HTMLElement
    clone
      .querySelectorAll(
        `${this.config.sitePrivateSelectors.srOnly}, [data-markdown-copy="exclude"]`,
      )
      .forEach((node) => node.remove())
    this.normalizeChatGPTCodeBlocksForExport(clone)

    // 纠正 ChatGPT 官方对用户问题中代码块的不规范渲染：
    // 新版 ChatGPT 可能会把 ```yaml 渲染为 <code>yaml\nflag: false</code> 且无 language-* 类名。
    clone.querySelectorAll("pre code").forEach((codeEl) => {
      if (codeEl.className.includes("language-")) {
        return
      }

      const text = codeEl.textContent || ""
      const lines = text.split("\n")
      if (lines.length > 1) {
        const firstLine = lines[0].trim().toLowerCase()
        const secondLine = lines[1].trim().toLowerCase()

        // 首行是已知语言，且第二行不是已知语言（为了防范列举语言的普通列表如 python\njava\njs 被误伤）
        if (KNOWN_LANGUAGES.has(firstLine) && !KNOWN_LANGUAGES.has(secondLine)) {
          codeEl.className = `language-${firstLine}`
          codeEl.textContent = lines.slice(1).join("\n")
        }
      }
    })

    const markdown = htmlToMarkdown(clone).trim()
    if (markdown) {
      return markdown
    }

    return this.extractUserQueryText(matched.container).trim()
  }

  extractUserQueryExportContent(element: Element): string {
    if (this.isExportSnapshotElement(element)) {
      return element.textContent?.trim() || ""
    }
    const markdown = this.extractUserQueryMarkdown(element).trim()
    return markdown || this.extractUserQueryText(element)
  }

  /**
   * 覆盖基类的助手回复提取：导出快照模式下直接返回保存的文本，
   * 避免再走 htmlToMarkdown 把已经是 markdown 的内容二次转换。
   */
  extractAssistantResponseText(element: Element): string {
    if (this.isExportSnapshotElement(element)) {
      return element.textContent?.trim() || ""
    }
    return super.extractAssistantResponseText(element)
  }

  private isExportSnapshotElement(element: Element): boolean {
    return element.hasAttribute(CHATGPT_EXPORT_ROLE_ATTR)
  }

  /**
   * 检查元素是否应跳过（屏幕阅读器专用元素或标记为非正文复制的 UI 控件）
   * ChatGPT 使用 .sr-only 标记屏幕阅读器辅助文本，Dots 使用 data-markdown-copy="exclude" 标记发言人/操作栏等装饰节点
   */
  private shouldSkipElement(element: Element): boolean {
    return (
      element.matches(this.config.sitePrivateSelectors.srOnly) ||
      Boolean(element.closest('[data-markdown-copy="exclude"]'))
    )
  }

  /**
   * 覆盖基类：提取文本时过滤掉 .sr-only / [data-markdown-copy="exclude"] 元素；
   * Dots 渲染态 HTML（whitespace-normal）开启 collapseInlineWhitespace 折叠节点间格式化空白，
   * 避免大量缩进空格在 200 字符截断前挤掉正文内容，同时保留 <pre>/<code> 内部缩进。
   */
  protected extractTextWithLineBreaks(element: Element, collapseInlineWhitespace = false): string {
    const result: string[] = []
    const blockTags = new Set([
      "div",
      "p",
      "li",
      "h1",
      "h2",
      "h3",
      "h4",
      "h5",
      "h6",
      "pre",
      "blockquote",
      "tr",
      "section",
      "article",
    ])

    const trimTrailingInlineSpace = () => {
      if (!collapseInlineWhitespace || result.length === 0) return
      result[result.length - 1] = result[result.length - 1].replace(/ +$/, "")
    }

    const walk = (node: Node, insidePre: boolean) => {
      if (node.nodeType === Node.TEXT_NODE) {
        const raw = node.textContent || ""
        if (collapseInlineWhitespace && !insidePre) {
          let collapsed = raw.replace(/\s+/g, " ")
          const prev = result[result.length - 1]
          if (!prev || prev.endsWith(" ") || prev.endsWith("\n")) {
            collapsed = collapsed.replace(/^ /, "")
          }
          if (collapsed) {
            result.push(collapsed)
          }
        } else {
          result.push(raw)
        }
      } else if (node.nodeType === Node.ELEMENT_NODE) {
        const el = node as Element
        const tag = el.tagName.toLowerCase()

        // 跳过 .sr-only 与非正文复制元素
        if (this.shouldSkipElement(el)) return

        // <br> 直接换行
        if (tag === "br") {
          if (!insidePre) trimTrailingInlineSpace()
          result.push("\n")
          return
        }

        const nextInsidePre = insidePre || tag === "pre" || tag === "code"

        // 遍历子节点
        for (const child of el.childNodes) {
          walk(child, nextInsidePre)
        }

        // 块级元素结束后加换行
        if (blockTags.has(tag) && result.length > 0) {
          if (!nextInsidePre) trimTrailingInlineSpace()
          const lastChar = result[result.length - 1]
          if (lastChar && !lastChar.endsWith("\n")) {
            result.push("\n")
          }
        }
      }
    }

    walk(element, false)
    return result
      .join("")
      .replace(/\n{3,}/g, "\n\n")
      .trim()
  }

  replaceUserQueryContent(element: Element, html: string): boolean {
    // ChatGPT 用户消息结构：
    // .user-message-bubble-color > .whitespace-pre-wrap (原文本)
    const textContainer = element.querySelector(this.config.sitePrivateSelectors.userQueryText)
    if (!textContainer) return false

    // 检查是否已经处理过
    if (textContainer.nextElementSibling?.classList.contains("gh-user-query-markdown")) {
      return false
    }

    // 隐藏原内容
    ;(textContainer as HTMLElement).style.display = "none"

    // 创建渲染容器
    const rendered = document.createElement("div")
    rendered.className = "gh-user-query-markdown gh-markdown-preview"
    rendered.innerHTML = html

    // 插入到原容器后面
    textContainer.after(rendered)
    return true
  }

  getExportConfig(): ExportConfig {
    if (this.exportSnapshotActive) {
      return {
        userQuerySelector: CHATGPT_EXPORT_USER_SELECTOR,
        assistantResponseSelector: CHATGPT_EXPORT_ASSISTANT_SELECTOR,
        turnSelector: CHATGPT_EXPORT_TURN_SELECTOR,
        useShadowDOM: false,
      }
    }

    return { ...this.config.export }
  }

  getAssistantMermaidSupportMode() {
    return this.config.mermaidSupport
  }

  // ==================== 导出生命周期 ====================

  async prepareConversationExport(context: ExportLifecycleContext): Promise<unknown> {
    this.clearExportSnapshot()
    this.exportBundle = null
    this.exportCollectionReport = null

    const exportAssetCollector =
      context.format === "markdown" && context.packaging === "zip"
        ? createExportAssetCollector()
        : null

    // 会话页统一优先走 conversations 接口拿全量历史（markdown 源文本，公式/代码
    // 零损耗，无需滚动分页）；接口不可用或无法证明历史完整时回退滚动收集。
    // Dots 对话（/dots/<id>）不是标准 conversations 接口会话，直接走 DOM 导出。
    const apiCid = this.isStandardConversationApiPage() ? this.getSessionId() : ""
    const apiMessages = apiCid
      ? await this.collectApiExportMessageSnapshots(apiCid, exportAssetCollector)
      : null
    if (apiMessages?.length) {
      this.mountExportSnapshot(apiMessages)
      this.exportBundle = {
        messages: apiMessages.map(({ role, content }) => ({ role, content })),
        assets: exportAssetCollector?.assets,
      }
      return { count: apiMessages.length }
    }

    // 接口路径不可用且 DOM 历史未预加载（manager 因 apiFirstExport 跳过了预加载）：
    // 返回 null 让导出流程补做预加载后重试，避免在只加载了部分历史的 DOM 上
    // 滚动采集得到不完整的导出
    if (context.domHistoryPreloaded === false) return null

    const responseRoot = this.findCurrentResponseContainer() || (document.body as HTMLElement)
    const scrollContainer = this.getScrollContainer() || responseRoot

    let messages =
      scrollContainer instanceof HTMLElement
        ? await this.collectExportMessageSnapshots(scrollContainer, exportAssetCollector)
        : this.readVisibleExportMessageSnapshots(responseRoot, exportAssetCollector)

    if (messages.length === 0 && scrollContainer !== responseRoot) {
      messages = this.readVisibleExportMessageSnapshots(responseRoot, exportAssetCollector)
    }

    if (messages.length === 0 && responseRoot !== document.body) {
      messages = this.readVisibleExportMessageSnapshots(document, exportAssetCollector)
    }

    if (messages.length === 0) {
      return null
    }

    this.mountExportSnapshot(messages)

    this.exportBundle = {
      messages: messages.map(({ role, content }) => ({ role, content })),
      assets: exportAssetCollector?.assets,
    }

    return { count: messages.length }
  }

  supportsExportByConversationId(): boolean {
    return true
  }

  protected async fetchConversationExportMessagesById(
    context: ExportLifecycleContext,
    collector?: ExportAssetCollector,
  ): Promise<ExportMessage[] | null> {
    const snapshots = await this.collectApiExportMessageSnapshots(context.conversationId, collector)
    return snapshots?.map(({ role, content }) => ({ role, content })) ?? null
  }

  async extractExportBundle(_context: ExportLifecycleContext): Promise<ExportBundle | null> {
    return this.exportBundle
  }

  async extractExportMessages(_context: ExportLifecycleContext) {
    return this.exportBundle?.messages ?? null
  }

  async restoreConversationAfterExport(
    _context: ExportLifecycleContext,
    _state: unknown,
  ): Promise<void> {
    this.clearExportSnapshot()
    this.exportBundle = null
  }

  getExportCollectionReport(): ExportCollectionReport | null {
    return this.exportCollectionReport
  }

  /**
   * 会话页统一优先走 conversations 接口拿全量 markdown（公式/代码零损耗、无需
   * 滚动收集）；接口是纯服务端数据源，与 DOM 世代无关，新老版本均可用。
   * 接口不可用或无法证明历史完整时返回 null，回退滚动收集。
   * 翻页：沿 page_info.start_cursor 向前（before 参数），直至 has_previous_page=false。
   * cid 由调用方显式传入：导出目标可能不是当前页面显示的对话。
   */
  private async collectApiExportMessageSnapshots(
    cid: string,
    collector?: ExportAssetCollector | null,
  ): Promise<ChatGPTExportMessageSnapshot[] | null> {
    if (!cid) return null

    try {
      const pages: unknown[] = []
      let cursor: string | undefined
      let reachedHistoryStart = false
      for (let pageIndex = 0; pageIndex < CHATGPT_API_EXPORT_MAX_PAGES; pageIndex += 1) {
        const payload = await this.fetchConversationApiPage(cid, cursor)
        if (payload === null) return null
        const page = parseChatGPTHistoryPage(payload)
        if (!page || page.sessionId !== cid) return null
        pages.push(payload)
        if (!page.pageInfo.hasPreviousPage) {
          reachedHistoryStart = true
          break
        }
        cursor = page.pageInfo.startCursor
      }
      // 达到翻页上限仍有更早历史：无法证明历史完整，回退滚动收集而不是静默截断
      if (!reachedHistoryStart) return null

      const parsed = parseChatGPTHistoryExport(pages)
      if (!parsed || parsed.sessionId !== cid) return null

      const snapshots: ChatGPTExportMessageSnapshot[] = []
      for (const [index, message] of parsed.messages.entries()) {
        const blocks: string[] = []
        if (message.text) blocks.push(message.text)
        blocks.push(...(await this.renderApiExportAttachments(message, collector)))
        const content = this.normalizeExportMessageContent(blocks.join("\n\n"))
        if (!content) continue
        snapshots.push({
          role: message.role,
          turnKey: `api:${message.role}:${index}`,
          order: index + 1,
          content,
        })
      }
      return snapshots.length > 0 ? snapshots : null
    } catch (error) {
      console.warn("[ChatGPTAdapter] Failed to collect api export payload:", error)
      return null
    }
  }

  /**
   * 把接口消息里的附件/图片指针渲染为 markdown 块。
   * 指针（file-service:// / sediment://）与附件 id 统一经
   * backend-api/files/{id}/download 换签名下载地址；单个失败只跳过该附件，
   * 不影响整次导出。
   */
  private async renderApiExportAttachments(
    message: ChatGPTHistoryExportMessage,
    collector?: ExportAssetCollector | null,
  ): Promise<string[]> {
    if (message.attachments.length === 0 && message.imageAssetPointers.length === 0) {
      return []
    }

    const siteId = this.getSiteId()
    const blocks: string[] = []
    const imageSources: { source: string; alt: string; extensionHint?: string }[] = []
    const fileAttachments: { kind: "file"; name: string; source?: string; type?: string }[] = []
    const seenFileIds = new Set<string>()

    for (const attachment of message.attachments) {
      if (seenFileIds.has(attachment.id)) continue
      seenFileIds.add(attachment.id)
      const url = await this.fetchChatGPTFileDownloadUrl(attachment.id)
      if (attachment.mimeType.startsWith("image/")) {
        if (url) imageSources.push({ source: url, alt: attachment.name || "image" })
      } else {
        fileAttachments.push({
          kind: "file",
          name: attachment.name || "attachment",
          source: url ?? undefined,
          type: attachment.mimeType || attachment.name,
        })
      }
    }

    for (const item of message.imageAssetPointers) {
      const fileId = this.extractApiFileId(item.pointer)
      if (!fileId || seenFileIds.has(fileId)) continue
      seenFileIds.add(fileId)
      const url = await this.fetchChatGPTFileDownloadUrl(fileId)
      if (url) imageSources.push({ source: url, alt: item.alt, extensionHint: item.mimeType })
    }

    for (const image of imageSources) {
      const markdown = formatExportImageMarkdown(image, collector || undefined, {
        siteId,
        role: message.role,
        category: message.role === "user" ? "uploaded-image" : "generated-image",
        fallbackAlt: message.role === "user" ? "uploaded image" : "generated image",
      })
      if (markdown) blocks.push(markdown)
    }

    if (fileAttachments.length > 0) {
      const fileMarkdown = formatExportFileAttachments(fileAttachments, collector || undefined, {
        siteId,
        role: message.role,
      }).join("\n")
      if (fileMarkdown) blocks.push(`**Attachments:**\n\n${fileMarkdown}`)
    }

    return blocks
  }

  /** file-service://file-XXX / sediment://file_YYY → file id；裸 id 原样返回。 */
  private extractApiFileId(pointer: string): string {
    const schemeEnd = pointer.indexOf("://")
    const raw = schemeEnd >= 0 ? pointer.slice(schemeEnd + 3) : pointer
    return raw.split(/[?#]/)[0].trim()
  }

  /** backend-api/files/{id}/download 换签名下载地址；失败返回 null（调用方跳过该附件）。 */
  private async fetchChatGPTFileDownloadUrl(fileId: string): Promise<string | null> {
    try {
      const response = await this.fetchNativeApiWithAuth(
        `${window.location.origin}/backend-api/files/${encodeURIComponent(fileId)}/download`,
      )
      if (!response?.ok) return null
      const data = (await response.json()) as Record<string, unknown>
      const url = data?.download_url
      return typeof url === "string" && url ? url : null
    } catch {
      return null
    }
  }

  /** 拉取 conversations 接口单页；token 缺失返回 null，HTTP 失败抛错（401/403 强制刷新重试一次） */
  private async fetchConversationApiPage(cid: string, cursor?: string): Promise<unknown | null> {
    const response = await this.fetchNativeApiWithAuth(this.buildConversationApiUrl(cid, cursor))
    if (!response) return null
    if (!response.ok) {
      throw new Error(`conversations api responded ${response.status}`)
    }
    return response.json()
  }

  /** 带认证的站点原生接口 GET；token 缺失返回 null，401/403 强制刷新重试一次。 */
  private async fetchNativeApiWithAuth(url: string): Promise<Response | null> {
    let token = await this.getSessionAccessToken()
    if (!token) return null

    let response = await fetch(url, {
      headers: this.buildNativeApiHeaders(token),
      credentials: "include",
    })
    if (response.status === 401 || response.status === 403) {
      token = await this.getSessionAccessToken(true)
      if (!token) return null
      response = await fetch(url, {
        headers: this.buildNativeApiHeaders(token),
        credentials: "include",
      })
    }
    return response
  }

  private buildConversationApiUrl(cid: string, cursor?: string): string {
    const params = new URLSearchParams({
      num_turns: String(CHATGPT_API_PAGE_TURNS),
      include_has_versions: "true",
    })
    if (cursor) params.set("before", cursor)
    return `${window.location.origin}/backend-api/conversations/${encodeURIComponent(cid)}?${params}`
  }

  /**
   * 检测当前可见对话顶部是否存在服务端历史翻页加载指示器。
   * 新版结构在 [data-thread-find-target="conversation"] 顶部、首个虚拟 turn 之前
   * 渲染 [data-loading-indicator]（伴随 sr-only“正在加载更早的消息…”）。
   */
  private hasTopHistoryLoadingIndicator(root?: ParentNode | null): boolean {
    const scope = root ?? this.findCurrentResponseContainer()
    if (!scope) return false
    const conversationRoot =
      scope.querySelector('[data-thread-find-target="conversation"]') || scope
    const indicators = Array.from(conversationRoot.querySelectorAll("[data-loading-indicator]"))
    if (indicators.length === 0) return false

    const firstTurn = conversationRoot.querySelector(
      '[data-virtualized-turn], [data-turn-key], section[data-turn], [data-testid^="conversation-turn-"]',
    )
    for (const indicator of indicators) {
      if (!(indicator instanceof HTMLElement)) continue
      if (this.isExcludedChatGPTNode(indicator)) continue
      // 排除分享按钮等控件内的 loading indicator
      if (indicator.closest("button, header, form")) continue
      // 排除自身或祖先被 display:none / visibility:hidden 折叠隐藏的指示器
      const style = window.getComputedStyle(indicator)
      if (style.display === "none" || style.visibility === "hidden") continue
      const rect = indicator.getBoundingClientRect()
      if (rect.width <= 0 && rect.height <= 0) continue
      if (firstTurn) {
        if (firstTurn.compareDocumentPosition(indicator) & Node.DOCUMENT_POSITION_PRECEDING) {
          return true
        }
      } else {
        return true
      }
    }
    return false
  }

  /**
   * 历史起点未加载完：
   * - 新版结构：对话顶部仍存在历史加载指示器（[data-loading-indicator]）；
   * - 旧版结构：DOM 中最早的 conversation-turn-N 仍 N > 1。
   */
  hasUnloadedConversationHistory(): boolean {
    const responseContainer = this.findCurrentResponseContainer()
    if (this.hasTopHistoryLoadingIndicator(responseContainer)) {
      return true
    }

    const turns = this.getAllTurnShellsSorted()
    if (turns.length === 0) return false
    const firstTurnNumber = this.getExportTurnSortIndex(turns[0])
    // [CHATGPT-TURN-KEY]: 最新结构彻底移除了 conversation-turn-N（data-turn-key 无序号），
    // 顶部无 loading indicator 且整页都没有 N 时视为已到达历史起点。
    if (
      firstTurnNumber === Number.MAX_SAFE_INTEGER &&
      !(responseContainer ?? document).querySelector('[data-testid^="conversation-turn-"]')
    ) {
      return false
    }
    if (firstTurnNumber === Number.MAX_SAFE_INTEGER) return true
    return firstTurnNumber > 1
  }

  /**
   * 会话页可走 conversations 接口导出全量历史（接口与 DOM 世代无关，新老版本
   * 均可用），无需 DOM 预加载；其余页面（首页、Dots 等）维持导出前的滚顶预加载。
   */
  canSkipExportHistoryPreload(): boolean {
    return super.canSkipExportHistoryPreload() && this.isStandardConversationApiPage()
  }

  /**
   * turn 的稳定 ID：旧结构为 data-turn-id / data-turn-id-container，新结构为 data-turn-key，
   * Dots 消息行为 article.message-row[data-message-id]。
   * 传入的可能是 resolveExportTurnElement 解析后的内层挂载节点（data-content-search-turn-key
   * 与外层 data-turn-key 值不同），必须回溯到外层 shell 取 canonical id，
   * 否则导出采集的"已收集 id 集合"与"shell 缺失检测"会对不上，导致重复补抓与快照串键。
   */
  private getExportTurnShellId(turn: HTMLElement): string {
    const direct =
      turn.getAttribute("data-turn-id") ||
      turn.getAttribute("data-turn-id-container") ||
      turn.getAttribute("data-turn-key") ||
      ""
    if (direct) return direct
    // [CHATGPT-DOTS]: Dots 消息行以 article.message-row[data-message-id] 作为 turn 容器
    if (turn.matches("article.message-row[data-message-id]")) {
      return turn.getAttribute("data-message-id") || ""
    }
    // [CHATGPT-TURN-KEY]: 内层挂载节点回溯外层 shell
    const outer = turn.closest("[data-turn-key]")
    return outer?.getAttribute("data-turn-key") || ""
  }

  /** 消息单元的角色：旧结构读 data-message-author-role，新结构读 unit-key，Dots 读 article.message-row。 */
  private getChatGPTMessageRole(message: Element): "user" | "assistant" | null {
    const authorRole = message.getAttribute("data-message-author-role")
    if (authorRole === "user" || authorRole === "assistant") return authorRole
    // [CHATGPT-TURN-KEY]: data-content-search-unit-key="<turnKey>:<idx>:<role>"
    const unitKey = message.getAttribute("data-content-search-unit-key") || ""
    if (unitKey.endsWith(":user")) return "user"
    if (unitKey.endsWith(":assistant")) return "assistant"
    // [CHATGPT-DOTS]: Orbit/Calpico 消息行通过 .self / data-dot-message / .assistant 区分发送方
    const dotsRow = message.closest("article.message-row")
    if (dotsRow) {
      if (
        dotsRow.getAttribute("data-dot-message") === "true" ||
        dotsRow.classList.contains("assistant")
      ) {
        return "assistant"
      }
      if (dotsRow.classList.contains("self")) {
        return "user"
      }
      return "assistant"
    }
    return null
  }

  private getAuthorMessageSelector(): string {
    return [this.config.selectors.userQuery, this.config.selectors.assistantResponse].join(", ")
  }

  /**
   * 按 turn shell 目标驱动的快照采集。
   *
   * 关键观察（60 轮样本 + 新版页面实测）：
   * - 所有 turn 的 shell 始终留在 DOM；新版结构中离屏 turn 只剩外层
   *   `<div data-turn-id-container data-is-intersecting="false">` 空壳（带
   *   `--last-known-height` / `--estimated-turn-height` 高度占位），内层
   *   `section[data-turn][data-testid=conversation-turn-N]` 仅挂载后出现；
   * - 离屏 turn 的 `[data-message-author-role]` 节点不在 DOM 里——
   *   仅当滚动到附近 ChatGPT 才会真正挂载内容；
   * - 旧方案按 `scrollTop = top` 步进扫描，受 scroll anchoring 干扰会跳过大量 turn。
   *
   * 因此：先一次性枚举所有 turn shell（querySelectorAll 顺序即 DOM 顺序），
   * 然后逐个 `scrollIntoView({ block: "center" })` 触发挂载，每个 turn 单独等待
   * 内容出现再抓取。已挂载的 turn 跳过滚动直接抓，把 N 次滚动开销摊平到不滚的部分。
   */
  private async collectExportMessageSnapshots(
    scrollContainer: HTMLElement,
    collector?: ExportAssetCollector | null,
  ): Promise<ChatGPTExportMessageSnapshot[]> {
    const originalScrollTop = scrollContainer.scrollTop
    const collected = new Map<string, ChatGPTExportMessageSnapshot>()
    // 兜底排序键：仅在某 turn 缺少 conversation-turn-N（snapshot.order === MAX_SAFE_INTEGER）时使用
    const firstSeenOrder = new Map<string, number>()
    let firstSeenCounter = 0

    const recordSnapshots = (snapshots: ChatGPTExportMessageSnapshot[]): void => {
      for (const snapshot of snapshots) {
        if (!firstSeenOrder.has(snapshot.turnKey)) {
          firstSeenOrder.set(snapshot.turnKey, firstSeenCounter++)
        }
        const existing = collected.get(snapshot.turnKey)
        if (!existing) {
          collected.set(snapshot.turnKey, snapshot)
          continue
        }
        const order = Math.min(existing.order, snapshot.order)
        if (snapshot.content.length > existing.content.length) {
          collected.set(snapshot.turnKey, { ...snapshot, order })
        } else if (order !== existing.order) {
          collected.set(snapshot.turnKey, { ...existing, order })
        }
      }
    }

    // 内容挂载后仍在分块渲染（textContent 持续增长）时立即提取会得到截断内容；
    // 仅对本次刚滚出来的 turn 额外等一个稳定帧，命中预算上限仍在增长则记为疑似截断。
    let truncationSuspects = 0
    const settleAndRecord = async (turn: HTMLElement): Promise<void> => {
      if (!(await this.waitForTurnContentSettled(turn))) {
        truncationSuspects += 1
      }
      const resolved = this.resolveExportTurnElement(turn)
      recordSnapshots(this.extractTurnExportSnapshots(resolved, null, collector))
    }

    try {
      const turns = this.getAllTurnShellsSorted()

      if (turns.length === 0) {
        // 罕见兜底：连一个 turn shell 都找不到（站点结构变更/旧版）。退回到当前可见快照。
        recordSnapshots(this.readVisibleExportMessageSnapshots(scrollContainer, collector))
      } else {
        // First pass：按 conversation-turn-N 顺序逐个滚动 / 抓取
        for (const turn of turns) {
          const wasMounted = this.turnHasMountedMessage(turn)
          if (!wasMounted) {
            this.scrollTurnIntoView(turn)
            scrollContainer.dispatchEvent(new Event("scroll", { bubbles: true }))
            await this.waitForTurnMessageMounted(turn, 900)
          }
          if (this.turnHasMountedMessage(turn)) {
            if (wasMounted) {
              const resolved = this.resolveExportTurnElement(turn)
              recordSnapshots(this.extractTurnExportSnapshots(resolved, null, collector))
            } else {
              await settleAndRecord(turn)
            }
          }
        }

        // Retry pass：第一遍没挂载成功的 turn 给更长 timeout 再试一次
        const collectedTurnIds = this.extractCollectedTurnIds(collected)
        const missingTurns = turns.filter((turn) => {
          const turnId = this.getExportTurnShellId(turn)
          return turnId.length > 0 && !collectedTurnIds.has(turnId)
        })

        if (missingTurns.length > 0) {
          // 给 ChatGPT 喘口气；连续快速滚动可能让 IntersectionObserver 处理不过来
          await this.sleep(200)
          for (const turn of missingTurns) {
            this.scrollTurnIntoView(turn)
            scrollContainer.dispatchEvent(new Event("scroll", { bubbles: true }))
            await this.waitForTurnMessageMounted(turn, 1800)
            if (this.turnHasMountedMessage(turn)) {
              await settleAndRecord(turn)
            }
          }
        }

        // 连续性补抓：conversation-turn-N 是连续整数，缺号即漏抓（含起始 N > 1 的
        // 历史未加载场景）。对仍能定位到 shell 的缺口定向补一轮；补不回的进报告。
        const missingNumbers = this.findMissingExportTurnNumbers(collected)
        if (missingNumbers.length > 0) {
          const missingSet = new Set(missingNumbers)
          const gapTurns = turns.filter((turn) => missingSet.has(this.getExportTurnSortIndex(turn)))
          for (const turn of gapTurns) {
            this.scrollTurnIntoView(turn)
            scrollContainer.dispatchEvent(new Event("scroll", { bubbles: true }))
            await this.waitForTurnMessageMounted(turn, 1800)
            if (this.turnHasMountedMessage(turn)) {
              await settleAndRecord(turn)
            }
          }
        }
      }

      this.exportCollectionReport = this.buildExportCollectionReport(
        collected,
        truncationSuspects > 0,
      )
    } finally {
      scrollContainer.scrollTop = originalScrollTop
      scrollContainer.dispatchEvent(new Event("scroll", { bubbles: true }))
    }

    // 排序：先按 conversation-turn-N（snapshot.order）；两个 turn 同 N（不应发生）
    // 或都缺失 N 时，用 first-seen 计数器兜底。
    return Array.from(collected.values()).sort((a, b) => {
      if (a.order !== b.order) return a.order - b.order
      const aFallback = firstSeenOrder.get(a.turnKey) ?? Number.MAX_SAFE_INTEGER
      const bFallback = firstSeenOrder.get(b.turnKey) ?? Number.MAX_SAFE_INTEGER
      return aFallback - bFallback
    })
  }

  /** 列出当前 DOM 中所有 turn 的 shell，按 conversation-turn-N 升序（无 N 的离屏壳排在最后，保持稳定 DOM 序）。 */
  private getAllTurnShellsSorted(): HTMLElement[] {
    // scrollContainer 在 ChatGPT 上未必包含 #thread（它可能是后者的祖先 / 兄弟节点），
    // 用响应容器选择器作为查询根更稳。
    const root: ParentNode = this.findCurrentResponseContainer() || document
    const candidates = Array.from(
      root.querySelectorAll(this.config.sitePrivateSelectors.exportTurnContainer),
    ).filter((element): element is HTMLElement => {
      if (!(element instanceof HTMLElement)) return false
      if (element.closest(`[${CHATGPT_EXPORT_ROOT_ATTR}]`)) return false
      if (element.closest(".gh-root, .gh-main-panel")) return false
      // 本地新草稿的占位容器，不是真实 turn
      if (element.getAttribute("data-turn-id-container") === "client-created-root") return false
      return true
    })

    // 嵌套去重：若候选 A 包含另一个候选 B，则保留 B
    const innermost = candidates.filter(
      (candidate) => !candidates.some((other) => other !== candidate && candidate.contains(other)),
    )

    return innermost.sort((a, b) => this.getExportTurnSortIndex(a) - this.getExportTurnSortIndex(b))
  }

  /**
   * 枚举到的 shell 可能是新版结构的外层占位 div；挂载后真实内容在内层
   * section[data-turn] 上（归属判断、conversation-turn-N、data-turn-id 都在内层）。
   * 提取前解析到最内层挂载 turn，取不到就原样返回。
   */
  private resolveExportTurnElement(turn: HTMLElement): HTMLElement {
    if (turn.matches(CHATGPT_EXPORT_MOUNTED_TURN_SELECTOR)) return turn
    const inner = turn.querySelector(CHATGPT_EXPORT_MOUNTED_TURN_SELECTOR)
    return inner instanceof HTMLElement ? inner : turn
  }

  /** turn 是否已挂载真实内容（不是只剩 shell）。 */
  private turnHasMountedMessage(turn: HTMLElement): boolean {
    const message = turn.querySelector(this.config.sitePrivateSelectors.exportMountedMessage)
    if (message instanceof HTMLElement) {
      if (message.textContent && message.textContent.trim()) {
        return true
      }

      if (this.hasExportableChatGPTImage(message)) {
        return true
      }
    }

    if (this.hasExportableChatGPTImage(turn)) return true

    return this.getDeepResearchIframe(turn) !== null
  }

  /** scrollIntoView 触发后轮询等待 turn 内的真实 message 节点挂载好。 */
  private async waitForTurnMessageMounted(turn: HTMLElement, timeoutMs: number): Promise<boolean> {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      if (this.turnHasMountedMessage(turn)) return true
      await this.sleep(50)
    }
    return false
  }

  /**
   * 内容挂载确认后再等一个"稳定帧"：长 markdown 会分块渲染，textContent 仍在增长时
   * 立即提取会得到截断内容。最多轮询 3 轮（约 360ms），返回 false 表示到上限仍在增长
   * （疑似截断，计入完整性报告的 hasTruncated）。
   */
  private async waitForTurnContentSettled(turn: HTMLElement): Promise<boolean> {
    let lastLength = -1
    for (let round = 0; round < 3; round += 1) {
      const length = turn.textContent?.length ?? 0
      if (length === lastLength) return true
      lastLength = length
      await this.sleep(120)
    }
    return (turn.textContent?.length ?? 0) === lastLength
  }

  /** 已收集快照中的 conversation-turn-N 序号集合（忽略无 N 的兜底项）。 */
  private getCollectedTurnNumbers(
    collected: Map<string, ChatGPTExportMessageSnapshot>,
  ): Set<number> {
    const numbers = new Set<number>()
    for (const snapshot of collected.values()) {
      if (snapshot.order !== Number.MAX_SAFE_INTEGER) numbers.add(snapshot.order)
    }
    return numbers
  }

  /** turn-N 连续性缺口：起始 N > 1 说明历史分页未加载完；中间缺号说明采集丢失。 */
  private findMissingExportTurnNumbers(
    collected: Map<string, ChatGPTExportMessageSnapshot>,
  ): number[] {
    const numbers = this.getCollectedTurnNumbers(collected)
    if (numbers.size === 0) return []
    let max = 0
    for (const n of numbers) max = Math.max(max, n)
    const missing: number[] = []
    for (let n = 1; n <= max; n += 1) {
      if (!numbers.has(n)) missing.push(n)
    }
    return missing
  }

  /** 把连续缺号压缩成区间描述，避免历史未加载时产生几百条锚点记录。 */
  private compressMissingTurnNumbers(missing: number[]): string[] {
    if (missing.length === 0) return []
    const ranges: string[] = []
    let start = missing[0]
    let prev = missing[0]
    const flush = (): void => {
      ranges.push(start === prev ? `turn-${start}` : `turn-${start}..turn-${prev}`)
    }
    for (let i = 1; i < missing.length; i += 1) {
      const n = missing[i]
      if (n === prev + 1) {
        prev = n
        continue
      }
      flush()
      start = n
      prev = n
    }
    flush()
    return ranges
  }

  private buildExportCollectionReport(
    collected: Map<string, ChatGPTExportMessageSnapshot>,
    hasTruncated: boolean,
  ): ExportCollectionReport {
    const numbers = this.getCollectedTurnNumbers(collected)
    if (numbers.size === 0) {
      return {
        expectedCount: null,
        collectedCount: collected.size,
        missingAnchors: [],
        hasTruncated,
      }
    }
    let max = 0
    for (const n of numbers) max = Math.max(max, n)
    return {
      expectedCount: max,
      collectedCount: numbers.size,
      missingAnchors: this.compressMissingTurnNumbers(this.findMissingExportTurnNumbers(collected)),
      hasTruncated,
    }
  }

  /** 无 turnId 时给内容兜底 key 追加按元素稳定、跨 turn 唯一的后缀，避免同内容前缀的 turn 互相覆盖。 */
  private getExportTurnFallbackId(turn: HTMLElement): number {
    let id = this.exportTurnFallbackIds.get(turn)
    if (id === undefined) {
      id = this.exportTurnFallbackIdCounter++
      this.exportTurnFallbackIds.set(turn, id)
    }
    return id
  }

  /** 容错地把 turn 滚到视口中央。 */
  private scrollTurnIntoView(turn: HTMLElement): void {
    try {
      turn.scrollIntoView({
        block: "center",
        behavior: "instant",
      } as ScrollIntoViewOptions)
    } catch {
      turn.scrollIntoView({ block: "center" })
    }
  }

  /** 从已 collected 的 snapshot.turnKey（形如 `user:turn:<id>` / `assistant:turn:<id>`）反查出 turnId 集合。 */
  private extractCollectedTurnIds(
    collected: Map<string, ChatGPTExportMessageSnapshot>,
  ): Set<string> {
    const ids = new Set<string>()
    for (const key of collected.keys()) {
      const match = /^(?:user|assistant):turn:(.+)$/.exec(key)
      if (match) ids.add(match[1])
    }
    return ids
  }

  private readVisibleExportMessageSnapshots(
    container: ParentNode,
    collector?: ExportAssetCollector | null,
  ): ChatGPTExportMessageSnapshot[] {
    const referenceContainer =
      container instanceof HTMLElement ? container : this.findCurrentResponseContainer()

    const turns = this.findExportTurnContainers(container)
    if (turns.length === 0) {
      // 极端兜底：找不到 turn 包装层时按扁平 message 抓取（最少不会漏内容）
      return Array.from(container.querySelectorAll(this.getAuthorMessageSelector()))
        .filter((element): element is HTMLElement => {
          if (!(element instanceof HTMLElement)) return false
          if (element.closest(`[${CHATGPT_EXPORT_ROOT_ATTR}]`)) return false
          if (element.closest(".gh-root, .gh-main-panel")) return false
          return true
        })
        .map((message) => this.extractExportMessageSnapshot(message, referenceContainer, collector))
        .filter((message): message is ChatGPTExportMessageSnapshot => message !== null)
    }

    const snapshots: ChatGPTExportMessageSnapshot[] = []
    for (const turn of turns) {
      const turnSnapshots = this.extractTurnExportSnapshots(
        this.resolveExportTurnElement(turn),
        referenceContainer,
        collector,
      )
      snapshots.push(...turnSnapshots)
    }
    return snapshots
  }

  /**
   * 找出当前可见区域内的 turn 容器。
   * 挂载态结构：<section data-turn="user|assistant" data-turn-id="..." data-testid="conversation-turn-N">；
   * 离屏只剩外层 <div data-turn-id-container="..."> 空壳（老版可能只有 [data-testid^="conversation-turn"]）。
   */
  private findExportTurnContainers(container: ParentNode): HTMLElement[] {
    const candidates = Array.from(
      container.querySelectorAll(this.config.sitePrivateSelectors.exportTurnContainer),
    ).filter((element): element is HTMLElement => {
      if (!(element instanceof HTMLElement)) return false
      if (element.closest(`[${CHATGPT_EXPORT_ROOT_ATTR}]`)) return false
      if (element.closest(".gh-root, .gh-main-panel")) return false
      return true
    })

    // 去除嵌套：若候选 A 包含另一个候选 B，则去掉 A（保留更内层）
    return candidates.filter((candidate) => {
      return !candidates.some((other) => other !== candidate && candidate.contains(other))
    })
  }

  /**
   * 抓取一个 turn 内的消息快照。
   *
   * ChatGPT 新版结构：单个 assistant turn 内可能并列多个 [data-message-author-role="assistant"]，
   * 中间用一个独立 div 包着 "已思考 Ns" 折叠按钮做分隔。
   * 关键点：按钮前后两侧的 message **都是 ChatGPT 真正想给用户看的正文**——
   * 模型会先输出一段引子、再展开深度思考、再回到正文。**真正的"思考内容"在右侧 side rail，
   * 根本不会出现在主 DOM 的 turn 子树里**，所以我们也无需识别/过滤。
   *
   * 因此策略简化为：把 turn 内所有 assistant message 的文本按 DOM 顺序拼成一条 snapshot。
   * 折叠按钮（普通 <button> 元素）已经在 extractAssistantResponseTextFromLiveDom
   * 的 'button, [role="button"]' 过滤中被排除，不会污染合并结果。
   *
   * turnKey 用 turnId 而非 messageId，让虚拟滚动多次抓取稳定去重。
   */
  private extractTurnExportSnapshots(
    turn: HTMLElement,
    _referenceContainer: HTMLElement | null,
    collector?: ExportAssetCollector | null,
  ): ChatGPTExportMessageSnapshot[] {
    const messages = this.collectOwnAuthorMessagesForTurn(turn)
    if (messages.length === 0) {
      const imageParts = this.extractChatGPTImageMarkdown(turn, collector, {
        fallbackAlt: "generated image",
      })
        .map((content) => this.normalizeExportMessageContent(content))
        .filter((text) => text.length > 0)

      if (imageParts.length > 0) {
        const content = imageParts.join("\n\n")
        const turnId = this.getExportTurnShellId(turn)

        return [
          {
            role: CHATGPT_EXPORT_ROLE_ASSISTANT,
            turnKey: turnId
              ? `assistant:turn:${turnId}`
              : `assistant:images:${content.replace(/\s+/g, " ").slice(0, 120)}#f${this.getExportTurnFallbackId(turn)}`,
            order: this.getExportTurnSortIndex(turn),
            content,
          },
        ]
      }

      return this.extractDeepResearchTurnExportSnapshot(turn)
    }

    const firstRole = this.getChatGPTMessageRole(messages[0])
    const turnRoleAttr = turn.getAttribute("data-turn")
    const role: "user" | "assistant" =
      turnRoleAttr === "user" || firstRole === "user"
        ? CHATGPT_EXPORT_ROLE_USER
        : CHATGPT_EXPORT_ROLE_ASSISTANT

    const turnId = this.getExportTurnShellId(turn)
    const order = this.getExportTurnSortIndex(turn)

    if (role === CHATGPT_EXPORT_ROLE_USER) {
      // user turn：通常一条；若有多条同样按顺序拼接
      const parts = messages
        .map((message) =>
          this.normalizeExportMessageContent(
            this.extractUserQueryExportContentWithAssets(message, collector) ||
              this.extractUserQueryText(message),
          ),
        )
        .filter((text) => text.length > 0)
      if (parts.length === 0) return []

      const content = parts.join("\n\n")
      return [
        {
          role: CHATGPT_EXPORT_ROLE_USER,
          turnKey: turnId
            ? `user:turn:${turnId}`
            : `user:content:${content.replace(/\s+/g, " ").slice(0, 120)}#f${this.getExportTurnFallbackId(turn)}`,
          order,
          content,
        },
      ]
    }

    // assistant turn：把 turn 内所有 message 按 DOM 顺序合并
    const parts = messages
      .map((message) =>
        this.normalizeExportMessageContent(this.extractAssistantResponseTextFromLiveDom(message)),
      )
      .filter((text) => text.length > 0)
    parts.push(
      ...this.extractChatGPTImageMarkdown(turn, collector, {
        fallbackAlt: "generated image",
        onlyOutsideAuthorMessages: true,
      })
        .map((content) => this.normalizeExportMessageContent(content))
        .filter((text) => text.length > 0),
    )
    if (parts.length === 0) return []

    const combinedContent = parts.join("\n\n")
    const turnKey = turnId
      ? `assistant:turn:${turnId}`
      : `assistant:content:${combinedContent.replace(/\s+/g, " ").slice(0, 120)}#f${this.getExportTurnFallbackId(turn)}`

    return [
      {
        role: CHATGPT_EXPORT_ROLE_ASSISTANT,
        turnKey,
        order,
        content: combinedContent,
      },
    ]
  }

  /**
   * 收集这个 turn 直接归属的 author-role 节点（不包含嵌套子 turn 的节点）。
   */
  private collectOwnAuthorMessagesForTurn(turn: HTMLElement): HTMLElement[] {
    return Array.from(turn.querySelectorAll(this.getAuthorMessageSelector())).filter(
      (element): element is HTMLElement => {
        if (!(element instanceof HTMLElement)) return false
        if (element.closest(`[${CHATGPT_EXPORT_ROOT_ATTR}]`)) return false
        if (element.closest(".gh-root, .gh-main-panel")) return false
        // 仅保留祖先链中最近的 turn 就是当前 turn 的元素
        const innerTurn = element.closest(this.config.sitePrivateSelectors.exportTurnContainer)
        return innerTurn === turn
      },
    )
  }

  private extractExportMessageSnapshot(
    message: HTMLElement,
    _referenceContainer: HTMLElement | null,
    collector?: ExportAssetCollector | null,
  ): ChatGPTExportMessageSnapshot | null {
    const role =
      this.getChatGPTMessageRole(message) === "assistant"
        ? CHATGPT_EXPORT_ROLE_ASSISTANT
        : CHATGPT_EXPORT_ROLE_USER

    const content = this.normalizeExportMessageContent(
      role === CHATGPT_EXPORT_ROLE_ASSISTANT
        ? this.extractAssistantResponseTextFromLiveDom(message)
        : this.extractUserQueryExportContentWithAssets(message, collector) ||
            this.extractUserQueryText(message),
    )
    if (!content) return null

    const messageId = this.getChatGPTMessageId(message) || ""
    const turnKey = messageId
      ? `${role}:${messageId}`
      : `${role}:content:${content.replace(/\s+/g, " ").slice(0, 120)}`

    // 从父链中找最近的 conversation-turn-N 作为稳定排序键
    const ownerTurn = message.closest(
      this.config.sitePrivateSelectors.exportTurnContainer,
    ) as HTMLElement | null
    const order = ownerTurn ? this.getExportTurnSortIndex(ownerTurn) : Number.MAX_SAFE_INTEGER

    return {
      role,
      turnKey,
      order,
      content,
    }
  }

  /**
   * ChatGPT 新版/Dots 代码块直接以 [data-code-block="true"] 内的块级 <code data-language="..."> 渲染
   * （外层无 <pre>），htmlToMarkdown 会误判为行内代码；导出前补包 <pre> 并补全 language-* 类名。
   */
  private normalizeChatGPTCodeBlocksForExport(root: HTMLElement): void {
    root.querySelectorAll('[data-code-block="true"] code').forEach((codeEl) => {
      if (codeEl.closest("pre")) return
      const lang = codeEl.getAttribute("data-language")?.trim()
      if (lang && !codeEl.className.includes("language-")) {
        codeEl.classList.add(`language-${lang}`)
      }
      const pre = root.ownerDocument.createElement("pre")
      codeEl.parentNode?.insertBefore(pre, codeEl)
      pre.appendChild(codeEl)
    })
  }

  /**
   * 用于实时 DOM 的助手回复提取（避免与 extractAssistantResponseText 的快照分支互相递归）。
   */
  private extractAssistantResponseTextFromLiveDom(element: Element): string {
    // 优先抓 .markdown / .prose 容器的内容
    const markdownContainer =
      element.querySelector(this.config.sitePrivateSelectors.assistantMarkdown) || element
    const clone = markdownContainer.cloneNode(true) as HTMLElement
    clone
      .querySelectorAll(this.config.sitePrivateSelectors.exportCleanup)
      .forEach((node) => node.remove())
    this.normalizeChatGPTCodeBlocksForExport(clone)

    const markdown = htmlToMarkdown(clone).trim()
    if (markdown) return markdown
    return this.extractTextWithLineBreaks(clone)
  }

  private extractUserQueryExportContentWithAssets(
    element: Element,
    collector?: ExportAssetCollector | null,
  ): string {
    const parts = [
      ...this.extractUserQueryImageMarkdown(element, collector),
      ...this.extractUserQueryFileMarkdown(element, collector),
    ]
    const body = this.extractUserQueryMarkdown(element).trim()
    if (body) parts.push(body)
    return parts.join("\n\n").trim()
  }

  private extractUserQueryImageMarkdown(
    element: Element,
    collector?: ExportAssetCollector | null,
  ): string[] {
    return this.extractChatGPTImageMarkdown(element, collector, {
      fallbackAlt: "uploaded image",
      role: "user",
      category: "image",
    })
  }

  private extractChatGPTImageMarkdown(
    element: Element,
    collector?: ExportAssetCollector | null,
    options: {
      fallbackAlt: string
      onlyOutsideAuthorMessages?: boolean
      role?: "user" | "assistant"
      category?: string
    } = {
      fallbackAlt: "image",
    },
  ): string[] {
    const images = this.getChatGPTExportImages(element).filter((node): node is HTMLImageElement => {
      if (!(node instanceof HTMLImageElement)) return false
      if (!this.isExportableChatGPTImage(node)) return false
      if (
        options.onlyOutsideAuthorMessages &&
        node.closest(this.config.sitePrivateSelectors.exportMountedMessage)
      ) {
        return false
      }
      return true
    })
    const seenSources = new Set<string>()
    const imageMarkdown: string[] = []

    for (const image of images) {
      const source = this.getChatGPTImageExportSource(image)
      if (!source || seenSources.has(source)) continue

      seenSources.add(source)
      const alt = (image.alt || image.getAttribute("aria-label") || options.fallbackAlt)
        .replace(/\s+/g, " ")
        .trim()
      const markdown = formatExportImageMarkdown({ source, alt }, collector || undefined, {
        siteId: this.getSiteId(),
        role: options.role || "assistant",
        category: options.category || "generated-image",
        fallbackAlt: options.fallbackAlt,
      })

      if (markdown) imageMarkdown.push(markdown)
    }

    return imageMarkdown
  }

  private getChatGPTExportImages(element: Element): HTMLImageElement[] {
    const imagegenImages = Array.from(
      element.querySelectorAll(this.config.sitePrivateSelectors.exportImageContainer),
    )
      .map((container) => {
        const images = Array.from(container.querySelectorAll("img")).filter(
          (node): node is HTMLImageElement => node instanceof HTMLImageElement,
        )
        return (
          images.find((image) => {
            const className = image.className || ""
            return !className.includes("absolute") && !className.includes("blur")
          }) ||
          images.find((image) => image.width > 0 && image.height > 0) ||
          images[0] ||
          null
        )
      })
      .filter((image): image is HTMLImageElement => image instanceof HTMLImageElement)

    if (imagegenImages.length > 0) return imagegenImages

    return Array.from(element.querySelectorAll("img")).filter(
      (node): node is HTMLImageElement => node instanceof HTMLImageElement,
    )
  }

  private extractUserQueryFileMarkdown(
    element: Element,
    collector?: ExportAssetCollector | null,
  ): string[] {
    const fileTiles = Array.from(
      element.querySelectorAll(this.config.sitePrivateSelectors.exportFileTile),
    ).filter((node): node is HTMLElement => node instanceof HTMLElement)
    const seenFiles = new Set<string>()
    const fileMarkdown: string[] = []

    for (const tile of fileTiles) {
      const name = this.extractChatGPTFileName(tile)
      if (!name) continue

      const href = this.extractChatGPTFileHref(tile)
      const markdown = formatExportFileAttachments(
        [{ kind: "file", name, source: href, type: name }],
        collector || undefined,
        {
          siteId: this.getSiteId(),
          getLabel: () => name,
          getMimeHint: () => name,
        },
      )[0]

      if (seenFiles.has(markdown)) continue

      seenFiles.add(markdown)
      fileMarkdown.push(markdown)
    }

    return fileMarkdown.length > 0 ? ["**Attachments:**\n\n" + fileMarkdown.join("\n")] : []
  }

  private extractDeepResearchTurnExportSnapshot(turn: HTMLElement): ChatGPTExportMessageSnapshot[] {
    const iframe = this.getDeepResearchIframe(turn)
    if (!iframe) return []

    const source = iframe.getAttribute("src") || iframe.src || ""
    const rawTitle = iframe.getAttribute("title") || ""
    const title =
      rawTitle && !rawTitle.startsWith("internal://") ? rawTitle : "ChatGPT Deep Research"
    const content = source ? `[${escapeMarkdownLinkText(title)}](${source})` : title
    const turnId = this.getExportTurnShellId(turn)

    return [
      {
        role: CHATGPT_EXPORT_ROLE_ASSISTANT,
        turnKey: turnId ? `assistant:turn:${turnId}` : `assistant:deep-research:${source}`,
        order: this.getExportTurnSortIndex(turn),
        content,
      },
    ]
  }

  private getDeepResearchIframe(root: Element): HTMLIFrameElement | null {
    const iframe = root.querySelector(this.config.sitePrivateSelectors.deepResearchIframe)
    return iframe instanceof HTMLIFrameElement ? iframe : null
  }

  private isExportableChatGPTImage(image: HTMLImageElement): boolean {
    const source = this.getChatGPTImageExportSource(image)
    if (!source) return false
    if (source.includes("/cdn/assets/")) return false
    if (source.startsWith("data:image/svg+xml")) return false
    return isDownloadableExportAssetUrl(source) || source.startsWith("data:image/")
  }

  private hasExportableChatGPTImage(root: Element): boolean {
    return this.getChatGPTExportImages(root).some((node) => this.isExportableChatGPTImage(node))
  }

  private getChatGPTImageExportSource(image: HTMLImageElement): string {
    const candidates = [image.currentSrc || "", image.src || "", image.getAttribute("src") || ""]

    for (const candidate of candidates) {
      const source = normalizeExportAssetUrl(candidate)
      if (source) return source
    }

    return ""
  }

  private extractChatGPTFileName(tile: Element): string {
    const candidates = [
      tile.getAttribute("aria-label") || "",
      tile
        .querySelector(this.config.sitePrivateSelectors.exportFileLabel)
        ?.getAttribute("aria-label") || "",
      tile.querySelector(this.config.sitePrivateSelectors.exportFileName)?.textContent || "",
      tile.textContent || "",
    ]
      .map((value) => value.replace(/\s+/g, " ").trim())
      .filter(Boolean)

    const filename = candidates.find((value) => /\.[A-Za-z0-9]{1,10}(\s|$)/.test(value))
    return filename?.match(/[^/\\]+?\.[A-Za-z0-9]{1,10}/)?.[0] || ""
  }

  private extractChatGPTFileHref(tile: Element): string {
    const links = Array.from(tile.querySelectorAll("a[href]")).filter(
      (node): node is HTMLAnchorElement => node instanceof HTMLAnchorElement,
    )

    for (const link of links) {
      const href = normalizeExportAssetUrl(link.getAttribute("href") || link.href || "")
      if (isDownloadableExportAssetUrl(href)) return href
    }

    return ""
  }

  /**
   * 解析 turn 的稳定全局排序键。
   *
   * ChatGPT 每个 turn 都有 `data-testid="conversation-turn-N"`，N 是该对话内
   * 从开始往后的 1-based 单调序号，**与虚拟滚动当前的滚动状态、shell 高度变化
   * 完全无关**。相比之前用 `scrollTop + rect.top` 算出来的坐标，这个 N 不会
   * 因为 scroll anchoring、shell 卸载、`--last-known-height` 误差而漂移。
   *
   * 拿不到 N（理论上极少见，比如更老的 ChatGPT 或自定义版本）时返回 MAX，
   * 由 collect 层的 first-seen 计数器兜底。
   */
  private getExportTurnSortIndex(turn: HTMLElement): number {
    return (
      this.parseConversationTurnNumber(turn.getAttribute("data-testid")) ?? Number.MAX_SAFE_INTEGER
    )
  }

  private normalizeExportMessageContent(content: string): string {
    return content
      .replace(/\r\n/g, "\n")
      .replace(/\u00a0/g, " ")
      .trim()
  }

  private mountExportSnapshot(messages: ChatGPTExportMessageSnapshot[]): void {
    this.clearExportSnapshot()

    const root = document.createElement("div")
    root.setAttribute(CHATGPT_EXPORT_ROOT_ATTR, "1")
    root.style.display = "none"

    messages.forEach((message) => {
      const turn = document.createElement("div")
      turn.setAttribute(CHATGPT_EXPORT_TURN_ATTR, "1")

      const node = document.createElement("div")
      node.setAttribute(CHATGPT_EXPORT_ROLE_ATTR, message.role)
      node.textContent = message.content
      turn.appendChild(node)
      root.appendChild(turn)
    })

    document.body.appendChild(root)
    this.exportSnapshotRoot = root
    this.exportSnapshotActive = true
  }

  private clearExportSnapshot(): void {
    this.exportSnapshotActive = false
    const root = this.exportSnapshotRoot
    this.exportSnapshotRoot = null

    if (root?.isConnected) {
      root.remove()
    }

    document.querySelectorAll(`[${CHATGPT_EXPORT_ROOT_ATTR}]`).forEach((node) => {
      if (node !== root) {
        node.parentNode?.removeChild(node)
      }
    })
  }

  private getElementWindow(element: Element): Window & typeof globalThis {
    return (element.ownerDocument.defaultView || window) as Window & typeof globalThis
  }

  private isExcludedChatGPTNode(element: Element): boolean {
    return Boolean(
      element.closest(`[${CHATGPT_EXPORT_ROOT_ATTR}]`) ||
        element.closest(".gh-root, .gh-main-panel") ||
        element.closest('[hidden], [aria-hidden="true"], [inert]'),
    )
  }

  /** 采集、编号和重抓必须排除同一批装饰标题，否则同名正文会拿到错误的出现序号。 */
  private shouldSkipOutlineHeading(element: Element): boolean {
    return (
      this.isExcludedChatGPTNode(element) ||
      this.shouldSkipElement(element) ||
      this.isInRenderedMarkdownContainer(element) ||
      Boolean(element.closest(CHATGPT_DIL_CARD_SELECTOR))
    )
  }

  /**
   * 统一真值身份解析器（消息级 UUID）：
   * 按精确度从内向外独立调用 closest()，杜绝逗号选择器被外层 turn 容器遮蔽。
   * 空格分隔的多值属性（如 data-chatgpt-search-message-ids="uuid uuid"）逐项去重拆分。
   */
  private resolveElementMessageIds(element: Element | null): string[] {
    if (!element) return []

    const ids: string[] = []
    const seen = new Set<string>()
    for (const attr of CHATGPT_MESSAGE_ID_ATTRS) {
      const carrier = element.closest(`[${attr}]`)
      if (!carrier || this.isExcludedChatGPTNode(carrier)) continue
      const raw = carrier.getAttribute(attr)
      if (!raw) continue
      for (const token of raw.trim().split(/\s+/)) {
        if (!token || token === "client-created-root" || seen.has(token)) continue
        seen.add(token)
        ids.push(token)
      }
    }
    return ids
  }

  /**
   * 统一真值身份解析器（Turn 级 Key）：
   * 严格按独立 closest() 顺序查找，新版结构值为该轮用户消息 UUID。
   */
  private resolveElementTurnKey(element: Element | null): string | null {
    if (!element) return null

    const attrs = [
      "data-turn-key",
      "data-content-search-turn-key",
      "data-turn-id",
      "data-turn-id-container",
    ] as const
    for (const attr of attrs) {
      const carrier = element.closest(`[${attr}]`)
      if (!carrier || this.isExcludedChatGPTNode(carrier)) continue
      const value = carrier.getAttribute(attr)?.trim()
      if (value && value !== "client-created-root") {
        return value
      }
    }
    return null
  }

  private getChatGPTMessageId(element: Element | null): string | null {
    if (!element) return null
    const messageIds = this.resolveElementMessageIds(element)
    if (messageIds.length > 0) return messageIds[0]

    // [CHATGPT-TURN-KEY]: 极端兜底（无任何消息 UUID 属性时）退回 unit-key
    return (
      element.getAttribute("data-content-search-unit-key") ||
      element
        .closest("[data-content-search-unit-key]")
        ?.getAttribute("data-content-search-unit-key") ||
      null
    )
  }

  /**
   * 将当前可见容器内的 DOM 元素精确映射到 API 已知消息 ID。
   * 严禁跨轮猜配：消息级 UUID 优先；缺失时仅在同 turn 内有唯一对应关系时才通过 turnKey 映射。
   */
  private resolveApiMessageId(
    element: Element | null,
    roleHint: "user" | "assistant" | null,
    data: ChatGPTHistoryOutlineData,
  ): string | null {
    if (!element || this.isExcludedChatGPTNode(element)) return null

    const messageIds = this.resolveElementMessageIds(element)
    for (const id of messageIds) {
      if (!data.slotByMessageId.has(id)) continue
      if (roleHint === "user") {
        if (data.userQueryByMessageId.has(id) || !data.assistantByMessageId.has(id)) {
          return id
        }
        continue
      }
      if (roleHint === "assistant") {
        if (data.assistantByMessageId.has(id)) {
          return id
        }
        continue
      }
      return id
    }

    // 关键约束：若元素已明确携带有消息级 UUID 但均不在当前 API 缓存分支内，
    // 说明这是重新生成/切换分支产生的新消息或非正文消息，严禁回退到外层 turnKey
    // 强行张冠李戴回旧回复（否则会导致 isApiOutlineStale 永不触发、大纲永久卡死旧分支）。
    if (messageIds.length > 0) {
      return null
    }

    const turnKey = this.resolveElementTurnKey(element)
    if (!turnKey) return null

    if (roleHint === "user") {
      if (data.slotByMessageId.has(turnKey) && !data.assistantByMessageId.has(turnKey)) {
        return turnKey
      }
      return null
    }

    if (roleHint === "assistant") {
      const candidates = data.assistantMessageIdsByTurnUserId.get(turnKey)
      if (!candidates || candidates.length === 0) return null
      if (candidates.length === 1) return candidates[0]

      const unitKey = element
        .closest("[data-content-search-unit-key]")
        ?.getAttribute("data-content-search-unit-key")
      const unitMatch = unitKey ? /:(\d+):assistant$/.exec(unitKey) : null
      if (unitMatch) {
        const idx = Number(unitMatch[1]) - 1
        if (idx >= 0 && idx < candidates.length) {
          return candidates[idx]
        }
      }
      return null
    }

    return data.slotByMessageId.has(turnKey) ? turnKey : null
  }

  private normalizeHeadingMatchText(value: string): string {
    return value.replace(/\s+/g, " ").trim()
  }

  private parseConversationTurnNumber(testid: string | null): number | null {
    const match = /^conversation-turn-(\d+)/.exec(testid || "")
    if (!match) return null
    const value = parseInt(match[1], 10)
    return Number.isNaN(value) ? null : value
  }

  /**
   * 页内收藏只需要当前已挂载的 DOM 元素；走同一 extractOutline 口径，
   * 保证挂载后条目 ID 与大纲书签签名完全一致。
   */
  getInlineBookmarkItems(): OutlineItem[] {
    return this.extractOutline(6, true, false).filter((item) => item.element?.isConnected)
  }

  // ==================== API 大纲数据源 ====================

  private collectMountedApiMessageIds(
    container: ParentNode,
    data: ChatGPTHistoryOutlineData | null,
  ): Set<string> {
    const ids = new Set<string>()
    const userQuerySelector = this.getUserQuerySelector()
    const selector = [
      userQuerySelector,
      this.config.selectors.assistantResponse,
      "[data-dil-message-id]",
      "[data-response-body]",
    ].join(", ")

    for (const el of Array.from(container.querySelectorAll(selector))) {
      if (this.isExcludedChatGPTNode(el)) continue
      const isUser = el.matches(userQuerySelector)
      if (data) {
        const resolved = this.resolveApiMessageId(el, isUser ? "user" : "assistant", data)
        if (resolved) {
          ids.add(resolved)
          continue
        }
      }
      const rawIds = this.resolveElementMessageIds(el)
      // 已在最新分页中收录过的无正文消息（如纯生图空 assistant / tool / hidden）不计入未知新消息，
      // 防止 isApiOutlineStale 永久返回 true 触发每 5 秒无限重拉风暴。
      if (data && rawIds.length > 0 && rawIds.every((id) => data.allKnownMessageIds.has(id))) {
        continue
      }
      const rawId = rawIds[0]
      if (rawId) {
        ids.add(rawId)
      }
    }
    return ids
  }

  /**
   * 异步拉取 conversations 全部分页并缓存为大纲数据源：
   * 单飞、生成中跳过、冷却窗口、解析失败 3 次熔断、切会话重置。
   */
  private maybeRefreshApiOutline(container: Element): void {
    if (!this.isStandardConversationApiPage()) return

    const sessionId = this.getSessionId()
    if (!sessionId) return

    if (sessionId !== this.apiOutlineSessionId) {
      this.apiOutlineSessionId = sessionId
      this.apiOutlineParseFailures = 0
      this.apiOutlineLastFetchAt = 0
      this.apiOutlineLastFetchFailed = false
      this.apiOutlineRecheck = null
      // 首次拉取也可能由当前会话的阅读恢复触发，只回收旧会话的任务。
      if (this.backgroundAnchorGuard?.sessionId !== sessionId) this.stopBackgroundAnchorGuard()
      if (this.activeNavState?.sessionId !== sessionId) this.abortActiveOutlineNavigation()
    }

    const scrollContainer = this.getScrollContainer()
    // 短对话内容不满一屏时不存在可滚动容器，此时视口天然同时处于顶部与底部
    const atBottom = scrollContainer
      ? scrollContainer.scrollTop + scrollContainer.clientHeight >=
        scrollContainer.scrollHeight - CHATGPT_API_OUTLINE_BOTTOM_TOLERANCE_PX
      : true

    const currentData =
      this.apiOutlineData && this.apiOutlineData.sessionId === sessionId
        ? this.apiOutlineData
        : null
    const mountedIds = this.collectMountedApiMessageIds(container, currentData)
    const stale = isApiOutlineStale({
      data: currentData,
      sessionId,
      mountedIds,
      atBottom,
    })

    const backoffMs = this.apiOutlineLastFetchFailed
      ? CHATGPT_API_OUTLINE_FAILURE_BACKOFF_MS
      : CHATGPT_API_OUTLINE_FETCH_BACKOFF_MS

    if (
      !shouldAttemptApiOutlineFetch({
        now: Date.now(),
        lastFetchAt: this.apiOutlineLastFetchAt,
        backoffMs,
        parseFailures: this.apiOutlineParseFailures,
        inFlight: this.apiOutlineFetchPromise !== null,
        generating: this.isGenerating(),
        stale,
      })
    ) {
      return
    }

    // 仅对接口已确认无变化的挂载窗口退避。新消息、切分支或尾部状态变化仍走常规冷却。
    const key = JSON.stringify([currentData?.signature, atBottom, [...mountedIds].sort()])
    const recheck = this.apiOutlineRecheck?.key === key ? this.apiOutlineRecheck : null
    if (recheck && Date.now() < recheck.retryAt) return

    this.apiOutlineLastFetchAt = Date.now()
    this.apiOutlineFetchPromise = this.fetchApiOutline(sessionId)
      .then((result) => {
        if (this.getSessionId() !== sessionId) return
        if (result === "parse-failed") {
          this.apiOutlineParseFailures += 1
          this.apiOutlineLastFetchFailed = true
          return
        }
        if (result === "network-failed") {
          // 鉴权/网络瞬时失败不计解析熔断，冷却后可自动重试
          this.apiOutlineLastFetchFailed = true
          return
        }
        this.apiOutlineParseFailures = 0
        this.apiOutlineLastFetchFailed = false
        if (result === "changed") {
          this.apiOutlineRecheck = null
          window.postMessage({ type: EVENT_OUTLINE_DATA_UPDATED }, "*")
        } else {
          const delayMs = recheck
            ? Math.min(recheck.delayMs * 2, CHATGPT_API_OUTLINE_MAX_RECHECK_MS)
            : CHATGPT_API_OUTLINE_RECHECK_MS
          this.apiOutlineRecheck = { key, delayMs, retryAt: Date.now() + delayMs }
        }
      })
      .catch((error) => {
        this.apiOutlineLastFetchFailed = true
        console.warn("[ChatGPTAdapter] Failed to fetch history outline:", error)
      })
      .finally(() => {
        this.apiOutlineFetchPromise = null
      })
  }

  private async fetchApiOutline(
    sessionId: string,
  ): Promise<"changed" | "unchanged" | "parse-failed" | "network-failed"> {
    const pages: unknown[] = []
    let cursor: string | undefined
    let reachedHistoryStart = false

    for (let pageIndex = 0; pageIndex < CHATGPT_API_EXPORT_MAX_PAGES; pageIndex += 1) {
      if (this.getSessionId() !== sessionId) return "unchanged"
      let payload: unknown | null
      try {
        payload = await this.fetchConversationApiPage(sessionId, cursor)
      } catch {
        return "network-failed"
      }
      if (payload === null) return "network-failed"

      const page = parseChatGPTHistoryPage(payload)
      if (!page || page.sessionId !== sessionId) return "parse-failed"
      pages.push(payload)
      if (!page.pageInfo.hasPreviousPage) {
        reachedHistoryStart = true
        break
      }
      cursor = page.pageInfo.startCursor
    }

    if (!reachedHistoryStart) return "parse-failed"

    const parsed = parseChatGPTHistoryOutline(pages)
    if (!parsed || parsed.sessionId !== sessionId) return "parse-failed"
    if (this.getSessionId() !== sessionId) return "unchanged"

    const previous = this.apiOutlineData
    this.apiOutlineData = parsed
    return !previous ||
      previous.sessionId !== parsed.sessionId ||
      previous.signature !== parsed.signature
      ? "changed"
      : "unchanged"
  }

  /** 绑定与跳转共用同一套匹配。重复标题只挂载一部分时，无法推断已挂载的是第几项。 */
  private matchChatGPTHeadings(
    headings: ChatGPTHistoryOutlineHeading[],
    mounted: OutlineItem[],
    hasHtmlHeadings: boolean,
  ): { heading: ChatGPTHistoryOutlineHeading; domIndex: number }[] {
    if (!mounted.length) return headings.map((heading) => ({ heading, domIndex: -1 }))
    const keyOf = (heading: { level: number; text: string }) =>
      `${heading.level}:${this.normalizeHeadingMatchText(heading.text)}`
    const expectedCounts = new Map<string, number>()
    for (const heading of headings) {
      const key = keyOf(heading)
      expectedCounts.set(key, (expectedCounts.get(key) ?? 0) + 1)
    }
    const mountedIndexes = new Map<string, number[]>()
    mounted.forEach((item, index) => {
      const key = keyOf(item)
      const indexes = mountedIndexes.get(key)
      if (indexes) indexes.push(index)
      else mountedIndexes.set(key, [index])
    })

    const sameStructure =
      headings.length === mounted.length &&
      headings.every((heading, index) => heading.level === mounted[index].level)

    const matches: { heading: ChatGPTHistoryOutlineHeading; domIndex: number }[] = []
    headings.forEach((heading, index) => {
      const key = keyOf(heading)
      const indexes = mountedIndexes.get(key)
      const expected = expectedCounts.get(key) ?? 0
      let domIndex = -1
      if (indexes) {
        // 同名 HTML 标题可能在 Markdown 标题之前。整组交给 DOM 按实际顺序编号，
        // 若挂载数不足则保留 API 条目并等待，不能猜是哪一次出现。
        if (hasHtmlHeadings && indexes.length > expected) return
        if (indexes.length === expected) domIndex = indexes[heading.occurrence]
      } else if (
        sameStructure &&
        expected === 1 &&
        !expectedCounts.has(keyOf(mounted[index])) &&
        mounted[index].element?.querySelector(".katex, math")
      ) {
        // 仅公式渲染导致文本变形且两边层级序列完整时按序匹配。
        domIndex = index
      }
      matches.push({ heading, domIndex })
    })
    return matches
  }

  /** 每条消息只归并一次，保留同一回复内的 API 标题顺序和 DOM 中新分支的相对位置。 */
  private mergeChatGPTApiOutline(
    domItems: OutlineItem[],
    data: ChatGPTHistoryOutlineData,
    options: { maxLevel: number; includeUserQueries: boolean; showWordCount: boolean },
  ): OutlineItem[] {
    const { maxLevel, includeUserQueries, showWordCount } = options
    const mountedById = new Map<string, OutlineItem[]>()
    const orderedDom: Array<string | BranchMergeEntry<OutlineItem>> = []
    for (const item of domItems) {
      if (item.element?.closest(CHATGPT_DIL_CARD_SELECTOR)) continue
      const role = item.isUserQuery ? "user" : "assistant"
      const messageId = this.resolveApiMessageId(item.element, role, data)
      if (!messageId) {
        // 未入库的新消息可与任意离屏消息同名，不能按文本扣除旧条目及其收藏。
        orderedDom.push({ messageId: this.resolveElementMessageIds(item.element)[0] ?? null, item })
        continue
      }
      const mounted = mountedById.get(messageId)
      if (mounted) mounted.push(item)
      else {
        mountedById.set(messageId, [item])
        orderedDom.push(messageId)
      }
    }

    const entriesById = new Map<string, BranchMergeEntry<OutlineItem>[]>()
    const fillEntries: BranchMergeEntry<OutlineItem>[] = []
    for (const messageId of data.visibleMessageIds) {
      const mounted = mountedById.get(messageId)
      const entries: BranchMergeEntry<OutlineItem>[] = mounted ? [] : fillEntries
      if (mounted) entriesById.set(messageId, entries)
      const userQuery = data.userQueryByMessageId.get(messageId)
      if (userQuery) {
        if (!includeUserQueries) continue
        const item: OutlineItem = {
          level: 0,
          text: userQuery.displayText,
          element: mounted?.[0]?.element ?? null,
          isUserQuery: true,
          isTruncated: userQuery.isTruncated,
          id: userQuery.messageId,
          navigationId: userQuery.navigationId,
          wordCount: showWordCount ? userQuery.replyWordCount : undefined,
        }
        entries.push({ messageId, item })
        continue
      }

      const assistant = data.assistantByMessageId.get(messageId)
      if (!assistant) continue
      const headings = assistant.headings.filter((heading) => heading.level <= maxLevel)
      const domHeadings = mounted ?? []
      const matches = this.matchChatGPTHeadings(headings, domHeadings, assistant.hasHtmlHeadings)

      // HTML 标题没有 Markdown 序号，按 DOM 在相邻已匹配标题之间补入。
      // 已解析的普通回复不额外收录 DIL 组件生成的卡片标题。
      let cursor = 0
      const appendExtraHeadings = (end: number) => {
        if (assistant.headings.length > 0 && !assistant.hasHtmlHeadings) return
        while (cursor < end) {
          const item = domHeadings[cursor++]
          if (
            matches.some(
              ({ heading }) => heading.level === item.level && heading.text === item.text,
            )
          )
            continue
          entries.push({ messageId, item })
        }
      }

      matches.forEach(({ heading, domIndex }) => {
        if (domIndex >= 0) {
          appendExtraHeadings(domIndex)
          cursor = domIndex + 1
        }
        const item: OutlineItem = {
          level: heading.level,
          text: heading.text,
          element: domHeadings[domIndex]?.element ?? null,
          isUserQuery: false,
          id: heading.id,
          navigationId: heading.navigationId,
          wordCount: showWordCount ? heading.wordCount : undefined,
        }
        entries.push({ messageId, item })
      })
      appendExtraHeadings(domHeadings.length)
    }

    const domEntries = orderedDom.flatMap((token) =>
      typeof token === "string" ? entriesById.get(token) ?? [] : [token],
    )
    return mergeByBranchMessageOrder(data.branchMessageIds, domEntries, fillEntries)
  }

  extractOutline(maxLevel = 6, includeUserQueries = false, showWordCount = false): OutlineItem[] {
    const outline: OutlineItem[] = []
    const container = this.getOutlineExtractionContainer()
    if (!container) return outline

    this.maybeRefreshApiOutline(container)

    const sessionId = this.getSessionId()
    const apiData =
      this.isStandardConversationApiPage() &&
      this.apiOutlineData &&
      this.apiOutlineData.sessionId === sessionId
        ? this.apiOutlineData
        : null
    // API 模式下已冻结字数与文本，跳过纯 DOM 侧高开销的 Range 字数扫描
    const needDomWordCount = showWordCount && !apiData

    // 辅助函数：生成标题的稳定 ID（格式: msgId::h2-标题文本::0）
    const messageHeaderCounts: Record<string, Record<string, number>> = {}
    const generateHeaderId = (msgId: string, tagName: string, text: string): string => {
      if (!messageHeaderCounts[msgId]) {
        messageHeaderCounts[msgId] = {}
      }

      const key = `${tagName}-${text}`
      const count = messageHeaderCounts[msgId][key] || 0
      messageHeaderCounts[msgId][key] = count + 1
      return `${msgId}::${key}::${count}`
    }

    const userQuerySelector = this.getUserQuerySelector()
    const allUserQueries = needDomWordCount
      ? Array.from(container.querySelectorAll(userQuerySelector)).filter(
          (el) => !this.isExcludedChatGPTNode(el),
        )
      : []
    const allAssistants = needDomWordCount
      ? Array.from(container.querySelectorAll(this.config.selectors.assistantResponse)).filter(
          (el) => !this.isExcludedChatGPTNode(el),
        )
      : []
    // 双指针合并：allUserQueries 与 allAssistants 均按文档序排列（querySelectorAll 保证），
    // 一次扫描把每条助手回复分配到“位于其前的最近一条用户提问”的桶。
    const assistantsByUserQuery = new Map<Element, Element[]>()
    if (needDomWordCount) {
      let assistantIndex = 0
      for (let qi = 0; qi < allUserQueries.length; qi++) {
        const queryEl = allUserQueries[qi]
        const nextQueryEl = allUserQueries[qi + 1] ?? null
        while (
          assistantIndex < allAssistants.length &&
          !(
            queryEl.compareDocumentPosition(allAssistants[assistantIndex]) &
            Node.DOCUMENT_POSITION_FOLLOWING
          )
        ) {
          assistantIndex += 1
        }
        const bucket: Element[] = []
        let cursor = assistantIndex
        while (cursor < allAssistants.length) {
          const assistant = allAssistants[cursor]
          if (
            nextQueryEl &&
            !(nextQueryEl.compareDocumentPosition(assistant) & Node.DOCUMENT_POSITION_PRECEDING)
          ) {
            break
          }
          bucket.push(assistant)
          cursor += 1
        }
        assistantsByUserQuery.set(queryEl, bucket)
      }
    }
    const textSignatureCache = new WeakMap<Element, string>()
    const getTextSignature = (element: Element | null): string => {
      if (!element) return "none"
      const cached = textSignatureCache.get(element)
      if (cached) return cached
      const signature = hashTextForCache(element.textContent || "")
      textSignatureCache.set(element, signature)
      return signature
    }

    const useContainerScope = needDomWordCount && this.isCodexTaskPage()
    const gapScopeCache = new Map<Element | null, string>()
    const getGapScopeSignature = (gapUserQuery: Element | null): string => {
      const cached = gapScopeCache.get(gapUserQuery)
      if (cached) return cached
      const bucket = gapUserQuery ? assistantsByUserQuery.get(gapUserQuery) ?? [] : []
      const scope =
        useContainerScope || bucket.length === 0
          ? getTextSignature(container)
          : bucket.map(getTextSignature).join("+")
      gapScopeCache.set(gapUserQuery, scope)
      return scope
    }

    const calculateWordCount = (
      startEl: Element,
      nextEl: Element | null,
      isUserQueryItem: boolean,
      gapUserQuery: Element | null,
      followingUserQuery: Element | null,
    ): number => {
      if (!startEl) return 0
      const signature = [
        isUserQueryItem ? "user" : "heading",
        getTextSignature(startEl),
        getTextSignature(nextEl),
        getGapScopeSignature(gapUserQuery),
      ].join("|")
      const cached = this.outlineWordCountCache.get(startEl)
      if (cached?.signature === signature) return cached.count

      try {
        if (isUserQueryItem) {
          let totalText = ""

          for (const assistant of assistantsByUserQuery.get(startEl) ?? []) {
            const markdownContent = assistant.querySelector(
              this.config.sitePrivateSelectors.assistantMarkdown,
            )
            if (markdownContent) {
              totalText += markdownContent.textContent || ""
            } else {
              const clone = assistant.cloneNode(true) as Element
              const excluded = clone.querySelectorAll(
                [
                  this.config.sitePrivateSelectors.srOnly,
                  this.config.sitePrivateSelectors.srOnlyFallback,
                  '[data-markdown-copy="exclude"]',
                ].join(", "),
              )
              excluded.forEach((el) => el.remove())
              totalText += clone.textContent || ""
            }
          }

          if (!totalText && this.isCodexTaskPage()) {
            totalText =
              container.querySelector(this.config.sitePrivateSelectors.codexTaskMarkdown)
                ?.textContent || ""
          }

          const text = totalText.trim()
          const count = text.length
          this.outlineWordCountCache.set(startEl, { signature, count })
          return count
        }

        if (nextEl) {
          const count = this.calculateRangeWordCount(startEl, nextEl, container)
          this.outlineWordCountCache.set(startEl, { signature, count })
          return count
        }

        const nextUserQuery = followingUserQuery

        if (nextUserQuery) {
          const count = this.calculateRangeWordCount(startEl, nextUserQuery, container)
          this.outlineWordCountCache.set(startEl, { signature, count })
          return count
        }

        if (allAssistants.length > 0) {
          const lastAssistant = allAssistants[allAssistants.length - 1]
          const count = this.calculateRangeWordCount(startEl, null, lastAssistant)
          this.outlineWordCountCache.set(startEl, { signature, count })
          return count
        }
        const count = this.calculateRangeWordCount(startEl, null, container)
        this.outlineWordCountCache.set(startEl, { signature, count })
        return count
      } catch {
        return 0
      }
    }

    const headingSelectors: string[] = []
    for (let i = 1; i <= maxLevel; i++) {
      headingSelectors.push(`h${i}`)
    }

    const combinedSelector = `${userQuerySelector}, ${headingSelectors.join(", ")}`
    const allElements = Array.from(container.querySelectorAll(combinedSelector)).filter(
      (element) =>
        element.matches(userQuerySelector)
          ? !this.isExcludedChatGPTNode(element)
          : !this.shouldSkipOutlineHeading(element) && Boolean(element.textContent?.trim()),
    )

    let seenUserQueries = 0
    allElements.forEach((element, index) => {
      const tagName = element.tagName.toLowerCase()
      const isUserQuery = element.matches(userQuerySelector)
      if (!isUserQuery || includeUserQueries) {
        let item: OutlineItem

        if (isUserQuery) {
          let queryText = normalizeChatGPTUserQueryText(this.extractUserQueryText(element))
          let isTruncated = false
          if (queryText.length > 200) {
            queryText = queryText.substring(0, 200)
            isTruncated = true
          }
          item = {
            level: 0,
            text: queryText,
            element,
            isUserQuery: true,
            isTruncated,
          }
        } else {
          const level = parseInt(tagName.charAt(1), 10)
          item = {
            level,
            text: this.normalizeHeadingMatchText(element.textContent || ""),
            element,
            isUserQuery: false,
          }
        }

        const msgId = this.getChatGPTMessageId(element)
        if (msgId) {
          if (isUserQuery) {
            item.id = msgId
          } else {
            item.id = generateHeaderId(msgId, tagName, item.text)
          }
        }

        if (needDomWordCount) {
          let nextBoundaryEl: Element | null = null

          for (let i = index + 1; i < allElements.length; i++) {
            const candidate = allElements[i]
            const candidateIsUserQuery = candidate.matches(userQuerySelector)

            if (candidateIsUserQuery) {
              nextBoundaryEl = candidate
              break
            }

            const candidateTagName = candidate.tagName.toLowerCase()
            if (/^h[1-6]$/.test(candidateTagName)) {
              const candidateLevel = parseInt(candidateTagName.charAt(1), 10)
              if (candidateLevel <= item.level) {
                nextBoundaryEl = candidate
                break
              }
            }
          }

          const gapUserQuery = isUserQuery ? element : allUserQueries[seenUserQueries - 1] ?? null
          const followingUserQuery =
            allUserQueries[isUserQuery ? seenUserQueries + 1 : seenUserQueries] ?? null
          item.wordCount = calculateWordCount(
            element,
            nextBoundaryEl,
            isUserQuery,
            gapUserQuery,
            followingUserQuery,
          )
        }

        outline.push(item)
      }

      if (isUserQuery) seenUserQueries += 1
    })

    if (apiData) {
      return this.mergeChatGPTApiOutline(outline, apiData, {
        maxLevel,
        includeUserQueries,
        showWordCount,
      })
    }

    return outline
  }

  // ==================== 精准定位与四阶段虚拟滚动导航 ====================

  /**
   * 覆写用户提问同步查找：严格限定当前可见容器、排除隐藏/快照节点，
   * 禁止双向 startsWith（防止短问题前缀误命中其他轮次）；仅对超 200 字截断文本允许单向 startsWith。
   */
  override findUserQueryElement(queryIndex: number, text: string): Element | null {
    const container = this.getOutlineExtractionContainer()
    if (!container) return null
    const selector = this.getUserQuerySelector()
    if (!selector) return null

    const elements = Array.from(container.querySelectorAll(selector)).filter(
      (el) => !this.isExcludedChatGPTNode(el),
    )
    if (elements.length === 0) return null

    const normalizedTarget = normalizeChatGPTUserQueryText(text)
    const matchesText = (candidateText: string): boolean => {
      if (!normalizedTarget) return false
      const normalizedCandidate = normalizeChatGPTUserQueryText(candidateText)
      if (!normalizedCandidate) return false
      if (normalizedCandidate === normalizedTarget) return true
      // 仅在大纲展示文本被截断（200 字符）时允许单向 startsWith，杜绝短文本互吞
      return normalizedTarget.length >= 200 && normalizedCandidate.startsWith(normalizedTarget)
    }

    // 虚拟滚动下 DOM 仅含局部窗口，不得拿全局 queryIndex 当 DOM 下标盲取
    if (!this.isVirtualScrollConversation() && queryIndex >= 1 && queryIndex <= elements.length) {
      const candidate = elements[queryIndex - 1]
      if (!normalizedTarget || matchesText(this.extractUserQueryText(candidate))) {
        return candidate
      }
    }

    if (!normalizedTarget) return null
    for (const el of elements) {
      if (matchesText(this.extractUserQueryText(el))) {
        return el
      }
    }
    return null
  }

  /**
   * 覆写标题同步查找：严格限定当前可见容器，过滤 .sr-only（如 h4.sr-only）与隐藏容器。
   */
  override findElementByHeading(level: number, text: string): Element | null {
    const container = this.getOutlineExtractionContainer()
    if (!container) return null
    const normalizedTarget = this.normalizeHeadingMatchText(text)
    if (!normalizedTarget) return null

    const headings = Array.from(container.querySelectorAll(`h${level}`))
    for (const heading of headings) {
      if (this.shouldSkipOutlineHeading(heading)) continue
      if (this.normalizeHeadingMatchText(heading.textContent || "") === normalizedTarget) {
        return heading
      }
    }
    return null
  }

  /** 服务端历史翻页和首轮挂载共用一次导航，切会话或用户接管后不再写滚动位置。 */
  override async loadVirtualHistory(options: LoadHistoryOptions): Promise<LoadHistoryResult> {
    let container = this.getScrollContainer()
    const previousScrollTop = container?.scrollTop ?? 0
    const initialHeight = container?.scrollHeight ?? 0
    const result = (success: boolean, silent = false): LoadHistoryResult => {
      const finalHeight = container?.scrollHeight ?? initialHeight
      return {
        success,
        silent,
        previousScrollTop,
        finalHeight,
        heightAdded: finalHeight - initialHeight,
      }
    }
    if (!container || options.signal?.aborted) return result(false)
    if (!options.preserveReadingHistoryRestore) signalReadingHistoryUserNavigation()

    const nav = this.startOutlineNavSession(options.signal)
    try {
      let height = initialHeight
      let unchanged = 0
      let silent = false
      // 虚拟列表换窗时高度可能下降，每轮均更新基准。加载指示器仍在时允许慢分页。
      for (let round = 0; round < 50; round++) {
        if (this.isNavStateCancelled(nav)) return result(false)
        this.scrollContainerInstant(container, 0)
        container.dispatchEvent(new WheelEvent("wheel", { deltaY: -100, bubbles: true }))
        await this.sleepAbortable(1200, nav.controller.signal)
        if (this.isNavStateCancelled(nav)) return result(false)
        if (!container.isConnected) {
          container = this.getScrollContainer()
          if (!container) return result(false)
          height = container.scrollHeight
          unchanged = 0
          continue
        }

        const nextHeight = container.scrollHeight
        if (options.targetHeight !== undefined && nextHeight >= options.targetHeight) break
        const loading = this.hasUnloadedConversationHistory()
        if (options.allowShortCircuit && round === 0 && !loading) {
          // 虚拟换窗可能缩短页面。已知消息顺序时，只有首条挂载才能提前结束翻页。
          const data = this.apiOutlineData
          const canShortCircuit =
            data?.sessionId === nav.sessionId && data.visibleMessageIds.length > 0
              ? this.readMountedWindowSlots(container, data)[0]?.slot === 0
              : nextHeight <= initialHeight
          if (canShortCircuit) {
            silent = true
            break
          }
        }
        const grew = nextHeight > height
        height = nextHeight
        if (grew) {
          unchanged = 0
          options.onProgress?.(`${Math.round(height / 1000)}k`)
          continue
        }
        if (++unchanged >= (loading ? 10 : 2)) break
      }

      if (this.isNavStateCancelled(nav)) return result(false)
      const settled = await this.waitForNavEdge("start", nav)
      if (!settled || this.isNavStateCancelled(nav)) return result(false)
      if (!options.preserveReadingHistoryRestore) {
        window.postMessage({ type: EVENT_OUTLINE_JUMP_COMPLETED }, "*")
      }
      return result(true, silent)
    } finally {
      this.finishOutlineNavSession(nav)
    }
  }

  override isOutlineNavigationActive(): boolean {
    return this.activeNavState !== null || Boolean(this.backgroundAnchorGuard?.reacquiring)
  }

  /** 当前是否存在活跃的后台持久锚定守护（供观测与测试验证） */
  isOutlineAnchorGuardActive(): boolean {
    return this.backgroundAnchorGuard !== null
  }

  override prepareProgrammaticScroll(_container: HTMLElement): void {
    // 外部程序化滚动（去顶/去底/锚点返回/幽灵书签/QuickQuote）立即撤防，绝不反向拉回
    this.stopBackgroundAnchorGuard()
    this.abortActiveOutlineNavigation(true)
  }

  override getOutlineTargetTopMargin(): number {
    return this.supportsAsyncOutlineNavigation() ? CHATGPT_TARGET_TOP_MARGIN_PX : 0
  }

  private isEventInsideOphelUi(event: Event): boolean {
    const path = typeof event.composedPath === "function" ? event.composedPath() : []
    for (const node of path) {
      if (node instanceof Element) {
        const tag = node.tagName.toUpperCase()
        if (tag === "PLASMO-CSUI" || node.id === "ophel-userscript-root") {
          return true
        }
        if (isInsideOphelUi(node)) {
          return true
        }
      }
    }
    return event.target instanceof Element && isInsideOphelUi(event.target)
  }

  private attachNavUserInterruptListeners(
    onUserCancel: () => void,
    options?: {
      externalSignal?: AbortSignal
      onExternalAbort?: () => void
      listenRouteChanges?: boolean
    },
  ): () => void {
    const cancelOnTrustedInput = (event: Event) => {
      if (!event.isTrusted) return
      // 在 Ophel 侧边栏内滚大纲列表或点折叠箭头不应打断主页面锚定；
      // 若点击了另一条大纲项，新请求的导航会话会立即抢占中止旧导航/旧守护。
      if (this.isEventInsideOphelUi(event)) return
      if (event.type === "keydown") {
        const keyEvent = event as KeyboardEvent
        if (!CHATGPT_NAV_CANCEL_KEYS.has(keyEvent.key)) return
        // Ctrl/Alt/Meta+Space（切换输入法、Spotlight 等系统组合键）不应误中止页面导航
        if (keyEvent.key === " " && (keyEvent.ctrlKey || keyEvent.altKey || keyEvent.metaKey)) {
          return
        }
      }
      onUserCancel()
    }

    const onRouteOrLifecycleExit = () => {
      onUserCancel()
    }

    const onExternalAbort = () => {
      options?.onExternalAbort?.()
    }

    const inputEvents = ["wheel", "touchstart", "touchmove", "pointerdown", "mousedown", "keydown"]
    const routeEvents = options?.listenRouteChanges
      ? [EVENT_PAGE_URL_CHANGE, "popstate", "hashchange", "pagehide"]
      : []

    if (typeof window !== "undefined") {
      for (const eventName of inputEvents) {
        window.addEventListener(eventName, cancelOnTrustedInput, { capture: true, passive: true })
      }
      for (const eventName of routeEvents) {
        window.addEventListener(eventName, onRouteOrLifecycleExit, { passive: true })
      }
    }
    options?.externalSignal?.addEventListener("abort", onExternalAbort, { once: true })

    return () => {
      if (typeof window !== "undefined") {
        for (const eventName of inputEvents) {
          window.removeEventListener(eventName, cancelOnTrustedInput, { capture: true })
        }
        for (const eventName of routeEvents) {
          window.removeEventListener(eventName, onRouteOrLifecycleExit)
        }
      }
      options?.externalSignal?.removeEventListener("abort", onExternalAbort)
    }
  }

  private abortActiveOutlineNavigation(userAborted = false): void {
    const current = this.activeNavState
    if (!current) return
    if (userAborted) current.userAborted = true
    current.controller.abort()
    current.cleanupListeners()
    this.activeNavState = null
  }

  private startOutlineNavSession(externalSignal?: AbortSignal): ChatGPTActiveNavState {
    this.stopBackgroundAnchorGuard()
    this.abortActiveOutlineNavigation(false)

    const sessionId = this.getSessionId()
    const controller = new AbortController()
    const state: ChatGPTActiveNavState = {
      sessionId,
      controller,
      userAborted: false,
      cleanupListeners: () => {},
    }

    state.cleanupListeners = this.attachNavUserInterruptListeners(
      () => {
        state.userAborted = true
        controller.abort()
      },
      {
        externalSignal,
        onExternalAbort: () => controller.abort(),
        listenRouteChanges: true,
      },
    )
    if (externalSignal?.aborted) controller.abort()

    this.activeNavState = state
    return state
  }

  private finishOutlineNavSession(state: ChatGPTActiveNavState): void {
    state.cleanupListeners()
    if (this.activeNavState === state) {
      this.activeNavState = null
    }
  }

  private isNavStateCancelled(state: ChatGPTActiveNavState): boolean {
    return state.controller.signal.aborted || this.getSessionId() !== state.sessionId
  }

  // 每轮落点检查会先滚动再判定。路由事件可能迟于 URL 变化，读取容器前就要拦住旧任务。
  private readNavScrollContainer(state: ChatGPTActiveNavState): HTMLElement | null {
    if (this.isNavStateCancelled(state)) {
      state.controller.abort()
      return null
    }
    return this.getScrollContainer()
  }

  private async sleepAbortable(ms: number, signal?: AbortSignal): Promise<boolean> {
    if (signal?.aborted) return false
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        signal?.removeEventListener("abort", onAbort)
        resolve(true)
      }, ms)
      const onAbort = () => {
        clearTimeout(timer)
        resolve(false)
      }
      signal?.addEventListener("abort", onAbort, { once: true })
    })
  }

  private buildNavTargetSpec(
    item: Pick<OutlineItem, "level" | "text" | "isUserQuery" | "id" | "navigationId">,
    queryIndex?: number,
    apiData?: ChatGPTHistoryOutlineData | null,
  ): ChatGPTNavTargetSpec {
    const ref = item.navigationId || item.id
    const headingNav = parseChatGPTApiHeadingNavId(ref)
    const userNavId = parseChatGPTApiUserNavId(ref)
    const fallbackMsgId = extractChatGPTMessageIdFromRef(ref)

    const kind: "user" | "heading" =
      item.isUserQuery || item.level === 0 || userNavId !== null ? "user" : "heading"
    const messageId = headingNav?.messageId ?? userNavId ?? fallbackMsgId
    const level = headingNav?.level ?? item.level

    let occurrence: number | undefined
    if (kind === "heading" && item.id) {
      const occMatch = /::(\d+)$/.exec(item.id)
      if (occMatch) occurrence = Number(occMatch[1])
    }

    const visibleSlot = messageId && apiData ? apiData.slotByMessageId.get(messageId) ?? null : null
    const turnKey =
      messageId && apiData
        ? apiData.turnUserMessageIdByMessageId.get(messageId) ||
          (kind === "user" ? messageId : null)
        : kind === "user"
          ? messageId
          : null

    return {
      kind,
      messageId,
      turnKey,
      visibleSlot,
      level,
      orderInMessage: headingNav?.orderInMessage,
      occurrence,
      text: item.text,
      queryIndex,
    }
  }

  private buildNavTargetSpecFromElement(
    element: HTMLElement,
    apiData: ChatGPTHistoryOutlineData | null,
  ): ChatGPTNavTargetSpec | null {
    const tag = element.tagName.toLowerCase()
    const isHeading = /^h[1-6]$/.test(tag)
    const isUser = !isHeading && element.matches(this.getUserQuerySelector())
    const kind: "user" | "heading" = isHeading ? "heading" : "user"
    const roleHint = isHeading ? "assistant" : isUser ? "user" : null
    const messageId = apiData
      ? this.resolveApiMessageId(element, roleHint, apiData)
      : this.resolveElementMessageIds(element)[0] ?? null
    const turnKey =
      (messageId && apiData?.turnUserMessageIdByMessageId.get(messageId)) ||
      this.resolveElementTurnKey(element)
    const visibleSlot = messageId && apiData ? apiData.slotByMessageId.get(messageId) ?? null : null

    if (!messageId && !turnKey) return null

    if (kind === "user") {
      return {
        kind: "user",
        messageId,
        turnKey,
        visibleSlot,
        level: 0,
        text: this.extractUserQueryText(element),
      }
    }

    const level = parseInt(tag.charAt(1), 10)
    const text = this.normalizeHeadingMatchText(element.textContent || "")
    let orderInMessage: number | undefined
    let occurrence: number | undefined
    const scope = this.getOutlineExtractionContainer()
    if (messageId && scope) {
      // 按当前消息内真实 DOM 标题序精确算出 occurrence 与 orderInMessage，
      // 防止同一回复含多个同名标题时 Stage 3 重抓错跳到第一个同名标题。
      const sameMessageHeadings = Array.from(
        scope.querySelectorAll("h1, h2, h3, h4, h5, h6"),
      ).filter((el): el is HTMLElement => {
        if (!(el instanceof HTMLElement)) return false
        if (this.shouldSkipOutlineHeading(el)) return false
        if (!this.normalizeHeadingMatchText(el.textContent || "")) return false
        if (apiData) {
          return this.resolveApiMessageId(el, "assistant", apiData) === messageId
        }
        return this.resolveElementMessageIds(el).includes(messageId)
      })
      const domIndex = sameMessageHeadings.indexOf(element)
      if (domIndex >= 0) {
        let sameCount = 0
        for (let i = 0; i < domIndex; i += 1) {
          const sibling = sameMessageHeadings[i]
          if (
            Number(sibling.tagName.charAt(1)) === level &&
            this.normalizeHeadingMatchText(sibling.textContent || "") === text
          ) {
            sameCount += 1
          }
        }
        occurrence = sameCount
        if (apiData) {
          const assistant = apiData.assistantByMessageId.get(messageId)
          const matched = assistant?.headings.find(
            (h) =>
              h.level === level &&
              this.normalizeHeadingMatchText(h.text) === text &&
              h.occurrence === sameCount,
          )
          orderInMessage = matched ? matched.orderInMessage : domIndex
        } else {
          orderInMessage = domIndex
        }
      }
    }
    if (orderInMessage === undefined && messageId && apiData) {
      const assistant = apiData.assistantByMessageId.get(messageId)
      const matched = assistant?.headings.find(
        (h) => h.level === level && this.normalizeHeadingMatchText(h.text) === text,
      )
      if (matched) {
        orderInMessage = matched.orderInMessage
        occurrence = matched.occurrence
      }
    }

    return {
      kind: "heading",
      messageId,
      turnKey,
      visibleSlot,
      level,
      orderInMessage,
      occurrence,
      text,
    }
  }

  /**
   * Stage 2：在当前可见容器内按消息 UUID 精确锁定目标元素（User Query 或 AI Reply Heading）。
   * 拥有精确 messageId 时严禁跨轮/跨消息模糊回退。
   */
  private findTargetElementInDom(
    container: ParentNode,
    spec: ChatGPTNavTargetSpec,
    apiData: ChatGPTHistoryOutlineData | null,
  ): HTMLElement | null {
    if (spec.kind === "message") {
      if (!spec.messageId) return null
      const userQuerySelector = this.getUserQuerySelector()
      const selector = [
        userQuerySelector,
        this.config.selectors.assistantResponse,
        "[data-response-body]",
        "[data-dil-message-id]",
      ].join(", ")
      for (const el of Array.from(container.querySelectorAll(selector))) {
        if (!(el instanceof HTMLElement) || this.isExcludedChatGPTNode(el)) continue
        const isUser = el.matches(userQuerySelector)
        if (
          apiData &&
          this.resolveApiMessageId(el, isUser ? "user" : "assistant", apiData) === spec.messageId
        ) {
          return el
        }
        if (this.resolveElementMessageIds(el).includes(spec.messageId)) {
          return el
        }
      }
      return null
    }

    if (spec.kind === "user") {
      if (!spec.messageId && !spec.turnKey) return null
      const selector = this.getUserQuerySelector()
      const candidates = Array.from(container.querySelectorAll(selector)).filter(
        (el): el is HTMLElement => el instanceof HTMLElement && !this.isExcludedChatGPTNode(el),
      )

      for (const el of candidates) {
        if (spec.messageId) {
          if (apiData && this.resolveApiMessageId(el, "user", apiData) === spec.messageId) {
            return el
          }
          if (this.resolveElementMessageIds(el).includes(spec.messageId)) {
            return el
          }
        }
        if (spec.turnKey && this.resolveElementTurnKey(el) === spec.turnKey) {
          return el
        }
      }
      return null
    }

    if (!spec.messageId) return null
    const assistant = apiData?.assistantByMessageId.get(spec.messageId)
    const mounted: Array<OutlineItem & { element: HTMLElement }> = []
    for (const element of Array.from(container.querySelectorAll("h1, h2, h3, h4, h5, h6"))) {
      if (!(element instanceof HTMLElement) || this.shouldSkipOutlineHeading(element)) continue
      const belongsToMessage =
        apiData && assistant
          ? this.resolveApiMessageId(element, "assistant", apiData) === spec.messageId
          : this.resolveElementMessageIds(element).includes(spec.messageId)
      if (!belongsToMessage) continue
      const text = this.normalizeHeadingMatchText(element.textContent || "")
      if (text) mounted.push({ element, level: Number(element.tagName.charAt(1)), text })
    }

    if (mounted.length === 0) return null
    const text = this.normalizeHeadingMatchText(spec.text)
    const matchesTarget = (heading: { level: number; text: string }) =>
      heading.level === spec.level && heading.text === text
    const expected = assistant
      ? this.matchChatGPTHeadings(assistant.headings, mounted, assistant.hasHtmlHeadings).filter(
          ({ heading }) => matchesTarget(heading),
        )
      : []
    if (expected.length > 0) {
      const target =
        spec.occurrence !== undefined || expected.length === 1
          ? expected[spec.occurrence ?? 0]
          : expected.find(({ heading }) => heading.orderInMessage === spec.orderInMessage)
      if (!target) return null
      return mounted[target.domIndex]?.element ?? null
    }

    // DOM 独有标题或刚生成的新消息仍须命中原出现序号，绝不退回第一个同名标题。
    return mounted.filter(matchesTarget)[spec.occurrence ?? 0]?.element ?? null
  }

  /** Stage 0.2：查找可能已存在但内容尚未挂载的 turn 空壳（中过渡版虚拟滚动兼容）。 */
  private findTurnShellInDom(
    container: ParentNode,
    spec: ChatGPTNavTargetSpec,
  ): HTMLElement | null {
    const keys = new Set<string>()
    if (spec.turnKey) keys.add(spec.turnKey)
    if (spec.messageId) keys.add(spec.messageId)
    if (keys.size === 0) return null

    const shells = Array.from(
      container.querySelectorAll(
        "[data-turn-key], [data-turn-id-container], [data-turn-id], [data-content-search-turn-key]",
      ),
    )
    for (const shell of shells) {
      if (!(shell instanceof HTMLElement) || this.isExcludedChatGPTNode(shell)) continue
      const candidateKey =
        shell.getAttribute("data-turn-key") ||
        shell.getAttribute("data-turn-id-container") ||
        shell.getAttribute("data-turn-id") ||
        shell.getAttribute("data-content-search-turn-key")
      if (candidateKey && keys.has(candidateKey)) {
        return shell
      }
    }
    return null
  }

  private getRelativeTopInScrollContainer(scrollContainer: HTMLElement, element: Element): number {
    return (
      element.getBoundingClientRect().top -
      scrollContainer.getBoundingClientRect().top +
      scrollContainer.scrollTop
    )
  }

  /**
   * 读取当前挂载窗口内所有可归属到 API visibleSlot 的消息锚点（按 slot 升序）。
   * 同时服务于 Stage 1 闭环探测、Stage 3 锚定、以及大纲虚拟高亮快照。
   */
  private readMountedWindowSlots(
    scrollContainer: HTMLElement,
    apiData: ChatGPTHistoryOutlineData,
  ): ChatGPTMountedSlotAnchor[] {
    const scope = this.getOutlineExtractionContainer() || scrollContainer
    const userQuerySelector = this.getUserQuerySelector()
    const selector = [
      userQuerySelector,
      this.config.selectors.assistantResponse,
      "[data-response-body]",
      "[data-dil-message-id]",
    ].join(", ")

    const containerRect = scrollContainer.getBoundingClientRect()
    const scrollTop = scrollContainer.scrollTop
    const bySlot = new Map<number, ChatGPTMountedSlotAnchor>()

    for (const el of Array.from(scope.querySelectorAll(selector))) {
      if (!(el instanceof HTMLElement) || this.isExcludedChatGPTNode(el)) continue
      const rect = el.getBoundingClientRect()
      if (rect.height <= 0 || rect.width <= 0) continue

      const isUser = el.matches(userQuerySelector)
      const msgId = this.resolveApiMessageId(el, isUser ? "user" : "assistant", apiData)
      if (!msgId) continue

      const slot = apiData.slotByMessageId.get(msgId)
      if (slot === undefined) continue

      const top = rect.top - containerRect.top + scrollTop
      const bottom = top + rect.height
      const existing = bySlot.get(slot)
      if (!existing) {
        bySlot.set(slot, {
          messageId: msgId,
          slot,
          top,
          bottom,
          height: rect.height,
          element: el,
        })
      } else {
        const mergedTop = Math.min(existing.top, top)
        const mergedBottom = Math.max(existing.bottom, bottom)
        existing.top = mergedTop
        existing.bottom = mergedBottom
        existing.height = mergedBottom - mergedTop
      }
    }

    return Array.from(bySlot.values()).sort((a, b) => a.slot - b.slot)
  }

  private hasVirtualizedTurnsBelow(root?: ParentNode | null): boolean {
    const scope = root ?? this.findCurrentResponseContainer()
    if (!scope) return false
    const marker = scope.querySelector('[data-virtualized-turns-below="true"]')
    return Boolean(marker && !this.isExcludedChatGPTNode(marker))
  }

  private getVirtualizedTopSpacerHeight(root?: ParentNode | null): number {
    const scope = root ?? this.findCurrentResponseContainer()
    if (!scope) return 0
    const firstTurn = scope.querySelector("[data-virtualized-turn]")
    const wrapper = firstTurn?.parentElement
    if (!(wrapper instanceof HTMLElement)) return 0
    const marginTop = parseFloat(window.getComputedStyle(wrapper).marginTop || "0")
    return Number.isFinite(marginTop) ? Math.max(0, marginTop) : 0
  }

  private async waitForProbeStepSettle(
    scrollContainer: HTMLElement,
    spec: ChatGPTNavTargetSpec,
    apiData: ChatGPTHistoryOutlineData,
    prevSignature: string,
    navState: ChatGPTActiveNavState,
  ): Promise<HTMLElement | null> {
    const scope = this.getOutlineExtractionContainer() || scrollContainer
    const deadline = Date.now() + CHATGPT_PROBE_SETTLE_MAX_MS
    let changedOnce = false

    while (Date.now() < deadline) {
      if (this.isNavStateCancelled(navState)) return null
      const hit = this.findTargetElementInDom(scope, spec, apiData)
      if (hit) return hit

      const mounted = this.readMountedWindowSlots(scrollContainer, apiData)
      const signature =
        mounted.length > 0
          ? `${mounted[0].slot}:${mounted[mounted.length - 1].slot}:${Math.round(scrollContainer.scrollHeight)}`
          : `empty:${Math.round(scrollContainer.scrollHeight)}`

      if (signature !== prevSignature) {
        if (changedOnce) return null
        changedOnce = true
      }

      const ok = await this.sleepAbortable(CHATGPT_PROBE_SETTLE_POLL_MS, navState.controller.signal)
      if (!ok) return null
    }
    if (this.isNavStateCancelled(navState)) return null
    return this.findTargetElementInDom(scope, spec, apiData)
  }

  /**
   * 触顶等待服务端历史翻页：
   * 滚顶并派发合成向上 WheelEvent（isTrusted=false，不触发用户中断），
   * 监听 scrollHeight 增长、最早挂载 slot 前移或目标直接挂载。
   */
  private async waitForTopServerPagination(
    scrollContainer: HTMLElement,
    prevMinSlot: number,
    spec: ChatGPTNavTargetSpec,
    apiData: ChatGPTHistoryOutlineData,
    navState: ChatGPTActiveNavState,
  ): Promise<{ progressed: boolean; hit: HTMLElement | null }> {
    const scope = this.getOutlineExtractionContainer() || scrollContainer
    const beforeHeight = scrollContainer.scrollHeight

    this.scrollContainerInstant(scrollContainer, 0)
    scrollContainer.dispatchEvent(new WheelEvent("wheel", { deltaY: -160, bubbles: true }))

    const startAt = Date.now()
    const baseDeadline = startAt + CHATGPT_TOP_PAGINATION_WAIT_MS
    const activeDeadline = startAt + CHATGPT_TOP_PAGINATION_ACTIVE_WAIT_MS
    let noIndicatorTicks = 0

    while (Date.now() < activeDeadline) {
      if (this.isNavStateCancelled(navState)) {
        return { progressed: false, hit: null }
      }

      const hit = this.findTargetElementInDom(scope, spec, apiData)
      if (hit) {
        return { progressed: true, hit }
      }

      const currentHeight = scrollContainer.scrollHeight
      const mounted = this.readMountedWindowSlots(scrollContainer, apiData)
      const currentMinSlot = mounted[0]?.slot ?? prevMinSlot

      if (currentHeight > beforeHeight + 24 || currentMinSlot < prevMinSlot) {
        return { progressed: true, hit: null }
      }

      const hasIndicator = this.hasTopHistoryLoadingIndicator(scope)
      if (!hasIndicator) {
        noIndicatorTicks += 1
        // 无加载指示器且连续等待约 420ms 仍无高度或槽位变化，或已超基础等待预算，确认已到服务端历史起点
        if (noIndicatorTicks >= 6 || Date.now() >= baseDeadline) {
          return { progressed: false, hit: null }
        }
      } else {
        noIndicatorTicks = 0
      }

      if (scrollContainer.scrollTop > 4) {
        this.scrollContainerInstant(scrollContainer, 0)
      }

      const ok = await this.sleepAbortable(70, navState.controller.signal)
      if (!ok) return { progressed: false, hit: null }
    }

    return { progressed: false, hit: null }
  }

  /**
   * Stage 0 + Stage 1 + Stage 2 核心定位引擎（同时供 resolveOutlineTarget、Stage 3 重抓与阅读历史恢复复用）。
   */
  private async probeAndLocateTarget(
    spec: ChatGPTNavTargetSpec,
    apiData: ChatGPTHistoryOutlineData,
    navState: ChatGPTActiveNavState,
    options?: { allowRollbackOnMiss?: boolean },
  ): Promise<{ element: HTMLElement | null; everObserved: boolean }> {
    const scrollContainer = this.readNavScrollContainer(navState)
    if (!scrollContainer) return { element: null, everObserved: false }
    const scope = this.getOutlineExtractionContainer() || scrollContainer

    // Stage 0.1：已挂载直达
    const directHit = this.findTargetElementInDom(scope, spec, apiData)
    if (directHit) {
      return { element: directHit, everObserved: true }
    }

    // Stage 0.2：空壳唤醒（中过渡版离屏空壳仍在 DOM 中）
    const shell = this.findTurnShellInDom(scope, spec)
    if (shell) {
      const shellTop = this.getRelativeTopInScrollContainer(scrollContainer, shell)
      this.scrollContainerInstant(
        scrollContainer,
        Math.max(0, shellTop - CHATGPT_TARGET_TOP_MARGIN_PX),
      )
      const deadline = Date.now() + CHATGPT_SHELL_MOUNT_WAIT_MS
      while (Date.now() < deadline) {
        if (this.isNavStateCancelled(navState)) return { element: null, everObserved: false }
        const hit = this.findTargetElementInDom(scope, spec, apiData)
        if (hit) return { element: hit, everObserved: true }
        const ok = await this.sleepAbortable(45, navState.controller.signal)
        if (!ok) return { element: null, everObserved: false }
      }
    }

    if (spec.visibleSlot === null || scrollContainer.scrollHeight <= scrollContainer.clientHeight) {
      return { element: null, everObserved: false }
    }

    // Stage 1：加权闭环探测 + 触顶等服务端翻页 + 顶部插高平移的动态二分
    const targetSlot = spec.visibleSlot
    const initialScrollTop = scrollContainer.scrollTop
    let lastScrollHeight = scrollContainer.scrollHeight
    let lowTop = 0
    let highTop = Math.max(0, lastScrollHeight - scrollContainer.clientHeight)
    let topPaginationWaits = 0
    let inWindowMissCount = 0
    let lastDirection: -1 | 0 | 1 = 0
    let sameDirectionCount = 0
    let oscillationCount = 0
    let everObserved = false

    for (let attempt = 0; attempt < CHATGPT_PROBE_MAX_ATTEMPTS; attempt += 1) {
      if (this.isNavStateCancelled(navState)) {
        return { element: null, everObserved }
      }

      const currentScope = this.getOutlineExtractionContainer() || scrollContainer
      const hit = this.findTargetElementInDom(currentScope, spec, apiData)
      if (hit) {
        return { element: hit, everObserved: true }
      }

      const mountedShell = this.findTurnShellInDom(currentScope, spec)
      if (mountedShell) {
        everObserved = true
        const shellTop = this.getRelativeTopInScrollContainer(scrollContainer, mountedShell)
        this.scrollContainerInstant(
          scrollContainer,
          Math.max(0, shellTop - CHATGPT_TARGET_TOP_MARGIN_PX),
        )
        const settledHit = await this.waitForProbeStepSettle(
          scrollContainer,
          spec,
          apiData,
          `shell:${attempt}`,
          navState,
        )
        // 等待取消和未挂载都返回 null，取消时不能继续本轮的估算滚动。
        if (this.isNavStateCancelled(navState)) return { element: null, everObserved }
        if (settledHit) return { element: settledHit, everObserved: true }
      }

      const currScrollHeight = scrollContainer.scrollHeight
      const currMaxScroll = Math.max(0, currScrollHeight - scrollContainer.clientHeight)
      const heightDelta = currScrollHeight - lastScrollHeight
      lastScrollHeight = currScrollHeight

      // 搜索区间不变量保护：
      // - 总高度增加（heightDelta > 0）：目标至多下移 heightDelta、至少不动，
      //   只能抬高 highTop，严禁无条件抬高 lowTop（否则会直接把顶部刚前插或展开前的区间排除出搜索范围）；
      // - 总高度收缩（heightDelta < 0）：目标至多上移 |heightDelta|，同步下调 lowTop 防止遗漏目标。
      if (heightDelta > 10) {
        highTop = Math.min(currMaxScroll, Math.max(lowTop, highTop + heightDelta))
      } else if (heightDelta < -10) {
        lowTop = Math.max(0, lowTop + heightDelta)
        highTop = Math.min(currMaxScroll, Math.max(lowTop, highTop))
      } else {
        highTop = Math.min(currMaxScroll, highTop)
        lowTop = Math.min(lowTop, highTop)
      }

      const mounted = this.readMountedWindowSlots(scrollContainer, apiData)
      const prevSignature =
        mounted.length > 0
          ? `${mounted[0].slot}:${mounted[mounted.length - 1].slot}:${Math.round(currScrollHeight)}`
          : `empty:${Math.round(currScrollHeight)}`

      if (mounted.length === 0) {
        const weightRatio =
          apiData.totalWeight > 0 ? apiData.cumulativeWeights[targetSlot] / apiData.totalWeight : 0
        const estimated = currMaxScroll * weightRatio
        this.scrollContainerInstant(scrollContainer, estimated)
        const settledHit = await this.waitForProbeStepSettle(
          scrollContainer,
          spec,
          apiData,
          prevSignature,
          navState,
        )
        if (settledHit) return { element: settledHit, everObserved: true }
        continue
      }

      const first = mounted[0]
      const last = mounted[mounted.length - 1]
      const clientHeight = Math.max(200, scrollContainer.clientHeight)
      let nextTop: number

      if (targetSlot < first.slot) {
        // 目标在当前挂载窗口上方
        inWindowMissCount = 0
        if (lastDirection === 1) oscillationCount += 1
        sameDirectionCount = lastDirection === -1 ? sameDirectionCount + 1 : 1
        lastDirection = -1

        highTop = Math.min(highTop, Math.max(0, first.top - 1))
        if (lowTop > highTop) lowTop = 0

        const nearTop = scrollContainer.scrollTop <= 16 || first.top <= 60
        if (nearTop) {
          if (topPaginationWaits >= CHATGPT_TOP_PAGINATION_MAX_WAITS) break
          topPaginationWaits += 1
          const pagination = await this.waitForTopServerPagination(
            scrollContainer,
            first.slot,
            spec,
            apiData,
            navState,
          )
          if (pagination.hit) {
            return { element: pagination.hit, everObserved: true }
          }
          if (!pagination.progressed) {
            break
          }
          // 服务端拉回了更早一页：放开搜索区间，重新基于最新挂载窗口收敛
          lastScrollHeight = scrollContainer.scrollHeight
          lowTop = 0
          highTop = Math.max(0, lastScrollHeight - scrollContainer.clientHeight)
          oscillationCount = 0
          continue
        }

        const aboveWeight = apiData.cumulativeWeights[first.slot]
        const targetWeight = apiData.cumulativeWeights[targetSlot]
        const hasPendingServerHistory = this.hasTopHistoryLoadingIndicator(currentScope)

        if (oscillationCount >= 2 && highTop > lowTop + 4) {
          nextTop = (lowTop + highTop) / 2
        } else if (hasPendingServerHistory && sameDirectionCount >= 3) {
          // 仍有未加载的服务端更早历史且持续向上未命中：直接触顶触发服务端翻页
          nextTop = 0
        } else {
          const ratio = aboveWeight > 0 ? targetWeight / aboveWeight : 0
          let predicted = first.top * ratio - CHATGPT_TARGET_TOP_MARGIN_PX
          // 步进下限保护：避免高度估算失真时小步慢挪
          if (scrollContainer.scrollTop - predicted < clientHeight * 0.4) {
            const minStep = Math.max(
              clientHeight * 0.85,
              (scrollContainer.scrollTop - lowTop) * 0.5,
            )
            predicted = scrollContainer.scrollTop - minStep
          }
          nextTop = Math.min(highTop, Math.max(lowTop, predicted))
        }
      } else if (targetSlot > last.slot) {
        // 目标在当前挂载窗口下方
        inWindowMissCount = 0
        if (lastDirection === -1) oscillationCount += 1
        sameDirectionCount = lastDirection === 1 ? sameDirectionCount + 1 : 1
        lastDirection = 1

        lowTop = Math.max(lowTop, Math.min(currMaxScroll, last.bottom - clientHeight + 1))
        if (highTop < lowTop) highTop = currMaxScroll

        const nearBottom =
          scrollContainer.scrollTop >= currMaxScroll - 8 &&
          !this.hasVirtualizedTurnsBelow(currentScope)
        if (nearBottom) {
          const ok = await this.sleepAbortable(220, navState.controller.signal)
          if (!ok || this.isNavStateCancelled(navState)) return { element: null, everObserved }
          const retryHit = this.findTargetElementInDom(currentScope, spec, apiData)
          if (retryHit) {
            return { element: retryHit, everObserved: true }
          }
          break
        }

        const belowWeight = Math.max(1, apiData.totalWeight - apiData.cumulativeWeights[last.slot])
        const remWeight = Math.max(
          0,
          apiData.cumulativeWeights[targetSlot] - apiData.cumulativeWeights[last.slot],
        )

        if (oscillationCount >= 2 && highTop > lowTop + 4) {
          nextTop = (lowTop + highTop) / 2
        } else {
          const remainingPx = Math.max(0, currScrollHeight - last.bottom)
          let predicted =
            last.bottom + remainingPx * (remWeight / belowWeight) - CHATGPT_TARGET_TOP_MARGIN_PX
          if (predicted - scrollContainer.scrollTop < clientHeight * 0.4) {
            const minStep = Math.max(
              clientHeight * 0.85,
              (highTop - scrollContainer.scrollTop) * 0.5,
            )
            predicted = scrollContainer.scrollTop + minStep
          }
          nextTop = Math.min(highTop, Math.max(lowTop, predicted))
        }
      } else {
        // targetSlot 处于 [first.slot, last.slot] 区间内但目标尚未渲染出元素
        everObserved = true
        inWindowMissCount += 1
        if (inWindowMissCount > 4) break

        // 找到目标槽位相邻的已挂载锚点并在其间微调定位
        let prevAnchor = first
        let nextAnchor = last
        for (const item of mounted) {
          if (item.slot <= targetSlot) prevAnchor = item
          if (item.slot >= targetSlot) {
            nextAnchor = item
            break
          }
        }
        if (prevAnchor.slot === nextAnchor.slot) {
          nextTop = Math.max(0, prevAnchor.top - CHATGPT_TARGET_TOP_MARGIN_PX)
        } else {
          const frac = (targetSlot - prevAnchor.slot) / (nextAnchor.slot - prevAnchor.slot)
          nextTop =
            prevAnchor.top + (nextAnchor.top - prevAnchor.top) * frac - CHATGPT_TARGET_TOP_MARGIN_PX
        }
      }

      this.scrollContainerInstant(scrollContainer, nextTop)
      const settledHit = await this.waitForProbeStepSettle(
        scrollContainer,
        spec,
        apiData,
        prevSignature,
        navState,
      )
      if (settledHit) {
        return { element: settledHit, everObserved: true }
      }
    }

    // 区分“从未观测到目标”与“曾观测到目标”：
    // 仅在未被用户/新请求中断且全程从未观测到目标时才安全回滚到跳转前位置，绝不把已接近目标的视口弹回原轮。
    if (
      options?.allowRollbackOnMiss &&
      !everObserved &&
      !navState.userAborted &&
      !this.isNavStateCancelled(navState)
    ) {
      this.scrollContainerInstant(scrollContainer, initialScrollTop)
    }
    return { element: null, everObserved }
  }

  override async resolveOutlineTarget(
    item: Pick<OutlineItem, "level" | "text" | "isUserQuery" | "id" | "navigationId">,
    queryIndex?: number,
    sourceId = "conversation",
  ): Promise<Element | null> {
    if (sourceId !== "conversation") {
      return super.resolveOutlineTarget(item, queryIndex, sourceId)
    }

    const sessionId = this.getSessionId()
    const apiData =
      this.isStandardConversationApiPage() &&
      this.apiOutlineData &&
      this.apiOutlineData.sessionId === sessionId
        ? this.apiOutlineData
        : null

    const spec = this.buildNavTargetSpec(item, queryIndex, apiData)
    const scope = this.getOutlineExtractionContainer()

    // 非标准会话或尚无 API 数据时，走严格容器限定的同步查找
    if (!apiData || !spec.messageId) {
      this.stopBackgroundAnchorGuard()
      this.abortActiveOutlineNavigation()
      if (spec.messageId && this.supportsAsyncOutlineNavigation()) {
        return scope ? this.findTargetElementInDom(scope, spec, null) : null
      }
      return super.resolveOutlineTarget(item, queryIndex, sourceId)
    }

    const navState = this.startOutlineNavSession()
    try {
      const { element } = await this.probeAndLocateTarget(spec, apiData, navState, {
        allowRollbackOnMiss: true,
      })
      if (element && !this.isNavStateCancelled(navState)) {
        this.pendingStage3Target = {
          element,
          spec,
          resolvedAt: Date.now(),
        }
        return element
      }
      return null
    } finally {
      this.finishOutlineNavSession(navState)
    }
  }

  private alignElementToTopMargin(
    scrollContainer: HTMLElement,
    element: HTMLElement,
    marginPx = CHATGPT_TARGET_TOP_MARGIN_PX,
  ): number {
    const visualError =
      element.getBoundingClientRect().top - scrollContainer.getBoundingClientRect().top - marginPx
    if (Math.abs(visualError) <= 1) return 0
    this.scrollContainerInstant(scrollContainer, scrollContainer.scrollTop + visualError)
    return visualError
  }

  private hasPendingCodeMirrorBatchMount(): boolean {
    if (typeof document !== "undefined") {
      const raw = document.documentElement?.dataset?.[CHATGPT_CM_BATCH_MOUNT_QUEUED_DATASET_KEY]
      if (raw !== undefined) {
        const queued = Number(raw)
        if (Number.isFinite(queued) && queued > 0) return true
      }
    }
    if (typeof window === "undefined") return false
    const patch = (
      window as unknown as {
        __ophelChatGptCmBatchMount?: { state?: () => { queued?: number } }
      }
    ).__ophelChatGptCmBatchMount
    const queued = patch?.state?.()?.queued
    return typeof queued === "number" && queued > 0
  }

  private transferOutlineHighlight(
    fromElement: HTMLElement,
    toElement: HTMLElement,
    remainingMs = 2000,
  ): void {
    if (!fromElement.classList.contains("outline-highlight") || remainingMs <= 0) return
    toElement.classList.add("outline-highlight")
    setTimeout(() => {
      toElement.classList.remove("outline-highlight")
    }, remainingMs)
  }

  /**
   * 优先返回外层虚拟化 turn 壳（[data-virtualized-turn]），确保兄弟遍历与 ResizeObserver
   * 作用在真实列表项层级而非内层 [data-turn-key]。
   */
  private findTurnWrapperElement(el: Element): HTMLElement | null {
    const virtualTurn = el.closest("[data-virtualized-turn]")
    if (virtualTurn instanceof HTMLElement) return virtualTurn
    const fallbackTurn = el.closest(
      '[data-turn-id-container], [data-turn-key], section[data-turn], [data-testid^="conversation-turn-"]',
    )
    return fallbackTurn instanceof HTMLElement ? fallbackTurn : null
  }

  private resolveTurnWrapperKey(turnEl: HTMLElement): string | null {
    const direct = this.resolveElementTurnKey(turnEl)
    if (direct) return direct
    const nested = turnEl.querySelector(
      "[data-turn-key], [data-content-search-turn-key], [data-turn-id-container], [data-turn-id]",
    )
    if (!nested) return null
    return this.resolveElementTurnKey(nested)
  }

  private isTurnLikeElement(el: Element): el is HTMLElement {
    if (!(el instanceof HTMLElement)) return false
    return (
      el.hasAttribute("data-virtualized-turn") ||
      el.hasAttribute("data-turn-id-container") ||
      el.hasAttribute("data-turn-key") ||
      el.matches('section[data-turn], [data-testid^="conversation-turn-"]')
    )
  }

  private collectPrecedingTurnWrappers(
    targetTurn: HTMLElement,
    observeRoot: ParentNode,
    limit: number,
  ): HTMLElement[] {
    const result: HTMLElement[] = []
    let prev = targetTurn.previousElementSibling
    while (prev && result.length < limit) {
      if (this.isTurnLikeElement(prev)) {
        result.push(prev)
      }
      prev = prev.previousElementSibling
    }
    if (result.length > 0) {
      return result
    }

    // 兼容非直接兄弟排布的过渡 DOM 结构
    const allTurns = Array.from(
      observeRoot.querySelectorAll(
        '[data-virtualized-turn], [data-turn-id-container], section[data-turn], [data-testid^="conversation-turn-"]',
      ),
    ).filter(
      (el): el is HTMLElement => el instanceof HTMLElement && !this.isExcludedChatGPTNode(el),
    )
    const targetIdx = allTurns.indexOf(targetTurn)
    if (targetIdx <= 0) return []
    const start = Math.max(0, targetIdx - limit)
    for (let i = targetIdx - 1; i >= start; i -= 1) {
      result.push(allTurns[i])
    }
    return result
  }

  private hasVisibleLoadingIndicatorInside(root: ParentNode): boolean {
    const indicators = Array.from(root.querySelectorAll("[data-loading-indicator]"))
    for (const indicator of indicators) {
      if (!(indicator instanceof HTMLElement)) continue
      if (this.isExcludedChatGPTNode(indicator)) continue
      if (indicator.closest("button, header, form")) continue
      const style = window.getComputedStyle(indicator)
      if (style.display === "none" || style.visibility === "hidden") continue
      const rect = indicator.getBoundingClientRect()
      if (rect.width > 0 || rect.height > 0) return true
    }
    return false
  }

  private isRichContentHydrated(container: HTMLElement): boolean {
    const richNodes = Array.from(
      container.querySelectorAll("pre, table, img, canvas, .cm-editor, .katex"),
    )
    for (const node of richNodes) {
      if (!(node instanceof HTMLElement) || this.isExcludedChatGPTNode(node)) continue
      const rect = node.getBoundingClientRect()
      if (rect.height >= 24 && rect.width > 0) {
        return true
      }
    }
    return false
  }

  private isAssistantBodyNodeHydrated(node: HTMLElement): boolean {
    const rect = node.getBoundingClientRect()
    if (rect.height < CHATGPT_BG_GUARD_UNHYDRATED_HEIGHT_PX) return false
    const textLen = (node.textContent || "").trim().length
    if (textLen >= CHATGPT_BG_GUARD_UNHYDRATED_TEXT_LENGTH) return true
    if (rect.height >= CHATGPT_BG_GUARD_HYDRATED_LARGE_HEIGHT_PX && textLen > 0) return true
    return this.isRichContentHydrated(node)
  }

  /**
   * 检测单个已挂载 turn 是否处于“仅挂出 user 提问骨架、AI 回复尚未水合或正在加载”的待展开态。
   * 仅检查该 turn 内部，绝不读取对话顶部远处的历史翻页 loading indicator，避免假阳性续命。
   */
  private isTurnElementLoadingOrUnhydrated(
    turnEl: HTMLElement,
    apiData: ChatGPTHistoryOutlineData | null,
  ): boolean {
    if (this.hasVisibleLoadingIndicatorInside(turnEl)) {
      return true
    }
    if (!apiData) return false

    const turnKey = this.resolveTurnWrapperKey(turnEl)
    if (!turnKey) return false

    const assistantIds = apiData.assistantMessageIdsByTurnUserId.get(turnKey)
    if (!assistantIds || assistantIds.length === 0) return false

    let expectedPlainLength = 0
    let expectedWeight = 0
    for (const id of assistantIds) {
      const assistant = apiData.assistantByMessageId.get(id)
      if (!assistant) continue
      expectedPlainLength += assistant.plainLength
      expectedWeight += apiData.slotWeights[assistant.visibleSlot] ?? 0
    }
    if (
      expectedPlainLength < CHATGPT_BG_GUARD_HYDRATION_MIN_PLAIN_LENGTH &&
      expectedWeight < CHATGPT_BG_GUARD_HYDRATION_MIN_WEIGHT
    ) {
      return false
    }

    // 优先检查精确正文容器，避免仅挂出含 sr-only 与操作按钮的外层助手壳被误判为已水合；
    // 且必须在同一个节点上同时满足高度与内容阈值，严禁跨节点混拼。
    const bodyNodes = Array.from(
      turnEl.querySelectorAll(
        "[data-response-body], [data-dil-response], [data-markdown-text-style]",
      ),
    ).filter(
      (el): el is HTMLElement => el instanceof HTMLElement && !this.isExcludedChatGPTNode(el),
    )
    if (bodyNodes.length > 0) {
      return !bodyNodes.some((node) => this.isAssistantBodyNodeHydrated(node))
    }

    // 兼容不含新版正文容器属性的过渡/旧版结构：要求外层助手节点内确实出现实际内容块
    const fallbackSelector = [
      "[data-chatgpt-assistant-response]",
      this.config.selectors.assistantResponse,
    ]
      .filter(Boolean)
      .join(", ")
    if (!fallbackSelector) return true

    const fallbackNodes = Array.from(turnEl.querySelectorAll(fallbackSelector)).filter(
      (el): el is HTMLElement => el instanceof HTMLElement && !this.isExcludedChatGPTNode(el),
    )
    if (fallbackNodes.length === 0) return true

    for (const node of fallbackNodes) {
      if (!this.isAssistantBodyNodeHydrated(node)) continue
      const contentBlock = node.querySelector(
        "p, ul, ol, blockquote, h1, h2, h3, pre, table, img, canvas, .cm-editor, .katex",
      )
      if (contentBlock instanceof HTMLElement && !contentBlock.closest("button")) {
        return false
      }
    }

    return true
  }

  private hasPendingHydrationAboveTarget(guard: ChatGPTBackgroundAnchorGuard): boolean {
    if (this.hasPendingCodeMirrorBatchMount()) return true
    if (!guard.currentTarget.isConnected) return true

    const targetTurn = this.findTurnWrapperElement(guard.currentTarget)
    if (!targetTurn) return false

    const containerRect = guard.scrollContainer.getBoundingClientRect()
    const precedingTurns = this.collectPrecedingTurnWrappers(
      targetTurn,
      guard.observeRoot,
      CHATGPT_BG_GUARD_HYDRATION_CHECK_TURN_LIMIT,
    )
    for (const turn of precedingTurns) {
      const turnRect = turn.getBoundingClientRect()
      if (turnRect.bottom < containerRect.top - CHATGPT_BG_GUARD_HYDRATION_MAX_DISTANCE_PX) {
        continue
      }
      if (this.isTurnElementLoadingOrUnhydrated(turn, guard.apiData)) {
        return true
      }
    }

    // 目标为 AI 子标题时，同轮内部位于该子标题上方的内容也可能仍在加载/水合
    const isHeadingTarget =
      guard.spec?.kind === "heading" || /^h[1-6]$/i.test(guard.currentTarget.tagName)
    if (isHeadingTarget && this.hasVisibleLoadingIndicatorInside(targetTurn)) {
      return true
    }

    return false
  }

  private isBackgroundGuardValid(guard: ChatGPTBackgroundAnchorGuard): boolean {
    return (
      this.backgroundAnchorGuard === guard &&
      !guard.controller.signal.aborted &&
      this.getSessionId() === guard.sessionId &&
      guard.scrollContainer.isConnected
    )
  }

  private stopBackgroundAnchorGuard(): void {
    const guard = this.backgroundAnchorGuard
    if (!guard) return
    this.backgroundAnchorGuard = null
    guard.reacquiring = false
    guard.controller.abort()
    guard.mutationObserver?.disconnect()
    guard.mutationObserver = null
    guard.resizeObserver?.disconnect()
    guard.resizeObserver = null
    guard.observedResizeTargets.clear()
    guard.precedingResizeTargets.clear()
    if (guard.quietTimer !== null) {
      clearTimeout(guard.quietTimer)
      guard.quietTimer = null
    }
    if (guard.maxTimer !== null) {
      clearTimeout(guard.maxTimer)
      guard.maxTimer = null
    }
    if (guard.deferredRafId !== null && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(guard.deferredRafId)
      guard.deferredRafId = null
    }
    guard.cleanupListeners()
  }

  private syncBackgroundGuardResizeTargets(guard: ChatGPTBackgroundAnchorGuard): void {
    const ro = guard.resizeObserver
    if (!ro || !this.isBackgroundGuardValid(guard)) return

    const desired = new Set<Element>()
    const preceding = new Set<Element>()

    if (guard.currentTarget.isConnected) {
      const targetTurn = this.findTurnWrapperElement(guard.currentTarget)
      if (targetTurn) {
        desired.add(targetTurn)
        // 直接观察 turn 所在列表父容器（flex-col），不依赖末尾会被移除的 [data-virtualized-turns-below]
        if (
          targetTurn.parentElement instanceof HTMLElement &&
          targetTurn.parentElement !== guard.scrollContainer
        ) {
          desired.add(targetTurn.parentElement)
        }
        for (const turn of this.collectPrecedingTurnWrappers(
          targetTurn,
          guard.observeRoot,
          CHATGPT_BG_GUARD_RESIZE_TURN_LIMIT,
        )) {
          desired.add(turn)
          preceding.add(turn)
        }
      } else if (
        guard.observeRoot instanceof HTMLElement &&
        guard.observeRoot !== guard.scrollContainer
      ) {
        desired.add(guard.observeRoot)
      }

      // 当目标是 AI 回复内子标题时，[data-virtualized-turn] 的 contain:size 可能暂未更新外层高度，
      // 额外观察其所在正文容器以捕获同轮子标题上方代码块/段落/图片展开。
      if (guard.spec?.kind === "heading" || /^h[1-6]$/i.test(guard.currentTarget.tagName)) {
        const bodyContainer = guard.currentTarget.closest(
          "[data-dil-response], [data-response-body], [data-markdown-text-style]",
        )
        if (bodyContainer instanceof HTMLElement) {
          desired.add(bodyContainer)
        }
      }
    }

    guard.precedingResizeTargets = preceding

    for (const existing of Array.from(guard.observedResizeTargets)) {
      if (!desired.has(existing) || !existing.isConnected) {
        ro.unobserve(existing)
        guard.observedResizeTargets.delete(existing)
      }
    }
    for (const next of desired) {
      if (!guard.observedResizeTargets.has(next)) {
        guard.observedResizeTargets.add(next)
        ro.observe(next)
      }
    }
  }

  private isMutationRelevantToGuard(
    guard: ChatGPTBackgroundAnchorGuard,
    mutations: MutationRecord[],
  ): { relevant: boolean; structuralChange: boolean; turnListChanged: boolean } {
    const target = guard.currentTarget
    let relevant = false
    let structuralChange = false
    let turnListChanged = false

    for (const mutation of mutations) {
      const mTarget = mutation.target
      if (mTarget === target) {
        if (mutation.type === "attributes") {
          relevant = true
        }
        continue
      }

      const pos = target.compareDocumentPosition(mTarget)
      if (pos & Node.DOCUMENT_POSITION_DISCONNECTED) {
        relevant = true
        turnListChanged = true
        continue
      }

      // 位于目标下方或目标内部后代的变更不影响目标顶部纵坐标，直接跳过（零重排）
      if (pos & Node.DOCUMENT_POSITION_FOLLOWING || pos & Node.DOCUMENT_POSITION_CONTAINED_BY) {
        continue
      }

      // 必须先于 DOCUMENT_POSITION_PRECEDING 判定 CONTAINS：
      // DOM 规范中祖先节点同时具备 CONTAINS | PRECEDING，若顺序颠倒会把祖先上位于目标下方的增删误判为上方变更。
      if (pos & Node.DOCUMENT_POSITION_CONTAINS) {
        if (mutation.type === "attributes") {
          relevant = true
          continue
        }
        if (mutation.type === "childList") {
          let touchesAboveOrTarget = false
          for (const node of Array.from(mutation.addedNodes)) {
            const isAtOrAboveTarget =
              node === target ||
              node.contains(target) ||
              !(
                target.compareDocumentPosition(node) &
                (Node.DOCUMENT_POSITION_FOLLOWING | Node.DOCUMENT_POSITION_CONTAINED_BY)
              )
            if (isAtOrAboveTarget) {
              touchesAboveOrTarget = true
              if (
                node instanceof Element &&
                (this.isTurnLikeElement(node) || node.querySelector("[data-virtualized-turn]"))
              ) {
                turnListChanged = true
              }
            }
          }
          if (mutation.removedNodes.length > 0) {
            // 移除节点已断连，通过 previousSibling 位置判断是否完全位于目标之后
            const prevSib = mutation.previousSibling
            const removedAfterTarget =
              prevSib !== null &&
              (prevSib === target ||
                prevSib.contains(target) ||
                Boolean(target.compareDocumentPosition(prevSib) & Node.DOCUMENT_POSITION_FOLLOWING))
            if (!removedAfterTarget) {
              touchesAboveOrTarget = true
              for (const node of Array.from(mutation.removedNodes)) {
                if (
                  node instanceof Element &&
                  (this.isTurnLikeElement(node) || node.querySelector("[data-virtualized-turn]"))
                ) {
                  turnListChanged = true
                  break
                }
              }
            }
          }
          if (touchesAboveOrTarget) {
            relevant = true
            structuralChange = true
          }
        }
        continue
      }

      if (pos & Node.DOCUMENT_POSITION_PRECEDING) {
        relevant = true
        if (
          mutation.type === "childList" &&
          (mutation.addedNodes.length > 0 || mutation.removedNodes.length > 0)
        ) {
          structuralChange = true
          for (const node of Array.from(mutation.addedNodes)) {
            if (
              node instanceof Element &&
              (this.isTurnLikeElement(node) || node.querySelector("[data-virtualized-turn]"))
            ) {
              turnListChanged = true
              break
            }
          }
        }
      }
    }

    return { relevant, structuralChange, turnListChanged }
  }

  private scheduleBackgroundGuardQuietCheck(guard: ChatGPTBackgroundAnchorGuard): void {
    if (!this.isBackgroundGuardValid(guard)) return
    if (guard.quietTimer !== null) {
      clearTimeout(guard.quietTimer)
      guard.quietTimer = null
    }

    const now = Date.now()
    const remainingTotal = CHATGPT_BG_GUARD_MAX_MS - (now - guard.startedAt)
    if (remainingTotal <= 0) {
      this.stopBackgroundAnchorGuard()
      return
    }

    const remainingQuiet = Math.max(0, CHATGPT_BG_GUARD_QUIET_MS - (now - guard.lastActivityAt))
    const delay = Math.min(
      remainingTotal,
      remainingQuiet > 0 ? remainingQuiet : CHATGPT_BG_GUARD_PENDING_RECHECK_MS,
    )

    guard.quietTimer = setTimeout(() => {
      guard.quietTimer = null
      if (!this.isBackgroundGuardValid(guard)) return

      if (guard.reacquiring) {
        this.scheduleBackgroundGuardQuietCheck(guard)
        return
      }

      if (!guard.currentTarget.isConnected) {
        this.handleBackgroundGuardDisconnect(guard)
        return
      }

      // 到期前做一次兜底坐标核对（捕获不触发 MO/RO 的罕见布局变化）
      const adjusted = this.compensateInBackgroundGuard(guard)
      if (!this.isBackgroundGuardValid(guard)) return
      if (adjusted) return

      const currentNow = Date.now()
      if (currentNow - guard.startedAt >= CHATGPT_BG_GUARD_MAX_MS) {
        this.stopBackgroundAnchorGuard()
        return
      }

      if (this.hasPendingHydrationAboveTarget(guard)) {
        this.scheduleBackgroundGuardQuietCheck(guard)
        return
      }

      if (currentNow - guard.lastActivityAt >= CHATGPT_BG_GUARD_QUIET_MS - 20) {
        this.stopBackgroundAnchorGuard()
        return
      }

      this.scheduleBackgroundGuardQuietCheck(guard)
    }, delay)
  }

  private syncGuardScrollBaseline(guard: ChatGPTBackgroundAnchorGuard): void {
    const sc = guard.scrollContainer
    guard.expectedScrollTop = sc.scrollTop
    guard.lastScrollHeight = sc.scrollHeight
    guard.lastTargetContentTop = guard.currentTarget.isConnected
      ? this.getRelativeTopInScrollContainer(sc, guard.currentTarget)
      : null
  }

  private isDisconnectCausedByExternalScroll(guard: ChatGPTBackgroundAnchorGuard): boolean {
    const sc = guard.scrollContainer
    return (
      Math.abs(sc.scrollTop - guard.expectedScrollTop) >
        CHATGPT_BG_GUARD_EXTERNAL_SCROLL_THRESHOLD_PX &&
      Math.abs(sc.scrollHeight - guard.lastScrollHeight) <=
        CHATGPT_BG_GUARD_EXTERNAL_SCROLL_THRESHOLD_PX
    )
  }

  private compensateInBackgroundGuard(guard: ChatGPTBackgroundAnchorGuard): boolean {
    if (!this.isBackgroundGuardValid(guard) || guard.isAdjusting || guard.reacquiring) {
      return false
    }
    if (!guard.currentTarget.isConnected) {
      return false
    }

    const sc = guard.scrollContainer
    const maxScroll = Math.max(0, sc.scrollHeight - sc.clientHeight)
    const visualError =
      guard.currentTarget.getBoundingClientRect().top -
      sc.getBoundingClientRect().top -
      CHATGPT_TARGET_TOP_MARGIN_PX

    // 物理贴底（下方无虚拟轮次）或物理贴顶时不再无意义滚动
    if (sc.scrollTop >= maxScroll - 2 && visualError > 0 && !this.hasVirtualizedTurnsBelow(sc)) {
      return false
    }
    if (sc.scrollTop <= 2 && visualError < 0) {
      return false
    }

    if (Math.abs(visualError) <= CHATGPT_BG_GUARD_TOLERANCE_PX) {
      return false
    }

    const prevTop = sc.scrollTop
    const desiredTop = Math.min(maxScroll, Math.max(0, prevTop + visualError))
    if (Math.abs(desiredTop - prevTop) < 1) {
      return false
    }

    // 熔断与短突发限频，防止异常站点脚本形成死循环或微任务风暴
    if (guard.adjustmentCount >= CHATGPT_BG_GUARD_MAX_ADJUSTMENTS) {
      this.stopBackgroundAnchorGuard()
      return false
    }

    const now = Date.now()
    if (now - guard.burstWindowStart <= CHATGPT_BG_GUARD_BURST_WINDOW_MS) {
      guard.burstAdjustments += 1
      if (guard.burstAdjustments > CHATGPT_BG_GUARD_MAX_BURST_ADJUSTMENTS) {
        if (guard.deferredRafId === null && typeof requestAnimationFrame === "function") {
          guard.deferredRafId = requestAnimationFrame(() => {
            guard.deferredRafId = null
            guard.burstWindowStart = Date.now()
            guard.burstAdjustments = 0
            this.compensateInBackgroundGuard(guard)
          })
        }
        return false
      }
    } else {
      guard.burstWindowStart = now
      guard.burstAdjustments = 1
    }

    guard.isAdjusting = true
    try {
      // Paint 前同步修改 scrollTop 且不手派同步 scroll 事件，
      // 避免在 MutationObserver / ResizeObserver 内重入 React 渲染或触发 ResizeObserver loop；
      // 浏览器会在下一帧前自然派发原生 scroll 事件驱动虚拟列表与大纲高亮对齐。
      this.scrollContainerInstant(sc, desiredTop, { dispatchScrollEvent: false })
    } finally {
      guard.isAdjusting = false
    }

    if (Math.abs(sc.scrollTop - prevTop) < 0.5) {
      return false
    }

    guard.adjustmentCount += 1
    guard.lastActivityAt = now
    this.syncGuardScrollBaseline(guard)
    this.scheduleBackgroundGuardQuietCheck(guard)
    return true
  }

  private failBackgroundReacquire(guard: ChatGPTBackgroundAnchorGuard): void {
    if (!this.isBackgroundGuardValid(guard)) return
    this.stopBackgroundAnchorGuard()
    // 重抓期间暂停了高亮跟随，失败后按当前窗口刷新，不能宣告跳转成功。
    if (typeof window !== "undefined") {
      window.postMessage({ type: EVENT_OUTLINE_DATA_UPDATED }, "*")
    }
  }

  private handleBackgroundGuardDisconnect(guard: ChatGPTBackgroundAnchorGuard): void {
    if (!this.isBackgroundGuardValid(guard) || guard.reacquiring) return

    // 若 scrollTop 独立跳变而 scrollHeight 未显著增长，说明是外部滚动（如原生滚动条拖拽 / Cmd+F）
    // 把目标滚出虚拟窗口，绝非上方撑高挤卸载，必须 0ms 撤防严禁拽回旧轮。
    if (this.isDisconnectCausedByExternalScroll(guard)) {
      this.stopBackgroundAnchorGuard()
      return
    }

    const scope = this.getOutlineExtractionContainer() || guard.scrollContainer
    const immediate = guard.spec
      ? this.findTargetElementInDom(scope, guard.spec, guard.apiData)
      : null
    if (immediate && immediate.isConnected) {
      const remainingHighlightMs = Math.max(0, 2000 - (Date.now() - guard.startedAt))
      this.transferOutlineHighlight(guard.currentTarget, immediate, remainingHighlightMs)
      guard.currentTarget = immediate
      guard.lastActivityAt = Date.now()
      this.syncBackgroundGuardResizeTargets(guard)
      if (!this.compensateInBackgroundGuard(guard)) {
        this.syncGuardScrollBaseline(guard)
        this.scheduleBackgroundGuardQuietCheck(guard)
      }
      if (typeof window !== "undefined") {
        window.postMessage({ type: EVENT_OUTLINE_JUMP_COMPLETED, immediateRefresh: true }, "*")
      }
      return
    }

    if (!guard.spec || !guard.apiData || guard.reacquireCount >= CHATGPT_STAGE3_MAX_REACQUIRE) {
      // 已达重抓预算或缺少定位信息：停在当前位置，安全撤防不弹回旧轮
      this.failBackgroundReacquire(guard)
      return
    }

    void this.reacquireInBackgroundGuard(guard)
  }

  private async reacquireInBackgroundGuard(guard: ChatGPTBackgroundAnchorGuard): Promise<void> {
    if (!this.isBackgroundGuardValid(guard) || guard.reacquiring) return
    if (!guard.spec || !guard.apiData) {
      this.failBackgroundReacquire(guard)
      return
    }

    guard.reacquireCount += 1
    guard.reacquiring = true
    const reacquireNavState: ChatGPTActiveNavState = {
      sessionId: guard.sessionId,
      controller: guard.controller,
      userAborted: false,
      cleanupListeners: () => {},
    }

    try {
      const located = await this.probeAndLocateTarget(
        guard.spec,
        guard.apiData,
        reacquireNavState,
        { allowRollbackOnMiss: false },
      )
      if (!this.isBackgroundGuardValid(guard)) return

      const reacquired = located.element
      if (!reacquired || !reacquired.isConnected) {
        this.failBackgroundReacquire(guard)
        return
      }

      const remainingHighlightMs = Math.max(0, 2000 - (Date.now() - guard.startedAt))
      this.transferOutlineHighlight(guard.currentTarget, reacquired, remainingHighlightMs)
      guard.currentTarget = reacquired
      guard.isAdjusting = true
      try {
        this.alignElementToTopMargin(
          guard.scrollContainer,
          reacquired,
          CHATGPT_TARGET_TOP_MARGIN_PX,
        )
      } finally {
        guard.isAdjusting = false
      }
      this.syncGuardScrollBaseline(guard)
      guard.lastActivityAt = Date.now()
      guard.reacquiring = false

      this.syncBackgroundGuardResizeTargets(guard)
      this.compensateInBackgroundGuard(guard)
      this.scheduleBackgroundGuardQuietCheck(guard)

      if (typeof window !== "undefined") {
        window.postMessage({ type: EVENT_OUTLINE_JUMP_COMPLETED, immediateRefresh: true }, "*")
      }
    } catch (error) {
      if (this.isBackgroundGuardValid(guard)) {
        console.warn("[ChatGPTAdapter] Failed to reacquire outline target:", error)
        this.failBackgroundReacquire(guard)
      }
    } finally {
      if (this.backgroundAnchorGuard === guard) {
        guard.reacquiring = false
      }
    }
  }

  private startBackgroundAnchorGuard(params: {
    scrollContainer: HTMLElement
    target: HTMLElement
    spec: ChatGPTNavTargetSpec | null
    apiData: ChatGPTHistoryOutlineData | null
    sessionId: string
    startedAt: number
    reacquireCount: number
  }): void {
    this.stopBackgroundAnchorGuard()

    const { scrollContainer, target, spec, apiData, sessionId, startedAt, reacquireCount } = params
    if (!scrollContainer.isConnected || this.getSessionId() !== sessionId) return

    const conversationRoot = scrollContainer.querySelector(
      '[data-thread-find-target="conversation"]',
    )
    const extractionRoot = this.getOutlineExtractionContainer()
    let observeRoot: HTMLElement = scrollContainer
    if (
      conversationRoot instanceof HTMLElement &&
      (!target.isConnected || conversationRoot.contains(target))
    ) {
      observeRoot = conversationRoot
    } else if (
      extractionRoot instanceof HTMLElement &&
      (!target.isConnected || extractionRoot.contains(target))
    ) {
      observeRoot = extractionRoot
    }

    const now = Date.now()
    const controller = new AbortController()
    const guard: ChatGPTBackgroundAnchorGuard = {
      sessionId,
      startedAt,
      lastActivityAt: now,
      scrollContainer,
      observeRoot,
      currentTarget: target,
      spec,
      apiData,
      controller,
      mutationObserver: null,
      resizeObserver: null,
      observedResizeTargets: new Set<Element>(),
      precedingResizeTargets: new Set<Element>(),
      observedSizes: new WeakMap<Element, number>(),
      quietTimer: null,
      maxTimer: null,
      deferredRafId: null,
      expectedScrollTop: scrollContainer.scrollTop,
      lastTargetContentTop: target.isConnected
        ? this.getRelativeTopInScrollContainer(scrollContainer, target)
        : null,
      lastScrollHeight: scrollContainer.scrollHeight,
      adjustmentCount: 0,
      burstWindowStart: now,
      burstAdjustments: 0,
      reacquireCount,
      reacquiring: false,
      isAdjusting: false,
      cleanupListeners: () => {},
    }

    // 在捕获阶段先于站点自身 scroll 虚拟列表监听器检测外部主动滚动
    // （覆盖 macOS overlay scrollbar 拖拽、Cmd+F 页内查找、Tab 焦点滚动等不触发 mousedown 的交互）：
    // 若 scrollTop 独立跳变而目标文档坐标/总高度未变，立即 0ms 撤防，绝不把用户拽回旧轮。
    const onContainerScrollCapture = (event: Event) => {
      if (event.target !== guard.scrollContainer) return
      if (!this.isBackgroundGuardValid(guard) || guard.isAdjusting || guard.reacquiring) return

      const sc = guard.scrollContainer
      const scrollDelta = Math.abs(sc.scrollTop - guard.expectedScrollTop)
      if (scrollDelta <= CHATGPT_BG_GUARD_EXTERNAL_SCROLL_THRESHOLD_PX) {
        // 严禁在小步偏移时覆盖 expectedScrollTop，防止用户慢速拖动原生滚动条每帧 < 16px 逐步累加漂移绕过撤防；
        // 仅当目标确实仍精准停在对齐线附近（例如自身补偿回执或微小 scroll anchoring）时才同步基准。
        if (guard.currentTarget.isConnected) {
          const visualError =
            guard.currentTarget.getBoundingClientRect().top -
            sc.getBoundingClientRect().top -
            CHATGPT_TARGET_TOP_MARGIN_PX
          if (Math.abs(visualError) <= CHATGPT_BG_GUARD_TOLERANCE_PX * 2) {
            this.syncGuardScrollBaseline(guard)
          }
        }
        return
      }

      if (guard.currentTarget.isConnected) {
        const visualError =
          guard.currentTarget.getBoundingClientRect().top -
          sc.getBoundingClientRect().top -
          CHATGPT_TARGET_TOP_MARGIN_PX
        const currentContentTop = this.getRelativeTopInScrollContainer(sc, guard.currentTarget)

        // 若目标仍贴在对齐线附近（例如站点自身完成了 scroll anchoring），同步基准继续守护
        if (Math.abs(visualError) <= CHATGPT_BG_GUARD_TOLERANCE_PX * 2) {
          guard.expectedScrollTop = sc.scrollTop
          guard.lastTargetContentTop = currentContentTop
          guard.lastScrollHeight = sc.scrollHeight
          return
        }

        // 目标文档绝对纵坐标几乎没动，但 scrollTop 独自跳走 -> 外部主动滚动，0ms 撤防
        if (
          guard.lastTargetContentTop !== null &&
          Math.abs(currentContentTop - guard.lastTargetContentTop) <= 4
        ) {
          this.stopBackgroundAnchorGuard()
          return
        }
      } else if (this.isDisconnectCausedByExternalScroll(guard)) {
        this.stopBackgroundAnchorGuard()
        return
      }
    }

    const cleanupInterrupts = this.attachNavUserInterruptListeners(
      () => {
        if (this.backgroundAnchorGuard === guard) {
          this.stopBackgroundAnchorGuard()
        }
      },
      { listenRouteChanges: true },
    )
    if (typeof window !== "undefined") {
      window.addEventListener("scroll", onContainerScrollCapture, { capture: true, passive: true })
    }
    guard.cleanupListeners = () => {
      cleanupInterrupts()
      if (typeof window !== "undefined") {
        window.removeEventListener("scroll", onContainerScrollCapture, { capture: true })
      }
    }

    this.backgroundAnchorGuard = guard

    if (typeof MutationObserver !== "undefined") {
      guard.mutationObserver = new MutationObserver((mutations) => {
        if (!this.isBackgroundGuardValid(guard)) {
          this.stopBackgroundAnchorGuard()
          return
        }
        if (guard.isAdjusting || guard.reacquiring) return

        if (!guard.currentTarget.isConnected) {
          this.handleBackgroundGuardDisconnect(guard)
          return
        }

        const { relevant, structuralChange, turnListChanged } = this.isMutationRelevantToGuard(
          guard,
          mutations,
        )
        if (!relevant) return

        if (turnListChanged) {
          this.syncBackgroundGuardResizeTargets(guard)
        }

        const adjusted = this.compensateInBackgroundGuard(guard)
        if (!this.isBackgroundGuardValid(guard)) return

        guard.lastScrollHeight = guard.scrollContainer.scrollHeight

        // 仅真实发生补偿（已在 compensate 内续命）或目标上方发生结构节点增删时延长安静窗，
        // 避免底部流式输出拉高容器总高度或无关 inline style 动画导致守护空挂满硬上限。
        if (!adjusted && structuralChange) {
          guard.lastActivityAt = Date.now()
          this.scheduleBackgroundGuardQuietCheck(guard)
        }
      })

      guard.mutationObserver.observe(observeRoot, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["style", "hidden", "open"],
      })
    }

    if (typeof ResizeObserver !== "undefined") {
      guard.resizeObserver = new ResizeObserver((entries) => {
        if (!this.isBackgroundGuardValid(guard)) {
          this.stopBackgroundAnchorGuard()
          return
        }
        if (guard.isAdjusting || guard.reacquiring) return

        if (!guard.currentTarget.isConnected) {
          this.handleBackgroundGuardDisconnect(guard)
          return
        }

        let aboveTurnSizeChanged = false
        for (const entry of entries) {
          const boxHeight = entry.borderBoxSize?.[0]?.blockSize ?? entry.contentRect.height
          const prevHeight = guard.observedSizes.get(entry.target)
          guard.observedSizes.set(entry.target, boxHeight)
          if (
            guard.precedingResizeTargets.has(entry.target) &&
            prevHeight !== undefined &&
            Math.abs(boxHeight - prevHeight) > 1
          ) {
            aboveTurnSizeChanged = true
          }
        }

        const adjusted = this.compensateInBackgroundGuard(guard)
        if (!this.isBackgroundGuardValid(guard)) return

        guard.lastScrollHeight = guard.scrollContainer.scrollHeight

        // 仅当目标上方 turn 自身发生高度变化（或真实触发补偿）时刷新安静窗，
        // 底部/本轮下方流式撑高引起的容器高度变化绝不续命。
        if (!adjusted && aboveTurnSizeChanged) {
          guard.lastActivityAt = Date.now()
          this.scheduleBackgroundGuardQuietCheck(guard)
        }
      })

      this.syncBackgroundGuardResizeTargets(guard)
    }

    const remainingHardMs = Math.max(50, CHATGPT_BG_GUARD_MAX_MS - (Date.now() - startedAt))
    guard.maxTimer = setTimeout(() => {
      if (this.backgroundAnchorGuard === guard) {
        if (guard.reacquiring && this.isBackgroundGuardValid(guard)) {
          this.failBackgroundReacquire(guard)
        } else {
          this.stopBackgroundAnchorGuard()
        }
      }
    }, remainingHardMs)

    if (!guard.currentTarget.isConnected) {
      this.handleBackgroundGuardDisconnect(guard)
    } else {
      this.scheduleBackgroundGuardQuietCheck(guard)
    }
  }

  /**
   * Stage 3 目标锚定稳定器（极短前台确认 + 后台事件驱动持久守护）：
   * 1. 首次 0ms 同步对齐至顶部安全余量（24px），在前台短窗口内捕获首波瞬时撑高、
   *    CodeMirror 宏任务批挂与即刻挤卸载重抓后尽快返回，不长时间阻塞 UI；
   * 2. 返回前无缝交接给零 rAF 空转的事件驱动后台锚定守护（MutationObserver + ResizeObserver），
   *    对抗 .thread-scroll-container overflow-anchor: none 下 0.8s~2.5s 上方 AI 回复延迟水合撑高；
   * 3. 任意用户真实输入（isTrusted）、新跳转、外部程序化滚动或切会话 0ms 立即撤防让权。
   */
  override async scrollToOutlineTarget(element: HTMLElement): Promise<boolean> {
    this.stopBackgroundAnchorGuard()
    this.abortActiveOutlineNavigation()
    if (!element.isConnected) return false

    const scrollContainer = this.getScrollContainer()
    if (!scrollContainer || !this.supportsAsyncOutlineNavigation()) {
      super.scrollToOutlineTarget(element)
      return true
    }

    if (!this.isVirtualScrollConversation()) {
      this.alignElementToTopMargin(scrollContainer, element, CHATGPT_TARGET_TOP_MARGIN_PX)
      return true
    }

    const sessionId = this.getSessionId()
    const apiData =
      this.isStandardConversationApiPage() &&
      this.apiOutlineData &&
      this.apiOutlineData.sessionId === sessionId
        ? this.apiOutlineData
        : null

    let spec: ChatGPTNavTargetSpec | null = null
    if (
      this.pendingStage3Target &&
      this.pendingStage3Target.element === element &&
      Date.now() - this.pendingStage3Target.resolvedAt < 2500
    ) {
      spec = this.pendingStage3Target.spec
    } else {
      spec = this.buildNavTargetSpecFromElement(element, apiData)
    }
    this.pendingStage3Target = null

    const navState = this.startOutlineNavSession()
    const startTime = Date.now()
    let currentTarget: HTMLElement = element
    let resizeObserver: ResizeObserver | null = null
    let rafId: number | null = null
    let reacquireCount = 0
    let shouldHandOffToBackgroundGuard = false

    try {
      let lastAdjustAt = startTime
      let stableFrames = 0

      // 首次同步瞬时对齐，给用户零延迟视觉响应
      this.alignElementToTopMargin(scrollContainer, currentTarget, CHATGPT_TARGET_TOP_MARGIN_PX)

      const pullBackIfDrifted = (): boolean => {
        if (this.isNavStateCancelled(navState) || !currentTarget.isConnected) return false
        const maxScroll = Math.max(0, scrollContainer.scrollHeight - scrollContainer.clientHeight)
        const visualError =
          currentTarget.getBoundingClientRect().top -
          scrollContainer.getBoundingClientRect().top -
          CHATGPT_TARGET_TOP_MARGIN_PX
        // 已贴底（且下方无待渲染虚拟轮次）且目标仍在期望线下方（物理上无法继续向下滚），视为到达边界稳定
        if (
          scrollContainer.scrollTop >= maxScroll - 2 &&
          visualError > 0 &&
          !this.hasVirtualizedTurnsBelow(scrollContainer)
        ) {
          return false
        }
        // 已贴顶且目标在期望线上方（物理上无法继续向上滚），视为到达边界稳定
        if (scrollContainer.scrollTop <= 2 && visualError < 0) {
          return false
        }
        if (Math.abs(visualError) > CHATGPT_STAGE3_TOLERANCE_PX) {
          const prevTop = scrollContainer.scrollTop
          const desiredTop = Math.min(maxScroll, Math.max(0, prevTop + visualError))
          if (Math.abs(desiredTop - prevTop) < 1) return false
          this.scrollContainerInstant(scrollContainer, desiredTop)
          if (Math.abs(scrollContainer.scrollTop - prevTop) < 0.5) return false
          stableFrames = 0
          lastAdjustAt = Date.now()
          return true
        }
        return false
      }

      if (typeof ResizeObserver !== "undefined") {
        resizeObserver = new ResizeObserver(() => {
          if (this.isNavStateCancelled(navState)) return
          pullBackIfDrifted()
        })
        const targetTurn = this.findTurnWrapperElement(currentTarget)
        if (targetTurn) {
          resizeObserver.observe(targetTurn)
          if (
            targetTurn.parentElement instanceof HTMLElement &&
            targetTurn.parentElement !== scrollContainer
          ) {
            resizeObserver.observe(targetTurn.parentElement)
          }
          for (const prevTurn of this.collectPrecedingTurnWrappers(
            targetTurn,
            scrollContainer,
            4,
          )) {
            resizeObserver.observe(prevTurn)
          }
        } else {
          resizeObserver.observe(scrollContainer)
        }
        if (spec?.kind === "heading" || /^h[1-6]$/i.test(currentTarget.tagName)) {
          const bodyContainer = currentTarget.closest(
            "[data-dil-response], [data-response-body], [data-markdown-text-style]",
          )
          if (bodyContainer instanceof HTMLElement) {
            resizeObserver.observe(bodyContainer)
          }
        }
      }

      const waitNextFrame = (): Promise<boolean> =>
        new Promise((resolve) => {
          if (this.isNavStateCancelled(navState)) {
            resolve(false)
            return
          }
          const onAbort = () => {
            if (rafId !== null && typeof cancelAnimationFrame === "function") {
              cancelAnimationFrame(rafId)
              rafId = null
            }
            resolve(false)
          }
          navState.controller.signal.addEventListener("abort", onAbort, { once: true })
          const schedule =
            typeof requestAnimationFrame === "function"
              ? requestAnimationFrame
              : (cb: FrameRequestCallback) =>
                  setTimeout(() => cb(Date.now()), 16) as unknown as number
          rafId = schedule(() => {
            rafId = null
            navState.controller.signal.removeEventListener("abort", onAbort)
            resolve(!this.isNavStateCancelled(navState))
          })
        })

      while (!this.isNavStateCancelled(navState)) {
        const continued = await waitNextFrame()
        if (!continued || this.isNavStateCancelled(navState)) {
          return false
        }

        // 若剧烈撑高或虚拟窗口切换把目标挤卸载，尝试原地重查或有限重抓
        if (!currentTarget.isConnected) {
          const currentScope = this.getOutlineExtractionContainer() || scrollContainer
          let reacquired = spec ? this.findTargetElementInDom(currentScope, spec, apiData) : null
          if (!reacquired && spec && apiData && reacquireCount < CHATGPT_STAGE3_MAX_REACQUIRE) {
            reacquireCount += 1
            const located = await this.probeAndLocateTarget(spec, apiData, navState, {
              allowRollbackOnMiss: false,
            })
            if (this.isNavStateCancelled(navState)) return false
            reacquired = located.element
          }
          // 目标丢失时停在当前位置，不回滚，也不触发跳转完成通知。
          if (!reacquired?.isConnected) return false
          this.transferOutlineHighlight(currentTarget, reacquired, 2000)
          currentTarget = reacquired
          stableFrames = 0
          lastAdjustAt = Date.now()
          this.alignElementToTopMargin(scrollContainer, currentTarget, CHATGPT_TARGET_TOP_MARGIN_PX)
          continue
        }

        const adjusted = pullBackIfDrifted()
        if (!adjusted && !this.hasPendingCodeMirrorBatchMount()) {
          stableFrames += 1
        }

        const now = Date.now()
        const elapsed = now - startTime
        if (
          elapsed >= CHATGPT_STAGE3_FOREGROUND_MIN_MS &&
          stableFrames >= CHATGPT_STAGE3_FOREGROUND_STABLE_FRAMES &&
          now - lastAdjustAt >= CHATGPT_STAGE3_FOREGROUND_QUIET_MS
        ) {
          shouldHandOffToBackgroundGuard = true
          return true
        }
        if (elapsed >= CHATGPT_STAGE3_FOREGROUND_MAX_MS) {
          pullBackIfDrifted()
          shouldHandOffToBackgroundGuard = true
          return true
        }
      }

      return false
    } finally {
      resizeObserver?.disconnect()
      if (rafId !== null && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(rafId)
      }
      // 在释放前台用户交互监听之前启动后台守护，消除交接瞬间的监听空档期
      if (
        shouldHandOffToBackgroundGuard &&
        !this.isNavStateCancelled(navState) &&
        (currentTarget.isConnected ||
          (spec !== null && apiData !== null && reacquireCount < CHATGPT_STAGE3_MAX_REACQUIRE))
      ) {
        this.startBackgroundAnchorGuard({
          scrollContainer,
          target: currentTarget,
          spec,
          apiData,
          sessionId,
          startedAt: startTime,
          reacquireCount,
        })
      }
      this.finishOutlineNavSession(navState)
    }
  }

  // ==================== 虚拟滚动契约（高亮估算 / 边沿落定 / 阅读历史锚点） ====================

  override isVirtualScrollConversation(): boolean {
    if (!this.isStandardConversationApiPage()) return false
    const scope = this.findCurrentResponseContainer()
    if (!scope) return false

    if (
      scope.querySelector(
        '[data-virtualized-turn], [data-virtualized-turns-below], [data-turn-id-container][data-is-intersecting="false"]',
      )
    ) {
      return true
    }

    if (this.hasTopHistoryLoadingIndicator(scope)) {
      return true
    }

    const sessionId = this.getSessionId()
    const apiData =
      this.apiOutlineData && this.apiOutlineData.sessionId === sessionId
        ? this.apiOutlineData
        : null
    if (apiData && apiData.visibleMessageIds.length > 0) {
      const mountedIds = this.collectMountedApiMessageIds(scope, apiData)
      let matchedMounted = 0
      for (const id of mountedIds) {
        if (apiData.slotByMessageId.has(id)) matchedMounted += 1
      }
      if (matchedMounted < apiData.visibleMessageIds.length) {
        return true
      }
    }

    return false
  }

  override getVirtualOutlinePositionSnapshot(): VirtualOutlinePositionSnapshot | null {
    if (!this.isVirtualScrollConversation()) return null
    const container = this.getScrollContainer()
    if (!container) return null

    const sessionId = this.getSessionId()
    const apiData =
      this.apiOutlineData && this.apiOutlineData.sessionId === sessionId
        ? this.apiOutlineData
        : null
    if (!apiData || apiData.visibleMessageIds.length === 0) return null

    const mounted = this.readMountedWindowSlots(container, apiData)
    if (mounted.length === 0) return null

    const endSlot = apiData.visibleMessageIds.length
    const endTop = Math.max(0, container.scrollHeight - container.clientHeight)
    const anchors: VirtualPositionAnchor[] = []

    // 利用字符权重为未挂载区间补充单调加权锚点：
    // 即使超长回复（如 16,000px 第 37 轮）已从虚拟窗口卸载，也能按权重保留对应像素带宽，
    // 避免等权 slot 线性插值把长回复尾部误估到前方多轮。
    const first = mounted[0]
    if (first.slot > 1 && first.top > 0) {
      const aboveWeight = apiData.cumulativeWeights[first.slot]
      if (aboveWeight > 0) {
        for (let slot = 1; slot < first.slot; slot += 1) {
          const weightRatio = apiData.cumulativeWeights[slot] / aboveWeight
          anchors.push({ index: slot, top: first.top * weightRatio })
        }
      }
    }

    for (const item of mounted) {
      anchors.push({ index: item.slot, top: item.top })
      anchors.push({ index: item.slot + 1, top: item.bottom })
    }

    const last = mounted[mounted.length - 1]
    const nextUnmountedSlot = last.slot + 1
    if (nextUnmountedSlot < endSlot && endTop > last.bottom) {
      const baseWeight = apiData.cumulativeWeights[nextUnmountedSlot]
      const belowWeight = apiData.totalWeight - baseWeight
      if (belowWeight > 0) {
        const remainingPx = endTop - last.bottom
        for (let slot = nextUnmountedSlot + 1; slot < endSlot; slot += 1) {
          const weightRatio = (apiData.cumulativeWeights[slot] - baseWeight) / belowWeight
          anchors.push({ index: slot, top: last.bottom + remainingPx * weightRatio })
        }
      }
    }

    return {
      anchors,
      bounds: {
        endSlot,
        endTop,
      },
    }
  }

  override getVirtualOutlineRowIndex(item: OutlineItem): number | null {
    const sessionId = this.getSessionId()
    const apiData =
      this.apiOutlineData && this.apiOutlineData.sessionId === sessionId
        ? this.apiOutlineData
        : null
    if (!apiData) return null

    const refId = extractChatGPTMessageIdFromRef(item.navigationId || item.id)
    if (refId) {
      const slot = apiData.slotByMessageId.get(refId)
      if (slot !== undefined) return slot
    }

    if (item.element?.isConnected) {
      const resolvedId = this.resolveApiMessageId(
        item.element,
        item.isUserQuery ? "user" : "assistant",
        apiData,
      )
      if (resolvedId) {
        return apiData.slotByMessageId.get(resolvedId) ?? null
      }
    }

    return null
  }

  override getVirtualAnchorElement(): AnchorData | null {
    if (!this.isVirtualScrollConversation()) return null
    const container = this.getScrollContainer()
    if (!container) return null

    const scope = this.getOutlineExtractionContainer() || container
    const userQuerySelector = this.getUserQuerySelector()
    const selector = [userQuerySelector, this.config.selectors.assistantResponse].join(", ")
    const candidates = Array.from(scope.querySelectorAll(selector)).filter(
      (el): el is HTMLElement =>
        el instanceof HTMLElement &&
        !this.isExcludedChatGPTNode(el) &&
        el.getBoundingClientRect().height > 0,
    )
    if (candidates.length === 0) return null

    let bestEl: HTMLElement | null = null
    let bestTop = Number.NEGATIVE_INFINITY
    for (const el of candidates) {
      const top = this.getRelativeTopInScrollContainer(container, el)
      if (top <= container.scrollTop + 100 && top > bestTop) {
        bestEl = el
        bestTop = top
      }
    }
    if (!bestEl) {
      bestEl = candidates[0]
      bestTop = this.getRelativeTopInScrollContainer(container, bestEl)
    }

    const sessionId = this.getSessionId()
    const apiData =
      this.apiOutlineData && this.apiOutlineData.sessionId === sessionId
        ? this.apiOutlineData
        : null
    const roleHint = bestEl.matches(userQuerySelector) ? "user" : "assistant"
    const rowKey = apiData
      ? this.resolveApiMessageId(bestEl, roleHint, apiData)
      : this.resolveElementMessageIds(bestEl)[0] ?? null
    if (!rowKey) return null

    const textSignature = this.extractTextWithLineBreaks(bestEl, true).substring(0, 50)
    return {
      type: "virtual-row",
      rowKey,
      offset: container.scrollTop - bestTop,
      textSignature,
    }
  }

  override async restoreVirtualAnchor(anchor: AnchorData, signal?: AbortSignal): Promise<boolean> {
    if (signal?.aborted) return false
    if (anchor.type !== "virtual-row" || typeof anchor.rowKey !== "string" || !anchor.rowKey) {
      return false
    }
    const navState = this.startOutlineNavSession(signal)
    try {
      return await this.restoreNavAnchor(anchor, anchor.rowKey, navState)
    } finally {
      this.finishOutlineNavSession(navState)
    }
  }

  private async restoreNavAnchor(
    anchor: AnchorData,
    rowKey: string,
    navState: ChatGPTActiveNavState,
  ): Promise<boolean> {
    const { sessionId, controller } = navState
    const signal = controller.signal
    const offset = anchor.offset || 0

    // 等待、探测、落点校准共用一次导航，避免取消后因目标碰巧挂载又恢复滚动。
    const readyDeadline = Date.now() + 10000
    while (!this.getScrollContainer() || !this.isVirtualScrollConversation()) {
      if (this.isNavStateCancelled(navState)) return false
      if (Date.now() >= readyDeadline) return false
      await this.sleepAbortable(100, signal)
    }

    const container = this.readNavScrollContainer(navState)
    if (!container) return false
    const scope = this.getOutlineExtractionContainer() || container

    // 若尚未拉取 API 大纲，触发一次并等待（给探测提供 visibleSlot 与权重）
    if (!this.apiOutlineData || this.apiOutlineData.sessionId !== sessionId) {
      this.maybeRefreshApiOutline(scope)
      if (this.apiOutlineFetchPromise) {
        const fetchWait = Promise.race([
          this.apiOutlineFetchPromise,
          this.sleepAbortable(3500, signal),
        ])
        await fetchWait
      }
    }
    if (this.isNavStateCancelled(navState)) return false

    const apiData =
      this.apiOutlineData && this.apiOutlineData.sessionId === sessionId
        ? this.apiOutlineData
        : null

    const findAnchorElement = (): HTMLElement | null => {
      const currentScope = this.getOutlineExtractionContainer() || this.getScrollContainer()
      if (!currentScope) return null
      const selector = [this.getUserQuerySelector(), this.config.selectors.assistantResponse].join(
        ", ",
      )
      for (const el of Array.from(currentScope.querySelectorAll(selector))) {
        if (!(el instanceof HTMLElement) || this.isExcludedChatGPTNode(el)) continue
        const isUser = el.matches(this.getUserQuerySelector())
        if (apiData) {
          if (this.resolveApiMessageId(el, isUser ? "user" : "assistant", apiData) === rowKey) {
            return el
          }
        }
        if (this.resolveElementMessageIds(el).includes(rowKey)) {
          return el
        }
      }
      return null
    }

    let target = findAnchorElement()
    if (!target && apiData && apiData.slotByMessageId.has(rowKey)) {
      const isUser = apiData.userQueryByMessageId.has(rowKey)
      const spec: ChatGPTNavTargetSpec = {
        kind: isUser ? "user" : "message",
        messageId: rowKey,
        turnKey: apiData.turnUserMessageIdByMessageId.get(rowKey) || (isUser ? rowKey : null),
        visibleSlot: apiData.slotByMessageId.get(rowKey) ?? null,
        level: 0,
        text: "",
      }
      await this.probeAndLocateTarget(spec, apiData, navState, { allowRollbackOnMiss: false })
      if (this.isNavStateCancelled(navState)) return false
      target = findAnchorElement()
    }

    if (!target) return false

    if (anchor.textSignature) {
      const currentSig = this.extractTextWithLineBreaks(target, true).substring(0, 50)
      if (currentSig && currentSig !== anchor.textSignature) {
        return false
      }
    }

    const isAligned = (currentContainer: HTMLElement): boolean => {
      const el = findAnchorElement()
      if (!el) return false
      const visualOffset =
        el.getBoundingClientRect().top - currentContainer.getBoundingClientRect().top
      return Math.abs(visualOffset + offset) <= 24
    }

    const settled = await settleVirtualScroll(
      () => this.readNavScrollContainer(navState),
      isAligned,
      (currentContainer) => {
        const el = findAnchorElement()
        if (el) {
          this.scrollContainerInstant(
            currentContainer,
            this.getRelativeTopInScrollContainer(currentContainer, el) + offset,
          )
        }
      },
      signal,
      { timeoutMs: 4000 },
    )
    return settled && !this.isNavStateCancelled(navState)
  }

  override async waitForVirtualListEdge(
    edge: "start" | "end",
    signal?: AbortSignal,
  ): Promise<boolean> {
    if (signal?.aborted) return false
    const navState = this.startOutlineNavSession(signal)
    try {
      return await this.waitForNavEdge(edge, navState)
    } finally {
      this.finishOutlineNavSession(navState)
    }
  }

  private async waitForNavEdge(
    edge: "start" | "end",
    navState: ChatGPTActiveNavState,
  ): Promise<boolean> {
    if (this.isNavStateCancelled(navState)) return false
    if (!this.isVirtualScrollConversation()) {
      return edge === "end" || !this.hasUnloadedConversationHistory()
    }

    const { sessionId } = navState
    const isEdgeSettled = (container: HTMLElement): boolean => {
      const scope = this.getOutlineExtractionContainer() || container
      const apiData =
        this.apiOutlineData && this.apiOutlineData.sessionId === sessionId
          ? this.apiOutlineData
          : null
      const maxScroll = Math.max(0, container.scrollHeight - container.clientHeight)

      if (edge === "start") {
        if (container.scrollTop > 40) return false
        if (this.hasTopHistoryLoadingIndicator(scope)) return false
        if (this.getVirtualizedTopSpacerHeight(scope) > 80) return false

        if (apiData && apiData.visibleMessageIds.length > 0) {
          const mounted = this.readMountedWindowSlots(container, apiData)
          return mounted.length > 0 && mounted[0].slot === 0
        }

        const firstTurn = scope.querySelector(
          '[data-virtualized-turn], [data-turn-key], section[data-turn], [data-testid^="conversation-turn-"]',
        )
        if (!firstTurn) return false
        const rect = firstTurn.getBoundingClientRect()
        const cRect = container.getBoundingClientRect()
        return rect.bottom > cRect.top && rect.top < cRect.top + 240
      }

      if (this.hasVirtualizedTurnsBelow(scope)) return false
      if (maxScroll > 40 && container.scrollTop < maxScroll - 80) return false

      if (apiData && apiData.visibleMessageIds.length > 0) {
        const mounted = this.readMountedWindowSlots(container, apiData)
        const lastSlot = apiData.visibleMessageIds.length - 1
        if (mounted.length > 0 && mounted[mounted.length - 1].slot === lastSlot) {
          return true
        }
        // 新发送/流式生成/刚重生成的末条消息可能尚未入库旧 apiData，
        // 若已无下方虚拟化且贴底，确认 DOM 末轮已在视口可见且确有未收录的新消息或正在生成，直接放行不白等超时。
        const turns = Array.from(
          scope.querySelectorAll(
            '[data-virtualized-turn], [data-turn-key], section[data-turn], [data-testid^="conversation-turn-"]',
          ),
        )
        const lastTurn = turns[turns.length - 1]
        if (lastTurn) {
          const rect = lastTurn.getBoundingClientRect()
          const cRect = container.getBoundingClientRect()
          const lastVisible = rect.bottom > cRect.top + 1 && rect.top < cRect.bottom - 1
          if (lastVisible) {
            if (this.isGenerating()) return true
            const mountedIds = this.collectMountedApiMessageIds(lastTurn, apiData)
            for (const id of mountedIds) {
              if (!apiData.allKnownMessageIds.has(id)) {
                return true
              }
            }
          }
        }
        return false
      }

      const turns = Array.from(
        scope.querySelectorAll(
          '[data-virtualized-turn], [data-turn-key], section[data-turn], [data-testid^="conversation-turn-"]',
        ),
      )
      const lastTurn = turns[turns.length - 1]
      if (!lastTurn) return false
      const rect = lastTurn.getBoundingClientRect()
      const cRect = container.getBoundingClientRect()
      return rect.bottom > cRect.top + 1 && rect.top < cRect.bottom - 1
    }

    const settled = await settleVirtualScroll(
      () => this.readNavScrollContainer(navState),
      isEdgeSettled,
      (container) => {
        const targetTop =
          edge === "start" ? 0 : Math.max(0, container.scrollHeight - container.clientHeight)
        this.scrollContainerInstant(container, targetTop)
      },
      navState.controller.signal,
      { timeoutMs: 2400 },
    )
    return settled && !this.isNavStateCancelled(navState)
  }

  // ==================== 生成状态检测 ====================

  isGenerating(): boolean {
    return this.findVisibleElementBySelectors([...this.config.generating.existsSelectors]) !== null
  }

  getStopButtonSelectors(): string[] {
    return [...this.config.selectors.stopButton]
  }

  private findModelSelectorButton(): HTMLElement | null {
    return this.findElementBySelectors([...this.config.modelSwitcher.selectorButtonSelectors])
  }

  private getModelStateContextKey(): string {
    const cid = this.getCurrentCid() || "default"
    const sessionId = this.getSessionId() || window.location.pathname || "root"
    return `${cid}::${sessionId}`
  }

  private getLatestMessageModelSlug(): string | null {
    const nodes = document.querySelectorAll(this.config.sitePrivateSelectors.modelMessageSlug)
    const lastMsg = nodes[nodes.length - 1]
    return lastMsg?.getAttribute("data-message-model-slug")?.trim() || null
  }

  private readModelStateFromOpenMenu(): { name: string | null; slug: string | null } | null {
    const privateSelectors = this.config.sitePrivateSelectors
    const menu = document.querySelector(privateSelectors.modelMenu)
    if (!this.isVisible(menu)) return null

    const items = Array.from(document.querySelectorAll(privateSelectors.modelMenuItem))
    if (items.length === 0) return null

    let selectedName: string | null = null
    let selectedSlug: string | null = null

    for (const item of items) {
      // slug：从 data-testid 提取（如 "model-switcher-gpt-5-3" → "gpt-5-3"）
      const dataTestId = item.getAttribute("data-testid") || ""
      const slug = dataTestId.startsWith("model-switcher-")
        ? dataTestId.replace(/^model-switcher-/, "").trim()
        : ""

      // 名称：菜单项结构为 <span class="flex min-w-0 ...">Instant<span ...></span></span>
      // 模型名是 .min-w-0 span 的直接文本节点，不能直接用 textContent（会包含子 span 文本）
      const nameSpan = item.querySelector(privateSelectors.modelNameContainer)
      const name = nameSpan
        ? Array.from(nameSpan.childNodes)
            .filter((n) => n.nodeType === Node.TEXT_NODE)
            .map((n) => n.textContent?.trim())
            .find(Boolean) ||
          nameSpan.textContent?.replace(/\s+/g, " ").trim() ||
          ""
        : item.textContent?.replace(/\s+/g, " ").trim() || ""

      if (slug && name) {
        this.cachedModelDisplayNamesBySlug.set(slug, name)
      }

      // 选中判断：依次尝试多种 Radix / 自定义指示器
      const isSelected =
        Boolean(item.querySelector(privateSelectors.modelSelectedIndicator)) ||
        item.getAttribute("data-state") === "checked" ||
        item.getAttribute("aria-checked") === "true" ||
        item.getAttribute("aria-selected") === "true"

      if (isSelected) {
        selectedName = name || null
        selectedSlug = slug || null
      }
    }

    // 菜单关闭后仍需要 slug 来做本地化匹配，持久化到字段
    if (selectedSlug) {
      this.lastKnownModelSlug = selectedSlug
      this.lastKnownModelSlugContextKey = this.getModelStateContextKey()
      this.lastKnownModelSlugObservedAt = Date.now()
    }

    return {
      name: selectedName,
      slug: selectedSlug,
    }
  }

  private extractModelNameFromSelectorButton(modelBtn: HTMLElement): string | null {
    // Pill 按钮直接在 truncate span 中显示当前模型名（如 "Instant", "Thinking"）
    return (
      modelBtn
        .querySelector(this.config.sitePrivateSelectors.modelSelectorName)
        ?.textContent?.trim() || null
    )
  }

  private getReliableCurrentModelSignals(): string[] {
    const selectedModelFromMenu = this.readModelStateFromOpenMenu()
    const selectorBtn = this.findModelSelectorButton()
    const signals = [
      selectedModelFromMenu?.name,
      selectedModelFromMenu?.slug,
      selectorBtn ? this.extractModelNameFromSelectorButton(selectorBtn) : null,
    ]

    return signals.filter((value): value is string => Boolean(value && value.trim()))
  }

  private getCurrentModelSignalsForLockCheck(): string[] {
    const selectedModelFromMenu = this.readModelStateFromOpenMenu()
    const selectorBtn = this.findModelSelectorButton()
    const signals = [
      selectedModelFromMenu?.name,
      selectedModelFromMenu?.slug,
      // 菜单关闭后仍保留 slug，解决本地化名称（如"思考"）与关键词（如"think"）不匹配的循环
      // 真实对话（/c/UUID）：contextKey 匹配即有效；新对话页（/）：contextKey 不唯一，改用 60s TTL 兼容
      this.lastKnownModelSlug &&
      (this.isNewConversation()
        ? Date.now() - this.lastKnownModelSlugObservedAt < 60_000
        : this.lastKnownModelSlugContextKey === this.getModelStateContextKey())
        ? this.lastKnownModelSlug
        : null,
      // 最新消息的模型 slug（对话中已有消息时可用）
      this.getLatestMessageModelSlug(),
      selectorBtn ? this.extractModelNameFromSelectorButton(selectorBtn) : null,
    ]

    return signals.filter((value): value is string => Boolean(value && value.trim()))
  }

  getModelName(): string | null {
    const selectedModelFromMenu = this.readModelStateFromOpenMenu()
    if (selectedModelFromMenu?.name) {
      return selectedModelFromMenu.name
    }

    const messageModel = this.getLatestMessageModelSlug()
    if (messageModel) {
      return this.cachedModelDisplayNamesBySlug.get(messageModel) || messageModel
    }

    const modelBtn = this.findModelSelectorButton()
    if (modelBtn) {
      const selectorModel = this.extractModelNameFromSelectorButton(modelBtn)
      if (selectorModel) {
        return selectorModel
      }
    }

    return null
  }

  getNetworkMonitorConfig(): NetworkMonitorConfig {
    const { urlPatterns, urlPathEndsWith, requestBodyRules, ...config } = this.config.networkMonitor
    return {
      ...config,
      urlPatterns: [...urlPatterns],
      ...(urlPathEndsWith ? { urlPathEndsWith: [...urlPathEndsWith] } : {}),
      ...(requestBodyRules
        ? {
            requestBodyRules: requestBodyRules.map((rule) => ({
              ...rule,
              metadata: { ...rule.metadata },
            })),
          }
        : {}),
    }
  }

  // ==================== 模型锁定 ====================

  getDefaultLockSettings(): { enabled: boolean; keyword: string } {
    return { enabled: false, keyword: "" }
  }

  getModelLockCheckText(_selectorBtn?: HTMLElement | null): string {
    return this.getCurrentModelSignalsForLockCheck().join(" ")
  }

  findElementBySelectors(selectors: string[]): HTMLElement | null {
    for (const selector of selectors) {
      const candidates = Array.from(document.querySelectorAll(selector))
      for (const candidate of candidates) {
        if (this.isVisible(candidate)) {
          return candidate
        }
      }
    }
    return super.findElementBySelectors(selectors)
  }

  lockModel(keyword: string, onSuccess?: () => void): void {
    const normalizedKeyword = keyword.trim()
    if (!normalizedKeyword) return

    const normalizedTarget = normalizedKeyword.toLowerCase()
    const currentModelSignals = this.getReliableCurrentModelSignals().join(" ").toLowerCase().trim()

    if (currentModelSignals.includes(normalizedTarget)) {
      onSuccess?.()
      return
    }

    const selectorBtn = this.findModelSelectorButton()
    const isMenuOpen =
      selectorBtn?.getAttribute("aria-expanded") === "true" ||
      Boolean(this.readModelStateFromOpenMenu())
    const isRapidRepeat =
      this.lastModelLockAttemptKeyword === normalizedKeyword &&
      Date.now() - this.lastModelLockAttemptAt < CHATGPT_MODEL_LOCK_REENTRY_COOLDOWN_MS

    if (isMenuOpen || isRapidRepeat) {
      return
    }

    this.lastModelLockAttemptKeyword = normalizedKeyword
    this.lastModelLockAttemptAt = Date.now()

    super.lockModel(normalizedKeyword, () => {
      this.lastModelLockAttemptAt = 0
      onSuccess?.()
    })
  }

  clickModelSelector(): boolean {
    const button = this.findModelSelectorButton()
    if (!button) {
      return false
    }
    this.simulateClick(button)
    return true
  }

  getModelSwitcherConfig(keyword: string): ModelSwitcherConfig {
    const config = this.config.modelSwitcher
    return {
      targetModelKeyword: keyword,
      ...config,
      selectorButtonSelectors: [...config.selectorButtonSelectors],
      ...(config.subMenuTriggers ? { subMenuTriggers: [...config.subMenuTriggers] } : {}),
    }
  }

  /**
   * 覆盖点击模拟方法
   * ChatGPT 新版模型菜单对重复事件较敏感。
   * 优先使用原生 click，必要时再补 pointerdown，避免一次调用里把菜单打开又关闭。
   */
  protected simulateClick(element: HTMLElement): void {
    const isModelSelectorTrigger = element.matches(
      this.config.modelSwitcher.selectorButtonSelectors.join(", "),
    )

    if (isModelSelectorTrigger) {
      const expandedBeforeClick = element.getAttribute("aria-expanded")
      element.click()

      const expandedAfterClick = element.getAttribute("aria-expanded")
      if (expandedAfterClick === "true" || expandedAfterClick !== expandedBeforeClick) {
        return
      }

      const eventWindow = this.getElementWindow(element)
      const PointerEventCtor = eventWindow.PointerEvent
      if (PointerEventCtor) {
        element.dispatchEvent(
          new PointerEventCtor("pointerdown", {
            bubbles: true,
            cancelable: true,
            view: eventWindow,
            pointerId: 1,
            button: 0,
            buttons: 1,
            pointerType: "mouse",
            isPrimary: true,
          }),
        )
      } else {
        element.dispatchEvent(
          new eventWindow.MouseEvent("mousedown", {
            bubbles: true,
            cancelable: true,
            view: eventWindow,
            button: 0,
            buttons: 1,
          }),
        )
      }
      return
    }

    element.click()
  }
  // ==================== 主题切换 ====================

  acceptsSystemThemePreference(): boolean {
    return true
  }

  getHostThemeCookieName(): string {
    return CHATGPT_THEME_COOKIE_NAME
  }

  cleanupHostThemeSync(): void {
    disconnectChatGPTNestedThemeObserver()
  }

  resumeHostThemeSync(): void {
    resumeChatGPTNestedThemeObserver()
  }

  detectHostThemePreference(): "light" | "dark" | "system" | null {
    try {
      const storedTheme = this.getCookieValue(CHATGPT_THEME_COOKIE_NAME)
      if (storedTheme === "light" || storedTheme === "dark" || storedTheme === "system") {
        return storedTheme
      }
      return null
    } catch {
      return null
    }
  }

  detectHostThemeMode(): "light" | "dark" | null {
    if (typeof document === "undefined" || !document.documentElement) return null
    const root = document.documentElement

    // App-Shell 优先读取 data-theme / data-appearance-*，避免历史残留的 html.dark / html.light 类误判
    for (const attr of ["data-theme", "data-appearance-mode", "data-appearance-theme"]) {
      const value = root.getAttribute(attr)
      if (value === "dark" || value === "light") {
        return value
      }
    }

    if (root.classList.contains("dark")) return "dark"
    if (root.classList.contains("light")) return "light"

    return null
  }

  /**
   * 切换 ChatGPT 主题
   * 同步 codex_appearance_theme Cookie 与宿主页主题，实现即时无感切换
   * @param targetMode 目标主题模式或偏好
   */
  async toggleTheme(targetMode: "light" | "dark" | "system"): Promise<boolean> {
    try {
      const resolvedMode: "light" | "dark" =
        targetMode === "system" ? this.resolveSystemThemeMode() : targetMode

      // 1. 写入 codex_appearance_theme Cookie 持久化主题偏好（"system" / "dark" / "light"）
      this.writeThemeCookie(targetMode)

      // 2. 即时视觉变化
      applyChatGPTThemeMode(resolvedMode)

      return true
    } catch (error) {
      console.error("[ChatGPTAdapter] toggleTheme error:", error)
      return false
    }
  }
}
