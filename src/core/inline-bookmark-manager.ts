/**
 * 页面内收藏图标管理器
 *
 * 在页面的标题元素（h1~h6）和用户问题旁边注入收藏图标，
 * 用户可直接点击收藏/取消收藏，无需打开大纲面板。
 */

import type { OutlineItem, OutlineSource, SiteAdapter } from "~adapters/base"
import type { OutlineManager } from "~core/outline-manager"
import { useBookmarkStore } from "~stores/bookmarks-store"

import { DOMToolkit } from "~utils/dom-toolkit"
import { isIgnoredMutation } from "~utils/dom-mutations"
import { createSVGElement } from "~utils/icons"
import { EVENT_MONITOR_COMPLETE } from "~utils/messaging"

// 显示模式
export type InlineBookmarkDisplayMode = "always" | "hover" | "hidden"

interface InlineBookmarkCandidate {
  item: OutlineItem
  sourceId: string
}

// 图标容器的 class 名
const ICON_CLASS = "gh-inline-bookmark"
const ICON_BOOKMARKED_CLASS = "gh-inline-bookmark--bookmarked"
const OUTLINE_TARGET_SELECTOR = 'h1, h2, h3, h4, h5, h6, [role="heading"][aria-level]'

/**
 * 页内收藏打在站点标题/提问元素上的状态标记。
 * 必须用 data 属性而非 gh- 前缀 class：DeclarativeAdapter 的大纲提取会把
 * 带 gh- 前缀 class 的元素当作 Ophel 自有 DOM 排除，用 class 打标会让
 * 被标记的候选在下一轮提取中被自我过滤，导致大纲清空、图标无法重建。
 */
const MARKER_ATTRIBUTE = "data-gh-inline-bookmark"

// Style IDs
const GLOBAL_STYLE_ID = "gh-inline-bookmark-global-styles"
const SCOPED_STYLE_ID = "gh-inline-bookmark-scoped-styles"

const IDLE_INJECT_DELAY_MS = 120
// AI 流式生成期间等待标题稳定再刷新星标，避免逐字吐出标题时高频全量抽大纲
const GENERATING_DEBOUNCE_DELAY_MS = 450
const GENERATING_MAX_WAIT_MS = 1200
// SPA 路由切换后错峰探测新对话容器与异步渲染内容，与 OutlineManager 保持一致节奏
const ROUTE_REFRESH_DELAYS = [80, 250, 600, 1200]

interface InlineBookmarkIconPayload {
  item: OutlineItem
  sourceId: string
  signature: string
}

export class InlineBookmarkManager {
  private outlineManager: OutlineManager
  private adapter: SiteAdapter
  private displayMode: InlineBookmarkDisplayMode = "always"
  private unsubscribe: (() => void) | null = null
  private unsubscribeBookmarks: (() => void) | null = null
  private observer: MutationObserver | null = null
  private observedTarget: Element | null = null
  private injectDebounceTimer: ReturnType<typeof setTimeout> | null = null
  private routeRefreshTimers = new Set<ReturnType<typeof setTimeout>>()
  private injectScheduledDuringGeneration = false
  private lastInjectTimestamp = 0
  private injectedSignatures = new WeakMap<Element, string>()
  private iconPayloads = new WeakMap<HTMLElement, InlineBookmarkIconPayload>()
  private activeIcons = new Set<HTMLElement>()
  private activeContainers = new Set<Element>()
  private injectedStyles = new WeakMap<Node, { style: HTMLStyleElement; css: string }>()
  private trackedContextSiblings = new WeakSet<Element>()
  private hasTrackedContextSiblings = false
  private cachedSelectorPathname = ""
  private cachedTargetSelector = ""
  private cachedContentChangeSelector = ""
  private lastDynamicSourcesSignature = ""
  private boundHandleMonitorMessage = (event: MessageEvent) => this.handleMonitorMessage(event)
  private boundHandleUrlChange = () => this.handleUrlChange()

  constructor(
    outlineManager: OutlineManager,
    adapter: SiteAdapter,
    displayMode: InlineBookmarkDisplayMode = "always",
  ) {
    this.outlineManager = outlineManager
    this.adapter = adapter
    this.displayMode = displayMode

    // 1. 注入全局 CSS 变量定义（Head）
    this.injectGlobalStyles()
    // 设置初始显示模式
    this.setDisplayMode(displayMode)

    // 订阅大纲变化：动态文档源签名变更时（如折叠态打开/切换/关闭 Artifacts 或 Canvas）
    // 升格为全量扫描补齐文档区星标，无需在 document.body 常驻重型 characterData 监听。
    this.unsubscribe = outlineManager.subscribe(() => {
      if (this.adapter.supportsDynamicOutlineSources()) {
        const nextSourceSig = this.adapter.getOutlineSourcesSignature?.() ?? ""
        if (nextSourceSig !== this.lastDynamicSourcesSignature) {
          this.lastDynamicSourcesSignature = nextSourceSig
          this.injectBookmarkIcons({ includeAdapterScan: true })
          return
        }
      }
      this.injectBookmarkIcons({ includeAdapterScan: false })
    })

    // 订阅书签变化
    this.unsubscribeBookmarks = useBookmarkStore.subscribe(() => {
      this.updateAllIconStates()
    })

    // 监听流式生成结束信号，确保无稳定 ID 标题的后置兄弟内容在最后一批字符落定后完成签名收口
    window.addEventListener("message", this.boundHandleMonitorMessage)
    // 监听 SPA 路由切换，面板折叠或非大纲 Tab 时也能及时重绑被框架替换的观察容器并刷新星标
    window.addEventListener("gh-url-change", this.boundHandleUrlChange)
  }

