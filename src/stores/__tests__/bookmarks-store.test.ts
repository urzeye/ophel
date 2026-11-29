import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { OutlineItem } from "~adapters/base"
import { createMockChromeEnv, type MockChromeEnv } from "../../test-utils/mocks"

describe("bookmarks-store WeakMap index & immutability", () => {
  let chromeEnv: MockChromeEnv
  let restoreChrome: () => void

  beforeEach(() => {
    chromeEnv = createMockChromeEnv()
    restoreChrome = chromeEnv.install()
    vi.stubGlobal("__PLATFORM__", "extension")
    vi.resetModules()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    restoreChrome()
  })

  const makeOutlineItem = (text: string, level = 2): OutlineItem => ({
    level,
    text,
    element: null as unknown as Element,
  })

  it("looks up getBookmarkId and getBookmarksBySession via WeakMap indexes and stays consistent across mutations", async () => {
    const { useBookmarkStore } = await import("~stores/bookmarks-store")
    const store = useBookmarkStore.getState()

    store.clearAllBookmarks()
    const beforeAddRef = useBookmarkStore.getState().bookmarks

    store.addBookmark("s1", "chatgpt", "cid-1", makeOutlineItem("First"), "sig-1", 100)
    const afterFirstAddRef = useBookmarkStore.getState().bookmarks
    expect(afterFirstAddRef).not.toBe(beforeAddRef)

    store.addBookmark("s1", "chatgpt", "cid-1", makeOutlineItem("Second"), "sig-2", 200)
    store.addBookmark("s2", "chatgpt", "cid-1", makeOutlineItem("Other session"), "sig-3", 300)

    const current = useBookmarkStore.getState()
    const id1 = current.getBookmarkId("s1", "chatgpt", "sig-1")
    const id2 = current.getBookmarkId("s1", "chatgpt", "sig-2")
    expect(id1).toBeTruthy()
    expect(id2).toBeTruthy()
    expect(current.getBookmarkId("s1", "chatgpt", "missing")).toBeNull()

    const sessionList = current.getBookmarksBySession("s1", "chatgpt")
    expect(sessionList.map((b) => b.signature)).toEqual(["sig-1", "sig-2"])

    // 验证返回值是浅拷贝，外部修改不会污染缓存
    sessionList.pop()
    expect(current.getBookmarksBySession("s1", "chatgpt").map((b) => b.signature)).toEqual([
      "sig-1",
      "sig-2",
    ])

    // 更新和删除会产生新数组引用，索引同步刷新
    const refBeforeUpdate = current.bookmarks
    current.updateBookmark(id1!, { title: "First Updated" })
    const refAfterUpdate = useBookmarkStore.getState().bookmarks
    expect(refAfterUpdate).not.toBe(refBeforeUpdate)
    expect(useBookmarkStore.getState().getBookmarksBySession("s1", "chatgpt")[0].title).toBe(
      "First Updated",
    )

    useBookmarkStore.getState().removeBookmark(id1!)
    expect(useBookmarkStore.getState().getBookmarkId("s1", "chatgpt", "sig-1")).toBeNull()
    expect(useBookmarkStore.getState().getBookmarkId("s1", "chatgpt", "sig-2")).toBe(id2)
  })

  it("preserves original array order when merging primary siteInstanceKey and legacySiteId", async () => {
    const { useBookmarkStore } = await import("~stores/bookmarks-store")

    // 交错插入 legacySiteId 与新 siteInstanceKey，验证合并输出与全量 filter() 顺序完全一致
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
    const merged = state.getBookmarksBySession("s1", "site@https://example.com", "legacy-site")
    expect(merged.map((b) => b.id)).toEqual(["b1", "b2", "b3"])

    expect(
      state.getBookmarkId("s1", "site@https://example.com", "sig-legacy-2", "legacy-site"),
    ).toBe("b3")
    expect(
      state.getBookmarkId("s1", "site@https://example.com", "sig-scoped-1", "legacy-site"),
    ).toBe("b2")

    // 无 legacySiteId 时不认领旧站点数据
    expect(state.getBookmarkId("s1", "site@https://example.com", "sig-legacy-2")).toBeNull()
    expect(state.getBookmarksBySession("s1", "site@https://example.com").map((b) => b.id)).toEqual([
      "b2",
    ])
  })
})
