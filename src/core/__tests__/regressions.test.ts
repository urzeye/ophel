import { afterEach, describe, expect, it, vi } from "vitest"

import type { OutlineItem, SiteAdapter } from "~adapters/base"
import { EVENT_MONITOR_COMPLETE } from "~utils/messaging"

class TinyClassList {
  private set = new Set<string>()
  constructor(initial = "") {
    initial
      .split(/\s+/)
      .filter(Boolean)
      .forEach((c) => this.set.add(c))
  }
  add(...names: string[]) {
    names.forEach((n) => this.set.add(n))
  }
  remove(...names: string[]) {
    names.forEach((n) => this.set.delete(n))
  }
  toggle(name: string, force?: boolean) {
    if (force === undefined) {
      if (this.set.has(name)) this.set.delete(name)
      else this.set.add(name)
      return this.set.has(name)
    }
    if (force) this.set.add(name)
    else this.set.delete(name)
    return force
  }
  contains(name: string) {
    return this.set.has(name)
  }
  toString() {
    return Array.from(this.set).join(" ")
  }
}

class TinyElement {
  id = ""
  tagName: string
  children: TinyElement[] = []
  parentElement: TinyElement | null = null
  dataset: Record<string, string | undefined> = {}
  attributes = new Map<string, string>()
  classList: TinyClassList
  textContent = ""
  innerHTML = ""
  isConnected = true
  offsetWidth = 0
  style = {
    display: "",
    colorScheme: "",
    props: new Map<string, string>(),
    setProperty(k: string, v: string) {
      this.props.set(k, v)
    },
    removeProperty(k: string) {
      this.props.delete(k)
    },
    getPropertyValue(k: string) {
      return this.props.get(k) || ""
    },
  }

  constructor(tagName = "div", className = "") {
    this.tagName = tagName.toUpperCase()
    this.classList = new TinyClassList(className)
  }

  get className() {
    return this.classList.toString()
  }
  set className(val: string) {
    this.classList = new TinyClassList(val)
  }
  get childNodes() {
    return this.children
  }
  get childElementCount() {
    return this.children.length
  }
  get firstChild() {
    return this.children[0] ?? null
  }
  get firstElementChild() {
    return this.children[0] ?? null
  }
  get lastElementChild() {
    return this.children[this.children.length - 1] ?? null
  }
  get nextSibling(): TinyElement | null {
    return this.nextElementSibling
  }
  get nextElementSibling(): TinyElement | null {
    if (!this.parentElement) return null
    const idx = this.parentElement.children.indexOf(this)
    return idx >= 0 ? this.parentElement.children[idx + 1] ?? null : null
  }
  appendChild(child: TinyElement) {
    child.remove()
    child.parentElement = this
    child.isConnected = this.isConnected
    this.children.push(child)
    return child
  }
  append(child: TinyElement) {
    this.appendChild(child)
  }
  insertBefore(child: TinyElement, ref: TinyElement | null) {
    child.remove()
    child.parentElement = this
    child.isConnected = this.isConnected
    const idx = ref ? this.children.indexOf(ref) : -1
    if (idx === -1) this.children.push(child)
    else this.children.splice(idx, 0, child)
    return child
  }
  after(sibling: TinyElement) {
    if (!this.parentElement) return
    sibling.remove()
    sibling.parentElement = this.parentElement
    sibling.isConnected = this.parentElement.isConnected
    const idx = this.parentElement.children.indexOf(this)
    this.parentElement.children.splice(idx + 1, 0, sibling)
  }
  remove() {
    if (!this.parentElement) return
    const idx = this.parentElement.children.indexOf(this)
    if (idx !== -1) this.parentElement.children.splice(idx, 1)
    this.parentElement = null
    this.isConnected = false
  }
  replaceChildren(...nodes: TinyElement[]) {
    this.children.forEach((c) => {
      c.parentElement = null
      c.isConnected = false
    })
    this.children = []
    nodes.forEach((n) => this.appendChild(n))
  }
  setAttribute(name: string, value: string) {
    if (name === "id") this.id = value
    this.attributes.set(name, value)
  }
  getAttribute(name: string) {
    return this.attributes.get(name) ?? null
  }
  hasAttribute(name: string) {
    return this.attributes.has(name)
  }
  removeAttribute(name: string) {
    this.attributes.delete(name)
  }
  addEventListener() {}
  removeEventListener() {}
  getRootNode(): unknown {
    let cur: TinyElement | null = this
    while (cur.parentElement) {
      cur = cur.parentElement
    }
    return cur.tagName === "SHADOW-ROOT" ? cur : globalThis.document
  }
  private matchesSimple(token: string): boolean {
    if (token.startsWith(".")) return this.classList.contains(token.slice(1))
    if (token.startsWith("#")) return this.id === token.slice(1)
    return this.tagName.toLowerCase() === token.toLowerCase()
  }
  matches(selector: string): boolean {
    return selector.split(",").some((part) => {
      const segments = part.trim().split(/\s+/).filter(Boolean)
      if (segments.length === 0) return false
      if (!this.matchesSimple(segments[segments.length - 1])) return false
      let cursor = this.parentElement
      for (let i = segments.length - 2; i >= 0; i--) {
        while (cursor && !cursor.matchesSimple(segments[i])) {
          cursor = cursor.parentElement
        }
        if (!cursor) return false
        cursor = cursor.parentElement
      }
      return true
    })
  }
  closest(selector: string): TinyElement | null {
    let cur: TinyElement | null = this
    while (cur) {
      if (cur.matches(selector)) return cur
      cur = cur.parentElement
    }
    return null
  }
  querySelectorAll(selector: string): TinyElement[] {
    const tokens = selector.split(",").map((s) => s.trim())
    const out: TinyElement[] = []
    const walk = (node: TinyElement) => {
      for (const child of node.children) {
        if (tokens.some((tok) => child.matches(tok))) out.push(child)
        walk(child)
      }
    }
    walk(this)
    return out
  }
  querySelector(selector: string): TinyElement | null {
    return this.querySelectorAll(selector)[0] ?? null
  }
}