  /**
   * 1. 注入全局 CSS 变量 (Inheritable)
   * 控制不同模式下的 Opacity 和 Display
   */
  private injectGlobalStyles() {
    if (document.getElementById(GLOBAL_STYLE_ID)) return

    const style = document.createElement("style")
    style.id = GLOBAL_STYLE_ID
    style.textContent = `
      :root {
        --gh-icon-display: flex;
        --gh-icon-opacity-default: 0.3;
        --gh-icon-opacity-parent-hover: 0.5;
      }

      body.gh-inline-bookmark-mode-always {
        --gh-icon-display: flex;
        --gh-icon-opacity-default: 0.3;
        --gh-icon-opacity-parent-hover: 0.3;
      }

      body.gh-inline-bookmark-mode-hover {
        --gh-icon-display: flex;
        --gh-icon-opacity-default: 0; /* 默认隐藏 */
        --gh-icon-opacity-parent-hover: 0.5; /* 父元素悬停时显示 */
      }

      body.gh-inline-bookmark-mode-hidden {
        --gh-icon-display: none;
        --gh-icon-opacity-default: 0;
      }
    `
    document.head.appendChild(style)
  }

  private buildScopedStylesCss(): string {
    const adapterStyles = this.adapter.getInlineBookmarkStyles()?.trim()
    return `
      .${ICON_CLASS} {
        position: absolute;
        left: var(--gh-icon-left, -24px); /* 支持通过 CSS 变量调整位置 */
        top: 50%;
        transform: translateY(-50%);
        cursor: pointer;
        transition: opacity 0.2s, transform 0.2s;
        align-items: center;
        justify-content: center;
        width: 20px;
        height: 20px;
        z-index: 10;
        color: var(--gh-primary, #f59e0b);

        /* 使用 CSS 变量控制显示 */
        display: var(--gh-icon-display, flex);
        opacity: var(--gh-icon-opacity-default, 0.3);
      }

      /* Hover Effects depend on local structure, so must be in scoped css */
      .${ICON_CLASS}:hover {
        opacity: 1 !important;
        transform: translateY(-50%) scale(1.1);
      }

      .${ICON_CLASS}.${ICON_BOOKMARKED_CLASS} {
        opacity: 1 !important;
      }

      /* Parent Hover Effect */
      [${MARKER_ATTRIBUTE}]:hover .${ICON_CLASS}:not(.${ICON_BOOKMARKED_CLASS}) {
        opacity: var(--gh-icon-opacity-parent-hover, 0.5);
      }

      /* Ensure parent relative positioning */
      [${MARKER_ATTRIBUTE}] {
        position: relative !important;
      }
      ${adapterStyles ? `\n${adapterStyles}` : ""}
    `
  }

  /**
   * 2. 注入 Scoped CSS (Into Shadow Root or Document)
   * 包含具体的布局和交互样式，使用全局变量
   */
  private injectScopedStyles(root: Node, css: string) {
    const cached = this.injectedStyles.get(root)
    if (cached && cached.style.isConnected && cached.css === css) return

    // 如果是 Document，检查主文档是否已存在样式；如果是 ShadowRoot，检查内部是否已存在
    const existingStyle = (
      root instanceof Document
        ? document.getElementById(SCOPED_STYLE_ID)
        : (root as ParentNode).querySelector(`#${SCOPED_STYLE_ID}`)
    ) as HTMLStyleElement | null
    if (existingStyle) {
      if (existingStyle.textContent !== css) {
        existingStyle.textContent = css
      }
      this.injectedStyles.set(root, { style: existingStyle, css })
      return
    }

    const style = document.createElement("style")
    style.id = SCOPED_STYLE_ID
    style.textContent = css

    // Append to appropriate place
    if (root instanceof Document) {
      document.head.appendChild(style)
    } else {
      ;(root as ShadowRoot).appendChild(style)
    }

    this.injectedStyles.set(root, { style, css })
  }

