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
  getRootNode() {
    return globalThis.document
  }
  matches(selector: string) {
    if (selector.startsWith(".")) return this.classList.contains(selector.slice(1))
    if (selector.startsWith("#")) return this.id === selector.slice(1)
    return this.tagName.toLowerCase() === selector.toLowerCase()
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

describe("core performance & stability regressions (H1, H2, H7, M1, M2, M4, M5, M6)", () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    vi.resetModules()
  })

  it("H1 + H7 + M6: InlineBookmarkManager preserves filtered-out icons, handles userscript monitor message, and avoids full-page DOMToolkit.query", async () => {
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

    const adapter = {
      usesShadowDOM: () => true,
      isNewConversationLanding: () => false,
      supportsDynamicOutlineSources: () => false,
      getOutlineSources: () => [{ id: "conversation", kind: "conversation", available: true }],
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

    // 初次全量注入后 3 个元素均应有星标，且 reconcile 未执行全页 DOMToolkit.query（M6）
    expect(queryEl.querySelectorAll(".gh-inline-bookmark")).toHaveLength(1)
    expect(h2El.querySelectorAll(".gh-inline-bookmark")).toHaveLength(1)
    expect(h3El.querySelectorAll(".gh-inline-bookmark")).toHaveLength(1)
    expect(querySpy).not.toHaveBeenCalled()

    // H1：大纲开启“仅看用户提问”过滤后，局部订阅通知绝不得拔除 H2/H3 合法星标
    filteredFlatItems = [allItems[0]]
    outlineSubscriber?.()
    expect(queryEl.querySelectorAll(".gh-inline-bookmark")).toHaveLength(1)
    expect(h2El.querySelectorAll(".gh-inline-bookmark")).toHaveLength(1)
    expect(h3El.querySelectorAll(".gh-inline-bookmark")).toHaveLength(1)
    expect(querySpy).not.toHaveBeenCalled()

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

  it("M4: OutlineManager resumes remaining route probes when activated shortly after SPA route change", async () => {
    vi.useFakeTimers()
    installTinyDom()
    vi.stubGlobal("GM_getValue", () => undefined)
    vi.stubGlobal("GM_setValue", () => {})
    vi.stubGlobal("GM_deleteValue", () => {})
    vi.stubGlobal("__PLATFORM__", "userscript")

    let sessionId = "sess-a"
    let headingsReady = false
    const h2 = new TinyElement("h2")
    const adapter = {
      getSessionId: () => sessionId,
      getSiteId: () => "chatgpt",
      getSiteInstanceKey: () => "chatgpt",
      canClaimLegacySiteData: () => false,
      isNewConversationLanding: () => false,
      supportsDynamicOutlineSources: () => false,
      supportsOutlineBookmarks: () => false,
      getOutlineSources: () => [
        { id: "conversation", kind: "conversation", label: "Conversation", available: true },
      ],
      getOutlineSourcesSignature: () => "conversation",
      extractOutline: () =>
        headingsReady
          ? [{ level: 2, text: "Late Heading", element: h2 as unknown as Element }]
          : [],
      extractOutlineForSource: () =>
        headingsReady
          ? [{ level: 2, text: "Late Heading", element: h2 as unknown as Element }]
          : [],
      getScrollContainer: () => null,
      getObserveTarget: () => null,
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
      autoUpdate: false,
    })

    // 非活跃态切会话（t=0ms）
    sessionId = "sess-b"
    outlineManager.handleUrlChange()
    expect(outlineManager.getState().tree).toHaveLength(0)

    // t=150ms：用户展开大纲，此时新会话 DOM 尚未渲染完毕
    vi.advanceTimersByTime(150)
    outlineManager.setActive(true)
    expect(outlineManager.getState().tree).toHaveLength(0)

    // t=350ms：新会话 DOM 就绪；剩余的 600ms/1200ms 延迟探测必须自动补齐捞出新大纲
    vi.advanceTimersByTime(200)
    headingsReady = true
    vi.advanceTimersByTime(300)
    expect(outlineManager.getState().tree).toHaveLength(1)
    expect(outlineManager.getState().tree[0].text).toBe("Late Heading")

    outlineManager.destroy()
  })

  it("M1: LayoutManager.upsertStyle appends new styles to head tail and skips DOM churn when CSS is unchanged", async () => {
    const { head } = installTinyDom()

    const pageWidthStyle = new TinyElement("style")
    pageWidthStyle.id = "gh-page-width-styles"
    const hostLateStyle = new TinyElement("style")
    hostLateStyle.id = "host-async-style"
    head.appendChild(pageWidthStyle)
    head.appendChild(hostLateStyle)

    const adapter = {
      getSiteId: () => "chatgpt",
      usesShadowDOM: () => false,
      getWidthSelectors: () => [],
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
    const upsertStyle = (
      layout as unknown as {
        upsertStyle: (id: string, css: string, cur: HTMLStyleElement | null) => HTMLStyleElement
      }
    ).upsertStyle.bind(layout)

    // M1：新建高优先级样式必须追加到 head 末尾（位于宿主页异步样式之后），而非 insertBefore 到早期样式后
    const created = upsertStyle("gh-panel-avoidance-styles", ".a { width: 100px; }", null)
    expect(head.lastElementChild).toBe(created)

    // 内容未变再次调用时不得重新 appendChild 触发整页样式重算
    const appendSpy = vi.spyOn(head, "appendChild")
    upsertStyle("gh-panel-avoidance-styles", ".a { width: 100px; }", created)
    expect(appendSpy).not.toHaveBeenCalled()

    layout.stop()
  })

  it("M5: observeQuickQuoteTargetRoots avoids characterData on AI response/outer ShadowRoots and skips pending debounce mutations", async () => {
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

    // 构造模拟 Shadow DOM 结构：outerContainer -> userQuery(with markdown shadow) + assistantResponse(with markdown shadow)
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
    const assistantMarkdownHost = new TinyElement("ucs-fast-markdown") as TinyElement & {
      shadowRoot: TinyShadowRoot
    }
    assistantMarkdownHost.shadowRoot = new TinyShadowRoot(assistantMarkdownHost)
    assistantEl.appendChild(assistantMarkdownHost)

    outerHost.shadowRoot.appendChild(userQueryEl)
    outerHost.shadowRoot.appendChild(assistantEl)
    body.appendChild(outerHost)

    const { DOMToolkit } = await import("~utils/dom-toolkit")
    vi.spyOn(DOMToolkit, "walkShadowRoots").mockImplementation((cb) => {
      cb(outerHost.shadowRoot as unknown as ShadowRoot, outerHost as unknown as Element)
      cb(
        userMarkdownHost.shadowRoot as unknown as ShadowRoot,
        userMarkdownHost as unknown as Element,
      )
      cb(
        assistantMarkdownHost.shadowRoot as unknown as ShadowRoot,
        assistantMarkdownHost as unknown as Element,
      )
    })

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
    // AI 回复内的 ShadowRoot 完全跳过，不挂观察器
    expect(observedConfigs.has(assistantMarkdownHost.shadowRoot)).toBe(false)
    // 仅用户提问容器内部的 ShadowRoot 启用 characterData 监听
    expect(observedConfigs.get(userMarkdownHost.shadowRoot)?.characterData).toBe(true)

    // 防抖等待期内直接早退，不触发 onMutations
    pending = true
    callbacks.get(outerHost.shadowRoot)?.([] as MutationRecord[], {} as MutationObserver)
    expect(onMutations).not.toHaveBeenCalled()

    handle.disconnect()
  })
})
