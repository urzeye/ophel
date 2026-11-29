import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { SiteAdapter } from "~adapters/base"
import type { Conversation } from "~core/conversation/types"

import { createMockChromeEnv, createMockDomEnv, type MockElement } from "../../test-utils/mocks"

const createStubAdapter = (
  options: {
    items?: Array<{ id: string; title: string; url: string; cid?: string; isPinned?: boolean }>
    currentCid?: string
  } = {},
): SiteAdapter => {
  const { items = [], currentCid = "cid-1" } = options
  const adapter = {
    getSiteId: () => "chatgpt",
    getName: () => "ChatGPT",
    getSiteInstanceKey: () => "chatgpt",
    getSiteSettingsKey: () => "chatgpt",
    getCurrentCid: () => currentCid,
    getConversationSyncContext: () => `chatgpt:${currentCid}`,
    getConversationList: () => items,
    getConversationObserverConfig: () => ({
      selector: ".conv-item",
      shadow: true,
      extractInfo: (el: Element) => {
        const id = el.getAttribute("data-conv-id")
        if (!id) return null
        return {
          id,
          title: el.getAttribute("data-title") || el.textContent || "",
          url: `https://chatgpt.com/c/${id}`,
          cid: currentCid,
          isPinned: el.getAttribute("data-pinned") === "true",
        }
      },
    }),
    getConversationObserverContainer: () => document.body,
    getSidebarScrollContainer: () => document.body,
    canClaimLegacySiteData: () => false,
    deleteConversationsOnSite: async () => [],
    getCurrentConversationInfo: () => null,
  }
  return adapter as unknown as SiteAdapter
}

const makeConv = (overrides: Partial<Conversation> & { id: string }): Conversation => ({
  siteId: "chatgpt",
  siteInstanceKey: "chatgpt",
  cid: "cid-1",
  title: `Title ${overrides.id}`,
  url: `https://chatgpt.com/c/${overrides.id}`,
  folderId: "inbox",
  pinned: false,
  createdAt: 1000,
  updatedAt: 1000,
  ...overrides,
})

