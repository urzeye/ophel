/**
 * Gemini 标准版适配器 (gemini.google.com)
 */
import { bindDomTooltip, type DomTooltipBinding } from "~utils/dom-tooltip"
import {
  DOWNLOAD_ICON_ARROW_PATH,
  DOWNLOAD_ICON_CHEVRON_PATH,
  DOWNLOAD_ICON_TRAY_PATH,
} from "~components/icons/DownloadIcon"
import { SITE_IDS } from "~constants"
import {
  extractHeadingOutline,
  findHeadingByText,
  findScrollableAncestor,
  scrollElementInContainer,
} from "~core/outline/dom-outline"
import { platform } from "~platform"
import { geminiNativeThemeCss } from "~styles/native-theme-adapters/gemini"
import { DOMToolkit, isHiddenByAncestorStyle, isInsideOphelUi } from "~utils/dom-toolkit"
import { getEditorText } from "~utils/editor-text"
import {
  CONVERSATION_LIST_READY_TIMEOUT_MS,
  loadConversationList,
  waitForConversationLoad,
} from "~utils/conversation-list-loader"
import {
  extractConversationTitleFromDocumentTitle,
  GEMINI_NATIVE_TAB_TITLE_ATTR,
  GEMINI_NATIVE_TAB_TITLE_PATH_ATTR,
} from "~utils/conversation-title"
import {
  buildMarkdownFilename,
  createMarkdownDocumentAssetLink,
  extractMarkdownTitle,
  type ExportAssetCollector,
} from "~utils/export-assets"
import {
  createUniqueExportAssetPath,
  copyToClipboard,
  downloadFile,
  ensureUtf8Bom,
  EXPORT_MARKDOWN_HREF_ATTR,
  htmlToMarkdown,
  type ExportAsset,
  type ExportBundle,
  type ExportMessage,
} from "~utils/exporter"
import { t } from "~utils/i18n"
import { runAfterThemeTransition } from "~utils/theme-transition"
import {
  createCopyIcon,
  createSVGElement,
  createOpenInNewTabIcon,
  showCopySuccess,
} from "~utils/icons"
import {
  EVENT_GEMINI_MYSTUFF_CACHE_SYNC,
  EVENT_GEMINI_MYSTUFF_SYNC_REQUEST,
  type GeminiMyStuffCachePayload,
  type GeminiMyStuffKind,
  type GeminiMyStuffRecord,
} from "~utils/messaging"
import { loadCompleteHistoryForExport } from "~utils/history-loader"
import { SKIP_READING_HISTORY_RESTORE_PARAM } from "~utils/storage"
import { hashTextForCache } from "~utils/text-hash"
import { showToast } from "~utils/toast"
import { setSafeHTML } from "~utils/trusted-types"

import {
  GEMINI_CANVAS_CODE_REQUEST_EVENT,
  GEMINI_CANVAS_CODE_RESPONSE_EVENT,
  installGeminiCanvasCodeBridge,
} from "~core/gemini-canvas-code-bridge"
import { WatermarkRemover } from "~core/watermark-remover"
import {
  SiteAdapter,
  type AutoHideInputConfig,
  type ConversationDeleteTarget,
  type ConversationInfo,
  type ConversationLoadOptions,
  type ConversationObserverConfig,
  type ExportConfig,
  type ExportLifecycleContext,
  type GeneratingCheckOptions,
  type MarkdownFixerConfig,
  type ModelSwitcherConfig,
  type NetworkMonitorConfig,
  type OutlineNavigationContext,
  type OutlineItem,
  type OutlineSource,
  type PanelAvoidanceConfig,
  type SiteDeleteConversationResult,
  type ZenModeConfig,
} from "./base"
import type { BuiltinSiteConfig } from "./declarative"
import { GEMINI_CONFIG, GEMINI_CONFIG_VERSION, type GeminiSiteConfig } from "./gemini-config"

const GEMINI_DELETE_REASON = {
  UI_FAILED: "delete_ui_failed",
  UI_EXCEPTION: "delete_ui_exception",
  BATCH_ABORTED_AFTER_UI_FAILURE: "delete_batch_aborted_after_ui_failure",
} as const

const GEMINI_DELETE_KEYWORDS = [
  "delete",
  "remove",
  "删除",
  "删掉",
  "supprimer",
  "eliminar",
  "löschen",
  "삭제",
  "削除",
  "移除",
  "excluir",
  "hapus",
  "удал",
]

const GEMINI_CANCEL_KEYWORDS = [
  "cancel",
  "取消",
  "annuler",
  "abbrechen",
  "취소",
  "キャンセル",
  "batal",
  "отмен",
]

const GEMINI_EXPORT_IMAGE_SRC_ATTR = "data-ophel-export-image-src"
const GEMINI_OPHEL_ASSISTANT_EXPORT_NOISE_SELECTOR = ".gh-inline-bookmark, .gh-table-copy-btn"
const GEMINI_EMAIL_REGEX = /([A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,})/i
const GEMINI_ACCOUNT_HINT_REGEX =
  /(google|account|账号|帳號|conta|compte|cuenta|konto|アカウント|계정|учет)/i
