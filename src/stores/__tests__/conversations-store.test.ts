import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { Conversation } from "~core/conversation/types"
import { createMockChromeEnv, type MockChromeEnv } from "../../test-utils/mocks"

const makeConv = (overrides: Partial<Conversation> & { id: string }): Conversation => ({
  siteId: "chatgpt",
  siteInstanceKey: "chatgpt",
  cid: "default",
  title: `Title ${overrides.id}`,
  url: `https://chatgpt.com/c/${overrides.id}`,
  folderId: "inbox",
  pinned: false,
  createdAt: 1000,
  updatedAt: 1000,
  ...overrides,
})

describe("conversations-store cache & applyConversationChanges", () => {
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

  it("caches site-scoped views per conversations reference and invalidates on immutable updates", async () => {
    const { getConversationsForSiteInstance, useConversationsStore } = await import(
      "~stores/conversations-store"
    )

    const store = useConversationsStore.getState()
    const c1 = makeConv({ id: "c1", siteId: "chatgpt", siteInstanceKey: "chatgpt" })
    const c2 = makeConv({
      id: "c2",
      siteId: "kimi",
      siteInstanceKey: "kimi@https://www.kimi.com",
      url: "https://www.kimi.com/chat/c2",
    })

    store.applyConversationChanges({ upserts: [c1, c2] })

    const ref1 = useConversationsStore.getState().conversations
    const view1a = getConversationsForSiteInstance(ref1, "chatgpt")
    const view1b = getConversationsForSiteInstance(ref1, "chatgpt")
    expect(view1a).toBe(view1b)
    expect(Object.keys(view1a)).toEqual(["c1"])

    const kimiView = getConversationsForSiteInstance(ref1, "kimi@https://www.kimi.com")
    expect(Object.keys(kimiView)).toEqual(["c2"])

    // 新 upsert 产生新 conversations 引用，缓存自动重建新视图
    const c3 = makeConv({ id: "c3", siteId: "chatgpt", siteInstanceKey: "chatgpt" })
    useConversationsStore.getState().applyConversationChanges({ upserts: [c3] })

    const ref2 = useConversationsStore.getState().conversations
    expect(ref2).not.toBe(ref1)
    const view2 = getConversationsForSiteInstance(ref2, "chatgpt")
    expect(view2).not.toBe(view1a)
    expect(Object.keys(view2)).toEqual(["c1", "c3"])
  })

  it("applies upserts, updates, deleteIds, and lastUsedFolderId immutably and no-ops when unchanged", async () => {
    const { useConversationsStore } = await import("~stores/conversations-store")

    const c1 = makeConv({ id: "c1", title: "Original" })
    useConversationsStore.getState().applyConversationChanges({
      upserts: [c1],
      lastUsedFolderId: "work",
    })

    const stateAfterInsert = useConversationsStore.getState()
    const key1 = Object.keys(stateAfterInsert.conversations)[0]
    expect(key1).toBe("v1:chatgpt:c1")
    expect(stateAfterInsert.lastUsedFolderId).toBe("work")

    const snapshotBeforeNoop = stateAfterInsert.conversations
    // 更新/删除不存在的 ID 且 lastUsedFolderId 未变时，不替换 conversations 引用
    stateAfterInsert.applyConversationChanges({
      updates: [{ id: "v1:chatgpt:missing", updates: { title: "Nope" } }],
      deleteIds: ["v1:chatgpt:missing"],
      lastUsedFolderId: "work",
    })
    expect(useConversationsStore.getState().conversations).toBe(snapshotBeforeNoop)

    // 真实更新与删除会生成新引用，且不原地修改旧对象
    const oldRecordRef = snapshotBeforeNoop[key1]
    const c2 = makeConv({ id: "c2", title: "Second" })
    useConversationsStore.getState().applyConversationChanges({
      upserts: [c2],
      updates: [{ id: key1, updates: { title: "Updated Title" } }],
    })

    const afterUpdate = useConversationsStore.getState()
    expect(afterUpdate.conversations).not.toBe(snapshotBeforeNoop)
    expect(oldRecordRef.title).toBe("Original")
    expect(afterUpdate.conversations[key1].title).toBe("Updated Title")
    expect(afterUpdate.conversations["v1:chatgpt:c2"].title).toBe("Second")

    // 删除 c1
    useConversationsStore.getState().applyConversationChanges({
      deleteIds: [key1],
    })
    const afterDelete = useConversationsStore.getState()
    expect(afterDelete.conversations[key1]).toBeUndefined()
    expect(afterDelete.conversations["v1:chatgpt:c2"]).toBeDefined()
  })
})
