/**
 * Gemini Enterprise 适配器 (business.gemini.google)
 */
import { SITE_IDS } from "~constants"
import { DOMToolkit, isHiddenByAncestorStyle, isInsideOphelUi } from "~utils/dom-toolkit"
import { waitForConversationLoad } from "~utils/conversation-list-loader"
import { htmlToMarkdown } from "~utils/exporter"
import { setSafeHTML } from "~utils/trusted-types"

import {
  findAssistantMermaidBlocks,
  SiteAdapter,
  type AssistantMermaidBlock,
  type ConversationDeleteTarget,
  type ConversationInfo,
  type ConversationLoadOptions,
  type ConversationObserverConfig,
  type ExportConfig,
  type ModelSwitcherConfig,
  type NetworkMonitorConfig,
  type OutlineItem,
  type PanelAvoidanceConfig,
  type SiteDeleteConversationResult,
  type ZenModeConfig,
} from "./base"
import type { BuiltinSiteConfig } from "./declarative"
import {
  GEMINI_ENTERPRISE_CONFIG,
  GEMINI_ENTERPRISE_CONFIG_VERSION,
  type GeminiEnterpriseSiteConfig,
} from "./gemini-enterprise-config"

const GEMINI_ENTERPRISE_DELETE_REASON = {
  UI_FAILED: "delete_ui_failed",
  BATCH_ABORTED_AFTER_UI_FAILURE: "delete_batch_aborted_after_ui_failure",
} as const

const GEMINI_ENTERPRISE_DELETE_KEYWORDS = [
  "delete",
  "remove",
  "删除",
  "删掉",
  "移除",
  "supprimer",
  "eliminar",
  "löschen",
  "삭제",
  "削除",
  "hapus",
  "удал",
]

const GEMINI_ENTERPRISE_CANCEL_KEYWORDS = [
  "cancel",
  "取消",
  "annuler",
  "abbrechen",
  "취소",
  "キャンセル",
  "batal",
  "отмен",
]

export class GeminiEnterpriseAdapter extends SiteAdapter {
  protected config: GeminiEnterpriseSiteConfig = GEMINI_ENTERPRISE_CONFIG
  // 存储 clearOnInit 配置
  private clearOnInit = false
  private stealthSessionCount = 0
  private stealthCleanupTimer: ReturnType<typeof setTimeout> | null = null
  private stealthStyles = new Map<ParentNode, HTMLStyleElement>()
  private knownMenuRoots = new Set<ShadowRoot>()
  private themeToggleSeq = 0
  private activeThemePollCancel: (() => void) | null = null

  private cloneWithoutSrOnly(element: Element): Element {
    const clone = element.cloneNode(true) as Element
    clone.querySelectorAll(this.config.sitePrivateSelectors.srOnly).forEach((node) => node.remove())
    return clone
  }

  private queryFirst(root: ParentNode, selectors: readonly string[]): Element | null {
    for (const selector of selectors) {
      const element = root.querySelector(selector)
      if (element) return element
    }
    return null
  }

  private getConversationButton(element: ParentNode): Element | null {
    return this.queryFirst(element, this.config.sitePrivateSelectors.conversationButton)
  }

  private getConversationTitleElement(element: ParentNode): Element | null {
    const selector = this.config.conversation.titleSelector
    return selector ? element.querySelector(selector) : null
  }

  private getConversationMenuButtonElement(element: ParentNode): HTMLElement | null {
    const privateSelectors = this.config.sitePrivateSelectors
    return (
      (element.querySelector(privateSelectors.conversationMenuButton) as HTMLElement | null) ||
      (element.querySelector(privateSelectors.conversationMenuButtonFallback) as HTMLElement | null)
    )
  }

  private isConversationActive(button: Element, includeAria = true): boolean {
    const privateSelectors = this.config.sitePrivateSelectors
    return (
      button.matches(privateSelectors.conversationActive) ||
      (includeAria && button.matches(privateSelectors.conversationAriaActive))
    )
  }

  private getConversationUrl(id: string, cid = this.getCurrentCid()): string {
    const path = cid
      ? `/home/cid/${cid}/r/session/${id}`
      : this.config.conversation.urlTemplate.replace("{id}", id)
    return new URL(path, this.getNewTabUrl()).href
  }

  match(): boolean {
    return window.location.hostname.includes("business.gemini.google")
  }

  getSiteId(): string {
    return SITE_IDS.GEMINI_ENTERPRISE
  }

  getName(): string {
    return "Gemini Enterprise"
  }

  getBuiltinConfig(): GeminiEnterpriseSiteConfig {
    return GEMINI_ENTERPRISE_CONFIG
  }

  getBuiltinConfigVersion(): number {
    return GEMINI_ENTERPRISE_CONFIG_VERSION
  }

  applyMergedConfig(config: BuiltinSiteConfig): void {
    this.config = config as GeminiEnterpriseSiteConfig
  }

  getThemeColors(): { primary: string; secondary: string } {
    return { primary: "#4285f4", secondary: "#34a853" }
  }

  getQuickQuoteSupportMode() {
    return this.config.quickQuote
  }

  supportsHostThemeSync(): boolean {
    return this.config.supportsHostThemeSync
  }

  getNewTabUrl(): string {
    return "https://business.gemini.google"
  }

  isNewConversation(): boolean {
    return !window.location.pathname.includes("/session/")
  }

  /** 检测是否为分享页面 - Gemini Enterprise 特殊路径 */
  isSharePage(): boolean {
    // Gemini Enterprise 分享链接格式：/home/cid/{cid}/r/share/{id}
    return window.location.pathname.includes("/r/share/")
  }