const installTinyDom = () => {
  const head = new TinyElement("head")
  const body = new TinyElement("body")
  const html = new TinyElement("html")
  html.appendChild(head)
  html.appendChild(body)

  const windowListeners = new Map<string, Set<(...args: unknown[]) => void>>()
  const docListeners = new Map<string, Set<(...args: unknown[]) => void>>()
  let hidden = false

  class TinyDocument {
    head = head
    body = body
    documentElement = html
    get hidden() {
      return hidden
    }
    set hidden(v: boolean) {
      hidden = v
    }
    hasFocus = () => true
    createElement = (tag: string) => new TinyElement(tag)
    createElementNS = (_ns: string, tag: string) => new TinyElement(tag)
    getElementById = (id: string) => html.querySelector(`#${id}`)
    querySelector = (sel: string) => html.querySelector(sel)
    querySelectorAll = (sel: string) => html.querySelectorAll(sel)
    addEventListener = (type: string, fn: (...args: unknown[]) => void) => {
      if (!docListeners.has(type)) docListeners.set(type, new Set())
      docListeners.get(type)!.add(fn)
    }
    removeEventListener = (type: string, fn: (...args: unknown[]) => void) => {
      docListeners.get(type)?.delete(fn)
    }
  }
  const fakeDoc = new TinyDocument()

  const fakeWin = {
    location: { pathname: "/c/1" },
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    matchMedia: () => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }),
    addEventListener: (type: string, fn: (...args: unknown[]) => void) => {
      if (!windowListeners.has(type)) windowListeners.set(type, new Set())
      windowListeners.get(type)!.add(fn)
    },
    removeEventListener: (type: string, fn: (...args: unknown[]) => void) => {
      windowListeners.get(type)?.delete(fn)
    },
    dispatch: (type: string, event: unknown) => {
      windowListeners.get(type)?.forEach((fn) => fn(event))
    },
  }

  class NoopMutationObserver {
    observe() {}
    disconnect() {}
  }

  vi.stubGlobal("Document", TinyDocument)
  vi.stubGlobal("Element", TinyElement)
  vi.stubGlobal("HTMLElement", TinyElement)
  vi.stubGlobal("MutationObserver", NoopMutationObserver)
  vi.stubGlobal("document", fakeDoc)
  vi.stubGlobal("window", fakeWin)
  vi.stubGlobal("localStorage", {
    getItem: () => null,
    setItem: vi.fn(),
    removeItem: vi.fn(),
  })

  return { head, body, html, fakeDoc, fakeWin }
}

