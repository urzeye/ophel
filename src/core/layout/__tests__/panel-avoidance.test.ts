import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { PanelAvoidanceConfig, SiteAdapter } from "~adapters/base"
import { LAYOUT_STYLE_IDS } from "~core/layout/style-registry"
import { createMockChromeEnv, createMockDomEnv, type MockDomEnv } from "../../../test-utils/mocks"

function createAvoidanceAdapter(options: {
  usesShadowDOM?: boolean
  config?: PanelAvoidanceConfig
  chatContentSelectors?: string[]
  userQuerySelector?: string
}): SiteAdapter {
  const config: PanelAvoidanceConfig = options.config ?? {
    scopeSelector: ".chat-scope",
    obstacleSelectors: [".host-sidebar"],
    widthSelectors: [
      {
        selector: ".chat-main",
        property: "max-width",
      },
    ],
    insetSelectors: [
      {
        selector: ".chat-inset",
      },
    ],
    defaultWidth: "100%",
  }

  return {
    getSiteId: () => (options.usesShadowDOM ? "gemini-enterprise" : "chatgpt"),
    getSiteSettingsKey: () => (options.usesShadowDOM ? "gemini-enterprise" : "chatgpt"),
    usesShadowDOM: () => Boolean(options.usesShadowDOM),
    shouldInjectIntoShadow: (host: Element) => {
      const tag = host.tagName.toLowerCase()
      return tag !== "plasmo-csui" && host.id !== "ophel-userscript-root"
    },
    getCapabilities: () => ({}),
    getPanelAvoidanceConfig: () => config,
    getChatContentSelectors: () => options.chatContentSelectors ?? [".chat-message"],
    getUserQuerySelector: () => options.userQuerySelector ?? ".user-query",
  } as unknown as SiteAdapter
}

function mountOphelPanel(domEnv: MockDomEnv, options?: { passThrough?: boolean }) {
  const csui = domEnv.document.createElement("plasmo-csui")
  const csuiShadow = csui.attachShadow({ mode: "open" })
  const root = domEnv.document.createElement("div")
  root.className = options?.passThrough ? "gh-root gh-pass-through" : "gh-root"
  const panel = domEnv.document.createElement("div")
  panel.className = "gh-main-panel"
  panel.setBoundingClientRect({ left: 1080, top: 80, width: 320, height: 500 })
  root.appendChild(panel)
  csuiShadow.appendChild(root)
  domEnv.document.body!.appendChild(csui)
  return { csui, csuiShadow, root, panel }
}