  /**
   * 设置显示模式
   */
  setDisplayMode(mode: InlineBookmarkDisplayMode) {
    this.displayMode = mode
    document.body.classList.remove(
      "gh-inline-bookmark-mode-always",
      "gh-inline-bookmark-mode-hover",
      "gh-inline-bookmark-mode-hidden",
    )
    // 这会触发全局 CSS 变量的更新，进而通过继承影响所有 Shadow DOM 内的图标
    document.body.classList.add(`gh-inline-bookmark-mode-${mode}`)

    if (mode === "hidden") {
      this.stopDomObserver()
      this.removeInjectedIcons()
      return
    }

    this.startDomObserver()
    this.injectBookmarkIcons()
  }

  /**
   * 基于已追踪的活跃星标/容器集合做 O(已注入数量) 对账，避免高频全页 Shadow DOM 查询：
   * - 全量扫描（isFullScan === true）：使用未过滤的完整候选集，清理断连、来源不可用及不再命中的旧星标；
   * - 大纲局部订阅（isFullScan === false）：仅清理断连或来源已不可用（如新对话落地页/文档源关闭）的星标，
   *   绝不拿已被大纲过滤器裁剪的 flatItems 误拔同源页面上的合法星标。
   */
  private reconcileInjectedIcons(
    validElements: Set<Element>,
    activeSourceId: string,
    isFullScan: boolean,
    isLanding: boolean,
    availableSources: OutlineSource[],
  ): void {
    if (this.activeIcons.size === 0 && this.activeContainers.size === 0) return

    const supportsDynamicSources = this.adapter.supportsDynamicOutlineSources()
    const availableSourceIds = new Set(
      availableSources.filter((source) => source.available).map((source) => source.id),
    )
    if (isLanding) {
      availableSourceIds.delete("conversation")
    }

    for (const iconEl of Array.from(this.activeIcons)) {
      const host = iconEl.parentElement
      const iconSourceId = iconEl.dataset?.sourceId || "conversation"
      const isSourceAvailable =
        iconSourceId === "conversation"
          ? !isLanding && availableSourceIds.has("conversation")
          : availableSourceIds.has(iconSourceId) &&
            (supportsDynamicSources || iconSourceId === activeSourceId)

      const shouldRemove =
        !iconEl.isConnected ||
        !host ||
        !host.isConnected ||
        !isSourceAvailable ||
        (isFullScan && !validElements.has(host))

      if (shouldRemove) {
        iconEl.remove()
        this.iconPayloads.delete(iconEl)
        this.activeIcons.delete(iconEl)
      }
    }

    for (const container of Array.from(this.activeContainers)) {
      const shouldClearMarker =
        !container.isConnected ||
        (isFullScan
          ? !validElements.has(container)
          : !Array.from(container.children).some((child) => child.classList.contains(ICON_CLASS)))

      if (shouldClearMarker) {
        container.removeAttribute(MARKER_ATTRIBUTE)
        this.injectedSignatures.delete(container)
        this.activeContainers.delete(container)
      }
    }
  }

