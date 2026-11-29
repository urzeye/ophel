import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { PromptQuoteReference } from "~core/prompt-action-types"
import { createMockDomEnv, type MockDomEnv } from "../../test-utils/mocks"

const makeQuoteReference = (id = "ref-1"): PromptQuoteReference => ({
  id,
  selectedText: "Selected snippet from assistant",
  quoteText: "> Selected snippet from assistant",
  anchor: {
    siteId: "chatgpt",
    sessionId: "sess-1",
    selectedText: "Selected snippet from assistant",
    textSignature: "Selected snippet",
    selectedPrefix: "Selected",
    selectedSuffix: "assistant",
    selectedLength: 31,
    createdAt: 1000,
  },
  createdAt: 1000,
})

describe("quick-quote-marker fast path & DOM cleanup", () => {
  let domEnv: MockDomEnv
  let restoreDom: () => void

  beforeEach(() => {
    domEnv = createMockDomEnv()
    restoreDom = domEnv.install()
    vi.resetModules()
  })

  afterEach(() => {
    restoreDom()
    vi.restoreAllMocks()
  })

  it("skips TreeWalker scan on ordinary messages without markers", async () => {
    const { removeQuickQuoteMarkerNodes } = await import("~core/quick-quote-marker")
    const walkerSpy = vi.spyOn(domEnv.document, "createTreeWalker")

    const messageEl = domEnv.document.createElement("div")
    const p = domEnv.document.createElement("p")
    p.textContent = "Explain how React reconciliation works in plain language."
    messageEl.appendChild(p)

    removeQuickQuoteMarkerNodes(messageEl as unknown as Element)

    expect(walkerSpy).not.toHaveBeenCalled()
    expect(messageEl.textContent).toBe("Explain how React reconciliation works in plain language.")
  })

  it("round-trips appendQuickQuoteMarker, extractQuickQuoteMarkerEntriesFromElement, and stripQuickQuoteMarkers", async () => {
    const {
      appendQuickQuoteMarker,
      extractQuickQuoteMarkerEntriesFromElement,
      removeQuickQuoteMarkerNodes,
      stripQuickQuoteMarkers,
    } = await import("~core/quick-quote-marker")

    const ref = makeQuoteReference("ref-roundtrip")
    const marked = appendQuickQuoteMarker("Hello world", ref)
    expect(marked).not.toBe("Hello world")
    expect(stripQuickQuoteMarkers(marked)).toBe("Hello world")

    // 模拟渲染后的文本残留形态
    const container = domEnv.document.createElement("div")
    const p = domEnv.document.createElement("p")
    p.appendChild(domEnv.document.createTextNode(marked))
    container.appendChild(p)

    const entries = extractQuickQuoteMarkerEntriesFromElement(container as unknown as Element)
    expect(entries).toHaveLength(1)
    expect(entries[0].id).toBe("ref-roundtrip")
    expect(entries[0].label).toBe("Selected snippet from assistant")

    const walkerSpy = vi.spyOn(domEnv.document, "createTreeWalker")
    removeQuickQuoteMarkerNodes(container as unknown as Element)

    expect(walkerSpy).toHaveBeenCalledTimes(1)
    expect(container.textContent.trim()).toBe("Hello world")
  })

  it("removes rendered marker anchors and surrounding fragment text while preserving chip UI nodes", async () => {
    const {
      appendQuickQuoteMarker,
      extractQuickQuoteMarkerEntriesFromElement,
      removeQuickQuoteMarkerNodes,
    } = await import("~core/quick-quote-marker")

    const ref = makeQuoteReference("ref-anchor")
    const marked = appendQuickQuoteMarker("User question", ref)
    const encodedMatch = marked.match(/ophel-quick-quote:([A-Za-z0-9_-]+)/)
    expect(encodedMatch).not.toBeNull()

    const container = domEnv.document.createElement("div")
    const bodyP = domEnv.document.createElement("p")
    bodyP.appendChild(domEnv.document.createTextNode("User question [\u2063]("))

    const anchor = domEnv.document.createElement("a")
    anchor.href = "#ophel-quick-quote"
    anchor.title = `ophel-quick-quote:${encodedMatch![1]}`
    anchor.textContent = "\u2063"
    bodyP.appendChild(anchor)
    bodyP.appendChild(domEnv.document.createTextNode(`"ophel-quick-quote:${encodedMatch![1]}")`))
    container.appendChild(bodyP)

    // 芯片 UI 容器内的文本节点应被 TreeWalker 过滤掉，保持不变
    const chipRow = domEnv.document.createElement("div")
    chipRow.className = "gh-quick-quote-chip-row"
    chipRow.appendChild(domEnv.document.createTextNode("Quoted chip \u2063"))
    container.appendChild(chipRow)

    const extracted = extractQuickQuoteMarkerEntriesFromElement(container as unknown as Element)
    expect(extracted.map((e) => e.id)).toEqual(["ref-anchor"])

    removeQuickQuoteMarkerNodes(container as unknown as Element)

    expect(bodyP.querySelector("a")).toBeNull()
    expect(bodyP.textContent.trim()).toBe("User question")
    expect(chipRow.textContent).toBe("Quoted chip \u2063")
  })
})
