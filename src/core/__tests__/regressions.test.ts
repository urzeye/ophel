import { afterEach, describe, expect, it, vi } from "vitest"

import type { OutlineItem, SiteAdapter } from "~adapters/base"
import type { OutlineNode } from "~core/outline-manager"
import {
  EVENT_MONITOR_COMPLETE,
  EVENT_MONITOR_START,
  EVENT_OUTLINE_DATA_UPDATED,
} from "~utils/messaging"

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
    let rest = token
    const tagMatch = rest.match(/^[a-zA-Z0-9-]+/)
    if (tagMatch) {
      if (this.tagName.toLowerCase() !== tagMatch[0].toLowerCase()) return false
      rest = rest.slice(tagMatch[0].length)
    }
    for (const idMatch of rest.matchAll(/#([a-zA-Z0-9_-]+)/g)) {
      if (this.id !== idMatch[1]) return false
    }
    for (const clsMatch of rest.matchAll(/\.([a-zA-Z0-9_-]+)/g)) {
      if (!this.classList.contains(clsMatch[1])) return false
    }
    for (const attrMatch of rest.matchAll(/\[([^\]=]+)(?:=['"]?([^\]'"]+)['"]?)?\]/g)) {
      const actual = this.attributes.get(attrMatch[1])
      if (actual === undefined) return false
      if (attrMatch[2] !== undefined && actual !== attrMatch[2]) return false
    }
    return true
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
    location: { pathname: "/c/1", origin: "https://chatgpt.com" },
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
    vi.stubGlobal("GM_info", { script: { version: "1.3.7" } })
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

    // H7：油猴沙箱下同源但 event.source !== window 的 EVENT_MONITOR_COMPLETE 仍应触发终态刷新；
    // 跨域 iframe 来源必须被拒绝（与 TabManager 对齐）
    const injectSpy = vi.spyOn(manager, "injectBookmarkIcons")
    fakeWin.dispatch("message", {
      origin: "https://evil.example",
      source: { proxiedUnsafeWindow: true },
      data: { type: EVENT_MONITOR_COMPLETE },
    })
    vi.advanceTimersByTime(150)
    expect(injectSpy).not.toHaveBeenCalled()

    fakeWin.dispatch("message", {
      origin: "https://chatgpt.com",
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
    vi.stubGlobal("GM_info", { script: { version: "1.3.7" } })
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

  it("Bug #1 (sub-paths 1 & 2): InlineBookmarkManager rebinds SPA session containers on gh-url-change and updates dynamic document sources while panel is collapsed", async () => {
    vi.useFakeTimers()
    const { body, fakeWin } = installTinyDom()
    vi.stubGlobal("GM_getValue", () => undefined)
    vi.stubGlobal("GM_setValue", () => {})
    vi.stubGlobal("GM_deleteValue", () => {})
    vi.stubGlobal("GM_info", { script: { version: "1.3.7" } })
    vi.stubGlobal("__PLATFORM__", "userscript")

    const observedRecords: Array<{
      target: unknown
      options?: MutationObserverInit
      disconnected: boolean
      cb: MutationCallback
    }> = []
    class TrackingMutationObserver {
      cb: MutationCallback
      entry: {
        target: unknown
        options?: MutationObserverInit
        disconnected: boolean
        cb: MutationCallback
      } | null = null
      constructor(cb: MutationCallback) {
        this.cb = cb
      }
      observe(target: unknown, options?: MutationObserverInit) {
        this.entry = { target, options, disconnected: false, cb: this.cb }
        observedRecords.push(this.entry)
      }
      disconnect() {
        if (this.entry) this.entry.disconnected = true
      }
    }
    vi.stubGlobal("MutationObserver", TrackingMutationObserver)

    // --- 子链路 1：非动态源站点在面板折叠（OutlineManager 无通知）时 SPA 切会话并异步换容器 ---
    const oldContainer = new TinyElement("main", "conv-a")
    const oldHeading = new TinyElement("h2")
    oldHeading.textContent = "Old Session Heading"
    oldContainer.appendChild(oldHeading)
    body.appendChild(oldContainer)

    const newContainer = new TinyElement("main", "conv-b")
    const newHeading1 = new TinyElement("h2")
    newHeading1.textContent = "New Session Heading 1"
    const newHeading2 = new TinyElement("h2")
    newHeading2.textContent = "New Session Heading 2"

    let currentContainer: TinyElement = oldContainer
    let currentItems: OutlineItem[] = [
      { level: 2, text: "Old Session Heading", element: oldHeading as unknown as Element },
    ]

    const inactiveOutlineManager = {
      subscribe: () => () => {},
      getIsActive: () => false,
      getActiveSourceId: () => "conversation",
      getFlatItems: () => [],
      getBookmarkSessionId: () => "sess-spa",
      getSignature: (item: OutlineItem) => `sig:${item.text}`,
    }

    const spaAdapter = {
      usesShadowDOM: () => false,
      isNewConversationLanding: () => false,
      supportsDynamicOutlineSources: () => false,
      getOutlineSources: () => [{ id: "conversation", kind: "conversation", available: true }],
      getInlineBookmarkItems: () => currentItems,
      getSiteInstanceKey: () => "chatgpt",
      canClaimLegacySiteData: () => false,
      getSiteId: () => "chatgpt",
      getObserveTarget: () => currentContainer as unknown as Element,
      getUserQuerySelector: () => ".user-query",
      getChatContentSelectors: () => [],
      isGenerating: () => false,
    } as unknown as SiteAdapter

    const { InlineBookmarkManager } = await import("~core/inline-bookmark-manager")
    const spaManager = new InlineBookmarkManager(
      inactiveOutlineManager as never,
      spaAdapter,
      "always",
    )
    expect(oldHeading.querySelectorAll(".gh-inline-bookmark")).toHaveLength(1)
    expect(observedRecords.at(-1)?.target).toBe(oldContainer)

    // 触发 SPA 路由切换（此时旧容器尚未卸载）
    fakeWin.location.pathname = "/c/2"
    fakeWin.dispatch("gh-url-change", {})

    // 200ms 后框架异步卸载旧容器、挂载新容器并渲染出新标题
    vi.advanceTimersByTime(200)
    oldContainer.remove()
    newContainer.appendChild(newHeading1)
    body.appendChild(newContainer)
    currentContainer = newContainer
    currentItems = [
      { level: 2, text: "New Session Heading 1", element: newHeading1 as unknown as Element },
    ]

    // 错峰探测到期后：必须断开旧容器观察器、重绑到 newContainer 并为新标题打星标
    vi.advanceTimersByTime(100)
    expect(
      observedRecords.filter((r) => r.target === oldContainer).every((r) => r.disconnected),
    ).toBe(true)
    const activeNewObserver = observedRecords.find(
      (r) => r.target === newContainer && !r.disconnected,
    )
    expect(activeNewObserver).toBeDefined()
    expect(newHeading1.querySelectorAll(".gh-inline-bookmark")).toHaveLength(1)

    // 验证重绑后的新容器观察器能够响应后续新增标题
    newContainer.appendChild(newHeading2)
    currentItems = [
      ...currentItems,
      { level: 2, text: "New Session Heading 2", element: newHeading2 as unknown as Element },
    ]
    activeNewObserver!.cb(
      [
        {
          type: "childList",
          target: newContainer,
          addedNodes: [newHeading2],
          removedNodes: [],
        } as unknown as MutationRecord,
      ],
      {} as MutationObserver,
    )
    vi.advanceTimersByTime(150)
    expect(newHeading2.querySelectorAll(".gh-inline-bookmark")).toHaveLength(1)
    spaManager.cleanup()

    // --- 子链路 1b：活跃态 SPA 切路由不重复排 4 档全量扫描，仅在 1200ms 末尾补 1 次兜底（覆盖大纲过滤态标题） ---
    observedRecords.length = 0
    const activeChatContainer = new TinyElement("main", "conv-active")
    const filteredOutH3 = new TinyElement("h3")
    filteredOutH3.textContent = "Filtered Out H3"
    activeChatContainer.appendChild(filteredOutH3)
    body.appendChild(activeChatContainer)

    let activeScanCount = 0
    const activeOutlineManager = {
      subscribe: () => () => {},
      getIsActive: () => true,
      getActiveSourceId: () => "conversation",
      getFlatItems: () => [],
      getBookmarkSessionId: () => "sess-active",
      getSignature: (item: OutlineItem) => `sig:${item.text}`,
    }
    const activeSpaAdapter = {
      ...spaAdapter,
      getObserveTarget: () => activeChatContainer as unknown as Element,
      getInlineBookmarkItems: () => {
        activeScanCount += 1
        return [{ level: 3, text: "Filtered Out H3", element: filteredOutH3 as unknown as Element }]
      },
    } as unknown as SiteAdapter

    const activeSpaManager = new InlineBookmarkManager(
      activeOutlineManager as never,
      activeSpaAdapter,
      "always",
    )
    activeScanCount = 0
    // 模拟切到新会话后旧标题被新渲染且大纲处于 maxLevel=2 过滤态
    filteredOutH3.querySelectorAll(".gh-inline-bookmark").forEach((el) => el.remove())
    fakeWin.location.pathname = "/c/active-2"
    fakeWin.dispatch("gh-url-change", {})

    // 活跃态切路由前 1100ms 内不得触发多余全量扫描
    vi.advanceTimersByTime(1100)
    expect(activeScanCount).toBe(0)

    // 1200ms 末尾兜底补扫 1 次，确保被大纲过滤掉的 H3 标题仍能获得页内星标
    vi.advanceTimersByTime(150)
    expect(activeScanCount).toBe(1)
    expect(filteredOutH3.querySelectorAll(".gh-inline-bookmark")).toHaveLength(1)
    activeSpaManager.cleanup()

    // --- 子链路 2：面板折叠/非大纲 Tab 下动态文档源（Claude Artifacts / Gemini Canvas / NotebookLM）---
    // 验证 InlineBookmarkManager 重型 characterData 观察器仅挂对话区，不挂 document.body；
    // 由 OutlineManager 轻量 sourceObserver（仅 childList、无 characterData）在折叠态驱动动态文档源补扫。
    observedRecords.length = 0
    const chatPane = new TinyElement("div", "chat-pane")
    const docSidebar = new TinyElement("aside", "artifact-sidebar")
    const docHeading = new TinyElement("h2")
    docHeading.textContent = "Artifact Section"
    const roleHeading = new TinyElement("div")
    roleHeading.setAttribute("role", "heading")
    roleHeading.setAttribute("aria-level", "2")
    roleHeading.textContent = "Notebook Studio Heading"
    body.appendChild(chatPane)

    let docOpen = false
    const dynamicAdapter = {
      usesShadowDOM: () => false,
      isNewConversationLanding: () => false,
      supportsDynamicOutlineSources: () => true,
      supportsOutlineBookmarks: () => true,
      usesPeriodicOutlineRefreshFallback: () => false,
      getSessionId: () => "sess-claude-doc",
      getOutlineSources: () =>
        docOpen
          ? [
              { id: "conversation", kind: "conversation", label: "Chat", available: true },
              { id: "document", kind: "document", label: "Artifact", available: true },
            ]
          : [{ id: "conversation", kind: "conversation", label: "Chat", available: true }],
      getOutlineSourcesSignature: () =>
        docOpen ? "conversation:1|document:artifact-1" : "conversation:1|document:0",
      getOutlineNavigationContext: () => null,
      getOutlineScrollContainer: () => null,
      getOutlineContentId: (sourceId?: string) => (sourceId === "document" ? "artifact-1" : ""),
      getCurrentCid: () => null,
      getScrollContainer: () => null,
      extractOutline: () => [],
      getInlineBookmarkItems: () => [],
      extractOutlineForSource: (sourceId: string) =>
        sourceId === "document" && docOpen
          ? [
              { level: 2, text: "Artifact Section", element: docHeading as unknown as Element },
              {
                level: 2,
                text: "Notebook Studio Heading",
                element: roleHeading as unknown as Element,
              },
            ]
          : [],
      getSiteInstanceKey: () => "claude",
      canClaimLegacySiteData: () => false,
      getSiteId: () => "claude",
      // 模拟 Claude/Gemini：getObserveTarget 仅指向对话区，文档侧栏在其外部
      getObserveTarget: () => chatPane as unknown as Element,
      getUserQuerySelector: () => ".user-query",
      getChatContentSelectors: () => [],
      isGenerating: () => false,
    } as unknown as SiteAdapter

    const { OutlineManager } = await import("~core/outline-manager")
    const { DEFAULT_SETTINGS } = await import("~constants/default-settings")
    const collapsedOutlineManager = new OutlineManager(dynamicAdapter, {
      ...DEFAULT_SETTINGS.features.outline,
      enabled: true,
      autoUpdate: true,
    })
    expect(collapsedOutlineManager.getIsActive()).toBe(false)

    const dynManager = new InlineBookmarkManager(collapsedOutlineManager, dynamicAdapter, "always")

    // 断言 1：InlineBookmarkManager 的 characterData 重型观察器严格挂在 chatPane，绝不挂在 document.body
    const chatObserver = observedRecords.find(
      (r) => r.target === chatPane && !r.disconnected && r.options?.characterData === true,
    )
    expect(chatObserver).toBeDefined()
    const heavyBodyObserver = observedRecords.find(
      (r) =>
        r.target === body &&
        !r.disconnected &&
        (r.options?.characterData === true || r.options?.attributes === true),
    )
    expect(heavyBodyObserver).toBeUndefined()

    // 断言 2：OutlineManager 在初始折叠态即启用轻量 sourceObserver（仅 childList + subtree）
    const lightSourceObserver = observedRecords.find(
      (r) =>
        r.target === body &&
        !r.disconnected &&
        r.options?.childList === true &&
        r.options?.subtree === true &&
        !r.options?.characterData &&
        !r.options?.attributes,
    )
    expect(lightSourceObserver).toBeDefined()

    // 在对话容器外挂载动态文档侧栏（含 h2 与 NotebookLM [role="heading"][aria-level]）
    docOpen = true
    docSidebar.appendChild(docHeading)
    docSidebar.appendChild(roleHeading)
    body.appendChild(docSidebar)
    lightSourceObserver!.cb(
      [
        {
          type: "childList",
          target: body,
          addedNodes: [docSidebar],
          removedNodes: [],
        } as unknown as MutationRecord,
      ],
      {} as MutationObserver,
    )
    vi.advanceTimersByTime(550)
    expect(docHeading.querySelectorAll(".gh-inline-bookmark")).toHaveLength(1)
    expect(roleHeading.querySelectorAll(".gh-inline-bookmark")).toHaveLength(1)

    // 关闭动态文档侧栏后自动清理已注入星标
    docOpen = false
    docSidebar.remove()
    lightSourceObserver!.cb(
      [
        {
          type: "childList",
          target: body,
          addedNodes: [],
          removedNodes: [docSidebar],
        } as unknown as MutationRecord,
      ],
      {} as MutationObserver,
    )
    vi.advanceTimersByTime(550)
    expect(docHeading.querySelectorAll(".gh-inline-bookmark")).toHaveLength(0)
    expect(roleHeading.querySelectorAll(".gh-inline-bookmark")).toHaveLength(0)

    dynManager.cleanup()
    collapsedOutlineManager.destroy()
  })

  it("Bug #4: dom-mutations traverses real non-Element ShadowRoot and direct child Text (parentElement === null) and guards invalid selectors", async () => {
    installTinyDom()

    // 真实浏览器语义：ShadowRoot 不继承 Element 且 parentElement === null；
    // 其直接子级 Text 同样不继承 Element 且 parentElement === null（parentNode 指向 ShadowRoot）。
    class RealLikeShadowRoot {
      host: TinyElement
      parentElement = null
      parentNode = null
      childNodes: unknown[] = []
      constructor(host: TinyElement) {
        this.host = host
      }
      getRootNode() {
        return this
      }
    }
    class RealLikeText {
      parentElement = null
      parentNode: RealLikeShadowRoot
      constructor(parent: RealLikeShadowRoot) {
        this.parentNode = parent
      }
      getRootNode() {
        return this.parentNode
      }
    }
    vi.stubGlobal("ShadowRoot", RealLikeShadowRoot)

    const ignoredHost = new TinyElement("div", "gh-quick-quote-chip-row")
    const ignoredShadow = new RealLikeShadowRoot(ignoredHost)
    const ignoredDirectText = new RealLikeText(ignoredShadow)
    ignoredShadow.childNodes.push(ignoredDirectText)

    expect(ignoredShadow instanceof Element).toBe(false)
    expect(ignoredDirectText.parentElement).toBeNull()

    const { collectChangedElements, isIgnoredMutation } = await import("~utils/dom-mutations")

    const shadowChildListMutation = {
      type: "childList",
      target: ignoredShadow,
      addedNodes: [ignoredDirectText],
      removedNodes: [],
    } as unknown as MutationRecord
    const shadowTextMutation = {
      type: "characterData",
      target: ignoredDirectText,
      addedNodes: [],
      removedNodes: [],
    } as unknown as MutationRecord

    // shadow: true 时穿透 ShadowRoot 与直接子 Text 命中宿主 ignoreSelector；shadow: false 不穿透
    expect(
      isIgnoredMutation(shadowChildListMutation, ".gh-quick-quote-chip-row", { shadow: true }),
    ).toBe(true)
    expect(
      isIgnoredMutation(shadowTextMutation, ".gh-quick-quote-chip-row", { shadow: true }),
    ).toBe(true)
    expect(
      isIgnoredMutation(shadowTextMutation, ".gh-quick-quote-chip-row", { shadow: false }),
    ).toBe(false)

    // collectChangedElements 对匹配 selector 的宿主 ShadowRoot 直接子 Text 变更必须能准确收集宿主
    const queryHost = new TinyElement("div", "user-query")
    const queryShadow = new RealLikeShadowRoot(queryHost)
    const queryDirectText = new RealLikeText(queryShadow)
    queryShadow.childNodes.push(queryDirectText)

    const queryTextMutation = {
      type: "characterData",
      target: queryDirectText,
      addedNodes: [],
      removedNodes: [],
    } as unknown as MutationRecord
    const collected = collectChangedElements(
      [queryTextMutation],
      ".user-query",
      ".gh-quick-quote-chip-row",
      { shadow: true },
    )
    expect(collected.has(queryHost as unknown as Element)).toBe(true)

    // 非法与纯空白 CSS 选择器保护：closest / matches / querySelectorAll 抛 SyntaxError 时不得崩溃，纯空白直接早退
    const throwingEl = new TinyElement("div", "user-query")
    const closestThrowSpy = vi.fn(() => {
      throw new SyntaxError("invalid selector")
    })
    throwingEl.closest = closestThrowSpy
    throwingEl.matches = () => {
      throw new SyntaxError("invalid selector")
    }
    throwingEl.querySelectorAll = () => {
      throw new SyntaxError("invalid selector")
    }
    const invalidMutation = {
      type: "childList",
      target: throwingEl,
      addedNodes: [throwingEl],
      removedNodes: [],
    } as unknown as MutationRecord
    expect(isIgnoredMutation(invalidMutation, "   ")).toBe(false)
    expect(collectChangedElements([invalidMutation], "   ", "   ").size).toBe(0)
    expect(closestThrowSpy).not.toHaveBeenCalled()

    expect(() => isIgnoredMutation(invalidMutation, "[invalid")).not.toThrow()
    expect(isIgnoredMutation(invalidMutation, "[invalid")).toBe(false)
    expect(() =>
      collectChangedElements([invalidMutation], "[invalid", "[also-invalid"),
    ).not.toThrow()
    expect(collectChangedElements([invalidMutation], "[invalid", "[also-invalid").size).toBe(0)

    // 多层嵌套 ShadowRoot 穿透 + 被忽略子孙的 shadowRoot 剪枝
    const outerIgnored = new TinyElement("div", "gh-quick-quote-chip-row")
    const outerShadow = new RealLikeShadowRoot(outerIgnored)
    const innerHost = new TinyElement("div", "inner-host")
    innerHost.getRootNode = () => outerShadow as unknown as TinyElement
    const innerShadow = new RealLikeShadowRoot(innerHost)
    const deepDirectText = new RealLikeText(innerShadow)
    innerShadow.childNodes.push(deepDirectText)
    expect(
      isIgnoredMutation(
        {
          type: "characterData",
          target: deepDirectText,
          addedNodes: [],
          removedNodes: [],
        } as unknown as MutationRecord,
        ".gh-quick-quote-chip-row",
        { shadow: true },
      ),
    ).toBe(true)

    const parentWrapper = new TinyElement("div")
    const ignoredDescendant = new TinyElement("div", "gh-quick-quote-chip-row")
    const ignoredDescShadow = new RealLikeShadowRoot(ignoredDescendant)
    const fakeQueryInIgnoredShadow = new TinyElement("div", "user-query")
    fakeQueryInIgnoredShadow.getRootNode = () => ignoredDescShadow as unknown as TinyElement
    ignoredDescShadow.childNodes.push(fakeQueryInIgnoredShadow)
    ;(ignoredDescendant as unknown as { shadowRoot: unknown }).shadowRoot = ignoredDescShadow
    parentWrapper.appendChild(ignoredDescendant)

    const prunedCollected = collectChangedElements(
      [
        {
          type: "childList",
          target: new TinyElement("div"),
          addedNodes: [parentWrapper],
          removedNodes: [],
        } as unknown as MutationRecord,
      ],
      ".user-query",
      ".gh-quick-quote-chip-row",
      { shadow: true },
    )
    expect(prunedCollected.size).toBe(0)
  })

  it("Bug #5 & #6: LayoutManager seeds 0px initial width for first expansion and preserves cascade priority across all layout styles and late host stylesheets with zero steady-state DOM moves", async () => {
    const { head } = installTinyDom()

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
      getUserQueryWidthSelectors: () => [{ selector: ".user-msg", property: "max-width" }],
      getZenModeConfig: () => ({ hide: [".sidebar"] }),
      getCleanModeConfig: () => ({ hide: [".disclaimer"] }),
      getPanelAvoidanceConfig: () => null,
      getAutoHideInputConfig: () => ({ container: ".composer" }),
      getChatContentSelectors: () => [],
      getUserQuerySelector: () => null,
      getThemeColors: () => ({ primary: "#2563eb" }),
      hasInputDraft: () => false,
      getCapabilities: () => ({}),
    } as unknown as SiteAdapter

    const { LayoutManager } = await import("~core/layout-manager")
    const layout = new LayoutManager(adapter, { enabled: true, value: "80", unit: "%" })
    const internals = layout as unknown as {
      upsertStyle: (id: string, css: string, cur: HTMLStyleElement | null) => HTMLStyleElement
      panelAvoidanceStyle: HTMLStyleElement | null
      syncPanelAvoidanceScopeObserver: (scope: HTMLElement | null) => void
      schedulePanelAvoidanceUpdate: () => void
    }

    // Bug #5：初始 offsetWidth === 0 的面板/分栏必须写入基线 0，首次 0 -> 320 展开不可被吞掉
    const scheduleSpy = vi
      .spyOn(internals, "schedulePanelAvoidanceUpdate")
      .mockImplementation(() => {})
    const collapsedPane = new TinyElement("div", "collapsible-pane")
    collapsedPane.offsetWidth = 0
    internals.syncPanelAvoidanceScopeObserver(collapsedPane as unknown as HTMLElement)
    expect(resizeCallback).not.toBeNull()

    // 初始 0px 通知：无变化跳过
    resizeCallback!(
      [
        {
          target: collapsedPane,
          borderBoxSize: [{ inlineSize: 0, blockSize: 600 }],
          contentRect: { width: 0, height: 600 },
        } as unknown as ResizeObserverEntry,
      ],
      {} as ResizeObserver,
    )
    expect(scheduleSpy).not.toHaveBeenCalled()

    // 首次展开 0 -> 320：必须立即触发重算
    resizeCallback!(
      [
        {
          target: collapsedPane,
          borderBoxSize: [{ inlineSize: 320, blockSize: 600 }],
          contentRect: { width: 320, height: 600 },
        } as unknown as ResizeObserverEntry,
      ],
      {} as ResizeObserver,
    )
    expect(scheduleSpy).toHaveBeenCalledTimes(1)

    // Bug #6：先挂载 panelAvoidanceStyle，再依次开启 zenMode / cleanMode / userQueryWidth / autoHideInput，
    // 全部其余布局样式必须位于 panelAvoidanceStyle 之前
    layout.apply()
    const avoidance = internals.upsertStyle(
      "gh-panel-avoidance-styles",
      ".chat-col { max-width: 720px; }",
      null,
    )
    internals.panelAvoidanceStyle = avoidance

    layout.updateUserQueryConfig({ enabled: true, value: "70", unit: "%" })
    layout.updateZenMode({ enabled: true, showExitButton: false })
    layout.updateCleanMode(true)
    layout.updateAutoHideInput(true)

    const avoidanceIdx = head.children.indexOf(avoidance as unknown as TinyElement)
    for (const styleId of [
      "#gh-page-width-styles",
      "#gh-user-query-width-styles",
      "#gh-zen-mode-styles",
      "#gh-clean-mode-styles",
      "#gh-auto-hide-input-styles",
    ]) {
      const el = head.querySelector(styleId)!
      expect(el, `${styleId} should exist`).toBeTruthy()
      expect(head.children.indexOf(el)).toBeLessThan(avoidanceIdx)
    }

    // 末尾追加非样式表节点（<meta> 与 <link rel="icon">）后，
    // 即使 pageWidth 后方存在 Ophel 自身其余布局样式，稳态重复调用 apply / upsertStyle 也必须严格 0 次 DOM 移动，
    // 且不得把 pageWidth 挪到 userQueryWidth / zenMode / cleanMode / autoHideInput 之后破坏内部层序
    const metaNode = new TinyElement("meta")
    const iconLink = new TinyElement("link")
    iconLink.setAttribute("rel", "icon")
    head.appendChild(metaNode)
    head.appendChild(iconLink)

    const appendSpy = vi.spyOn(head, "appendChild")
    const insertBeforeSpy = vi.spyOn(head, "insertBefore")
    layout.apply()
    internals.upsertStyle("gh-panel-avoidance-styles", ".chat-col { max-width: 720px; }", avoidance)
    expect(appendSpy).not.toHaveBeenCalled()
    expect(insertBeforeSpy).not.toHaveBeenCalled()
    expect(head.children.indexOf(head.querySelector("#gh-page-width-styles")!)).toBeLessThan(
      head.children.indexOf(head.querySelector("#gh-user-query-width-styles")!),
    )
    expect(head.children.indexOf(head.querySelector("#gh-user-query-width-styles")!)).toBeLessThan(
      head.children.indexOf(head.querySelector("#gh-zen-mode-styles")!),
    )

    // 宿主异步在末尾追加 <link rel="stylesheet"> 后，apply() 即使内容未变也应恢复全套布局样式高于宿主样式表，
    // 并保持 pageWidth < userQueryWidth < zenMode < cleanMode < autoHideInput < panelAvoidance 完整层序
    appendSpy.mockRestore()
    insertBeforeSpy.mockRestore()
    const hostLateLink = new TinyElement("link")
    hostLateLink.setAttribute("rel", "stylesheet")
    head.appendChild(hostLateLink)

    layout.apply()
    const lateLinkIdx = head.children.indexOf(hostLateLink)
    const orderedIds = [
      "#gh-page-width-styles",
      "#gh-user-query-width-styles",
      "#gh-zen-mode-styles",
      "#gh-clean-mode-styles",
      "#gh-auto-hide-input-styles",
      "#gh-panel-avoidance-styles",
    ]
    const orderedIndices = orderedIds.map((id) => head.children.indexOf(head.querySelector(id)!))
    expect(orderedIndices[0]).toBeGreaterThan(lateLinkIdx)
    for (let i = 1; i < orderedIndices.length; i++) {
      expect(orderedIndices[i]).toBeGreaterThan(orderedIndices[i - 1])
    }

    // 宿主异步在末尾追加 <style> 后，upsertStyle 即使内容未变也必须把 panelAvoidance 移回末尾
    const hostLateStyle = new TinyElement("style")
    head.appendChild(hostLateStyle)
    internals.upsertStyle("gh-panel-avoidance-styles", ".chat-col { max-width: 720px; }", avoidance)
    expect(head.children.indexOf(avoidance as unknown as TinyElement)).toBeGreaterThan(
      head.children.indexOf(hostLateStyle),
    )

    layout.stop()
  })

  it("Bug #7 & 3.3: OutlineTab preserves in-memory Map sync when hidden, heals virtual highlight on visibility restore, and short-circuits observer before isIgnoredMutation", async () => {
    const { body, fakeDoc } = installTinyDom()

    let observedCallback: MutationCallback | null = null
    class CapturingMutationObserver {
      constructor(cb: MutationCallback) {
        observedCallback = cb
      }
      observe() {}
      disconnect() {}
    }
    vi.stubGlobal("MutationObserver", CapturingMutationObserver)
    vi.stubGlobal("GM_getValue", () => undefined)
    vi.stubGlobal("GM_setValue", () => {})
    vi.stubGlobal("GM_deleteValue", () => {})
    vi.stubGlobal("GM_info", { script: { version: "1.3.7" } })
    vi.stubGlobal("__PLATFORM__", "userscript")

    const {
      createOutlineScrollSyncObserver,
      reconcileVirtualScrollSyncHighlight,
      syncOutlineVisibilityHighlight,
    } = await import("~components/OutlineTab")

    // 3.3：面板折叠或页面后台时，createOutlineScrollSyncObserver 必须在 isIgnoredMutation 之前直接标脏早退
    const markStale = vi.fn()
    const onSync = vi.fn()
    let panelVisible = false
    const handle = createOutlineScrollSyncObserver(body as unknown as Node, {
      isPanelVisible: () => panelVisible,
      isSiteGenerating: () => false,
      markScrollPositionsStale: markStale,
      onSync,
    })

    const targetEl = new TinyElement("div")
    const closestSpy = vi.spyOn(targetEl, "closest")
    observedCallback!(
      [
        {
          type: "childList",
          target: targetEl,
          addedNodes: [],
          removedNodes: [],
        } as unknown as MutationRecord,
      ],
      {} as MutationObserver,
    )
    expect(markStale).toHaveBeenCalledTimes(1)
    expect(closestSpy).not.toHaveBeenCalled()
    expect(onSync).not.toHaveBeenCalled()

    // 页面后台（document.hidden === true）即使 panelVisible === true 也必须早退且不跑 closest
    panelVisible = true
    fakeDoc.hidden = true
    observedCallback!(
      [
        {
          type: "childList",
          target: targetEl,
          addedNodes: [],
          removedNodes: [],
        } as unknown as MutationRecord,
      ],
      {} as MutationObserver,
    )
    expect(markStale).toHaveBeenCalledTimes(2)
    expect(closestSpy).not.toHaveBeenCalled()
    handle.disconnect()

    // Bug #7 (1)：manual / latest 模式下即便面板隐藏，纯内存 Map 映射仍即时执行，不触碰 DOM 测量
    const getScrollContainer = vi.fn(() => body as unknown as HTMLElement)
    const findMountedActiveNode = vi.fn(() => null)
    const updateActiveIndex = vi.fn()
    const updateVisibleHighlightIndex = vi.fn()
    const scrollOutlineNodeIntoView = vi.fn(() => true)

    for (const followMode of ["manual", "latest"] as const) {
      updateVisibleHighlightIndex.mockClear()
      getScrollContainer.mockClear()
      syncOutlineVisibilityHighlight({
        followMode,
        isPanelVisible: false,
        isDocumentHidden: true,
        activeNode: null,
        activeIndex: 5,
        visibleHighlightIndex: 5,
        isUserScrollingOutline: false,
        isCurrentVisibilityNode: () => false,
        hasPositionlessOutlineNodes: () => false,
        getScrollContainer,
        findMountedActiveNode,
        holdsVirtualHighlight: () => false,
        findRetainedOutlineNode: () => null,
        getVisibleHeadingHighlightIndex: () => 2,
        getVisibleHighlightIndex: (idx) => (idx === 5 ? 2 : null),
        updateActiveIndex,
        updateVisibleHighlightIndex,
        scrollOutlineNodeIntoView,
      })
      expect(getScrollContainer).not.toHaveBeenCalled()
      expect(updateVisibleHighlightIndex).toHaveBeenCalledWith(2)
    }

    // Bug #7 (2)：current + 虚拟滚动 holdsVirtualHighlight() 在面板不可见时跳过 DOM 测量，
    // 恢复可见后即使 findMountedActiveNode 返回 null 也必须通过 findRetainedOutlineNode 自愈
    const staleNode = { id: "msg-42", index: 3, level: 2, text: "Section" } as OutlineNode
    const rebuiltNode = { id: "msg-42", index: 7, level: 2, text: "Section" } as OutlineNode
    updateActiveIndex.mockClear()
    updateVisibleHighlightIndex.mockClear()
    getScrollContainer.mockClear()

    syncOutlineVisibilityHighlight({
      followMode: "current",
      isPanelVisible: false,
      isDocumentHidden: false,
      activeNode: staleNode,
      activeIndex: 3,
      visibleHighlightIndex: 3,
      isUserScrollingOutline: false,
      isCurrentVisibilityNode: () => false,
      hasPositionlessOutlineNodes: () => false,
      getScrollContainer,
      findMountedActiveNode,
      holdsVirtualHighlight: () => true,
      findRetainedOutlineNode: (prev) => (prev?.id === "msg-42" ? rebuiltNode : null),
      getVisibleHeadingHighlightIndex: (node) => node?.index ?? null,
      getVisibleHighlightIndex: (idx) => idx,
      updateActiveIndex,
      updateVisibleHighlightIndex,
      scrollOutlineNodeIntoView,
    })
    expect(getScrollContainer).not.toHaveBeenCalled()
    expect(updateActiveIndex).not.toHaveBeenCalled()

    syncOutlineVisibilityHighlight({
      followMode: "current",
      isPanelVisible: true,
      isDocumentHidden: false,
      activeNode: staleNode,
      activeIndex: 3,
      visibleHighlightIndex: 3,
      isUserScrollingOutline: false,
      isCurrentVisibilityNode: () => false,
      hasPositionlessOutlineNodes: () => false,
      getScrollContainer,
      findMountedActiveNode,
      holdsVirtualHighlight: () => true,
      findRetainedOutlineNode: (prev) => (prev?.id === "msg-42" ? rebuiltNode : null),
      getVisibleHeadingHighlightIndex: (node) => node?.index ?? null,
      getVisibleHighlightIndex: (idx) => idx,
      updateActiveIndex,
      updateVisibleHighlightIndex,
      scrollOutlineNodeIntoView,
    })
    expect(getScrollContainer).toHaveBeenCalledTimes(1)
    expect(updateActiveIndex).toHaveBeenCalledWith(7, rebuiltNode)
    expect(updateVisibleHighlightIndex).toHaveBeenCalledWith(7)
    expect(scrollOutlineNodeIntoView).toHaveBeenCalledWith(7, "center")

    // Bug #7 (3)：current + hasPositionless === true 在隐藏态下节点仍有效时，
    // 跳过 DOM 测量但仍执行纯内存可见祖先映射；恢复前台停留在无标题区时，
    // reconcileVirtualScrollSyncHighlight 对失效节点与有效节点可见祖先漂移均完成自愈
    updateVisibleHighlightIndex.mockClear()
    getScrollContainer.mockClear()
    syncOutlineVisibilityHighlight({
      followMode: "current",
      isPanelVisible: false,
      isDocumentHidden: true,
      activeNode: rebuiltNode,
      activeIndex: 7,
      visibleHighlightIndex: 7,
      isUserScrollingOutline: false,
      isCurrentVisibilityNode: () => true,
      hasPositionlessOutlineNodes: () => true,
      getScrollContainer,
      findMountedActiveNode,
      holdsVirtualHighlight: () => true,
      findRetainedOutlineNode: () => rebuiltNode,
      getVisibleHeadingHighlightIndex: () => 2,
      getVisibleHighlightIndex: () => 2,
      updateActiveIndex,
      updateVisibleHighlightIndex,
      scrollOutlineNodeIntoView,
    })
    expect(getScrollContainer).not.toHaveBeenCalled()
    expect(updateVisibleHighlightIndex).toHaveBeenCalledWith(2)

    const scheduleAutoScroll = vi.fn()
    const cancelAutoScroll = vi.fn()
    updateActiveIndex.mockClear()
    updateVisibleHighlightIndex.mockClear()
    reconcileVirtualScrollSyncHighlight({
      currentActiveNode: staleNode,
      visibleHighlightIndex: 3,
      isUserScrollingOutline: false,
      isCurrentVisibilityNode: () => false,
      findRetainedOutlineNode: (prev) => (prev?.id === "msg-42" ? rebuiltNode : null),
      getVisibleHeadingHighlightIndex: (node) => node?.index ?? null,
      updateActiveIndex,
      updateVisibleHighlightIndex,
      scheduleOutlineAutoScroll: scheduleAutoScroll,
      cancelOutlineAutoScroll: cancelAutoScroll,
    })
    expect(updateActiveIndex).toHaveBeenCalledWith(7, rebuiltNode)
    expect(updateVisibleHighlightIndex).toHaveBeenCalledWith(7)
    expect(scheduleAutoScroll).toHaveBeenCalledWith(7)

    // 有效节点因后台折叠导致可见祖先漂移（7 -> 2）时同样自愈
    scheduleAutoScroll.mockClear()
    updateVisibleHighlightIndex.mockClear()
    reconcileVirtualScrollSyncHighlight({
      currentActiveNode: rebuiltNode,
      visibleHighlightIndex: 7,
      isUserScrollingOutline: false,
      isCurrentVisibilityNode: () => true,
      findRetainedOutlineNode: () => rebuiltNode,
      getVisibleHeadingHighlightIndex: () => 2,
      updateActiveIndex,
      updateVisibleHighlightIndex,
      scheduleOutlineAutoScroll: scheduleAutoScroll,
      cancelOutlineAutoScroll: cancelAutoScroll,
    })
    expect(updateVisibleHighlightIndex).toHaveBeenCalledWith(2)
    expect(scheduleAutoScroll).toHaveBeenCalledWith(2)
  })

  it("Bug #8 + 3.1 + 3.6 + 3.2: OutlineManager bookmarkMode/setLevel/forceRebuild/origin, outline-sync shallow equality, and UserQueryMarkdown steady-state polling", async () => {
    vi.useFakeTimers()
    const { body, fakeWin } = installTinyDom()
    vi.stubGlobal("GM_getValue", () => undefined)
    vi.stubGlobal("GM_setValue", () => {})
    vi.stubGlobal("GM_deleteValue", () => {})
    vi.stubGlobal("GM_info", { script: { version: "1.3.7" } })
    vi.stubGlobal("__PLATFORM__", "userscript")

    const h1 = new TinyElement("h1")
    const h2 = new TinyElement("h2")
    body.appendChild(h1)
    body.appendChild(h2)
    let extractCalls = 0
    const adapter = {
      getSessionId: () => "sess-b8",
      getSiteId: () => "chatgpt",
      getSiteInstanceKey: () => "chatgpt",
      canClaimLegacySiteData: () => false,
      isNewConversationLanding: () => false,
      supportsDynamicOutlineSources: () => false,
      supportsOutlineBookmarks: () => true,
      usesPeriodicOutlineRefreshFallback: () => false,
      getOutlineSources: () => [
        { id: "conversation", kind: "conversation", label: "Conversation", available: true },
      ],
      getOutlineSourcesSignature: () => "conversation",
      extractOutline: () => {
        extractCalls += 1
        return [
          { level: 1, text: "Chapter 1", element: h1 as unknown as Element, id: "h1" },
          { level: 2, text: "Sub 1.1", element: h2 as unknown as Element, id: "h2" },
        ]
      },
      extractOutlineForSource: () => {
        extractCalls += 1
        return [
          { level: 1, text: "Chapter 1", element: h1 as unknown as Element, id: "h1" },
          { level: 2, text: "Sub 1.1", element: h2 as unknown as Element, id: "h2" },
        ]
      },
      getScrollContainer: () => null,
      getObserveTarget: () => body as unknown as Element,
      isGenerating: () => false,
      usesShadowDOM: () => false,
      getOutlineNavigationContext: () => null,
      getOutlineScrollContainer: () => null,
      getOutlineContentId: () => "",
      getCurrentCid: () => null,
    } as unknown as SiteAdapter

    const { OutlineManager } = await import("~core/outline-manager")
    const { DEFAULT_SETTINGS } = await import("~constants/default-settings")

    const baseSettings = {
      ...DEFAULT_SETTINGS.features.outline,
      enabled: true,
      autoUpdate: true,
      expandLevel: 2,
    }
    const outlineManager = new OutlineManager(adapter, baseSettings)
    outlineManager.setActive(true)
    expect(outlineManager.getState().tree).toHaveLength(1)
    expect(outlineManager.getState().tree[0].collapsed).toBe(false)

    // Bug #8.1：收藏模式下通过 updateSettings 同步变化的 expandLevel（2 -> 6）及伴随结构变更时，
    // 绝不可下发 overrideLevel 冲散收藏折叠状态
    outlineManager.setBookmarkMode(true)
    expect(outlineManager.getState().tree[0].collapsed).toBe(true)
    outlineManager.updateSettings({ ...baseSettings, expandLevel: 6 })
    vi.advanceTimersByTime(400)
    expect(outlineManager.getState().tree[0].collapsed).toBe(true)
    outlineManager.updateSettings({ ...baseSettings, expandLevel: 5, showWordCount: true })
    vi.advanceTimersByTime(400)
    expect(outlineManager.getState().tree[0].collapsed).toBe(true)
    outlineManager.setBookmarkMode(false)

    // Bug #8.2：非活跃态通过 updateSettings 写入 pendingExpandLevelOverride=1，随后主动 setLevel(6) 必须清空旧暂存值
    outlineManager.setActive(false)
    outlineManager.updateSettings({ ...baseSettings, expandLevel: 1 })
    outlineManager.setLevel(6)
    outlineManager.setActive(true)
    expect(outlineManager.getState().expandLevel).toBe(6)
    expect(outlineManager.getState().tree[0].collapsed).toBe(false)

    // Bug #8.3：活跃态收到内容未变的 EVENT_OUTLINE_DATA_UPDATED / EVENT_MONITOR_COMPLETE 时，
    // 必须命中 treeKey 缓存快路径复用既有 tree 引用，不强清 treeKey 做无谓整树重建；
    // 仅在非活跃态延后收到事件时置脏，恢复活跃态后重建。
    const treeBeforeNoopUpdate = outlineManager.getState().tree
    fakeWin.dispatch("message", {
      origin: "https://chatgpt.com",
      source: { proxiedUnsafeWindow: true },
      data: { type: EVENT_OUTLINE_DATA_UPDATED },
    })
    vi.advanceTimersByTime(350)
    expect(outlineManager.getState().tree).toBe(treeBeforeNoopUpdate)

    outlineManager.setActive(false)
    fakeWin.dispatch("message", {
      origin: "https://chatgpt.com",
      source: { proxiedUnsafeWindow: true },
      data: { type: EVENT_MONITOR_COMPLETE },
    })
    outlineManager.setActive(true)
    expect(outlineManager.getState().tree).not.toBe(treeBeforeNoopUpdate)

    // 3.1：与 TabManager 对齐——跨域 origin 消息必须被拒绝；同源油猴代理 source 消息正常放行
    extractCalls = 0
    fakeWin.dispatch("message", {
      origin: "https://evil.example",
      source: fakeWin,
      data: { type: EVENT_MONITOR_COMPLETE },
    })
    vi.advanceTimersByTime(350)
    expect(extractCalls).toBe(0)

    const startSpy = vi.spyOn(
      outlineManager as unknown as { startAutoUpdate: () => void },
      "startAutoUpdate",
    )
    fakeWin.dispatch("message", {
      origin: "https://chatgpt.com",
      source: { proxiedUnsafeWindow: true },
      data: { type: EVENT_MONITOR_START },
    })
    expect(startSpy).toHaveBeenCalledTimes(1)

    fakeWin.dispatch("message", {
      origin: "https://chatgpt.com",
      source: { proxiedUnsafeWindow: true },
      data: { type: EVENT_MONITOR_COMPLETE },
    })
    vi.advanceTimersByTime(350)
    expect(extractCalls).toBeGreaterThanOrEqual(1)
    outlineManager.destroy()

    // 3.6：outline-sync 通用浅比较可感知任意未来新增字段
    const { areOutlineSettingsEqual } = await import("~components/global-search/outline-sync")
    const sliceA = { ...DEFAULT_SETTINGS.features.outline, futureFlag: 1 } as never
    const sliceB = { ...DEFAULT_SETTINGS.features.outline, futureFlag: 1 } as never
    const sliceC = { ...DEFAULT_SETTINGS.features.outline, futureFlag: 2 } as never
    expect(areOutlineSettingsEqual(sliceA, sliceB)).toBe(true)
    expect(areOutlineSettingsEqual(sliceA, sliceC)).toBe(false)

    // 3.2：UserQueryMarkdownRenderer 稳态重扫不触发 13 标签 querySelectorAll、不重复调 findRenderedContainers、不扫 .katex
    const plainQuery = new TinyElement("div", "user-bubble")
    plainQuery.textContent = "Just plain question without markdown"
    const mdQuery = new TinyElement("div", "user-bubble")
    mdQuery.textContent = "## Heading\n\n- bullet"
    body.appendChild(plainQuery)
    body.appendChild(mdQuery)

    const uqmAdapter = {
      usesShadowDOM: () => false,
      getUserQuerySelector: () => ".user-bubble",
      extractUserQueryMarkdown: (el: Element) => el.textContent || "",
      replaceUserQueryContent: (element: Element, html: string) => {
        const el = element as unknown as TinyElement
        const rendered = new TinyElement("div", "gh-user-query-markdown gh-markdown-preview")
        rendered.innerHTML = html
        el.appendChild(rendered)
        return true
      },
    } as unknown as SiteAdapter

    vi.stubGlobal("__PLATFORM__", "extension")
    const { UserQueryMarkdownRenderer } = await import("~core/user-query-markdown")
    const renderer = new UserQueryMarkdownRenderer(uqmAdapter, false)
    const processQuery = (
      renderer as unknown as { processQueryElement: (el: Element) => void }
    ).processQueryElement.bind(renderer)

    // 首次处理
    processQuery(plainQuery as unknown as Element)
    processQuery(mdQuery as unknown as Element)

    // 稳态二次重扫：纯文本提问 0 次 querySelectorAll；已渲染提问仅 1 次 .gh-user-query-markdown 且 0 次 .katex / 13 标签扫描
    const renderedContainer = mdQuery.querySelector(".gh-user-query-markdown")!
    const plainQsaSpy = vi.spyOn(plainQuery, "querySelectorAll")
    const mdQsaSpy = vi.spyOn(mdQuery, "querySelectorAll")
    const containerQsSpy = vi.spyOn(renderedContainer, "querySelector")

    processQuery(plainQuery as unknown as Element)
    processQuery(mdQuery as unknown as Element)

    expect(plainQsaSpy).not.toHaveBeenCalled()
    expect(mdQsaSpy).toHaveBeenCalledTimes(1)
    expect(mdQsaSpy).toHaveBeenCalledWith(".gh-user-query-markdown")
    expect(containerQsSpy).not.toHaveBeenCalled()

    // 3.2 边界 1：外层固定 wrapper 下内层标签从 <p> 变为 <strong>（textContent 与外层 childElementCount 不变）
    // 必须被 O(1) 快照指纹感知并重新提取，同时仍 0 次 querySelectorAll
    const wrappedQuery = new TinyElement("div", "user-bubble")
    const innerWrapper = new TinyElement("div", "inner")
    const innerP = new TinyElement("p")
    innerWrapper.appendChild(innerP)
    wrappedQuery.appendChild(innerWrapper)
    wrappedQuery.textContent = "Hello"
    body.appendChild(wrappedQuery)

    let extractWrappedCount = 0
    uqmAdapter.extractUserQueryMarkdown = (el: Element) => {
      if (el === (wrappedQuery as unknown as Element)) {
        extractWrappedCount += 1
        return innerWrapper.firstElementChild?.tagName === "STRONG" ? "**Hello**" : "Hello"
      }
      return el.textContent || ""
    }
    const wrappedQsaSpy = vi.spyOn(wrappedQuery, "querySelectorAll")
    processQuery(wrappedQuery as unknown as Element)
    expect(extractWrappedCount).toBe(1)
    expect(wrappedQsaSpy).not.toHaveBeenCalled()

    // 稳态未变：命中快照短路
    processQuery(wrappedQuery as unknown as Element)
    expect(extractWrappedCount).toBe(1)

    // 宿主仅将内层 <p> 替换为 <strong>，保持外层 wrapper 与文本不变：必须感知并完成渲染
    innerWrapper.replaceChildren(new TinyElement("strong"))
    processQuery(wrappedQuery as unknown as Element)
    expect(extractWrappedCount).toBe(2)
    expect(wrappedQuery.querySelector(".gh-user-query-markdown")).toBeTruthy()

    // 3.2 边界 2：异步 KaTeX CSS 正在加载期间，稳态重扫不得反复调用 applyRenderedEnhancements / 堆积 .then
    let resolveMathStyles: ((css: string) => void) | null = null
    const pendingMathPromise = new Promise<string>((resolve) => {
      resolveMathStyles = resolve
    })
    const rendererInternals = renderer as unknown as {
      mathStylesPromise: Promise<string | null> | null
      mathStylesText: string | null
      applyRenderedEnhancements: (...args: unknown[]) => void
      enabled: boolean
    }
    rendererInternals.enabled = true
    rendererInternals.mathStylesText = null
    rendererInternals.mathStylesPromise = pendingMathPromise

    const mathQuery = new TinyElement("div", "user-bubble")
    mathQuery.textContent = "Solve $x^2 + 1 = 0$"
    body.appendChild(mathQuery)
    const origReplace = uqmAdapter.replaceUserQueryContent
    uqmAdapter.replaceUserQueryContent = (element: Element, html: string) => {
      const ok = origReplace.call(uqmAdapter, element, html)
      if (element === (mathQuery as unknown as Element)) {
        const rendered = (element as unknown as TinyElement).querySelector(
          ".gh-user-query-markdown",
        )
        rendered?.appendChild(new TinyElement("span", "katex"))
      }
      return ok
    }
    processQuery(mathQuery as unknown as Element)

    const enhanceSpy = vi.spyOn(rendererInternals, "applyRenderedEnhancements")
    processQuery(mathQuery as unknown as Element)
    processQuery(mathQuery as unknown as Element)
    expect(enhanceSpy).not.toHaveBeenCalled()

    resolveMathStyles!(".katex { display: inline; }")
    await Promise.resolve()
    await Promise.resolve()
    expect(document.getElementById("gh-user-query-markdown-math-style")?.textContent).toBe(
      ".katex { display: inline; }",
    )
    renderer.destroy()
  })

  it("M7 & 3.4: installYuanbaoMonacoWrap avoids document-wide attribute watching, skips interval when monaco is ready, and re-arms polling on Canvas activation after 15s", async () => {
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

    // 3.4：若初始化时 window.monaco.editor.create 已就绪，应先 refresh() 打补丁，0 次启动 setInterval
    const setIntervalReadySpy = vi.fn(setInterval)
    const readyPageWindow: Record<string, unknown> = {
      location: { hostname: "yuanbao.tencent.com" },
      document: fakeDoc,
      HTMLElement: TinyElement,
      MutationObserver: RecordingMutationObserver,
      ResizeObserver: RecordingResizeObserver,
      setTimeout,
      clearTimeout,
      setInterval: setIntervalReadySpy,
      clearInterval,
      monaco: {
        editor: {
          create: vi.fn(() => ({})),
          getEditors: () => [],
        },
      },
    }
    const { installYuanbaoMonacoWrap } = await import("~core/yuanbao-monaco-wrap")
    installYuanbaoMonacoWrap(readyPageWindow as never)
    expect(setIntervalReadySpy).not.toHaveBeenCalled()

    moRecords.length = 0
    resizeCb = null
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