  /**
   * 注入收藏图标到所有标题元素
   */
  injectBookmarkIcons(options: { includeAdapterScan?: boolean } = {}) {
    if (this.displayMode === "hidden") return

    // 每次刷新顺带 O(1) 校验观察目标是否被 SPA 替换或断连，活跃态切会话也能第一时间重绑新容器
    this.startDomObserver()

    const requestedAdapterScan = options.includeAdapterScan ?? true
    // 仅在包含完整适配器扫描时刷新兜底时间戳，避免大纲局部订阅触发持续重置 1200ms 生成期上限
    if (requestedAdapterScan) {
      this.lastInjectTimestamp = Date.now()
      if (this.adapter.supportsDynamicOutlineSources()) {
        this.lastDynamicSourcesSignature = this.adapter.getOutlineSourcesSignature?.() ?? ""
      }
    }
    const isLanding = this.adapter.isNewConversationLanding()
    // 切到新对话落地页时升格为全量对账，确保多源动态场景下所有旧星标均被清理
    const includeAdapterScan = requestedAdapterScan || isLanding
    const activeSourceId = this.outlineManager.getActiveSourceId()
    // 单次刷新仅拉取一次可用大纲源，避免 Claude / Gemini 等在 getOutlineSources 内双倍扫描文档大纲
    const availableSources = this.adapter.getOutlineSources()
    const candidates = this.getInlineBookmarkItems(
      includeAdapterScan,
      activeSourceId,
      isLanding,
      availableSources,
    )
    const validCandidates = candidates.filter(({ item }) =>
      Boolean(item.element && item.element.isConnected),
    )
    const validElements = new Set<Element>(validCandidates.map((c) => c.item.element!))

    this.reconcileInjectedIcons(
      validElements,
      activeSourceId,
      includeAdapterScan,
      isLanding,
      availableSources,
    )

    const nextTrackedSiblings = includeAdapterScan
      ? new WeakSet<Element>()
      : this.trackedContextSiblings
    let hasTrackedSiblings = includeAdapterScan ? false : this.hasTrackedContextSiblings

    if (validCandidates.length === 0) {
      if (includeAdapterScan) {
        this.trackedContextSiblings = nextTrackedSiblings
        this.hasTrackedContextSiblings = false
      }
      return
    }

    const bookmarkStore = useBookmarkStore.getState()
    const siteInstanceKey = this.adapter.getSiteInstanceKey()
    const legacySiteId = this.adapter.canClaimLegacySiteData()
      ? this.adapter.getSiteId()
      : undefined
    const sessionIdCache = new Map<string, string>()
    const scopedCss = this.buildScopedStylesCss()

    for (let idx = 0; idx < validCandidates.length; idx++) {
      const { item, sourceId } = validCandidates[idx]
      const element = item.element as HTMLElement

      // 追踪无稳定 id 且无显式 context 的标题后置兄弟元素，以便流式生成期间校准 50 字签名
      if (!item.id && !item.context && element.nextElementSibling) {
        nextTrackedSiblings.add(element.nextElementSibling)
        hasTrackedSiblings = true
      }

      // 1. 确保该元素所在的 Root (Document 或 ShadowRoot) 注入了 Scoped CSS
      const root = element.getRootNode()
      if (root) {
        this.injectScopedStyles(root, scopedCss)
      }

      // 生成签名和检查是否已收藏
      let sessionId = sessionIdCache.get(sourceId)
      if (sessionId === undefined) {
        sessionId = this.outlineManager.getBookmarkSessionId(sourceId)
        sessionIdCache.set(sourceId, sessionId)
      }
      const signature = this.outlineManager.getSignature(item, sourceId)
      const isBookmarked =
        bookmarkStore.getBookmarkId(sessionId, siteInstanceKey, signature, legacySiteId) !== null

      // 确保元素有 position: relative（通过 MARKER_ATTRIBUTE 选择器命中 scoped CSS）；
      // 放在原地复用分支前，防止宿主页重绘清掉容器属性但保留子元素时图标定位偏移
      if (!element.hasAttribute(MARKER_ATTRIBUTE)) {
        element.setAttribute(MARKER_ATTRIBUTE, "")
      }
      this.activeContainers.add(element)

      // 2. 注入或就地更新图标：仅检查当前标题元素的直接子图标，避免误覆写嵌套子标题的图标；
      // 若宿主克隆/重绘保留了失去点击事件（不在 iconPayloads 中）或重复的图标，全部清除并按需重建。
      let existingIcon: HTMLElement | undefined
      for (const child of Array.from(element.children)) {
        if (!child.classList.contains(ICON_CLASS)) continue
        const candidateIcon = child as HTMLElement
        if (!existingIcon && this.iconPayloads.has(candidateIcon)) {
          existingIcon = candidateIcon
        } else {
          candidateIcon.remove()
          this.iconPayloads.delete(candidateIcon)
          this.activeIcons.delete(candidateIcon)
        }
      }
      if (existingIcon) {
        this.activeIcons.add(existingIcon)
        const signatureUnchanged =
          this.injectedSignatures.get(element) === signature &&
          existingIcon.dataset.signature === signature &&
          existingIcon.dataset.sourceId === sourceId

        this.iconPayloads.set(existingIcon, { item, sourceId, signature })

        if (!signatureUnchanged) {
          existingIcon.dataset.signature = signature
          existingIcon.dataset.sourceId = sourceId
          existingIcon.dataset.level = String(item.level)
          existingIcon.dataset.text = item.text
          this.injectedSignatures.set(element, signature)
        } else if (existingIcon.dataset.text !== item.text) {
          existingIcon.dataset.text = item.text
        }

        const hasBookmarkedClass = existingIcon.classList.contains(ICON_BOOKMARKED_CLASS)
        if (isBookmarked !== hasBookmarkedClass) {
          existingIcon.classList.toggle(ICON_BOOKMARKED_CLASS, isBookmarked)
          existingIcon.replaceChildren(this.createStarSvgElement(isBookmarked))
        }
        continue
      }

      // 创建图标容器
      const iconWrapper = document.createElement("span")
      iconWrapper.className = ICON_CLASS

      if (isBookmarked) {
        iconWrapper.classList.add(ICON_BOOKMARKED_CLASS)
      }

      iconWrapper.replaceChildren(this.createStarSvgElement(isBookmarked))

      // 数据与事件（通过 iconPayloads 读取最新条目，支持签名原地更新而无需重绑监听）
      iconWrapper.dataset.signature = signature
      iconWrapper.dataset.sourceId = sourceId
      iconWrapper.dataset.level = String(item.level)
      iconWrapper.dataset.text = item.text
      this.iconPayloads.set(iconWrapper, { item, sourceId, signature })
      this.activeIcons.add(iconWrapper)

      iconWrapper.addEventListener("click", (e) => {
        e.stopPropagation()
        e.preventDefault()
        const payload = this.iconPayloads.get(iconWrapper)
        if (payload) {
          this.handleBookmarkClick(payload.item, payload.sourceId, payload.signature, iconWrapper)
        }
      })

      element.insertBefore(iconWrapper, element.firstChild)
      this.injectedSignatures.set(element, signature)
    }

    if (includeAdapterScan) {
      this.trackedContextSiblings = nextTrackedSiblings
    }
    this.hasTrackedContextSiblings = hasTrackedSiblings
  }

