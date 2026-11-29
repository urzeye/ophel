import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { OutlineItem, OutlineSource, SiteAdapter } from "~adapters/base"
import { DEFAULT_SETTINGS } from "~constants/default-settings"
import { EVENT_MONITOR_COMPLETE } from "~utils/messaging"
import {
  createMockChromeEnv,
  createMockDomEnv,
  createMockGmEnv,
  type MockChromeEnv,
  type MockDomEnv,
  type MockElement,
  type MockGmEnv,
} from "../../test-utils/mocks"

function createDynamicSourceAdapter(options: {
  rootEl: MockElement
  convItemsRef: { current: OutlineItem[] }
  docItemsRef: { current: OutlineItem[] }
  extraItemsBySource?: Record<string, { current: OutlineItem[] }>
  sourcesRef: { current: OutlineSource[] }
  landingRef: { current: boolean }
  isGeneratingRef: { current: boolean }
}): SiteAdapter {
  const {
    rootEl,
    convItemsRef,
    docItemsRef,
    extraItemsBySource,
    sourcesRef,
    landingRef,
    isGeneratingRef,
  } = options
  const stub = {
    getSiteId: () => "gemini",
    getSiteInstanceKey: () => "gemini",
    canClaimLegacySiteData: () => false,
    getCurrentCid: () => "",
    getSessionId: () => "session-inline",
    getObserveTarget: () => rootEl as unknown as HTMLElement,
    getUserQuerySelector: () => ".user-query",
    getChatContentSelectors: () => [".markdown"],
    getOutlineScrollContainer: () => rootEl as unknown as HTMLElement,
    getOutlineSources: () => sourcesRef.current,
    getOutlineContentId: (sourceId: string) => sourceId,
    getOutlineNavigationContext: () => null,
    supportsDynamicOutlineSources: () => true,
    getOutlineSourcesSignature: () =>
      sourcesRef.current.map((s) => `${s.id}:${s.available}`).join("|"),
    usesPeriodicOutlineRefreshFallback: () => false,
    supportsOutlineBookmarks: () => true,
    usesShadowDOM: () => false,
    isNewConversationLanding: () => landingRef.current,
    isGenerating: () => isGeneratingRef.current,
    getInlineBookmarkItems: () => convItemsRef.current.map((item) => ({ ...item })),
    extractOutlineForSource: (sourceId: string) => {
      if (sourceId === "conversation") {
        return convItemsRef.current.map((item) => ({ ...item }))
      }
      if (sourceId === "doc-canvas") {
        return docItemsRef.current.map((item) => ({ ...item }))
      }
      const extraRef = extraItemsBySource?.[sourceId]
      if (extraRef) {
        return extraRef.current.map((item) => ({ ...item }))
      }
      return []
    },
    extractUserQueryText: () => "",
    findElementByHeading: () => null,
    findUserQueryElement: () => null,
    resolveOutlineTarget: () => null,
    scrollToOutlineSourceTarget: () => {},
    prepareProgrammaticScroll: () => {},
    findActiveOutlineItemId: () => null,
  }
  return stub as unknown as SiteAdapter
}