describe("ConversationManager synchronous store updates & lifecycle", () => {
  let cleanups: Array<() => void> = []

  beforeEach(() => {
    cleanups = []
    vi.resetModules()
  })

  afterEach(async () => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    try {
      const { unlockPersistWrites } = await import("~stores/chrome-adapter")
      unlockPersistWrites()
    } catch {
      // ignore
    }
    vi.unstubAllGlobals()
    cleanups.reverse().forEach((fn) => fn())
  })

  it("writes observed additions and title updates synchronously to useConversationsStore (no M11 split)", async () => {
    const domEnv = createMockDomEnv()
    const chromeEnv = createMockChromeEnv()
    cleanups.push(chromeEnv.install())
    cleanups.push(domEnv.install())
    vi.stubGlobal("__PLATFORM__", "extension")

    const { useConversationsStore } = await import("~stores/conversations-store")
    await vi.waitFor(() => {
      expect(useConversationsStore.getState()._hasHydrated).toBe(true)
    })

    // 预置一个已存在元素（对应 Store 已有旧标题），验证初始扫描即可同步更新
    useConversationsStore.getState().applyConversationChanges({
      upserts: [makeConv({ id: "conv-existing", title: "Stale Title" })],
    })
    const existingEl = domEnv.document.createElement("div")
    existingEl.classList.add("conv-item")
    existingEl.setAttribute("data-conv-id", "conv-existing")
    existingEl.setAttribute("data-title", "Synced From Initial Scan")
    domEnv.document.body!.appendChild(existingEl)

    const { ConversationManager } = await import("~core/conversation/manager")
    const adapter = createStubAdapter()
    const manager = new ConversationManager(adapter)
    const onChangeSpy = vi.fn()
    manager.onDataChange(onChangeSpy)

    // 1. 启动侧边栏观测，初始已存在条目应零延迟同步刷新 Store
    manager.startSidebarObserver()
    expect(useConversationsStore.getState().conversations["v1:chatgpt:conv-existing"]?.title).toBe(
      "Synced From Initial Scan",
    )
    expect(onChangeSpy).toHaveBeenCalledTimes(1)

    // 2. 模拟新对话 DOM 节点通过 MutationObserver 进入（isNew = true），零延迟同步写入 Store
    const convEl = domEnv.document.createElement("div")
    convEl.classList.add("conv-item")
    convEl.setAttribute("data-conv-id", "conv-1")
    convEl.setAttribute("data-title", "Initial Observed Title")
    domEnv.document.body!.appendChild(convEl)
    domEnv.emitMutations(domEnv.document.body!, [{ addedNodes: [convEl] as unknown as NodeList }])

    const storeConv = useConversationsStore.getState().conversations["v1:chatgpt:conv-1"]
    expect(storeConv).toBeDefined()
    expect(storeConv?.title).toBe("Initial Observed Title")
    expect(manager.getConversation("conv-1")?.title).toBe("Initial Observed Title")
    expect(manager.getAllConversations()["conv-1"]?.title).toBe("Initial Observed Title")
    expect(onChangeSpy).toHaveBeenCalledTimes(2)

    // 3. 模拟已有元素标题变更，触发 titleWatcher（500ms 防抖）后同步写 Store
    vi.useFakeTimers()
    convEl.setAttribute("data-title", "Renamed Title")
    domEnv.emitMutations(convEl, [{ type: "attributes", target: convEl as unknown as Node }])
    await vi.advanceTimersByTimeAsync(500)

    expect(useConversationsStore.getState().conversations["v1:chatgpt:conv-1"]?.title).toBe(
      "Renamed Title",
    )
    expect(manager.getConversation("conv-1")?.title).toBe("Renamed Title")
    expect(onChangeSpy).toHaveBeenCalledTimes(3)

    manager.destroy()
  })

  it("batches startPolling changes into one applyConversationChanges call and skips empty notifyDataChange (L6)", async () => {
    vi.useFakeTimers()
    const domEnv = createMockDomEnv()
    const chromeEnv = createMockChromeEnv()
    cleanups.push(chromeEnv.install())
    cleanups.push(domEnv.install())
    vi.stubGlobal("__PLATFORM__", "extension")

    const { useConversationsStore } = await import("~stores/conversations-store")
    await vi.waitFor(() => {
      expect(useConversationsStore.getState()._hasHydrated).toBe(true)
    })

    // 先在 Store 中放入一条已有对话，用于验证同一轮 polling 混合 upsert + update
    useConversationsStore.getState().applyConversationChanges({
      upserts: [makeConv({ id: "existing-1", title: "Old Title" })],
    })

    const existingEl = domEnv.document.createElement("div")
    existingEl.classList.add("conv-item")
    existingEl.setAttribute("data-conv-id", "existing-1")
    existingEl.setAttribute("data-title", "Old Title")
    domEnv.document.body!.appendChild(existingEl)

    const { ConversationManager } = await import("~core/conversation/manager")
    const manager = new ConversationManager(createStubAdapter())
    const onChangeSpy = vi.fn()
    manager.onDataChange(onChangeSpy)

    const applySpy = vi.spyOn(useConversationsStore.getState(), "applyConversationChanges")

    manager.startSidebarObserver()
    onChangeSpy.mockClear()
    applySpy.mockClear()

    // 第 1 轮轮询前无任何变更，不应触发 applyConversationChanges 或 notifyDataChange（验证 L6 修复）
    await vi.advanceTimersByTimeAsync(3000)
    expect(applySpy).not.toHaveBeenCalled()
    expect(onChangeSpy).not.toHaveBeenCalled()

    // 在第 2 轮轮询前同时变更已有标题并插入两条未观测过的元素（绕过 MutationObserver 直接挂载）
    existingEl.setAttribute("data-title", "Updated By Poll")
    const newElA = domEnv.document.createElement("div")
    newElA.classList.add("conv-item")
    newElA.setAttribute("data-conv-id", "poll-a")
    newElA.setAttribute("data-title", "Poll A")
    const newElB = domEnv.document.createElement("div")
    newElB.classList.add("conv-item")
    newElB.setAttribute("data-conv-id", "poll-b")
    newElB.setAttribute("data-title", "Poll B")
    domEnv.document.body!.appendChild(newElA as MockElement)
    domEnv.document.body!.appendChild(newElB as MockElement)

    await vi.advanceTimersByTimeAsync(3000)

    expect(applySpy).toHaveBeenCalledTimes(1)
    expect(onChangeSpy).toHaveBeenCalledTimes(1)
    const convs = useConversationsStore.getState().conversations
    expect(convs["v1:chatgpt:existing-1"]?.title).toBe("Updated By Poll")
    expect(convs["v1:chatgpt:poll-a"]?.title).toBe("Poll A")
    expect(convs["v1:chatgpt:poll-b"]?.title).toBe("Poll B")

    // 第 3 轮无变更，再次保持静默
    applySpy.mockClear()
    onChangeSpy.mockClear()
    await vi.advanceTimersByTimeAsync(3000)
    expect(applySpy).not.toHaveBeenCalled()
    expect(onChangeSpy).not.toHaveBeenCalled()

    manager.destroy()
  })

  it("stops observers and polling on destroy(), and does not write back on pagehide or under PersistWriteGate lock", async () => {
    vi.useFakeTimers()
    const domEnv = createMockDomEnv()
    const chromeEnv = createMockChromeEnv()
    cleanups.push(chromeEnv.install())
    cleanups.push(domEnv.install())
    vi.stubGlobal("__PLATFORM__", "extension")

    const { discardAndLockPersistWrites, flushPendingPersistWrites } = await import(
      "~stores/chrome-adapter"
    )
    const { useConversationsStore } = await import("~stores/conversations-store")
    await vi.waitFor(() => {
      expect(useConversationsStore.getState()._hasHydrated).toBe(true)
    })

    const { ConversationManager } = await import("~core/conversation/manager")
    const manager = new ConversationManager(createStubAdapter())
    const onChangeSpy = vi.fn()
    manager.onDataChange(onChangeSpy)

    manager.startSidebarObserver()

    // 模拟 Clear-All / Restore：先锁门闩并销毁管理器，然后重置 Store
    discardAndLockPersistWrites()
    manager.destroy()

    const setSpy = vi.spyOn(chromeEnv.chrome.storage.local, "set")

    // 清空内存快照
    useConversationsStore.setState({
      conversations: {},
      lastUsedFolderId: "inbox",
      initialSyncStates: {},
    })

    // 销毁后即便 DOM 新增节点、触发 pagehide 或推进 3s 轮询，都不再更新 Store 或写盘
    const lateEl = domEnv.document.createElement("div")
    lateEl.classList.add("conv-item")
    lateEl.setAttribute("data-conv-id", "late-1")
    lateEl.setAttribute("data-title", "Late Ghost")
    domEnv.document.body!.appendChild(lateEl)
    domEnv.emitMutations(domEnv.document.body!, [{ addedNodes: [lateEl] as unknown as NodeList }])
    domEnv.window.dispatchEvent({ type: "pagehide" })
    await vi.advanceTimersByTimeAsync(3500)
    await flushPendingPersistWrites()

    expect(useConversationsStore.getState().conversations).toEqual({})
    expect(onChangeSpy).not.toHaveBeenCalled()
    expect(setSpy).not.toHaveBeenCalled()
  })

  it("skips store deletion and notifyDataChange when manager is destroyed while awaiting deleteConversationsOnSite", async () => {
    const domEnv = createMockDomEnv()
    const chromeEnv = createMockChromeEnv()
    cleanups.push(chromeEnv.install())
    cleanups.push(domEnv.install())
    vi.stubGlobal("__PLATFORM__", "extension")

    const { useConversationsStore } = await import("~stores/conversations-store")
    await vi.waitFor(() => {
      expect(useConversationsStore.getState()._hasHydrated).toBe(true)
    })

    useConversationsStore.getState().applyConversationChanges({
      upserts: [makeConv({ id: "c1", title: "Should Survive Destroy" })],
    })

    let resolveRemoteDelete:
      | ((value: Array<{ id: string; success: boolean; method: "api" }>) => void)
      | null = null
    const adapter = createStubAdapter()
    adapter.deleteConversationsOnSite = vi.fn(
      () =>
        new Promise<Array<{ id: string; success: boolean; method: "api" }>>((resolve) => {
          resolveRemoteDelete = resolve
        }),
    ) as unknown as SiteAdapter["deleteConversationsOnSite"]

    const { ConversationManager } = await import("~core/conversation/manager")
    const manager = new ConversationManager(adapter)
    const onChangeSpy = vi.fn()
    manager.onDataChange(onChangeSpy)

    const deletePromise = manager.deleteConversations(["c1"])
    expect(adapter.deleteConversationsOnSite).toHaveBeenCalledTimes(1)

    // 在远程删除请求尚未返回前销毁管理器
    manager.destroy()
    resolveRemoteDelete?.([{ id: "c1", success: true, method: "api" }])

    const result = await deletePromise
    expect(result.localDeletedCount).toBe(0)
    expect(useConversationsStore.getState().conversations["v1:chatgpt:c1"]?.title).toBe(
      "Should Survive Destroy",
    )
    expect(onChangeSpy).not.toHaveBeenCalled()
  })
})