  private getDomObserverTarget(): Element | null {
    // 始终缩窄到适配器对话容器，避免把带 characterData 的重型观察器挂到整个 document.body；
    // 动态文档源（Claude Artifacts / Gemini Canvas / NotebookLM）由 OutlineManager 的轻量 sourceObserver 驱动补扫。
    return this.adapter.getObserveTarget() ?? document.body
  }

  private clearRouteRefreshTimers() {
    for (const timer of this.routeRefreshTimers) {
      clearTimeout(timer)
    }
    this.routeRefreshTimers.clear()
  }

  private startDomObserver() {
    if (this.displayMode === "hidden") return
    const target = this.getDomObserverTarget()
    if (!target) return

    if (this.observer && this.observedTarget === target && this.observedTarget.isConnected) {
      return
    }

    if (this.observer) {
      this.observer.disconnect()
      this.observer = null
      this.observedTarget = null
    }

    this.observer = new MutationObserver((mutations) => {
      // 非生成态且已有待执行定时器时直接短路，避免等待期内对每批 mutation 重复执行 DOM 选择器扫描
      if (this.injectDebounceTimer !== null && !this.injectScheduledDuringGeneration) {
        return
      }
      if (this.hasRelevantMutation(mutations)) {
        this.scheduleInjectBookmarkIcons()
      }
    })

    this.observedTarget = target
    this.observer.observe(target, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ["hidden", "aria-hidden"],
      // characterData 必须保留：React 系站点（ChatGPT/Gemini）对已有文本节点的
      // 原地更新只产生 characterData；虚拟滚动复用节点同理。去掉会导致图标签名
      // 陈旧（点击生成幽灵收藏）或图标缺失。
    })
  }

  private stopDomObserver() {
    this.observer?.disconnect()
    this.observer = null
    this.observedTarget = null
    this.clearRouteRefreshTimers()
    if (this.injectDebounceTimer !== null) {
      clearTimeout(this.injectDebounceTimer)
      this.injectDebounceTimer = null
    }
    this.injectScheduledDuringGeneration = false
  }

  private handleUrlChange() {
    if (this.displayMode === "hidden") return

    this.cachedSelectorPathname = ""
    this.cachedTargetSelector = ""
    this.cachedContentChangeSelector = ""
    this.clearRouteRefreshTimers()
    if (this.injectDebounceTimer !== null) {
      clearTimeout(this.injectDebounceTimer)
      this.injectDebounceTimer = null
    }
    this.injectScheduledDuringGeneration = false

    const isOutlineActive = this.outlineManager.getIsActive?.() ?? false
    if (isOutlineActive) {
      // 大纲处于活跃态时，OutlineManager 自身会执行 [80, 250, 600, 1200] 错峰探测并驱动订阅更新；
      // 此处仅先重绑观察容器，并在 1200ms 末尾补做 1 次全量兜底扫描（覆盖大纲开过滤态被滤掉的标题星标），
      // 避免活跃态切会话叠加重复扫描。
      this.startDomObserver()
      const finalDelay = ROUTE_REFRESH_DELAYS[ROUTE_REFRESH_DELAYS.length - 1]
      const timer = setTimeout(() => {
        this.routeRefreshTimers.delete(timer)
        if (this.displayMode === "hidden") return
        this.injectBookmarkIcons()
      }, finalDelay)
      this.routeRefreshTimers.add(timer)
      return
    }

    // 面板折叠或停留在其他 Tab 时 OutlineManager 休眠，先同步清理旧会话星标并重绑观察器，
    // 再按错峰节奏探测异步换容器与延迟渲染的新会话内容。
    this.injectBookmarkIcons()
    for (const delay of ROUTE_REFRESH_DELAYS) {
      const timer = setTimeout(() => {
        this.routeRefreshTimers.delete(timer)
        if (this.displayMode === "hidden") return
        this.injectBookmarkIcons()
      }, delay)
      this.routeRefreshTimers.add(timer)
    }
  }

  private scheduleInjectBookmarkIcons() {
    if (this.displayMode === "hidden") return

    const isGenerating = this.adapter.isGenerating?.() ?? false
    if (!isGenerating) {
      if (this.injectDebounceTimer !== null && !this.injectScheduledDuringGeneration) return
      if (this.injectDebounceTimer !== null) {
        clearTimeout(this.injectDebounceTimer)
      }
      this.injectScheduledDuringGeneration = false
      this.injectDebounceTimer = setTimeout(() => {
        this.injectDebounceTimer = null
        this.injectBookmarkIcons()
      }, IDLE_INJECT_DELAY_MS)
      return
    }

    // 生成中采用防抖等待标题文本稳定（~450ms），同时以 1200ms 上限兜底长流式响应
    const elapsedSinceLastInject = Date.now() - this.lastInjectTimestamp
    if (this.injectDebounceTimer !== null) {
      if (elapsedSinceLastInject >= GENERATING_MAX_WAIT_MS) {
        return
      }
      clearTimeout(this.injectDebounceTimer)
    }

    this.injectScheduledDuringGeneration = true
    this.injectDebounceTimer = setTimeout(() => {
      this.injectDebounceTimer = null
      this.injectScheduledDuringGeneration = false
      this.injectBookmarkIcons()
    }, GENERATING_DEBOUNCE_DELAY_MS)
  }

  private ensureSelectorCache() {
    const pathname = window.location?.pathname ?? ""
    if (this.cachedTargetSelector && this.cachedSelectorPathname === pathname) return

    this.cachedSelectorPathname = pathname
    this.cachedTargetSelector = this.getInlineBookmarkTargetSelector()
    this.cachedContentChangeSelector = this.getInlineBookmarkContentChangeSelector()
  }

  private handleMonitorMessage(event: MessageEvent) {
    // 与 TabManager 对齐：移除 event.source === window 检查（油猴沙箱中 source 可能不一致），
    // 统一校验 origin 防止跨域 iframe 干扰。
    if (event.origin !== window.location.origin) return
    const type = event.data?.type
    if (type !== EVENT_MONITOR_COMPLETE) return
    this.adapter.invalidateGeneratingCache?.()
    if (this.displayMode === "hidden") return

    if (this.injectDebounceTimer !== null) {
      clearTimeout(this.injectDebounceTimer)
      this.injectDebounceTimer = null
    }
    this.injectScheduledDuringGeneration = false
    this.injectDebounceTimer = setTimeout(() => {
      this.injectDebounceTimer = null
      this.injectBookmarkIcons()
    }, IDLE_INJECT_DELAY_MS)
  }

  private isInsideTrackedContextSibling(node: Node): boolean {
    let cursor: Element | null = node instanceof Element ? node : node.parentElement
    while (cursor) {
      if (this.trackedContextSiblings.has(cursor)) {
        return true
      }
      cursor = cursor.parentElement
    }
    return false
  }

  private hasRelevantMutation(mutations: MutationRecord[]): boolean {
    this.ensureSelectorCache()
    const subtreeSelector = this.cachedTargetSelector
    const contentChangeSelector = this.cachedContentChangeSelector

    const usesShadowDOM = this.adapter.usesShadowDOM()
    return mutations.some((mutation) => {
      if (isIgnoredMutation(mutation, `.${ICON_CLASS}`, { shadow: usesShadowDOM })) return false
      if (this.nodeIsInsideInlineBookmarkContent(mutation.target, contentChangeSelector)) {
        return true
      }
      if (this.hasTrackedContextSiblings && this.isInsideTrackedContextSibling(mutation.target)) {
        return true
      }

      if (mutation.type === "characterData") {
        return false
      }

      if (mutation.type === "attributes") {
        return this.nodeHasInlineBookmarkArtifacts(mutation.target, subtreeSelector)
      }

      for (const node of mutation.addedNodes) {
        if (
          this.nodeMatchesInlineBookmarkTarget(node, subtreeSelector) ||
          this.nodeIsInsideInlineBookmarkContent(node, contentChangeSelector) ||
          (node instanceof Element &&
            node.previousElementSibling !== null &&
            this.injectedSignatures.has(node.previousElementSibling))
        ) {
          return true
        }
      }

      for (const node of mutation.removedNodes) {
        if (
          this.nodeContainsRemovedBookmarkArtifact(node, subtreeSelector, contentChangeSelector)
        ) {
          return true
        }
      }
      return false
    })
  }

  private nodeHasInlineBookmarkArtifacts(node: Node, selector: string): boolean {
    if (!(node instanceof Element)) return false
    if (
      this.injectedSignatures.has(node) ||
      node.hasAttribute(MARKER_ATTRIBUTE) ||
      node.classList.contains(ICON_CLASS)
    ) {
      return true
    }
    if (node.querySelector(`.${ICON_CLASS}, [${MARKER_ATTRIBUTE}]`) !== null) {
      return true
    }
    return this.nodeMatchesInlineBookmarkTarget(node, selector)
  }

  private nodeContainsRemovedBookmarkArtifact(
    node: Node,
    subtreeSelector: string,
    contentChangeSelector: string,
  ): boolean {
    if (!(node instanceof Element)) return false
    return (
      this.nodeHasInlineBookmarkArtifacts(node, subtreeSelector) ||
      this.nodeIsInsideInlineBookmarkContent(node, contentChangeSelector)
    )
  }

  private getInlineBookmarkTargetSelector(): string {
    const selectors = [
      OUTLINE_TARGET_SELECTOR,
      this.adapter.getUserQuerySelector(),
      ...this.adapter.getChatContentSelectors(),
    ].filter((selector): selector is string => Boolean(selector?.trim()))

    return Array.from(new Set(selectors)).join(", ")
  }

  private getInlineBookmarkContentChangeSelector(): string {
    const selectors = [OUTLINE_TARGET_SELECTOR, this.adapter.getUserQuerySelector()].filter(
      (selector): selector is string => Boolean(selector?.trim()),
    )

    return Array.from(new Set(selectors)).join(", ")
  }

  private nodeMatchesInlineBookmarkTarget(node: Node, selector: string): boolean {
    if (!(node instanceof Element)) return false

    try {
      return node.matches(selector) || node.querySelector(selector) !== null
    } catch {
      return (
        node.matches(OUTLINE_TARGET_SELECTOR) ||
        node.querySelector(OUTLINE_TARGET_SELECTOR) !== null
      )
    }
  }

  private nodeIsInsideInlineBookmarkContent(node: Node, selector: string): boolean {
    const element = node instanceof Element ? node : node.parentElement
    if (!element) return false

    try {
      return element.matches(selector) || element.closest(selector) !== null
    } catch {
      return (
        element.matches(OUTLINE_TARGET_SELECTOR) ||
        element.closest(OUTLINE_TARGET_SELECTOR) !== null
      )
    }
  }

  private getInlineBookmarkItems(
    includeAdapterScan: boolean,
    activeSourceId: string,
    isLanding: boolean,
    availableSources: OutlineSource[],
  ): InlineBookmarkCandidate[] {
    const items: InlineBookmarkCandidate[] = []
    const seenElements = new Set<Element>()

    const pushItems = (candidates: OutlineItem[], sourceId: string) => {
      candidates.forEach((item) => {
        const element = item.element
        if (!element || seenElements.has(element)) return

        seenElements.add(element)
        items.push({ item, sourceId })
      })
    }

    if (includeAdapterScan) {
      // 与 OutlineManager 的新对话页抑制保持一致：落地页欢迎内容命中的标题
      // 不是真实对话结构，不给它们注入收藏图标，避免产生永不匹配的垃圾书签。
      if (!isLanding) {
        pushItems(this.adapter.getInlineBookmarkItems(), "conversation")
      }
      // 无论大纲面板激活还是折叠，始终按适配器最新状态收集可用非对话文档源，
      // 避免大纲停留在对话源时丢失同屏动态文档区星标，也不再混入陈旧/已关闭源的 flatItems。
      if (this.adapter.supportsDynamicOutlineSources()) {
        for (const source of availableSources) {
          if (source.available && source.id !== "conversation") {
            pushItems(this.adapter.extractOutlineForSource(source.id, 6, true, false), source.id)
          }
        }
      } else if (
        activeSourceId !== "conversation" &&
        availableSources.some((source) => source.id === activeSourceId && source.available)
      ) {
        pushItems(
          this.adapter.extractOutlineForSource(activeSourceId, 6, true, false),
          activeSourceId,
        )
      }
      return items
    }

    // 大纲订阅局部同步：仅在当前源合法且非对话落地页时使用 flatItems
    if (activeSourceId === "conversation") {
      if (!isLanding) {
        pushItems(this.outlineManager.getFlatItems(), "conversation")
      }
    } else if (
      availableSources.some((source) => source.id === activeSourceId && source.available)
    ) {
      pushItems(this.outlineManager.getFlatItems(), activeSourceId)
    }

    return items
  }

  /**
   * 创建星星 SVG
   */
  /**
   * 创建星星 SVG (DOM API)
   */
  private createStarSvgElement(filled: boolean): SVGElement {
    const fillColor = filled ? "#f59e0b" : "none"
    const strokeColor = filled ? "#f59e0b" : "currentColor"

    // 1. 创建 SVG 容器
    const svg = createSVGElement("svg", {
      viewBox: "0 0 24 24",
      width: "16",
      height: "16",
      fill: fillColor,
      stroke: strokeColor,
      "stroke-width": "2",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
    })

    // 2. 创建 Polygon
    const polygon = createSVGElement("polygon", {
      points:
        "12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2",
    })

    svg.appendChild(polygon)
    return svg
  }

  /**
   * 处理书签点击
   */
  private handleBookmarkClick(
    item: OutlineItem,
    sourceId: string,
    signature: string,
    _iconWrapper: HTMLElement,
  ) {
    const bookmarkStore = useBookmarkStore.getState()
    const sessionId = this.outlineManager.getBookmarkSessionId(sourceId)
    const siteInstanceKey = this.adapter.getSiteInstanceKey()
    const legacySiteId = this.adapter.canClaimLegacySiteData()
      ? this.adapter.getSiteId()
      : undefined
    const cid = this.adapter.getCurrentCid() || ""

    const scrollContainer = this.adapter.getOutlineScrollContainer(sourceId)
    const scrollTop = (item.element as HTMLElement).offsetTop + (scrollContainer?.scrollTop || 0)

    bookmarkStore.toggleBookmark(
      sessionId,
      siteInstanceKey,
      cid,
      item,
      signature,
      scrollTop,
      legacySiteId,
    )
  }

  /**
   * 更新所有图标状态（直接遍历已追踪的活跃星标，避免 Shadow DOM 站点全页查询）
   */
  updateAllIconStates() {
    if (this.displayMode === "hidden" || this.activeIcons.size === 0) return

    const bookmarkStore = useBookmarkStore.getState()
    const siteInstanceKey = this.adapter.getSiteInstanceKey()
    const legacySiteId = this.adapter.canClaimLegacySiteData()
      ? this.adapter.getSiteId()
      : undefined
    const sessionIdCache = new Map<string, string>()

    for (const wrapper of Array.from(this.activeIcons)) {
      if (!wrapper.isConnected) {
        this.iconPayloads.delete(wrapper)
        this.activeIcons.delete(wrapper)
        continue
      }

      const signature = wrapper.dataset.signature
      const sourceId = wrapper.dataset.sourceId || "conversation"
      if (!signature) continue

      let sessionId = sessionIdCache.get(sourceId)
      if (sessionId === undefined) {
        sessionId = this.outlineManager.getBookmarkSessionId(sourceId)
        sessionIdCache.set(sourceId, sessionId)
      }
      const isBookmarked =
        bookmarkStore.getBookmarkId(sessionId, siteInstanceKey, signature, legacySiteId) !== null
      const hasClass = wrapper.classList.contains(ICON_BOOKMARKED_CLASS)

      if (isBookmarked !== hasClass) {
        if (isBookmarked) {
          wrapper.classList.add(ICON_BOOKMARKED_CLASS)
          wrapper.replaceChildren(this.createStarSvgElement(true))
        } else {
          wrapper.classList.remove(ICON_BOOKMARKED_CLASS)
          wrapper.replaceChildren(this.createStarSvgElement(false))
        }
      }
    }
  }

  /**
   * 移除已注入的页面图标和容器标记，保留当前实例的订阅关系。
   */
  private removeInjectedIcons() {
    const icons = DOMToolkit.query(`.${ICON_CLASS}`, {
      all: true,
      shadow: this.adapter.usesShadowDOM(),
    }) as Element[]
    icons.forEach((el) => el.remove())

    const containers = DOMToolkit.query(`[${MARKER_ATTRIBUTE}]`, {
      all: true,
      shadow: this.adapter.usesShadowDOM(),
    }) as Element[]
    containers.forEach((el) => {
      el.removeAttribute(MARKER_ATTRIBUTE)
    })

    this.injectedSignatures = new WeakMap()
    this.iconPayloads = new WeakMap()
    this.activeIcons.clear()
    this.activeContainers.clear()
  }

  static cleanupInjectedArtifacts() {
    document.getElementById(GLOBAL_STYLE_ID)?.remove()
    document.getElementById(SCOPED_STYLE_ID)?.remove()

    const scopedStyles = DOMToolkit.query(`#${SCOPED_STYLE_ID}`, {
      all: true,
      shadow: true,
    }) as Element[]
    scopedStyles.forEach((el) => el.remove())

    const icons = DOMToolkit.query(`.${ICON_CLASS}`, {
      all: true,
      shadow: true,
    }) as Element[]
    icons.forEach((el) => el.remove())

    const containers = DOMToolkit.query(`[${MARKER_ATTRIBUTE}]`, {
      all: true,
      shadow: true,
    }) as Element[]
    containers.forEach((el) => {
      el.removeAttribute(MARKER_ATTRIBUTE)
    })

    document.body.classList.remove(
      "gh-inline-bookmark-mode-always",
      "gh-inline-bookmark-mode-hover",
      "gh-inline-bookmark-mode-hidden",
    )
  }

  /**
   * 清理
   */
  cleanup() {
    window.removeEventListener("message", this.boundHandleMonitorMessage)
    window.removeEventListener("gh-url-change", this.boundHandleUrlChange)
    if (this.unsubscribe) {
      this.unsubscribe()
      this.unsubscribe = null
    }
    if (this.unsubscribeBookmarks) {
      this.unsubscribeBookmarks()
      this.unsubscribeBookmarks = null
    }
    this.stopDomObserver()

    InlineBookmarkManager.cleanupInjectedArtifacts()
    this.injectedSignatures = new WeakMap()
    this.iconPayloads = new WeakMap()
    this.activeIcons.clear()
    this.activeContainers.clear()
    this.injectedStyles = new WeakMap()
    this.trackedContextSiblings = new WeakSet()
    this.hasTrackedContextSiblings = false
    this.lastDynamicSourcesSignature = ""
  }
}