describe("InlineBookmarkManager decoupling, stale cleanup & sibling tracking (H3, H4)", () => {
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
    vi.stubGlobal("__PLATFORM__", "userscript")
    vi.resetModules()
  })

  afterEach(() => {
    restoreGm?.()
    restoreChrome?.()
    restoreDom?.()
    vi.unstubAllGlobals()
    vi.useRealTimers()
    vi.resetModules()
    vi.restoreAllMocks()
  })

  it("injects dynamic document stars regardless of outlineManager active state and reconciles stale/closed stars (H4)", async () => {
    const { OutlineManager } = await import("~core/outline-manager")
    const { InlineBookmarkManager } = await import("~core/inline-bookmark-manager")
    const rootEl = domEnv.document.createElement("div")
    domEnv.document.body!.appendChild(rootEl)

    const convHeading = domEnv.document.createElement("h2")
    convHeading.textContent = "Conversation Heading"
    rootEl.appendChild(convHeading)

    const docHeading = domEnv.document.createElement("h2")
    docHeading.textContent = "Canvas Doc Heading"
    rootEl.appendChild(docHeading)

    const convItemsRef = {
      current: [
        { level: 2, text: "Conversation Heading", element: convHeading as unknown as Element },
      ],
    }
    const docItemsRef = {
      current: [
        { level: 2, text: "Canvas Doc Heading", element: docHeading as unknown as Element },
      ],
    }
    const sourcesRef = {
      current: [
        { id: "conversation", kind: "conversation" as const, label: "对话", available: true },
        { id: "doc-canvas", kind: "document" as const, label: "Canvas", available: true },
      ],
    }
    const landingRef = { current: false }
    const isGeneratingRef = { current: false }

    const adapter = createDynamicSourceAdapter({
      rootEl,
      convItemsRef,
      docItemsRef,
      sourcesRef,
      landingRef,
      isGeneratingRef,
    })

    const outlineManager = new OutlineManager(adapter, {
      ...DEFAULT_SETTINGS.features.outline,
      enabled: true,
      autoUpdate: false,
    })
    // 大纲处于激活状态且 activeSourceId === "conversation"
    outlineManager.setActive(true)
    expect(outlineManager.getIsActive()).toBe(true)

    const bookmarkManager = new InlineBookmarkManager(outlineManager, adapter, "always")

    // 1. 即使大纲激活且处于对话源，同屏动态文档区依然注入星标
    expect(convHeading.querySelector(".gh-inline-bookmark")).not.toBeNull()
    expect(docHeading.querySelector(".gh-inline-bookmark")).not.toBeNull()
    expect(docHeading.hasAttribute("data-gh-inline-bookmark")).toBe(true)

    // 2. 大纲局部订阅刷新（仅推送对话源 flatItems），绝不能误删动态文档源的星标
    outlineManager.refresh(undefined, true)
    expect(convHeading.querySelector(".gh-inline-bookmark")).not.toBeNull()
    expect(docHeading.querySelector(".gh-inline-bookmark")).not.toBeNull()

    // 3. 动态文档源关闭（available: false）后全量扫描：彻底清理其旧图标与属性，保留对话源图标
    sourcesRef.current = [
      { id: "conversation", kind: "conversation", label: "对话", available: true },
      { id: "doc-canvas", kind: "document", label: "Canvas", available: false },
    ]
    bookmarkManager.injectBookmarkIcons({ includeAdapterScan: true })
    expect(convHeading.querySelector(".gh-inline-bookmark")).not.toBeNull()
    expect(docHeading.querySelector(".gh-inline-bookmark")).toBeNull()
    expect(docHeading.hasAttribute("data-gh-inline-bookmark")).toBe(false)

    // 4. 切换到新对话落地页（候选完全为空）：彻底清除所有残留图标与属性
    landingRef.current = true
    bookmarkManager.injectBookmarkIcons({ includeAdapterScan: true })
    expect(convHeading.querySelector(".gh-inline-bookmark")).toBeNull()
    expect(convHeading.hasAttribute("data-gh-inline-bookmark")).toBe(false)
    expect(domEnv.document.querySelectorAll(".gh-inline-bookmark")).toHaveLength(0)

    bookmarkManager.cleanup()
    outlineManager.destroy()
  })

  it("tracks streaming nextElementSibling insertion and characterData changes for id-less headings without OutlineManager fallback (H3)", async () => {
    const { OutlineManager } = await import("~core/outline-manager")
    const { InlineBookmarkManager } = await import("~core/inline-bookmark-manager")
    const rootEl = domEnv.document.createElement("div")
    domEnv.document.body!.appendChild(rootEl)

    const article = domEnv.document.createElement("div")
    const heading = domEnv.document.createElement("h2")
    heading.textContent = "Streaming Heading"
    article.appendChild(heading)
    rootEl.appendChild(article)

    const convItemsRef = {
      current: [{ level: 2, text: "Streaming Heading", element: heading as unknown as Element }],
    }
    const docItemsRef = { current: [] }
    const sourcesRef = {
      current: [
        { id: "conversation", kind: "conversation" as const, label: "对话", available: true },
      ],
    }
    const landingRef = { current: false }
    const isGeneratingRef = { current: true }

    const adapter = createDynamicSourceAdapter({
      rootEl,
      convItemsRef,
      docItemsRef,
      sourcesRef,
      landingRef,
      isGeneratingRef,
    })

    const outlineManager = new OutlineManager(adapter, {
      ...DEFAULT_SETTINGS.features.outline,
      enabled: true,
      autoUpdate: false,
    })
    // 大纲面板保持折叠（!getIsActive()）
    expect(outlineManager.getIsActive()).toBe(false)

    const bookmarkManager = new InlineBookmarkManager(outlineManager, adapter, "always")
    const icon = heading.querySelector(".gh-inline-bookmark")
    expect(icon).not.toBeNull()
    expect(icon?.dataset.signature).toBe("Streaming Heading::")

    // 1. 生成中紧随标题后新插入第一个 <p> 兄弟节点（此时文本仅前缀）
    const siblingP = domEnv.document.createElement("p")
    const textNode = domEnv.document.createTextNode("Init")
    siblingP.appendChild(textNode)
    article.appendChild(siblingP)

    domEnv.emitMutations(article, [
      {
        type: "childList",
        target: article as unknown as Node,
        addedNodes: [siblingP as unknown as Node] as unknown as NodeList,
      },
    ])

    vi.advanceTimersByTime(500)
    expect(icon?.dataset.signature).toBe("Streaming Heading::Init")

    // 2. 随后在该兄弟 <p> 内部发生纯 characterData 流式增长至超过 50 字
    const fullBody = "A123456789B123456789C123456789D123456789E123456789ExtraTail"
    textNode.data = fullBody
    domEnv.emitMutations(textNode, [
      {
        type: "characterData",
        target: textNode as unknown as Node,
      },
    ])

    // 触发生成结束信号收口（无需等待 1200ms 或依赖 OutlineManager）
    isGeneratingRef.current = false
    domEnv.window.postMessage({ type: EVENT_MONITOR_COMPLETE })
    vi.advanceTimersByTime(150)

    expect(icon?.dataset.signature).toBe(`Streaming Heading::${fullBody.substring(0, 50)}`)

    bookmarkManager.cleanup()
    outlineManager.destroy()
  })

  it("cleans up closed dynamic source stars via OutlineManager.sourceObserver while preserving conversation and other active dynamic sources (H4)", async () => {
    const { OutlineManager } = await import("~core/outline-manager")
    const { InlineBookmarkManager } = await import("~core/inline-bookmark-manager")
    const rootEl = domEnv.document.createElement("div")
    domEnv.document.body!.appendChild(rootEl)

    const convHeading = domEnv.document.createElement("h2")
    convHeading.textContent = "Conversation Heading"
    rootEl.appendChild(convHeading)

    const artifactHeading = domEnv.document.createElement("h2")
    artifactHeading.textContent = "Artifact Heading"
    rootEl.appendChild(artifactHeading)

    const notesHeading = domEnv.document.createElement("h2")
    notesHeading.textContent = "Notes Heading"
    rootEl.appendChild(notesHeading)

    const convItemsRef = {
      current: [
        { level: 2, text: "Conversation Heading", element: convHeading as unknown as Element },
      ],
    }
    const docItemsRef = { current: [] as OutlineItem[] }
    const artifactItemsRef = {
      current: [
        { level: 2, text: "Artifact Heading", element: artifactHeading as unknown as Element },
      ],
    }
    const notesItemsRef = {
      current: [{ level: 2, text: "Notes Heading", element: notesHeading as unknown as Element }],
    }
    const sourcesRef = {
      current: [
        { id: "conversation", kind: "conversation" as const, label: "对话", available: true },
        { id: "artifact", kind: "document" as const, label: "Artifact", available: true },
        { id: "notes", kind: "document" as const, label: "Notes", available: true },
      ],
    }
    const landingRef = { current: false }
    const isGeneratingRef = { current: false }

    const adapter = createDynamicSourceAdapter({
      rootEl,
      convItemsRef,
      docItemsRef,
      extraItemsBySource: {
        artifact: artifactItemsRef,
        notes: notesItemsRef,
      },
      sourcesRef,
      landingRef,
      isGeneratingRef,
    })

    const outlineManager = new OutlineManager(adapter, {
      ...DEFAULT_SETTINGS.features.outline,
      enabled: true,
      autoUpdate: false,
    })
    outlineManager.setActive(true)
    expect(outlineManager.getActiveSourceId()).toBe("conversation")

    const bookmarkManager = new InlineBookmarkManager(outlineManager, adapter, "always")
    expect(convHeading.querySelector(".gh-inline-bookmark")).not.toBeNull()
    expect(artifactHeading.querySelector(".gh-inline-bookmark")).not.toBeNull()
    expect(notesHeading.querySelector(".gh-inline-bookmark")).not.toBeNull()

    // 关闭 artifact（保持 conversation 与 notes 可用），仅通过真实 OutlineManager.sourceObserver 路径通知
    sourcesRef.current = [
      { id: "conversation", kind: "conversation", label: "对话", available: true },
      { id: "artifact", kind: "document", label: "Artifact", available: false },
      { id: "notes", kind: "document", label: "Notes", available: true },
    ]
    const unrelatedContainer = domEnv.document.createElement("div")
    domEnv.document.body!.appendChild(unrelatedContainer)
    domEnv.emitMutations(domEnv.document.body!, [
      {
        type: "childList",
        target: domEnv.document.body! as unknown as Node,
        addedNodes: [unrelatedContainer as unknown as Node] as unknown as NodeList,
      },
    ])

    // sourceObserver 防抖 500ms + refresh 防抖 300ms
    vi.advanceTimersByTime(900)

    expect(artifactHeading.querySelector(".gh-inline-bookmark")).toBeNull()
    expect(artifactHeading.hasAttribute("data-gh-inline-bookmark")).toBe(false)
    expect(convHeading.querySelector(".gh-inline-bookmark")).not.toBeNull()
    expect(convHeading.hasAttribute("data-gh-inline-bookmark")).toBe(true)
    expect(notesHeading.querySelector(".gh-inline-bookmark")).not.toBeNull()
    expect(notesHeading.hasAttribute("data-gh-inline-bookmark")).toBe(true)

    bookmarkManager.cleanup()
    outlineManager.destroy()
  })

  it("cleans up all stars and attributes via OutlineManager.handleUrlChange() when switching to landing page and handles removedNodes mutations (H4)", async () => {
    const { OutlineManager } = await import("~core/outline-manager")
    const { InlineBookmarkManager } = await import("~core/inline-bookmark-manager")
    const rootEl = domEnv.document.createElement("div")
    domEnv.document.body!.appendChild(rootEl)

    const convHeading = domEnv.document.createElement("h2")
    convHeading.textContent = "Conversation Heading"
    rootEl.appendChild(convHeading)

    const artifactPanel = domEnv.document.createElement("div")
    const artifactHeading = domEnv.document.createElement("h2")
    artifactHeading.textContent = "Artifact Heading"
    artifactPanel.appendChild(artifactHeading)
    rootEl.appendChild(artifactPanel)

    const convItemsRef = {
      current: [
        { level: 2, text: "Conversation Heading", element: convHeading as unknown as Element },
      ],
    }
    const docItemsRef = { current: [] as OutlineItem[] }
    const artifactItemsRef = {
      current: [
        { level: 2, text: "Artifact Heading", element: artifactHeading as unknown as Element },
      ],
    }
    const sourcesRef = {
      current: [
        { id: "conversation", kind: "conversation" as const, label: "对话", available: true },
        { id: "artifact", kind: "document" as const, label: "Artifact", available: true },
      ],
    }
    const landingRef = { current: false }
    const isGeneratingRef = { current: false }

    const adapter = createDynamicSourceAdapter({
      rootEl,
      convItemsRef,
      docItemsRef,
      extraItemsBySource: { artifact: artifactItemsRef },
      sourcesRef,
      landingRef,
      isGeneratingRef,
    })

    const outlineManager = new OutlineManager(adapter, {
      ...DEFAULT_SETTINGS.features.outline,
      enabled: true,
      autoUpdate: false,
    })
    outlineManager.setActive(true)

    const bookmarkManager = new InlineBookmarkManager(outlineManager, adapter, "always")
    expect(domEnv.document.querySelectorAll(".gh-inline-bookmark")).toHaveLength(2)

    // 先验证动态面板从 DOM 卸载（removedNodes）可触发全量清理
    sourcesRef.current = [
      { id: "conversation", kind: "conversation", label: "对话", available: true },
      { id: "artifact", kind: "document", label: "Artifact", available: false },
    ]
    artifactPanel.remove()
    domEnv.emitMutations(rootEl, [
      {
        type: "childList",
        target: rootEl as unknown as Node,
        removedNodes: [artifactPanel as unknown as Node] as unknown as NodeList,
      },
    ])
    vi.advanceTimersByTime(150)
    expect(domEnv.document.querySelectorAll(".gh-inline-bookmark")).toHaveLength(1)
    expect(convHeading.querySelector(".gh-inline-bookmark")).not.toBeNull()

    // 再切回多源激活态，经真实 OutlineManager.handleUrlChange() 切至新对话落地页
    rootEl.appendChild(artifactPanel)
    sourcesRef.current = [
      { id: "conversation", kind: "conversation", label: "对话", available: true },
      { id: "artifact", kind: "document", label: "Artifact", available: true },
    ]
    domEnv.emitMutations(rootEl, [
      {
        type: "childList",
        target: rootEl as unknown as Node,
        addedNodes: [artifactPanel as unknown as Node] as unknown as NodeList,
      },
    ])
    vi.advanceTimersByTime(150)
    expect(domEnv.document.querySelectorAll(".gh-inline-bookmark")).toHaveLength(2)

    // 路由切至新对话落地页（不手动调 injectBookmarkIcons）
    landingRef.current = true
    sourcesRef.current = [
      { id: "conversation", kind: "conversation", label: "对话", available: true },
      { id: "artifact", kind: "document", label: "Artifact", available: false },
    ]
    outlineManager.handleUrlChange()

    expect(domEnv.document.querySelectorAll(".gh-inline-bookmark")).toHaveLength(0)
    expect(domEnv.document.querySelectorAll("[data-gh-inline-bookmark]")).toHaveLength(0)

    bookmarkManager.cleanup()
    outlineManager.destroy()
  })
})
