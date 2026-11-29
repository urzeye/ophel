import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { SiteAdapter } from "~adapters/base"
import {
  createMockChromeEnv,
  createMockDomEnv,
  createMockGmEnv,
  type MockChromeEnv,
  type MockDomEnv,
  type MockGmEnv,
} from "../../test-utils/mocks"

describe("OutlineTab scroll sync observer & QuickQuoteActions state/shadow handling (H5, M5)", () => {
  let domEnv: MockDomEnv
  let chromeEnv: MockChromeEnv
  let gmEnv: MockGmEnv
  let restoreDom: () => void
  let restoreChrome: () => void
  let restoreGm: () => void

  beforeEach(() => {
    vi.useFakeTimers()
    domEnv = createMockDomEnv({ withBody: true })
    chromeEnv = createMockChromeEnv()
    gmEnv = createMockGmEnv()
    restoreDom = domEnv.install()
    restoreChrome = chromeEnv.install()
    restoreGm = gmEnv.install()
    vi.stubGlobal("__PLATFORM__", "extension")
    vi.resetModules()
  })

  afterEach(() => {
    restoreGm?.()
    restoreChrome?.()
    restoreDom?.()
    vi.unstubAllGlobals()
    vi.useRealTimers()
    vi.doUnmock("react")
    vi.resetModules()
    vi.restoreAllMocks()
  })

  it("enables characterData observation with 300ms/120ms foreground throttling and marks stale when hidden/collapsed (H5)", async () => {
    const {
      OUTLINE_SCROLL_SYNC_GENERATING_DELAY_MS,
      OUTLINE_SCROLL_SYNC_IDLE_DELAY_MS,
      createOutlineScrollSyncObserver,
    } = await import("~components/OutlineTab")
    const root = domEnv.document.createElement("div")
    const textNode = domEnv.document.createTextNode("initial")
    root.appendChild(textNode)
    domEnv.document.body!.appendChild(root)

    let panelVisible = true
    let generating = true
    const markScrollPositionsStale = vi.fn()
    const onSync = vi.fn()

    const handle = createOutlineScrollSyncObserver(root as unknown as Node, {
      isPanelVisible: () => panelVisible,
      isSiteGenerating: () => generating,
      markScrollPositionsStale,
      onSync,
    })

    // 1. 确认已启用 { childList: true, subtree: true, characterData: true }
    const observerEntry = domEnv.observers.find((o) => o.target === root)
    expect(observerEntry?.options).toEqual({
      childList: true,
      subtree: true,
      characterData: true,
    })

    // 2. 生成中发生纯文本 characterData 撑高：节流延迟 300ms
    textNode.data = "expanded streaming text"
    domEnv.emitMutations(textNode, [{ type: "characterData", target: textNode as unknown as Node }])
    vi.advanceTimersByTime(OUTLINE_SCROLL_SYNC_GENERATING_DELAY_MS - 1)
    expect(onSync).toHaveBeenCalledTimes(0)
    vi.advanceTimersByTime(1)
    expect(markScrollPositionsStale).toHaveBeenCalledTimes(1)
    expect(onSync).toHaveBeenCalledTimes(1)

    // 3. 空闲态发生变更：节流延迟 120ms
    generating = false
    domEnv.emitMutations(textNode, [{ type: "characterData", target: textNode as unknown as Node }])
    vi.advanceTimersByTime(OUTLINE_SCROLL_SYNC_IDLE_DELAY_MS - 1)
    expect(onSync).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(1)
    expect(onSync).toHaveBeenCalledTimes(2)

    // 4. 面板折叠时发生 characterData：仅标脏，不调度同步重排
    panelVisible = false
    domEnv.emitMutations(textNode, [{ type: "characterData", target: textNode as unknown as Node }])
    vi.advanceTimersByTime(500)
    expect(markScrollPositionsStale).toHaveBeenCalledTimes(3)
    expect(onSync).toHaveBeenCalledTimes(2)

    // 5. 忽略 .gh-inline-bookmark 自身变更
    panelVisible = true
    const star = domEnv.document.createElement("span")
    star.className = "gh-inline-bookmark"
    root.appendChild(star)
    domEnv.emitMutations(star, [{ type: "childList", target: star as unknown as Node }])
    vi.advanceTimersByTime(500)
    expect(onSync).toHaveBeenCalledTimes(2)

    handle.disconnect()
  })

  it("invalidates plainMessageSnapshots during debounce wait for characterData and non-anchor childList mutations (M5)", async () => {
    const { invalidateQuickQuoteSnapshotsForMutations } = await import(
      "~components/QuickQuoteActions"
    )
    const queryEl = domEnv.document.createElement("div")
    queryEl.className = "user-query"
    const textNode = domEnv.document.createTextNode("first text")
    queryEl.appendChild(textNode)
    domEnv.document.body!.appendChild(queryEl)

    const snapshots = new WeakMap<HTMLElement, string>()
    snapshots.set(queryEl as unknown as HTMLElement, "first text")

    // 1. 等待期内纯文本 characterData 变更必须使快照失效
    textNode.data = "updated text"
    invalidateQuickQuoteSnapshotsForMutations(
      [
        {
          type: "characterData",
          target: textNode as unknown as Node,
          addedNodes: [] as unknown as NodeList,
          removedNodes: [] as unknown as NodeList,
        } as MutationRecord,
      ],
      ".user-query",
      snapshots,
    )
    expect(snapshots.has(queryEl as unknown as HTMLElement)).toBe(false)

    // 2. 等待期内非 <a> 的 childList 变更同样必须使快照失效
    snapshots.set(queryEl as unknown as HTMLElement, "updated text")
    const span = domEnv.document.createElement("span")
    span.textContent = "inline edit"
    queryEl.appendChild(span)
    invalidateQuickQuoteSnapshotsForMutations(
      [
        {
          type: "childList",
          target: queryEl as unknown as Node,
          addedNodes: [span as unknown as Node] as unknown as NodeList,
          removedNodes: [] as unknown as NodeList,
        } as MutationRecord,
      ],
      ".user-query",
      snapshots,
    )
    expect(snapshots.has(queryEl as unknown as HTMLElement)).toBe(false)
  })

  it("observes existing and dynamically added ShadowRoots for QuickQuote and disconnects all on cleanup (M5)", async () => {
    const { observeQuickQuoteTargetRoots } = await import("~components/QuickQuoteActions")
    const container = domEnv.document.createElement("div")
    domEnv.document.body!.appendChild(container)

    const existingHost = domEnv.document.createElement("ucs-conversation")
    const existingShadow = existingHost.attachShadow({ mode: "open" })
    container.appendChild(existingHost)

    // Ophel 自身面板 ShadowRoot 应被跳过
    const ophelPanel = domEnv.document.createElement("plasmo-csui")
    ophelPanel.attachShadow({ mode: "open" })
    container.appendChild(ophelPanel)

    const onMutations = vi.fn()
    const disconnect = observeQuickQuoteTargetRoots(
      container as unknown as Node,
      true,
      { childList: true, subtree: true, characterData: true, attributes: true },
      onMutations,
    )

    // 已为 container 与 existingShadow 挂载观察器，且跳过 plasmo-csui
    expect(domEnv.observers.some((o) => o.target === container && !o.disconnected)).toBe(true)
    expect(domEnv.observers.some((o) => o.target === existingShadow && !o.disconnected)).toBe(true)
    expect(domEnv.observers.some((o) => o.target === ophelPanel.shadowRoot)).toBe(false)

    // 动态新增嵌套 ShadowRoot 后，emitMutations 触发外层 observer 自动补挂内层 shadowRoot 观察器
    const dynamicHost = domEnv.document.createElement("ucs-fast-markdown")
    const dynamicShadow = dynamicHost.attachShadow({ mode: "open" })
    existingShadow.appendChild(dynamicHost)
    domEnv.emitMutations(existingShadow, [
      {
        type: "childList",
        target: existingShadow as unknown as Node,
        addedNodes: [dynamicHost as unknown as Node] as unknown as NodeList,
      },
    ])
    expect(domEnv.observers.some((o) => o.target === dynamicShadow && !o.disconnected)).toBe(true)

    // 卸载时全部 disconnect
    disconnect()
    expect(domEnv.observers.every((o) => o.disconnected)).toBe(true)
  })

  it("clears quoteReferenceRegistry and renderedSessionId on resetRenderedState when toggled off and back on (M5)", async () => {
    const refs: Array<{ current: unknown }> = []
    const cleanups: Array<() => void> = []

    let enabledState = true
    const sessionRef = { current: "session-a" }

    const { appendQuickQuoteMarker } = await import("~core/quick-quote-marker")
    const queryEl = domEnv.document.createElement("div")
    queryEl.className = "user-query"
    const p = domEnv.document.createElement("p")
    p.appendChild(
      domEnv.document.createTextNode(
        appendQuickQuoteMarker("Question body", {
          id: "ref-1",
          selectedText: "Quoted snippet",
          quoteText: "> Quoted snippet",
          anchor: {
            siteId: "chatgpt",
            sessionId: "session-a",
            selectedText: "Quoted snippet",
            textSignature: "Quoted snippet",
            selectedPrefix: "Quoted",
            selectedSuffix: "snippet",
            selectedLength: 14,
            createdAt: 1000,
          },
          createdAt: 1000,
        }),
      ),
    )
    queryEl.appendChild(p)
    domEnv.document.body!.appendChild(queryEl)

    const adapterStub = {
      getSiteId: () => "chatgpt",
      getSessionId: () => sessionRef.current,
      getQuickQuoteSupportMode: () => "enabled",
      getResponseContainerSelector: () => "",
      getObserveTarget: () => domEnv.document.body,
      getUserQuerySelector: () => ".user-query",
      getQuickQuoteChipHost: () => null,
      usesShadowDOM: () => false,
      extractUserQueryText: (el: Element) => el.textContent || "",
    } as unknown as SiteAdapter

    const mockReact = {
      default: { createElement: () => null },
      useCallback: <T extends (...args: never[]) => unknown>(fn: T) => fn,
      useMemo: <T>(fn: () => T) => fn(),
      useState: <T>(init: T) => [init, () => {}],
      useRef: <T>(init: T) => {
        const ref = { current: init }
        refs.push(ref)
        return ref
      },
      useEffect: (effect: () => void | (() => void)) => {
        const cleanup = effect()
        if (typeof cleanup === "function") cleanups.push(cleanup)
      },
    }

    vi.doMock("react", () => mockReact)

    const { QuickQuoteRenderer } = await import("~components/QuickQuoteActions")
    QuickQuoteRenderer({ adapter: adapterStub, enabled: enabledState })

    // 找到 renderedSessionIdRef 和 quoteReferenceRegistryRef（refs 中值为 "session-a" 和 Map）
    const sessionIdRefObj = refs.find((r) => r.current === "session-a")
    const registryRefObj = refs.find((r) => r.current instanceof Map) as
      | { current: Map<string, unknown> }
      | undefined

    expect(sessionIdRefObj?.current).toBe("session-a")
    expect(registryRefObj?.current.size).toBe(1)

    const originalRefs = [...refs]
    // 关闭 QuickQuote 触发 resetRenderedState()
    cleanups.forEach((fn) => fn())
    cleanups.length = 0
    enabledState = false

    // 模拟同一组件生命周期内 disabled 分支执行（按固定 Hook 索引复用 ref 槽位）
    let refCursor = 0
    vi.doUnmock("react")
    vi.doMock("react", () => ({
      default: { createElement: () => null },
      useCallback: <T extends (...args: never[]) => unknown>(fn: T) => fn,
      useMemo: <T>(fn: () => T) => fn(),
      useState: <T>(init: T) => [init, () => {}],
      useRef: <T>(init: T) => {
        const slot = originalRefs[refCursor++] ?? { current: init }
        return slot
      },
      useEffect: (effect: () => void | (() => void)) => {
        const cleanup = effect()
        if (typeof cleanup === "function") cleanups.push(cleanup)
      },
    }))

    vi.resetModules()
    const { QuickQuoteRenderer: QuickQuoteRendererReloaded } = await import(
      "~components/QuickQuoteActions"
    )
    QuickQuoteRendererReloaded({ adapter: adapterStub, enabled: enabledState })

    // resetRenderedState 必须已将 sessionId 置 null 且 registry 清空
    expect(sessionIdRefObj?.current).toBeNull()
    expect(registryRefObj?.current.size).toBe(0)

    cleanups.forEach((fn) => fn())
  })
})