describe("layout/panel-avoidance (H9, H10, H11, M8, M9)", () => {
  const cleanups: Array<() => void> = []

  beforeEach(() => {
    vi.resetModules()
    vi.useFakeTimers()
  })

  afterEach(async () => {
    try {
      const { clearSelectorCompileCacheForTest } = await import("~core/layout/selector-utils")
      clearSelectorCompileCacheForTest()
    } catch {
      // ignore
    }
    vi.useRealTimers()
    vi.restoreAllMocks()
    while (cleanups.length > 0) {
      cleanups.pop()?.()
    }
  })

  it("filters broken selector branches across all avoidance measurement paths without throwing SyntaxError (H9)", async () => {
    const domEnv = createMockDomEnv({
      unsupportedSelectorMatcher: (sel) => sel.includes(":has("),
    })
    cleanups.push(domEnv.install())
    const chromeEnv = createMockChromeEnv()
    cleanups.push(chromeEnv.install())

    const { PanelAvoidanceManager } = await import("~core/layout/panel-avoidance")

    mountOphelPanel(domEnv)

    const scope = domEnv.document.createElement("div")
    scope.className = "chat-scope"
    scope.setBoundingClientRect({ left: 0, top: 0, width: 1440, height: 800 })
    const main = domEnv.document.createElement("div")
    main.className = "chat-main"
    const inset = domEnv.document.createElement("div")
    inset.className = "chat-inset"
    scope.appendChild(main)
    scope.appendChild(inset)
    domEnv.document.body!.appendChild(scope)

    const adapter = createAvoidanceAdapter({
      config: {
        scopeSelector: ".broken:has(.x), .chat-scope",
        obstacleSelectors: [".broken:has(.obs), .host-sidebar"],
        widthSelectors: [
          {
            selector: ".broken:has(.w), .chat-main",
            property: "max-width",
          },
        ],
        insetSelectors: [
          {
            selector: ".chat-inset",
            scopeSelector: ".broken:has(.sub), .chat-scope",
          },
        ],
        defaultWidth: "100%",
      },
    })

    const manager = new PanelAvoidanceManager({
      siteAdapter: adapter,
      getPageWidthConfig: () => ({ enabled: false, value: "80", unit: "%" }),
    })

    manager.start()
    vi.advanceTimersByTime(20)

    const styleEl = domEnv.document.getElementById(LAYOUT_STYLE_IDS.PANEL_AVOIDANCE)
    expect(styleEl).not.toBeNull()
    expect(styleEl!.textContent).toContain("max-width: 1064px")
    manager.stop()
  })

  it("drops document.body wildcard attribute pass-through on Shadow DOM sites and mounts scoped ShadowRoot observers only (H11)", async () => {
    const domEnv = createMockDomEnv()
    cleanups.push(domEnv.install())
    const chromeEnv = createMockChromeEnv()
    cleanups.push(chromeEnv.install())

    const { PanelAvoidanceManager } = await import("~core/layout/panel-avoidance")

    mountOphelPanel(domEnv)

    const appHost = domEnv.document.createElement("ucs-app")
    const appShadow = appHost.attachShadow({ mode: "open" })
    const scope = domEnv.document.createElement("div")
    scope.className = "chat-scope"
    scope.setBoundingClientRect({ left: 0, top: 0, width: 1440, height: 800 })
    const chatMain = domEnv.document.createElement("div")
    chatMain.className = "chat-main"
    const sidebar = domEnv.document.createElement("aside")
    sidebar.className = "host-sidebar"
    sidebar.setBoundingClientRect({ left: 0, top: 0, width: 240, height: 700 })
    scope.appendChild(chatMain)
    appShadow.appendChild(scope)
    appShadow.appendChild(sidebar)
    domEnv.document.body!.appendChild(appHost)

    const msgHost = domEnv.document.createElement("ucs-fast-markdown")
    const msgShadow = msgHost.attachShadow({ mode: "open" })
    const msgText = domEnv.document.createElement("div")
    msgText.className = "chat-message"
    msgShadow.appendChild(msgText)
    scope.appendChild(msgHost)

    const bodyNoise = domEnv.document.createElement("div")
    bodyNoise.className = "unrelated-tooltip"
    domEnv.document.body!.appendChild(bodyNoise)

    const adapter = createAvoidanceAdapter({ usesShadowDOM: true })
    const manager = new PanelAvoidanceManager({
      siteAdapter: adapter,
      getPageWidthConfig: () => ({ enabled: false, value: "80", unit: "%" }),
    })

    const rafSpy = vi.spyOn(domEnv.window, "requestAnimationFrame")

    manager.start()
    vi.advanceTimersByTime(20)
    rafSpy.mockClear()

    const observedTargets = domEnv.observers
      .filter((obs) => !obs.disconnected)
      .map((obs) => obs.target)
    expect(observedTargets).toContain(appShadow)
    expect(observedTargets).not.toContain(msgShadow)

    domEnv.emitMutations(bodyNoise, [
      {
        type: "attributes",
        attributeName: "class",
        target: bodyNoise as unknown as Node,
      },
    ])
    expect(rafSpy).not.toHaveBeenCalled()

    const injectedStyle = domEnv.document.createElement("style")
    injectedStyle.id = LAYOUT_STYLE_IDS.PANEL_AVOIDANCE_SHADOW
    domEnv.emitMutations(appShadow, [
      {
        type: "childList",
        target: appShadow as unknown as Node,
        addedNodes: [injectedStyle] as unknown as NodeList,
      },
    ])
    expect(rafSpy).not.toHaveBeenCalled()

    domEnv.emitMutations(sidebar, [
      {
        type: "attributes",
        attributeName: "aria-hidden",
        target: sidebar as unknown as Node,
      },
    ])
    expect(rafSpy).toHaveBeenCalledTimes(1)

    manager.stop()
    expect(domEnv.observers.every((obs) => obs.disconnected)).toBe(true)
  })

  it("tracks borderBoxWidth + rect.left to prevent self-padding loops and detects obstacle descendant toggles while isolating content & M3 nodes (M8)", async () => {
    const domEnv = createMockDomEnv()
    cleanups.push(domEnv.install())
    const chromeEnv = createMockChromeEnv()
    cleanups.push(chromeEnv.install())

    const { PanelAvoidanceManager } = await import("~core/layout/panel-avoidance")

    mountOphelPanel(domEnv)

    const scope = domEnv.document.createElement("div")
    scope.className = "chat-scope"
    scope.setBoundingClientRect({ left: 0, top: 0, width: 1000, height: 800 })
    const chatMain = domEnv.document.createElement("div")
    chatMain.className = "chat-main"
    const msgNode = domEnv.document.createElement("div")
    msgNode.className = "chat-message"
    const msgChild = domEnv.document.createElement("span")
    msgNode.appendChild(msgChild)
    scope.appendChild(chatMain)
    scope.appendChild(msgNode)

    const sidebar = domEnv.document.createElement("aside")
    sidebar.className = "host-sidebar"
    sidebar.setBoundingClientRect({ left: 0, top: 0, width: 220, height: 700 })
    const sidebarInner = domEnv.document.createElement("div")
    sidebarInner.className = "sidebar-drawer-body"
    sidebar.appendChild(sidebarInner)

    domEnv.document.body!.appendChild(scope)
    domEnv.document.body!.appendChild(sidebar)

    const adapter = createAvoidanceAdapter({ usesShadowDOM: false })
    const manager = new PanelAvoidanceManager({
      siteAdapter: adapter,
      getPageWidthConfig: () => ({ enabled: false, value: "80", unit: "%" }),
    })

    const rafSpy = vi.spyOn(domEnv.window, "requestAnimationFrame")

    manager.start()
    vi.advanceTimersByTime(20)
    rafSpy.mockClear()

    domEnv.emitResize(scope, {
      contentRect: { width: 960 },
      borderBoxSize: [{ inlineSize: 1000, blockSize: 800 }],
    })
    expect(rafSpy).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(20)
    rafSpy.mockClear()

    domEnv.emitResize(scope, {
      contentRect: { width: 880 },
      borderBoxSize: [{ inlineSize: 1000, blockSize: 800 }],
    })
    expect(rafSpy).not.toHaveBeenCalled()

    scope.setBoundingClientRect({ left: 80, top: 0, width: 1000, height: 800 })
    domEnv.emitResize(scope, {
      contentRect: { width: 880 },
      borderBoxSize: [{ inlineSize: 1000, blockSize: 800 }],
    })
    expect(rafSpy).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(20)
    rafSpy.mockClear()

    domEnv.emitMutations(sidebarInner, [
      {
        type: "attributes",
        attributeName: "class",
        target: sidebarInner as unknown as Node,
      },
    ])
    expect(rafSpy).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(20)
    rafSpy.mockClear()

    domEnv.emitMutations(msgChild, [
      {
        type: "attributes",
        attributeName: "class",
        target: msgChild as unknown as Node,
      },
    ])
    for (const cls of [
      "gh-inline-bookmark",
      "gh-user-query-markdown",
      "gh-quick-quote-chip-row",
      "gh-assistant-mermaid",
    ]) {
      const injected = domEnv.document.createElement("div")
      injected.className = cls
      domEnv.emitMutations(msgNode, [
        {
          type: "childList",
          target: msgNode as unknown as Node,
          addedNodes: [injected] as unknown as NodeList,
        },
      ])
    }
    expect(rafSpy).not.toHaveBeenCalled()

    manager.stop()
  })

  it("removes and restores avoidance on gh-pass-through sync and fires onAvoidanceApplied only when CSS changes (M9)", async () => {
    const domEnv = createMockDomEnv()
    cleanups.push(domEnv.install())
    const chromeEnv = createMockChromeEnv()
    cleanups.push(chromeEnv.install())

    const { PanelAvoidanceManager } = await import("~core/layout/panel-avoidance")

    const { root } = mountOphelPanel(domEnv)

    const scope = domEnv.document.createElement("div")
    scope.className = "chat-scope"
    scope.setBoundingClientRect({ left: 0, top: 0, width: 1440, height: 800 })
    const main = domEnv.document.createElement("div")
    main.className = "chat-main"
    scope.appendChild(main)
    domEnv.document.body!.appendChild(scope)

    const onAvoidanceApplied = vi.fn()
    const manager = new PanelAvoidanceManager({
      siteAdapter: createAvoidanceAdapter({ usesShadowDOM: false }),
      getPageWidthConfig: () => ({ enabled: false, value: "80", unit: "%" }),
      onAvoidanceApplied,
    })

    manager.start()
    vi.advanceTimersByTime(20)
    expect(onAvoidanceApplied).toHaveBeenCalledTimes(1)
    expect(domEnv.document.getElementById(LAYOUT_STYLE_IDS.PANEL_AVOIDANCE)).not.toBeNull()

    onAvoidanceApplied.mockClear()
    manager.refresh()
    vi.advanceTimersByTime(20)
    expect(onAvoidanceApplied).not.toHaveBeenCalled()

    root.classList.add("gh-pass-through")
    domEnv.window.dispatchEvent({ type: "ophel:panelAvoidanceSync" })
    vi.advanceTimersByTime(20)
    expect(domEnv.document.getElementById(LAYOUT_STYLE_IDS.PANEL_AVOIDANCE)).toBeNull()
    expect(onAvoidanceApplied).toHaveBeenCalledTimes(1)

    onAvoidanceApplied.mockClear()
    root.classList.remove("gh-pass-through")
    domEnv.window.dispatchEvent({ type: "ophel:panelAvoidanceSync" })
    vi.advanceTimersByTime(20)
    expect(domEnv.document.getElementById(LAYOUT_STYLE_IDS.PANEL_AVOIDANCE)).not.toBeNull()
    expect(onAvoidanceApplied).toHaveBeenCalledTimes(1)

    manager.stop()
  })

  it("disconnects shadowRootObservers on narrow viewport early-return and reattaches when returning to wide viewport", async () => {
    const domEnv = createMockDomEnv()
    cleanups.push(domEnv.install())
    const chromeEnv = createMockChromeEnv()
    cleanups.push(chromeEnv.install())

    const { PanelAvoidanceManager } = await import("~core/layout/panel-avoidance")

    mountOphelPanel(domEnv)

    const appHost = domEnv.document.createElement("ucs-app")
    const appShadow = appHost.attachShadow({ mode: "open" })
    const scope = domEnv.document.createElement("div")
    scope.className = "chat-scope"
    scope.setBoundingClientRect({ left: 0, top: 0, width: 1440, height: 800 })
    const chatMain = domEnv.document.createElement("div")
    chatMain.className = "chat-main"
    scope.appendChild(chatMain)
    appShadow.appendChild(scope)
    domEnv.document.body!.appendChild(appHost)

    const manager = new PanelAvoidanceManager({
      siteAdapter: createAvoidanceAdapter({ usesShadowDOM: true }),
      getPageWidthConfig: () => ({ enabled: false, value: "80", unit: "%" }),
    })

    // 1. 宽屏下启动并确认 appShadow 已绑定活跃 observer
    manager.start()
    vi.advanceTimersByTime(30)
    expect(
      domEnv.observers.filter((obs) => !obs.disconnected && obs.target === appShadow),
    ).toHaveLength(1)
    expect(domEnv.document.getElementById(LAYOUT_STYLE_IDS.PANEL_AVOIDANCE)).not.toBeNull()

    // 2. 切窄屏并断开 scope 与 appHost 后 refresh()，确认 shadowRootObservers 全部 disconnect() 无泄漏
    domEnv.window.innerWidth = 500
    domEnv.window.visualViewport.width = 500
    scope.remove()
    appHost.remove()
    manager.refresh()
    vi.advanceTimersByTime(30)

    const leakedShadowObservers = domEnv.observers.filter(
      (obs) => !obs.disconnected && obs.target === appShadow,
    )
    expect(leakedShadowObservers).toHaveLength(0)
    expect(domEnv.document.getElementById(LAYOUT_STYLE_IDS.PANEL_AVOIDANCE)).toBeNull()

    // 3. 恢复宽屏并重新挂载 appHost 与 scope 后 refresh()，确认可重新正常避让并重建 observer
    domEnv.window.innerWidth = 1440
    domEnv.window.visualViewport.width = 1440
    appShadow.appendChild(scope)
    domEnv.document.body!.appendChild(appHost)
    manager.refresh()
    vi.advanceTimersByTime(30)

    expect(
      domEnv.observers.filter((obs) => !obs.disconnected && obs.target === appShadow),
    ).toHaveLength(1)
    expect(domEnv.document.getElementById(LAYOUT_STYLE_IDS.PANEL_AVOIDANCE)).not.toBeNull()

    manager.stop()
  })
})
