import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { OutlineItem } from "~adapters/base"

const installMinimalChromeStorage = () => {
  const storage = new Map<string, unknown>()
  vi.stubGlobal("chrome", {
    runtime: { id: "test-ext", lastError: undefined },
    storage: {
      local: {
        get: (key: string | string[], cb?: (items: Record<string, unknown>) => void) => {
          const keys = Array.isArray(key) ? key : [key]
          const result: Record<string, unknown> = {}
          for (const k of keys) {
            if (storage.has(k)) result[k] = storage.get(k)
          }
          cb?.(result)
          return Promise.resolve(result)
        },
        set: (items: Record<string, unknown>, cb?: () => void) => {
          Object.entries(items).forEach(([k, v]) => storage.set(k, v))
          cb?.()
          return Promise.resolve()
        },
        remove: (key: string | string[], cb?: () => void) => {
          const keys = Array.isArray(key) ? key : [key]
          keys.forEach((k) => storage.delete(k))
          cb?.()
          return Promise.resolve()
        },
      },
      onChanged: {
        addListener: vi.fn(),
        removeListener: vi.fn(),
      },
    },
  })
}

const makeOutlineItem = (text: string, level = 2): OutlineItem => ({
  level,
  text,
  element: null as unknown as Element,
})

describe("bookmarks-store WeakMap index & immutability", () => {
  beforeEach(() => {
    installMinimalChromeStorage()
    vi.stubGlobal("__PLATFORM__", "extension")
    vi.resetModules()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it("maintains O(1) WeakMap indexes across add/update/remove and returns shallow copies", async () => {
    const { useBookmarkStore } = await import("~stores/bookmarks-store")
    const store = useBookmarkStore.getState()
    store.clearAllBookmarks()

    const initialRef = useBookmarkStore.getState().bookmarks
    store.addBookmark("s1", "chatgpt", "cid-1", makeOutlineItem("First"), "sig-1", 100)
    expect(useBookmarkStore.getState().bookmarks).not.toBe(initialRef)

    store.addBookmark("s1", "chatgpt", "cid-1", makeOutlineItem("Second"), "sig-2", 200)
    store.addBookmark("s2", "chatgpt", "cid-1", makeOutlineItem("Other"), "sig-3", 300)

    const current = useBookmarkStore.getState()
    const id1 = current.getBookmarkId("s1", "chatgpt", "sig-1")
    const id2 = current.getBookmarkId("s1", "chatgpt", "sig-2")
    expect(id1).toBeTruthy()
    expect(id2).toBeTruthy()
    expect(current.getBookmarkId("s1", "chatgpt", "missing")).toBeNull()

    const list = current.getBookmarksBySession("s1", "chatgpt")
    expect(list.map((b) => b.signature)).toEqual(["sig-1", "sig-2"])
    list.pop()
    expect(current.getBookmarksBySession("s1", "chatgpt").map((b) => b.signature)).toEqual([
      "sig-1",
      "sig-2",
    ])

    current.updateBookmark(id1!, { title: "First Updated" })
    expect(useBookmarkStore.getState().getBookmarksBySession("s1", "chatgpt")[0].title).toBe(
      "First Updated",
    )

    useBookmarkStore.getState().removeBookmark(id1!)
    expect(useBookmarkStore.getState().getBookmarkId("s1", "chatgpt", "sig-1")).toBeNull()
    expect(useBookmarkStore.getState().getBookmarkId("s1", "chatgpt", "sig-2")).toBe(id2)
  })

  it("preserves array order when merging primary siteInstanceKey and legacySiteId", async () => {
    const { useBookmarkStore } = await import("~stores/bookmarks-store")

    useBookmarkStore.setState({
      bookmarks: [
        {
          id: "b1",
          sessionId: "s1",
          siteId: "legacy-site",
          cid: "c1",
          title: "Legacy 1",
          level: 1,
          signature: "sig-legacy-1",
          scrollTop: 10,
          timestamp: 1,
        },
        {
          id: "b2",
          sessionId: "s1",
          siteId: "site@https://example.com",
          cid: "c1",
          title: "Scoped 1",
          level: 1,
          signature: "sig-scoped-1",
          scrollTop: 20,
          timestamp: 2,
        },
        {
          id: "b3",
          sessionId: "s1",
          siteId: "legacy-site",
          cid: "c1",
          title: "Legacy 2",
          level: 2,
          signature: "sig-legacy-2",
          scrollTop: 30,
          timestamp: 3,
        },
      ],
    })

    const state = useBookmarkStore.getState()
    expect(
      state.getBookmarksBySession("s1", "site@https://example.com", "legacy-site").map((b) => b.id),
    ).toEqual(["b1", "b2", "b3"])
    expect(
      state.getBookmarkId("s1", "site@https://example.com", "sig-legacy-2", "legacy-site"),
    ).toBe("b3")
    expect(state.getBookmarkId("s1", "site@https://example.com", "sig-legacy-2")).toBeNull()
  })
})
