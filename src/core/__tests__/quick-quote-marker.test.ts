import { afterEach, describe, expect, it, vi } from "vitest"

import type { PromptQuoteReference } from "~core/prompt-action-types"
import {
  appendQuickQuoteMarker,
  extractQuickQuoteMarkerEntriesFromElement,
  removeQuickQuoteMarkerNodes,
  stripQuickQuoteMarkers,
} from "~core/quick-quote-marker"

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

describe("quick-quote-marker fast path & round-trip", () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it("round-trips appendQuickQuoteMarker and stripQuickQuoteMarkers", () => {
    const marked = appendQuickQuoteMarker("Hello world", makeQuoteReference("ref-rt"))
    expect(marked).not.toBe("Hello world")
    expect(stripQuickQuoteMarkers(marked)).toBe("Hello world")
  })

  it("skips TreeWalker scan on ordinary messages without markers or marker anchors", () => {
    const createTreeWalker = vi.fn()
    vi.stubGlobal("document", { createTreeWalker })

    const plainEl = {
      textContent: "Plain user message without any quote marker.",
      querySelectorAll: () => [],
    } as unknown as Element

    removeQuickQuoteMarkerNodes(plainEl)
    expect(createTreeWalker).not.toHaveBeenCalled()
  })

  it("extracts marker entries from both text content and rendered anchors", () => {
    const ref = makeQuoteReference("ref-extract")
    const marked = appendQuickQuoteMarker("Question", ref)
    const encodedMatch = marked.match(/ophel-quick-quote:([A-Za-z0-9_-]+)/)
    expect(encodedMatch).not.toBeNull()

    const textOnlyEl = {
      textContent: marked,
      querySelectorAll: () => [],
    } as unknown as Element
    const fromText = extractQuickQuoteMarkerEntriesFromElement(textOnlyEl)
    expect(fromText).toHaveLength(1)
    expect(fromText[0].id).toBe("ref-extract")

    const anchorEl = {
      textContent: "Question",
      querySelectorAll: () => [
        {
          href: "#ophel-quick-quote",
          title: `ophel-quick-quote:${encodedMatch![1]}`,
          getAttribute: (name: string) =>
            name === "href"
              ? "#ophel-quick-quote"
              : name === "title"
                ? `ophel-quick-quote:${encodedMatch![1]}`
                : null,
        },
      ],
    } as unknown as Element
    const fromAnchor = extractQuickQuoteMarkerEntriesFromElement(anchorEl)
    expect(fromAnchor.map((entry) => entry.id)).toEqual(["ref-extract"])
  })
})