describe("core performance & stability regressions (H1, H2, H7, M1, M2, M4, M5, M6, M7)", () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    vi.resetModules()
  })

  it("H1 + H7 + M6: InlineBookmarkManager preserves filtered-out icons, deduplicates getOutlineSources/cloned icons, and avoids full-page DOMToolkit.query", async () => {
    vi.useFakeTimers()
    const { body, fakeWin } = installTinyDom()

    const queryEl = new TinyElement("div", "user-query")
    const h2El = new TinyElement("h2")
    const h3El = new TinyElement("h3")
    body.appendChild(queryEl)
    body.appendChild(h2El)
    body.appendChild(h3El)

    const allItems: OutlineItem[] = [
      { level: 0, text: "Question 1", element: queryEl as unknown as Element, isUserQuery: true },
      { level: 2, text: "Heading 2", element: h2El as unknown as Element },
      { level: 3, text: "Heading 3", element: h3El as unknown as Element },
    ]
    let filteredFlatItems: OutlineItem[] = allItems
    let outlineSubscriber: (() => void) | null = null

    const outlineManager = {
      subscribe: (cb: () => void) => {
        outlineSubscriber = cb
        return () => {
          outlineSubscriber = null
        }
      },
      getActiveSourceId: () => "conversation",
      getFlatItems: () => filteredFlatItems,
      getBookmarkSessionId: () => "sess-1",
      getSignature: (item: OutlineItem) => `sig:${item.text}`,
    }

    const getOutlineSourcesSpy = vi.fn(() => [
      { id: "conversation", kind: "conversation", available: true },
    ])
    const adapter = {
      usesShadowDOM: () => true,
      isNewConversationLanding: () => false,
      supportsDynamicOutlineSources: () => false,
      getOutlineSources: getOutlineSourcesSpy,
      getInlineBookmarkItems: () => allItems,
      getSiteInstanceKey: () => "gemini-enterprise",
      canClaimLegacySiteData: () => false,
      getSiteId: () => "gemini-enterprise",
      getObserveTarget: () => null,
      getUserQuerySelector: () => ".user-query",
      isGenerating: () => false,
    } as unknown as SiteAdapter

    vi.stubGlobal("GM_getValue", () => undefined)
    vi.stubGlobal("GM_setValue", () => {})
    vi.stubGlobal("GM_deleteValue", () => {})
    vi.stubGlobal("__PLATFORM__", "userscript")

    const { DOMToolkit } = await import("~utils/dom-toolkit")
    const querySpy = vi.spyOn(DOMToolkit, "query").mockReturnValue([])
    const { InlineBookmarkManager } = await import("~core/inline-bookmark-manager")
    const manager = new InlineBookmarkManager(outlineManager as never, adapter, "always")

    // 初次全量注入后 3 个元素均应有星标，单次刷新仅调用 1 次 getOutlineSources，且不跑全页 DOMToolkit.query（M6）
    expect(queryEl.querySelectorAll(".gh-inline-bookmark")).toHaveLength(1)
    expect(h2El.querySelectorAll(".gh-inline-bookmark")).toHaveLength(1)
    expect(h3El.querySelectorAll(".gh-inline-bookmark")).toHaveLength(1)
    expect(getOutlineSourcesSpy).toHaveBeenCalledTimes(1)
    expect(querySpy).not.toHaveBeenCalled()

    // H1：大纲开启“仅看用户提问”过滤后，局部订阅通知绝不得拔除 H2/H3 合法星标，且仅调用 1 次 getOutlineSources
    getOutlineSourcesSpy.mockClear()
    filteredFlatItems = [allItems[0]]
    outlineSubscriber?.()
    expect(queryEl.querySelectorAll(".gh-inline-bookmark")).toHaveLength(1)
    expect(h2El.querySelectorAll(".gh-inline-bookmark")).toHaveLength(1)
    expect(h3El.querySelectorAll(".gh-inline-bookmark")).toHaveLength(1)
    expect(getOutlineSourcesSpy).toHaveBeenCalledTimes(1)
    expect(querySpy).not.toHaveBeenCalled()

    // updateAllIconStates 直接遍历 activeIcons，不触发全页 Shadow DOM 查询
    manager.updateAllIconStates()
    expect(querySpy).not.toHaveBeenCalled()

    // 宿主克隆产生多余未追踪 .gh-inline-bookmark 子节点时，再次刷新应全部清理仅留唯一合法星标
    h2El.appendChild(new TinyElement("span", "gh-inline-bookmark"))
    h2El.appendChild(new TinyElement("span", "gh-inline-bookmark"))
    manager.injectBookmarkIcons()
    expect(h2El.querySelectorAll(".gh-inline-bookmark")).toHaveLength(1)

    // H7：油猴沙箱下 event.source !== window 的 EVENT_MONITOR_COMPLETE 仍应触发终态刷新
    const injectSpy = vi.spyOn(manager, "injectBookmarkIcons")
    fakeWin.dispatch("message", {
      source: { proxiedUnsafeWindow: true },
      data: { type: EVENT_MONITOR_COMPLETE },
    })
    vi.advanceTimersByTime(150)
    expect(injectSpy).toHaveBeenCalledTimes(1)

    manager.cleanup()
  })

  it("H2: ThemeManager falls back to default preset when active custom style is deleted", async () => {
    const { body } = installTinyDom()

    // 模拟挂载的 Shadow Host，观察 #gh-theme-vars 更新次数与内容
    const shadowRoot = new TinyElement("shadow-root")
    const shadowHost = new TinyElement("plasmo-csui") as TinyElement & { shadowRoot: TinyElement }
    shadowHost.shadowRoot = shadowRoot
    body.appendChild(shadowHost)

    const { ThemeManager } = await import("~core/theme-manager")
    const themeManager = new ThemeManager("light", undefined, null, "custom-1", "classic-dark")
    themeManager.setCustomStyles([
      {
        id: "custom-1",
        name: "Red",
        mode: "light",
        css: ":host { --gh-primary: #ff0000; }",
      },
    ])

    const styleBeforeDelete = shadowRoot.querySelector("#gh-theme-vars")
    expect(styleBeforeDelete?.textContent).toContain("--gh-primary: #ff0000")

    // 无变化重复调用 setPresets 应命中早退，不改写 DOM
    const appendSpy = vi.spyOn(shadowRoot, "append")
    themeManager.setPresets("custom-1", "classic-dark")
    expect(appendSpy).not.toHaveBeenCalled()

    // H2：删除正在使用的自定义样式（不改 lightStyleId），UI 必须立即回退默认内置预置
    themeManager.setCustomStyles([])
    const styleAfterDelete = shadowRoot.querySelector("#gh-theme-vars")
    expect(styleAfterDelete?.textContent).not.toContain("--gh-primary: #ff0000")
    expect(styleAfterDelete?.textContent).toContain("color-scheme: light")

    themeManager.destroy()
  })

  it("M2: UserQueryMarkdownRenderer detects sibling rendered containers and avoids infinite cloning on rescan", async () => {
    const { body } = installTinyDom()
    const wrapper = new TinyElement("div", "turn")
    const queryEl = new TinyElement("div", "user-bubble")
    queryEl.textContent = "## Title\n\n- item 1\n- item 2"
    wrapper.appendChild(queryEl)
    body.appendChild(wrapper)

    let replaceCalls = 0
    const adapter = {
      usesShadowDOM: () => false,
      getUserQuerySelector: () => ".user-bubble",
      extractUserQueryMarkdown: () => "## Title\n\n- item 1\n- item 2",
      replaceUserQueryContent: (element: Element, html: string) => {
        replaceCalls += 1
        const el = element as unknown as TinyElement
        if (el.querySelector(".gh-user-query-markdown")) return false
        const rendered = new TinyElement(
          "div",
          `${el.className} gh-user-query-markdown gh-markdown-preview`,
        )
        rendered.innerHTML = html
        el.style.display = "none"
        el.after(rendered)
        return true
      },
    } as unknown as SiteAdapter

    vi.stubGlobal("__PLATFORM__", "extension")
    const { UserQueryMarkdownRenderer } = await import("~core/user-query-markdown")
    const renderer = new UserQueryMarkdownRenderer(adapter, false)
    const processQueryElement = (
      renderer as unknown as { processQueryElement: (el: Element) => void }
    ).processQueryElement.bind(renderer)

    // 首次渲染：生成 1 个紧邻兄弟 .gh-user-query-markdown
    processQueryElement(queryEl as unknown as Element)
    expect(replaceCalls).toBe(1)
    expect(wrapper.querySelectorAll(".gh-user-query-markdown")).toHaveLength(1)

    // 模拟 2s rescan 反复重扫：不得清缓存重复克隆气泡
    processQueryElement(queryEl as unknown as Element)
    processQueryElement(queryEl as unknown as Element)
    expect(replaceCalls).toBe(1)
    expect(wrapper.querySelectorAll(".gh-user-query-markdown")).toHaveLength(1)

    // 即使宽泛选择器把继承 className 的兄弟渲染容器传进来，也应直接跳过防套娃
    const siblingRendered = wrapper.querySelector(".gh-user-query-markdown")!
    processQueryElement(siblingRendered as unknown as Element)
    expect(replaceCalls).toBe(1)

    renderer.destroy()
  })

  it("M4: OutlineManager resumes remaining route probes and rebinds auto-update observer to new SPA container", async () => {
    vi.useFakeTimers()
    const { body } = installTinyDom()
    vi.stubGlobal("GM_getValue", () => undefined)
    vi.stubGlobal("GM_setValue", () => {})
    vi.stubGlobal("GM_deleteValue", () => {})
    vi.stubGlobal("__PLATFORM__", "userscript")

    const observedTargets: Array<{
      target: unknown
      disconnected: boolean
      cb: MutationCallback
    }> = []
    class TrackingMutationObserver {
      cb: MutationCallback
      entry: { target: unknown; disconnected: boolean; cb: MutationCallback } | null = null
      constructor(cb: MutationCallback) {
        this.cb = cb
      }
      observe(target: unknown) {
        this.entry = { target, disconnected: false, cb: this.cb }
        observedTargets.push(this.entry)
      }
      disconnect() {
        if (this.entry) this.entry.disconnected = true
      }
    }
    vi.stubGlobal("MutationObserver", TrackingMutationObserver)

    const oldContainer = new TinyElement("main", "old-conv")
    const newContainer = new TinyElement("main", "new-conv")
    body.appendChild(oldContainer)

    let currentContainer: TinyElement = oldContainer
    let sessionId = "sess-a"
    let headingCount = 0
    const h2 = new TinyElement("h2")
    const h2Second = new TinyElement("h2")
    const getItems = () => {
      if (headingCount === 0) return []
      if (headingCount === 1) {
        return [{ level: 2, text: "Late Heading", element: h2 as unknown as Element }]
      }
      return [
        { level: 2, text: "Late Heading", element: h2 as unknown as Element },
        { level: 2, text: "Streamed Heading", element: h2Second as unknown as Element },
      ]
    }
    const adapter = {
      getSessionId: () => sessionId,
      getSiteId: () => "chatgpt",
      getSiteInstanceKey: () => "chatgpt",
      canClaimLegacySiteData: () => false,
      isNewConversationLanding: () => false,
      supportsDynamicOutlineSources: () => false,
      supportsOutlineBookmarks: () => false,
      usesPeriodicOutlineRefreshFallback: () => false,
      getOutlineSources: () => [
        { id: "conversation", kind: "conversation", label: "Conversation", available: true },
      ],
      getOutlineSourcesSignature: () => "conversation",
      extractOutline: getItems,
      extractOutlineForSource: getItems,
      getScrollContainer: () => null,
      getObserveTarget: () => currentContainer as unknown as Element,
      isGenerating: () => false,
      usesShadowDOM: () => false,
      getOutlineNavigationContext: () => null,
      getOutlineScrollContainer: () => null,
      getOutlineContentId: () => "",
      getCurrentCid: () => null,
    } as unknown as SiteAdapter

    const { OutlineManager } = await import("~core/outline-manager")
    const { DEFAULT_SETTINGS } = await import("~constants/default-settings")

    const outlineManager = new OutlineManager(adapter, {
      ...DEFAULT_SETTINGS.features.outline,
      enabled: true,
      autoUpdate: true,
    })

    // 非活跃态切会话（t=0ms，此时旧容器尚未卸载）
    sessionId = "sess-b"
    outlineManager.handleUrlChange()
    expect(outlineManager.getState().tree).toHaveLength(0)

    // t=150ms：用户展开大纲，此时旧容器仍在，observer 暂时挂到 oldContainer
    vi.advanceTimersByTime(150)
    outlineManager.setActive(true)
    expect(outlineManager.getState().tree).toHaveLength(0)
    expect(observedTargets.at(-1)?.target).toBe(oldContainer)

    // t=350ms：框架卸载旧容器、挂载新容器并渲染出新标题
    vi.advanceTimersByTime(200)
    oldContainer.remove()
    body.appendChild(newContainer)
    currentContainer = newContainer
    headingCount = 1

    // t=650ms：剩余延迟探测捞出新大纲
    vi.advanceTimersByTime(300)
    expect(outlineManager.getState().tree).toHaveLength(1)
    expect(outlineManager.getState().tree[0].text).toBe("Late Heading")

    // t=1250ms：最后一个延迟探测必须把 auto-update observer 从断连旧容器重绑到 newContainer
    vi.advanceTimersByTime(600)
    const oldEntries = observedTargets.filter((e) => e.target === oldContainer)
    expect(oldEntries.every((e) => e.disconnected)).toBe(true)
    const activeNewEntries = observedTargets.filter(
      (e) => e.target === newContainer && !e.disconnected,
    )
    expect(activeNewEntries).toHaveLength(1)

    // 验证重绑后的新容器观察器可正常驱动后续流式新增标题刷新
    headingCount = 2
    activeNewEntries[0].cb([], {} as MutationObserver)
    vi.advanceTimersByTime(2500)
    expect(outlineManager.getState().tree).toHaveLength(2)
    expect(outlineManager.getState().tree[1].text).toBe("Streamed Heading")

    outlineManager.destroy()
  })

  it("M1 + cascade + resize baseline: LayoutManager preserves PANEL_AVOIDANCE > PAGE_WIDTH order and detects synchronous horizontal resize", async () => {
    const { head } = installTinyDom()

    const hostLateStyle = new TinyElement("style")
    hostLateStyle.id = "host-async-style"
    head.appendChild(hostLateStyle)

    let resizeCallback: ResizeObserverCallback | null = null
    class TrackingResizeObserver {
      constructor(cb: ResizeObserverCallback) {
        resizeCallback = cb
      }
      observe() {}
      disconnect() {}
    }
    vi.stubGlobal("ResizeObserver", TrackingResizeObserver)

    const adapter = {
      getSiteId: () => "chatgpt",
      usesShadowDOM: () => false,
      getWidthSelectors: () => [{ selector: ".chat-col", property: "max-width" }],
      getUserQueryWidthSelectors: () => [],
      getZenModeConfig: () => null,
      getCleanModeConfig: () => null,
      getPanelAvoidanceConfig: () => null,
      getAutoHideInputConfig: () => null,
      getChatContentSelectors: () => [],
      getUserQuerySelector: () => null,
      getCapabilities: () => ({}),
    } as unknown as SiteAdapter

    const { LayoutManager } = await import("~core/layout-manager")
    const layout = new LayoutManager(adapter, { enabled: false, value: "81", unit: "%" })
    const internals = layout as unknown as {
      upsertStyle: (id: string, css: string, cur: HTMLStyleElement | null) => HTMLStyleElement
      panelAvoidanceStyle: HTMLStyleElement | null
      syncPanelAvoidanceScopeObserver: (scope: HTMLElement | null) => void
      schedulePanelAvoidanceUpdate: () => void
    }

    // M1：新建高优先级样式必须追加到 head 末尾（位于宿主页异步样式之后）
    const avoidance = internals.upsertStyle(
      "gh-panel-avoidance-styles",
      ".chat-col { max-width: 700px; }",
      null,
    )
    internals.panelAvoidanceStyle = avoidance
    expect(head.lastElementChild).toBe(avoidance)

    // 内容未变再次调用不得重插 DOM
    const appendSpy = vi.spyOn(head, "appendChild")
    internals.upsertStyle("gh-panel-avoidance-styles", ".chat-col { max-width: 700px; }", avoidance)
    expect(appendSpy).not.toHaveBeenCalled()

    // 启用并修改页面宽度后，#gh-page-width-styles 必须保持在 #gh-panel-avoidance-styles 之前，不得反超覆盖避让
    layout.updateConfig({ enabled: true, value: "90", unit: "%" })
    const pageWidthEl = head.querySelector("#gh-page-width-styles")!
    expect(pageWidthEl).toBeTruthy()
    expect(head.children.indexOf(pageWidthEl)).toBeLessThan(
      head.children.indexOf(avoidance as unknown as TinyElement),
    )

    // 若外部把 #gh-page-width-styles 移到了末尾，即使避让 CSS 内容未变，upsertStyle 也会自动恢复级联顺序
    head.appendChild(pageWidthEl)
    expect(head.children.indexOf(pageWidthEl)).toBeGreaterThan(
      head.children.indexOf(avoidance as unknown as TinyElement),
    )
    internals.upsertStyle("gh-panel-avoidance-styles", ".chat-col { max-width: 700px; }", avoidance)
    expect(head.children.indexOf(pageWidthEl)).toBeLessThan(
      head.children.indexOf(avoidance as unknown as TinyElement),
    )

    // ResizeObserver 预置宽度基线：同宽垂直增高跳过重算，注册间隙同步变宽立即触发重算
    const scheduleSpy = vi
      .spyOn(internals, "schedulePanelAvoidanceUpdate")
      .mockImplementation(() => {})
    const scopeEl = new TinyElement("div", "scope")
    scopeEl.offsetWidth = 800
    internals.syncPanelAvoidanceScopeObserver(scopeEl as unknown as HTMLElement)
    expect(resizeCallback).not.toBeNull()

    resizeCallback!(
      [
        {
          target: scopeEl,
          borderBoxSize: [{ inlineSize: 800, blockSize: 1200 }],
          contentRect: { width: 780, height: 1200 },
        } as unknown as ResizeObserverEntry,
      ],
      {} as ResizeObserver,
    )
    expect(scheduleSpy).not.toHaveBeenCalled()

    resizeCallback!(
      [
        {
          target: scopeEl,
          borderBoxSize: [{ inlineSize: 920, blockSize: 1200 }],
          contentRect: { width: 900, height: 1200 },
        } as unknown as ResizeObserverEntry,
      ],
      {} as ResizeObserver,
    )
    expect(scheduleSpy).toHaveBeenCalledTimes(1)

    layout.stop()
  })

  it("M5: observeQuickQuoteTargetRoots prunes skipped subtrees without traversing AI/Ophel shadows and syncs deferred ShadowHosts", async () => {
    const { body } = installTinyDom()
    vi.stubGlobal("GM_getValue", () => undefined)
    vi.stubGlobal("GM_setValue", () => {})
    vi.stubGlobal("GM_deleteValue", () => {})
    vi.stubGlobal("__PLATFORM__", "userscript")

    class TinyShadowRoot extends TinyElement {
      host: TinyElement
      constructor(host: TinyElement) {
        super("shadow-root")
        this.host = host
      }
    }
    vi.stubGlobal("ShadowRoot", TinyShadowRoot)

    const observedConfigs = new Map<unknown, MutationObserverInit>()
    const callbacks = new Map<unknown, MutationCallback>()
    class RecordingMutationObserver {
      cb: MutationCallback
      constructor(cb: MutationCallback) {
        this.cb = cb
      }
      observe(target: unknown, opts: MutationObserverInit) {
        observedConfigs.set(target, opts)
        callbacks.set(target, this.cb)
      }
      disconnect() {}
    }
    vi.stubGlobal("MutationObserver", RecordingMutationObserver)

    // 1. 构造含嵌套 ShadowRoot 的 Ophel 宿主与 AI 回复，验证遍历器直接剪枝、连其 shadowRoot 属性都不会访问
    const ophelHost = new TinyElement("plasmo-csui")
    const ophelShadowAccessSpy = vi.fn(() => new TinyShadowRoot(ophelHost))
    Object.defineProperty(ophelHost, "shadowRoot", { get: ophelShadowAccessSpy })
    body.appendChild(ophelHost)

    const outerHost = new TinyElement("ucs-conversation") as TinyElement & {
      shadowRoot: TinyShadowRoot
    }
    outerHost.shadowRoot = new TinyShadowRoot(outerHost)

    const userQueryEl = new TinyElement("div", "question-block")
    const userMarkdownHost = new TinyElement("ucs-fast-markdown") as TinyElement & {
      shadowRoot: TinyShadowRoot
    }
    userMarkdownHost.shadowRoot = new TinyShadowRoot(userMarkdownHost)
    userQueryEl.appendChild(userMarkdownHost)

    const assistantEl = new TinyElement("ucs-summary")
    const assistantShadowAccessSpy = vi.fn(() => new TinyShadowRoot(assistantEl))
    Object.defineProperty(assistantEl, "shadowRoot", { get: assistantShadowAccessSpy })
    const assistantInnerChild = new TinyElement("ucs-fast-markdown")
    const assistantInnerShadowSpy = vi.fn(() => new TinyShadowRoot(assistantInnerChild))
    Object.defineProperty(assistantInnerChild, "shadowRoot", { get: assistantInnerShadowSpy })
    assistantEl.appendChild(assistantInnerChild)

    outerHost.shadowRoot.appendChild(userQueryEl)
    outerHost.shadowRoot.appendChild(assistantEl)
    body.appendChild(outerHost)

    const onMutations = vi.fn()
    let pending = false
    const { observeQuickQuoteTargetRoots } = await import("~components/QuickQuoteActions")
    const handle = observeQuickQuoteTargetRoots(
      body as unknown as Node,
      true,
      {
        attributes: true,
        attributeFilter: ["href", "title"],
        characterData: true,
        childList: true,
        subtree: true,
      },
      onMutations,
      {
        userQuerySelector: ".question-block",
        assistantResponseSelector: "ucs-summary",
        shouldSkipMutationWork: () => pending,
      },
    )

    // 外层容器 ShadowRoot 仅监听 childList，不挂 characterData
    expect(observedConfigs.get(outerHost.shadowRoot)).toEqual({ childList: true, subtree: true })
    // 用户提问元素自身只补 characterData/attributes（不重复监听 childList），其内层 ShadowRoot 启用完整监听
    expect(observedConfigs.get(userQueryEl)?.characterData).toBe(true)
    expect(observedConfigs.get(userQueryEl)?.childList).toBeUndefined()
    expect(observedConfigs.get(userMarkdownHost.shadowRoot)?.characterData).toBe(true)
    // AI 回复与 Ophel 自身宿主在入口即被剪枝，连其 shadowRoot 都不会被访问
    expect(ophelShadowAccessSpy).not.toHaveBeenCalled()
    expect(assistantShadowAccessSpy).not.toHaveBeenCalled()
    expect(assistantInnerShadowSpy).not.toHaveBeenCalled()

    // 防抖等待期内新增外层 ShadowHost：直接早退不触发 onMutations，同时记脏，syncShadowRoots 后完成补绑
    const lateHost = new TinyElement("ucs-conversation") as TinyElement & {
      shadowRoot: TinyShadowRoot
    }
    lateHost.shadowRoot = new TinyShadowRoot(lateHost)
    body.appendChild(lateHost)

    pending = true
    callbacks.get(body)?.(
      [
        {
          type: "childList",
          addedNodes: [lateHost],
          removedNodes: [],
        } as unknown as MutationRecord,
      ],
      {} as MutationObserver,
    )
    expect(onMutations).not.toHaveBeenCalled()
    expect(observedConfigs.has(lateHost.shadowRoot)).toBe(false)

    pending = false
    handle.syncShadowRoots()
    expect(observedConfigs.get(lateHost.shadowRoot)).toEqual({ childList: true, subtree: true })

    handle.disconnect()
  })

  it("M7: installYuanbaoMonacoWrap avoids document-wide attribute watching and re-arms polling on Canvas activation after 15s", async () => {
    vi.useFakeTimers()
    const { body, html, fakeDoc } = installTinyDom()

    const canvasEl = new TinyElement("div")
    canvasEl.id = "yuanbao-canvas-container"
    body.appendChild(canvasEl)

    const moRecords: Array<{
      target: unknown
      opts: MutationObserverInit
      cb: MutationCallback
    }> = []
    class RecordingMutationObserver {
      cb: MutationCallback
      constructor(cb: MutationCallback) {
        this.cb = cb
      }
      observe(target: unknown, opts: MutationObserverInit) {
        moRecords.push({ target, opts, cb: this.cb })
      }
      disconnect() {}
    }

    let resizeCb: ResizeObserverCallback | null = null
    class RecordingResizeObserver {
      constructor(cb: ResizeObserverCallback) {
        resizeCb = cb
      }
      observe() {}
      disconnect() {}
    }

    const fakePageWindow: Record<string, unknown> = {
      location: { hostname: "yuanbao.tencent.com" },
      document: fakeDoc,
      HTMLElement: TinyElement,
      MutationObserver: RecordingMutationObserver,
      ResizeObserver: RecordingResizeObserver,
      setTimeout,
      clearTimeout,
      setInterval,
      clearInterval,
    }

    const { installYuanbaoMonacoWrap } = await import("~core/yuanbao-monaco-wrap")
    installYuanbaoMonacoWrap(fakePageWindow as never)

    // 1. 主文档 documentElement 观察器绝不可开启全页 attributes 监听（杜绝流式吐字全页 class/style 性能倒退）
    const rootMo = moRecords.find((r) => r.target === html)
    expect(rootMo?.opts).toEqual({ childList: true, subtree: true })

    // 仅在 Canvas 容器自身挂轻量子树外属性监听
    const canvasAttrMo = moRecords.find((r) => r.target === canvasEl)
    expect(canvasAttrMo?.opts).toEqual({
      attributes: true,
      attributeFilter: ["class", "style", "hidden"],
      subtree: false,
    })

    // 2. 15s 后初始轮询自动停止；此时祖先节点显隐使 Canvas 尺寸变化（触发 ResizeObserver），
    //    随后异步加载 window.monaco.editor.create，必须能重启短轮询并成功打补丁强制 wordWrap: "on"
    vi.advanceTimersByTime(16000)
    expect(resizeCb).not.toBeNull()
    resizeCb!([], {} as ResizeObserver)

    const updateOptions = vi.fn()
    const layoutSpy = vi.fn()
    const editorDom = new TinyElement("div", "monaco-editor")
    canvasEl.appendChild(editorDom)
    const rawCreate = vi.fn(() => ({
      getDomNode: () => editorDom,
      updateOptions,
      layout: layoutSpy,
    }))
    fakePageWindow.monaco = {
      editor: {
        create: rawCreate,
        getEditors: () => [],
      },
    }

    vi.advanceTimersByTime(600)
    const patchedCreate = (fakePageWindow.monaco as { editor: { create: () => unknown } }).editor
      .create
    expect(patchedCreate).not.toBe(rawCreate)

    patchedCreate()
    vi.advanceTimersByTime(100)
    expect(updateOptions).toHaveBeenCalledWith(expect.objectContaining({ wordWrap: "on" }))
    expect(layoutSpy).toHaveBeenCalled()
  })
})