const GEMINI_UNAVAILABLE_SHARED_FILE_HINT_REGEX =
  /(unable|cannot|can't|can not|无法|無法|不可).*(view|preview|download|共享|分享|shared|查看|预览|預覽|下载|下載)|shared.*(file|download|preview)|共享对话中的文件|共享對話中的文件/i
const GEMINI_CANVAS_CODE_REQUEST_TIMEOUT_MS = 2500
const GEMINI_PANEL_MARKDOWN_ACTIONS_CLASS = "gh-gemini-panel-markdown-actions"
const GEMINI_PANEL_MARKDOWN_ACTION_CLASS = "gh-gemini-panel-markdown-action"
const GEMINI_PANEL_MARKDOWN_ACTIONS_STYLE_ID = "gh-gemini-panel-markdown-actions-style"
const GEMINI_DEEP_RESEARCH_PANEL_ACTIONS_ATTR = "data-ophel-deep-research-panel-actions"
const GEMINI_CANVAS_PANEL_ACTIONS_ATTR = "data-ophel-canvas-panel-actions"
const GEMINI_DOCUMENT_OUTLINE_SOURCE_ID = "document"
const DEEP_RESEARCH_CONTENT_OBSERVE_INIT: MutationObserverInit = {
  childList: true,
  subtree: true,
  characterData: true,
}

interface GeminiMyStuffLocator {
  kind: GeminiMyStuffKind
  status?: number
  timestamp?: number
  timestampNano?: number
  title?: string
  thumbnailUrl?: string
}

interface GeminiMyStuffEnhancerOptions {
  getUserPathPrefix: () => string
  getConfig: () => GeminiSiteConfig
}

interface GeminiExportLifecycleState {
  openedDeepResearchPanel: boolean
}

interface GeminiExportAssetCollector extends ExportAssetCollector {
  imagePathsBySource: Map<string, string>
  filePathsBySource: Map<string, string>
}

interface GeminiCanvasCodeArtifact {
  title: string
  language: string
  code: string
}

interface GeminiCanvasTarget {
  type: "preview" | "card"
  element: HTMLElement
}

interface GeminiCanvasArtifactContext {
  occurrenceIndex: number
  totalOccurrences: number
}

const GEMINI_MYSTUFF_ACTIVE_CLASS = "ophel-gemini-mystuff-active"
const GEMINI_MYSTUFF_STYLE_ID = "ophel-gemini-mystuff-style"
const GEMINI_MYSTUFF_OPEN_BUTTON_CLASS = "ophel-mystuff-open-btn"
const GEMINI_MYSTUFF_OPEN_BUTTON_ATTR = "data-ophel-mystuff-open"
const GEMINI_MYSTUFF_OPEN_BUTTON_SUPPRESS_ATTR = "data-ophel-mystuff-open-suppress"
const GEMINI_MYSTUFF_SYNC_TIMEOUT_MS = 12000
const GEMINI_MYSTUFF_ROUTE_EVENT = "gh-url-change"
const GEMINI_GOOGLEUSERCONTENT_HOST_REGEX = /^https:\/\/lh\d+\.googleusercontent\.com\//i
const GEMINI_MYSTUFF_TOOLTIP_DELAY_MS = 300
const GEMINI_IMMERSIVE_LAYOUT_RIGHT_INSET_VAR = "--ophel-gemini-immersive-right-inset"

class GeminiMyStuffEnhancer {
  private started = false
  private tooltipBindings = new WeakMap<HTMLElement, DomTooltipBinding>()
  private pendingRequests = new Map<
    string,
    {
      resolve: (payload: GeminiMyStuffCachePayload) => void
      reject: (reason?: unknown) => void
      timeoutId: ReturnType<typeof setTimeout>
    }
  >()
  private recordsByKind = {
    media: new Map<string, GeminiMyStuffRecord>(),
    document: new Map<string, GeminiMyStuffRecord>(),
  }
  private mediaByTimestamp = new Map<number, GeminiMyStuffRecord[]>()
  private mediaByThumbnail = new Map<string, GeminiMyStuffRecord[]>()
  private documentByTimestamp = new Map<number, GeminiMyStuffRecord[]>()
  private documentByTitle = new Map<string, GeminiMyStuffRecord[]>()
  private stopMediaCardWatch: (() => void) | null = null

  constructor(private readonly options: GeminiMyStuffEnhancerOptions) {}

  start(): void {
    if (this.started) return
    this.started = true

    this.injectStyles()

    document.addEventListener("click", this.handleDocumentClick, true)
    window.addEventListener("message", this.handleWindowMessage)
    window.addEventListener(GEMINI_MYSTUFF_ROUTE_EVENT, this.handleRouteChange)

    this.refreshForCurrentRoute(false)
    setTimeout(() => this.refreshForCurrentRoute(false), 600)
    setTimeout(() => this.refreshForCurrentRoute(false), 1500)
  }

  private readonly handleRouteChange = () => {
    this.refreshForCurrentRoute(false)
  }

  private readonly handleWindowMessage = (event: MessageEvent) => {
    const { type, payload } = event.data || {}

    if (event.source !== window && type !== EVENT_GEMINI_MYSTUFF_CACHE_SYNC) {
      return
    }

    if (type !== EVENT_GEMINI_MYSTUFF_CACHE_SYNC) return
    this.handleCachePayload(payload as GeminiMyStuffCachePayload | undefined)
  }

  private readonly handleDocumentClick = (event: MouseEvent) => {
    if (!this.isMyStuffPath() || event.defaultPrevented || event.button !== 0) {
      return
    }

    const target = event.target instanceof Element ? event.target : null
    if (!target) return

    const actionButton = target.closest(
      `[${GEMINI_MYSTUFF_OPEN_BUTTON_ATTR}="1"]`,
    ) as HTMLElement | null
    if (actionButton) {
      const mediaHost = actionButton.closest(
        this.options.getConfig().sitePrivateSelectors.myStuffMediaHost,
      )
      if (!mediaHost) return
      this.preventNativeNavigation(event)
      this.dismissActionButtonVisualState(actionButton)
      void this.openHostInNewTab(mediaHost, "media", this.preparePendingTab())
      return
    }

    if (target.closest(this.options.getConfig().sitePrivateSelectors.myStuffMediaHost)) {
      // 媒体卡本体点击交回 Gemini 原生逻辑处理
      return
    }

    const documentHost = target.closest(
      this.options.getConfig().sitePrivateSelectors.myStuffDocumentHost,
    )
    if (documentHost) {
      this.preventNativeNavigation(event)
      void this.openHostInNewTab(documentHost, "document", this.preparePendingTab())
    }
  }

  private preventNativeNavigation(event: MouseEvent): void {
    event.preventDefault()
    event.stopPropagation()
    event.stopImmediatePropagation()
  }

  private refreshForCurrentRoute(force: boolean): void {
    const active = this.isMyStuffPath()
    document.documentElement.classList.toggle(GEMINI_MYSTUFF_ACTIVE_CLASS, active)

    if (!active) {
      this.stopMediaCardWatch?.()
      this.stopMediaCardWatch = null
      return
    }

    if (!this.stopMediaCardWatch) {
      // 仅在 /mystuff 与 /library 路由下挂载 DOMToolkit.each，普通聊天页零开销
      this.stopMediaCardWatch = DOMToolkit.each(
        this.options.getConfig().sitePrivateSelectors.myStuffMediaCard,
        (element) => this.enhanceMediaCard(element),
      )
    } else {
      this.enhanceExistingMediaCards()
    }
    void this.requestSync(force, this.getKindsForCurrentPath()).catch(() => {
      // 点击时会再强制拉一次，这里静默即可
    })
  }

  private injectStyles(): void {
    if (document.getElementById(GEMINI_MYSTUFF_STYLE_ID)) return

    const privateSelectors = this.options.getConfig().sitePrivateSelectors

    const style = document.createElement("style")
    style.id = GEMINI_MYSTUFF_STYLE_ID
    style.textContent = `
      .${GEMINI_MYSTUFF_ACTIVE_CLASS} ${privateSelectors.myStuffMediaHost} ${privateSelectors.myStuffMediaCard},
      .${GEMINI_MYSTUFF_ACTIVE_CLASS} ${privateSelectors.myStuffMediaCardContainer} {
        position: relative;
      }

      .${GEMINI_MYSTUFF_ACTIVE_CLASS} .${GEMINI_MYSTUFF_OPEN_BUTTON_CLASS} {
        position: absolute;
        top: 4px;
        right: 42px;
        width: 36px;
        height: 36px;
        border: none;
        border-radius: 999px;
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 0;
        background: rgba(15, 23, 42, 0.45);
        color: #ffffff;
        box-shadow: 0 4px 14px rgba(15, 23, 42, 0.12);
        backdrop-filter: blur(6px);
        cursor: pointer;
        opacity: 0;
        pointer-events: none;
        transform: translateY(-2px);
        transition:
          opacity 0.18s ease,
          transform 0.18s ease,
          background-color 0.18s ease,
          color 0.18s ease;
        z-index: 3;
      }

      .${GEMINI_MYSTUFF_ACTIVE_CLASS} ${privateSelectors.myStuffMediaHost}:hover .${GEMINI_MYSTUFF_OPEN_BUTTON_CLASS},
      .${GEMINI_MYSTUFF_ACTIVE_CLASS} ${privateSelectors.myStuffMediaHost}:focus-within .${GEMINI_MYSTUFF_OPEN_BUTTON_CLASS},
      .${GEMINI_MYSTUFF_ACTIVE_CLASS} ${privateSelectors.myStuffMediaCard}:hover .${GEMINI_MYSTUFF_OPEN_BUTTON_CLASS},
      .${GEMINI_MYSTUFF_ACTIVE_CLASS} ${privateSelectors.myStuffMediaCard}:focus-within .${GEMINI_MYSTUFF_OPEN_BUTTON_CLASS},
      .${GEMINI_MYSTUFF_ACTIVE_CLASS} ${privateSelectors.myStuffMediaCardContainer}:hover .${GEMINI_MYSTUFF_OPEN_BUTTON_CLASS},
      .${GEMINI_MYSTUFF_ACTIVE_CLASS} ${privateSelectors.myStuffMediaCardContainer}:focus-within .${GEMINI_MYSTUFF_OPEN_BUTTON_CLASS} {
        opacity: 1;
        pointer-events: auto;
        transform: translateY(0);
      }

      .${GEMINI_MYSTUFF_ACTIVE_CLASS} .${GEMINI_MYSTUFF_OPEN_BUTTON_CLASS}:hover {
        background: rgba(15, 23, 42, 0.60);
        color: #ffffff;
      }

      .${GEMINI_MYSTUFF_ACTIVE_CLASS} .${GEMINI_MYSTUFF_OPEN_BUTTON_CLASS}[${GEMINI_MYSTUFF_OPEN_BUTTON_SUPPRESS_ATTR}="1"] {
        opacity: 0 !important;
        pointer-events: none !important;
        transform: translateY(-2px) !important;
      }

      .${GEMINI_MYSTUFF_ACTIVE_CLASS} .${GEMINI_MYSTUFF_OPEN_BUTTON_CLASS} svg {
        width: 16px;
        height: 16px;
        stroke: currentColor;
        fill: none;
        stroke-width: 2;
        stroke-linecap: round;
        stroke-linejoin: round;
      }

      body.dark-theme .${GEMINI_MYSTUFF_OPEN_BUTTON_CLASS},
      html[dark-theme] .${GEMINI_MYSTUFF_OPEN_BUTTON_CLASS},
      html.dark .${GEMINI_MYSTUFF_OPEN_BUTTON_CLASS} {
        background: rgba(15, 23, 42, 0.45);
        color: #f9fafb;
        box-shadow: 0 4px 16px rgba(0, 0, 0, 0.32);
      }

      body.dark-theme .${GEMINI_MYSTUFF_OPEN_BUTTON_CLASS}:hover,
      html[dark-theme] .${GEMINI_MYSTUFF_OPEN_BUTTON_CLASS}:hover,
      html.dark .${GEMINI_MYSTUFF_OPEN_BUTTON_CLASS}:hover {
        background: rgba(15, 23, 42, 0.60);
        color: #ffffff;
      }

    `
    document.head.appendChild(style)
  }

  private enhanceExistingMediaCards(): void {
    document
      .querySelectorAll(this.options.getConfig().sitePrivateSelectors.myStuffMediaCard)
      .forEach((element) => this.enhanceMediaCard(element))
  }

  private enhanceMediaCard(element: Element): void {
    if (!this.isMyStuffPath()) return

    const privateSelectors = this.options.getConfig().sitePrivateSelectors
    const host = element.closest(privateSelectors.myStuffMediaHost)
    const card = (
      element.matches(privateSelectors.myStuffMediaCard)
        ? element
        : element.querySelector(privateSelectors.myStuffMediaCard)
    ) as HTMLElement | null
    if (!host || !card) return

    const existingButton = card.querySelector(
      `[${GEMINI_MYSTUFF_OPEN_BUTTON_ATTR}="1"]`,
    ) as HTMLElement | null
    if (existingButton) return

    const button = document.createElement("button")
    button.type = "button"
    button.className = `${GEMINI_MYSTUFF_OPEN_BUTTON_CLASS} ophel-tooltip-trigger`
    button.setAttribute(GEMINI_MYSTUFF_OPEN_BUTTON_ATTR, "1")
    button.setAttribute("aria-label", this.getOpenInNewTabLabel())
    button.appendChild(createOpenInNewTabIcon())

    card.appendChild(button)
    this.tooltipBindings.set(
      button,
      bindDomTooltip(button, {
        getContent: () => this.getOpenInNewTabLabel(),
        delay: GEMINI_MYSTUFF_TOOLTIP_DELAY_MS,
        maxWidth: 260,
        preferredPlacement: "top",
      }),
    )
  }

  private isMyStuffPath(): boolean {
    const path = this.getNormalizedPath()
    return (
      path === "/mystuff" ||
      path === "/mystuff/" ||
      path.startsWith("/mystuff/") ||
      path === "/library" ||
      path === "/library/" ||
      path.startsWith("/library/")
    )
  }

  private getKindsForCurrentPath(): GeminiMyStuffKind[] {
    const path = this.getNormalizedPath()
    if (path.startsWith("/mystuff/documents") || path.startsWith("/library/documents")) {
      return ["document"]
    }
    return ["media", "document"]
  }

  private getNormalizedPath(): string {
    return window.location.pathname.replace(/^\/u\/\d+/, "")
  }

  private handleCachePayload(payload: GeminiMyStuffCachePayload | undefined): void {
    if (!payload || !Array.isArray(payload.items) || !Array.isArray(payload.kinds)) return

    this.replaceRecords(payload.kinds, payload.items)

    const pending = payload.requestId ? this.pendingRequests.get(payload.requestId) : null
    if (!pending || !payload.requestId) return

    clearTimeout(pending.timeoutId)
    this.pendingRequests.delete(payload.requestId)
    pending.resolve(payload)
  }

  private replaceRecords(kinds: GeminiMyStuffKind[], items: GeminiMyStuffRecord[]): void {
    for (const kind of kinds) {
      this.recordsByKind[kind].clear()
      items
        .filter((item) => item.kind === kind)
        .forEach((item) => this.recordsByKind[kind].set(this.getRecordKey(item), item))
    }

    this.rebuildIndexes()
  }

  private rebuildIndexes(): void {
    this.mediaByTimestamp.clear()
    this.mediaByThumbnail.clear()
    this.documentByTimestamp.clear()
    this.documentByTitle.clear()

    this.recordsByKind.media.forEach((record) => {
      this.pushIndex(this.mediaByTimestamp, record.timestamp, record)
      const thumbnailKey = this.normalizeThumbnailUrl(record.thumbnailUrl)
      if (thumbnailKey) {
        this.pushIndex(this.mediaByThumbnail, thumbnailKey, record)
      }
    })

    this.recordsByKind.document.forEach((record) => {
      this.pushIndex(this.documentByTimestamp, record.timestamp, record)
      const titleKey = this.normalizeTitle(record.title)
      if (titleKey) {
        this.pushIndex(this.documentByTitle, titleKey, record)
      }
    })
  }

  private pushIndex<Key extends string | number>(
    index: Map<Key, GeminiMyStuffRecord[]>,
    key: Key | null | undefined,
    record: GeminiMyStuffRecord,
  ): void {
    if (key === null || key === undefined || key === "" || key === 0) return
    const current = index.get(key) || []
    current.push(record)
    index.set(key, current)
  }

  private async requestSync(
    force: boolean,
    kinds: GeminiMyStuffKind[],
  ): Promise<GeminiMyStuffCachePayload> {
    const requestId = `ophel-mystuff-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`

    const payload = {
      requestId,
      force,
      kinds,
    }

    const requestPromise = new Promise<GeminiMyStuffCachePayload>((resolve, reject) => {
      const timeoutId = setTimeout(() => {
        this.pendingRequests.delete(requestId)
        reject(new Error("mystuff-sync-timeout"))
      }, GEMINI_MYSTUFF_SYNC_TIMEOUT_MS)

      this.pendingRequests.set(requestId, {
        resolve,
        reject,
        timeoutId,
      })
    })

    window.postMessage(
      {
        type: EVENT_GEMINI_MYSTUFF_SYNC_REQUEST,
        payload,
      },
      "*",
    )

    return requestPromise
  }

  private preparePendingTab(): Window | null {
    if (platform.type !== "userscript") {
      return null
    }

    return window.open("about:blank", "_blank")
  }

  private async openHostInNewTab(
    host: Element,
    kind: GeminiMyStuffKind,
    pendingTab: Window | null,
  ): Promise<void> {
    const record = await this.resolveRecord(host, kind)
    if (!record) {
      if (pendingTab && !pendingTab.closed) {
        pendingTab.close()
      }
      console.warn("[GeminiAdapter][MyStuff] record not found for host", {
        kind,
        locator: this.extractLocator(host, kind),
      })
      showToast(t("geminiMystuffLocateFailed"), 2500)
      return
    }

    const targetUrl = this.buildRecordUrl(record)
    if (pendingTab && !pendingTab.closed) {
      pendingTab.location.href = targetUrl
      return
    }

    platform.openTab(targetUrl)
  }

  private async resolveRecord(
    host: Element,
    kind: GeminiMyStuffKind,
  ): Promise<GeminiMyStuffRecord | null> {
    const locator = this.extractLocator(host, kind)
    let record = this.findRecord(locator)
    if (record) return record

    try {
      await this.requestSync(true, [kind])
    } catch (error) {
      console.warn("[GeminiAdapter][MyStuff] sync failed before open", {
        kind,
        error,
      })
    }

    record = this.findRecord(locator)
    return record
  }

  private extractLocator(host: Element, kind: GeminiMyStuffKind): GeminiMyStuffLocator {
    const privateSelectors = this.options.getConfig().sitePrivateSelectors
    const jslogHost =
      (host.closest(privateSelectors.myStuffJslogHost) as HTMLElement | null) ||
      (host.querySelector(privateSelectors.myStuffJslogHost) as HTMLElement | null)
    const jslog = jslogHost?.getAttribute("jslog") || ""
    const jslogMeta = this.extractJslogMeta(jslog)

    return {
      kind,
      status: jslogMeta?.status,
      timestamp: jslogMeta?.timestamp,
      timestampNano: jslogMeta?.timestampNano,
      title: kind === "document" ? this.extractTitle(host) : undefined,
      thumbnailUrl: kind === "media" ? this.extractThumbnailUrl(host) : undefined,
    }
  }

  private extractJslogMeta(
    jslog: string,
  ): { status?: number; timestamp?: number; timestampNano?: number } | null {
    if (!jslog) return null

    const matches = Array.from(jslog.matchAll(/\[(\d+),\[(\d+)(?:,(\d+))?\]\]/g))
    const lastMatch = matches[matches.length - 1]
    if (!lastMatch) return null

    return {
      status: Number(lastMatch[1]),
      timestamp: Number(lastMatch[2]),
      timestampNano: lastMatch[3] ? Number(lastMatch[3]) : undefined,
    }
  }

  private extractTitle(host: Element): string {
    const titleElement = host.querySelector(
      this.options.getConfig().sitePrivateSelectors.myStuffTitle,
    )
    return titleElement?.textContent?.trim() || ""
  }

  private extractThumbnailUrl(host: Element): string {
    const image = host.querySelector(this.options.getConfig().sitePrivateSelectors.myStuffThumbnail)
    if (!(image instanceof HTMLImageElement)) return ""
    return this.normalizeThumbnailUrl(image.currentSrc || image.src || "")
  }

  private normalizeTitle(value?: string): string {
    return (value || "").trim().replace(/\s+/g, " ").toLowerCase()
  }

  private normalizeThumbnailUrl(value?: string): string {
    if (!value) return ""

    let normalized = value
    try {
      normalized = new URL(value, window.location.href).toString()
    } catch {
      normalized = value
    }

    if (!GEMINI_GOOGLEUSERCONTENT_HOST_REGEX.test(normalized)) {
      return normalized
    }

    return normalized.replace(/=[^/?#]+$/, "")
  }

  private findRecord(locator: GeminiMyStuffLocator): GeminiMyStuffRecord | null {
    if (locator.kind === "media") {
      return this.findMediaRecord(locator)
    }
    return this.findDocumentRecord(locator)
  }

  private findMediaRecord(locator: GeminiMyStuffLocator): GeminiMyStuffRecord | null {
    const candidates = new Map<string, GeminiMyStuffRecord>()
    const thumbnailKey = this.normalizeThumbnailUrl(locator.thumbnailUrl)

    if (thumbnailKey) {
      for (const record of this.mediaByThumbnail.get(thumbnailKey) || []) {
        candidates.set(this.getRecordKey(record), record)
      }
    }

    if (locator.timestamp) {
      for (const record of this.mediaByTimestamp.get(locator.timestamp) || []) {
        candidates.set(this.getRecordKey(record), record)
      }
    }

    return this.pickBestRecord(Array.from(candidates.values()), locator)
  }

  private findDocumentRecord(locator: GeminiMyStuffLocator): GeminiMyStuffRecord | null {
    const candidates = new Map<string, GeminiMyStuffRecord>()
    const titleKey = this.normalizeTitle(locator.title)

    if (locator.timestamp) {
      for (const record of this.documentByTimestamp.get(locator.timestamp) || []) {
        candidates.set(this.getRecordKey(record), record)
      }
    }

    if (titleKey) {
      for (const record of this.documentByTitle.get(titleKey) || []) {
        candidates.set(this.getRecordKey(record), record)
      }
    }

    return this.pickBestRecord(Array.from(candidates.values()), locator)
  }

  private pickBestRecord(
    candidates: GeminiMyStuffRecord[],
    locator: GeminiMyStuffLocator,
  ): GeminiMyStuffRecord | null {
    if (candidates.length === 0) return null

    const thumbnailKey = this.normalizeThumbnailUrl(locator.thumbnailUrl)
    const titleKey = this.normalizeTitle(locator.title)

    const scored = candidates
      .map((record) => {
        let score = 0

        if (locator.status !== undefined && record.status === locator.status) {
          score += 20
        }

        if (locator.timestamp !== undefined && record.timestamp === locator.timestamp) {
          score += 80
        }

        if (thumbnailKey && this.normalizeThumbnailUrl(record.thumbnailUrl) === thumbnailKey) {
          score += 200
        }

        if (titleKey && this.normalizeTitle(record.title) === titleKey) {
          score += 120
        }

        if (locator.timestampNano !== undefined) {
          score -= Math.min(
            Math.abs((record.timestampNano || 0) - locator.timestampNano) / 1_000_000,
            20,
          )
        }

        return { record, score }
      })
      .sort((left, right) => right.score - left.score)

    return scored[0]?.record || null
  }

  private buildRecordUrl(record: GeminiMyStuffRecord): string {
    const conversationId = record.conversationId.replace(/^c_/, "")
    const responseId = record.responseId.replace(/^r_/, "")
    const targetUrl = new URL(
      `${window.location.origin}${this.options.getUserPathPrefix()}/app/${conversationId}`,
    )
    targetUrl.searchParams.set(SKIP_READING_HISTORY_RESTORE_PARAM, "1")
    targetUrl.hash = responseId
    return targetUrl.toString()
  }

  private getRecordKey(record: Pick<GeminiMyStuffRecord, "conversationId" | "responseId">): string {
    return `${record.conversationId}:${record.responseId}`
  }

  private getOpenInNewTabLabel(): string {
    return t("geminiMystuffOpenInNewTab")
  }

  private dismissActionButtonVisualState(button: HTMLElement): void {
    this.tooltipBindings.get(button)?.hide()
    button.blur()
    button.setAttribute(GEMINI_MYSTUFF_OPEN_BUTTON_SUPPRESS_ATTR, "1")

    const release = () => {
      button.removeAttribute(GEMINI_MYSTUFF_OPEN_BUTTON_SUPPRESS_ATTR)
      window.removeEventListener("pointermove", release, true)
      window.removeEventListener("pointerdown", release, true)
      window.removeEventListener("keydown", release, true)
      window.removeEventListener("wheel", release, true)
      window.removeEventListener("touchstart", release, true)
      button.removeEventListener("focus", release, true)
    }

    window.addEventListener("pointermove", release, true)
    window.addEventListener("pointerdown", release, true)
    window.addEventListener("keydown", release, true)
    window.addEventListener("wheel", release, true)
    window.addEventListener("touchstart", release, true)
    button.addEventListener("focus", release, true)
  }
}

interface GeminiOutlineWordCountCacheEntry {
  signature: string
  count: number
}

const GEMINI_DEFAULT_DEEP_RESEARCH_PANEL_SELECTOR =
  GEMINI_CONFIG.sitePrivateSelectors.deepResearchPanel
const GEMINI_DEFAULT_CANVAS_PANEL_SELECTOR = [
  GEMINI_CONFIG.sitePrivateSelectors.canvasCodePanel,
  GEMINI_CONFIG.sitePrivateSelectors.canvasDocumentPanel,
].join(", ")
const GEMINI_PANEL_DISCOVERY_THROTTLE_MS = 200
const GEMINI_TEXT_BLOCK_TAGS = new Set([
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

export class GeminiAdapter extends SiteAdapter {
  protected config: GeminiSiteConfig = GEMINI_CONFIG
  private editorOperationId = 0
  private cachedAccountEmail: string | null = null
  private accountEmailLastDetectAt = 0
  private myStuffEnhancer: GeminiMyStuffEnhancer | null = null
  private deepResearchPanelWatchStop: (() => void) | null = null
  private deepResearchPanelObservers = new WeakMap<Element, () => void>()
  private deepResearchPanelTooltipBindings = new WeakMap<HTMLElement, DomTooltipBinding>()
  private canvasPanelWatchStop: (() => void) | null = null
  private canvasPanelObservers = new WeakMap<Element, () => void>()
  private canvasPanelTooltipBindings = new WeakMap<HTMLElement, DomTooltipBinding>()
  private panelActionsObserver: MutationObserver | null = null
  private panelActionsScanTimer: number | null = null
  private panelActionsScanPending = false
  private deepResearchPanelDiscoveryEnabled = false
  private canvasPanelDiscoveryEnabled = false
  private exportOpenedCanvasPanels = new Set<HTMLElement>()
  private outlineWordCountCache = new WeakMap<Element, GeminiOutlineWordCountCacheEntry>()
  private deepResearchDocumentContentIds = new WeakMap<Element, string>()
  private deepResearchDocumentContentDirtyRoots = new WeakSet<Element>()
  private observedDeepResearchDocumentRoots: Element[] = []
  private deepResearchDocumentContentObserver: MutationObserver | null = null

  private getUserPathPrefix(): string {
    // Gemini 多账号路径格式：/u/2/app/...
    const match = window.location.pathname.match(/^\/u\/(\d+)(?:\/|$)/)
    // - 若当前 URL 本身没有 /u/ 前缀：保持空前缀（生成 /app/...）
    // - 若带 /u/n ：使用 /u/n
    if (!match) return ""
    const idx = match[1]
    return `/u/${idx}`
  }

  getCurrentCid(): string {
    // 新逻辑：优先使用当前 Google 账号邮箱作为稳定标识（跨浏览器一致）
    const accountEmail = this.getCurrentAccountEmail()
    if (accountEmail) return accountEmail

    // 兼容兜底：若暂时无法提取邮箱，回退到旧版 /u/<n> 索引
    const match = window.location.pathname.match(/^\/u\/(\d+)(?:\/|$)/)
    return match ? match[1] : "0"
  }

  getConversationSyncContext(): string {
    return JSON.stringify([this.getSiteInstanceKey(), this.getUserPathPrefix()])
  }

  private getCurrentAccountEmail(): string | null {
    const now = Date.now()
    // 缓存命中（含空值）时短暂复用，减少频繁 DOM 扫描
    if (now - this.accountEmailLastDetectAt < 2000) {
      return this.cachedAccountEmail
    }
    this.accountEmailLastDetectAt = now

    const attrs = ["aria-label", "title", "data-email", "data-identifier"] as const
    const selectors = this.config.sitePrivateSelectors.accountIdentity

    const nodes = new Set<Element>()
    selectors.forEach((selector) => {
      document.querySelectorAll(selector).forEach((el) => nodes.add(el))
    })

    for (const node of nodes) {
      for (const attr of attrs) {
        const value = node.getAttribute(attr)
        const email = this.extractEmailFromAttr(attr, value)
        if (email) {
          this.cachedAccountEmail = email
          return email
        }
      }
    }

    return this.cachedAccountEmail
  }

  private ensureGeminiPanelDiscoveryObserver(): void {
    if (this.panelActionsObserver) return
    const root = document.body || document.documentElement
    if (!root) return

    // 使用共享节流观察器 + O(1) 实时 HTMLCollection 检查，避免流式输出期间
    // 每插入一个 DOM 节点就通过 SharedObserverManager 对整棵子树执行含 :has() 的 matches/querySelectorAll。
    this.panelActionsObserver = new MutationObserver(() => {
      this.scheduleGeminiPanelScan()
    })
    this.panelActionsObserver.observe(root, { childList: true, subtree: true })
  }

  private maybeStopGeminiPanelDiscoveryObserver(): void {
    if (this.deepResearchPanelDiscoveryEnabled || this.canvasPanelDiscoveryEnabled) return
    this.panelActionsObserver?.disconnect()
    this.panelActionsObserver = null
    if (this.panelActionsScanTimer !== null) {
      window.clearTimeout(this.panelActionsScanTimer)
      this.panelActionsScanTimer = null
    }
    this.panelActionsScanPending = false
  }

  private scheduleGeminiPanelScan(): void {
    if (this.panelActionsScanTimer !== null) {
      this.panelActionsScanPending = true
      return
    }
    this.panelActionsScanTimer = window.setTimeout(() => {
      this.panelActionsScanTimer = null
      this.scanGeminiPanels()
      if (this.panelActionsScanPending) {
        this.panelActionsScanPending = false
        this.scheduleGeminiPanelScan()
      }
    }, GEMINI_PANEL_DISCOVERY_THROTTLE_MS)
  }

  private scanGeminiPanels(): void {
    if (this.deepResearchPanelDiscoveryEnabled) {
      this.scanDeepResearchPanels()
    }
    if (this.canvasPanelDiscoveryEnabled) {
      this.scanGeminiCanvasPanels()
    }
  }

  private scanDeepResearchPanels(): void {
    const selector = this.config.sitePrivateSelectors.deepResearchPanel
    if (selector === GEMINI_DEFAULT_DEEP_RESEARCH_PANEL_SELECTOR) {
      const candidates = document.getElementsByTagName("deep-research-immersive-panel")
      if (candidates.length === 0) return
      for (let i = 0; i < candidates.length; i++) {
        const panel = candidates[i]
        if (!this.deepResearchPanelObservers.has(panel) && panel.matches(selector)) {
          this.watchDeepResearchPanel(panel)
        }
      }
      return
    }

    document.querySelectorAll(selector).forEach((panel) => {
      if (!this.deepResearchPanelObservers.has(panel)) {
        this.watchDeepResearchPanel(panel)
      }
    })
  }

  private scanGeminiCanvasPanels(): void {
    const selector = this.getGeminiCanvasPanelSelector()
    if (selector === GEMINI_DEFAULT_CANVAS_PANEL_SELECTOR) {
      const inlinePreviews = document.getElementsByTagName("inline-preview")
      const inlineContainers = document.getElementsByClassName("inline-preview-container")
      const codePanels = document.getElementsByTagName("code-immersive-panel")
      const extendedPanels = document.getElementsByTagName("extended-response-panel")
      if (
        inlinePreviews.length === 0 &&
        inlineContainers.length === 0 &&
        codePanels.length === 0 &&
        extendedPanels.length === 0
      ) {
        return
      }

      const collections = [inlinePreviews, inlineContainers, codePanels, extendedPanels]
      for (const collection of collections) {
        for (let i = 0; i < collection.length; i++) {
          const panel = collection[i]
          if (!this.canvasPanelObservers.has(panel) && panel.matches(selector)) {
            this.watchGeminiCanvasPanel(panel)
          }
        }
      }
      return
    }

    document.querySelectorAll(selector).forEach((panel) => {
      if (!this.canvasPanelObservers.has(panel)) {
        this.watchGeminiCanvasPanel(panel)
      }
    })
  }

  private startDeepResearchPanelActions(): void {
    if (this.deepResearchPanelWatchStop) return

    this.injectGeminiPanelMarkdownActionStyles()
    this.deepResearchPanelDiscoveryEnabled = true
    this.ensureGeminiPanelDiscoveryObserver()
    this.scanDeepResearchPanels()
    this.deepResearchPanelWatchStop = () => {
      this.deepResearchPanelDiscoveryEnabled = false
      this.deepResearchPanelWatchStop = null
      this.maybeStopGeminiPanelDiscoveryObserver()
    }
  }

  private startGeminiCanvasPanelActions(): void {
    if (this.canvasPanelWatchStop) return

    this.injectGeminiPanelMarkdownActionStyles()
    this.canvasPanelDiscoveryEnabled = true
    this.ensureGeminiPanelDiscoveryObserver()
    this.scanGeminiCanvasPanels()
    this.canvasPanelWatchStop = () => {
      this.canvasPanelDiscoveryEnabled = false
      this.canvasPanelWatchStop = null
      this.maybeStopGeminiPanelDiscoveryObserver()
    }
  }

  private watchDeepResearchPanel(panel: Element): void {
    this.syncDeepResearchPanelActions(panel)
    if (this.deepResearchPanelObservers.has(panel)) return

    let stop: (() => void) | null = null
    stop = DOMToolkit.watch(
      panel,
      () => {
        if (!panel.isConnected) {
          stop?.()
          this.deepResearchPanelObservers.delete(panel)
          return
        }
        this.syncDeepResearchPanelActions(panel)
      },
      {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["aria-busy"],
        debounce: 100,
      },
    )
    this.deepResearchPanelObservers.set(panel, stop)
  }

  private watchGeminiCanvasPanel(panel: Element): void {
    this.syncGeminiCanvasPanelActions(panel)
    if (this.canvasPanelObservers.has(panel)) return

    let stop: (() => void) | null = null
    stop = DOMToolkit.watch(
      panel,
      () => {
        if (!panel.isConnected) {
          stop?.()
          this.canvasPanelObservers.delete(panel)
          return
        }
        this.syncGeminiCanvasPanelActions(panel)
      },
      {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["class", "aria-checked", "data-mode-id"],
        debounce: 100,
      },
    )
    this.canvasPanelObservers.set(panel, stop)
  }

  private injectGeminiPanelMarkdownActionStyles(): void {
    DOMToolkit.css(
      `
        .${GEMINI_PANEL_MARKDOWN_ACTIONS_CLASS} {
          display: inline-flex;
          align-items: center;
          gap: 2px;
          margin-inline-end: 4px;
        }

        .${GEMINI_PANEL_MARKDOWN_ACTION_CLASS} {
          width: 40px;
          height: 40px;
          border: 0;
          border-radius: 999px;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          padding: 0;
          background: transparent;
          color: var(--bard-color-on-surface-variant, #5f6368);
          cursor: pointer;
          transition:
            background-color 0.16s ease,
            color 0.16s ease,
            opacity 0.16s ease;
        }

        .${GEMINI_PANEL_MARKDOWN_ACTION_CLASS}:hover:not(:disabled),
        .${GEMINI_PANEL_MARKDOWN_ACTION_CLASS}:focus-visible:not(:disabled) {
          background: rgba(60, 64, 67, 0.08);
          color: var(--bard-color-on-surface, #202124);
          outline: none;
        }

        .${GEMINI_PANEL_MARKDOWN_ACTION_CLASS}:disabled {
          cursor: default;
          opacity: 0.38;
        }

        .${GEMINI_PANEL_MARKDOWN_ACTION_CLASS} svg {
          width: 18px;
          height: 18px;
          stroke: currentColor;
        }

        body.dark-theme .${GEMINI_PANEL_MARKDOWN_ACTION_CLASS},
        html.dark .${GEMINI_PANEL_MARKDOWN_ACTION_CLASS},
        html[dark-theme] .${GEMINI_PANEL_MARKDOWN_ACTION_CLASS} {
          color: rgba(232, 234, 237, 0.86);
        }

        body.dark-theme .${GEMINI_PANEL_MARKDOWN_ACTION_CLASS}:hover:not(:disabled),
        body.dark-theme .${GEMINI_PANEL_MARKDOWN_ACTION_CLASS}:focus-visible:not(:disabled),
        html.dark .${GEMINI_PANEL_MARKDOWN_ACTION_CLASS}:hover:not(:disabled),
        html.dark .${GEMINI_PANEL_MARKDOWN_ACTION_CLASS}:focus-visible:not(:disabled),
        html[dark-theme] .${GEMINI_PANEL_MARKDOWN_ACTION_CLASS}:hover:not(:disabled),
        html[dark-theme] .${GEMINI_PANEL_MARKDOWN_ACTION_CLASS}:focus-visible:not(:disabled) {
          background: rgba(232, 234, 237, 0.12);
          color: #ffffff;
        }
      `,
      GEMINI_PANEL_MARKDOWN_ACTIONS_STYLE_ID,
    )
  }

  private syncDeepResearchPanelActions(panel: Element): void {
    const privateSelectors = this.config.sitePrivateSelectors
    const markdown = this.getDeepResearchPanelMarkdownElement(panel)
    const toolbarActions = panel.querySelector(privateSelectors.panelToolbarActions)
    if (!(toolbarActions instanceof HTMLElement) || !markdown) {
      this.removeDeepResearchPanelActions(panel)
      return
    }

    const existing = panel.querySelector(
      `[${GEMINI_DEEP_RESEARCH_PANEL_ACTIONS_ATTR}="1"]`,
    ) as HTMLElement | null
    if (existing) {
      this.updateDeepResearchPanelActionDisabledState(panel)
      return
    }

    const actions = this.createDeepResearchPanelActions(panel)
    const exportButton = toolbarActions.querySelector(
      privateSelectors.deepResearchPanelExportButton,
    )
    if (exportButton?.parentElement === toolbarActions) {
      toolbarActions.insertBefore(actions, exportButton)
    } else {
      toolbarActions.prepend(actions)
    }

    this.updateDeepResearchPanelActionDisabledState(panel)
  }

  private syncGeminiCanvasPanelActions(panel: Element): void {
    const privateSelectors = this.config.sitePrivateSelectors
    const toolbarActions = panel.querySelector(privateSelectors.panelToolbarActions)
    if (
      !(toolbarActions instanceof HTMLElement) ||
      !this.hasGeminiCanvasPanelExportSurface(panel)
    ) {
      this.removeGeminiCanvasPanelActions(panel)
      return
    }

    const existing = panel.querySelector(
      `[${GEMINI_CANVAS_PANEL_ACTIONS_ATTR}="1"]`,
    ) as HTMLElement | null
    if (existing) {
      this.updateGeminiCanvasPanelActionDisabledState(panel)
      return
    }

    const actions = this.createGeminiCanvasPanelActions(panel)
    const downloadButton = toolbarActions.querySelector(privateSelectors.canvasPanelDownloadButton)
    if (downloadButton?.parentElement === toolbarActions) {
      toolbarActions.insertBefore(actions, downloadButton)
    } else {
      toolbarActions.prepend(actions)
    }

    this.updateGeminiCanvasPanelActionDisabledState(panel)
  }

  private removeDeepResearchPanelActions(panel: Element): void {
    panel.querySelectorAll(`[${GEMINI_DEEP_RESEARCH_PANEL_ACTIONS_ATTR}="1"]`).forEach((node) => {
      node.querySelectorAll(`.${GEMINI_PANEL_MARKDOWN_ACTION_CLASS}`).forEach((button) => {
        if (button instanceof HTMLElement) {
          this.deepResearchPanelTooltipBindings.get(button)?.destroy()
        }
      })
      node.remove()
    })
  }

  private removeGeminiCanvasPanelActions(panel: Element): void {
    panel.querySelectorAll(`[${GEMINI_CANVAS_PANEL_ACTIONS_ATTR}="1"]`).forEach((node) => {
      node.querySelectorAll(`.${GEMINI_PANEL_MARKDOWN_ACTION_CLASS}`).forEach((button) => {
        if (button instanceof HTMLElement) {
          this.canvasPanelTooltipBindings.get(button)?.destroy()
        }
      })
      node.remove()
    })
  }

  private createDeepResearchPanelActions(panel: Element): HTMLElement {
    const actions = document.createElement("div")
    actions.className = GEMINI_PANEL_MARKDOWN_ACTIONS_CLASS
    actions.setAttribute(GEMINI_DEEP_RESEARCH_PANEL_ACTIONS_ATTR, "1")

    const copyButton = this.createGeminiPanelMarkdownActionButton(
      "copy",
      this.deepResearchPanelTooltipBindings,
    )
    const downloadButton = this.createGeminiPanelMarkdownActionButton(
      "download",
      this.deepResearchPanelTooltipBindings,
    )

    copyButton.addEventListener("click", (event) => {
      event.preventDefault()
      event.stopPropagation()
      void this.copyDeepResearchPanelMarkdown(panel, copyButton)
    })

    downloadButton.addEventListener("click", (event) => {
      event.preventDefault()
      event.stopPropagation()
      void this.downloadDeepResearchPanelMarkdown(panel)
    })

    actions.append(copyButton, downloadButton)
    return actions
  }

  private createGeminiCanvasPanelActions(panel: Element): HTMLElement {
    const actions = document.createElement("div")
    actions.className = GEMINI_PANEL_MARKDOWN_ACTIONS_CLASS
    actions.setAttribute(GEMINI_CANVAS_PANEL_ACTIONS_ATTR, "1")

    const copyButton = this.createGeminiPanelMarkdownActionButton(
      "copy",
      this.canvasPanelTooltipBindings,
    )
    const downloadButton = this.createGeminiPanelMarkdownActionButton(
      "download",
      this.canvasPanelTooltipBindings,
    )

    copyButton.addEventListener("click", (event) => {
      event.preventDefault()
      event.stopPropagation()
      void this.copyGeminiCanvasPanelMarkdown(panel, copyButton)
    })

    downloadButton.addEventListener("click", (event) => {
      event.preventDefault()
      event.stopPropagation()
      void this.downloadGeminiCanvasPanelMarkdown(panel)
    })

    actions.append(copyButton, downloadButton)
    return actions
  }

  private createGeminiPanelMarkdownActionButton(
    action: "copy" | "download",
    tooltipBindings: WeakMap<HTMLElement, DomTooltipBinding>,
  ): HTMLButtonElement {
    const button = document.createElement("button")
    button.type = "button"
    button.className = GEMINI_PANEL_MARKDOWN_ACTION_CLASS
    button.setAttribute("aria-label", this.getGeminiPanelMarkdownActionLabel(action))
    button.appendChild(
      action === "copy"
        ? createCopyIcon({ size: 18 })
        : this.createGeminiPanelMarkdownDownloadIcon(),
    )

    const binding = bindDomTooltip(button, {
      getContent: () => this.getGeminiPanelMarkdownActionLabel(action),
      preferredPlacement: "bottom",
    })
    tooltipBindings.set(button, binding)

    return button
  }

  private createGeminiPanelMarkdownDownloadIcon(): SVGSVGElement {
    const svg = createSVGElement("svg", {
      xmlns: "http://www.w3.org/2000/svg",
      width: "18",
      height: "18",
      viewBox: "0 0 24 24",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": "2",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
    }) as SVGSVGElement

    ;[DOWNLOAD_ICON_ARROW_PATH, DOWNLOAD_ICON_CHEVRON_PATH, DOWNLOAD_ICON_TRAY_PATH].forEach(
      (path) => {
        svg.appendChild(createSVGElement("path", { d: path }))
      },
    )

    return svg
  }

  private getGeminiPanelMarkdownActionLabel(action: "copy" | "download"): string {
    if (action === "copy") {
      return t("exportToClipboard")
    }
    return `${t("webdavDownloadBtn")} ${t("exportToMarkdown")}`
  }

  private updateDeepResearchPanelActionDisabledState(panel: Element): void {
    const hasContent = this.hasDeepResearchPanelContent(panel)
    panel.querySelectorAll(`.${GEMINI_PANEL_MARKDOWN_ACTION_CLASS}`).forEach((button) => {
      if (button instanceof HTMLButtonElement) {
        button.disabled = !hasContent
      }
    })
  }

  private updateGeminiCanvasPanelActionDisabledState(panel: Element): void {
    const hasContent = this.hasGeminiCanvasPanelExportSurface(panel)
    panel.querySelectorAll(`.${GEMINI_PANEL_MARKDOWN_ACTION_CLASS}`).forEach((button) => {
      if (button instanceof HTMLButtonElement) {
        button.disabled = !hasContent
      }
    })
  }

  private async copyDeepResearchPanelMarkdown(panel: Element, button: HTMLElement): Promise<void> {
    const content = this.getDeepResearchPanelMarkdown(panel)
    if (!content) {
      showToast(t("exportNoContent"))
      return
    }

    const copied = await copyToClipboard(content)
    if (!copied) {
      showToast(t("copyFailed"))
      return
    }

    showCopySuccess(button, { size: 18 })
    showToast(t("copySuccess"))
  }

  private async downloadDeepResearchPanelMarkdown(panel: Element): Promise<void> {
    const content = this.getDeepResearchPanelMarkdown(panel)
    if (!content) {
      showToast(t("exportNoContent"))
      return
    }

    const downloaded = await downloadFile(
      ensureUtf8Bom(content),
      buildMarkdownFilename(
        this.getDeepResearchPanelTitle(panel) ||
          extractMarkdownTitle(content, "deep-research-report"),
        "deep-research-report",
      ),
      "text/markdown;charset=utf-8",
    )
    if (downloaded) {
      showToast(t("exportSuccess"))
    }
  }

  private async copyGeminiCanvasPanelMarkdown(panel: Element, button: HTMLElement): Promise<void> {
    const content = await this.getGeminiCanvasPanelMarkdown(panel)
    if (!content) {
      showToast(t("exportNoContent"))
      return
    }

    const copied = await copyToClipboard(content)
    if (!copied) {
      showToast(t("copyFailed"))
      return
    }

    showCopySuccess(button, { size: 18 })
    showToast(t("copySuccess"))
  }

  private async downloadGeminiCanvasPanelMarkdown(panel: Element): Promise<void> {
    const content = await this.getGeminiCanvasPanelMarkdown(panel)
    if (!content) {
      showToast(t("exportNoContent"))
      return
    }

    const downloaded = await downloadFile(
      ensureUtf8Bom(content),
      buildMarkdownFilename(
        this.getGeminiCanvasPanelTitle(panel) || extractMarkdownTitle(content, "gemini-canvas"),
        "gemini-canvas",
      ),
      "text/markdown;charset=utf-8",
    )
    if (downloaded) {
      showToast(t("exportSuccess"))
    }
  }

  private getDeepResearchPanelMarkdown(panel: Element): string {
    const markdown = this.getDeepResearchPanelMarkdownElement(panel)
    if (!markdown) return ""
    const target =
      markdown.closest("structured-content-container") ||
      markdown.querySelector("structured-content-container") ||
      panel.querySelector("structured-content-container") ||
      markdown
    return this.extractAssistantResponseTextWithAssets(target).trim()
  }

  private async getGeminiCanvasPanelMarkdown(panel: Element): Promise<string> {
    return (
      await this.extractGeminiCanvasArtifactMarkdown(
        panel,
        this.getGeminiCanvasPanelTitle(panel) || "Gemini Canvas",
      )
    ).trim()
  }

  private hasDeepResearchPanelContent(panel: Element): boolean {
    const markdown = this.getDeepResearchPanelMarkdownElement(panel)
    return Boolean(markdown?.textContent?.trim())
  }

  private hasGeminiCanvasPanelExportSurface(panel: Element): boolean {
    return (
      this.getGeminiCanvasDocumentMarkdownElement(panel) !== null ||
      this.findGeminiCanvasCodeBlock(panel) !== null ||
      panel.querySelector(this.config.sitePrivateSelectors.canvasCodeEditor) !== null ||
      this.findGeminiCanvasCodeTab(panel) !== null
    )
  }

  private getDeepResearchPanelMarkdownElement(panel: Element): Element | null {
    const privateSelectors = this.config.sitePrivateSelectors
    const candidates = Array.from(
      panel.querySelectorAll(privateSelectors.deepResearchPanelMarkdown.join(", ")),
    )
    return (
      candidates.find((candidate) => candidate.closest(privateSelectors.panelThinking) === null) ||
      panel.querySelector("structured-content-container") ||
      null
    )
  }

  private getDeepResearchPanelTitle(panel: Element): string | null {
    const toolbarTitle = this.getNormalizedText(
      panel.querySelector(this.config.sitePrivateSelectors.panelToolbarTitle),
    )
    if (toolbarTitle) return toolbarTitle

    const heading = this.getNormalizedText(
      this.getDeepResearchPanelMarkdownElement(panel)?.querySelector("h1"),
    )
    return heading || null
  }

  private getGeminiCanvasPanelTitle(panel: Element): string | null {
    const title = this.getNormalizedText(
      panel.querySelector(this.config.sitePrivateSelectors.canvasPanelTitle),
    )
    return title || null
  }

  private getGeminiCanvasPanelSelector(): string {
    const privateSelectors = this.config.sitePrivateSelectors
    return [privateSelectors.canvasCodePanel, privateSelectors.canvasDocumentPanel].join(", ")
  }

  private extractEmailFromAttr(
    attr: "aria-label" | "title" | "data-email" | "data-identifier",
    value: string | null | undefined,
  ): string | null {
    if (!value) return null

    if (attr === "data-email" || attr === "data-identifier") {
      return this.extractEmail(value)
    }

    // aria/title 可能来自普通内容，限定为账号语义后再提取邮箱，避免误识别正文邮箱
    if (!GEMINI_ACCOUNT_HINT_REGEX.test(value)) return null
    return this.extractEmail(value)
  }

  private extractEmail(value: string | null | undefined): string | null {
    if (!value) return null
    const match = value.match(GEMINI_EMAIL_REGEX)
    if (!match) return null
    return match[1].toLowerCase()
  }

  match(): boolean {
    return (
      window.location.hostname.includes("gemini.google") &&
      !window.location.hostname.includes("business.gemini.google")
    )
  }

  getSiteId(): string {
    return SITE_IDS.GEMINI
  }

  getName(): string {
    return "Gemini"
  }

  getBuiltinConfig(): GeminiSiteConfig {
    return GEMINI_CONFIG
  }

  getBuiltinConfigVersion(): number {
    return GEMINI_CONFIG_VERSION
  }

  applyMergedConfig(config: BuiltinSiteConfig): void {
    this.config = config as GeminiSiteConfig
  }

  getThemeColors(): { primary: string; secondary: string } {
    return { primary: "#4285f4", secondary: "#34a853" }
  }

  getNativeThemeCss(): string | null {
    return geminiNativeThemeCss
  }

  getQuickQuoteSupportMode() {
    return this.config.quickQuote
  }

  supportsHostThemeSync(): boolean {
    return this.config.supportsHostThemeSync
  }

  getNewTabUrl(): string {
    return `https://gemini.google.com${this.getUserPathPrefix()}/app`
  }

  isNewConversation(): boolean {
    const path = window.location.pathname.replace(/^\/u\/\d+/, "")
    // 普通新对话
    if (path === "/app" || path === "/app/") return true
    // Gem 相关页面：创建、编辑、使用 gem 新对话
    if (path === "/gems/create" || path === "/gems/create/") return true
    if (path.startsWith("/gems/edit/")) return true
    // /gem/{gem_id} 是使用 gem 新对话，/gem/{gem_id}/{session_id} 是已有对话
    if (path.startsWith("/gem/")) {
      const parts = path.split("/").filter(Boolean) // ["gem", "gem_id"] 或 ["gem", "gem_id", "session_id"]
      return parts.length <= 2 // 只有 gem_id，没有 session_id
    }
    return false
  }

  isUserConversationPage(): boolean {
    const path = window.location.pathname.replace(/^\/u\/\d+(?=\/)/, "")
    return (
      !this.isSharePage() &&
      (/^\/app\/[^/?#]+(?:\/|$)/i.test(path) || /^\/gem\/[^/?#]+\/[^/?#]+(?:\/|$)/i.test(path))
    )
  }

  // ==================== 对话管理 ====================

  getConversationList(): ConversationInfo[] {
    const { conversation, sitePrivateSelectors } = this.config
    const items =
      (DOMToolkit.query(conversation.itemSelector, {
        all: true,
      }) as Element[]) || []
    const cid = this.getCurrentCid()
    const prefix = this.getUserPathPrefix()
    return Array.from(items)
      .map((el) => {
        // 侧边栏结构：id 取自内部 <a> 的 href（jslog 已 base64 编码），标题在 .title-text 中
        const anchor = el.querySelector(sitePrivateSelectors.conversationAnchor)
        const idAttribute = conversation.idFrom.attr ?? "href"
        const idSignal = anchor?.getAttribute(idAttribute) || el.getAttribute(idAttribute) || ""
        const id = this.extractConversationIdFromSignal(idSignal)
        const title = conversation.titleSelector
          ? el.querySelector(conversation.titleSelector)?.textContent?.trim() || ""
          : ""
        const isPinned = !!el.querySelector(sitePrivateSelectors.conversationPinnedIcon)
        const isActive = conversation.activeMatch
          ? anchor?.matches(conversation.activeMatch) || false
          : false
        const path = conversation.urlTemplate.replace("{id}", id)

        return {
          id,
          cid,
          title,
          url: id ? `https://gemini.google.com${prefix}${path}` : "",
          isActive,
          isPinned,
        }
      })
      .filter((c) => c.id)
  }

  getSidebarScrollContainer(): Element | null {
    // Gemini 正文聊天也使用 infinite-scroller，必须限定在侧边栏对话区域内查找。
    return this.getChatsScrollableContainer()
  }

  async loadAllConversations(options: ConversationLoadOptions = {}): Promise<boolean> {
    const sectionReady = await this.ensureChatsExpandableSectionOpen(
      options.signal,
      options.readyTimeoutMs,
    )
    if (!sectionReady) return false

    return loadConversationList({
      ...options,
      getContainer: () => this.getSidebarScrollContainer(),
      readList: () => this.getConversationList(),
      loadMore: (container) =>
        this.scrollGeminiConversationHistoryToBottom(container, options.signal),
      isLoading: () => this.isConversationHistoryLoading(),
      idleMs: 4000,
      idlePasses: 2,
    })
  }

  private async ensureChatsExpandableSectionOpen(
    signal?: AbortSignal,
    timeoutMs = CONVERSATION_LIST_READY_TIMEOUT_MS,
  ): Promise<boolean> {
    const start = Date.now()
    let expanded = false
    while (Date.now() - start < timeoutMs) {
      signal?.throwIfAborted()
      const section = this.getChatsExpandableSection()
      const toggle = section?.querySelector<HTMLElement>("button[aria-expanded][aria-controls]")
      if (!expanded && toggle?.getAttribute("aria-expanded") === "false") {
        toggle.click()
        expanded = true
      }
      if (
        toggle?.getAttribute("aria-expanded") !== "false" &&
        this.getConversationList().length > 0
      ) {
        return true
      }
      if (
        toggle?.getAttribute("aria-expanded") === "true" &&
        section?.querySelector(this.config.sitePrivateSelectors.conversationList)
      ) {
        return true
      }
      await waitForConversationLoad(100, signal)
    }

    return false
  }

  private getChatsExpandableSection(): HTMLElement | null {
    const privateSelectors = this.config.sitePrivateSelectors
    const selectors = [
      privateSelectors.chatsExpandableSection,
      privateSelectors.chatsExpandableSectionFallback,
    ]

    for (const selector of selectors) {
      const section = document.querySelector(selector)
      if (section instanceof HTMLElement) return section
    }

    const conversationList = document.querySelector(privateSelectors.conversationList)
    const section = conversationList?.closest(privateSelectors.chatsExpandableSectionHost)
    if (section instanceof HTMLElement) return section

    const firstExpandableSection = document.getElementsByTagName("expandable-section")[0]
    return firstExpandableSection instanceof HTMLElement ? firstExpandableSection : null
  }

  private isConversationHistoryLoading(): boolean {
    const loadingSpinner = this.getChatsExpandableSection()?.querySelector(
      this.config.sitePrivateSelectors.historyLoadingSpinner,
    )
    return loadingSpinner instanceof HTMLElement && this.isVisible(loadingSpinner)
  }

  private async scrollGeminiConversationHistoryToBottom(
    container: Element,
    signal?: AbortSignal,
  ): Promise<void> {
    const bottom = Math.max(0, container.scrollHeight - container.clientHeight)
    if (bottom > 0 && container.scrollTop >= bottom - 1) {
      container.scrollTop = Math.max(0, bottom - 1)
      container.dispatchEvent(new Event("scroll", { bubbles: true, composed: true }))
      await waitForConversationLoad(50, signal)
    }
    signal?.throwIfAborted()
    const targetTop = Math.max(container.scrollHeight, container.scrollTop + container.clientHeight)

    container.scrollTop = targetTop
    container.scrollTo?.({ top: targetTop, behavior: "auto" })
    container.dispatchEvent(new Event("scroll", { bubbles: true, composed: true }))
    container.dispatchEvent(
      new WheelEvent("wheel", {
        bubbles: true,
        cancelable: true,
        deltaY: Math.max(600, container.clientHeight * 2),
      }),
    )
  }

  private getChatsScrollableContainer(): Element | null {
    const privateSelectors = this.config.sitePrivateSelectors
    // 优先从具体会话条目向上找滚动容器，避免 conversationList 命中外层包裹节点时越过真实滚动容器
    const anchor =
      document.querySelector(this.config.conversation.itemSelector) ??
      document.querySelector(privateSelectors.conversationList) ??
      this.getChatsExpandableSection()
    if (!(anchor instanceof HTMLElement)) return null

    let current: HTMLElement | null = anchor
    let closestInfiniteScroller: HTMLElement | null = null
    let closestScrollable: HTMLElement | null = null
    while (current && current !== document.body) {
      if (!closestInfiniteScroller && current.tagName.toLowerCase() === "infinite-scroller") {
        closestInfiniteScroller = current
      }

      const style = window.getComputedStyle(current)
      const canScroll =
        /(auto|scroll|overlay)/i.test(style.overflowY) || current.classList.contains("chat-history")
      if (canScroll && current.clientHeight > 0) {
        if (!closestScrollable) {
          closestScrollable = current
        }
        if (current.scrollHeight > current.clientHeight) {
          return current
        }
      }
      current = current.parentElement
    }

    if (closestInfiniteScroller && closestInfiniteScroller.clientHeight > 0) {
      return closestInfiniteScroller
    }
    return closestScrollable
  }

  getConversationObserverConfig(): ConversationObserverConfig {
    const { conversation, sitePrivateSelectors } = this.config
    return {
      selector: conversation.itemSelector,
      shadow: conversation.shadow ?? false,
      extractInfo: (el) => {
        // 新版侧边栏：jslog 在内部 <a> 上，标题在 .title-text 中
        const anchor = el.querySelector(sitePrivateSelectors.conversationAnchor)
        const idAttribute = conversation.idFrom.attr ?? "href"
        const idSignal = anchor?.getAttribute(idAttribute) || el.getAttribute(idAttribute) || ""
        const id = this.extractConversationIdFromSignal(idSignal)
        if (!id) return null
        const title = conversation.titleSelector
          ? el.querySelector(conversation.titleSelector)?.textContent?.trim() || ""
          : ""
        const isPinned = !!el.querySelector(sitePrivateSelectors.conversationPinnedIcon)
        const cid = this.getCurrentCid()
        const prefix = this.getUserPathPrefix()
        const path = conversation.urlTemplate.replace("{id}", id)
        return {
          id,
          cid,
          title,
          url: `https://gemini.google.com${prefix}${path}`,
          isPinned,
        }
      },
      getTitleElement: (el) => {
        return (conversation.titleSelector && el.querySelector(conversation.titleSelector)) || el
      },
    }
  }

  navigateToConversation(id: string, url?: string): boolean {
    const path = this.config.conversation.urlTemplate.replace("{id}", encodeURIComponent(id))
    const targetUrl = url || new URL(`${this.getUserPathPrefix()}${path}`, this.getNewTabUrl()).href
    if (this.navigateViaHistory(targetUrl)) return true
    return super.navigateToConversation(id, targetUrl)
  }

  async deleteConversationOnSite(
    target: ConversationDeleteTarget,
  ): Promise<SiteDeleteConversationResult> {
    const result = await this.deleteConversationOnSiteInternal(target)
    if (result.success) {
      this.scheduleFullReloadAfterDelete([target.id])
    }
    return result
  }

  async deleteConversationsOnSite(
    targets: ConversationDeleteTarget[],
  ): Promise<SiteDeleteConversationResult[]> {
    const results: SiteDeleteConversationResult[] = []
    const deletedIds: string[] = []

    for (let index = 0; index < targets.length; index++) {
      const result = await this.deleteConversationOnSiteInternal(targets[index])
      results.push(result)

      if (result.success) {
        deletedIds.push(targets[index].id)
      }

      // Stop the remaining batch when UI deletion fails once,
      // to prevent accidental wrong-item deletions.
      if (!result.success && result.reason === GEMINI_DELETE_REASON.UI_FAILED) {
        for (let i = index + 1; i < targets.length; i++) {
          results.push({
            id: targets[i].id,
            success: false,
            method: "none",
            reason: GEMINI_DELETE_REASON.BATCH_ABORTED_AFTER_UI_FAILURE,
          })
        }
        break
      }
    }

    if (deletedIds.length > 0) {
      this.scheduleFullReloadAfterDelete(deletedIds)
    }

    return results
  }

  private async deleteConversationOnSiteInternal(
    target: ConversationDeleteTarget,
  ): Promise<SiteDeleteConversationResult> {
    try {
      const uiSuccess = await this.deleteConversationViaUi(target.id)
      return {
        id: target.id,
        success: uiSuccess,
        method: uiSuccess ? "ui" : "none",
        reason: uiSuccess ? undefined : GEMINI_DELETE_REASON.UI_FAILED,
      }
    } catch (error) {
      console.error(
        `[GeminiAdapter] deleteConversationOnSiteInternal error for "${target.id}":`,
        error,
      )
      return {
        id: target.id,
        success: false,
        method: "none",
        reason: GEMINI_DELETE_REASON.UI_EXCEPTION,
      }
    }
  }

  private async deleteConversationViaUi(id: string): Promise<boolean> {
    const row = await this.findConversationRowWithRetry(id)
    if (!row) return false

    row.scrollIntoView({ block: "center", behavior: "auto" })
    this.revealConversationActions(row)

    let menuButton = await this.findConversationMenuButton(row)
    if (!menuButton) return false

    const menuRoot = await this.openConversationMenu(row, menuButton)
    if (!menuRoot) return false

    const deleteItem = await this.waitForDeleteMenuItem(menuButton, 2500, menuRoot)
    if (!deleteItem) {
      document.body.click()
      return false
    }
    this.simulateClick(deleteItem)

    const dialogOpened = await this.waitForDialogOpen(2200)
    if (!dialogOpened) return false

    const confirmButton = await this.waitForDeleteConfirmButton(2800)
    if (!confirmButton) return false
    this.simulateClick(confirmButton)

    const removed = await this.waitForConversationRemoved(id, 4500)
    const dialogClosed = await this.waitForDialogClosed(1200)
    const success = removed || dialogClosed
    if (success) {
      this.syncConversationListAfterDelete(id)
    }
    return success
  }

  private async openConversationMenu(
    row: HTMLElement,
    initialTrigger: HTMLElement,
  ): Promise<HTMLElement | null> {
    let trigger: HTMLElement | null = initialTrigger

    for (let attempt = 0; attempt < 4; attempt++) {
      document.body.click()
      await this.sleep(60)

      this.revealConversationActions(row)
      if (!trigger || !trigger.isConnected) {
        trigger = await this.findConversationMenuButton(row)
      }
      if (!trigger) return null

      this.simulateClick(trigger)
      const menu = await this.waitForMenuOpen(trigger, 900)
      if (menu) return menu
    }

    return null
  }

  private async waitForMenuOpen(trigger: HTMLElement, timeout = 900): Promise<HTMLElement | null> {
    const start = Date.now()
    while (Date.now() - start < timeout) {
      const controlled = this.getMenuContainerFromTrigger(trigger)
      if (controlled && this.isVisible(controlled)) return controlled

      const fallback = this.findVisibleMenuContainer()
      if (fallback) return fallback

      await this.sleep(80)
    }
    return null
  }

  private async findConversationRowWithRetry(id: string): Promise<HTMLElement | null> {
    const firstTry = this.findConversationRow(id)
    if (firstTry) return firstTry

    await this.loadAllConversations()
    await this.sleep(250)
    return this.findConversationRow(id)
  }

  private findConversationRow(id: string): HTMLElement | null {
    const expected = this.normalizeConversationId(id)
    // 新版侧边栏：使用 gem-nav-list-item
    const rows = this.findAllElementsBySelector(
      this.config.conversation.itemSelector,
    ) as HTMLElement[]
    for (const row of rows) {
      const rowId = this.normalizeConversationId(this.extractConversationIdFromElement(row))
      if (rowId && rowId === expected) {
        return row
      }
    }
    const hrefCandidates = [
      `a[href*="/app/${expected}"]`,
      `a[href*="/app/c_${expected}"]`,
      `a[href$="/${expected}"]`,
      `a[href$="/c_${expected}"]`,
    ]

    for (const selector of hrefCandidates) {
      const anchor = document.querySelector(selector) as HTMLElement | null
      if (!anchor) continue
      const container = (anchor.closest(this.config.conversation.itemSelector) ||
        anchor.closest("li") ||
        anchor.parentElement) as HTMLElement | null
      if (container) return container
    }

    return null
  }

  private extractConversationIdFromElement(element: Element | null): string {
    if (!element) return ""
    // 新版侧边栏：jslog 在内部 <a> 上
    const anchor = element.querySelector(this.config.sitePrivateSelectors.conversationAnchor)
    const idAttribute = this.config.conversation.idFrom.attr ?? "href"
    const idSignal = anchor?.getAttribute(idAttribute) || element.getAttribute(idAttribute) || ""
    return this.extractConversationIdFromSignal(idSignal)
  }

  private extractConversationIdFromSignal(signal: string): string {
    const match = signal.match(new RegExp(this.config.conversation.idFrom.regex))
    return match?.[1] || ""
  }

  private normalizeConversationId(id: string): string {
    if (!id) return ""
    return id.startsWith("c_") ? id.slice(2) : id
  }

  private revealConversationActions(row: HTMLElement): void {
    const events: Array<keyof GlobalEventHandlersEventMap> = [
      "mouseenter",
      "mouseover",
      "mousemove",
    ]

    for (const eventName of events) {
      row.dispatchEvent(
        new MouseEvent(eventName, {
          bubbles: true,
          cancelable: true,
        }),
      )
    }
  }

  private async findConversationMenuButton(row: HTMLElement): Promise<HTMLElement | null> {
    const actionSelectors = this.config.sitePrivateSelectors.conversationActionButton

    for (let attempt = 0; attempt < 12; attempt++) {
      const scopes = this.getMenuSearchScopes(row)
      scopes.forEach((scope) => this.revealConversationActions(scope))

      const allCandidates = scopes.flatMap(
        (scope) => Array.from(scope.querySelectorAll(actionSelectors)) as HTMLElement[],
      )
      const candidates = allCandidates.filter((candidate) => {
        if (candidate instanceof HTMLButtonElement && candidate.disabled) return false
        return true
      })

      if (candidates.length > 0) {
        const moreIconButton = candidates.find((candidate) => {
          return (
            candidate.querySelector(this.config.sitePrivateSelectors.conversationMoreIcon) !== null
          )
        })
        if (moreIconButton) return moreIconButton

        const preferred = candidates.find((candidate) => this.isLikelyMenuButton(candidate, row))
        if (preferred) return preferred

        const fallbackVisible = candidates
          .filter((candidate) => this.isVisible(candidate))
          .sort((a, b) => b.getBoundingClientRect().right - a.getBoundingClientRect().right)[0]
        if (fallbackVisible) return fallbackVisible

        if (attempt >= 8) {
          const fallbackAny = candidates[candidates.length - 1]
          if (fallbackAny) return fallbackAny
        }
      }

      await this.sleep(100)
    }

    return null
  }

  private getMenuSearchScopes(row: HTMLElement): HTMLElement[] {
    const scopes = [
      row,
      row.parentElement,
      row.parentElement?.parentElement,
      row.closest("li"),
    ].filter((item): item is HTMLElement => item instanceof HTMLElement)

    const unique = new Set<HTMLElement>()
    const deduplicated: HTMLElement[] = []
    for (const scope of scopes) {
      if (unique.has(scope)) continue
      unique.add(scope)
      deduplicated.push(scope)
    }
    return deduplicated
  }

  private isLikelyMenuButton(button: HTMLElement, row: HTMLElement): boolean {
    if (!row.contains(button)) return false

    const hasMenuPopup = button.getAttribute("aria-haspopup") === "menu"
    if (hasMenuPopup) return true

    const signalText = this.getSignalText(button)
    return (
      signalText.includes("more") ||
      signalText.includes("更多") ||
      signalText.includes("选项") ||
      signalText.includes("menu") ||
      signalText.includes("菜单")
    )
  }

  private async waitForDeleteMenuItem(
    trigger: HTMLElement,
    timeout = 2500,
    menuRoot?: HTMLElement | null,
  ): Promise<HTMLElement | null> {
    const start = Date.now()
    let lastVisibleItems: HTMLElement[] = []

    while (Date.now() - start < timeout) {
      const candidates = this.getMenuActionCandidates(trigger, menuRoot || null)
      for (const item of candidates) {
        if (!this.isVisible(item)) continue

        const deleteIconSelector = this.config.sitePrivateSelectors.conversationDeleteIcon
        if (item.matches(deleteIconSelector) || item.querySelector(deleteIconSelector) !== null) {
          return item
        }

        const text = this.getSignalText(item)
        if (!this.hasKeyword(text, GEMINI_DELETE_KEYWORDS)) continue
        if (this.hasKeyword(text, GEMINI_CANCEL_KEYWORDS)) continue
        return item
      }

      const visibleItems = candidates.filter((item) => this.isVisible(item))
      if (visibleItems.length > 0) {
        lastVisibleItems = visibleItems
      }

      await this.sleep(80)
    }

    // Last resort for multilingual/icon-only menus:
    // Gemini's delete action is usually the last actionable item.
    if (lastVisibleItems.length > 0) {
      const fallback = lastVisibleItems[lastVisibleItems.length - 1]
      const text = this.getSignalText(fallback)
      if (!this.hasKeyword(text, GEMINI_CANCEL_KEYWORDS)) {
        return fallback
      }
    }

    return null
  }

  private getMenuActionCandidates(
    trigger: HTMLElement,
    menuRoot?: HTMLElement | null,
  ): HTMLElement[] {
    const selectors = this.config.sitePrivateSelectors.conversationMenuAction
    const results: HTMLElement[] = []

    if (menuRoot) {
      results.push(...(Array.from(menuRoot.querySelectorAll(selectors)) as HTMLElement[]))
    }

    const controlledId = trigger.getAttribute("aria-controls") || trigger.getAttribute("aria-owns")
    if (controlledId) {
      const controlledMenu = document.getElementById(controlledId)
      if (controlledMenu) {
        results.push(...(Array.from(controlledMenu.querySelectorAll(selectors)) as HTMLElement[]))
      }
    }

    const visibleMenu = this.findVisibleMenuContainer()
    if (visibleMenu) {
      results.push(...(Array.from(visibleMenu.querySelectorAll(selectors)) as HTMLElement[]))
    }

    results.push(...(this.findAllElementsBySelector(selectors) as HTMLElement[]))

    const unique = new Set<HTMLElement>()
    const deduplicated: HTMLElement[] = []
    for (const item of results) {
      if (unique.has(item)) continue
      unique.add(item)
      deduplicated.push(item)
    }

    return deduplicated
  }

  private getMenuContainerFromTrigger(trigger: HTMLElement): HTMLElement | null {
    const controlledId = trigger.getAttribute("aria-controls") || trigger.getAttribute("aria-owns")
    if (!controlledId) return null

    const controlled = document.getElementById(controlledId)
    return controlled instanceof HTMLElement ? controlled : null
  }

  private findVisibleMenuContainer(): HTMLElement | null {
    const menus = Array.from(
      document.querySelectorAll(this.config.sitePrivateSelectors.conversationMenuContainer),
    ) as HTMLElement[]
    const visible = menus.filter((menu) => this.isVisible(menu))
    if (visible.length === 0) return null
    return visible[visible.length - 1]
  }

  private async waitForDialogOpen(timeout = 2200): Promise<boolean> {
    const start = Date.now()
    while (Date.now() - start < timeout) {
      if (this.findVisibleDialog()) return true
      await this.sleep(80)
    }
    return false
  }

  private async waitForDeleteConfirmButton(timeout = 2800): Promise<HTMLElement | null> {
    const start = Date.now()
    while (Date.now() - start < timeout) {
      const dialog = this.findVisibleDialog()

      const explicitConfirm = dialog?.querySelector(
        this.config.sitePrivateSelectors.conversationConfirmButton,
      ) as HTMLElement | null
      if (explicitConfirm && this.isVisible(explicitConfirm)) {
        return explicitConfirm
      }

      const buttons = dialog
        ? (Array.from(dialog.querySelectorAll("button")) as HTMLElement[])
        : (Array.from(document.querySelectorAll("button")) as HTMLElement[])
      const visibleButtons = buttons.filter((button) => this.isVisible(button))

      for (const button of visibleButtons) {
        const text = this.getSignalText(button)
        if (!this.hasKeyword(text, GEMINI_DELETE_KEYWORDS)) continue
        if (this.hasKeyword(text, GEMINI_CANCEL_KEYWORDS)) continue
        return button
      }

      const fallback = visibleButtons
        .filter((button) => !this.hasKeyword(this.getSignalText(button), GEMINI_CANCEL_KEYWORDS))
        .sort((a, b) => b.getBoundingClientRect().right - a.getBoundingClientRect().right)[0]
      if (fallback) return fallback

      await this.sleep(80)
    }

    return null
  }

  private async waitForDialogClosed(timeout = 1200): Promise<boolean> {
    const start = Date.now()
    while (Date.now() - start < timeout) {
      if (!this.findVisibleDialog()) return true
      await this.sleep(80)
    }
    return false
  }

  private findVisibleDialog(): HTMLElement | null {
    const dialogs = Array.from(
      document.querySelectorAll(this.config.sitePrivateSelectors.conversationDialog),
    ) as HTMLElement[]
    return dialogs.find((dialog) => this.isVisible(dialog)) || null
  }

  private async waitForConversationRemoved(id: string, timeout = 4500): Promise<boolean> {
    const start = Date.now()
    while (Date.now() - start < timeout) {
      if (!this.findConversationRow(id)) {
        return true
      }
      await this.sleep(90)
    }
    return false
  }

  private syncConversationListAfterDelete(id: string): void {
    const row = this.findConversationRow(id)
    if (!row) return
    row.remove()
  }

  private scheduleFullReloadAfterDelete(deletedIds: string[]): void {
    if (deletedIds.length === 0) return

    const currentId = this.getCurrentConversationIdFromPath()
    if (currentId && deletedIds.includes(currentId)) {
      const appPath = `${this.getUserPathPrefix()}/app` || "/app"
      try {
        window.history.replaceState(window.history.state, "", appPath)
      } catch {
        // ignore route state failures
      }
    }
  }

  private getCurrentConversationIdFromPath(): string | null {
    const match = window.location.pathname.match(/\/app\/([^/?#]+)/)
    if (match?.[1]) {
      const raw = match[1]
      if (raw === "app" || raw === "new_chat") return null
      return raw.startsWith("c_") ? raw.slice(2) : raw
    }
    return null
  }

  private getSignalText(element: HTMLElement): string {
    return [
      element.textContent || "",
      element.getAttribute("aria-label") || "",
      element.getAttribute("title") || "",
      element.getAttribute("data-test-id") || "",
      element.getAttribute("data-testid") || "",
      element.getAttribute("mattooltip") || "",
      element.getAttribute("ng-reflect-message") || "",
      element.className || "",
    ]
      .join(" ")
      .toLowerCase()
  }

  private hasKeyword(text: string, keywords: string[]): boolean {
    const normalized = text.toLowerCase()
    return keywords.some((keyword) => normalized.includes(keyword.toLowerCase()))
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

  protected simulateClick(element: HTMLElement): void {
    const eventTypes = ["pointerdown", "mousedown", "pointerup", "mouseup", "click"] as const
    let dispatched = false
    for (const type of eventTypes) {
      try {
        if (typeof PointerEvent === "function") {
          element.dispatchEvent(
            new PointerEvent(type, {
              bubbles: true,
              cancelable: true,
              pointerId: 1,
            }),
          )
        } else {
          element.dispatchEvent(
            new MouseEvent(type, {
              bubbles: true,
              cancelable: true,
            }),
          )
        }
        dispatched = true
      } catch {
        try {
          element.dispatchEvent(
            new MouseEvent(type, {
              bubbles: true,
              cancelable: true,
            }),
          )
          dispatched = true
        } catch {
          // ignore event dispatch failure and fallback below
        }
      }
    }

    if (!dispatched) {
      element.click()
    }
  }

  getSessionName(): string | null {
    // 新版侧边栏：激活项标题在 a.mdc-list-item--activated .title-text 中
    const activeTitle = document.querySelector(
      this.config.sitePrivateSelectors.conversationActiveTitle,
    )
    if (activeTitle) {
      const name = activeTitle.textContent?.trim()
      if (name) return name
    }
    const deepResearchDocumentTitle = this.getDeepResearchDocumentShareTitle()
    if (deepResearchDocumentTitle) {
      return deepResearchDocumentTitle
    }
    // 分享页面（/share/...）：标题在 h1.headline 中，如 <h1 class="headline gds-headline-m"><strong>询问模型身份</strong></h1>
    const shareTitle = document.querySelector(this.config.sitePrivateSelectors.shareTitle)
    if (shareTitle) {
      const name = shareTitle.textContent?.trim()
      if (name) return name
    }
    const deepResearchArtifactTitle = this.getDeepResearchArtifactShareTitle()
    if (deepResearchArtifactTitle) {
      return deepResearchArtifactTitle
    }
    const nativeTitle = this.getGeminiNativeDocumentTitle()
    if (nativeTitle) {
      return nativeTitle
    }
    return super.getSessionName()
  }

  private getGeminiNativeDocumentTitle(): string | null {
    const root = document.documentElement
    const title = root?.getAttribute(GEMINI_NATIVE_TAB_TITLE_ATTR)
    const path = root?.getAttribute(GEMINI_NATIVE_TAB_TITLE_PATH_ATTR)

    if (!title || path !== window.location.pathname) return null

    return extractConversationTitleFromDocumentTitle(title, {
      siteName: this.getName(),
    })
  }

  getConversationTitle(): string | null {
    // 新版侧边栏：激活项标题
    const activeTitle = document.querySelector(
      this.config.sitePrivateSelectors.conversationActiveTitle,
    )
    if (activeTitle) {
      const title = activeTitle.textContent?.trim()
      if (title) return title
    }
    // 回退到页面标题（覆盖自有 + 分享两种页面）
    return this.getSessionName()
  }

  getLatestReplyText(): string | null {
    const container = document.querySelector(this.getResponseContainerSelector())
    if (!container) return null

    // 查找所有的 model-response
    const responses = container.querySelectorAll(this.config.selectors.assistantResponse)
    if (responses.length === 0) return null

    const lastResponse = responses[responses.length - 1]
    const text = this.extractAssistantResponseText(lastResponse)
    return text || null
  }

  // ==================== 页面宽度 ====================

  // ==================== 页面宽度控制 ====================

  getWidthSelectors() {
    return this.config.widthSelectors.map((selector) => ({ ...selector }))
  }

  getPanelAvoidanceConfig(): PanelAvoidanceConfig {
    const privateSelectors = this.config.sitePrivateSelectors
    return {
      scopeSelector: privateSelectors.layoutScope,
      widthSelectors: this.getWidthSelectors(),
      insetSelectors: [
        {
          selector: privateSelectors.immersiveLayout,
          scopeSelector: privateSelectors.layoutScope,
          applySide: "right",
          insetMode: "edge",
          rightProperty: GEMINI_IMMERSIVE_LAYOUT_RIGHT_INSET_VAR,
          extraCss: `margin-right: max(0px, calc(var(${GEMINI_IMMERSIVE_LAYOUT_RIGHT_INSET_VAR}, 0px) - var(--gem-sys-spacing--xxl, 24px))) !important; box-sizing: border-box; min-width: 0 !important;`,
        },
        {
          selector: privateSelectors.messageSafeArea,
          scopeSelector: privateSelectors.chatColumnScope,
          extraCss:
            "box-sizing: border-box; width: 100% !important; max-width: 100% !important; min-width: 0 !important;",
        },
        {
          selector: privateSelectors.inputSafeArea,
          scopeSelector: privateSelectors.chatColumnScope,
          extraCss:
            "box-sizing: border-box; width: 100% !important; max-width: 100% !important; min-width: 0 !important;",
        },
        {
          selector: privateSelectors.newChatInputSafeArea,
          scopeSelector: privateSelectors.layoutScope,
          insetMode: "edge",
          leftProperty: "left",
          rightProperty: "right",
          extraCss: "box-sizing: border-box; min-width: 0 !important;",
        },
      ],
      defaultWidth: "760px",
      gap: 16,
    }
  }

  /** 用户问题宽度选择器 */
  getUserQueryWidthSelectors() {
    return [
      {
        selector: this.config.sitePrivateSelectors.userQueryWidth,
        property: "max-width",
        noCenter: true, // 用户问题不需要居中
      },
      {
        // 新版 React UI 内层气泡自带 max-width: 508px，放开为 100% 以跟随外层容器宽度（且避免百分比值叠加缩放）
        selector: 'section[data-test-id="user-query"] [data-testid="user-prompt-bubble"]',
        property: "max-width",
        value: "100%",
        noCenter: true,
      },
    ]
  }

  getZenModeConfig() {
    return this.cloneZenModeConfig(this.config.zenMode)
  }

  getCleanModeConfig() {
    return this.cloneZenModeConfig(this.config.cleanMode)
  }

  getAutoHideInputConfig(): AutoHideInputConfig | null {
    const config = this.config.autoHideInput
    // 顶层字段直接展开，新增标量配置项时无需同步此处；styles 需要逐条拷贝
    return {
      ...config,
      ...(config.styles ? { styles: config.styles.map((style) => ({ ...style })) } : {}),
    }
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

  private markdownFixBatchSnapshot: {
    isGenerating: boolean
    lastResponse: Element | null
  } | null = null

  getMarkdownFixerConfig(): MarkdownFixerConfig {
    return {
      selector: this.config.sitePrivateSelectors.markdownFixerParagraph,
      fixSpanContent: false,
      shouldIgnore: (element) => this.shouldIgnoreMarkdownFixElement(element),
      shouldSkip: (element) => this.shouldSkipMarkdownFixElement(element),
    }
  }

  private shouldIgnoreMarkdownFixElement(element: HTMLElement): boolean {
    if (
      element.closest(
        'button, [role="button"], [contenteditable="true"], .ProseMirror, [data-testid="inline-doc-sandbox"], [data-stream-block="assistant_boq_bard_application_ast_ImmersiveEntryPoint"]',
      ) !== null
    ) {
      return true
    }

    return this.config.sitePrivateSelectors.markdownFixerSource.some(
      (selector) => element.querySelector(selector) !== null,
    )
  }

  private getMarkdownFixBatchSnapshot(): {
    isGenerating: boolean
    lastResponse: Element | null
  } {
    if (this.markdownFixBatchSnapshot) {
      return this.markdownFixBatchSnapshot
    }

    const responses = document.querySelectorAll(this.config.selectors.assistantResponse)
    const snapshot = {
      isGenerating: this.isGenerating({ bypassCache: true }),
      lastResponse: responses[responses.length - 1] ?? null,
    }
    this.markdownFixBatchSnapshot = snapshot
    queueMicrotask(() => {
      this.markdownFixBatchSnapshot = null
    })
    return snapshot
  }

  private shouldSkipMarkdownFixElement(element: HTMLElement): boolean {
    const responseContainer = element.closest(this.config.selectors.assistantResponse)
    if (responseContainer) {
      const turnStatus = responseContainer.getAttribute("data-turn-status")
      if (turnStatus === "pending" || turnStatus === "streaming") {
        return true
      }

      const { isGenerating, lastResponse } = this.getMarkdownFixBatchSnapshot()
      return isGenerating && responseContainer === lastResponse
    }

    return this.getMarkdownFixBatchSnapshot().isGenerating
  }

  getAssistantMermaidSupportMode() {
    return this.config.mermaidSupport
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

  private isGeminiStopButtonElement(element: Element): boolean {
    if (
      element.matches('.stop, [data-test-id="stop-button"], [data-testid="stop-button"]') ||
      element.closest('.stop, [data-test-id="stop-button"], [data-testid="stop-button"]')
    ) {
      return true
    }
    return Boolean(
      element.querySelector('mat-icon[fonticon="stop"], mat-icon[data-mat-icon-name="stop"]'),
    )
  }

  private isGeminiControlVisible(element: HTMLElement): boolean {
    if (!element.isConnected) return false
    if (isInsideOphelUi(element)) return false

    if (typeof window === "undefined" || typeof window.getComputedStyle !== "function") {
      return element.offsetParent !== null
    }

    // 沿祖先链校验隐藏/透明态（覆盖 send-button-container、gem-icon-button 及任意 Angular 动画容器）
    if (isHiddenByAncestorStyle(element)) return false

    if (typeof element.getBoundingClientRect !== "function") {
      return element.offsetParent !== null
    }

    const rect = element.getBoundingClientRect()
    return rect.width > 0 && rect.height > 0
  }

  isSubmitButtonDisabled(button: HTMLElement): boolean {
    if (super.isSubmitButtonDisabled(button)) return true

    const host = button.closest("gem-icon-button")
    if (!host) return false
    return (
      host.hasAttribute("disabled") ||
      host.getAttribute("aria-disabled") === "true" ||
      host.matches(".gem-button-disabled, .gem-icon-button-disabled")
    )
  }

  findSubmitButton(editor: HTMLElement | null): HTMLElement | null {
    // 生成期间发送槽位会切换为停止按钮，绝不能把停止按钮当成发送按钮返回；
    // 发送前做权威实时探测，避免短时缓存造成停止后瞬间拒发。
    if (this.isGenerating({ bypassCache: true })) return null

    const scopes: ParentNode[] = []
    for (const candidateScope of [
      editor?.closest(".input-area-container"),
      editor?.closest("input-container"),
      editor?.closest("[data-chat-composer-dock]"),
      editor?.closest("form"),
    ]) {
      if (candidateScope && !scopes.includes(candidateScope)) {
        scopes.push(candidateScope)
      }
    }
    // 存在输入区容器时仅在容器内查找，绝不逃逸到全局 document 扫宽泛选择器
    if (scopes.length === 0) {
      scopes.push(document)
    }

    const seen = new Set<HTMLElement>()
    let firstVisibleFallback: HTMLElement | null = null

    for (const scope of scopes) {
      for (const selector of this.getSubmitButtonSelectors()) {
        let matched: NodeListOf<Element>
        try {
          matched = scope.querySelectorAll(selector)
        } catch {
          continue
        }

        for (const node of Array.from(matched)) {
          // 优先命中真实 <button>，避免点到 <gem-icon-button> 或 div[data-test-id="send-button-container"] 外壳
          const candidate =
            node.tagName.toUpperCase() === "BUTTON" ? node : node.querySelector("button") || node
          if (!(candidate instanceof HTMLElement) || seen.has(candidate)) continue
          seen.add(candidate)

          if (this.isGeminiStopButtonElement(candidate)) continue
          if (!this.isGeminiControlVisible(candidate)) continue

          if (!this.isSubmitButtonDisabled(candidate)) {
            return candidate
          }

          if (!firstVisibleFallback) {
            firstVisibleFallback = candidate
          }
        }
      }
    }

    return firstVisibleFallback
  }

  /**
   * 新版 React 表单发送按钮（button[data-test-id="send-button"][type="submit"]）仅调用原生
   * click() 可能不触发 React form submit，优先通过 form.requestSubmit() 触发提交流程。
   */
  clickSubmitButton(submitButton: HTMLElement): void {
    if (
      submitButton instanceof HTMLButtonElement &&
      submitButton.type === "submit" &&
      submitButton.matches('[data-test-id="send-button"]')
    ) {
      const form = submitButton.closest("form")
      if (form && typeof form.requestSubmit === "function") {
        try {
          form.requestSubmit(submitButton)
          return
        } catch {
          // 降级为原生 click()
        }
      }
    }
    submitButton.click()
  }

  isValidTextarea(element: HTMLElement): boolean {
    if (!this.isTextareaVisible(element)) return false
    if (isInsideOphelUi(element)) return false
    return element.matches(this.config.sitePrivateSelectors.validTextarea)
  }

  private hasExpectedEditorContent(editor: HTMLElement, content: string): boolean {
    const expected = content.replace(/[\u200B\u200C\u200D\uFEFF]/g, "").trim()
    const actual = getEditorText(editor)
      .replace(/[\u200B\u200C\u200D\uFEFF]/g, "")
      .trim()

    if (!expected) return actual.length === 0
    if (!actual) return false

    const normalizedActual = actual.replace(/\s+/g, " ")
    const normalizedExpected = expected.replace(/\s+/g, " ")
    if (normalizedActual === normalizedExpected) return true

    // Quill 多行段落（<p>）在 textContent 读回时会丢失段间换行，补做去空白精确比对
    return normalizedActual.replace(/ /g, "") === normalizedExpected.replace(/ /g, "")
  }

  private async waitForEditorContent(
    editor: HTMLElement,
    content: string,
    isCurrentOperation: () => boolean,
    timeoutMs: number,
  ): Promise<boolean> {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 20))
      if (!isCurrentOperation()) return false
      if (this.hasExpectedEditorContent(editor, content)) return true
    }
    return false
  }

  private isLexicalEditor(editor: HTMLElement): boolean {
    return editor.matches("[data-lexical-editor]")
  }

  private normalizeLexicalText(text: string): string {
    return text
      .replace(/[\u200B\u200C\u200D\uFEFF]/g, "")
      .replace(/\u00A0/g, " ")
      .replace(/\r\n?/g, "\n")
      .split("\n")
      .map((line) => line.trimEnd())
      .join("\n")
      .replace(/\n{2,}/g, "\n")
      .trim()
  }

  private hasExpectedLexicalContent(editor: HTMLElement, content: string): boolean {
    const expected = this.normalizeLexicalText(content)
    if (!expected) {
      return (
        getEditorText(editor)
          .replace(/[\u200B\u200C\u200D\uFEFF]/g, "")
          .trim().length === 0
      )
    }
    const rendered = typeof editor.innerText === "string" ? editor.innerText : getEditorText(editor)
    return this.normalizeLexicalText(rendered) === expected
  }

  /**
   * 校验 Lexical 编辑器内容并确认通过异步调和后未被模型还原。
   * Lexical 收到 DOM 变更后会在微任务/下一帧按内部 EditorState 重建节点，
   * 命中目标后额外等待 40ms 二次确认，避免出现“同步瞬时清空随即回弹”的假成功。
   */
  private async waitForLexicalEditorContent(
    editor: HTMLElement,
    content: string,
    isCurrentOperation: () => boolean,
    timeoutMs: number,
  ): Promise<boolean> {
    const deadline = Date.now() + timeoutMs
    while (Date.now() <= deadline) {
      if (!isCurrentOperation()) return false
      if (this.hasExpectedLexicalContent(editor, content)) {
        await new Promise((resolve) => setTimeout(resolve, 40))
        if (!isCurrentOperation()) return false
        if (this.hasExpectedLexicalContent(editor, content)) return true
      }
      if (Date.now() >= deadline) break
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    return false
  }

  private selectLexicalEditorContents(editor: HTMLElement): boolean {
    editor.focus()
    if (document.activeElement !== editor && !editor.contains(document.activeElement)) {
      return false
    }

    const doc = editor.ownerDocument
    const selection = doc.getSelection()
    if (!selection) return false

    const walker = doc.createTreeWalker(editor, NodeFilter.SHOW_TEXT)
    let firstText: Node | null = null
    let lastText: Node | null = null
    let current = walker.nextNode()
    while (current) {
      if (!firstText) firstText = current
      lastText = current
      current = walker.nextNode()
    }

    try {
      const range = doc.createRange()
      if (firstText && lastText) {
        range.setStart(firstText, 0)
        range.setEnd(lastText, (lastText.textContent || "").length)
      } else {
        range.selectNodeContents(editor)
      }
      selection.removeAllRanges()
      selection.addRange(range)
    } catch {
      try {
        selection.selectAllChildren(editor)
      } catch {
        return false
      }
    }

    try {
      doc.dispatchEvent(new Event("selectionchange"))
    } catch {
      // ignore
    }
    return true
  }

  private async clearLexicalEditor(
    editor: HTMLElement,
    isCurrentOperation: () => boolean,
  ): Promise<boolean> {
    if (!isCurrentOperation()) return false
    if (this.hasExpectedLexicalContent(editor, "")) {
      await new Promise((resolve) => setTimeout(resolve, 20))
      if (isCurrentOperation() && this.hasExpectedLexicalContent(editor, "")) {
        return true
      }
    }

    // Lexical 内部选区靠 selectionchange 异步同步；execCommand("delete") 与直写 DOM 都会被
    // Lexical reconciler 还原，必须让出事件循环等内部选区同步后再派发模型级删除事件。
    const methods: Array<{
      kind: "beforeinput" | "keydownBackspace" | "cut"
      rounds: number
    }> = [
      { kind: "beforeinput", rounds: 2 },
      { kind: "keydownBackspace", rounds: 2 },
      { kind: "cut", rounds: 1 },
    ]

    for (const { kind, rounds } of methods) {
      for (let round = 0; round < rounds; round++) {
        if (!isCurrentOperation()) return false
        if (!this.selectLexicalEditorContents(editor)) return false
        await new Promise((resolve) => setTimeout(resolve, 30))
        if (!isCurrentOperation()) return false

        try {
          if (kind === "beforeinput") {
            editor.dispatchEvent(
              new InputEvent("beforeinput", {
                bubbles: true,
                cancelable: true,
                composed: true,
                inputType: "deleteContentBackward",
              }),
            )
          } else if (kind === "keydownBackspace") {
            editor.dispatchEvent(
              new KeyboardEvent("keydown", {
                key: "Backspace",
                code: "Backspace",
                keyCode: 8,
                which: 8,
                bubbles: true,
                cancelable: true,
                composed: true,
              }),
            )
          } else {
            editor.dispatchEvent(
              new ClipboardEvent("cut", {
                bubbles: true,
                cancelable: true,
                composed: true,
                clipboardData: new DataTransfer(),
              }),
            )
          }
        } catch {
          // 事件构造不支持时继续尝试下一种模型事件
        }

        if (await this.waitForLexicalEditorContent(editor, "", isCurrentOperation, 240)) {
          return true
        }
      }
    }

    return false
  }

  private async insertLexicalPrompt(
    editor: HTMLElement,
    content: string,
    isCurrentOperation: () => boolean,
  ): Promise<boolean> {
    if (!content) {
      return this.clearLexicalEditor(editor, isCurrentOperation)
    }

    // 实测新版 Gemini（Lexical）：execCommand("insertText") 插入多行时第二行起会在调和时丢失，
    // 必须通过 paste / beforeinput 进入 Lexical 模型；若编辑器原有内容未被覆盖则先模型级清场再试。
    const attempts: Array<"paste" | "beforeinputPaste" | "beforeinputText"> = [
      "paste",
      "beforeinputPaste",
      "beforeinputText",
    ]
    let attempted = false

    for (const attempt of attempts) {
      if (!isCurrentOperation()) return false
      if (attempted && !this.hasExpectedLexicalContent(editor, "")) {
        const cleared = await this.clearLexicalEditor(editor, isCurrentOperation)
        if (!cleared) return false
      }

      if (!this.selectLexicalEditorContents(editor)) return false
      await new Promise((resolve) => setTimeout(resolve, 30))
      if (!isCurrentOperation()) return false
      attempted = true

      try {
        if (attempt === "paste") {
          const dataTransfer = new DataTransfer()
          dataTransfer.setData("text/plain", content)
          editor.dispatchEvent(
            new ClipboardEvent("paste", {
              bubbles: true,
              cancelable: true,
              composed: true,
              clipboardData: dataTransfer,
            }),
          )
        } else if (attempt === "beforeinputPaste") {
          const dataTransfer = new DataTransfer()
          dataTransfer.setData("text/plain", content)
          editor.dispatchEvent(
            new InputEvent("beforeinput", {
              bubbles: true,
              cancelable: true,
              composed: true,
              inputType: "insertFromPaste",
              data: content,
              dataTransfer,
            }),
          )
        } else {
          editor.dispatchEvent(
            new InputEvent("beforeinput", {
              bubbles: true,
              cancelable: true,
              composed: true,
              inputType: "insertText",
              data: content,
            }),
          )
        }
      } catch {
        // 事件构造失败时尝试下一种模型事件
      }

      if (await this.waitForLexicalEditorContent(editor, content, isCurrentOperation, 320)) {
        return true
      }
    }

    return false
  }

  private selectEditorContents(editor: HTMLElement): void {
    const selection = window.getSelection()
    if (!selection) return

    const range = document.createRange()
    range.selectNodeContents(editor)
    selection.removeAllRanges()
    selection.addRange(range)
  }

  async insertPrompt(content: string): Promise<boolean> {
    const operationId = ++this.editorOperationId
    const editor = this.getTextareaElement()
    if (!editor) return false

    if (!editor.isConnected) {
      this.textarea = null
      return false
    }

    const isCurrentOperation = () => operationId === this.editorOperationId && editor.isConnected

    if (this.isLexicalEditor(editor)) {
      return this.insertLexicalPrompt(editor, content, isCurrentOperation)
    }

    editor.focus()
    if (document.activeElement !== editor && !editor.contains(document.activeElement)) {
      console.warn("[Ophel] insertPrompt: focus failed")
      return false
    }

    // 第 1 步：显式将选区落在编辑框内再用 execCommand("insertText")，避免空选区或跨弹窗失焦导致写入偏移
    try {
      this.selectEditorContents(editor)
      const success = document.execCommand("insertText", false, content)
      if (success && this.hasExpectedEditorContent(editor, content)) {
        return true
      }
    } catch {
      // execCommand 不可用时进入降级分支
    }

    // 第 2 步：合成 paste 事件（Quill 原生支持纯文本粘贴并同步 Angular has-input 状态）。
    // Quill 的 Clipboard 模块常在微任务 / 短 timer 后异步写入 Delta，
    // 若同步判定失败立即进入第 3 步直写 DOM，会与异步粘贴竞态导致重复内容或破坏选区状态。
    try {
      if (!isCurrentOperation()) return false
      const hadExpectedBeforePaste = this.hasExpectedEditorContent(editor, content)
      if (hadExpectedBeforePaste && content.trim().length > 0) {
        // 重同步时编辑器里可能残留上一次 DOM 回退写入的相同文本；先清掉旧 DOM，
        // 避免 Quill 异步处理 paste（defaultPrevented === true）前同步读回旧文本造成假成功。
        editor.textContent = ""
      }
      editor.focus()
      this.selectEditorContents(editor)
      const dataTransfer = new DataTransfer()
      dataTransfer.setData("text/plain", content)
      const pasteEvent = new ClipboardEvent("paste", {
        bubbles: true,
        cancelable: true,
        clipboardData: dataTransfer,
      })
      editor.dispatchEvent(pasteEvent)
      if (this.hasExpectedEditorContent(editor, content)) {
        editor.dispatchEvent(new Event("input", { bubbles: true }))
        return true
      }

      const pasteWaitMs = pasteEvent.defaultPrevented ? 200 : 60
      if (await this.waitForEditorContent(editor, content, isCurrentOperation, pasteWaitMs)) {
        editor.dispatchEvent(new Event("input", { bubbles: true }))
        return true
      }
    } catch {
      // ClipboardEvent / DataTransfer 不可用时继续兜底
    }

    if (!isCurrentOperation()) return false

    // 第 3 步：按 Quill 段落结构回退写入 DOM，并触发 input/change 事件
    const lines = content.replace(/\r\n?/g, "\n").split("\n")
    editor.textContent = ""
    const fragment = document.createDocumentFragment()
    for (const line of lines) {
      const paragraph = document.createElement("p")
      if (line.length > 0) {
        paragraph.textContent = line
      } else {
        paragraph.appendChild(document.createElement("br"))
      }
      fragment.appendChild(paragraph)
    }
    editor.appendChild(fragment)
    if (content.length > 0) {
      editor.classList.remove("ql-blank")
    }
    editor.dispatchEvent(
      new InputEvent("input", {
        bubbles: true,
        inputType: "insertText",
        data: content,
      }),
    )
    editor.dispatchEvent(new Event("change", { bubbles: true }))
    return this.hasExpectedEditorContent(editor, content)
  }

  async clearTextarea(): Promise<boolean> {
    const operationId = ++this.editorOperationId
    const initialUrl = window.location.href
    const editor = this.getTextareaElement()
    if (!editor) return false
    if (!editor.isConnected) {
      this.textarea = null
      return false
    }

    if (this.isLexicalEditor(editor)) {
      return this.clearLexicalEditor(
        editor,
        () =>
          operationId === this.editorOperationId &&
          editor.isConnected &&
          window.location.href === initialUrl,
      )
    }

    editor.focus()
    if (document.activeElement === editor || editor.contains(document.activeElement)) {
      try {
        this.selectEditorContents(editor)
        document.execCommand("delete", false, undefined)
      } catch {
        // execCommand 不可用时走下方 Quill DOM 清空兜底
      }
    }

    if (this.hasExpectedEditorContent(editor, "")) {
      return true
    }

    editor.textContent = ""
    const paragraph = document.createElement("p")
    paragraph.appendChild(document.createElement("br"))
    editor.appendChild(paragraph)
    editor.classList.add("ql-blank")
    editor.dispatchEvent(
      new InputEvent("input", {
        bubbles: true,
        inputType: "deleteContentBackward",
        data: null,
      }),
    )
    editor.dispatchEvent(new Event("change", { bubbles: true }))
    return this.hasExpectedEditorContent(editor, "")
  }

  // ==================== 滚动容器 ====================

  getScrollContainer(): HTMLElement | null {
    if (this.isSharePage()) {
      return document.querySelector(
        this.config.sitePrivateSelectors.shareResponseContainer,
      ) as HTMLElement
    }
    let firstMatch: HTMLElement | null = null
    for (const selector of this.config.selectors.scrollContainer) {
      const element = document.querySelector(selector)
      if (!(element instanceof HTMLElement)) continue
      if (!firstMatch) firstMatch = element
      if (element.scrollHeight > element.clientHeight) {
        return element
      }
    }
    return firstMatch || super.getScrollContainer()
  }

  getResponseContainerSelector(): string {
    if (this.isSharePage()) {
      return this.config.sitePrivateSelectors.shareResponseContainer
    }
    return this.config.selectors.responseContainer
  }

  getChatContentSelectors(): string[] {
    return [...this.config.selectors.chatContent]
  }

  // ==================== 大纲提取 ====================

  getUserQuerySelector(): string {
    return this.config.selectors.userQuery
  }

  getOutlineSources(): OutlineSource[] {
    const sources: OutlineSource[] = [
      {
        id: "conversation",
        kind: "conversation",
        label: t("outlineSourceConversation"),
        available: true,
      },
    ]

    const documentOutline = this.extractDeepResearchDocumentOutline(6, false)
    if (documentOutline.length > 0) {
      sources.push({
        id: GEMINI_DOCUMENT_OUTLINE_SOURCE_ID,
        kind: "document",
        label: t("outlineSourceDocument"),
        available: true,
        count: documentOutline.length,
      })
    }

    return sources
  }

  supportsDynamicOutlineSources(): boolean {
    return true
  }

  getOutlineSourcesSignature(): string {
    const hasDocument = this.getDeepResearchDocumentOutlineRoot() !== null
    return `conversation:1|${GEMINI_DOCUMENT_OUTLINE_SOURCE_ID}:${hasDocument ? 1 : 0}`
  }

  private getDeepResearchDocumentContentId(root: Element): string {
    this.ensureDeepResearchDocumentContentObserved(root)
    const cached = this.deepResearchDocumentContentIds.get(root)
    if (cached && !this.deepResearchDocumentContentDirtyRoots.has(root)) return cached

    const content = (root.textContent ?? "").replace(/\s+/g, " ").trim()
    const id = `${GEMINI_DOCUMENT_OUTLINE_SOURCE_ID}:${hashTextForCache(content)}`
    this.deepResearchDocumentContentIds.set(root, id)
    this.deepResearchDocumentContentDirtyRoots.delete(root)
    return id
  }

  private ensureDeepResearchDocumentContentObserved(root: Element): void {
    if (this.observedDeepResearchDocumentRoots.includes(root)) return

    if (!this.deepResearchDocumentContentObserver) {
      this.deepResearchDocumentContentObserver = new MutationObserver((mutations) => {
        for (const mutation of mutations) {
          const dirtyRoot = this.observedDeepResearchDocumentRoots.find(
            (candidate) => candidate === mutation.target || candidate.contains(mutation.target),
          )
          if (dirtyRoot) this.deepResearchDocumentContentDirtyRoots.add(dirtyRoot)
        }
      })
    }

    const liveRoots = this.observedDeepResearchDocumentRoots.filter(
      (candidate) => candidate.isConnected,
    )
    if (liveRoots.length !== this.observedDeepResearchDocumentRoots.length) {
      this.deepResearchDocumentContentObserver.disconnect()
      this.observedDeepResearchDocumentRoots = liveRoots
      for (const candidate of liveRoots) {
        this.deepResearchDocumentContentObserver.observe(
          candidate,
          DEEP_RESEARCH_CONTENT_OBSERVE_INIT,
        )
      }
    }

    this.observedDeepResearchDocumentRoots.push(root)
    this.deepResearchDocumentContentObserver.observe(root, DEEP_RESEARCH_CONTENT_OBSERVE_INIT)
  }

  getOutlineContentId(sourceId: string): string {
    if (sourceId !== GEMINI_DOCUMENT_OUTLINE_SOURCE_ID) return sourceId

    const root = this.getDeepResearchDocumentOutlineRoot()
    return root
      ? this.getDeepResearchDocumentContentId(root)
      : `${GEMINI_DOCUMENT_OUTLINE_SOURCE_ID}:closed`
  }

  getOutlineNavigationContext(sourceId = "conversation"): OutlineNavigationContext | null {
    if (sourceId !== GEMINI_DOCUMENT_OUTLINE_SOURCE_ID) return null

    const root = this.getDeepResearchDocumentOutlineRoot()
    return {
      key: `${this.getSiteInstanceKey()}:${this.getSessionId()}:${this.getOutlineContentId(sourceId)}`,
      container: root ? this.getOutlineScrollContainer(sourceId) : null,
    }
  }

  extractOutlineForSource(
    sourceId: string,
    maxLevel = 6,
    includeUserQueries = false,
    showWordCount = false,
  ): OutlineItem[] {
    if (sourceId === GEMINI_DOCUMENT_OUTLINE_SOURCE_ID) {
      return this.extractDeepResearchDocumentOutline(maxLevel, showWordCount)
    }

    return this.extractOutline(maxLevel, includeUserQueries, showWordCount)
  }

  /**
   * 清理用户提问元素，移除辅助可访问性节点（仅供导出提取附件等需要完整 DOM 子树时使用）。
   */
  private sanitizeUserQueryElement(element: Element): Element {
    const clone = element.cloneNode(true) as Element
    const hiddenNodes = clone.querySelectorAll(this.config.sitePrivateSelectors.visuallyHidden)
    hiddenNodes.forEach((node) => node.remove())
    return clone
  }

  /**
   * 使用 TreeWalker 直接拼接文本并跳过辅助隐藏节点（如 .cdk-visually-hidden），
   * 语义与 extractTextWithLineBreaks(sanitizeUserQueryElement(el)) 完全等价，
   * 但彻底消除流式期大纲/书签高频刷新时对全部历史 <user-query> 的 cloneNode(true) 深克隆。
   */
  private extractTextWithLineBreaksExcludingHidden(root: Element, hiddenSelector: string): string {
    if (hiddenSelector && root.closest(hiddenSelector)) {
      return ""
    }

    const result: string[] = []
    const blockStack: Element[] = []
    const ownerDoc = root.ownerDocument || document
    const walker = ownerDoc.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        if (node.nodeType === Node.ELEMENT_NODE) {
          const el = node as Element
          if (hiddenSelector && el.matches(hiddenSelector)) {
            return NodeFilter.FILTER_REJECT
          }
          const tag = el.tagName.toLowerCase()
          if (tag === "br" || GEMINI_TEXT_BLOCK_TAGS.has(tag)) {
            return NodeFilter.FILTER_ACCEPT
          }
          return NodeFilter.FILTER_SKIP
        }
        return NodeFilter.FILTER_ACCEPT
      },
    })

    let current = walker.nextNode()
    while (current) {
      while (blockStack.length > 0 && !blockStack[blockStack.length - 1].contains(current)) {
        blockStack.pop()
        if (result.length > 0 && !result[result.length - 1].endsWith("\n")) {
          result.push("\n")
        }
      }

      if (current.nodeType === Node.TEXT_NODE) {
        const text = current.textContent || ""
        if (text) {
          result.push(text)
        }
      } else if (current.nodeType === Node.ELEMENT_NODE) {
        const el = current as Element
        const tag = el.tagName.toLowerCase()
        if (tag === "br") {
          result.push("\n")
        } else {
          blockStack.push(el)
        }
      }

      current = walker.nextNode()
    }

    return result
      .join("")
      .replace(/\n{3,}/g, "\n\n")
      .trim()
  }

  private extractPlainTextExcludingHidden(root: Element, hiddenSelector: string): string {
    if (!hiddenSelector || !root.querySelector(hiddenSelector)) {
      return root.textContent || ""
    }

    const parts: string[] = []
    const ownerDoc = root.ownerDocument || document
    const walker = ownerDoc.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        if (node.nodeType === Node.ELEMENT_NODE) {
          return (node as Element).matches(hiddenSelector)
            ? NodeFilter.FILTER_REJECT
            : NodeFilter.FILTER_SKIP
        }
        return NodeFilter.FILTER_ACCEPT
      },
    })

    let current = walker.nextNode()
    while (current) {
      const text = current.textContent || ""
      if (text) parts.push(text)
      current = walker.nextNode()
    }
    return parts.join("")
  }

  extractUserQueryText(element: Element): string {
    const hiddenSelector = this.config.sitePrivateSelectors.visuallyHidden
    const queryText = element.querySelector(this.config.sitePrivateSelectors.userQueryText)
    const target = queryText || element
    return this.extractTextWithLineBreaksExcludingHidden(target, hiddenSelector)
  }

  /**
   * 从用户提问元素中提取原始 Markdown 文本
   * Gemini 标准版：将按行拆分的 .query-text-line 合并为完整 Markdown
   */
  extractUserQueryMarkdown(element: Element): string {
    const hiddenSelector = this.config.sitePrivateSelectors.visuallyHidden
    const rawLines = Array.from(
      element.querySelectorAll(this.config.sitePrivateSelectors.userQueryLine),
    )
    const lines = hiddenSelector
      ? rawLines.filter((line) => !line.closest(hiddenSelector))
      : rawLines
    if (lines.length === 0) {
      // 回退：使用 extractUserQueryText
      return this.extractUserQueryText(element)
    }

    const textLines = lines.map((line) => {
      const lineText = this.extractPlainTextExcludingHidden(line, hiddenSelector)
      // 空行（只有 <br>）
      if (line.querySelector("br") && lineText.trim() === "") {
        return ""
      }
      // 只去行尾空格，保留行首空格（代码缩进）
      return lineText.trimEnd()
    })

    // Gemini 会在每行 textContent 前统一加若干个前导空格作为包装，
    // 通过 dedent（去掉所有行共有的最小前导空格数）抵消，保留相对缩进
    const nonEmptyLines = textLines.filter((l) => l.trim() !== "")
    if (nonEmptyLines.length > 0) {
      const minIndent = nonEmptyLines.reduce((min, line) => {
        const match = line.match(/^(\s*)/)
        return Math.min(min, match ? match[1].length : 0)
      }, Infinity)
      if (minIndent > 0 && isFinite(minIndent)) {
        return textLines.map((line) => (line === "" ? "" : line.slice(minIndent))).join("\n")
      }
    }

    return textLines.join("\n")
  }

  extractUserQueryExportContent(element: Element): string {
    return this.extractUserQueryExportContentWithAssets(element)
  }

  private extractUserQueryExportContentWithAssets(
    element: Element,
    collector?: GeminiExportAssetCollector,
  ): string {
    const sanitized = this.sanitizeUserQueryElement(element)
    const imageMarkdown = this.extractUserQueryImageMarkdown(sanitized, collector)
    const fileMarkdown = this.extractUserQueryFileMarkdown(sanitized, collector)
    const markdown = this.extractUserQueryMarkdown(sanitized).trim()
    const textContent = markdown || this.extractUserQueryText(sanitized).trim()

    if (imageMarkdown.length === 0 && fileMarkdown.length === 0) {
      return textContent
    }

    const fileBlock =
      fileMarkdown.length > 0 ? `${t("exportAttachmentsLabel")}:\n${fileMarkdown.join("\n")}` : ""

    return [imageMarkdown.join("\n\n"), fileBlock, textContent].filter(Boolean).join("\n\n")
  }

  private async extractUserQueryExportContentWithResolvedAssets(
    element: Element,
    collector: GeminiExportAssetCollector,
  ): Promise<string> {
    const sanitized = this.sanitizeUserQueryElement(element)
    const imageMarkdown = this.extractUserQueryImageMarkdown(sanitized, collector)
    const fileMarkdown = await this.extractUserQueryFileMarkdownWithResolvedAssets(
      element,
      sanitized,
      collector,
    )
    const markdown = this.extractUserQueryMarkdown(sanitized).trim()
    const textContent = markdown || this.extractUserQueryText(sanitized).trim()

    if (imageMarkdown.length === 0 && fileMarkdown.length === 0) {
      return textContent
    }

    const fileBlock =
      fileMarkdown.length > 0 ? `${t("exportAttachmentsLabel")}:\n${fileMarkdown.join("\n")}` : ""

    return [imageMarkdown.join("\n\n"), fileBlock, textContent].filter(Boolean).join("\n\n")
  }

  async prepareConversationExport(_context: ExportLifecycleContext): Promise<unknown> {
    await this.loadCompleteExportHistory()

    this.exportOpenedCanvasPanels.clear()
    await this.prepareImagesForExport(_context)

    const state: GeminiExportLifecycleState = {
      openedDeepResearchPanel: false,
    }

    if (this.isDeepResearchAppPage() && !this.getDeepResearchAppDocumentElement()) {
      state.openedDeepResearchPanel = await this.openDeepResearchAppDocumentPanel()
    }

    return state
  }

  private async loadCompleteExportHistory(): Promise<void> {
    if (!this.isUserConversationPage()) return

    const result = await loadCompleteHistoryForExport({
      adapter: this,
      waitMs: 800,
      maxRounds: 60,
      stableRounds: 4,
      wheelDeltaY: -900,
      getSignature: (container) => this.getExportHistoryLoadSignature(container),
    })

    if (!result.success) {
      console.warn("[GeminiAdapter] Export history load reached max rounds before stabilizing", {
        rounds: result.rounds,
        stableRounds: result.stableRounds,
        finalHeight: result.finalHeight,
      })
    }
  }

  private getExportHistoryLoadSignature(container: HTMLElement): string {
    const privateSelectors = this.config.sitePrivateSelectors
    const messageSelector = [
      this.config.selectors.userQuery,
      this.config.selectors.assistantResponse,
    ].join(", ")
    const root =
      document.querySelector(this.getResponseContainerSelector()) || this.getScrollContainer()
    const messages = root
      ? Array.from(root.querySelectorAll(messageSelector)).filter(
          (element) => !element.closest(privateSelectors.immersivePanel),
        )
      : []

    const firstMessage = messages[0]
    const lastMessage = messages[messages.length - 1]

    return [
      container.scrollHeight,
      container.clientHeight,
      container.scrollTop,
      messages.length,
      firstMessage ? this.getExportHistoryMessageMarker(firstMessage) : "",
      lastMessage ? this.getExportHistoryMessageMarker(lastMessage) : "",
    ].join(":")
  }

  private getExportHistoryMessageMarker(element: Element): string {
    const source = element.closest(this.config.sitePrivateSelectors.exportMessageSource) || element
    const id =
      source.id ||
      source.getAttribute("data-message-id") ||
      source.getAttribute("data-test-id") ||
      source.getAttribute("aria-label")

    if (id) return id

    return (source.textContent || "").replace(/\s+/g, " ").trim().slice(0, 120)
  }

  async restoreConversationAfterExport(
    _context: ExportLifecycleContext,
    state: unknown,
  ): Promise<void> {
    this.clearPreparedExportImageMetadata()

    if (this.isGeminiExportLifecycleState(state) && state.openedDeepResearchPanel) {
      await this.closeDeepResearchAppDocumentPanel()
    }

    if (this.exportOpenedCanvasPanels.size > 0) {
      for (const panel of this.exportOpenedCanvasPanels) {
        await this.closeGeminiCanvasPanel(panel)
      }
      this.exportOpenedCanvasPanels.clear()
    }
  }

  private async prepareImagesForExport(context: ExportLifecycleContext): Promise<void> {
    this.clearPreparedExportImageMetadata()

    const privateSelectors = this.config.sitePrivateSelectors
    const userQueryImages = privateSelectors.userQueryImage.map(
      (selector) => `${this.config.selectors.userQuery} ${selector}`,
    )

    const images = Array.from(
      document.querySelectorAll(
        [
          `${this.config.selectors.assistantResponse} img`,
          `${privateSelectors.sharePage} ${privateSelectors.shareAssistantMarkdown} img`,
          ...userQueryImages,
        ].join(", "),
      ),
    ).filter((node): node is HTMLImageElement => node instanceof HTMLImageElement)

    for (const image of images) {
      try {
        const exportSrc = await this.resolvePreparedExportImageSrc(image, context)
        if (!exportSrc) continue
        image.setAttribute(GEMINI_EXPORT_IMAGE_SRC_ATTR, exportSrc)
      } catch (error) {
        console.warn("[GeminiAdapter] Failed to prepare export image source", error)
      }
    }
  }

  private clearPreparedExportImageMetadata(): void {
    document.querySelectorAll(`[${GEMINI_EXPORT_IMAGE_SRC_ATTR}]`).forEach((node) => {
      node.removeAttribute(GEMINI_EXPORT_IMAGE_SRC_ATTR)
    })
  }

  private extractUserQueryImageMarkdown(
    element: Element,
    collector?: GeminiExportAssetCollector,
  ): string[] {
    const images = Array.from(
      element.querySelectorAll(this.config.sitePrivateSelectors.userQueryImage.join(", ")),
    ).filter((node): node is HTMLImageElement => node instanceof HTMLImageElement)
    const imageMarkdown: string[] = []
    const seenSources = new Set<string>()

    for (const image of images) {
      const source = this.getPreparedExportImageSrc(image)
      if (!source || seenSources.has(source)) continue

      seenSources.add(source)
      const alt = (image.alt || "uploaded image").replace(/\s+/g, " ").trim()
      const escapedAlt = alt.replace(/[[\]]/g, "\\$&")
      const assetPath = collector
        ? this.addImageExportAsset(collector, source, escapedAlt || "uploaded image")
        : source
      imageMarkdown.push(`![${escapedAlt || "uploaded image"}](${assetPath})`)
    }

    return imageMarkdown
  }

  private addImageExportAsset(
    collector: GeminiExportAssetCollector,
    source: string,
    alt: string,
  ): string {
    const existingPath = collector.imagePathsBySource.get(source)
    if (existingPath) return existingPath

    const index = collector.imagePathsBySource.size + 1
    const extension = this.getImageExportExtension(source)
    const requestedName = `gemini-image-${String(index).padStart(3, "0")}.${extension}`
    const path = this.createUniqueGeminiExportPath(`assets/images/${requestedName}`, collector)
    const name = path.split("/").pop() || requestedName

    collector.imagePathsBySource.set(source, path)
    collector.assets.push({
      id: `gemini-image-${index}`,
      name,
      relativePath: path,
      mimeType: this.getImageExportMimeType(source, extension),
      kind: "image",
      content: source.startsWith("data:image/") ? this.dataUrlToExportBlob(source) : undefined,
      sourceUrl: source.startsWith("data:image/") ? undefined : source,
      description: alt,
    })

    return path
  }

  private getImageExportExtension(source: string): string {
    if (source.startsWith("data:image/")) {
      const match = source.match(/^data:image\/([a-zA-Z0-9.+-]+)[;,]/)
      return this.normalizeImageExtension(match?.[1] || "png")
    }

    try {
      const pathname = new URL(source, window.location.href).pathname
      const extension = pathname.match(/\.([a-zA-Z0-9]+)$/)?.[1]
      return this.normalizeImageExtension(extension || "png")
    } catch {
      return "png"
    }
  }

  private normalizeImageExtension(value: string): string {
    const extension = value
      .toLowerCase()
      .replace(/^jpg$/, "jpeg")
      .replace(/^svg\+xml$/, "svg")
    if (["png", "jpeg", "webp", "gif", "avif", "svg"].includes(extension)) {
      return extension === "jpeg" ? "jpg" : extension
    }
    return "png"
  }

  private getImageExportMimeType(source: string, extension: string): string {
    if (source.startsWith("data:image/")) {
      return source.slice(5, source.indexOf(";"))
    }

    if (extension === "svg") return "image/svg+xml"
    return extension === "jpg" ? "image/jpeg" : `image/${extension}`
  }

  private dataUrlToExportBlob(dataUrl: string): Blob {
    const [header, payload = ""] = dataUrl.split(",", 2)
    const mimeType = header.match(/^data:([^;]+)/)?.[1] || "application/octet-stream"
    const isBase64 = /;base64/i.test(header)

    if (!isBase64) {
      return new Blob([decodeURIComponent(payload)], { type: mimeType })
    }

    const binary = atob(payload)
    const bytes = new Uint8Array(binary.length)
    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.charCodeAt(index)
    }
    return new Blob([bytes], { type: mimeType })
  }

  private extractUserQueryFileMarkdown(
    element: Element,
    collector?: GeminiExportAssetCollector,
  ): string[] {
    const files = Array.from(
      element.querySelectorAll(this.config.sitePrivateSelectors.uploadedFile),
    )
    const fileMarkdown: string[] = []
    const seenFiles = new Set<string>()

    for (const file of files) {
      const name = this.extractUserQueryFileName(file)
      if (!name) continue

      const type = this.extractUserQueryFileType(file)
      const label = type && !this.fileNameEndsWithType(name, type) ? `${name} (${type})` : name
      const href = this.extractUserQueryFileHref(file)
      const assetPath =
        href && collector ? this.addFileExportAsset(collector, href, name, type || undefined) : href
      const markdown = assetPath
        ? `- [${this.escapeMarkdownLinkText(label)}](${assetPath})`
        : `- ${label}`

      if (seenFiles.has(markdown)) continue

      seenFiles.add(markdown)
      fileMarkdown.push(markdown)
    }

    return fileMarkdown
  }

  private async extractUserQueryFileMarkdownWithResolvedAssets(
    sourceElement: Element,
    sanitizedElement: Element,
    collector: GeminiExportAssetCollector,
  ): Promise<string[]> {
    const sourceFiles = Array.from(
      sourceElement.querySelectorAll(this.config.sitePrivateSelectors.uploadedFile),
    )
    const sanitizedFiles = Array.from(
      sanitizedElement.querySelectorAll(this.config.sitePrivateSelectors.uploadedFile),
    )
    const fileMarkdown: string[] = []
    const seenFiles = new Set<string>()

    for (let index = 0; index < sanitizedFiles.length; index += 1) {
      const file = sanitizedFiles[index]
      const sourceFile = sourceFiles[index] || null
      const name = this.extractUserQueryFileName(file)
      if (!name) continue

      const type = this.extractUserQueryFileType(file)
      const label = type && !this.fileNameEndsWithType(name, type) ? `${name} (${type})` : name
      const href = this.extractUserQueryFileHref(file)
      let assetPath = href ? this.addFileExportAsset(collector, href, name, type || undefined) : ""

      if (!assetPath && sourceFile) {
        const viewerDocument = await this.extractUserQueryViewerDocument(sourceFile, name)
        if (viewerDocument) {
          assetPath = this.addInlineDocumentExportAsset(
            collector,
            viewerDocument.content,
            viewerDocument.name || name,
            viewerDocument.mimeType,
          )
        }
      }

      const markdown = assetPath
        ? `- [${this.escapeMarkdownLinkText(label)}](${assetPath})`
        : `- ${label}`

      if (seenFiles.has(markdown)) continue

      seenFiles.add(markdown)
      fileMarkdown.push(markdown)
    }

    return fileMarkdown
  }

  private addInlineDocumentExportAsset(
    collector: GeminiExportAssetCollector,
    content: string,
    requestedName: string,
    mimeType?: string,
  ): string {
    const filename = this.ensureExportFilenameExtension(
      this.sanitizeGeminiExportFilename(requestedName || "gemini-document"),
      "",
      mimeType || "text/plain",
    )
    const existing = collector.assets.find(
      (asset) => asset.kind === "document" && asset.name === filename && asset.content === content,
    )
    if (existing?.relativePath) return existing.relativePath

    const path = this.createUniqueGeminiExportPath(`assets/documents/${filename}`, collector)
    const name = path.split("/").pop() || filename

    collector.assets.push({
      id: `gemini-document-${collector.assets.length + 1}`,
      name,
      relativePath: path,
      mimeType: mimeType || this.getExportAssetMimeType("", name, "document"),
      kind: "document",
      content,
      description: requestedName || undefined,
    })

    return path
  }

  private async extractUserQueryViewerDocument(
    file: Element,
    fallbackName: string,
  ): Promise<{ name: string; mimeType?: string; content: string } | null> {
    const trigger = this.getUserQueryFilePreviewTrigger(file)
    if (!trigger) return null

    const previousViewer = document.querySelector(this.config.sitePrivateSelectors.driveViewer)
    trigger.scrollIntoView({ block: "center", inline: "nearest", behavior: "auto" })
    await new Promise((resolve) => setTimeout(resolve, 50))
    this.simulateClick(trigger)
    trigger.click()

    let viewer = (await this.waitForDriveViewer(previousViewer)) || previousViewer
    if (!viewer && file instanceof HTMLElement && file !== trigger) {
      this.simulateClick(file)
      file.click()
      viewer = (await this.waitForDriveViewer(previousViewer)) || previousViewer
    }
    if (!viewer) return null

    try {
      const viewerDocument = await this.waitForDriveViewerDocument(viewer, fallbackName)
      if (!viewerDocument) {
        console.warn("[GeminiAdapter] Failed to extract uploaded file viewer document", {
          name: fallbackName,
          viewerTextContainers: document.querySelectorAll(
            `${this.config.sitePrivateSelectors.immersivePanel} ${this.config.sitePrivateSelectors.driveViewerTextContent}`,
          ).length,
          visibleViewers: Array.from(
            document.querySelectorAll(this.config.sitePrivateSelectors.driveViewer),
          ).filter((panel) => this.isVisible(panel)).length,
        })
      }
      return viewerDocument
        ? {
            name: viewerDocument.name || fallbackName,
            mimeType: viewerDocument.mimeType,
            content: viewerDocument.content,
          }
        : null
    } finally {
      await this.closeDriveViewer(viewer)
    }
  }

  private getUserQueryFilePreviewTrigger(file: Element): HTMLElement | null {
    const candidates = [
      file.matches("button, [role='button']") ? file : null,
      file.querySelector("button"),
      file.querySelector("[role='button']"),
      file.querySelector(".new-file-preview-file"),
      file.querySelector(".clickable"),
      file.matches(".clickable") ? file : null,
    ]

    return (
      candidates.find((candidate): candidate is HTMLElement => candidate instanceof HTMLElement) ||
      null
    )
  }

  private async waitForDriveViewer(
    previousViewer: Element | null,
    timeoutMs = 3000,
  ): Promise<Element | null> {
    const startedAt = Date.now()
    while (Date.now() - startedAt < timeoutMs) {
      const viewers = Array.from(
        document.querySelectorAll(this.config.sitePrivateSelectors.driveViewer),
      )
      const viewer = viewers.find((candidate) => candidate !== previousViewer)
      if (viewer) return viewer
      if (!previousViewer && viewers[0]) return viewers[0]
      await new Promise((resolve) => setTimeout(resolve, 100))
    }

    return null
  }

  private async waitForDriveViewerDocument(
    viewer: Element,
    expectedName: string,
    timeoutMs = 5000,
  ): Promise<{ name: string; mimeType?: string; content: string } | null> {
    const startedAt = Date.now()
    while (Date.now() - startedAt < timeoutMs) {
      const contentElement = this.findActiveDriveViewerTextContent(expectedName) || null
      const content = this.decodeDriveViewerText(contentElement?.textContent || "")
      if (content) {
        const owner =
          contentElement?.closest(this.config.sitePrivateSelectors.driveViewerOwner) || viewer
        return {
          name: this.extractDriveViewerDocumentName(owner),
          mimeType: this.extractDriveViewerDocumentMimeType(owner),
          content,
        }
      }

      const error = Array.from(
        viewer.querySelectorAll(this.config.sitePrivateSelectors.driveViewerError),
      ).find((node) => this.isVisible(node))
      if (error) {
        return null
      }

      await new Promise((resolve) => setTimeout(resolve, 100))
    }

    return null
  }

  private findActiveDriveViewerTextContent(expectedName: string): Element | null {
    const panels = Array.from(
      document.querySelectorAll(this.config.sitePrivateSelectors.driveViewer),
    )
    const expectedBaseName = expectedName.replace(/\.[A-Za-z0-9]{1,10}$/, "")

    const matchingPanel =
      panels.find((panel) => {
        const name = this.extractDriveViewerDocumentName(panel)
        return (
          name === expectedName ||
          name === expectedBaseName ||
          name.startsWith(`${expectedBaseName}.`) ||
          expectedName.startsWith(`${name}.`)
        )
      }) || panels[panels.length - 1]

    const candidates = Array.from(
      (matchingPanel || document).querySelectorAll(
        this.config.sitePrivateSelectors.driveViewerTextCandidate,
      ),
    )

    return (
      candidates.find((candidate) => this.isVisible(candidate)) ||
      candidates.find((candidate) => this.decodeDriveViewerText(candidate.textContent || "")) ||
      null
    )
  }

  private decodeDriveViewerText(value: string): string {
    return value.replace(/\r\n/g, "\n").trim()
  }

  private extractDriveViewerDocumentName(viewer: Element): string {
    const info = this.parseDriveActiveItemInfo(viewer)
    const toolstripName = this.getNormalizedText(
      viewer.querySelector(this.config.sitePrivateSelectors.driveViewerName),
    )
    return info?.title || toolstripName || ""
  }

  private extractDriveViewerDocumentMimeType(viewer: Element): string | undefined {
    return this.parseDriveActiveItemInfo(viewer)?.mimeType
  }

  private parseDriveActiveItemInfo(viewer: Element): { title?: string; mimeType?: string } | null {
    const info = Array.from(
      viewer.querySelectorAll(this.config.sitePrivateSelectors.driveActiveItemInfo),
    )
      .map((node) => node.textContent?.trim() || "")
      .find((text) => text.startsWith("{") && text.includes('"title"'))
    if (!info) return null

    try {
      const parsed = JSON.parse(info) as { title?: string; mimeType?: string }
      return parsed && typeof parsed === "object" ? parsed : null
    } catch {
      return null
    }
  }

  private async closeDriveViewer(viewer: Element): Promise<void> {
    const closeButton = viewer.querySelector(
      this.config.sitePrivateSelectors.driveViewerCloseButton,
    )
    if (closeButton instanceof HTMLElement) {
      this.simulateClick(closeButton)
      closeButton.click()
      await new Promise((resolve) => setTimeout(resolve, 150))
    }
  }

  private addFileExportAsset(
    collector: GeminiExportAssetCollector,
    source: string,
    requestedName: string,
    mimeHint?: string,
    kind: ExportAsset["kind"] = "file",
  ): string {
    const existingPath = collector.filePathsBySource.get(source)
    if (existingPath) return existingPath

    const filename = this.ensureExportFilenameExtension(
      this.sanitizeGeminiExportFilename(requestedName || "gemini-file"),
      source,
      mimeHint,
    )
    const path = this.createUniqueGeminiExportPath(`assets/files/${filename}`, collector)
    const name = path.split("/").pop() || filename
    const mimeType = this.getExportAssetMimeType(source, mimeHint || name, kind)

    collector.filePathsBySource.set(source, path)
    collector.assets.push({
      id: `gemini-${kind || "file"}-${collector.filePathsBySource.size}`,
      name,
      relativePath: path,
      mimeType,
      kind,
      content: source.startsWith("data:") ? this.dataUrlToExportBlob(source) : undefined,
      sourceUrl: source.startsWith("data:") ? undefined : source,
      description: requestedName || undefined,
    })

    return path
  }

  private sanitizeGeminiExportFilename(value: string): string {
    return value
      .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_")
      .replace(/\s+/g, " ")
      .trim()
      .substring(0, 120)
  }

  private ensureExportFilenameExtension(
    filename: string,
    source: string,
    mimeHint?: string,
  ): string {
    const cleanName = filename || "gemini-file"
    if (/\.[A-Za-z0-9]{1,10}$/.test(cleanName)) return cleanName

    const extension =
      this.getExportAssetExtension(source) || this.getExtensionFromMimeType(mimeHint || "")
    return extension ? `${cleanName}.${extension}` : cleanName
  }

  private getExportAssetExtension(source: string): string {
    if (source.startsWith("data:")) {
      const mimeType = source.match(/^data:([^;,]+)/)?.[1] || ""
      return this.getExtensionFromMimeType(mimeType)
    }

    try {
      const pathname = new URL(source, window.location.href).pathname
      return pathname.match(/\.([A-Za-z0-9]{1,10})$/)?.[1]?.toLowerCase() || ""
    } catch {
      return ""
    }
  }

  private getExportAssetMimeType(
    source: string,
    hint: string,
    kind: ExportAsset["kind"],
  ): string | undefined {
    if (source.startsWith("data:")) {
      return source.match(/^data:([^;,]+)/)?.[1] || undefined
    }

    const lowerHint = hint.toLowerCase()
    const extension = lowerHint.match(/\.([a-z0-9]{1,10})$/)?.[1] || lowerHint
    const fromExtension = extension ? this.getMimeTypeFromExtension(extension) : ""
    if (fromExtension) return fromExtension

    if (kind === "audio") return "audio/mpeg"
    if (kind === "video") return "video/mp4"
    return undefined
  }

  private getMimeTypeFromExtension(extension: string): string {
    const normalized = extension.toLowerCase()
    const mimeTypes: Record<string, string> = {
      avif: "image/avif",
      csv: "text/csv",
      gif: "image/gif",
      htm: "text/html",
      html: "text/html",
      jpeg: "image/jpeg",
      jpg: "image/jpeg",
      json: "application/json",
      m4a: "audio/mp4",
      md: "text/markdown;charset=utf-8",
      mp3: "audio/mpeg",
      mp4: "video/mp4",
      ogg: "audio/ogg",
      pdf: "application/pdf",
      png: "image/png",
      txt: "text/plain;charset=utf-8",
      wav: "audio/wav",
      webm: "video/webm",
      webp: "image/webp",
    }
    return mimeTypes[normalized] || ""
  }

  private getExtensionFromMimeType(mimeType: string): string {
    const normalized = mimeType.toLowerCase().split(";")[0].trim()
    const extensions: Record<string, string> = {
      "application/json": "json",
      "application/pdf": "pdf",
      "audio/mpeg": "mp3",
      "audio/mp4": "m4a",
      "audio/ogg": "ogg",
      "audio/wav": "wav",
      "image/avif": "avif",
      "image/gif": "gif",
      "image/jpeg": "jpg",
      "image/png": "png",
      "image/svg+xml": "svg",
      "image/webp": "webp",
      "text/csv": "csv",
      "text/html": "html",
      "text/markdown": "md",
      "text/plain": "txt",
      "video/mp4": "mp4",
      "video/webm": "webm",
    }
    return extensions[normalized] || ""
  }

  private extractUserQueryFileName(file: Element): string {
    const ariaName = this.extractUserQueryFileAriaName(file)
    if (ariaName) return ariaName

    const visibleCandidates = this.config.sitePrivateSelectors.uploadedFileName.map((selector) =>
      this.getNormalizedText(file.querySelector(selector)),
    )

    return visibleCandidates.find(Boolean) || ""
  }

  private extractUserQueryFileAriaName(file: Element): string {
    const candidates = Array.from(
      file.querySelectorAll(this.config.sitePrivateSelectors.uploadedFileAriaAction),
    )
      .map((node) => node.getAttribute("aria-label") || "")
      .map((value) => value.replace(/\s+/g, " ").trim())
      .filter(Boolean)

    return (
      candidates.find((candidate) => !GEMINI_UNAVAILABLE_SHARED_FILE_HINT_REGEX.test(candidate)) ||
      ""
    )
  }

  private extractUserQueryFileType(file: Element): string {
    const explicitType = this.getNormalizedText(
      file.querySelector(this.config.sitePrivateSelectors.uploadedFileType),
    )
    if (explicitType) return explicitType

    const iconAlt = file
      .querySelector(this.config.sitePrivateSelectors.uploadedFileIcon)
      ?.getAttribute("alt")
    return (iconAlt || "")
      .replace(/icon|图标|圖標|アイコン|아이콘|símbolo|ícone|symbol|значок/gi, "")
      .replace(/\s+/g, " ")
      .trim()
  }

  private fileNameEndsWithType(name: string, type: string): boolean {
    const normalizedName = name.toLowerCase()
    const normalizedType = type.replace(/^\./, "").toLowerCase()
    return normalizedType ? normalizedName.endsWith(`.${normalizedType}`) : false
  }

  private extractUserQueryFileHref(file: Element): string {
    const links = Array.from(file.querySelectorAll("a[href]")).filter(
      (node): node is HTMLAnchorElement => node instanceof HTMLAnchorElement,
    )

    for (const link of links) {
      const href = this.normalizeExportAssetUrl(link.href || link.getAttribute("href") || "")
      if (this.isDownloadableExportAssetUrl(href)) return href
    }

    return ""
  }

  private escapeMarkdownLinkText(value: string): string {
    return value.replace(/[[\]]/g, "\\$&")
  }

  private getPreparedExportImageSrc(image: HTMLImageElement): string {
    const displayedProcessedSource = this.getDisplayedProcessedImageDataUrl(image)
    if (displayedProcessedSource) return displayedProcessedSource

    const directCandidates = [
      image.getAttribute(GEMINI_EXPORT_IMAGE_SRC_ATTR) || "",
      image.getAttribute("data-ophel-wm-source") || "",
      image.currentSrc || "",
      image.src || "",
      image.getAttribute("src") || "",
    ]

    for (const rawCandidate of directCandidates) {
      const candidate = this.normalizeExportImageUrl(rawCandidate)
      if (this.isStablePreparedExportImageUrl(candidate)) {
        return candidate
      }
    }

    return ""
  }

  private async resolvePreparedExportImageSrc(
    image: HTMLImageElement,
    context: ExportLifecycleContext,
  ): Promise<string> {
    const watermarkRemovedSource = await this.resolveWatermarkRemovedExportImageSrc(image)
    if (watermarkRemovedSource) {
      return watermarkRemovedSource
    }

    const directCandidates = [this.getPreparedExportImageSrc(image)]
    const fallbackCandidates = [
      image.getAttribute(GEMINI_EXPORT_IMAGE_SRC_ATTR) || "",
      image.getAttribute("data-ophel-wm-source") || "",
      image.currentSrc || "",
      image.src || "",
      image.getAttribute("src") || "",
    ]

    for (const rawCandidate of directCandidates) {
      const candidate = this.normalizeExportImageUrl(rawCandidate)
      if (!candidate) continue

      if (this.shouldInlineUserQueryImageForExport(image, context)) {
        return this.resolveExportImageDataUrl(candidate, image)
      }

      if (this.isStablePreparedExportImageUrl(candidate)) {
        return candidate
      }
    }

    const blobCandidate = fallbackCandidates
      .map((candidate) => this.normalizeExportImageUrl(candidate))
      .find((candidate) => candidate.startsWith("blob:"))

    if (!blobCandidate) {
      return ""
    }

    return this.convertBlobUrlToDataUrl(blobCandidate, image)
  }

  private shouldTryWatermarkRemovalForExport(image: HTMLImageElement): boolean {
    const privateSelectors = this.config.sitePrivateSelectors
    if (image.closest(this.config.selectors.userQuery)) return false
    if (image.closest(this.config.selectors.assistantResponse)) {
      return image.closest(privateSelectors.exportImageScope.join(", ")) !== null
    }
    return (
      image.closest(`${privateSelectors.sharePage} ${privateSelectors.shareAssistantMarkdown}`) !==
      null
    )
  }

  private getDisplayedProcessedImageDataUrl(image: HTMLImageElement): string {
    if (image.getAttribute("data-ophel-wm-processed") !== "1") return ""

    const candidates = [image.currentSrc || "", image.src || "", image.getAttribute("src") || ""]
    return (
      candidates
        .map((candidate) => this.normalizeExportImageUrl(candidate))
        .find((candidate) => candidate.startsWith("data:image/")) || ""
    )
  }

  private async resolveWatermarkRemovedExportImageSrc(image: HTMLImageElement): Promise<string> {
    if (!this.shouldTryWatermarkRemovalForExport(image)) return ""

    const displayedProcessedSource = this.getDisplayedProcessedImageDataUrl(image)
    if (displayedProcessedSource) return displayedProcessedSource

    const watermarkRemover = WatermarkRemover.getActiveInstance()
    if (!watermarkRemover) return ""

    const candidates = [
      image.getAttribute("data-ophel-wm-source") || "",
      image.currentSrc || "",
      image.src || "",
      image.getAttribute("src") || "",
      image.getAttribute(GEMINI_EXPORT_IMAGE_SRC_ATTR) || "",
    ]
    const seenCandidates = new Set<string>()

    for (const rawCandidate of candidates) {
      const candidate = this.normalizeExportImageUrl(rawCandidate)
      if (!candidate || seenCandidates.has(candidate)) continue
      seenCandidates.add(candidate)
      if (candidate.startsWith("data:image/")) continue

      const processedDataUrl = await watermarkRemover.resolveProcessedImageDataUrl(candidate, {
        scene: "export",
      })
      if (processedDataUrl?.startsWith("data:image/")) {
        return processedDataUrl
      }
    }

    return ""
  }

  private shouldInlineUserQueryImageForExport(
    image: HTMLImageElement,
    context: ExportLifecycleContext,
  ): boolean {
    return (
      context.format === "markdown" &&
      context.packaging === "markdown" &&
      image.closest(this.config.selectors.userQuery) !== null
    )
  }

  private async resolveExportImageDataUrl(
    source: string,
    image?: HTMLImageElement,
  ): Promise<string> {
    if (source.startsWith("data:image/")) return source
    if (source.startsWith("blob:")) return this.convertBlobUrlToDataUrl(source, image)
    if (!/^https?:\/\//i.test(source)) return ""

    try {
      const response = await platform.fetch(source)
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`)
      }
      const blob = await response.blob()
      return this.convertBlobToDataUrl(blob)
    } catch (error) {
      console.warn("[GeminiAdapter] Failed to inline user query image for Markdown export", error)
      return source
    }
  }

  private normalizeExportImageUrl(value: string): string {
    if (!value) return ""
    if (value.startsWith("blob:") || value.startsWith("data:image/")) {
      return value
    }

    try {
      return new URL(value, window.location.href).toString()
    } catch {
      return value
    }
  }

  private normalizeExportAssetUrl(value: string): string {
    if (!value) return ""
    if (/^(blob:|data:)/i.test(value)) return value

    try {
      return new URL(value, window.location.href).toString()
    } catch {
      return value
    }
  }

  private isDownloadableExportAssetUrl(value: string): boolean {
    if (!value) return false
    if (/^(blob:|data:)/i.test(value)) return true
    if (!/^https?:\/\//i.test(value)) return false

    try {
      const url = new URL(value)
      if (url.hostname === window.location.hostname && /^\/?(app|share)(\/|$)/.test(url.pathname)) {
        return false
      }
      if (/faviconV2|google_logo_icon|\/32\/type\//i.test(url.href)) return false
      return true
    } catch {
      return false
    }
  }

  private isStablePreparedExportImageUrl(value: string): boolean {
    if (!value) return false
    if (value.startsWith("data:image/")) return true
    if (GEMINI_GOOGLEUSERCONTENT_HOST_REGEX.test(value)) return true
    return /^https?:\/\//i.test(value)
  }

  private async convertImageElementToDataUrl(image: HTMLImageElement): Promise<string> {
    if (!image.complete || image.naturalWidth <= 0 || image.naturalHeight <= 0) {
      await image.decode()
    }

    const width = image.naturalWidth || image.width || image.clientWidth
    const height = image.naturalHeight || image.height || image.clientHeight
    if (width <= 0 || height <= 0) {
      throw new Error("Image has no exportable size")
    }

    const canvas = document.createElement("canvas")
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext("2d")
    if (!context) {
      throw new Error("2D canvas context unavailable")
    }

    context.drawImage(image, 0, 0, width, height)
    return canvas.toDataURL("image/png")
  }

  private async convertBlobUrlToDataUrl(
    blobUrl: string,
    image?: HTMLImageElement,
  ): Promise<string> {
    if (image) {
      try {
        return await this.convertImageElementToDataUrl(image)
      } catch {
        // Fall back to fetch for extension pages where blob: fetch is allowed.
      }
    }

    const response = await fetch(blobUrl)
    const blob = await response.blob()
    return this.convertBlobToDataUrl(blob)
  }

  private async convertBlobToDataUrl(blob: Blob): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => {
        if (typeof reader.result === "string") {
          resolve(reader.result)
          return
        }
        reject(new Error("Failed to convert blob image to data URL"))
      }
      reader.onerror = () => reject(reader.error || new Error("Failed to read blob image"))
      reader.readAsDataURL(blob)
    })
  }

  /**
   * 导出前清理 Gemini 注入的辅助可访问性节点，避免进入 Markdown。
   */
  private sanitizeAssistantExportElement(element: Element): Element {
    // 深度研究报告：若传入的节点包含或本身是深度研究面板外层容器，只保留 structured-content-container 内的内容
    const structuredContainer = element.matches?.("structured-content-container")
      ? element
      : element.querySelector?.("structured-content-container")

    const sourceElement =
      structuredContainer &&
      (element.matches?.(
        "deep-research-immersive-panel, response-container, .presented-response-container, .response-container-content",
      ) ||
        element.querySelector?.("deep-research-source-lists, .end-of-report-marker"))
        ? structuredContainer
        : element

    const clone = sourceElement.cloneNode(true) as Element
    clone
      .querySelectorAll(this.config.sitePrivateSelectors.assistantExportNoise.join(", "))
      .forEach((node) => node.remove())
    clone
      .querySelectorAll(GEMINI_OPHEL_ASSISTANT_EXPORT_NOISE_SELECTOR)
      .forEach((node) => node.remove())
    this.normalizeDeepResearchConfirmationWidgetsForExport(clone)
    this.normalizeAssistantGeneratedImagesForExport(clone)

    return clone
  }

  private normalizeDeepResearchConfirmationWidgetsForExport(root: Element): void {
    const privateSelectors = this.config.sitePrivateSelectors
    root.querySelectorAll(privateSelectors.deepResearchConfirmation).forEach((widget) => {
      const replacement = document.createElement("div")
      replacement.className = "ophel-gemini-deep-research-plan"

      const title = this.getNormalizedText(
        widget.querySelector(privateSelectors.deepResearchConfirmationTitle),
      )
      if (title) {
        const heading = document.createElement("h3")
        heading.textContent = title
        replacement.appendChild(heading)
      }

      const steps = Array.from(
        widget.querySelectorAll(privateSelectors.deepResearchConfirmationSteps),
      )
      steps.forEach((step, index) => {
        const stepTitle = this.extractDeepResearchStepTitle(step)
        if (stepTitle) {
          const heading = document.createElement("h4")
          heading.textContent = `${index + 1}. ${stepTitle}`
          replacement.appendChild(heading)
        }

        const description = this.normalizeExportMultilineText(
          step.querySelector(privateSelectors.deepResearchStepDescription)?.textContent || "",
        )
        if (description) {
          const paragraph = document.createElement("p")
          paragraph.textContent = description
          replacement.appendChild(paragraph)
        }
      })

      if (replacement.childNodes.length > 0) {
        widget.replaceWith(replacement)
      }
    })
  }

  private extractDeepResearchStepTitle(step: Element): string {
    const titleContainer = step.querySelector(
      this.config.sitePrivateSelectors.deepResearchStepTitle,
    )
    const titleElement = Array.from(titleContainer?.children || []).find(
      (child) => child.tagName.toLowerCase() !== "mat-icon",
    )
    return this.getNormalizedText(titleElement || titleContainer)
  }

  private getNormalizedText(element: Element | null | undefined): string {
    return (element?.textContent || "").replace(/\s+/g, " ").trim()
  }

  private normalizeExportMultilineText(value: string): string {
    return value
      .replace(/\r\n?/g, "\n")
      .split("\n")
      .map((line) => line.trimEnd())
      .join("\n")
      .replace(/[ \t]+\n/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim()
  }

  private normalizeAssistantGeneratedImagesForExport(root: Element): void {
    const privateSelectors = this.config.sitePrivateSelectors
    root
      .querySelectorAll(privateSelectors.decorativeImage.join(", "))
      .forEach((node) => node.remove())

    root.querySelectorAll(`img[${GEMINI_EXPORT_IMAGE_SRC_ATTR}]`).forEach((node) => {
      if (!(node instanceof HTMLImageElement)) return

      const preparedSrc = node.getAttribute(GEMINI_EXPORT_IMAGE_SRC_ATTR) || ""
      if (!preparedSrc) return

      node.setAttribute("src", preparedSrc)
      node.removeAttribute("srcset")
      node.removeAttribute(GEMINI_EXPORT_IMAGE_SRC_ATTR)
    })

    const generatedImageButtons = `${privateSelectors.exportImageScope.join(", ")} ${privateSelectors.generatedImageButton}`

    root.querySelectorAll(generatedImageButtons).forEach((node) => {
      if (!(node instanceof HTMLButtonElement) || !node.parentNode) return

      const image = node.querySelector("img")
      if (!(image instanceof HTMLImageElement)) return

      const replacement = image.cloneNode(true) as HTMLImageElement
      const preparedSrc = replacement.getAttribute(GEMINI_EXPORT_IMAGE_SRC_ATTR) || ""
      if (preparedSrc) {
        replacement.setAttribute("src", preparedSrc)
        replacement.removeAttribute("srcset")
        replacement.removeAttribute(GEMINI_EXPORT_IMAGE_SRC_ATTR)
      }

      node.replaceWith(replacement)
    })

    root
      .querySelectorAll(privateSelectors.generatedImageControls.join(", "))
      .forEach((node) => node.remove())
  }

  /**
   * 过滤 Gemini 注入的辅助可访问性标题（例如 “Gemini says”）。
   * 这类标题通常为 visually-hidden，不应进入大纲。
   */
  private shouldSkipOutlineHeading(heading: Element): boolean {
    if (this.isInRenderedMarkdownContainer(heading)) return true

    // 仅过滤 Gemini 注入的辅助可访问性标题、零态引导、跟进建议与来源列表，避免误杀正常 Markdown 标题
    if (heading.matches(this.config.sitePrivateSelectors.visuallyHidden)) return true
    if (heading.matches("article > h1")) return true
    if (
      heading.closest("[data-chat-scrollport]") &&
      !heading.closest(this.config.selectors.assistantResponse)
    ) {
      return true
    }
    if (heading.closest('[data-testid="elicitation"], [data-hide-from-message-actions]')) {
      return true
    }
    if (
      heading.closest(
        '[data-testid="inline-doc-sandbox"], [data-stream-block="assistant_boq_bard_application_ast_ImmersiveEntryPoint"]',
      )
    ) {
      return true
    }
    if (heading.closest("deep-research-source-lists")) return true
    if (
      heading.closest("deep-research-immersive-panel") &&
      !heading.closest("structured-content-container")
    ) {
      return true
    }

    return false
  }

  private getDeepResearchDocumentOutlineRoot(): Element | null {
    const privateSelectors = this.config.sitePrivateSelectors
    const appDocument = this.getDeepResearchAppDocumentElement()
    if (appDocument) return appDocument

    if (this.isDeepResearchDocumentSharePage()) {
      return document.querySelector(
        `${privateSelectors.deepResearchDocumentShare} ${privateSelectors.shareAssistantMarkdown}`,
      )
    }

    if (this.isDeepResearchConversationSharePage()) {
      return document.querySelector(
        `${privateSelectors.deepResearchArtifactShare} ${privateSelectors.shareAssistantMarkdown}`,
      )
    }

    return null
  }

  private extractDeepResearchDocumentOutline(maxLevel = 6, showWordCount = false): OutlineItem[] {
    const root = this.getDeepResearchDocumentOutlineRoot()
    if (!root) return []

    return extractHeadingOutline(root, {
      maxLevel,
      showWordCount,
      idPrefix: "gemini-document",
      shouldSkipHeading: (heading) => this.shouldSkipOutlineHeading(heading),
      calculateWordCount: (heading, nextBoundary, outlineRoot) => {
        return this.calculateRangeWordCount(heading, nextBoundary, outlineRoot)
      },
    })
  }

  private findDeepResearchDocumentHeading(level: number, text: string): Element | null {
    const root = this.getDeepResearchDocumentOutlineRoot()
    if (!root) return null

    return findHeadingByText(root, level, text, (heading) => this.shouldSkipOutlineHeading(heading))
  }

  getOutlineScrollContainer(sourceId = "conversation"): HTMLElement | null {
    if (sourceId === GEMINI_DOCUMENT_OUTLINE_SOURCE_ID) {
      const root = this.getDeepResearchDocumentOutlineRoot()
      return (
        findScrollableAncestor(root) ||
        (root
          ? (root
              .closest("deep-research-immersive-panel, immersive-panel")
              ?.querySelector(
                '[data-test-id="scroll-container"], [cdkscrollable]',
              ) as HTMLElement | null)
          : null) ||
        (document.querySelector(
          'deep-research-immersive-panel [data-test-id="scroll-container"], deep-research-immersive-panel [cdkscrollable]',
        ) as HTMLElement | null)
      )
    }

    return this.getScrollContainer()
  }

  async resolveOutlineTarget(
    item: Pick<OutlineItem, "level" | "text" | "isUserQuery">,
    queryIndex?: number,
    sourceId = "conversation",
  ): Promise<Element | null> {
    if (sourceId === GEMINI_DOCUMENT_OUTLINE_SOURCE_ID) {
      return this.findDeepResearchDocumentHeading(item.level, item.text)
    }

    return super.resolveOutlineTarget(item, queryIndex, sourceId)
  }

  scrollToOutlineSourceTarget(element: HTMLElement, sourceId = "conversation"): void {
    if (sourceId === GEMINI_DOCUMENT_OUTLINE_SOURCE_ID) {
      const container = findScrollableAncestor(element) || this.getOutlineScrollContainer(sourceId)
      if (scrollElementInContainer(element, container)) {
        return
      }
    }

    this.scrollToOutlineTarget(element)
  }

  /**
   * Gemini 导出：优先转 Markdown，并过滤辅助可访问性标题（如 “Gemini says”）和思维链节点。
   */
  extractAssistantResponseText(element: Element): string {
    return this.extractAssistantResponseTextWithAssets(element)
  }

  private extractAssistantResponseTextWithAssets(
    element: Element,
    collector?: GeminiExportAssetCollector,
  ): string {
    const sanitized = this.sanitizeAssistantExportElement(element)
    if (collector) {
      this.replaceAssistantImageSourcesWithExportAssets(sanitized, collector)
      this.replaceAssistantMediaSourcesWithExportAssets(sanitized, collector)
      this.replaceAssistantDownloadLinksWithExportAssets(sanitized, collector)
    }
    return this.extractMarkdownExportContent(sanitized)
  }

  async extractExportMessages(_context: ExportLifecycleContext): Promise<ExportMessage[] | null> {
    if (this.isDeepResearchDocumentSharePage()) {
      return this.extractDeepResearchDocumentShareMessages()
    }

    if (this.isDeepResearchConversationSharePage()) {
      return this.extractDeepResearchConversationShareMessages()
    }

    if (this.isGeminiConversationSharePage()) {
      return this.extractGeminiConversationShareMessages()
    }

    if (this.isDeepResearchAppPage()) {
      return this.extractDeepResearchAppMessages()
    }

    if (this.hasGeminiCanvasAppArtifacts() || this.hasUserQueryUploadedFiles()) {
      return this.extractGeminiConversationMessages()
    }

    return null
  }

  async extractExportBundle(context: ExportLifecycleContext): Promise<ExportBundle | null> {
    const collector: GeminiExportAssetCollector = {
      assets: [],
      imagePathsBySource: new Map<string, string>(),
      filePathsBySource: new Map<string, string>(),
      usedPaths: new Set<string>(),
    }

    const messages = await this.extractExportMessagesWithAssets(context, collector)
    if (!messages) return null

    return {
      messages,
      assets: collector.assets,
    }
  }

  private async extractExportMessagesWithAssets(
    _context: ExportLifecycleContext,
    collector: GeminiExportAssetCollector,
  ): Promise<ExportMessage[] | null> {
    if (this.isDeepResearchDocumentSharePage()) {
      return this.extractDeepResearchDocumentShareMessages(collector)
    }

    if (this.isDeepResearchConversationSharePage()) {
      return this.extractDeepResearchConversationShareMessages(collector)
    }

    if (this.isGeminiConversationSharePage()) {
      return this.extractGeminiConversationShareMessages(collector)
    }

    if (this.isDeepResearchAppPage()) {
      return this.extractDeepResearchAppMessages(collector)
    }

    return this.extractGeminiConversationMessages(collector)
  }

  private async extractGeminiConversationMessages(
    collector?: GeminiExportAssetCollector,
  ): Promise<ExportMessage[] | null> {
    const privateSelectors = this.config.sitePrivateSelectors
    const root =
      document.querySelector(this.getResponseContainerSelector()) || this.getScrollContainer()
    if (!root) return null

    const messageElements = Array.from(
      root.querySelectorAll(
        [this.config.selectors.userQuery, this.config.selectors.assistantResponse].join(", "),
      ),
    ).sort((left, right) => this.compareDomOrder(left, right))
    if (messageElements.length === 0) return null

    // 建立同会话内 Canvas 标题多版次映射，确保不同版次能准确导航和归属
    const canvasTargetContextMap = new Map<HTMLElement, GeminiCanvasArtifactContext>()
    const titleCounts = new Map<string, number>()
    const targetTitles = new Map<HTMLElement, string>()

    for (const element of messageElements) {
      if (element.matches(this.config.selectors.assistantResponse)) {
        const targets = this.getGeminiCanvasTargetsFromResponse(element)
        for (const target of targets) {
          const title = this.extractGeminiCanvasTitle(target.element)
          // 仅对具有有效且非兜底名称的主题统计多版次
          if (title && title !== "Gemini Canvas") {
            targetTitles.set(target.element, title)
            titleCounts.set(title, (titleCounts.get(title) || 0) + 1)
          }
        }
      }
    }

    const currentIndices = new Map<string, number>()
    for (const element of messageElements) {
      if (element.matches(this.config.selectors.assistantResponse)) {
        const targets = this.getGeminiCanvasTargetsFromResponse(element)
        for (const target of targets) {
          const title = targetTitles.get(target.element)
          if (title) {
            const index = currentIndices.get(title) || 0
            currentIndices.set(title, index + 1)
            canvasTargetContextMap.set(target.element, {
              occurrenceIndex: index,
              totalOccurrences: titleCounts.get(title) || 1,
            })
          }
        }
      }
    }

    const messages: ExportMessage[] = []
    for (const element of messageElements) {
      if (element.closest(privateSelectors.immersivePanel)) continue

      const role = element.matches(this.config.selectors.userQuery) ? "user" : "assistant"
      const content =
        role === "user"
          ? (collector
              ? await this.extractUserQueryExportContentWithResolvedAssets(element, collector)
              : this.extractUserQueryExportContentWithAssets(element)
            ).trim()
          : this.joinExportSections(
              this.extractAssistantResponseTextWithAssets(element, collector),
              await this.extractGeminiCanvasAppArtifactsFromResponse(
                element,
                collector,
                canvasTargetContextMap,
              ),
            )

      if (!content) continue
      messages.push({ role, content })
    }

    const deduped = this.dedupeAdjacentExportMessages(messages)
    return deduped.length > 0 ? deduped : null
  }

  private replaceAssistantImageSourcesWithExportAssets(
    root: Element,
    collector: GeminiExportAssetCollector,
  ): void {
    const images = Array.from(root.querySelectorAll("img")).filter(
      (node): node is HTMLImageElement => node instanceof HTMLImageElement,
    )

    images.forEach((image) => {
      if (this.isDecorativeExportImage(image)) return

      const source = this.getPreparedExportImageSrc(image)
      if (!source) return

      const alt = (image.alt || "image").replace(/\s+/g, " ").trim()
      const assetPath = this.addImageExportAsset(collector, source, alt)
      image.setAttribute("src", assetPath)
      image.removeAttribute("srcset")
    })
  }

  private replaceAssistantMediaSourcesWithExportAssets(
    root: Element,
    collector: GeminiExportAssetCollector,
  ): void {
    const mediaElements = Array.from(root.querySelectorAll("audio, video")).filter(
      (node): node is HTMLMediaElement => node instanceof HTMLMediaElement,
    )

    mediaElements.forEach((media) => {
      const mediaSource = this.extractAssistantMediaSource(media)
      if (!mediaSource) return

      const kind: ExportAsset["kind"] = media.tagName.toLowerCase() === "video" ? "video" : "audio"
      const label = this.buildAssistantMediaAssetName(media, kind, mediaSource.source)
      const assetPath = this.addFileExportAsset(
        collector,
        mediaSource.source,
        label,
        mediaSource.mimeType,
        kind,
      )

      media.replaceWith(this.createExportAssetLinkElement(label, assetPath))
    })
  }

  private replaceAssistantDownloadLinksWithExportAssets(
    root: Element,
    collector: GeminiExportAssetCollector,
  ): void {
    const links = Array.from(root.querySelectorAll("a[href]")).filter(
      (node): node is HTMLAnchorElement => node instanceof HTMLAnchorElement,
    )

    links.forEach((link) => {
      if (!this.isAssistantExportDownloadLink(link)) return

      const source = this.normalizeExportAssetUrl(link.getAttribute("href") || link.href || "")
      if (!this.isDownloadableExportAssetUrl(source)) return

      const label = this.buildAssistantDownloadAssetName(link, source)
      const kind = this.inferExportAssetKind(source, label)
      const assetPath = this.addFileExportAsset(collector, source, label, undefined, kind)
      link.setAttribute("href", assetPath)
      link.setAttribute(EXPORT_MARKDOWN_HREF_ATTR, assetPath)
      link.removeAttribute("target")
      link.removeAttribute("rel")
    })
  }

  private extractAssistantMediaSource(
    media: HTMLMediaElement,
  ): { source: string; mimeType?: string } | null {
    const directCandidates = [
      media.currentSrc || "",
      media.getAttribute("src") || "",
      "src" in media ? String(media.src || "") : "",
    ]

    const sourceElements = Array.from(media.querySelectorAll("source[src]")).filter(
      (node): node is HTMLSourceElement => node instanceof HTMLSourceElement,
    )
    const candidates = [
      ...directCandidates.map((source) => ({ source, mimeType: media.getAttribute("type") || "" })),
      ...sourceElements.map((sourceElement) => ({
        source: sourceElement.getAttribute("src") || sourceElement.src || "",
        mimeType: sourceElement.type || "",
      })),
    ]

    for (const candidate of candidates) {
      const source = this.normalizeExportAssetUrl(candidate.source)
      if (this.isDownloadableExportAssetUrl(source)) {
        return {
          source,
          mimeType: candidate.mimeType || undefined,
        }
      }
    }

    return null
  }

  private buildAssistantMediaAssetName(
    media: HTMLMediaElement,
    kind: ExportAsset["kind"],
    source: string,
  ): string {
    const label =
      media.getAttribute("aria-label") ||
      media.getAttribute("title") ||
      (kind === "video" ? "gemini-video" : "gemini-audio")
    return this.ensureExportFilenameExtension(this.sanitizeGeminiExportFilename(label), source)
  }

  private buildAssistantDownloadAssetName(link: HTMLAnchorElement, source: string): string {
    const downloadName = link.getAttribute("download")
    const label =
      downloadName ||
      link.getAttribute("aria-label") ||
      link.getAttribute("title") ||
      link.textContent ||
      "gemini-file"
    return this.ensureExportFilenameExtension(this.sanitizeGeminiExportFilename(label), source)
  }

  private createExportAssetLinkElement(label: string, href: string): HTMLElement {
    const paragraph = document.createElement("p")
    const link = document.createElement("a")
    link.setAttribute("href", href)
    link.setAttribute(EXPORT_MARKDOWN_HREF_ATTR, href)
    link.textContent = label
    paragraph.appendChild(link)
    return paragraph
  }

  private isAssistantExportDownloadLink(link: HTMLAnchorElement): boolean {
    if (link.getAttribute("href")?.startsWith("assets/")) return false
    if (link.hasAttribute("download")) return true

    const signal = [
      link.getAttribute("data-test-id") || "",
      link.getAttribute("data-testid") || "",
      link.getAttribute("aria-label") || "",
      link.getAttribute("title") || "",
      link.className || "",
    ]
      .join(" ")
      .toLowerCase()

    if (!/(download|attachment|file|document|audio|video|下载|下載)/i.test(signal)) {
      return false
    }

    const source = this.normalizeExportAssetUrl(link.getAttribute("href") || link.href || "")
    return this.isDownloadableExportAssetUrl(source)
  }

  private inferExportAssetKind(source: string, label: string): ExportAsset["kind"] {
    const extension = (
      this.getExportAssetExtension(source) ||
      label.match(/\.([A-Za-z0-9]{1,10})$/)?.[1] ||
      ""
    ).toLowerCase()

    if (["mp3", "m4a", "ogg", "wav"].includes(extension)) return "audio"
    if (["mp4", "webm"].includes(extension)) return "video"
    if (["md", "pdf", "txt", "csv", "json", "html", "htm"].includes(extension)) return "document"
    return "file"
  }

  private isDecorativeExportImage(image: HTMLImageElement): boolean {
    if (image.matches(this.config.sitePrivateSelectors.decorativeImage.join(", "))) return true

    const source = this.getPreparedExportImageSrc(image)
    if (!source) return true

    const className = image.className || ""
    const testId = image.getAttribute("data-test-id") || ""
    const role = image.getAttribute("role") || ""
    if (
      role === "presentation" &&
      /(^|\s)(favicon|icon|google-icon)(\s|$)/.test(String(className)) &&
      /favicon|icon|file/i.test(testId)
    ) {
      return true
    }

    const mimeType = source.startsWith("data:image/")
      ? source.slice(5, source.indexOf(";")).toLowerCase()
      : ""

    if (mimeType === "image/svg+xml" && image.classList.contains("katex-svg")) return true

    return false
  }

  private hasGeminiCanvasAppArtifacts(): boolean {
    if (this.isSharePage()) return false

    const root =
      document.querySelector(this.getResponseContainerSelector()) || this.getScrollContainer()
    return root ? this.getGeminiCanvasTargetsFromResponse(root).length > 0 : false
  }

  private hasUserQueryUploadedFiles(): boolean {
    if (this.isSharePage()) return false

    const root =
      document.querySelector(this.getResponseContainerSelector()) || this.getScrollContainer()
    return root ? root.querySelector(this.config.sitePrivateSelectors.uploadedFile) !== null : false
  }

  private getGeminiCanvasTargetsFromResponse(element: Element): GeminiCanvasTarget[] {
    const targets: GeminiCanvasTarget[] = []
    const seen = new Set<HTMLElement>()

    // 1. 优先遍历 entry chip，每个 chip 作为独立的 Canvas 宿主单元
    const chips = Array.from(
      element.querySelectorAll<HTMLElement>(this.config.sitePrivateSelectors.canvasEntryChip),
    )
    for (const chip of chips) {
      const preview = chip.querySelector<HTMLElement>(
        this.config.sitePrivateSelectors.canvasInlinePreview,
      )
      if (preview) {
        seen.add(chip)
        seen.add(preview)
        targets.push({ type: "preview", element: preview })
        continue
      }

      const card = chip.querySelector<HTMLElement>(this.config.sitePrivateSelectors.canvasCard)
      if (card && this.isGeminiCanvasCard(card)) {
        seen.add(chip)
        seen.add(card)
        targets.push({ type: "card", element: card })
      }
    }

    // 2. 兜底：未包含在 chip 内的独立 inline-preview
    const previews = Array.from(
      element.querySelectorAll<HTMLElement>(this.config.sitePrivateSelectors.canvasInlinePreview),
    )
    for (const preview of previews) {
      if (seen.has(preview)) continue
      const chip = preview.closest(this.config.sitePrivateSelectors.canvasEntryChip)
      if (chip instanceof HTMLElement && seen.has(chip)) continue
      seen.add(preview)
      targets.push({ type: "preview", element: preview })
    }

    // 3. 兜底：未包含在 chip 内的独立 canvasCard
    const cards = Array.from(
      element.querySelectorAll<HTMLElement>(this.config.sitePrivateSelectors.canvasCard),
    )
    for (const card of cards) {
      if (seen.has(card)) continue
      const chip = card.closest(this.config.sitePrivateSelectors.canvasEntryChip)
      if (chip instanceof HTMLElement && seen.has(chip)) continue
      if (this.isGeminiCanvasCard(card)) {
        seen.add(card)
        targets.push({ type: "card", element: card })
      }
    }

    // 4. 新版 React UI 内联 Canvas 文档面板（如 section[data-testid="inline-doc-sandbox"]）
    const documentPanels = Array.from(
      element.querySelectorAll<HTMLElement>(this.config.sitePrivateSelectors.canvasDocumentPanel),
    )
    for (const panel of documentPanels) {
      if (seen.has(panel)) continue
      if (panel.closest(this.config.sitePrivateSelectors.immersivePanel)) continue
      const chip = panel.closest(this.config.sitePrivateSelectors.canvasEntryChip)
      if (chip instanceof HTMLElement && seen.has(chip)) continue
      if (
        Array.from(seen).some((existing) => existing.contains(panel) || panel.contains(existing))
      ) {
        continue
      }
      seen.add(panel)
      targets.push({ type: "preview", element: panel })
    }

    return targets
  }

  private getGeminiCanvasCardsFromResponse(element: Element): HTMLElement[] {
    return this.getGeminiCanvasTargetsFromResponse(element).map((t) => t.element)
  }

  private getGeminiCanvasShareArtifactElements(root: ParentNode): HTMLElement[] {
    const privateSelectors = this.config.sitePrivateSelectors
    const candidates = new Set<Element>()
    if (root instanceof Element && root.matches(privateSelectors.canvasArtifactContainer)) {
      candidates.add(root)
    }

    root
      .querySelectorAll(
        `${privateSelectors.canvasShareArtifact}, ${privateSelectors.canvasArtifactContainer}`,
      )
      .forEach((element) => candidates.add(element))

    return Array.from(candidates).filter(
      (node): node is HTMLElement => node instanceof HTMLElement && this.isGeminiCanvasCard(node),
    )
  }

  private isGeminiCanvasCard(card: HTMLElement): boolean {
    const privateSelectors = this.config.sitePrivateSelectors
    return (
      card.querySelector(privateSelectors.canvasCodeIcon.join(", ")) !== null ||
      card.querySelector(privateSelectors.canvasDocumentIcon.join(", ")) !== null
    )
  }

  private async extractGeminiCanvasAppArtifactsFromResponse(
    element: Element,
    collector?: GeminiExportAssetCollector,
    contextOrMap?: Map<HTMLElement, GeminiCanvasArtifactContext> | GeminiCanvasArtifactContext,
  ): Promise<string> {
    const targets = this.getGeminiCanvasTargetsFromResponse(element)
    if (targets.length === 0) return ""

    const sections: string[] = []

    for (const target of targets) {
      const title = this.extractGeminiCanvasTitle(target.element)
      const context = contextOrMap instanceof Map ? contextOrMap.get(target.element) : contextOrMap
      try {
        let panel: HTMLElement | null = null
        if (target.type === "preview") {
          panel = target.element
        } else {
          panel = await this.openGeminiCanvasCardForExport(target.element, element)
        }
        if (!panel) continue

        // 若存在同主题多版次，执行版次导航对齐
        if (context && context.totalOccurrences > 1) {
          await this.navigateGeminiCanvasVersion(
            panel,
            context.occurrenceIndex,
            context.totalOccurrences,
          )
        }

        const content = await this.extractGeminiCanvasArtifactMarkdown(panel, title, collector)
        if (content) {
          sections.push(content)
        }
      } catch (error) {
        console.warn("[GeminiAdapter] Failed to export Gemini Canvas artifact", error)
      }
    }

    return sections.length > 0
      ? this.formatGeminiCanvasArtifactSections(sections)
      : this.formatGeminiCanvasFallbackTitles(
          targets.map((target) => this.extractGeminiCanvasTitle(target.element)),
        )
  }

  private async extractGeminiCanvasShareArtifactsFromTurn(
    turn: Element,
    collector?: GeminiExportAssetCollector,
  ): Promise<string> {
    const artifactElements = this.getGeminiCanvasShareArtifactElements(turn)
    if (artifactElements.length === 0) return ""

    const sections: string[] = []

    for (const artifactElement of artifactElements) {
      try {
        const content = await this.extractGeminiCanvasArtifactMarkdown(
          artifactElement,
          this.extractGeminiCanvasTitle(artifactElement),
          collector,
        )
        if (content) {
          sections.push(content)
        }
      } catch (error) {
        console.warn("[GeminiAdapter] Failed to export Gemini Canvas share artifact", error)
      }
    }

    return sections.length > 0
      ? this.formatGeminiCanvasArtifactSections(sections)
      : this.formatGeminiCanvasFallbackTitles(
          artifactElements.map((artifactElement) => this.extractGeminiCanvasTitle(artifactElement)),
        )
  }

  private async extractGeminiCanvasArtifactMarkdown(
    scope: ParentNode,
    fallbackTitle: string,
    collector?: GeminiExportAssetCollector,
  ): Promise<string> {
    if (this.isGeminiCanvasDocumentScope(scope)) {
      const documentMarkdown = this.extractGeminiCanvasDocumentMarkdown(scope, collector)
      if (documentMarkdown) {
        return this.formatGeminiCanvasDocumentArtifact(scope, fallbackTitle, documentMarkdown)
      }
    }

    const codeBlock = this.findGeminiCanvasCodeBlock(scope)
    if (codeBlock) {
      const artifact = this.extractGeminiCanvasCodeBlockArtifact(codeBlock, fallbackTitle)
      if (artifact) return this.formatGeminiCanvasCodeArtifacts([artifact])
    }

    const editor = this.findGeminiCanvasCodeEditor(scope)
    if (editor) {
      const artifact = await this.extractGeminiCanvasCodeEditorArtifact(editor, fallbackTitle)
      if (artifact) return this.formatGeminiCanvasCodeArtifacts([artifact])
    }

    await this.selectGeminiCanvasCodeTab(scope)

    const artifact = await this.extractGeminiCanvasCodeArtifact(scope, fallbackTitle)
    if (artifact) return this.formatGeminiCanvasCodeArtifacts([artifact])

    const documentMarkdown = this.extractGeminiCanvasDocumentMarkdown(scope, collector)
    return documentMarkdown
      ? this.formatGeminiCanvasDocumentArtifact(scope, fallbackTitle, documentMarkdown)
      : ""
  }

  private isGeminiCanvasDocumentScope(scope: ParentNode): boolean {
    if (!(scope instanceof Element)) return false
    return scope.closest(this.config.sitePrivateSelectors.canvasDocumentPanel) !== null
  }

  private extractGeminiCanvasDocumentMarkdown(
    scope: ParentNode,
    collector?: GeminiExportAssetCollector,
  ): string {
    const markdown = this.getGeminiCanvasDocumentMarkdownElement(scope)
    return markdown ? this.extractAssistantResponseTextWithAssets(markdown, collector).trim() : ""
  }

  private getGeminiCanvasDocumentMarkdownElement(scope: ParentNode): Element | null {
    const privateSelectors = this.config.sitePrivateSelectors
    const candidates = Array.from(
      scope.querySelectorAll(privateSelectors.canvasDocumentMarkdown.join(", ")),
    )
    return (
      candidates.find(
        (candidate) =>
          candidate.closest(privateSelectors.panelThinking) === null &&
          Boolean(candidate.textContent?.trim()),
      ) || null
    )
  }

  private formatGeminiCanvasDocumentArtifact(
    scope: ParentNode,
    fallbackTitle: string,
    markdown: string,
  ): string {
    const title =
      scope instanceof Element ? this.extractGeminiCanvasTitle(scope, fallbackTitle) : fallbackTitle
    const heading = title ? `### Gemini Canvas: ${title}` : "### Gemini Canvas"
    return `${heading}\n\n${markdown.trim()}`
  }

  private formatGeminiCanvasArtifactSections(sections: string[]): string {
    const deduped: string[] = []
    const seen = new Set<string>()

    for (const section of sections) {
      const normalized = section.trim()
      if (!normalized || seen.has(normalized)) continue
      seen.add(normalized)
      deduped.push(normalized)
    }

    return deduped.join("\n\n")
  }

  private getGeminiCanvasPanelElement(): HTMLElement | null {
    const panel = document.querySelector(this.getGeminiCanvasPanelSelector())
    return panel instanceof HTMLElement ? panel : null
  }

  private getGeminiCanvasSidePanelElement(): HTMLElement | null {
    const panel = document.querySelector(this.config.sitePrivateSelectors.canvasSidePanel)
    return panel instanceof HTMLElement ? panel : null
  }

  private async openGeminiCanvasCardForExport(
    card: HTMLElement,
    scopeElement?: Element,
  ): Promise<HTMLElement | null> {
    const expectedTitle = this.extractGeminiCanvasTitle(card)
    const chip = card.closest(this.config.sitePrivateSelectors.canvasEntryChip)
    const localScope = (chip instanceof HTMLElement ? chip : scopeElement) || null

    // 1. 优先检查当前卡片所属的 entry chip 或回复内部是否已经有 inline-preview
    if (localScope) {
      const existingPreview = localScope.querySelector<HTMLElement>(
        this.config.sitePrivateSelectors.canvasInlinePreview,
      )
      if (existingPreview && this.isGeminiCanvasPanelForTitle(existingPreview, expectedTitle)) {
        return existingPreview
      }
    }

    card.scrollIntoView({ block: "center", inline: "nearest", behavior: "auto" })
    await this.sleep(60)

    for (const target of this.getGeminiCanvasCardClickTargets(card)) {
      if (typeof target.click === "function") {
        target.click()
      }
      this.simulateClick(target)

      const panel = await this.waitForGeminiCanvasPanel(expectedTitle, 8000, localScope)
      if (panel) {
        this.exportOpenedCanvasPanels.add(panel)
        return panel
      }
    }

    return null
  }

  private getGeminiCanvasCardClickTargets(card: HTMLElement): HTMLElement[] {
    const candidates: HTMLElement[] = []

    // 1. 卡片内的“打开”按钮（明确的 class、aria-label 或 data-test-id）
    const openButtons = Array.from(
      card.querySelectorAll<HTMLElement>(
        'gem-button.open-button button, .open-button button, button.open-button, [data-test-id*="open" i] button, [data-test-id*="open" i], button[aria-label*="Canvas" i], button[aria-label*="打开" i], button[aria-label*="open" i]',
      ),
    )
    candidates.push(...openButtons)

    // 2. 根据文本内容或 aria-label 匹配“打开”或“Open”的按钮
    const textButtons = Array.from(card.querySelectorAll<HTMLButtonElement>("button")).filter(
      (btn) => {
        const text = btn.textContent?.trim() || ""
        const label = btn.getAttribute("aria-label") || ""
        return (
          /^(?:打开|open)$/i.test(text) ||
          /在\s*Canvas\s*中打开/i.test(label) ||
          /open\s+in\s+canvas/i.test(label)
        )
      },
    )
    candidates.push(...textButtons)

    // 3. gem-button 打开按钮容器
    const gemButtons = Array.from(
      card.querySelectorAll<HTMLElement>("gem-button.open-button, .open-button"),
    )
    candidates.push(...gemButtons)

    // 4. 卡片本身及 entry chip 容器兜底
    candidates.push(card)
    const chip = card.closest(this.config.sitePrivateSelectors.canvasEntryChip)
    if (chip instanceof HTMLElement) candidates.push(chip)

    const seen = new Set<HTMLElement>()
    return candidates.filter((candidate) => {
      if (seen.has(candidate)) return false
      seen.add(candidate)
      return true
    })
  }

  private async waitForGeminiCanvasPanel(
    expectedTitle?: string,
    timeoutMs = 8000,
    localScope?: Element | null,
  ): Promise<HTMLElement | null> {
    const startedAt = Date.now()
    while (Date.now() - startedAt < timeoutMs) {
      // 1. 优先检测局部作用域（当前 chip 或当前 message 内）的 inline-preview
      if (localScope) {
        const localPreview = localScope.querySelector<HTMLElement>(
          this.config.sitePrivateSelectors.canvasInlinePreview,
        )
        if (localPreview && this.isGeminiCanvasPanelForTitle(localPreview, expectedTitle)) {
          return localPreview
        }
      }

      // 2. 检测全局侧边栏面板（排除其他消息的 inline-preview）
      const sidePanel = this.getGeminiCanvasSidePanelElement()
      if (sidePanel && this.isGeminiCanvasPanelForTitle(sidePanel, expectedTitle)) {
        return sidePanel
      }

      // 3. 兜底（若无 localScope，如单测环境）
      if (!localScope) {
        const panel = this.getGeminiCanvasPanelElement()
        if (panel && this.isGeminiCanvasPanelForTitle(panel, expectedTitle)) return panel
      }

      await this.sleep(100)
    }

    if (localScope) {
      const localPreview = localScope.querySelector<HTMLElement>(
        this.config.sitePrivateSelectors.canvasInlinePreview,
      )
      if (localPreview && this.isGeminiCanvasPanelForTitle(localPreview, expectedTitle)) {
        return localPreview
      }
    }
    const sidePanel = this.getGeminiCanvasSidePanelElement()
    if (sidePanel && this.isGeminiCanvasPanelForTitle(sidePanel, expectedTitle)) {
      return sidePanel
    }
    if (!localScope) {
      const panel = this.getGeminiCanvasPanelElement()
      return panel && this.isGeminiCanvasPanelForTitle(panel, expectedTitle) ? panel : null
    }

    return null
  }

  private isGeminiCanvasPanelForTitle(panel: HTMLElement, expectedTitle?: string): boolean {
    if (!expectedTitle || expectedTitle === "Gemini Canvas") return true

    const panelTitle = this.extractGeminiCanvasTitle(panel, "")
    // 如果面板尚未渲染出标题文本，也视为匹配当前打开的面板；若提取到了标题，则必须与预期标题一致
    return !panelTitle || panelTitle === expectedTitle
  }

  private async closeGeminiCanvasPanel(panel?: Element | null): Promise<void> {
    const targetPanel = panel || this.getGeminiCanvasPanelElement()
    const closeButton = targetPanel?.querySelector(
      this.config.sitePrivateSelectors.canvasPanelCloseButton,
    )
    if (!(closeButton instanceof HTMLElement)) return

    closeButton.click()
    this.simulateClick(closeButton)
    await this.sleep(150)
  }

  private async navigateGeminiCanvasVersion(
    panel: HTMLElement,
    occurrenceIndex: number,
    totalOccurrences: number,
  ): Promise<void> {
    if (totalOccurrences <= 1) return

    const privateSelectors = this.config.sitePrivateSelectors
    const isButtonDisabled = (btn: HTMLElement | null): boolean => {
      if (!btn) return true
      if (btn.hasAttribute?.("disabled") || (btn as HTMLButtonElement).disabled) return true
      if (btn.getAttribute?.("aria-disabled") === "true") return true
      if (btn.closest?.(privateSelectors.canvasVersionDisabled)) return true
      const host = btn.closest?.("gem-icon-button, gem-button, button")
      if (
        host &&
        (host.hasAttribute?.("disabled") ||
          host.getAttribute?.("aria-disabled") === "true" ||
          host.classList?.contains?.("disabled") ||
          host.classList?.contains?.("gem-button-disabled") ||
          host.classList?.contains?.("gem-icon-button-disabled"))
      ) {
        return true
      }
      return false
    }

    let didNavigate = false

    if (occurrenceIndex === 0) {
      // 首个版次：回退到最早版本
      for (let i = 0; i < 15; i++) {
        const prevBtn = panel.querySelector<HTMLElement>(privateSelectors.canvasPrevVersionButton)
        if (!prevBtn || isButtonDisabled(prevBtn)) break
        if (typeof prevBtn.click === "function") prevBtn.click()
        this.simulateClick(prevBtn)
        didNavigate = true
        await this.sleep(200)
      }
    } else if (occurrenceIndex === totalOccurrences - 1) {
      // 最后一个版次：前进到最新版本
      for (let i = 0; i < 15; i++) {
        const nextBtn = panel.querySelector<HTMLElement>(privateSelectors.canvasNextVersionButton)
        if (!nextBtn || isButtonDisabled(nextBtn)) break
        if (typeof nextBtn.click === "function") nextBtn.click()
        this.simulateClick(nextBtn)
        didNavigate = true
        await this.sleep(200)
      }
    } else {
      // 中间版次：先回退到最早，再按索引步进
      for (let i = 0; i < 15; i++) {
        const prevBtn = panel.querySelector<HTMLElement>(privateSelectors.canvasPrevVersionButton)
        if (!prevBtn || isButtonDisabled(prevBtn)) break
        if (typeof prevBtn.click === "function") prevBtn.click()
        this.simulateClick(prevBtn)
        didNavigate = true
        await this.sleep(200)
      }
      for (let step = 0; step < occurrenceIndex; step++) {
        const nextBtn = panel.querySelector<HTMLElement>(privateSelectors.canvasNextVersionButton)
        if (!nextBtn || isButtonDisabled(nextBtn)) break
        if (typeof nextBtn.click === "function") nextBtn.click()
        this.simulateClick(nextBtn)
        didNavigate = true
        await this.sleep(200)
      }
    }

    if (didNavigate) {
      await this.sleep(250)
    }
  }

  private async selectGeminiCanvasCodeTab(scope: ParentNode): Promise<boolean> {
    const codeTab = this.findGeminiCanvasCodeTab(scope)
    if (!codeTab) return false
    if (this.isGeminiCanvasCodeTabSelected(codeTab)) {
      const ready = await this.waitForGeminiCanvasCodeSurface(scope, codeTab, 3000)
      if (ready) await this.sleep(120)
      return ready
    }

    const button = codeTab.querySelector(this.config.sitePrivateSelectors.canvasTabButton)
    const target =
      button instanceof HTMLElement ||
      (button && typeof (button as { click?: () => void }).click === "function")
        ? (button as HTMLElement)
        : codeTab

    if (typeof target.click === "function") {
      target.click()
    }
    this.simulateClick(target)

    const ready = await this.waitForGeminiCanvasCodeSurface(scope, codeTab, 8000)
    if (ready) await this.sleep(150)
    return ready
  }

  private async waitForGeminiCanvasCodeSurface(
    scope: ParentNode,
    codeTab: HTMLElement,
    timeoutMs: number,
  ): Promise<boolean> {
    const startedAt = Date.now()
    while (Date.now() - startedAt < timeoutMs) {
      const currentCodeTab = this.getCurrentGeminiCanvasCodeTab(scope, codeTab)
      if (
        this.isGeminiCanvasCodeTabSelected(currentCodeTab) &&
        this.hasGeminiCanvasCodeSurface(scope)
      ) {
        return true
      }
      await this.sleep(80)
    }

    const currentCodeTab = this.getCurrentGeminiCanvasCodeTab(scope, codeTab)
    return (
      this.isGeminiCanvasCodeTabSelected(currentCodeTab) && this.hasGeminiCanvasCodeSurface(scope)
    )
  }

  private getCurrentGeminiCanvasCodeTab(scope: ParentNode, fallback: HTMLElement): HTMLElement {
    if (fallback.isConnected) return fallback
    return this.findGeminiCanvasCodeTab(scope) || fallback
  }

  private findGeminiCanvasCodeTab(scope: ParentNode): HTMLElement | null {
    const privateSelectors = this.config.sitePrivateSelectors
    const explicit = scope.querySelector(privateSelectors.canvasCodeTab)
    if (explicit instanceof HTMLElement) return explicit

    const toggles = Array.from(scope.querySelectorAll(privateSelectors.canvasTabToggle)).filter(
      (node): node is HTMLElement => node instanceof HTMLElement,
    )
    for (const toggle of toggles) {
      const text = toggle.textContent?.trim() || ""
      if (text.includes("代码") || /\bcode\b/i.test(text)) {
        return toggle
      }
    }

    const groups = Array.from(scope.querySelectorAll(privateSelectors.canvasTabGroup))
    for (const group of groups) {
      if (
        !group.closest(this.getGeminiCanvasPanelSelector()) &&
        !group.closest(privateSelectors.canvasArtifactContainer)
      ) {
        continue
      }

      const groupToggles = Array.from(
        group.querySelectorAll(privateSelectors.canvasTabToggle),
      ).filter((node): node is HTMLElement => node instanceof HTMLElement)
      if (groupToggles.length >= 2) {
        // Gemini app Canvas panel omits value attributes; its toolbar order is code, then preview.
        return groupToggles[0]
      }
    }

    return null
  }

  private isGeminiCanvasCodeTabSelected(tab: HTMLElement): boolean {
    const privateSelectors = this.config.sitePrivateSelectors
    if (tab.matches(privateSelectors.canvasTabSelected)) return true
    const button = tab.querySelector(privateSelectors.canvasTabRadio)
    return button?.getAttribute("aria-checked") === "true"
  }

  private hasGeminiCanvasCodeSurface(scope: ParentNode): boolean {
    const block = this.findGeminiCanvasCodeBlock(scope)
    if (block && !block.closest("web-preview")) return true

    const editor = this.findGeminiCanvasCodeEditor(scope)
    if (editor && !editor.closest("web-preview")) {
      const lines = editor.querySelectorAll(this.config.sitePrivateSelectors.canvasMonacoLine)
      if (lines.length > 0) return true
      const textarea = editor.querySelector(this.config.sitePrivateSelectors.canvasMonacoTextarea)
      const hasTextareaValue =
        typeof HTMLTextAreaElement !== "undefined"
          ? textarea instanceof HTMLTextAreaElement && Boolean(textarea.value.trim())
          : Boolean(
              textarea &&
                typeof (textarea as unknown as { value?: unknown }).value === "string" &&
                (textarea as unknown as { value: string }).value.trim(),
            )
      if (hasTextareaValue) return true
      const monaco = editor.querySelector(this.config.sitePrivateSelectors.canvasMonacoEditor)
      if (monaco?.hasAttribute("data-uri")) return true
    }

    const monaco = scope.querySelector(this.config.sitePrivateSelectors.canvasMonacoEditor)
    if (monaco && !monaco.closest("web-preview")) {
      const lines = monaco.querySelectorAll(this.config.sitePrivateSelectors.canvasMonacoLine)
      if (lines.length > 0) return true
      if (monaco.hasAttribute("data-uri")) return true
    }

    const content = scope.querySelector(this.config.sitePrivateSelectors.canvasCodeContent)
    if (content && !content.closest("web-preview") && content.textContent?.trim()) return true

    return false
  }

  private async extractGeminiCanvasCodeArtifact(
    scope: ParentNode,
    fallbackTitle: string,
  ): Promise<GeminiCanvasCodeArtifact | null> {
    const codeBlock = this.findGeminiCanvasCodeBlock(scope)
    if (codeBlock) {
      return this.extractGeminiCanvasCodeBlockArtifact(codeBlock, fallbackTitle)
    }

    const editor = this.findGeminiCanvasCodeEditor(scope)
    if (editor) {
      const artifact = await this.extractGeminiCanvasCodeEditorArtifact(editor, fallbackTitle)
      if (artifact) return artifact
    }

    const codeContentEl = scope.querySelector(this.config.sitePrivateSelectors.canvasCodeContent)
    if (codeContentEl instanceof HTMLElement && !codeContentEl.closest("web-preview")) {
      const code = this.normalizeGeminiCanvasCode(this.extractTextWithLineBreaks(codeContentEl))
      if (code) {
        return {
          title: this.extractGeminiCanvasTitle(codeContentEl, fallbackTitle),
          language: this.extractGeminiCanvasCodeLanguage(codeContentEl) || "text",
          code,
        }
      }
    }

    return null
  }

  private findGeminiCanvasCodeBlock(scope: ParentNode): HTMLElement | null {
    const selector = this.config.sitePrivateSelectors.canvasCodeBlock
    if (
      typeof HTMLElement !== "undefined" &&
      scope instanceof HTMLElement &&
      scope.matches(selector)
    ) {
      return scope
    }

    const block = scope.querySelector(selector)
    return block as HTMLElement | null
  }

  private findGeminiCanvasCodeEditor(scope: ParentNode): HTMLElement | null {
    const privateSelectors = this.config.sitePrivateSelectors
    if (
      typeof HTMLElement !== "undefined" &&
      scope instanceof HTMLElement &&
      scope.matches(privateSelectors.canvasCodeEditor)
    ) {
      return scope.matches(privateSelectors.canvasHidden) ? null : scope
    }

    const editor = scope.querySelector(privateSelectors.canvasCodeEditor)
    if (editor && !editor.matches(privateSelectors.canvasHidden)) {
      return editor as HTMLElement
    }

    const monaco = scope.querySelector(privateSelectors.canvasMonacoEditor)
    if (monaco && !monaco.matches(privateSelectors.canvasHidden)) {
      const container = monaco.closest<HTMLElement>(
        '.code-editor, [data-test-id="code-editor"], xap-code-editor, .monaco-editor',
      )
      return container || (monaco as HTMLElement)
    }

    return null
  }

  private extractGeminiCanvasCodeBlockArtifact(
    codeBlock: HTMLElement,
    fallbackTitle: string,
  ): GeminiCanvasCodeArtifact | null {
    const codeElement = codeBlock.querySelector(this.config.sitePrivateSelectors.canvasCodeContent)
    const code = this.normalizeGeminiCanvasCode(
      this.extractTextWithLineBreaks(codeElement || codeBlock),
    )
    if (!code) return null

    return {
      title: this.extractGeminiCanvasTitle(codeBlock, fallbackTitle),
      language: this.extractGeminiCanvasCodeLanguage(codeBlock) || "text",
      code,
    }
  }

  private async extractGeminiCanvasCodeEditorArtifact(
    editor: HTMLElement,
    fallbackTitle: string,
  ): Promise<GeminiCanvasCodeArtifact | null> {
    let code = ""
    let language = ""

    const mainWorldResult = await this.extractGeminiCanvasMainWorldMonacoCode(editor)
    if (mainWorldResult?.code) {
      code = mainWorldResult.code
      language = mainWorldResult.language || ""
    }

    if (!code) {
      const modelResult = this.extractGeminiCanvasMonacoModelCode(editor)
      if (modelResult?.code) {
        code = modelResult.code
        language = modelResult.language || ""
      }
    }

    if (!code) {
      code = await this.extractGeminiCanvasRenderedMonacoCode(editor)
    }

    if (!code) return null

    return {
      title: this.extractGeminiCanvasTitle(editor, fallbackTitle),
      language: language || this.extractGeminiCanvasCodeLanguage(editor) || "text",
      code,
    }
  }

  private async extractGeminiCanvasMainWorldMonacoCode(
    editor: HTMLElement,
  ): Promise<{ code: string; language?: string } | null> {
    const globalScope =
      typeof window !== "undefined" ? window : (globalThis as unknown as Record<string, unknown>)
    const unsafeWin = (globalScope as Record<string, unknown>).unsafeWindow
    if (unsafeWin && typeof unsafeWin === "object") {
      installGeminiCanvasCodeBridge(unsafeWin as Window)
    }

    if (!document.documentElement?.hasAttribute?.("data-ophel-gemini-canvas-main")) return null

    const monacoEl = editor.matches(this.config.sitePrivateSelectors.canvasMonacoEditor)
      ? editor
      : editor.querySelector(this.config.sitePrivateSelectors.canvasMonacoEditor)
    const editorUri = monacoEl?.getAttribute("data-uri") || ""

    const requestId = `ophel-gemini-canvas-${Date.now()}-${Math.random().toString(36).slice(2)}`

    return new Promise((resolve) => {
      let settled = false
      let timeoutId = 0
      const cleanup = () => {
        window.clearTimeout(timeoutId)
        window.removeEventListener("message", handleMessage)
      }

      const finish = (code: string, language?: string) => {
        if (settled) return
        settled = true
        cleanup()
        const normalized = this.normalizeGeminiCanvasCode(code)
        resolve(normalized ? { code: normalized, language } : null)
      }

      const handleMessage = (event: MessageEvent) => {
        if (event.origin && event.origin !== window.location.origin) return
        const data = event.data as {
          type?: unknown
          requestId?: unknown
          code?: unknown
          language?: unknown
        }
        if (data?.type !== GEMINI_CANVAS_CODE_RESPONSE_EVENT || data.requestId !== requestId) {
          return
        }

        finish(
          typeof data.code === "string" ? data.code : "",
          typeof data.language === "string" ? data.language : undefined,
        )
      }

      timeoutId = window.setTimeout(() => finish(""), GEMINI_CANVAS_CODE_REQUEST_TIMEOUT_MS)
      window.addEventListener("message", handleMessage)
      window.postMessage(
        {
          type: GEMINI_CANVAS_CODE_REQUEST_EVENT,
          requestId,
          editorUri,
        },
        "*",
      )
    })
  }

  private extractGeminiCanvasMonacoModelCode(
    editor: HTMLElement,
  ): { code: string; language?: string } | null {
    const globalScope = typeof window !== "undefined" ? window : (globalThis as any)
    const monacoWindow = (
      typeof (globalScope as any).unsafeWindow !== "undefined"
        ? (globalScope as any).unsafeWindow
        : globalScope
    ) as typeof window & {
      monaco?: {
        editor?: {
          getModels?: () => unknown[]
          getEditors?: () => unknown[]
        }
      }
    }
    const monacoEditor = monacoWindow.monaco?.editor
    if (!monacoEditor) return null

    const monacoEl = editor.matches(this.config.sitePrivateSelectors.canvasMonacoEditor)
      ? editor
      : editor.querySelector(this.config.sitePrivateSelectors.canvasMonacoEditor)
    const editorUri = monacoEl?.getAttribute("data-uri") || ""

    // 1. 优先尝试 getEditors()
    const editors = Array.isArray(monacoEditor.getEditors?.()) ? monacoEditor.getEditors!() : []
    for (const ed of editors) {
      const candidate = ed as {
        getModel?: () => {
          getValue?: () => string
          getLanguageId?: () => string
          uri?: { toString?: () => string }
        } | null
      }
      const model = candidate.getModel?.()
      if (model && typeof model.getValue === "function") {
        const uriStr = model.uri?.toString?.() || ""
        if (!editorUri || uriStr === editorUri || uriStr.endsWith(editorUri)) {
          const code = this.normalizeGeminiCanvasCode(model.getValue())
          if (code) {
            return { code, language: model.getLanguageId?.() || "" }
          }
        }
      }
    }

    // 2. 回退到 getModels()
    const models = monacoEditor.getModels?.()
    if (!Array.isArray(models) || models.length === 0) return null

    const matchingModel = models.find((model) => {
      const candidate = model as { uri?: { toString?: () => string } }
      const uriStr = candidate.uri?.toString?.() || ""
      return editorUri && (uriStr === editorUri || uriStr.endsWith(editorUri))
    })
    const model = (matchingModel || (models.length === 1 ? models[0] : null)) as {
      getValue?: () => string
      getLanguageId?: () => string
    } | null
    const getValue = model?.getValue
    if (typeof getValue !== "function") return null

    const code = this.normalizeGeminiCanvasCode(getValue.call(model))
    return code ? { code, language: model?.getLanguageId?.() || "" } : null
  }

  private async extractGeminiCanvasRenderedMonacoCode(editor: HTMLElement): Promise<string> {
    const textarea = editor.matches(this.config.sitePrivateSelectors.canvasMonacoTextarea)
      ? editor
      : editor.querySelector(this.config.sitePrivateSelectors.canvasMonacoTextarea)
    const isTextarea =
      typeof HTMLTextAreaElement !== "undefined"
        ? textarea instanceof HTMLTextAreaElement
        : Boolean(textarea && typeof (textarea as { value?: unknown }).value === "string")
    if (
      isTextarea &&
      typeof (textarea as HTMLTextAreaElement).value === "string" &&
      (textarea as HTMLTextAreaElement).value.trim()
    ) {
      return this.normalizeGeminiCanvasCode((textarea as HTMLTextAreaElement).value)
    }

    // 初始先直接抓取当前已渲染的可见行作为基底保底
    const initialLines = this.extractGeminiCanvasVisibleMonacoLines(editor)
    const chunks: string[] = []
    if (initialLines.length > 0) {
      chunks.push(initialLines.join("\n"))
    }

    const scrollable = editor.matches(this.config.sitePrivateSelectors.canvasMonacoScrollable)
      ? editor
      : editor.querySelector(this.config.sitePrivateSelectors.canvasMonacoScrollable)
    if (!(scrollable instanceof HTMLElement)) {
      return this.normalizeGeminiCanvasCode(this.mergeGeminiCanvasRenderedCodeChunks(chunks))
    }

    const originalScrollTop = scrollable.scrollTop
    const viewportHeight = Math.max(scrollable.clientHeight, 1)
    const contentHeight = this.getGeminiCanvasMonacoContentHeight(editor)
    const maxScrollTop = Math.max(contentHeight - viewportHeight, scrollable.scrollHeight, 0)
    const step = Math.max(Math.floor(viewportHeight * 0.8), 120)

    const maxSteps = 60
    let stepCount = 0
    let lastLineCount = initialLines.length
    let noNewLinesCount = 0

    for (
      let scrollTop = step;
      scrollTop <= maxScrollTop && stepCount < maxSteps;
      scrollTop += step
    ) {
      stepCount++
      scrollable.scrollTop = scrollTop
      scrollable.dispatchEvent(new Event("scroll", { bubbles: true }))
      await this.sleep(40)

      const lines = this.extractGeminiCanvasVisibleMonacoLines(editor)
      if (lines.length > 0) {
        chunks.push(lines.join("\n"))
      }

      if (lines.length === lastLineCount) {
        noNewLinesCount++
        if (noNewLinesCount >= 2) break
      } else {
        noNewLinesCount = 0
        lastLineCount = lines.length
      }
    }

    scrollable.scrollTop = originalScrollTop
    scrollable.dispatchEvent(new Event("scroll", { bubbles: true }))

    return this.normalizeGeminiCanvasCode(this.mergeGeminiCanvasRenderedCodeChunks(chunks))
  }

  private extractGeminiCanvasVisibleMonacoLines(editor: HTMLElement): string[] {
    const lineElements = Array.from(
      editor.querySelectorAll(this.config.sitePrivateSelectors.canvasMonacoLine),
    ).filter((node): node is HTMLElement => node instanceof HTMLElement)

    return lineElements
      .sort((left, right) => this.getElementTop(left) - this.getElementTop(right))
      .map((line) => this.normalizeGeminiCanvasCodeLine(line.textContent || ""))
  }

  private getGeminiCanvasMonacoContentHeight(editor: HTMLElement): number {
    const heightCandidates = Array.from(
      editor.querySelectorAll(this.config.sitePrivateSelectors.canvasMonacoContentHeight),
    ).flatMap((element) => {
      if (!(element instanceof HTMLElement)) return []
      if (element.classList.contains("lines-content")) return []
      const pixelHeight = this.parseCssPixelValue(element.style.height)
      const safePixelHeight = pixelHeight > 0 && pixelHeight < 200000 ? pixelHeight : 0
      return [
        element.scrollHeight < 200000 ? element.scrollHeight : 0,
        element.offsetHeight < 200000 ? element.offsetHeight : 0,
        safePixelHeight,
      ]
    })

    const max = Math.max(...heightCandidates, 0)
    return Math.min(max, 50000)
  }

  private mergeGeminiCanvasRenderedCodeChunks(chunks: string[]): string {
    const lines: string[] = []

    for (const chunk of chunks) {
      const chunkLines = chunk.split("\n")
      let overlap = 0
      const maxOverlap = Math.min(lines.length, chunkLines.length)

      for (let length = maxOverlap; length > 0; length -= 1) {
        const left = lines.slice(lines.length - length).join("\n")
        const right = chunkLines.slice(0, length).join("\n")
        if (left === right) {
          overlap = length
          break
        }
      }

      lines.push(...chunkLines.slice(overlap))
    }

    return lines.join("\n")
  }

  private getElementTop(element: HTMLElement): number {
    return this.parseCssPixelValue(element.style.top)
  }

  private parseCssPixelValue(value: string): number {
    const match = value.match(/-?\d+(?:\.\d+)?/)
    return match ? Number(match[0]) : 0
  }

  private extractGeminiCanvasTitle(element: Element, fallback = "Gemini Canvas"): string {
    const privateSelectors = this.config.sitePrivateSelectors
    const title =
      element.querySelector(privateSelectors.canvasTitle)?.textContent?.trim() ||
      element
        .closest(privateSelectors.canvasArtifactContainer)
        ?.querySelector(privateSelectors.canvasNestedTitle)
        ?.textContent?.trim() ||
      element
        .closest(this.getGeminiCanvasPanelSelector())
        ?.querySelector(privateSelectors.canvasNestedTitle)
        ?.textContent?.trim() ||
      fallback

    return title.replace(/\s+/g, " ").trim() || fallback
  }

  private extractGeminiCanvasCodeLanguage(element: Element): string {
    const privateSelectors = this.config.sitePrivateSelectors
    const label =
      element.querySelector(privateSelectors.canvasCodeLanguage)?.textContent ||
      element.closest(privateSelectors.canvasMode)?.getAttribute("data-mode-id") ||
      element.querySelector(privateSelectors.canvasMode)?.getAttribute("data-mode-id") ||
      ""
    const normalized = label.split(/\r?\n/)[0]?.trim().toLowerCase() || ""
    return normalized.replace(/[^a-z0-9_#+.-]/g, "")
  }

  private formatGeminiCanvasCodeArtifacts(artifacts: GeminiCanvasCodeArtifact[]): string {
    const deduped: GeminiCanvasCodeArtifact[] = []
    const seen = new Set<string>()

    for (const artifact of artifacts) {
      const key = `${artifact.title}\n${artifact.language}\n${artifact.code}`
      if (seen.has(key)) continue
      seen.add(key)
      deduped.push(artifact)
    }

    return deduped
      .map((artifact) => {
        const title = artifact.title ? `### Gemini Canvas: ${artifact.title}` : "### Gemini Canvas"
        return `${title}\n\n${this.formatGeminiCanvasCodeFence(artifact.code, artifact.language)}`
      })
      .join("\n\n")
  }

  private formatGeminiCanvasFallbackTitles(titles: string[]): string {
    const deduped = titles
      .map((title) => title.replace(/\s+/g, " ").trim())
      .filter(Boolean)
      .filter((title, index, array) => array.indexOf(title) === index)

    return deduped.map((title) => `### Gemini Canvas: ${title}`).join("\n\n")
  }

  private formatGeminiCanvasCodeFence(code: string, language: string): string {
    let fence = "```"
    while (code.includes(fence)) {
      fence += "`"
    }

    return `${fence}${language || ""}\n${code}\n${fence}`
  }

  private normalizeGeminiCanvasCode(value: string): string {
    return value
      .replace(/\r\n?/g, "\n")
      .replace(/\u00a0/g, " ")
      .replace(/^\n+/g, "")
      .replace(/\n+$/g, "")
  }

  private normalizeGeminiCanvasCodeLine(value: string): string {
    return value.replace(/\u00a0/g, " ").replace(/\s+$/g, "")
  }

  private joinExportSections(...sections: string[]): string {
    return sections
      .map((section) => section.trim())
      .filter(Boolean)
      .join("\n\n")
  }

  private isDeepResearchAppPage(): boolean {
    const privateSelectors = this.config.sitePrivateSelectors
    return (
      !this.isSharePage() &&
      (this.getDeepResearchAppDocumentElement() !== null ||
        this.getDeepResearchAppDocumentTrigger() !== null ||
        document.querySelector(
          `${this.config.selectors.assistantResponse} ${privateSelectors.deepResearchConfirmation}`,
        ) !== null)
    )
  }

  private getDeepResearchAppDocumentElement(): Element | null {
    return document.querySelector(
      this.config.sitePrivateSelectors.deepResearchAppDocumentMarkdown.join(", "),
    )
  }

  private hasDeepResearchAppDocumentTrigger(): boolean {
    return this.getDeepResearchAppDocumentTrigger() !== null
  }

  private getDeepResearchAppDocumentTrigger(): HTMLElement | null {
    const privateSelectors = this.config.sitePrivateSelectors
    const candidates = Array.from(
      document.querySelectorAll(privateSelectors.deepResearchAppTrigger),
    ).filter((node): node is HTMLElement => node instanceof HTMLElement)

    return (
      candidates.find((candidate) => {
        const card = candidate.matches(privateSelectors.canvasCard)
          ? candidate
          : candidate.querySelector(privateSelectors.canvasCard)
        if (!card?.querySelector(privateSelectors.deepResearchIcon.join(", "))) return false
        return candidate.closest(this.config.selectors.assistantResponse) !== null
      }) || null
    )
  }

  private async openDeepResearchAppDocumentPanel(): Promise<boolean> {
    const trigger = this.getDeepResearchAppDocumentTrigger()
    if (!trigger) return false

    trigger.scrollIntoView({ block: "center", inline: "nearest", behavior: "auto" })
    await new Promise((resolve) => setTimeout(resolve, 50))

    const openButton =
      trigger.querySelector<HTMLElement>(
        'gem-button.open-button button, button[aria-label*="在 Canvas 中打开"], button[aria-label*="Canvas" i], button.open-button, .open-button button, button',
      ) || (trigger.matches("button, [role='button']") ? trigger : null)

    if (openButton) {
      this.simulateClick(openButton)
      openButton.click()
      if (await this.waitForDeepResearchAppDocumentElement()) return true
    }

    this.simulateClick(trigger)
    trigger.click()
    if (await this.waitForDeepResearchAppDocumentElement()) return true

    const card = trigger.matches(this.config.sitePrivateSelectors.canvasCard)
      ? trigger
      : trigger.querySelector(this.config.sitePrivateSelectors.canvasCard)
    if (card instanceof HTMLElement && card !== trigger) {
      this.simulateClick(card)
      card.click()
      return this.waitForDeepResearchAppDocumentElement()
    }

    return false
  }

  private async closeDeepResearchAppDocumentPanel(): Promise<void> {
    const closeButton = document.querySelector(
      this.config.sitePrivateSelectors.deepResearchPanelCloseButton,
    )
    if (!(closeButton instanceof HTMLElement)) return

    closeButton.click()
    await new Promise((resolve) => setTimeout(resolve, 150))
  }

  private async waitForDeepResearchAppDocumentElement(timeoutMs = 3000): Promise<boolean> {
    const startedAt = Date.now()
    while (Date.now() - startedAt < timeoutMs) {
      if (this.getDeepResearchAppDocumentElement()) return true
      await new Promise((resolve) => setTimeout(resolve, 100))
    }

    return this.getDeepResearchAppDocumentElement() !== null
  }

  private isGeminiExportLifecycleState(state: unknown): state is GeminiExportLifecycleState {
    return (
      typeof state === "object" &&
      state !== null &&
      "openedDeepResearchPanel" in state &&
      typeof (state as GeminiExportLifecycleState).openedDeepResearchPanel === "boolean"
    )
  }

  private isDeepResearchDocumentSharePage(): boolean {
    return (
      this.isSharePage() &&
      document.querySelector(this.config.sitePrivateSelectors.deepResearchDocumentShare) !== null
    )
  }

  private isDeepResearchConversationSharePage(): boolean {
    return (
      this.isSharePage() &&
      document.querySelector(this.config.sitePrivateSelectors.deepResearchArtifactShare) !== null
    )
  }

  private isGeminiConversationSharePage(): boolean {
    return (
      this.isSharePage() &&
      document.querySelector(this.config.sitePrivateSelectors.shareTurn) !== null
    )
  }

  private extractDeepResearchDocumentShareMessages(
    collector?: GeminiExportAssetCollector,
  ): ExportMessage[] {
    const privateSelectors = this.config.sitePrivateSelectors
    const markdown = document.querySelector(
      `${privateSelectors.deepResearchDocumentShare} ${privateSelectors.shareAssistantMarkdown}`,
    )
    const content = markdown ? this.extractAssistantResponseTextWithAssets(markdown, collector) : ""
    const exportContent =
      content && collector
        ? this.appendDeepResearchReportAssetLink(
            collector,
            content,
            this.getDeepResearchDocumentShareTitle(),
          )
        : content
    return exportContent ? [{ role: "assistant", content: exportContent }] : []
  }

  private async extractDeepResearchAppMessages(
    collector?: GeminiExportAssetCollector,
  ): Promise<ExportMessage[]> {
    const privateSelectors = this.config.sitePrivateSelectors
    const documentElement = this.getDeepResearchAppDocumentElement()
    if (this.hasDeepResearchAppDocumentTrigger() && !documentElement) {
      console.warn("[GeminiAdapter] Deep Research report panel is not available for export")
      return []
    }

    const messages: ExportMessage[] = []
    const collectedElements = new Set<Element>()
    const root = this.getScrollContainer() || document

    let reportContent = ""
    if (documentElement && !collectedElements.has(documentElement)) {
      const targetElement =
        documentElement.closest("structured-content-container") ||
        documentElement.querySelector("structured-content-container") ||
        documentElement
      const rawContent = this.extractAssistantResponseTextWithAssets(
        targetElement,
        collector,
      ).trim()
      if (rawContent) {
        reportContent = collector
          ? this.appendDeepResearchReportAssetLink(collector, rawContent)
          : rawContent
      }
    }

    const trigger = this.getDeepResearchAppDocumentTrigger()
    const triggerResponse = trigger
      ? trigger.closest(this.config.selectors.assistantResponse)
      : null

    const messageElements = Array.from(
      root.querySelectorAll(
        [this.config.selectors.userQuery, this.config.selectors.assistantResponse].join(", "),
      ),
    ).sort((left, right) => this.compareDomOrder(left, right))

    for (const element of messageElements) {
      if (element.closest(privateSelectors.immersivePanel)) continue

      const role = element.matches(this.config.selectors.userQuery) ? "user" : "assistant"
      let content = ""

      if (role === "user") {
        content = (
          collector
            ? await this.extractUserQueryExportContentWithResolvedAssets(element, collector)
            : this.extractUserQueryExportContentWithAssets(element)
        ).trim()
      } else {
        const assistantText = this.extractDeepResearchAppAssistantResponseContent(
          element,
          collector,
        ).trim()

        if (reportContent && triggerResponse && element === triggerResponse) {
          content = this.joinExportSections(assistantText, reportContent)
          reportContent = ""
        } else {
          content = assistantText
        }
      }

      if (!content) continue

      collectedElements.add(element)
      messages.push({ role, content })
    }

    if (reportContent) {
      const lastAssistant = [...messages].reverse().find((m) => m.role === "assistant")
      if (lastAssistant) {
        lastAssistant.content = this.joinExportSections(lastAssistant.content, reportContent)
      } else {
        messages.push({ role: "assistant", content: reportContent })
      }
      reportContent = ""
    }

    return this.dedupeAdjacentExportMessages(messages)
  }

  private extractDeepResearchAppAssistantResponseContent(
    element: Element,
    collector?: GeminiExportAssetCollector,
  ): string {
    const markdown = element.querySelector(this.config.sitePrivateSelectors.shareAssistantMarkdown)
    return this.extractAssistantResponseTextWithAssets(markdown || element, collector)
  }

  private async extractDeepResearchConversationShareMessages(
    collector?: GeminiExportAssetCollector,
  ): Promise<ExportMessage[]> {
    const { messages, collectedElements } = await this.collectGeminiShareTurnMessages(collector)

    const detachedMessages = this.collectDetachedDeepResearchArtifactMessages(
      collectedElements,
      collector,
    )
    if (detachedMessages.length > 0) {
      const detachedContent = detachedMessages.map((m) => m.content).join("\n\n")
      const lastAssistant = [...messages].reverse().find((m) => m.role === "assistant")
      if (lastAssistant) {
        lastAssistant.content = this.joinExportSections(lastAssistant.content, detachedContent)
      } else {
        messages.push(...detachedMessages)
      }
    }

    return this.dedupeAdjacentExportMessages(messages)
  }

  private async extractGeminiConversationShareMessages(
    collector?: GeminiExportAssetCollector,
  ): Promise<ExportMessage[]> {
    return (await this.collectGeminiShareTurnMessages(collector)).messages
  }

  private async collectGeminiShareTurnMessages(collector?: GeminiExportAssetCollector): Promise<{
    messages: ExportMessage[]
    collectedElements: Set<Element>
  }> {
    const privateSelectors = this.config.sitePrivateSelectors
    const messages: ExportMessage[] = []
    const collectedElements = new Set<Element>()
    const turns = Array.from(document.querySelectorAll(privateSelectors.shareTurn))

    for (const turn of turns) {
      let canvasArtifactsAdded = false
      const turnMessages = [
        ...Array.from(turn.querySelectorAll(this.config.selectors.userQuery)).map((element) => ({
          role: "user" as const,
          element,
        })),
        ...Array.from(turn.querySelectorAll(privateSelectors.shareAssistantMarkdown)).map(
          (element) => ({
            role: "assistant" as const,
            element,
          }),
        ),
      ].sort((left, right) => this.compareDomOrder(left.element, right.element))

      for (const { role, element } of turnMessages) {
        const content =
          role === "user"
            ? (collector
                ? await this.extractUserQueryExportContentWithResolvedAssets(element, collector)
                : this.extractUserQueryExportContentWithAssets(element)
              ).trim()
            : this.joinExportSections(
                this.extractAssistantResponseTextWithAssets(element, collector),
                !canvasArtifactsAdded
                  ? await this.extractGeminiCanvasShareArtifactsFromTurn(turn, collector)
                  : "",
              )
        if (!content) continue
        if (role === "assistant") {
          canvasArtifactsAdded = true
        }
        collectedElements.add(element)
        messages.push({ role, content })
      }

      if (!canvasArtifactsAdded) {
        const canvasContent = await this.extractGeminiCanvasShareArtifactsFromTurn(turn, collector)
        if (canvasContent) {
          messages.push({ role: "assistant", content: canvasContent })
        }
      }
    }

    return {
      messages: this.dedupeAdjacentExportMessages(messages),
      collectedElements,
    }
  }

  private collectDetachedDeepResearchArtifactMessages(
    collectedElements: Set<Element>,
    collector?: GeminiExportAssetCollector,
  ): ExportMessage[] {
    const privateSelectors = this.config.sitePrivateSelectors
    return Array.from(
      document.querySelectorAll(
        `${privateSelectors.deepResearchArtifactShare} ${privateSelectors.shareAssistantMarkdown}`,
      ),
    ).flatMap((element) => {
      if (collectedElements.has(element)) return []

      const content = this.extractAssistantResponseTextWithAssets(element, collector).trim()
      const exportContent =
        content && collector
          ? this.appendDeepResearchReportAssetLink(
              collector,
              content,
              this.getDeepResearchArtifactShareTitle(),
            )
          : content
      return exportContent ? [{ role: "assistant", content: exportContent }] : []
    })
  }

  private appendDeepResearchReportAssetLink(
    collector: GeminiExportAssetCollector,
    content: string,
    title?: string | null,
  ): string {
    return createMarkdownDocumentAssetLink(collector, content, {
      title,
      fallbackTitle: "deep-research-report",
      directory: "assets/documents",
      idPrefix: "gemini-deep-research-report",
    })
  }

  private createUniqueGeminiExportPath(
    path: string,
    collector: GeminiExportAssetCollector,
  ): string {
    return createUniqueExportAssetPath(path, collector.usedPaths)
  }

  private extractMarkdownExportContent(element: Element): string {
    const bodyMarkdown = htmlToMarkdown(element) || this.extractTextWithLineBreaks(element)
    return bodyMarkdown.trim()
  }

  private compareDomOrder(left: Element, right: Element): number {
    if (left === right) return 0
    const position = left.compareDocumentPosition(right)
    if (position & Node.DOCUMENT_POSITION_FOLLOWING) return -1
    if (position & Node.DOCUMENT_POSITION_PRECEDING) return 1
    return 0
  }

  private dedupeAdjacentExportMessages(messages: ExportMessage[]): ExportMessage[] {
    const deduped: ExportMessage[] = []
    messages.forEach((message) => {
      const previous = deduped[deduped.length - 1]
      if (previous?.role === message.role && previous.content === message.content) {
        return
      }
      deduped.push(message)
    })
    return deduped
  }

  private getDeepResearchDocumentShareTitle(): string | null {
    const title = document.querySelector(
      `${this.config.sitePrivateSelectors.deepResearchDocumentShare} h1`,
    )
    return title?.textContent?.trim() || null
  }

  private getDeepResearchArtifactShareTitle(): string | null {
    const title = document.querySelector(
      `${this.config.sitePrivateSelectors.deepResearchArtifactShare} h1`,
    )
    return title?.textContent?.trim() || null
  }

  /**
   * 将渲染后的 HTML 替换到用户提问元素中
   * Gemini 标准版：隐藏 .query-text 并插入渲染容器
   */
  replaceUserQueryContent(element: Element, html: string): boolean {
    const textContainer = element.querySelector(this.config.sitePrivateSelectors.userQueryText)
    if (!textContainer) return false

    // 检查是否已经处理过
    if (textContainer.nextElementSibling?.classList.contains("gh-user-query-markdown")) {
      return false
    }

    // 创建渲染容器
    const rendered = document.createElement("div")
    rendered.className = "gh-user-query-markdown gh-user-query-markdown-gemini gh-markdown-preview"
    if (!setSafeHTML(rendered, html)) {
      return false
    }

    // Gemini 使用 Angular ViewEncapsulation，其 [_ngcontent-*] pre { background !important }
    // 特异性高于任何样式表规则，只有内联 important 能可靠覆盖
    rendered.querySelectorAll("pre").forEach((pre) => {
      const preElement = pre as HTMLElement
      preElement.style.setProperty("background", "var(--gh-user-query-code-bg)", "important")
      preElement.style.setProperty("background-color", "var(--gh-user-query-code-bg)", "important")
      preElement.style.setProperty("color", "var(--gh-user-query-code-fg)", "important")
      preElement.querySelectorAll("code").forEach((code) => {
        const codeElement = code as HTMLElement
        codeElement.style.setProperty("background", "transparent", "important")
        codeElement.style.setProperty("background-color", "transparent", "important")
        codeElement.style.setProperty("color", "var(--gh-user-query-code-fg)", "important")
      })
    })

    // 隐藏原内容
    ;(textContainer as HTMLElement).style.display = "none"

    // 插入到原容器后面
    textContainer.after(rendered)
    return true
  }

  getExportConfig(): ExportConfig {
    return { ...this.config.export }
  }

  extractOutline(maxLevel = 6, includeUserQueries = false, showWordCount = false): OutlineItem[] {
    const privateSelectors = this.config.sitePrivateSelectors
    const outline: OutlineItem[] = []
    const container = document.querySelector(this.getResponseContainerSelector())
    if (!container) return outline

    // 辅助函数：提取新版 React 对话单轮容器（article > div > div[id]）的稳定消息 ID（r_<hex>）
    const getTurnExchangeId = (el: Element): string | null => {
      const turnEl = el.closest("[data-chat-scrollport] article > div > div[id]")
      if (turnEl?.id && /^[a-f0-9]{8,}$/i.test(turnEl.id)) {
        return `r_${turnEl.id}`
      }
      return null
    }

    // 辅助函数：提取 AI 回复的消息 ID
    const getMessageId = (el: Element): string | null => {
      const msgContent = el.closest(privateSelectors.outlineMessageContent)
      if (msgContent) {
        const turnId = msgContent.getAttribute("data-model-response-turn-id")
        const turnMatch = turnId?.match(/(r_[a-f0-9]+)/)
        if (turnMatch) return turnMatch[1]

        if (msgContent.id) {
          const match = msgContent.id.match(/(r_[a-f0-9]+)/)
          if (match) return match[1]
        }
      }
      return getTurnExchangeId(el)
    }

    // 辅助函数：提取用户提问的消息 ID
    const getUserQueryId = (el: Element): string | null => {
      const btn = el.querySelector(privateSelectors.outlineUserMetadataButton)
      if (btn) {
        const jslog = btn.getAttribute("jslog") || ""
        const match = jslog.match(/BardVeMetadataKey.*?["'](r_[a-f0-9]+)["']/)
        if (match) return match[1]
      }
      const turnId = getTurnExchangeId(el)
      if (turnId) return turnId

      const nextResponseTurnId = el.nextElementSibling
        ?.querySelector("[data-model-response-turn-id]")
        ?.getAttribute("data-model-response-turn-id")
      const nextMatch = nextResponseTurnId?.match(/(r_[a-f0-9]+)/)
      if (nextMatch) return nextMatch[1]

      return null
    }

    // 辅助函数：生成标题的稳定 ID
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

    const textSignatureCache = new WeakMap<Element, string>()
    const getTextSignature = (element: Element | null): string => {
      if (!element) return "none"
      const cached = textSignatureCache.get(element)
      if (cached) return cached
      const signature = hashTextForCache(element.textContent || "")
      textSignatureCache.set(element, signature)
      return signature
    }

    // 辅助函数：计算字数
    const userQuerySelector = this.getUserQuerySelector()
    const calculateWordCount = (
      startEl: Element,
      nextEl: Element | null,
      isUserQueryItem: boolean,
    ): number => {
      if (!startEl) return 0
      const signature = [
        isUserQueryItem ? "user" : "heading",
        getTextSignature(startEl),
        getTextSignature(nextEl),
        getTextSignature(container),
      ].join("|")
      const cached = this.outlineWordCountCache.get(startEl)
      if (cached?.signature === signature) return cached.count

      try {
        if (isUserQueryItem) {
          // 对于用户提问，Gemini 的结构是：
          // <user-query>...</user-query>
          // <model-response>...</model-response> (AI 回复)
          // 它们是 siblings。为了兼容可能存在的多个回复块（例如工具调用、引用等）
          // 我们收集直到下一个 user-query 之前的所有内容
          let current = startEl.nextElementSibling
          let totalLength = 0

          while (current) {
            if (current.matches(userQuerySelector)) {
              break // 遇到下一个用户提问，结束
            }

            if (current.matches(this.config.selectors.assistantResponse)) {
              // 获取 markdown 内容（排除思维链 model-thoughts）
              const markdownContent = current.querySelector(
                privateSelectors.outlineAssistantMarkdown,
              )
              if (markdownContent) {
                // 计算文本长度时排除思维链内容
                const thoughts = current.querySelector(privateSelectors.outlineThoughts)
                const thoughtsLength = thoughts?.textContent?.trim().length || 0
                const totalText = markdownContent.textContent?.trim().length || 0
                totalLength += Math.max(0, totalText - thoughtsLength)
              }
            }

            current = current.nextElementSibling
          }
          this.outlineWordCountCache.set(startEl, { signature, count: totalLength })
          return totalLength
        }

        // 对于标题（Heading），使用基类的 Range 工具方法
        const messageContent = startEl.closest(privateSelectors.outlineMessageContent)
        const count = this.calculateRangeWordCount(startEl, nextEl, messageContent || container)
        this.outlineWordCountCache.set(startEl, { signature, count })
        return count
      } catch {
        return 0
      }
    }

    // 统一收集逻辑：为了正确处理边界，即使不包含 userQueries，我们也最好获取它们作为边界参考
    // 但为了保持原有逻辑简单，我们分别处理
    // 实际上，如果不包含 userQueries，我们只需要在 Heading 之间计算
    // 用户提问本身就是一个自然的分割线，通常 Heading 不会跨越 User Query (因为是新的回复)
    // 所以如果不包含 UserQuery，boundary 只需要是下一个 Heading

    if (!includeUserQueries) {
      const headingSelectors: string[] = []
      for (let i = 1; i <= maxLevel; i++) {
        headingSelectors.push(`h${i}`)
      }

      const headings = Array.from(container.querySelectorAll(headingSelectors.join(", ")))

      headings.forEach((heading, index) => {
        if (this.shouldSkipOutlineHeading(heading)) return

        const level = parseInt(heading.tagName.charAt(1), 10)
        if (level <= maxLevel) {
          const item: OutlineItem = {
            level,
            text: heading.textContent?.trim() || "",
            element: heading,
          }

          // 尝试生成稳定 ID
          const msgId = getMessageId(heading)
          if (msgId) {
            const tagName = heading.tagName.toLowerCase()
            item.id = generateHeaderId(msgId, tagName, item.text)
          }

          // 字数统计
          if (showWordCount) {
            let nextBoundaryEl: Element | null = null
            // 寻找下一个边界
            for (let i = index + 1; i < headings.length; i++) {
              const candidate = headings[i]
              const candidateLevel = parseInt(candidate.tagName.charAt(1), 10)
              if (candidateLevel <= level) {
                nextBoundaryEl = candidate
                break
              }
            }
            item.wordCount = calculateWordCount(heading, nextBoundaryEl, false)
          }

          outline.push(item)
        }
      })
      return outline
    }

    // 包含用户提问的模式
    const headingSelectors: string[] = []
    for (let i = 1; i <= maxLevel; i++) {
      headingSelectors.push(`h${i}`)
    }

    const combinedSelector = `${userQuerySelector}, ${headingSelectors.join(", ")}`
    const allElements = Array.from(container.querySelectorAll(combinedSelector))

    allElements.forEach((element, index) => {
      const tagName = element.tagName.toLowerCase()

      if (element.matches(userQuerySelector)) {
        let queryText = this.extractUserQueryText(element)
        let isTruncated = false
        if (queryText.length > 200) {
          queryText = queryText.substring(0, 200)
          isTruncated = true
        }

        const item: OutlineItem = {
          level: 0,
          text: queryText,
          element,
          isUserQuery: true,
          isTruncated,
        }

        const msgId = getUserQueryId(element)
        if (msgId) {
          item.id = msgId
        }

        if (showWordCount) {
          // 用户提问的 nextBoundary 实际上对于 calculateWordCount(isUserQuery=true) 不重要
          // 但我们可以传 null
          item.wordCount = calculateWordCount(element, null, true)
        }

        outline.push(item)
      } else if (/^h[1-6]$/.test(tagName)) {
        if (this.shouldSkipOutlineHeading(element)) return

        const level = parseInt(tagName.charAt(1), 10)
        if (level <= maxLevel) {
          const item: OutlineItem = {
            level,
            text: element.textContent?.trim() || "",
            element,
          }

          const msgId = getMessageId(element)
          if (msgId) {
            const tagName = element.tagName.toLowerCase()
            item.id = generateHeaderId(msgId, tagName, item.text)
          }

          if (showWordCount) {
            let nextBoundaryEl: Element | null = null
            for (let i = index + 1; i < allElements.length; i++) {
              const candidate = allElements[i]
              const candidateTagName = candidate.tagName.toLowerCase()

              if (candidate.matches(userQuerySelector)) {
                nextBoundaryEl = candidate
                break
              }

              if (/^h[1-6]$/.test(candidateTagName)) {
                const candidateLevel = parseInt(candidateTagName.charAt(1), 10)
                if (candidateLevel <= item.level) {
                  nextBoundaryEl = candidate
                  break
                }
              }
            }
            item.wordCount = calculateWordCount(element, nextBoundaryEl, false)
          }

          outline.push(item)
        }
      }
    })

    return outline
  }

  // ==================== 生成状态检测 ====================

  isGenerating(options?: GeneratingCheckOptions): boolean {
    return this.checkGeneratingWithCache(() => {
      for (const selector of this.config.generating.existsSelectors) {
        let matches: NodeListOf<Element>
        try {
          matches = document.querySelectorAll(selector)
        } catch {
          continue
        }
        for (const element of Array.from(matches)) {
          if (element instanceof HTMLElement && this.isGeminiControlVisible(element)) {
            return { active: true, element, selector }
          }
        }
      }
      return { active: false }
    }, options)
  }

  getStopButtonSelectors(): string[] {
    return [...this.config.selectors.stopButton]
  }

  requiresDomConfirmationForNetworkGeneration(): boolean {
    return true
  }

  getModelName(): string | null {
    const switchLabel = document.querySelector(this.config.sitePrivateSelectors.modelName)
    if (switchLabel) {
      const spans = Array.from(switchLabel.querySelectorAll("span"))
      for (const span of spans) {
        if (span.getAttribute("aria-hidden") === "true") continue
        if (span.querySelector('[aria-hidden="true"]')) continue
        const text = span.textContent?.trim() || ""
        if (!text || text === "keyboard_arrow_down" || text === "expand_more") continue
        if (text.length <= 20) {
          return text
        }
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

  afterPropertiesSet(
    options: { modelLockConfig?: { enabled: boolean; keyword: string } } = {},
  ): void {
    super.afterPropertiesSet(options)

    const globalScope =
      typeof window !== "undefined" ? window : (globalThis as unknown as Record<string, unknown>)
    const unsafeWin = (globalScope as Record<string, unknown>).unsafeWindow
    if (unsafeWin && typeof unsafeWin === "object") {
      installGeminiCanvasCodeBridge(unsafeWin as Window)
    }

    if (!this.myStuffEnhancer) {
      this.myStuffEnhancer = new GeminiMyStuffEnhancer({
        getUserPathPrefix: () => this.getUserPathPrefix(),
        getConfig: () => this.config,
      })
      this.myStuffEnhancer.start()
    }

    this.startDeepResearchPanelActions()
    this.startGeminiCanvasPanelActions()
  }

  // ==================== 模型锁定 ====================

  getDefaultLockSettings(): { enabled: boolean; keyword: string } {
    return { enabled: false, keyword: "" }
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

  // ==================== 主题切换 ====================

  /**
   * 切换 Gemini 主题
   * 直接修改 localStorage + body.className 实现即时无感切换
   * @param targetMode 目标主题模式
   */
  async toggleTheme(targetMode: "light" | "dark"): Promise<boolean> {
    try {
      // Gemini 使用 "Bard-Color-Theme" 键存储主题
      // 值域：Bard-Light-Theme / Bard-Dark-Theme
      // 当设置为跟随系统时，localStorage 里没有这个变量
      const themeValue = targetMode === "dark" ? "Bard-Dark-Theme" : "Bard-Light-Theme"
      localStorage.setItem("Bard-Color-Theme", themeValue)

      // 同时更新 body.className（旧版 Angular）与 [data-root-style]（新版 React Island）
      if (targetMode === "dark") {
        document.body.classList.add("dark-theme")
        document.body.classList.remove("light-theme")
      } else {
        document.body.classList.remove("dark-theme")
        document.body.classList.add("light-theme")
      }
      document.querySelectorAll("[data-root-style]").forEach((el) => {
        el.setAttribute("data-root-style", targetMode)
      })

      // 更新 colorScheme
      document.body.style.colorScheme = targetMode

      // 触发 storage 事件（过渡窗口内延后至动画结束派发，避免宿主框架中途重渲染）
      runAfterThemeTransition(() => {
        window.dispatchEvent(
          new StorageEvent("storage", {
            key: "Bard-Color-Theme",
            newValue: themeValue,
            storageArea: localStorage,
          }),
        )
      }, "storage:Bard-Color-Theme")

      return true
    } catch (error) {
      console.error("[GeminiAdapter] toggleTheme error:", error)
      return false
    }
  }
}
