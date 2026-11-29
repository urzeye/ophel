import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { Conversation } from "~core/conversation/types"

const makeConversation = (id: string, siteId: string, title: string): Conversation => ({
  id,
  siteId,
  siteInstanceKey: siteId,
  title,
  url: `https://example.com/c/${id}`,
  folderId: "inbox",
  pinned: false,
  createdAt: 1000,
  updatedAt: 1000,
})

describe("conversations-store WeakMap cache & synchronous batch persistence", () => {
  let setCalls: number

  beforeEach(() => {
    setCalls = 0
    vi.stubGlobal("GM_getValue", () => undefined)
    vi.stubGlobal("GM_setValue", () => {
      setCalls += 1
    })
    vi.stubGlobal("GM_deleteValue", () => {})
    vi.stubGlobal("__PLATFORM__", "userscript")
    vi.resetModules()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it("caches site-scoped views by conversations object reference via WeakMap", async () => {
    const { getConversationsForSiteInstance } = await import("~stores/conversations-store")
    const all: Record<string, Conversation> = {
      "chatgpt::c1": makeConversation("c1", "chatgpt", "Chat 1"),
      "claude::c2": makeConversation("c2", "claude", "Chat 2"),
    }

    const firstView = getConversationsForSiteInstance(all, "chatgpt")
    const secondView = getConversationsForSiteInstance(all, "chatgpt")
    expect(firstView).toBe(secondView)
    expect(Object.keys(firstView)).toEqual(["c1"])

    // 新对象引用应重新计算并反映新增条目
    const nextAll: Record<string, Conversation> = {
      ...all,
      "chatgpt::c3": makeConversation("c3", "chatgpt", "Chat 3"),
    }
    const updatedView = getConversationsForSiteInstance(nextAll, "chatgpt")
    expect(updatedView).not.toBe(firstView)
    expect(Object.keys(updatedView)).toEqual(["c1", "c3"])
  })

  it("persists applyConversationChanges synchronously in a single storage write without debounce", async () => {
    const { useConversationsStore } = await import("~stores/conversations-store")
    const initialSetCalls = setCalls

    useConversationsStore.getState().applyConversationChanges({
      upserts: [
        makeConversation("c1", "chatgpt", "First"),
        makeConversation("c2", "chatgpt", "Second"),
      ],
    })

    // 同步单次批量写盘，不依赖 80ms 异步定时器
    expect(setCalls).toBe(initialSetCalls + 1)
    const keys = Object.keys(useConversationsStore.getState().conversations)
    expect(keys).toHaveLength(2)
  })
})