  isUserConversationPage(): boolean {
    return !this.isSharePage() && /\/session\/[^/?#]+(?:\/|$)/i.test(window.location.pathname)
  }

  supportsTabRename(): boolean {
    return true
  }

  /** 获取当前的团队 CID */
  getCurrentCid(): string {
    const currentPath = window.location.pathname
    const cidMatch = currentPath.match(/\/home\/cid\/([^/]+)/)
    return cidMatch ? cidMatch[1] : ""
  }

  // ==================== 对话管理 ====================

  getSessionName(): string | null {
    const conversations = DOMToolkit.query(this.config.conversation.itemSelector, {
      all: true,
      shadow: this.config.conversation.shadow ?? true,
    }) as Element[]

    for (const conv of conversations) {
      const button = this.getConversationButton(conv)
      if (!button) continue

      const isActive = this.isConversationActive(button)

      if (isActive) {
        const titleEl = this.getConversationTitleElement(button)
        if (titleEl) {
          const name = titleEl.textContent?.trim()
          if (name) return name
        }
      }
    }

    return super.getSessionName()
  }

  getConversationTitle(): string | null {
    const items = DOMToolkit.query(this.config.conversation.itemSelector, {
      all: true,
      shadow: this.config.conversation.shadow ?? true,
    }) as Element[]
    for (const el of items) {
      const button = this.getConversationButton(el)
      if (button && this.isConversationActive(button, false)) {
        return this.getConversationTitleElement(button)?.textContent?.trim() || null
      }
    }
    return null
  }

  getConversationList(): ConversationInfo[] {
    const items = DOMToolkit.query(this.config.conversation.itemSelector, {
      all: true,
      shadow: this.config.conversation.shadow ?? true,
    }) as Element[]
    const cid = this.getCurrentCid()

    return Array.from(items)
      .map((el) => {
        const button = this.getConversationButton(el)
        if (!button) return null

        const id = this.extractConversationIdFromElement(button)
        if (!id) return null

        const titleEl = this.getConversationTitleElement(button)
        const title = titleEl ? titleEl.textContent?.trim() || "" : ""

        const isActive = this.isConversationActive(button)

        return {
          id,
          cid,
          title,
          url: this.getConversationUrl(id, cid),
          isActive,
        }
      })
      .filter((c): c is NonNullable<typeof c> => c !== null) as ConversationInfo[]
  }

  getLatestReplyText(): string | null {
    // 1. 找到 ucs-conversation 元素
    const ucsConversation = DOMToolkit.query(this.config.sitePrivateSelectors.conversationRoot, {
      shadow: true,
    }) as Element | null
    if (!ucsConversation || !ucsConversation.shadowRoot) return null

    // 2. 在 Shadow Root 中查找 .main
    const main = ucsConversation.shadowRoot.querySelector(
      this.config.sitePrivateSelectors.conversationMain,
    )
    if (!main) return null

    // 3. 查找所有轮次
    const turnSelector = this.config.export.turnSelector
    if (!turnSelector) return null
    const turns = main.querySelectorAll(turnSelector)
    if (turns.length === 0) return null

    // 4. 获取最后一个轮次
    const lastTurn = turns[turns.length - 1]

    // 5. 查找 AI 回复容器 (ucs-summary)
    const ucsSummary = lastTurn.querySelector(this.config.selectors.assistantResponse)
    if (!ucsSummary) return null

    // 6. 提取 Markdown 文档元素
    const markdownDoc = this.extractSummaryContent(ucsSummary)
    if (!markdownDoc) {
      // 降级：直接提取文本
      return this.extractTextWithLineBreaks(ucsSummary)
    }

    const sanitizedMarkdownDoc = this.cloneWithoutSrOnly(markdownDoc)
    const markdown = htmlToMarkdown(sanitizedMarkdownDoc).trim()
    if (markdown) {
      return markdown
    }

    return this.extractTextWithLineBreaks(sanitizedMarkdownDoc)
  }

  getSidebarScrollContainer(): Element | null {
    return (
      (DOMToolkit.query(this.config.selectors.sidebarScrollContainer, {
        shadow: true,
      }) as Element) ||
      (DOMToolkit.query(this.config.sitePrivateSelectors.sidebarScrollFallback, {
        shadow: true,
      }) as Element)
    )
  }

  getConversationObserverConfig(): ConversationObserverConfig {
    const conversation = this.config.conversation
    return {
      selector: conversation.itemSelector,
      shadow: conversation.shadow ?? true,
      extractInfo: (el) => {
        const button = this.getConversationButton(el)
        if (!button) return null

        const id = this.extractConversationIdFromElement(button)
        if (!id) return null

        const titleEl = this.getConversationTitleElement(button)
        const title = titleEl?.textContent?.trim() || ""
        const cid = this.getCurrentCid()

        return {
          id,
          cid,
          title,
          url: new URL(`/home/cid/${cid}/r/session/${id}`, this.getNewTabUrl()).href,
        }
      },
      getTitleElement: (el) => {
        const button = this.getConversationButton(el)
        return (button ? this.getConversationTitleElement(button) : null) || el
      },
    }
  }

  navigateToConversation(id: string, url?: string): boolean {
    const targetUrl = url || this.getConversationUrl(id)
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
      if (!result.success && result.reason === GEMINI_ENTERPRISE_DELETE_REASON.UI_FAILED) {
        for (let i = index + 1; i < targets.length; i++) {
          results.push({
            id: targets[i].id,
            success: false,
            method: "none",
            reason: GEMINI_ENTERPRISE_DELETE_REASON.BATCH_ABORTED_AFTER_UI_FAILURE,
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
    const uiSuccess = await this.deleteConversationViaUi(target.id)
    return {
      id: target.id,
      success: uiSuccess,
      method: uiSuccess ? "ui" : "none",
      reason: uiSuccess ? undefined : GEMINI_ENTERPRISE_DELETE_REASON.UI_FAILED,
    }
  }

  private async deleteConversationViaUi(id: string): Promise<boolean> {
    const row = await this.findConversationRowWithRetry(id)
    if (!row) return false

    row.scrollIntoView({ block: "center", behavior: "auto" })
    this.revealConversationActions(row)

    const menuButton = await this.findConversationMenuButton(row)
    if (!menuButton) return false

    const menuRoot = await this.openConversationMenu(row, menuButton)
    if (!menuRoot) return false

    const deleteItem = await this.waitForDeleteMenuItem(menuButton, 2500, menuRoot)
    if (!deleteItem) {
      document.body.click()
      return false
    }
    this.simulateClick(deleteItem)

    // Optimistically remove current row from DOM to prevent observer from re-adding
    // the just-deleted item back into local store before remote UI finishes syncing.
    this.removeConversationRowElement(row, id)

    // Gemini Enterprise deletes immediately after clicking delete (no second confirm dialog).
    const removed = await this.waitForConversationRemoved(id, 5200)
    const menuClosed = await this.waitForMenuClosed(1200)
    const success = removed || menuClosed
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
    const expected = id.trim()
    const rows = this.findAllElementsBySelector(
      this.config.conversation.itemSelector,
    ) as HTMLElement[]
    for (const row of rows) {
      const rowId = this.extractConversationIdFromElement(row)
      if (rowId && rowId === expected) {
        return row
      }
    }

    const hrefCandidates = [
      `a[href*="/session/${expected}"]`,
      `a[href$="/session/${expected}"]`,
      `a[href*="/r/session/${expected}"]`,
      `a[href$="/r/session/${expected}"]`,
    ]

    for (const selector of hrefCandidates) {
      const anchor = DOMToolkit.query(selector, { shadow: true }) as HTMLElement | null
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

    const menuBtn = this.getConversationMenuButtonElement(element)
    if (!menuBtn) return ""

    const value = menuBtn.getAttribute(this.config.conversation.idFrom.attr ?? "id") || ""
    const id = new RegExp(this.config.conversation.idFrom.regex).exec(value)?.[1] || ""
    return /^\d+$/.test(id) ? id : ""
  }

  private async findConversationMenuButton(row: HTMLElement): Promise<HTMLElement | null> {
    const privateSelectors = this.config.sitePrivateSelectors
    const actionSelectors = privateSelectors.conversationActionButton

    const rowId = this.extractConversationIdFromElement(row)

    for (let attempt = 0; attempt < 10; attempt++) {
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
        if (rowId) {
          const exact = candidates.find((candidate) => candidate.id === `menu-${rowId}`)
          if (exact) return exact
        }

        const menuIconCandidate = candidates.find((candidate) => {
          return candidate.querySelector(privateSelectors.conversationMenuIcon) !== null
        })
        if (menuIconCandidate) return menuIconCandidate

        const fallbackVisible = candidates
          .filter((candidate) => this.isVisible(candidate))
          .sort((a, b) => b.getBoundingClientRect().right - a.getBoundingClientRect().right)[0]
        if (fallbackVisible) return fallbackVisible
      }

      await this.sleep(90)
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

  private revealConversationActions(scope: HTMLElement): void {
    const events: Array<keyof GlobalEventHandlersEventMap> = [
      "mouseenter",
      "mouseover",
      "mousemove",
    ]

    for (const eventName of events) {
      scope.dispatchEvent(
        new MouseEvent(eventName, {
          bubbles: true,
          cancelable: true,
          view: window,
        }),
      )
    }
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

        const text = this.getSignalText(item)
        if (!this.hasKeyword(text, GEMINI_ENTERPRISE_DELETE_KEYWORDS)) continue
        if (this.hasKeyword(text, GEMINI_ENTERPRISE_CANCEL_KEYWORDS)) continue
        return item
      }

      const visibleItems = candidates.filter((item) => this.isVisible(item))
      if (visibleItems.length > 0) {
        lastVisibleItems = visibleItems
      }

      await this.sleep(80)
    }

    if (lastVisibleItems.length > 0) {
      const fallback = lastVisibleItems[lastVisibleItems.length - 1]
      const text = this.getSignalText(fallback)
      if (!this.hasKeyword(text, GEMINI_ENTERPRISE_CANCEL_KEYWORDS)) {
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

    const controlled = this.getMenuContainerFromTrigger(trigger)
    if (controlled) {
      results.push(...(Array.from(controlled.querySelectorAll(selectors)) as HTMLElement[]))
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

    const safeId =
      typeof CSS !== "undefined" && typeof CSS.escape === "function"
        ? CSS.escape(controlledId)
        : controlledId
    return (DOMToolkit.query(`#${safeId}`, { shadow: true }) as HTMLElement | null) || null
  }

  private findVisibleMenuContainer(): HTMLElement | null {
    const menus = this.findAllElementsBySelector(
      this.config.sitePrivateSelectors.conversationMenuContainer,
    ) as HTMLElement[]
    const visible = menus.filter((menu) => this.isVisible(menu))
    if (visible.length === 0) return null
    return visible[visible.length - 1]
  }

  private async waitForMenuClosed(timeout = 1200): Promise<boolean> {
    const start = Date.now()
    while (Date.now() - start < timeout) {
      if (!this.findVisibleMenuContainer()) return true
      await this.sleep(80)
    }
    return false
  }

  private removeConversationRowElement(row: HTMLElement, id: string): void {
    const candidates = [
      row,
      row.closest("li") as HTMLElement | null,
      this.findConversationRow(id),
    ].filter((item): item is HTMLElement => item instanceof HTMLElement)

    const unique = new Set<HTMLElement>()
    for (const candidate of candidates) {
      if (unique.has(candidate)) continue
      unique.add(candidate)
      if (candidate.isConnected) {
        candidate.remove()
      }
    }
  }

  private async waitForConversationRemoved(id: string, timeout = 5200): Promise<boolean> {
    const start = Date.now()
    while (Date.now() - start < timeout) {
      if (!this.findConversationRow(id)) return true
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
      const cid = this.getCurrentCid()
      const fallback = cid ? `/home/cid/${cid}/r` : "/"
      try {
        window.history.replaceState(window.history.state, "", fallback)
      } catch {
        // ignore route state failures
      }
    }
  }

  private getCurrentConversationIdFromPath(): string | null {
    const match = window.location.pathname.match(/\/session\/([^/?#]+)/)
    return match?.[1] || null
  }

  private getSignalText(element: HTMLElement): string {
    return [
      element.textContent || "",
      element.getAttribute("aria-label") || "",
      element.getAttribute("title") || "",
      element.getAttribute("data-test-id") || "",
      element.getAttribute("data-testid") || "",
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

  // ==================== 页面宽度控制 ====================

  getWidthSelectors() {
    return this.config.widthSelectors.map((selector) => ({ ...selector }))
  }

  getPanelAvoidanceConfig(): PanelAvoidanceConfig {
    const privateSelectors = this.config.sitePrivateSelectors
    return {
      scopeSelector: privateSelectors.panelScope,
      widthSelectors: this.getWidthSelectors(),
      insetSelectors: [
        {
          selector: privateSelectors.panelScope,
          extraCss:
            "box-sizing: border-box; width: 100% !important; max-width: 100% !important; min-width: 0 !important;",
        },
        {
          selector: privateSelectors.inputArea,
          extraCss:
            "box-sizing: border-box; width: 100% !important; max-width: 100% !important; min-width: 0 !important;",
        },
      ],
      defaultWidth: "760px",
      gap: 16,
    }
  }

  /** 用户问题宽度选择器（Shadow DOM 内部，需要高优先级覆盖 :host([spk2])）*/
  getUserQueryWidthSelectors() {
    return this.config.sitePrivateSelectors.userQueryWidth.map((selector) => ({
      selector,
      property: "max-width",
      noCenter: true,
    }))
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

  getZenModeConfig(): ZenModeConfig {
    return this.cloneZenModeConfig(this.config.zenMode)
  }

  getCleanModeConfig(): ZenModeConfig {
    return this.cloneZenModeConfig(this.config.cleanMode)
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

  private isGeminiEnterpriseStopButton(element: Element): boolean {
    return this.config.selectors.stopButton.some((selector) => {
      try {
        return element.matches(selector) || Boolean(DOMToolkit.closestComposed(element, selector))
      } catch {
        return false
      }
    })
  }

  private isGeminiEnterpriseControlVisible(element: HTMLElement): boolean {
    if (!element.isConnected) return false
    if (isInsideOphelUi(element)) return false
    if (isHiddenByAncestorStyle(element)) return false
    if (typeof element.getBoundingClientRect !== "function") {
      return element.offsetParent !== null
    }
    const rect = element.getBoundingClientRect()
    return rect.width > 0 && rect.height > 0
  }

  isSubmitButtonDisabled(button: HTMLElement): boolean {
    if (super.isSubmitButtonDisabled(button)) return true

    const host = DOMToolkit.closestComposed(button, "md-icon-button")
    if (!host) return false
    return (
      host.hasAttribute("disabled") ||
      host.getAttribute("aria-disabled") === "true" ||
      host.getAttribute("data-disabled") === "true"
    )
  }

  findSubmitButton(editor: HTMLElement | null): HTMLElement | null {
    // 生成期间发送槽位会切换为停止按钮或加载态，绝不能误返回停止按钮
    if (this.isGenerating()) return null

    const editorScope = editor
      ? DOMToolkit.closestComposed(
          editor,
          `${this.config.sitePrivateSelectors.inputArea}, ucs-search-bar, form`,
        )
      : null

    // 在已知输入区容器内允许跨嵌套 ShadowRoot 匹配 Send/发送；
    // 无输入区容器时仅使用配置中已收窄的选择器，不命中页面无关 Send 按钮或 Ophel UI。
    const selectors = editorScope
      ? [
          ...this.getSubmitButtonSelectors(),
          'button[aria-label*="发送"]',
          'button[aria-label*="Send"]',
        ]
      : this.getSubmitButtonSelectors()

    const queryParents: Node[] = editorScope
      ? editorScope.shadowRoot
        ? [editorScope.shadowRoot, editorScope]
        : [editorScope]
      : [document]

    const seen = new Set<HTMLElement>()
    let firstVisibleFallback: HTMLElement | null = null

    for (const parent of queryParents) {
      for (const selector of selectors) {
        const matched = DOMToolkit.query(selector, {
          parent,
          all: true,
          shadow: true,
        }) as Element[] | null
        if (!matched || !Array.isArray(matched)) continue

        for (const node of matched) {
          if (!(node instanceof HTMLElement) || seen.has(node)) continue
          seen.add(node)

          if (this.isGeminiEnterpriseStopButton(node)) continue
          if (!this.isGeminiEnterpriseControlVisible(node)) continue

          if (!this.isSubmitButtonDisabled(node)) {
            return node
          }

          if (!firstVisibleFallback) {
            firstVisibleFallback = node
          }
        }
      }
    }

    return firstVisibleFallback
  }

  isValidTextarea(element: HTMLElement): boolean {
    // 排除搜索框
    if ((element as HTMLInputElement).type === "search") return false
    if (element.matches(this.config.sitePrivateSelectors.textareaHostExclusion)) return false
    if (element.getAttribute("aria-label")?.includes("搜索")) return false
    if ((element as HTMLInputElement).placeholder?.includes("搜索")) return false
    // 排除脚本自己的 UI（面板、队列 overlay、弹窗层等）
    if (element.classList.contains("prompt-search-input")) return false
    if (element.id === "prompt-search") return false
    if (isInsideOphelUi(element)) return false
    if (
      Array.from(element.classList).some(
        (cls) => cls.startsWith("gh-queue-") || cls.startsWith("gh-"),
      )
    )
      return false

    // 必须是 contenteditable 或者 ProseMirror
    const isVisible = this.isTextareaVisible(element)
    const isContentEditable = element.getAttribute("contenteditable") === "true"
    const isProseMirror = element.classList.contains("ProseMirror")
    return isVisible && (isContentEditable || isProseMirror || element.tagName === "TEXTAREA")
  }

  /** 覆盖基类：使用 DOMToolkit 在 Shadow DOM 中查找输入框 */
  findTextarea(): HTMLElement | null {
    const element = DOMToolkit.query(this.getTextareaSelectors(), {
      shadow: true,
      filter: (el) => this.isValidTextarea(el as HTMLElement),
    }) as HTMLElement | null

    if (element) {
      this.textarea = element
      return element
    }
    return super.findTextarea()
  }

  /** 覆盖基类：清空输入框（插入零宽字符修复中文输入首字母问题）*/
  clearTextarea(): void {
    if (!this.textarea) return
    if (!this.textarea.isConnected) {
      this.textarea = null
      return
    }

    this.textarea.focus()
    // Shadow DOM 场景：不做严格的焦点检查

    document.execCommand("selectAll", false, undefined)
    // 插入零宽空格替换旧内容（修复中文输入首字母问题）
    document.execCommand("insertText", false, "\u200B")
  }

  /** 覆盖基类：向输入框插入内容 */
  insertPrompt(content: string): boolean {
    // 重新获取一下，以防切页面后元素失效
    const editor = this.textarea || this.findTextarea()

    if (!editor) {
      console.warn("[GeminiEnterpriseAdapter] Editor not found during insert.")
      return false
    }

    if (!editor.isConnected) {
      this.textarea = null
      return false
    }

    this.textarea = editor
    editor.click()
    editor.focus()

    // 辅助：检查编辑器是否包含目标内容（排除零宽字符等）
    const hasContent = () => {
      const text = editor.textContent?.replace(/[\u200B\u200C\u200D\uFEFF]/g, "") || ""
      return text.includes(content)
    }

    // 第 1 步：尝试通过原生的 Paste 事件，这是欺骗复杂编辑器（ProseMirror、Draft.js）的绝佳途径
    try {
      const dataTransfer = new DataTransfer()
      dataTransfer.setData("text/plain", content)
      const pasteEvent = new ClipboardEvent("paste", {
        bubbles: true,
        cancelable: true,
        clipboardData: dataTransfer,
      })

      editor.dispatchEvent(pasteEvent)

      if (hasContent()) {
        editor.dispatchEvent(new Event("input", { bubbles: true }))
        editor.dispatchEvent(new Event("change", { bubbles: true }))
        editor.dispatchEvent(
          new KeyboardEvent("keydown", { bubbles: true, key: " ", code: "Space" }),
        )
        editor.dispatchEvent(new KeyboardEvent("keyup", { bubbles: true, key: " ", code: "Space" }))
        return true
      }
    } catch {
      // 忽略 Paste 失败
    }

    // 第 2 步：常规的 DOM execCommand 降级
    try {
      document.execCommand("selectAll", false, undefined)
      const success = document.execCommand("insertText", false, content)
      if (success && hasContent()) {
        editor.dispatchEvent(new Event("input", { bubbles: true }))
        editor.dispatchEvent(new Event("change", { bubbles: true }))
        return true
      }
    } catch {
      // execCommand 失败
    }

    // 第 3 步：beforeinput 事件（现代 ProseMirror 支持）
    try {
      editor.focus()
      const sel = editor.ownerDocument.getSelection()
      if (sel) {
        sel.selectAllChildren(editor)
        sel.collapseToEnd()
      }

      const beforeInputEvent = new InputEvent("beforeinput", {
        bubbles: true,
        cancelable: true,
        inputType: "insertText",
        data: content,
      })
      editor.dispatchEvent(beforeInputEvent)

      const inputEvent = new InputEvent("input", {
        bubbles: true,
        cancelable: true,
        inputType: "insertText",
        data: content,
      })
      editor.dispatchEvent(inputEvent)

      if (hasContent()) {
        return true
      }
    } catch {
      // beforeinput 失败
    }

    // 第 4 步：直接操作 DOM（最后手段，ProseMirror 可能不认）
    try {
      let p = editor.querySelector("p")
      let isNewP = false
      if (!p) {
        p = document.createElement("p")
        editor.appendChild(p)
        isNewP = true
      }

      p.textContent = content

      if (isNewP || content) {
        editor.dispatchEvent(new Event("input", { bubbles: true }))
        editor.dispatchEvent(new Event("change", { bubbles: true }))
      }

      // 事件轰炸收尾
      editor.dispatchEvent(
        new InputEvent("input", {
          bubbles: true,
          cancelable: true,
          inputType: "insertText",
          data: content,
        }),
      )
      editor.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: " ", code: "Space" }))
      editor.dispatchEvent(new KeyboardEvent("keyup", { bubbles: true, key: " ", code: "Space" }))
      editor.dispatchEvent(new Event("change", { bubbles: true }))

      if (hasContent()) {
        return true
      }
    } catch {
      // DOM 操作失败
    }

    // 所有策略都失败了
    console.warn("[GeminiEnterpriseAdapter] All insert strategies failed for content insertion.")
    return false
  }

  // ==================== 滚动容器 ====================

  getScrollContainer(): HTMLElement | null {
    for (const selector of this.config.selectors.scrollContainer) {
      const container = DOMToolkit.query(selector, { shadow: true }) as HTMLElement
      if (container && container.scrollHeight > container.clientHeight) {
        return container
      }
    }

    // 回退到基类
    return super.getScrollContainer()
  }

  /**
   * 覆盖基类：手动滚动 .chat-mode-scroller 容器，避免 scrollIntoView 导致外层
   * mat-sidenav-content 等祖先容器被意外滚动（Shadow DOM 多层嵌套场景）。
   */
  scrollToOutlineTarget(element: HTMLElement): void {
    const container = this.getScrollContainer()
    if (container) {
      const containerRect = container.getBoundingClientRect()
      const elementRect = element.getBoundingClientRect()
      const targetScrollTop = container.scrollTop + (elementRect.top - containerRect.top)
      container.scrollTo({
        top: targetScrollTop,
        behavior: "instant",
        __bypassLock: true,
      } as any)
    } else {
      super.scrollToOutlineTarget(element)
    }
  }

  getResponseContainerSelector(): string {
    return this.config.selectors.responseContainer
  }

  getChatContentSelectors(): string[] {
    return [...this.config.selectors.chatContent]
  }

  // ==================== 大纲提取 ====================

  /** Gemini Enterprise: .question-block 是用户提问的容器 */
  getUserQuerySelector(): string {
    return this.config.selectors.userQuery
  }

  /**
   * 从用户提问元素中提取文本
   * Gemini Enterprise: 文本在 ucs-fast-markdown 的 Shadow DOM 中
   */
  extractUserQueryText(element: Element): string {
    // 查找 ucs-fast-markdown 元素
    const markdown = element.querySelector(this.config.sitePrivateSelectors.markdownHost)
    if (!markdown || !markdown.shadowRoot) {
      return this.extractTextWithLineBreaks(element)
    }

    // 在 Shadow DOM 中查找完整文本
    const markdownDoc = markdown.shadowRoot.querySelector(
      this.config.sitePrivateSelectors.markdownDocument,
    )
    if (markdownDoc) {
      return this.extractTextWithLineBreaks(markdownDoc)
    }

    return this.extractTextWithLineBreaks(element)
  }

  extractAssistantResponseText(element: Element): string {
    const markdownDoc = this.extractSummaryContent(element)
    if (!markdownDoc) {
      return this.extractTextWithLineBreaks(element)
    }

    const sanitizedMarkdownDoc = this.cloneWithoutSrOnly(markdownDoc)
    const markdown = htmlToMarkdown(sanitizedMarkdownDoc).trim()
    if (markdown) {
      return markdown
    }

    return this.extractTextWithLineBreaks(sanitizedMarkdownDoc)
  }

  /**
   * 从用户提问元素中提取原始 Markdown 文本
   * Gemini Enterprise：.markdown-document 内部每行是一个 <p> 标签
   * 需要按段落提取并用换行符连接还原原始 Markdown
   */
  extractUserQueryMarkdown(element: Element): string {
    const markdown = element.querySelector(this.config.sitePrivateSelectors.markdownHost)
    if (!markdown || !markdown.shadowRoot) {
      return element.textContent?.trimEnd() || ""
    }

    const markdownDoc = markdown.shadowRoot.querySelector(
      this.config.sitePrivateSelectors.markdownDocument,
    )
    if (!markdownDoc) {
      return element.textContent?.trimEnd() || ""
    }

    // 按段落（p 标签）提取，用换行符连接
    const paragraphs = markdownDoc.querySelectorAll("p")
    if (paragraphs.length === 0) {
      return markdownDoc.textContent?.trimEnd() || ""
    }

    const lines = Array.from(paragraphs).map((p) => p.textContent || "")
    return lines.join("\n").trimEnd()
  }

  /**
   * 将渲染后的 HTML 替换到用户提问元素中
   * Gemini Enterprise：在 Shadow DOM 中隐藏原内容并插入渲染容器
   */
  replaceUserQueryContent(element: Element, html: string): boolean {
    const markdown = element.querySelector(this.config.sitePrivateSelectors.markdownHost)
    if (!markdown || !markdown.shadowRoot) return false

    const markdownDoc = markdown.shadowRoot.querySelector(
      this.config.sitePrivateSelectors.markdownDocument,
    )
    if (!markdownDoc) return false

    // 检查是否已经处理过
    if (markdownDoc.nextElementSibling?.classList.contains("gh-user-query-markdown")) {
      return false
    }

    // 创建渲染容器并插入到 Shadow DOM 中
    const rendered = document.createElement("div")
    rendered.className = "gh-user-query-markdown gh-markdown-preview"
    if (!setSafeHTML(rendered, html)) {
      return false
    }

    // 隐藏原内容
    ;(markdownDoc as HTMLElement).style.display = "none"

    markdownDoc.after(rendered)
    return true
  }

  /**
   * 从 ucs-summary 元素中提取可用于 htmlToMarkdown 的 DOM 元素
   * Gemini Enterprise 使用多层 Shadow DOM，需要递归查找
   */
  extractSummaryContent(ucsSummary: Element): Element | null {
    const findMarkdownDocument = (root: Element | ShadowRoot, depth = 0): Element | null => {
      if (depth > 10 || !root) return null

      // 如果 root 本身有 shadowRoot，先进入它
      const shadowRoot = (root as Element).shadowRoot || (root.nodeType === 11 ? root : null)
      const searchRoot = shadowRoot || root

      // 在当前层级查找 .markdown-document
      if ("querySelector" in searchRoot) {
        const markdownDoc = searchRoot.querySelector(
          this.config.sitePrivateSelectors.markdownDocument,
        )
        if (markdownDoc) return markdownDoc
      }

      // 递归搜索子元素的 Shadow DOM
      const elements = "querySelectorAll" in searchRoot ? searchRoot.querySelectorAll("*") : []
      for (const el of Array.from(elements)) {
        if (el.shadowRoot) {
          const found = findMarkdownDocument(el.shadowRoot, depth + 1)
          if (found) return found
        }
      }

      return null
    }

    return findMarkdownDocument(ucsSummary)
  }

  /** 在 Shadow DOM 中递归查找标题 */
  private findHeadingsInShadowDOM(
    root: Element | Document | ShadowRoot,
    outline: OutlineItem[],
    maxLevel: number,
    depth: number,
    turnId?: string,
    messageHeaderCounts: Record<string, number> = {},
  ): void {
    if (depth > 15) return

    // 如果传入的是一个有 shadowRoot 的元素，先进入其 Shadow Root
    if ("shadowRoot" in root && (root as Element).shadowRoot) {
      this.findHeadingsInShadowDOM(
        (root as Element).shadowRoot!,
        outline,
        maxLevel,
        depth + 1,
        turnId,
        messageHeaderCounts,
      )
      return
    }

    // 在当前层级查找标题（h1-h6）
    if (root !== document && "querySelectorAll" in root) {
      const headingSelector = Array.from({ length: maxLevel }, (_, i) => `h${i + 1}`).join(", ")
      try {
        const headings = root.querySelectorAll(headingSelector)
        headings.forEach((heading) => {
          // 排除用户提问渲染容器内的标题
          if (this.isInRenderedMarkdownContainer(heading)) return

          // 只匹配包含 data-markdown-start-index 的标题（排除 logo 等非 AI 回复内容）
          const spans = heading.querySelectorAll(this.config.sitePrivateSelectors.headingMarker)
          if (spans.length > 0) {
            const level = parseInt(heading.tagName[1], 10)
            const text = Array.from(spans)
              .map((s) => s.textContent?.trim())
              .join("")
            if (text) {
              const item: OutlineItem = { level, text, element: heading }

              // 如果有 Turn ID，生成稳定 ID
              if (turnId) {
                const tagName = heading.tagName.toLowerCase()
                // ID 格式: TurnID::tagName-text-count
                // e.g. 7038_5593::h3-标题内容-0
                const key = `${tagName}-${text}`
                const count = messageHeaderCounts[key] || 0
                messageHeaderCounts[key] = count + 1
                item.id = `${turnId}::${key}::${count}`
              }

              outline.push(item)
            }
          }
        })
      } catch {
        // 忽略选择器错误
      }
    }

    // 递归查找 Shadow DOM
    if ("querySelectorAll" in root) {
      const allElements = root.querySelectorAll("*")
      for (const el of Array.from(allElements)) {
        if (el.shadowRoot) {
          this.findHeadingsInShadowDOM(
            el.shadowRoot,
            outline,
            maxLevel,
            depth + 1,
            turnId,
            messageHeaderCounts,
          )
        }
      }
    }
  }

  /**
   * 从页面提取大纲（使用递归 Shadow DOM 搜索）
   */
  extractOutline(maxLevel = 6, includeUserQueries = false, showWordCount = false): OutlineItem[] {
    const outline: OutlineItem[] = []

    // 辅助函数：从 ucs-summary 元素中提取文本字数（穿透 Shadow DOM）
    const extractSummaryWordCount = (ucsSummary: Element): number => {
      const markdownDoc = this.extractSummaryContent(ucsSummary)
      if (markdownDoc) {
        return markdownDoc.textContent?.trim().length || 0
      }
      return ucsSummary.textContent?.trim().length || 0
    }

    if (!includeUserQueries) {
      // 原有逻辑：只提取标题（使用递归 Shadow DOM 搜索）
      this.findHeadingsInShadowDOM(document, outline, maxLevel, 0)

      // 如果需要字数统计，遍历 outline 并为每个标题计算字数
      if (showWordCount) {
        outline.forEach((item, index) => {
          if (!item.element) return

          // 找到标题所在的 .markdown-document 容器
          const markdownDoc = item.element.closest(
            this.config.sitePrivateSelectors.markdownDocument,
          )
          if (markdownDoc) {
            // 找到下一个同级或更高级别的标题作为边界
            let nextBoundaryEl: Element | null = null
            for (let i = index + 1; i < outline.length; i++) {
              if (outline[i].level <= item.level) {
                nextBoundaryEl = outline[i].element || null
                break
              }
            }
            item.wordCount = this.calculateRangeWordCount(item.element, nextBoundaryEl, markdownDoc)
          }
        })
      }

      return outline
    }

    // 开启用户提问分组模式
    // 策略：按轮次遍历。结构为 ucs-conversation -> shadowRoot -> .main -> .turn
    // 每个 .turn 包含 .question-block（用户提问）和 ucs-summary（AI 回复）

    // 1. 找到 ucs-conversation 元素
    const ucsConversation = DOMToolkit.query(this.config.sitePrivateSelectors.conversationRoot, {
      shadow: true,
    }) as Element | null
    if (!ucsConversation || !ucsConversation.shadowRoot) {
      // 回退：如果找不到 ucs-conversation，使用原有逻辑
      this.findHeadingsInShadowDOM(document, outline, maxLevel, 0)
      return outline
    }

    // 2. 在 ucs-conversation 的 Shadow Root 中查找 .main 下的所有 .turn
    const main = ucsConversation.shadowRoot.querySelector(
      this.config.sitePrivateSelectors.conversationMain,
    )
    if (!main) {
      this.findHeadingsInShadowDOM(document, outline, maxLevel, 0)
      return outline
    }

    const turnSelector = this.config.export.turnSelector
    if (!turnSelector) return outline
    const turnContainers = main.querySelectorAll(turnSelector)

    // 3. 遍历每个轮次
    turnContainers.forEach((turn) => {
      // 3.0 提取轮次 ID (Turn ID)
      // jslog="257629;track:impressionasVeMetadata:[null,null,null,&quot;7038012297388346599_5593580960293487735&quot;];"
      const jslog = turn.getAttribute("jslog") || ""
      // 提取 ID: 匹配连续的 digits_digits 格式
      // 简化正则以兼容 HTML 实体编码 (&quot;) 和普通引号
      const idMatch = jslog.match(/(\d+_\d+)/)
      const turnId = idMatch ? idMatch[1] : undefined

      // 3.1 在轮次中查找用户提问 (.question-block)
      const questionBlock = turn.querySelector(this.config.selectors.userQuery)
      const ucsSummary = turn.querySelector(this.config.selectors.assistantResponse)

      if (questionBlock) {
        let queryText = this.extractUserQueryText(questionBlock)
        let isTruncated = false
        if (queryText.length > 200) {
          queryText = queryText.substring(0, 200)
          isTruncated = true
        }

        const item: OutlineItem = {
          level: 0,
          text: queryText,
          element: questionBlock,
          isUserQuery: true,
          isTruncated,
          id: turnId, // Assign Turn ID to User Query
        }

        // 计算字数：统计此轮次的 AI 回复
        if (showWordCount && ucsSummary) {
          item.wordCount = extractSummaryWordCount(ucsSummary)
        }

        outline.push(item)
      }

      // 3.2 在轮次的 ucs-summary 中查找标题（递归进入 Shadow DOM）
      if (ucsSummary) {
        const turnHeadings: OutlineItem[] = []
        // Pass Turn ID as context for generating heading IDs
        this.findHeadingsInShadowDOM(ucsSummary, turnHeadings, maxLevel, 0, turnId)

        // 为标题计算字数
        if (showWordCount) {
          const markdownDoc = this.extractSummaryContent(ucsSummary)
          turnHeadings.forEach((h, index) => {
            if (!h.element) return

            // 找到下一个边界
            let nextBoundaryEl: Element | null = null
            for (let i = index + 1; i < turnHeadings.length; i++) {
              if (turnHeadings[i].level <= h.level) {
                nextBoundaryEl = turnHeadings[i].element || null
                break
              }
            }

            h.wordCount = this.calculateRangeWordCount(
              h.element,
              nextBoundaryEl,
              markdownDoc || ucsSummary,
            )
          })
        }

        turnHeadings.forEach((h) => outline.push(h))
      }
    })

    return outline
  }

  /**
   * 覆盖基类方法：使用 DOMToolkit 穿透 Shadow DOM 查找标题元素
   */
  findElementByHeading(level: number, text: string): Element | null {
    // 使用 DOMToolkit 穿透 Shadow DOM 查找所有匹配的 h{level} 元素
    const headings = DOMToolkit.query(`h${level}`, {
      all: true,
      shadow: true,
    }) as Element[]

    for (const h of headings) {
      if (h.textContent?.trim() === text) {
        return h
      }
    }
    return null
  }

  getExportConfig(): ExportConfig {
    return { ...this.config.export }
  }

  getAssistantMermaidSupportMode() {
    return this.config.mermaidSupport
  }

  getAssistantMermaidBlocks(root: ParentNode): AssistantMermaidBlock[] {
    const summaryRoot =
      root instanceof Element
        ? root.matches(this.config.selectors.assistantResponse)
          ? root
          : ((root.closest(this.config.selectors.assistantResponse) ||
              DOMToolkit.query(this.config.selectors.assistantResponse, {
                parent: root,
                shadow: true,
              })) as Element | null)
        : (DOMToolkit.query(this.config.selectors.assistantResponse, {
            parent: root as Node,
            shadow: true,
          }) as Element | null) || null

    if (!summaryRoot) {
      return []
    }

    const markdownDoc = this.extractSummaryContent(summaryRoot)
    return markdownDoc
      ? findAssistantMermaidBlocks(markdownDoc, true)
      : findAssistantMermaidBlocks(summaryRoot, true)
  }

  // ==================== 生成状态检测 ====================

  /** 检测 AI 是否正在生成响应（递归 Shadow DOM 搜索）*/
  isGenerating(): boolean {
    const findInShadow = (root: Document | ShadowRoot, depth = 0): boolean => {
      if (depth > 10) return false

      for (const selector of this.config.generating.existsSelectors) {
        let indicators: NodeListOf<Element>
        try {
          indicators = root.querySelectorAll(selector)
        } catch {
          continue
        }
        for (const indicator of Array.from(indicators)) {
          if (!(indicator instanceof HTMLElement)) continue
          if (isInsideOphelUi(indicator)) continue
          if (indicator.offsetParent !== null && !isHiddenByAncestorStyle(indicator)) {
            return true
          }
        }
      }

      // 递归搜索 Shadow DOM
      const elements = root.querySelectorAll("*")
      for (const el of Array.from(elements)) {
        if (el.shadowRoot) {
          if (findInShadow(el.shadowRoot, depth + 1)) {
            return true
          }
        }
      }
      return false
    }

    return findInShadow(document)
  }

  getStopButtonSelectors(): string[] {
    return [...this.config.selectors.stopButton]
  }

  requiresDomConfirmationForNetworkGeneration(): boolean {
    return true
  }

  /** 获取当前使用的模型名称（递归 Shadow DOM 搜索）*/
  getModelName(): string | null {
    const findInShadow = (root: Document | ShadowRoot, depth = 0): string | null => {
      if (depth > 10) return null

      // 检查模型选择器
      for (const selector of this.config.sitePrivateSelectors.modelName) {
        const el = root.querySelector(selector)
        if (el && el.textContent) {
          const text = el.textContent.trim()
          // 提取模型关键字
          const modelMatch = text.match(/(\d+\.?\d*\s*)?(Pro|Flash|Ultra|Nano|Gemini|auto|自动)/i)
          if (modelMatch) {
            return modelMatch[0].trim()
          }
          if (text.length <= 20 && text.length > 0) {
            return text
          }
        }
      }

      // 递归搜索 Shadow DOM
      const elements = root.querySelectorAll("*")
      for (const el of Array.from(elements)) {
        if (el.shadowRoot) {
          const result = findInShadow(el.shadowRoot, depth + 1)
          if (result) return result
        }
      }
      return null
    }

    return findInShadow(document)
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

  // ==================== 生命周期 ====================

  /** 覆盖基类：页面加载完成后执行 */
  afterPropertiesSet(
    options: {
      modelLockConfig?: { enabled: boolean; keyword: string }
      clearOnInit?: boolean
    } = {},
  ): void {
    // 保存配置状态供其他方法使用
    this.clearOnInit = options.clearOnInit || false

    // 调用基类通用逻辑（处理模型锁定）
    super.afterPropertiesSet(options)

    // 处理企业版特有的初始化清除
    if (this.clearOnInit) {
      this.clearTextarea()
    }
  }

  /** 排除侧边栏及 Ophel 容器中的 Shadow DOM 样式注入 */
  shouldInjectIntoShadow(host: Element): boolean {
    if (!super.shouldInjectIntoShadow(host)) return false
    return !this.config.sitePrivateSelectors.shadowInjectionExclusion.some((selector) =>
      host.closest(selector),
    )
  }

  /** 覆盖基类：通过点击“展开”按钮加载更多对话 */
  async loadAllConversations(options: ConversationLoadOptions = {}): Promise<boolean> {
    const maxIterations = 20 // 防止无限循环

    for (let i = 0; i < maxIterations; i++) {
      options.signal?.throwIfAborted()
      // 查找所有按钮（穿透 Shadow DOM）
      const allBtns =
        (DOMToolkit.query(this.config.sitePrivateSelectors.showMoreButton, {
          all: true,
          shadow: true,
        }) as Element[]) || []

      // 过滤出未展开的按钮（icon 没有 more-visible class）
      const expandBtns = allBtns.filter((btn) => {
        const icon = btn.querySelector(this.config.sitePrivateSelectors.showMoreIcon)
        // 已展开的按钮 icon 有 more-visible class
        return icon && !icon.matches(this.config.sitePrivateSelectors.showMoreExpandedIcon)
      })

      if (expandBtns.length === 0) {
        options.onProgress?.(this.getConversationList())
        return this.getConversationList().length > 0
      }

      // 点击所有展开按钮
      for (const btn of expandBtns) {
        ;(btn as HTMLElement).click()
      }

      // 等待对话加载
      await waitForConversationLoad(300, options.signal)
      options.onProgress?.(this.getConversationList())
    }
    return false
  }

  // ==================== 模型锁定 ====================

  getDefaultLockSettings(): { enabled: boolean; keyword: string } {
    return { enabled: true, keyword: "3 Pro" }
  }

  getModelSwitcherConfig(keyword: string): ModelSwitcherConfig {
    const { selectorButtonSelectors, subMenuTriggers, ...config } = this.config.modelSwitcher
    return {
      ...config,
      targetModelKeyword: keyword || "3 Pro",
      selectorButtonSelectors: [...selectorButtonSelectors],
      ...(subMenuTriggers ? { subMenuTriggers: [...subMenuTriggers] } : {}),
    }
  }

  // ==================== 主题切换 ====================

  getThemeTransitionMode(): "sync" | "event" | "async-ui" {
    return "async-ui"
  }

  private ensureStealthStyle(container: ParentNode | null) {
    if (!container) return
    const existing = this.stealthStyles.get(container)
    if (existing?.isConnected) return

    const style = document.createElement("style")
    style.setAttribute("data-ophel-ge-stealth", "1")
    style.textContent = `
      ${this.config.sitePrivateSelectors.themeMenu} {
        opacity: 0 !important;
        visibility: hidden !important;
        pointer-events: none !important;
      }
    `
    container.appendChild(style)
    this.stealthStyles.set(container, style)
  }

  private injectStealthStyleChain(node: Node | null) {
    let currentRoot: Node | null = node ? node.getRootNode() : null
    while (currentRoot instanceof ShadowRoot) {
      this.ensureStealthStyle(currentRoot)
      this.knownMenuRoots.add(currentRoot)
      currentRoot = currentRoot.host.getRootNode()
    }
  }

  private injectStealthStylesForMountedMenus() {
    try {
      const menus = DOMToolkit.query(this.config.sitePrivateSelectors.themeMenu, {
        all: true,
        shadow: true,
      }) as Element[]
      for (const menu of menus) {
        this.injectStealthStyleChain(menu)
      }
    } catch {
      // 忽略菜单预扫描异常，依赖后续点击探测兜底
    }
  }

  private injectStealthStylesForAnchor(anchor: Element) {
    if (document.head) {
      this.ensureStealthStyle(document.head)
    }

    // 1. 沿设置按钮所在的 ShadowRoot 向上逐层注入
    this.injectStealthStyleChain(anchor)

    // 2. 对历史上命中过的菜单 ShadowRoot 预先注入（清理已断连的节点防内存泄漏）
    for (const root of Array.from(this.knownMenuRoots)) {
      if (!root.host?.isConnected) {
        this.knownMenuRoots.delete(root)
        continue
      }
      this.ensureStealthStyle(root)
    }

    // 3. 点击前做一次轻量菜单容器扫描（替代每帧 rAF 死循环），覆盖嵌套在 <md-menu> 或兄弟 ShadowRoot 的预挂载菜单
    this.injectStealthStylesForMountedMenus()
  }

  private cleanupStealthStyles() {
    for (const style of this.stealthStyles.values()) {
      style.remove()
    }
    this.stealthStyles.clear()
  }

  /**
   * 模拟点击原生设置切换主题 (针对 Gemini Enterprise)
   * 通过点击前一次性向已知/已挂载菜单 ShadowRoot 注入高优先级隐身样式替代每帧 rAF 全树遍历，
   * 并用请求序号保护快速连点（复用已展开菜单，避免二次误点把菜单关掉）。
   * @param targetMode 目标主题模式
   */
  async toggleTheme(targetMode: "light" | "dark" | "system"): Promise<boolean> {
    const currentSeq = ++this.themeToggleSeq
    // 立即中止前一次尚未结束的菜单轮询，防止并发轮询互相打架
    const hadActivePoll = this.activeThemePollCancel !== null
    this.activeThemePollCancel?.()
    this.activeThemePollCancel = null

    if (this.stealthCleanupTimer !== null) {
      clearTimeout(this.stealthCleanupTimer)
      this.stealthCleanupTimer = null
    }
    this.stealthSessionCount++
    const canReuseOpenMenu = hadActivePoll || this.stealthSessionCount > 1
    if (document.head) {
      this.ensureStealthStyle(document.head)
    }

    try {
      // 1. 查找设置按钮并预注入隐身样式
      const settingsBtn = DOMToolkit.query(this.config.sitePrivateSelectors.settingsButton, {
        shadow: true,
      }) as HTMLElement

      if (!settingsBtn) {
        console.error(
          `[GeminiEnterpriseAdapter] Settings button not found (${this.config.sitePrivateSelectors.settingsButton})`,
        )
        return false
      }

      this.injectStealthStylesForAnchor(settingsBtn)

      // 2. 目标图标匹配与点击辅助（优先在 settingsBtn 所在 root 局部查询，未命中再兜底全局 Shadow 查询）
      const targetIcon =
        targetMode === "system" ? "computer" : targetMode === "dark" ? "dark_mode" : "light_mode"
      const settingsRoot = settingsBtn.getRootNode()

      const matchAndClickTab = (tabs: Iterable<Element>): boolean => {
        for (const tab of tabs) {
          const icon =
            tab.querySelector(this.config.sitePrivateSelectors.themeIcon) ||
            (DOMToolkit.query(this.config.sitePrivateSelectors.themeIcon, {
              parent: tab,
              shadow: true,
            }) as Element | null)
          if (icon && icon.textContent?.trim() === targetIcon) {
            this.injectStealthStyleChain(tab)
            ;(tab as HTMLElement).click()
            return true
          }
        }
        return false
      }

      const findAndClickOption = (): boolean => {
        if (settingsRoot instanceof ShadowRoot || settingsRoot instanceof Document) {
          const localTabs = settingsRoot.querySelectorAll(this.config.sitePrivateSelectors.themeTab)
          if (localTabs.length > 0 && matchAndClickTab(localTabs)) {
            return true
          }
        }

        const tabs = DOMToolkit.query(this.config.sitePrivateSelectors.themeTab, {
          all: true,
          shadow: true,
        }) as Element[]
        return matchAndClickTab(tabs)
      }

      // 快速连点重入时原生设置菜单已由前一次点击展开：先直接尝试命中目标选项，避免再次点击 settingsBtn 把菜单关掉
      if (canReuseOpenMenu && findAndClickOption()) {
        return true
      }

      if (typeof settingsBtn.click === "function") {
        settingsBtn.click()
      } else {
        settingsBtn.dispatchEvent(
          new MouseEvent("click", {
            bubbles: true,
            cancelable: true,
            view: window,
          }),
        )
      }

      return await new Promise((resolve) => {
        let settled = false
        let attempts = 0
        let pollTimer: ReturnType<typeof setInterval> | null = null
        let rafId: number | null = null
        let initTimer: ReturnType<typeof setTimeout> | null = null

        const finish = (success: boolean) => {
          if (settled) return
          settled = true
          if (this.activeThemePollCancel === cancelForSuperseded) {
            this.activeThemePollCancel = null
          }
          if (rafId !== null && typeof cancelAnimationFrame === "function") {
            cancelAnimationFrame(rafId)
            rafId = null
          }
          if (initTimer !== null) {
            clearTimeout(initTimer)
            initTimer = null
          }
          if (pollTimer !== null) {
            clearInterval(pollTimer)
            pollTimer = null
          }
          resolve(success)
        }

        const cancelForSuperseded = () => {
          finish(false)
        }
        this.activeThemePollCancel = cancelForSuperseded

        const tryOnce = () => {
          if (currentSeq !== this.themeToggleSeq) {
            finish(false)
            return
          }
          attempts++
          if (findAndClickOption()) {
            finish(true)
            return
          }
          // 若新弹出的菜单落在之前未挂载的新 ShadowRoot 中，顺手补注隐身样式
          this.injectStealthStylesForMountedMenus()
          if (attempts >= 40) {
            console.error("[GeminiEnterpriseAdapter] Target theme option not found")
            finish(false)
            // 仅在仍为最新请求且超时未命中时再次点击设置按钮关闭菜单
            if (
              currentSeq === this.themeToggleSeq &&
              settingsBtn &&
              typeof settingsBtn.click === "function"
            ) {
              settingsBtn.click()
            }
          }
        }

        // 先在下一帧立即探测（通常菜单 16~50ms 内即完成渲染），未命中再 50ms 轻轮询至 2s 超时
        const scheduleInitialProbe = () => {
          rafId = null
          initTimer = null
          if (settled) return
          tryOnce()
          if (!settled) {
            pollTimer = setInterval(tryOnce, 50)
          }
        }

        if (typeof requestAnimationFrame === "function") {
          rafId = requestAnimationFrame(scheduleInitialProbe)
        } else {
          initTimer = setTimeout(scheduleInitialProbe, 16)
        }
      })
    } finally {
      this.stealthSessionCount = Math.max(0, this.stealthSessionCount - 1)
      if (this.stealthSessionCount === 0) {
        // 延迟移除隐身样式，覆盖菜单关闭过渡窗口
        this.stealthCleanupTimer = setTimeout(() => {
          this.stealthCleanupTimer = null
          if (this.stealthSessionCount === 0) {
            this.cleanupStealthStyles()
          }
        }, 200)
      }
    }
  }
}
