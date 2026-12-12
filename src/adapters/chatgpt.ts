/**
 * ChatGPT 适配器 (chatgpt.com)
 */
import { SITE_IDS } from "~constants"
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
import { EVENT_OUTLINE_DATA_UPDATED } from "~utils/messaging"
import { isApiOutlineStale } from "~utils/outline-api-source"
import { hashOutlineText, stripMarkdownInline } from "~utils/outline-heading-cache"
import { hashTextForCache } from "~utils/text-hash"

import {
  SiteAdapter,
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
  parseChatGPTHistoryOutline,
  type ChatGPTHistoryOutlineData,
  type ChatGPTHistoryOutlineHeading,
  type ChatGPTHistoryOutlineQuery,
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

// conversations 接口导出：每页拉取的 turn 数与分页上限（防止游标链断裂时无限翻页）
const CHATGPT_API_PAGE_TURNS = 100
const CHATGPT_API_EXPORT_MAX_PAGES = 50

// conversations 接口大纲：翻页上限、变化扫描冷却、失败重试间隔与解析失败熔断次数
const CHATGPT_API_OUTLINE_MAX_PAGES = 20
const CHATGPT_API_OUTLINE_BRANCH_BACKOFF_MS = 5_000
const CHATGPT_API_OUTLINE_FAILURE_RETRY_MS = 15_000
const CHATGPT_API_OUTLINE_PARSE_FAILURE_LIMIT = 3
// 接口回填条目跳转：每次滚动后等待虚拟列表重挂载的时长与最大尝试次数
const CHATGPT_API_OUTLINE_PROBE_SETTLE_MS = 220
// 远距离跳转需要 ChatGPT 向服务端翻页加载旧轮次，挂载延迟可能超过一秒
const CHATGPT_API_OUTLINE_PROBE_MAX_ATTEMPTS = 16
const CHATGPT_API_OUTLINE_STABLE_SAMPLES = 5

/** 接口回填大纲条目的 id 引用（chatgpt:api-u/api-h 前缀 id 的解析结果） */
interface ChatGPTApiOutlineRef {
  kind: "query" | "heading"
  messageId: string
  level: number
  /** 标题在所属消息接口标题列表中的序号：同轮同名标题靠它选中第几个 */
  orderInMessage: number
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

  // 接口数据源大纲：新版 DOM 虚拟滚动，离屏轮次整体卸载，纯 DOM 扫描只能拿到
  // 当前挂载窗口；conversations 接口拿全量历史补齐未挂载的提问与回复标题。
  private apiOutlineData: ChatGPTHistoryOutlineData | null = null
  private apiOutlineFetchPromise: Promise<void> | null = null
  private apiOutlineLastFetchAt = 0
  // 上次拉取失败（未登录/网络异常）时拉长重试间隔，避免失败路径每 5s 打满接口
  private apiOutlineLastFetchOk = true
  private apiOutlineParseFailures = 0
  private apiOutlineSessionId = ""
  private apiOutlineWasGenerating = false
  private apiOutlineForceRefetch = false
  // 探测式跳转的代际序号：新探测/会话切换作废旧探测，防止多个探测循环争抢滚动条
  private apiOutlineProbeSeq = 0
  // 超过翻页上限的超长会话：接口数据无法证明完整，本 session 停用接口大纲
  // （这是覆盖上限而非解析失败，不计入熔断），切换会话时重置
  private apiOutlineExceededPageCap = false

  // 导出快照（参考 deepseek / aistudio 方案）：避免虚拟滚动导致漏抓或重复抓取
  private exportSnapshotRoot: HTMLElement | null = null
  private exportSnapshotActive = false
  private exportBundle: ExportBundle | null = null
  // 导出采集完整性报告（通过 getExportCollectionReport 暴露给 manager）
  private exportCollectionReport: ExportCollectionReport | null = null
  // turnKey 内容兜底的唯一后缀：避免无 turnId 且内容前缀相同的 turn 在去重 Map 中互相覆盖
  private exportTurnFallbackIds = new WeakMap<HTMLElement, number>()
  private exportTurnFallbackIdCounter = 0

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
    const targetUrl =
      url || this.config.conversation.urlTemplate.replace("{id}", encodeURIComponent(id))
    if (this.navigateViaHistory(targetUrl)) return true
    return super.navigateToConversation(id, targetUrl)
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

  getScrollContainer(): HTMLElement | null {
    // ChatGPT 聊天内容的滚动容器
    // 查找具有 scrollbar-gutter 样式的 div，或父元素带有 @container/main 的子元素
    // 保留的旧对话 surface 是 0x0 零尺寸但 scrollHeight 仍大于 clientHeight，
    // 且在 DOM 序上先于当前对话，必须先按可见性过滤，否则会选中旧对话的滚动容器
    const container = this.config.selectors.scrollContainer
      .flatMap((selector) => Array.from(document.querySelectorAll(selector)))
      .filter(
        (element): element is HTMLElement =>
          element instanceof HTMLElement && this.isResponseContainerVisible(element),
      )
      .find((element) => element.scrollHeight > element.clientHeight)
    if (container) {
      return container
    }

    // 回退：查找 scrollHeight 最大的可滚动 div
    const allDivs = document.querySelectorAll("div")
    let bestContainer: HTMLElement | null = null
    let maxScrollHeight = 0
    for (const div of Array.from(allDivs)) {
      if (!this.isResponseContainerVisible(div as HTMLElement)) continue
      const style = getComputedStyle(div)
      if (
        (style.overflowY === "auto" || style.overflowY === "scroll") &&
        div.scrollHeight > div.clientHeight &&
        div.scrollHeight > maxScrollHeight
      ) {
        // 排除侧边栏（nav）
        if (!div.closest("nav")) {
          maxScrollHeight = div.scrollHeight
          bestContainer = div as HTMLElement
        }
      }
    }
    return bestContainer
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
   * 历史起点未加载完 = DOM 中最早的 conversation-turn-N 仍 N > 1。
   * 复用导出采集依赖的同一锚点（data-testid），不需要额外的加载指示器选择器。
   */
  hasUnloadedConversationHistory(): boolean {
    const turns = this.getAllTurnShellsSorted()
    if (turns.length === 0) return false
    const firstTurnNumber = this.getExportTurnSortIndex(turns[0])
    // 新版结构下离屏 shell（外层占位 div）没有 conversation-turn-N，无法确认起点，
    // 保守视为未加载完，让 catch-up 继续滚顶直到最早 turn 挂载出 N。
    // [CHATGPT-TURN-KEY]: 最新结构彻底移除了 conversation-turn-N（data-turn-key 无序号），
    // 整页都没有 N 时说明是新结构，无法再按序号判断起点；此时若仍返回 true，
    // catch-up 会永远等不到 N 而空转到超时，反而误报"导出可能不完整"。
    if (
      firstTurnNumber === Number.MAX_SAFE_INTEGER &&
      !document.querySelector('[data-testid^="conversation-turn-"]')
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

  private getChatGPTTurnId(element: Element | null): string | null {
    if (!element) return null

    const turnElement =
      element.closest("[data-turn-id]") ||
      element.closest("[data-turn-id-container]") ||
      // [CHATGPT-TURN-KEY]: 新结构 turn 外层为 data-turn-key，内层挂载态另有 data-content-search-turn-key
      element.closest("[data-turn-key]") ||
      element.closest("[data-content-search-turn-key]")
    return (
      turnElement?.getAttribute("data-turn-id") ||
      turnElement?.getAttribute("data-turn-id-container") ||
      turnElement?.getAttribute("data-turn-key") ||
      turnElement?.getAttribute("data-content-search-turn-key") ||
      null
    )
  }

  private getChatGPTMessageId(element: Element | null): string | null {
    if (!element) return null

    return (
      element.getAttribute("data-message-id") ||
      element.closest("[data-message-id]")?.getAttribute("data-message-id") ||
      // [CHATGPT-TURN-KEY]: 新结构无 data-message-id，消息单元 id 为 data-content-search-unit-key
      element.getAttribute("data-content-search-unit-key") ||
      element
        .closest("[data-content-search-unit-key]")
        ?.getAttribute("data-content-search-unit-key") ||
      null
    )
  }

  private parseConversationTurnNumber(testid: string | null): number | null {
    const match = /^conversation-turn-(\d+)/.exec(testid || "")
    if (!match) return null
    const value = parseInt(match[1], 10)
    return Number.isNaN(value) ? null : value
  }

  /**
   * 页内收藏只需要当前已挂载的 DOM 元素，纯 DOM 扫描即可覆盖。
   * 只跳过接口拉取（不触发网络请求），已加载的接口数据仍参与合并，
   * 保证与大纲面板对同一挂载条目产出一致的 id（书签签名跨表面一致）。
   */
  getInlineBookmarkItems(): OutlineItem[] {
    return this.extractOutline(6, true, false, true).filter((item) => item.element?.isConnected)
  }

  extractOutline(
    maxLevel = 6,
    includeUserQueries = false,
    showWordCount = false,
    skipApiOutlineFetch = false,
  ): OutlineItem[] {
    let outline: OutlineItem[] = []
    const container = this.getOutlineExtractionContainer()
    if (!container) return outline

    if (!skipApiOutlineFetch) this.maybeRefreshApiOutline(container)

    // 辅助函数：生成标题的稳定 ID
    // 格式: msgId::h2-标题文本-0
    // 需要在遍历过程中维护计数器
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
    const allUserQueries = showWordCount
      ? Array.from(container.querySelectorAll(userQuerySelector))
      : []
    const allAssistants = showWordCount
      ? Array.from(container.querySelectorAll(this.config.selectors.assistantResponse))
      : []
    // 双指针合并：allUserQueries 与 allAssistants 均按文档序排列（querySelectorAll 保证），
    // 一次扫描把每条助手回复分配到“位于其前的最近一条用户提问”的桶。
    // 语义等价于“对每条提问遍历全部回复做 compareDocumentPosition”，复杂度 O(提问数 + 回复数)。
    const assistantsByUserQuery = new Map<Element, Element[]>()
    if (showWordCount) {
      let assistantIndex = 0
      for (let qi = 0; qi < allUserQueries.length; qi++) {
        const queryEl = allUserQueries[qi]
        const nextQueryEl = allUserQueries[qi + 1] ?? null
        // 游标单调前移：跳过不在当前提问之后的回复（先于或包含提问的回复）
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

    // 字数缓存签名的作用域：任一条目的计数区间都落在“上一条用户提问 → 下一条用户提问”
    // 之间的对话片段内（区间以提问为绝对边界），因此用该片段内全部助手回复的文本哈希
    // 做签名，替代整容器哈希——流式生成只改变最后一个片段，稳定片段的条目继续命中缓存。
    // Codex 任务页或片段内无助手回复时回退到容器级签名，保持原有行为。
    const useContainerScope = showWordCount && this.isCodexTaskPage()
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

    // container 参数用于处理最后一个元素（没有 nextEl 时）
    // isUserQuery 参数用于用户提问的特殊处理（直接获取 AI 回复内容，跳过标签）
    const calculateWordCount = (
      startEl: Element,
      nextEl: Element | null,
      isUserQueryItem: boolean,
      // 条目所属对话片段的锚点：用户提问条目为自身，标题条目为最近的前一条用户提问
      gapUserQuery: Element | null,
      // startEl 之后的第一条用户提问（调用方按文档序下标 O(1) 提供），无则为 null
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
        // 对于用户提问，直接获取后续 AI 回复的 markdown 内容
        // 这样可以跳过 "ChatGPT 说：" 等标签
        if (isUserQueryItem) {
          // 取双指针预分桶的回复集合（位于本提问与下一提问之间的全部 AI 回复），
          // 语义同原先的全量 compareDocumentPosition 过滤，但无需逐对比较
          let totalText = ""

          for (const assistant of assistantsByUserQuery.get(startEl) ?? []) {
            // 获取 markdown 内容容器
            const markdownContent = assistant.querySelector(
              this.config.sitePrivateSelectors.assistantMarkdown,
            )
            if (markdownContent) {
              totalText += markdownContent.textContent || ""
            } else {
              // 回退：获取整个 assistant 的文本，但排除可能的标题
              const clone = assistant.cloneNode(true) as Element
              // 移除可能的发言人标签与非正文 UI 节点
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

        // 对于标题（Heading），使用 Range 方式
        // 当 nextEl 存在时，直接使用基类方法
        if (nextEl) {
          const count = this.calculateRangeWordCount(startEl, nextEl, container)
          this.outlineWordCountCache.set(startEl, { signature, count })
          return count
        }

        // 如果没有下一个边界元素，需要找到正确的终点
        // 策略：以 startEl 之后的第一条用户提问为终点（调用方按文档序下标提供；
        // 当前边界扫描保证能走到这里时它必为 null，保留分支作为该不变量的防线）
        const nextUserQuery = followingUserQuery

        if (nextUserQuery) {
          // 找到了下一个用户提问，使用它作为边界
          const count = this.calculateRangeWordCount(startEl, nextUserQuery, container)
          this.outlineWordCountCache.set(startEl, { signature, count })
          return count
        }

        // 真正的最后一个用户提问，找对应的 AI 回复容器末尾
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

    // 统一处理逻辑：按照文档顺序收集所有相关元素（UserQuery 和 Headings）
    const headingSelectors: string[] = []
    for (let i = 1; i <= maxLevel; i++) {
      headingSelectors.push(`h${i}`)
    }

    const combinedSelector = `${userQuerySelector}, ${headingSelectors.join(", ")}`
    // 获取所有潜在的节点（按文档顺序）
    const allElements = Array.from(container.querySelectorAll(combinedSelector))

    // 已见用户提问数：allElements 与 allUserQueries 同为文档序且提问集合一致，
    // 用该下标 O(1) 取“最近的前一条/下一条用户提问”，替代逐个 compareDocumentPosition
    let seenUserQueries = 0
    allElements.forEach((element, index) => {
      const tagName = element.tagName.toLowerCase()
      const isUserQuery = element.matches(userQuerySelector)
      const isHeading = /^h[1-6]$/.test(tagName)

      // 决定是否收集到大纲中
      let shouldCollect = false
      if (includeUserQueries && isUserQuery) shouldCollect = true
      if (isHeading) {
        // 过滤不可见/无效 heading
        if (!this.shouldSkipElement(element) && !this.isInRenderedMarkdownContainer(element)) {
          const headingText = (element.textContent || "").trim()
          const level = parseInt(tagName.charAt(1), 10)
          // 跳过空文本 heading：ChatGPT 流式生成时会先渲染空 <h2></h2> 占位再填文本，
          // 抓到的瞬间会污染缓存——之后 text 写入后 ID 因为带 text 而变化，
          // 老空 entry 仍残留在缓存里，merge 时就会把"空白条目"加回到大纲。
          if (headingText && level <= maxLevel) shouldCollect = true
        }
      }

      if (shouldCollect) {
        let item: OutlineItem

        if (isUserQuery) {
          let queryText = this.extractUserQueryText(element)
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
          // Heading
          const level = parseInt(tagName.charAt(1), 10)
          item = {
            level,
            text: element.textContent?.trim() || "",
            element,
            isUserQuery: false,
          }
        }

        // 添加 ID
        const msgId = this.getChatGPTMessageId(element)
        if (msgId) {
          if (isUserQuery) {
            item.id = msgId
          } else {
            item.id = generateHeaderId(msgId, tagName, item.text)
          }
        }

        // --- 字数统计逻辑 ---
        if (showWordCount) {
          // 重新寻找结束节点 (End Node)
          let nextBoundaryEl: Element | null = null

          // 从当前位置向后找
          for (let i = index + 1; i < allElements.length; i++) {
            const candidate = allElements[i]
            const candidateIsUserQuery = candidate.matches(userQuerySelector)

            if (candidateIsUserQuery) {
              // 遇到用户提问，绝对边界（对话结束）
              nextBoundaryEl = candidate
              break
            }

            const candidateTagName = candidate.tagName.toLowerCase()
            if (/^h[1-6]$/.test(candidateTagName)) {
              const candidateLevel = parseInt(candidateTagName.charAt(1), 10)
              // 如果是同级或更高级 (Level 数值更小或相等)，则是边界
              if (candidateLevel <= item.level) {
                nextBoundaryEl = candidate
                break
              }
            }
          }

          // 计算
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

    const apiData = this.apiOutlineData
    if (apiData && apiData.sessionId === this.getSessionId()) {
      try {
        return this.mergeApiOutline(outline, apiData, {
          maxLevel,
          includeUserQueries,
          showWordCount,
        })
      } catch (error) {
        console.warn("[ChatGPTAdapter] Failed to merge api outline:", error)
      }
    }

    return outline
  }

  // ==================== 接口数据源大纲 ====================

  private hasChangedMountedOutlineBranch(container: Element, sessionId: string): boolean {
    const mountedIds = new Set<string>()
    for (const node of container.querySelectorAll(
      "[data-message-id], [data-chatgpt-search-message-ids]",
    )) {
      if (
        !node.getClientRects().length ||
        node.closest('[hidden], [aria-hidden="true"], [inert]')
      ) {
        continue
      }
      const legacyId = node.getAttribute("data-message-id")
      const searchIds = node.getAttribute("data-chatgpt-search-message-ids")
      // 只收 UUID：客户端占位 id（刚发送的乐观消息等）不在接口分支里，收了会把
      // 过期判定卡成恒真，每 5s 触发一次全量重拉
      if (legacyId && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(legacyId)) {
        mountedIds.add(legacyId)
      }
      // The app shell can group several API messages into one rendered response.
      for (const id of searchIds?.trim().split(/\s+/) ?? []) {
        if (/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) mountedIds.add(id)
      }
    }
    return isApiOutlineStale({
      data: this.apiOutlineData,
      sessionId,
      mountedIds,
      // The API tail can be a hidden/tool message, even when scrolled to the bottom.
      atBottom: false,
    })
  }

  /**
   * 会话切换、生成结束后立即重拉；其余情况不做定时全量轮询，仅当挂载消息
   * 变化（新消息入库/重新生成切换分支）时才重拉。扫描冷却 5s 限频，拉取失败
   * （未登录/网络异常）拉长到 15s 再试，避免失败路径反复打满接口。
   */
  private maybeRefreshApiOutline(container?: Element): void {
    if (!this.isStandardConversationApiPage()) return

    const sessionId = this.getSessionId()
    if (!sessionId) return

    if (sessionId !== this.apiOutlineSessionId) {
      this.apiOutlineSessionId = sessionId
      this.apiOutlineParseFailures = 0
      this.apiOutlineLastFetchAt = 0
      this.apiOutlineLastFetchOk = true
      this.apiOutlineData = null
      this.apiOutlineForceRefetch = true
      this.apiOutlineExceededPageCap = false
      // 作废旧会话的探测跳转循环，防止它继续改写新会话的滚动位置
      this.apiOutlineProbeSeq += 1
    }

    const generating = this.isGenerating()
    if (this.apiOutlineWasGenerating && !generating) {
      this.apiOutlineForceRefetch = true
    }
    this.apiOutlineWasGenerating = generating

    // 生成中响应未入库，拉到的回复不完整；等生成结束后再拉
    if (generating || this.apiOutlineFetchPromise) return
    if (this.apiOutlineExceededPageCap) return
    if (this.apiOutlineParseFailures >= CHATGPT_API_OUTLINE_PARSE_FAILURE_LIMIT) return
    const now = Date.now()
    const elapsed = now - this.apiOutlineLastFetchAt
    if (!this.apiOutlineForceRefetch) {
      if (elapsed < CHATGPT_API_OUTLINE_BRANCH_BACKOFF_MS) return
      if (!this.apiOutlineLastFetchOk && elapsed < CHATGPT_API_OUTLINE_FAILURE_RETRY_MS) return
      if (!container || !this.hasChangedMountedOutlineBranch(container, sessionId)) return
    }

    this.apiOutlineLastFetchAt = now
    this.apiOutlineForceRefetch = false
    this.apiOutlineFetchPromise = this.fetchApiOutline(sessionId)
      .then((result) => {
        if (sessionId !== this.apiOutlineSessionId) return
        if (result === "incomplete") {
          this.apiOutlineExceededPageCap = true
          return
        }
        if (result === "parse-failed") {
          this.apiOutlineParseFailures += 1
          return
        }
        this.apiOutlineLastFetchOk = result !== "unavailable"
        if (result === "unavailable") return
        this.apiOutlineParseFailures = 0
        if (result === "changed") {
          window.postMessage({ type: EVENT_OUTLINE_DATA_UPDATED }, "*")
        }
      })
      .catch((error) => {
        this.apiOutlineLastFetchOk = false
        console.warn("[ChatGPTAdapter] Failed to fetch api outline:", error)
      })
      .finally(() => {
        this.apiOutlineFetchPromise = null
        if (sessionId !== this.apiOutlineSessionId) this.maybeRefreshApiOutline()
      })
  }

  private async fetchApiOutline(
    sessionId: string,
  ): Promise<"changed" | "unchanged" | "parse-failed" | "incomplete" | "unavailable"> {
    const pages: unknown[] = []
    let cursor: string | undefined
    let reachedHistoryStart = false

    for (let pageIndex = 0; pageIndex < CHATGPT_API_OUTLINE_MAX_PAGES; pageIndex += 1) {
      const payload = await this.fetchConversationApiPage(sessionId, cursor)
      // token 缺失：未登录态，不计入解析失败（退化为纯 DOM 扫描）
      if (payload === null) return "unavailable"
      const page = parseChatGPTHistoryPage(payload)
      if (!page || page.sessionId !== sessionId) return "parse-failed"
      pages.push(payload)
      if (!page.pageInfo.hasPreviousPage) {
        reachedHistoryStart = true
        break
      }
      cursor = page.pageInfo.startCursor
    }

    // 达到翻页上限仍有更早历史：无法证明数据完整，放弃接口大纲。
    // 这是覆盖上限而非解析失败，单独标记以免误触发熔断
    if (!reachedHistoryStart) return "incomplete"

    const parsed = parseChatGPTHistoryOutline(pages)
    if (!parsed || parsed.sessionId !== sessionId) return "parse-failed"
    if (this.apiOutlineSessionId !== sessionId || this.getSessionId() !== sessionId) {
      return "unavailable"
    }

    const previous = this.apiOutlineData
    this.apiOutlineData = parsed
    return !previous ||
      previous.sessionId !== parsed.sessionId ||
      previous.maxMessageId !== parsed.maxMessageId ||
      JSON.stringify(previous.branchMessageIds) !== JSON.stringify(parsed.branchMessageIds) ||
      JSON.stringify(previous.userQueries) !== JSON.stringify(parsed.userQueries) ||
      JSON.stringify([...previous.headingsByMessageId]) !==
        JSON.stringify([...parsed.headingsByMessageId]) ||
      JSON.stringify([...previous.replyWordCountByMessageId]) !==
        JSON.stringify([...parsed.replyWordCountByMessageId])
      ? "changed"
      : "unchanged"
  }

  /**
   * 接口数据可用时的大纲：顺序与内容以接口为准（完整、不随滚动变化），
   * 已挂载条目沿用 DOM 元素与真实文本，未挂载条目回填为无位置条目；
   * 接口里还没有的新消息（刚发送/生成中）保留 DOM 条目追加在末尾。
   */
  private mergeApiOutline(
    domItems: OutlineItem[],
    data: ChatGPTHistoryOutlineData,
    options: { maxLevel: number; includeUserQueries: boolean; showWordCount: boolean },
  ): OutlineItem[] {
    const { maxLevel, includeUserQueries, showWordCount } = options

    const domQueries = domItems.filter((item) => item.isUserQuery && item.level === 0)
    const domHeadings = domItems.filter((item) => !item.isUserQuery)
    const usedItems = new Set<OutlineItem>()

    const takeQuery = (entry: ChatGPTHistoryOutlineQuery): OutlineItem | null => {
      const byTurn = domQueries.find(
        (item) =>
          !usedItems.has(item) &&
          this.normalizeApiOutlineTurnId(this.getOutlineDomTurnKey(item.element), data) ===
            entry.turnId,
      )
      if (byTurn) {
        usedItems.add(byTurn)
        return byTurn
      }
      const match = this.matchUnknownQuery(
        domQueries.flatMap((item) => (item.element && !usedItems.has(item) ? [item.element] : [])),
        entry.text,
        data,
      )
      const byText = match && domQueries.find((item) => item.element === match)
      if (byText) {
        usedItems.add(byText)
        return byText
      }
      return null
    }

    const takeHeading = (
      turnId: string,
      heading: ChatGPTHistoryOutlineHeading,
    ): OutlineItem | null => {
      // 两侧都归一化：接口文本已 stripMarkdownInline（折叠空白），DOM textContent
      // 不做空白折叠，裸比较会因连续空格/换行失配，导致同一标题回填与 DOM 条目重复
      const key = `${heading.level}:${this.normalizeOutlineMatchText(heading.text)}`
      const itemKey = (item: OutlineItem) =>
        `${item.level}:${this.normalizeOutlineMatchText(item.text || "")}`
      const candidates = domHeadings.filter((item) => !usedItems.has(item))
      const matched =
        candidates.find(
          (item) =>
            this.normalizeApiOutlineTurnId(this.getOutlineDomTurnKey(item.element), data) ===
              turnId && itemKey(item) === key,
        ) ??
        // 文本兜底同样只落 turn 未知的条目，防止同名标题跨轮抢 DOM 元素
        candidates.find(
          (item) =>
            itemKey(item) === key &&
            this.normalizeApiOutlineTurnId(this.getOutlineDomTurnKey(item.element), data) === null,
        )
      if (matched) usedItems.add(matched)
      return matched ?? null
    }

    const queryByMessageId = new Map<string, ChatGPTHistoryOutlineQuery>()
    for (const query of data.userQueries) {
      queryByMessageId.set(query.messageId, query)
    }

    const merged: OutlineItem[] = []
    // turn -> 已输出条目中该轮最后一条的下标（未匹配 DOM 条目按轮次归位用）
    // 下标可为 -1：该轮还没有任何接口条目（如关闭提问展示且首轮无标题），
    // 归位时插到整棵树最前而不是末尾
    const turnInsertAfter = new Map<string, number>()
    for (const messageId of data.branchMessageIds) {
      const query = queryByMessageId.get(messageId)
      if (query) {
        if (includeUserQueries) {
          const id = `chatgpt:api-u:${query.messageId}`
          const mounted = takeQuery(query)
          // 复用 DOM 条目时把身份改写成接口条目 id：书签签名以 id 为准，
          // 挂载/卸载两种状态下身份一致，滚出视口后仍能匹配回书签
          merged.push(
            mounted
              ? { ...mounted, id, navigationId: id }
              : this.createApiQueryOutlineItem(query, data, showWordCount),
          )
        }
      } else {
        const headings = data.headingsByMessageId.get(messageId)
        if (headings) {
          const turnId = data.turnIdByMessageId.get(messageId) ?? messageId
          headings.forEach((heading, orderInMessage) => {
            if (heading.level > maxLevel) return
            const id = `chatgpt:api-h:${messageId}:${heading.level}:${orderInMessage}:${hashOutlineText(heading.text)}`
            const mounted = takeHeading(turnId, heading)
            if (mounted) {
              merged.push({ ...mounted, id, navigationId: id })
              return
            }
            merged.push({
              level: heading.level,
              text: heading.text,
              element: null,
              id,
              navigationId: id,
              wordCount: showWordCount ? heading.wordCount : undefined,
            })
          })
        }
      }
      const turnId = data.turnIdByMessageId.get(messageId) ?? messageId
      turnInsertAfter.set(turnId, merged.length - 1)
    }

    // 未匹配的 DOM 条目：能定位到轮次的插回该轮末尾（接口 markdown 里没有的
    // setext/HTML 标题等），定位不到的（刚发送/生成中的新消息）追加在末尾
    const insertAfter = new Map<number, OutlineItem[]>()
    const appended: OutlineItem[] = []
    for (const item of domItems) {
      if (usedItems.has(item)) continue
      const turnId = this.normalizeApiOutlineTurnId(this.getOutlineDomTurnKey(item.element), data)
      const position = turnId ? turnInsertAfter.get(turnId) : undefined
      if (position === undefined) {
        appended.push(item)
        continue
      }
      const bucket = insertAfter.get(position)
      if (bucket) bucket.push(item)
      else insertAfter.set(position, [item])
    }

    if (insertAfter.size === 0) {
      merged.push(...appended)
      return merged
    }

    const result: OutlineItem[] = []
    const head = insertAfter.get(-1)
    if (head) result.push(...head)
    merged.forEach((item, index) => {
      result.push(item)
      const bucket = insertAfter.get(index)
      if (bucket) result.push(...bucket)
    })
    result.push(...appended)
    return result
  }

  private createApiQueryOutlineItem(
    query: ChatGPTHistoryOutlineQuery,
    data: ChatGPTHistoryOutlineData,
    showWordCount: boolean,
  ): OutlineItem {
    const isTruncated = query.text.length > 200
    const id = `chatgpt:api-u:${query.messageId}`
    let wordCount: number | undefined
    if (showWordCount) {
      // 提问条目的字数口径 = 对应回复的文本长度（与 DOM 一致：累计到下一提问前的
      // 全部回复），未挂载时取接口估算值
      wordCount = data.replyWordCountByQueryIndex.get(query.queryIndex) ?? 0
    }
    return {
      level: 0,
      text: isTruncated ? query.text.substring(0, 200) : query.text,
      element: null,
      isUserQuery: true,
      isTruncated,
      id,
      navigationId: id,
      wordCount,
    }
  }

  private normalizeOutlineMatchText(text: string): string {
    return stripMarkdownInline(text).replace(/\s+/g, " ").trim()
  }

  /**
   * 大纲匹配用的 DOM turn 标识：优先新外壳的 data-turn-key 系（transcript 身份），
   * 再退到 data-turn-id 系（展示元数据，可能被虚拟渲染省略，仅作兜底）。
   * 与 getChatGPTTurnId 的优先级不同是有意的：那里服务导出快照去重，这里服务
   * 与接口数据（exchange id 体系）的对齐。
   */
  private getOutlineDomTurnKey(element: Element | null): string | null {
    if (!element) return null
    const message = element.closest("[data-message-id], [data-chatgpt-search-message-ids]")
    const id =
      message?.getAttribute("data-message-id") ||
      message?.getAttribute("data-chatgpt-search-message-ids")?.trim().split(/\s+/)[0]
    if (id && this.apiOutlineData?.turnIdByMessageId.has(id)) return id
    const keyed = element.closest("[data-turn-key], [data-content-search-turn-key]")
    const key =
      keyed?.getAttribute("data-turn-key") || keyed?.getAttribute("data-content-search-turn-key")
    if (key) return key
    const legacy = element.closest("[data-turn-id], [data-turn-id-container]")
    return (
      legacy?.getAttribute("data-turn-id") || legacy?.getAttribute("data-turn-id-container") || null
    )
  }

  /**
   * DOM turn 标识归一到接口大纲的规范 turnId（exchange id）。新外壳的
   * data-turn-key 随版本与轮次类型可能是 exchange id 或该轮任一消息 id，
   * turnIdAliases 已全量收录；归不了（老结构展示 id 等）返回 null。
   */
  private normalizeApiOutlineTurnId(
    domTurnKey: string | null,
    data: ChatGPTHistoryOutlineData,
  ): string | null {
    if (!domTurnKey) return null
    return data.turnIdAliases.get(domTurnKey) ?? null
  }

  private parseApiOutlineRef(id?: string): ChatGPTApiOutlineRef | null {
    if (!id) return null
    const queryMatch = id.match(/^chatgpt:api-u:([^:]+)$/)
    if (queryMatch) {
      return { kind: "query", messageId: queryMatch[1], level: 0, orderInMessage: 0 }
    }
    const headingMatch = id.match(/^chatgpt:api-h:([^:]+):(\d+):(\d+):[0-9a-f]+$/)
    if (headingMatch) {
      return {
        kind: "heading",
        messageId: headingMatch[1],
        level: Number(headingMatch[2]),
        orderInMessage: Number(headingMatch[3]),
      }
    }
    return null
  }

  resolvesOutlineScroll(item: Pick<OutlineItem, "id" | "navigationId">): boolean {
    return !!this.parseApiOutlineRef(item.navigationId || item.id)
  }

  async resolveOutlineTarget(
    item: Pick<OutlineItem, "level" | "text" | "isUserQuery" | "id" | "navigationId">,
    queryIndex?: number,
  ): Promise<Element | null> {
    const ref = this.parseApiOutlineRef(item.navigationId || item.id)
    if (ref) {
      // 接口回填条目只走接口定位：失败不回退基类的全文档文本搜索——
      // 那条路径会命中隐藏的旧会话 surface 或当前屏幕的同名内容错跳
      if (this.apiOutlineData?.sessionId !== this.getSessionId()) return null
      return this.resolveApiOutlineTarget(ref, item)
    }
    return super.resolveOutlineTarget(item, queryIndex)
  }

  /**
   * 按消息定位并等待补载后的位置稳定。失败时不写回旧坐标，避免页面回弹。
   */
  private async resolveApiOutlineTarget(
    ref: ChatGPTApiOutlineRef,
    item: Pick<OutlineItem, "level" | "text" | "isUserQuery">,
  ): Promise<Element | null> {
    const data = this.apiOutlineData
    const container = this.getScrollContainer()
    if (!data || !container) return null

    const sessionId = data.sessionId
    const turnId = data.turnIdByMessageId.get(ref.messageId)
    if (!turnId) return null
    // 代际序号：之后有新的跳转点击或会话切换时，本探测立即失效退出
    const seq = ++this.apiOutlineProbeSeq

    const queryText =
      data.userQueries.find((query) => query.messageId === ref.messageId)?.text ?? item.text
    const findTarget = (allowTextFallback: boolean): Element | null =>
      ref.kind === "query"
        ? this.findMountedUserQueryElement(turnId, queryText, data, allowTextFallback)
        : this.findMountedHeadingElement(turnId, ref, item.text, data, allowTextFallback)

    const targetIndex = data.branchMessageIds.indexOf(ref.messageId)
    if (targetIndex < 0) return null

    const events = new AbortController()
    const cancel = () => events.abort()
    for (const type of ["wheel", "touchstart", "pointerdown"]) {
      container.addEventListener(type, cancel, {
        passive: true,
        capture: true,
        signal: events.signal,
      })
    }
    window.addEventListener(
      "keydown",
      (event) => {
        if (["ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown", " "].includes(event.key))
          cancel()
      },
      { capture: true, signal: events.signal },
    )
    try {
      let stable = 0
      let previous: Element | null = null
      let previousHeight = 0
      let probes = 0
      // A reply above the target can grow or replace the whole row after the first jump.
      const limit = CHATGPT_API_OUTLINE_PROBE_MAX_ATTEMPTS + 2 * CHATGPT_API_OUTLINE_STABLE_SAMPLES
      for (let tick = 0; tick < limit; tick++) {
        if (
          events.signal.aborted ||
          seq !== this.apiOutlineProbeSeq ||
          this.getSessionId() !== sessionId ||
          !container.isConnected ||
          !this.apiOutlineData?.turnIdByMessageId.has(ref.messageId)
        )
          return null
        const found = findTarget(
          ref.kind === "query" || probes >= CHATGPT_API_OUTLINE_PROBE_MAX_ATTEMPTS,
        )
        if (!found) {
          if (++probes > CHATGPT_API_OUTLINE_PROBE_MAX_ATTEMPTS) return null
          // Hidden context records can precede the first visible prompt.
          const estimate =
            ref.messageId === data.userQueries[0]?.messageId
              ? 0
              : this.estimateScrollTopForMessageIndex(container, data, targetIndex)
          if (Math.abs(estimate - container.scrollTop) >= 8) container.scrollTop = estimate
          previous = null
          stable = 0
        } else {
          const rect = found.getBoundingClientRect()
          const top = container.getBoundingClientRect().top + container.clientTop
          const delta = rect.top - top - Math.min(80, container.clientHeight * 0.15)
          const next = Math.max(
            0,
            Math.min(container.scrollHeight - container.clientHeight, container.scrollTop + delta),
          )
          if (Math.abs(next - container.scrollTop) > 3) {
            container.scrollTop = next
            stable = 0
          } else if (
            found === previous &&
            previousHeight === container.scrollHeight &&
            rect.bottom > top &&
            rect.top < top + container.clientHeight
          ) {
            if (++stable >= CHATGPT_API_OUTLINE_STABLE_SAMPLES) return found
          } else stable = 0
          previous = found
          previousHeight = container.scrollHeight
        }
        await this.sleep(CHATGPT_API_OUTLINE_PROBE_SETTLE_MS)
      }
      return null
    } finally {
      events.abort()
    }
  }

  /** 用当前挂载轮次的位置锚点估算分支序号对应的 scrollTop。 */
  private estimateScrollTopForMessageIndex(
    container: HTMLElement,
    data: ChatGPTHistoryOutlineData,
    targetIndex: number,
  ): number {
    const maxScrollTop = Math.max(0, container.scrollHeight - container.clientHeight)
    const total = Math.max(1, data.branchMessageIds.length)
    const fallback = Math.min(
      maxScrollTop,
      Math.max(0, (container.scrollHeight * targetIndex) / total - container.clientHeight / 2),
    )

    const turnIndex = new Map<string, number>()
    data.branchMessageIds.forEach((messageId, index) => {
      const turnId = data.turnIdByMessageId.get(messageId) ?? messageId
      if (!turnIndex.has(turnId)) turnIndex.set(turnId, index)
    })

    const containerRect = container.getBoundingClientRect()
    const anchors: { index: number; top: number; bottom: number }[] = []
    // user/assistant 分立 turn 的别名归一后，同一 turnId 会命中多个节点，
    // 按首个可见节点去重，避免同序号锚点重复参与插值
    const seenAnchorTurns = new Set<string>()
    container
      .querySelectorAll("[data-turn-key], [data-content-search-turn-key]")
      .forEach((turn) => {
        const turnId = this.normalizeApiOutlineTurnId(this.getOutlineDomTurnKey(turn), data)
        if (!turnId || seenAnchorTurns.has(turnId)) return
        const index = turnIndex.get(turnId)
        if (index === undefined) return
        const rect = turn.getBoundingClientRect()
        if (rect.height <= 0) return
        seenAnchorTurns.add(turnId)
        const top = rect.top - containerRect.top + container.scrollTop
        anchors.push({ index, top, bottom: top + rect.height })
      })
    if (anchors.length === 0) return fallback

    anchors.sort((a, b) => a.index - b.index)
    const before = [...anchors].reverse().find((anchor) => anchor.index <= targetIndex)
    const after = anchors.find((anchor) => anchor.index >= targetIndex)
    if (before && after && before.index !== after.index) {
      const ratio = (targetIndex - before.index) / (after.index - before.index)
      return Math.min(maxScrollTop, Math.max(0, before.top + (after.top - before.top) * ratio))
    }
    const exact =
      (before && before.index === targetIndex ? before : null) ??
      (after && after.index === targetIndex ? after : null)
    if (exact) return Math.min(maxScrollTop, Math.max(0, exact.top))
    if (after) {
      // 仅有更晚的锚点：按 (0, 0) → (after.index, after.top) 区间插值，
      // 保证首条必到 0——均匀外推在锚点上方留白较大时连第 1 条都算出
      // 非零位置，滚不到顶部就无法触发旧页加载
      const estimate = after.index > 0 ? after.top * (targetIndex / after.index) : 0
      return Math.min(
        maxScrollTop,
        Math.max(0, Math.min(estimate, after.top - container.clientHeight)),
      )
    }
    if (before) {
      // 仅有更早的锚点：按 (before.index, before.top) → (total-1, maxScrollTop)
      // 区间插值，保证末条必到 maxScrollTop
      const span = total - 1 - before.index
      const estimate =
        span > 0
          ? before.top + ((maxScrollTop - before.top) * (targetIndex - before.index)) / span
          : before.top
      // A single tall reply can span many viewports. Interpolation inside it
      // never mounts the next turn. Stay within the turn for its own headings.
      const floor =
        turnIndex.get(data.turnIdByMessageId.get(data.branchMessageIds[targetIndex]) ?? "") ===
        before.index
          ? before.top
          : before.bottom
      return Math.min(maxScrollTop, Math.max(0, floor, estimate))
    }
    return fallback
  }

  private findMountedUserQueryElement(
    turnId: string,
    text: string,
    data: ChatGPTHistoryOutlineData,
    allowTextFallback = false,
  ): Element | null {
    const root: ParentNode = this.findCurrentResponseContainer() || document
    const selector = this.getUserQuerySelector()
    if (!selector) return null
    const candidates = Array.from(root.querySelectorAll(selector)).filter(
      (element) =>
        element.getClientRects().length &&
        !element.closest('[hidden], [aria-hidden="true"], [inert]'),
    )
    const byTurn = candidates.find(
      (element) =>
        this.normalizeApiOutlineTurnId(this.getOutlineDomTurnKey(element), data) === turnId,
    )
    if (byTurn) return byTurn

    return allowTextFallback ? this.matchUnknownQuery(candidates, text, data) : null
  }

  private matchUnknownQuery(
    candidates: Element[],
    text: string,
    data: ChatGPTHistoryOutlineData,
  ): Element | null {
    if (!candidates.length) return null
    const key = this.normalizeOutlineMatchText(text)
    if (!key) return null
    const matches = candidates.filter(
      (element) =>
        !this.normalizeApiOutlineTurnId(this.getOutlineDomTurnKey(element), data) &&
        this.normalizeOutlineMatchText(this.extractUserQueryText(element)) === key,
    )
    if (matches.length !== 1) return null
    // An unmounted duplicate is just as ambiguous as two visible rows.
    return data.userQueries.filter((query) => this.normalizeOutlineMatchText(query.text) === key)
      .length === 1
      ? matches[0]
      : null
  }

  private findMountedHeadingElement(
    turnId: string,
    ref: ChatGPTApiOutlineRef,
    text: string,
    data: ChatGPTHistoryOutlineData,
    allowTextFallback = false,
  ): Element | null {
    // 与大纲抽取同口径：两侧都做归一化比较，避免空白差异失配；
    // 过滤 sr-only 等辅助元素与用户提问渲染容器里的标题（后者不是回复内容）
    const target = this.normalizeOutlineMatchText(text)
    if (!target) return null
    const matchesTarget = (heading: Element) =>
      Number(heading.tagName.slice(1)) === ref.level &&
      isVisible(heading) &&
      !this.shouldSkipElement(heading) &&
      !this.isInRenderedMarkdownContainer(heading) &&
      this.normalizeOutlineMatchText(heading.textContent || "") === target

    const isVisible = (element: Element) =>
      element.getClientRects().length > 0 &&
      !element.closest('[hidden], [aria-hidden="true"], [inert]')

    const container = this.findCurrentResponseContainer()

    // 首选：按消息 id 精确锁定所属消息容器——user/assistant 是带不同
    // data-turn-key 的独立兄弟节点（别名都归一到同一 turnId），按 turn 选择器
    // 取第一个命中会拿到排在前面的 user turn，回复标题根本不在里面
    const escapedMessageId = CSS.escape(ref.messageId)
    const messageElement = document.querySelector(
      `[data-message-id="${escapedMessageId}"], [data-content-search-unit-key="${escapedMessageId}"]`,
    )
    if (messageElement && isVisible(messageElement)) {
      const headings = Array.from(messageElement.querySelectorAll("h1, h2, h3, h4, h5, h6")).filter(
        matchesTarget,
      )
      if (headings.length > 0) {
        // 容器已精确到单条消息：同消息同名标题按接口列表中目标之前的出现次数
        // 选第几个
        const apiHeadings = data.headingsByMessageId.get(ref.messageId) ?? []
        let sameBefore = 0
        for (let i = 0; i < ref.orderInMessage && i < apiHeadings.length; i += 1) {
          const heading = apiHeadings[i]
          if (
            heading.level === ref.level &&
            this.normalizeOutlineMatchText(heading.text) === target
          ) {
            sameBefore += 1
          }
        }
        return headings[sameBefore] ?? null
      }
    }

    // 其次：按 turn 标识匹配。别名归一会让 user turn 与 assistant turn 同时命中，
    // 遍历全部可见匹配（当前容器内优先）收集候选并去重；同轮多条 assistant
    // 续答都可能含同名标题，同名序号跨同轮位于目标之前的消息累计
    const turnKeys: string[] = []
    data.turnIdAliases.forEach((canonical, alias) => {
      if (canonical === turnId) turnKeys.push(alias)
    })
    const turnSelector = turnKeys
      .flatMap((key) => {
        const escaped = CSS.escape(key)
        return [`[data-turn-key="${escaped}"]`, `[data-content-search-turn-key="${escaped}"]`]
      })
      .join(", ")
    // 旧会话 surface 会隐藏保留在 DOM 里：只接受可见的 turn 元素；只命中隐藏
    // surface 视为未挂载，交给探测滚动继续
    const visibleTurns = turnSelector
      ? Array.from(document.querySelectorAll(turnSelector)).filter(isVisible)
      : []
    if (visibleTurns.length > 0) {
      const orderedTurns = container
        ? [
            ...visibleTurns.filter((element) => container.contains(element)),
            ...visibleTurns.filter((element) => !container.contains(element)),
          ]
        : visibleTurns
      const headings: Element[] = []
      const seenHeadings = new Set<Element>()
      for (const turn of orderedTurns) {
        for (const heading of Array.from(turn.querySelectorAll("h1, h2, h3, h4, h5, h6"))) {
          if (seenHeadings.has(heading) || !matchesTarget(heading)) continue
          seenHeadings.add(heading)
          headings.push(heading)
        }
      }
      if (headings.length === 0) return null
      // 同名序号 = 同轮位于目标消息之前的各消息同名数 + 目标消息内
      // orderInMessage 之前的同名数（候选列表跨同轮多条 assistant 消息）
      let sameBefore = 0
      for (const messageId of data.branchMessageIds) {
        if (data.turnIdByMessageId.get(messageId) !== turnId) continue
        const apiHeadings = data.headingsByMessageId.get(messageId)
        if (!apiHeadings) continue
        const upto = messageId === ref.messageId ? ref.orderInMessage : apiHeadings.length
        for (let i = 0; i < upto && i < apiHeadings.length; i += 1) {
          const heading = apiHeadings[i]
          if (
            heading.level === ref.level &&
            this.normalizeOutlineMatchText(heading.text) === target
          ) {
            sameBefore += 1
          }
        }
        if (messageId === ref.messageId) break
      }
      return headings[sameBefore] ?? null
    }

    if (!allowTextFallback) return null
    // 旧结构兜底（turn 标识缺失）：当前容器内按文本匹配，禁止抢已知他轮的标题
    const root: ParentNode = container || document
    const matches = Array.from(root.querySelectorAll("h1, h2, h3, h4, h5, h6")).filter(
      (heading) =>
        matchesTarget(heading) &&
        this.normalizeApiOutlineTurnId(this.getOutlineDomTurnKey(heading), data) === null,
    )
    if (matches.length !== 1) return null
    let occurrences = 0
    for (const headings of data.headingsByMessageId.values()) {
      for (const heading of headings) {
        if (heading.level === ref.level && this.normalizeOutlineMatchText(heading.text) === target)
          occurrences++
      }
    }
    return occurrences === 1 ? matches[0] : null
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
