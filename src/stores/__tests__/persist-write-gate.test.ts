import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { Conversation } from "~core/conversation/types"
import { CLEAR_ALL_FLAG_KEY, RESTORE_FLAG_KEY } from "~utils/storage"

import { createMockChromeEnv, createMockDomEnv, createMockGmEnv } from "../../test-utils/mocks"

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

describe("PersistWriteGate & createCoalescedPersistStorage", () => {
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
      // ignore if module was not loaded
    }
    vi.unstubAllGlobals()
    cleanups.reverse().forEach((fn) => fn())
  })

  it("synchronously hydrates useConversationsStore in userscript mode without returning a Promise", async () => {
    const initialEnvelope = JSON.stringify({
      state: {
        conversations: {
          "v1:chatgpt:c1": makeConv({ id: "c1", title: "Synced Sync" }),
        },
        lastUsedFolderId: "work",
        initialSyncStates: {},
      },
      version: 1,
    })
    const gmEnv = createMockGmEnv({ conversations: initialEnvelope })
    cleanups.push(gmEnv.install())
    vi.stubGlobal("__PLATFORM__", "userscript")

    const { createCoalescedPersistStorage } = await import("~stores/chrome-adapter")
    const storage = createCoalescedPersistStorage({ debounceMs: 80 })
    const rawRead = storage.getItem("conversations")
    expect(rawRead).not.toBeInstanceOf(Promise)
    expect(
      (rawRead as { state: { lastUsedFolderId: string } } | null)?.state.lastUsedFolderId,
    ).toBe("work")

    const { useConversationsStore } = await import("~stores/conversations-store")
    const state = useConversationsStore.getState()
    expect(state._hasHydrated).toBe(true)
    expect(state.lastUsedFolderId).toBe("work")
    expect(state.conversations["v1:chatgpt:c1"]?.title).toBe("Synced Sync")
  })

  it("coalesces rapid writes within 80ms window and defers JSON.stringify until flush", async () => {
    vi.useFakeTimers()
    const chromeEnv = createMockChromeEnv()
    cleanups.push(chromeEnv.install())
    vi.stubGlobal("__PLATFORM__", "extension")

    const { useConversationsStore } = await import("~stores/conversations-store")
    await vi.waitFor(() => {
      expect(useConversationsStore.getState()._hasHydrated).toBe(true)
    })

    const setSpy = vi.spyOn(chromeEnv.chrome.storage.local, "set")
    const stringifySpy = vi.spyOn(JSON, "stringify")

    const store = useConversationsStore.getState()
    store.applyConversationChanges({ upserts: [makeConv({ id: "c1", title: "First" })] })
    store.applyConversationChanges({ upserts: [makeConv({ id: "c2", title: "Second" })] })
    store.applyConversationChanges({
      updates: [{ id: "v1:chatgpt:c1", updates: { title: "First Updated" } }],
    })

    // 79ms 内既不落盘也不执行全库 JSON.stringify
    await vi.advanceTimersByTimeAsync(79)
    expect(setSpy).toHaveBeenCalledTimes(0)
    expect(stringifySpy).toHaveBeenCalledTimes(0)

    // 第 80ms 合并为单次 JSON.stringify 与单次 chrome.storage.local.set
    await vi.advanceTimersByTimeAsync(1)
    expect(stringifySpy).toHaveBeenCalledTimes(1)
    expect(setSpy).toHaveBeenCalledTimes(1)

    const persistedRaw = chromeEnv.localData.get("conversations") as string
    const persisted = JSON.parse(persistedRaw) as {
      state: { conversations: Record<string, Conversation> }
    }
    expect(persisted.state.conversations["v1:chatgpt:c1"]?.title).toBe("First Updated")
    expect(persisted.state.conversations["v1:chatgpt:c2"]?.title).toBe("Second")
  })

  it("flushPendingPersistWrites drains pending queue and awaits in-flight async writes", async () => {
    vi.useFakeTimers()
    const chromeEnv = createMockChromeEnv()
    cleanups.push(chromeEnv.install())
    vi.stubGlobal("__PLATFORM__", "extension")

    const { flushPendingPersistWrites, chromeStorageAdapter } = await import(
      "~stores/chrome-adapter"
    )
    const { useConversationsStore } = await import("~stores/conversations-store")
    await vi.waitFor(() => {
      expect(useConversationsStore.getState()._hasHydrated).toBe(true)
    })

    // 1. 挂起写盘可被 flushPendingPersistWrites 立即刷盘
    useConversationsStore.getState().applyConversationChanges({
      upserts: [makeConv({ id: "c_flush", title: "Flush Me" })],
    })
    expect(chromeEnv.localData.get("conversations")).toBeUndefined()

    await flushPendingPersistWrites()
    expect(chromeEnv.localData.get("conversations")).toBeDefined()

    // 2. 正在进行中的异步 chrome.storage.local.set 也必须被 await settle
    let releaseSlowWrite: (() => void) | null = null
    const originalSet = chromeEnv.chrome.storage.local.set.bind(chromeEnv.chrome.storage.local)
    vi.spyOn(chromeEnv.chrome.storage.local, "set").mockImplementationOnce(
      (items: Record<string, unknown>, callback?: () => void) => {
        return new Promise<void>((resolve) => {
          releaseSlowWrite = () => {
            void originalSet(items, callback).then(resolve)
          }
        })
      },
    )

    const inFlightPromise = chromeStorageAdapter.setItem("slow_key", JSON.stringify({ ok: 1 }))
    let flushed = false
    const flushWaiter = flushPendingPersistWrites().then(() => {
      flushed = true
    })

    await Promise.resolve()
    expect(flushed).toBe(false)

    releaseSlowWrite?.()
    await inFlightPromise
    await flushWaiter
    expect(flushed).toBe(true)
    expect(chromeEnv.localData.get("slow_key")).toBe(JSON.stringify({ ok: 1 }))
  })

  it("flushPendingPersistWrites also drains trailing pending writes queued while awaiting in-flight writes", async () => {
    vi.useFakeTimers()
    const chromeEnv = createMockChromeEnv()
    cleanups.push(chromeEnv.install())
    vi.stubGlobal("__PLATFORM__", "extension")

    const { chromeStorageAdapter, createCoalescedPersistStorage, flushPendingPersistWrites } =
      await import("~stores/chrome-adapter")

    let releaseSlowWrite: (() => void) | null = null
    const originalSet = chromeEnv.chrome.storage.local.set.bind(chromeEnv.chrome.storage.local)
    vi.spyOn(chromeEnv.chrome.storage.local, "set").mockImplementationOnce(
      (items: Record<string, unknown>, callback?: () => void) => {
        return new Promise<void>((resolve) => {
          releaseSlowWrite = () => {
            void originalSet(items, callback).then(resolve)
          }
        })
      },
    )

    const coalesced = createCoalescedPersistStorage<{ count: number }>({ debounceMs: 80 })
    const inFlight = chromeStorageAdapter.setItem("settings", JSON.stringify({ step: 1 }))

    let flushDone = false
    const flushPromise = flushPendingPersistWrites().then(() => {
      flushDone = true
    })

    await Promise.resolve()
    expect(flushDone).toBe(false)

    // 在等待在途写盘期间产生新的防抖写入
    coalesced.setItem("conversations", { state: { count: 42 }, version: 1 })
    expect(chromeEnv.localData.get("conversations")).toBeUndefined()

    // 释放在途写盘后，同一轮 flushPendingPersistWrites 必须继续把尾写排空落盘
    releaseSlowWrite?.()
    await inFlight
    await flushPromise

    expect(flushDone).toBe(true)
    expect(chromeEnv.localData.get("settings")).toBe(JSON.stringify({ step: 1 }))
    expect(chromeEnv.localData.get("conversations")).toBe(
      JSON.stringify({ state: { count: 42 }, version: 1 }),
    )
  })

  it("auto-flushes on pagehide / visibilitychange(hidden) idempotently and ignores visible state", async () => {
    vi.useFakeTimers()
    const domEnv = createMockDomEnv()
    const chromeEnv = createMockChromeEnv()
    cleanups.push(chromeEnv.install())
    cleanups.push(domEnv.install())
    vi.stubGlobal("__PLATFORM__", "extension")

    const { createCoalescedPersistStorage } = await import("~stores/chrome-adapter")
    // 多次创建 store storage 时同一个 window / document 只应注册一次监听
    const s1 = createCoalescedPersistStorage<{ count: number }>({ debounceMs: 80 })
    const s2 = createCoalescedPersistStorage<{ count: number }>({ debounceMs: 80 })

    const setSpy = vi.spyOn(chromeEnv.chrome.storage.local, "set")
    s1.setItem("k1", { state: { count: 1 }, version: 1 })
    s2.setItem("k2", { state: { count: 2 }, version: 1 })

    // visible 状态不触发刷盘
    domEnv.document.visibilityState = "visible"
    domEnv.document.dispatchEvent({ type: "visibilitychange" })
    await Promise.resolve()
    expect(setSpy).toHaveBeenCalledTimes(0)

    // hidden 状态触发单次刷盘
    domEnv.document.visibilityState = "hidden"
    domEnv.document.dispatchEvent({ type: "visibilitychange" })
    await vi.waitFor(() => {
      expect(setSpy).toHaveBeenCalledTimes(2)
    })
    expect(chromeEnv.localData.get("k1")).toContain('"count":1')
    expect(chromeEnv.localData.get("k2")).toContain('"count":2')

    // pagehide 同样触发单次刷盘
    setSpy.mockClear()
    s1.setItem("k1", { state: { count: 9 }, version: 1 })
    domEnv.window.dispatchEvent({ type: "pagehide" })
    await vi.waitFor(() => {
      expect(setSpy).toHaveBeenCalledTimes(1)
    })
    expect(chromeEnv.localData.get("k1")).toContain('"count":9')
  })

  it("cancels pending coalesced write when removeItem is called", async () => {
    vi.useFakeTimers()
    const chromeEnv = createMockChromeEnv()
    cleanups.push(chromeEnv.install())
    vi.stubGlobal("__PLATFORM__", "extension")

    const setSpy = vi.spyOn(chromeEnv.chrome.storage.local, "set")
    const { createCoalescedPersistStorage } = await import("~stores/chrome-adapter")
    const storage = createCoalescedPersistStorage<{ title: string }>({ debounceMs: 80 })

    storage.setItem("temp_key", { state: { title: "Ghost" }, version: 1 })
    await storage.removeItem("temp_key")

    await vi.advanceTimersByTimeAsync(200)
    expect(chromeEnv.localData.get("temp_key")).toBeUndefined()
    expect(setSpy).not.toHaveBeenCalled()
  })

  it("blocks all 9 persisted stores on discardAndLockPersistWrites without blocking platform.storage", async () => {
    vi.useFakeTimers()
    const domEnv = createMockDomEnv()
    const chromeEnv = createMockChromeEnv()
    // 兼容 prompt-chains-store 模块初始化时的 sanitizeSvgIcon DOM 调用
    Object.assign(domEnv.document, {
      createElementNS: (_ns: string, tagName: string) =>
        Object.assign(domEnv.document.createElement(tagName), { tagName }),
    })
    cleanups.push(chromeEnv.install())
    cleanups.push(domEnv.install())
    vi.stubGlobal("__PLATFORM__", "extension")
    vi.stubGlobal(
      "XMLSerializer",
      class {
        serializeToString() {
          return "<svg></svg>"
        }
      },
    )

    const {
      chromeStorageAdapter,
      discardAndLockPersistWrites,
      flushPendingPersistWrites,
      isPersistWriteLocked,
      unlockPersistWrites,
    } = await import("~stores/chrome-adapter")

    const { useConversationsStore } = await import("~stores/conversations-store")
    const { useSettingsStore } = await import("~stores/settings-store")
    const { useBookmarkStore } = await import("~stores/bookmarks-store")
    const { useFoldersStore } = await import("~stores/folders-store")
    const { useTagsStore } = await import("~stores/tags-store")
    const { usePromptsStore } = await import("~stores/prompts-store")
    const { usePromptChainsStore } = await import("~stores/prompt-chains-store")
    const { useReadingHistoryStore } = await import("~stores/reading-history-store")
    const { useClaudeSessionKeysStore } = await import("~stores/claude-sessionkeys-store")
    const { extensionStorage } = await import("~platform/extension/storage")

    await vi.waitFor(() => {
      expect(useConversationsStore.getState()._hasHydrated).toBe(true)
      expect(useSettingsStore.getState()._hasHydrated).toBe(true)
    })

    // 先挂起一条待写盘对话，模拟 Restore/Clear-All 窗口
    useConversationsStore.getState().applyConversationChanges({
      upserts: [makeConv({ id: "c_pending", title: "Should Be Discarded" })],
    })

    const setSpy = vi.spyOn(chromeEnv.chrome.storage.local, "set")
    const removeSpy = vi.spyOn(chromeEnv.chrome.storage.local, "remove")

    // 触发写门闩丢弃并锁定
    discardAndLockPersistWrites()
    expect(isPersistWriteLocked()).toBe(true)

    // 推进定时器 / pagehide / visibilitychange / flush 均不得落盘
    await vi.advanceTimersByTimeAsync(200)
    domEnv.window.dispatchEvent({ type: "pagehide" })
    domEnv.document.visibilityState = "hidden"
    domEnv.document.dispatchEvent({ type: "visibilitychange" })
    await flushPendingPersistWrites()
    expect(setSpy).not.toHaveBeenCalled()

    // 全仓 9 个持久化 Store 全部受门闩阻断（仅更新内存，不写入 chrome.storage.local）
    useConversationsStore.getState().applyConversationChanges({
      upserts: [makeConv({ id: "c_blocked", title: "Blocked" })],
    })
    useSettingsStore.getState().setSettings({ language: "fr" })
    useBookmarkStore.getState().clearAllBookmarks()
    useFoldersStore.setState({ folders: [] })
    useTagsStore.setState({ tags: [] })
    usePromptsStore.getState().setPrompts([])
    usePromptChainsStore.getState().setChains([])
    useReadingHistoryStore.getState().savePosition("chatgpt:s1", { top: 100, ts: 1000 })
    useClaudeSessionKeysStore.setState({ keys: [], currentKeyId: "" })
    await chromeStorageAdapter.removeItem("conversations")

    await vi.advanceTimersByTimeAsync(200)
    expect(setSpy).not.toHaveBeenCalled()
    expect(removeSpy).not.toHaveBeenCalled()

    // 反向边界：extension platform.storage 绝不被拦截
    await extensionStorage.set(CLEAR_ALL_FLAG_KEY, 123456)
    await extensionStorage.set(RESTORE_FLAG_KEY, 654321)
    expect(chromeEnv.localData.get(CLEAR_ALL_FLAG_KEY)).toBe(123456)
    expect(chromeEnv.localData.get(RESTORE_FLAG_KEY)).toBe(654321)

    // 解锁后恢复正常写盘
    unlockPersistWrites()
    expect(isPersistWriteLocked()).toBe(false)
    useTagsStore.getState().addTag("AfterUnlock", "#ffffff")
    await vi.waitFor(() => {
      expect(chromeEnv.localData.get("tags")).toContain("AfterUnlock")
    })
  })

  it("does not block userscript platform.storage when PersistWriteGate is locked", async () => {
    const gmEnv = createMockGmEnv()
    cleanups.push(gmEnv.install())
    vi.stubGlobal("__PLATFORM__", "userscript")

    const { discardAndLockPersistWrites, isPersistWriteLocked, chromeStorageAdapter } =
      await import("~stores/chrome-adapter")
    const { userscriptStorage } = await import("~platform/userscript/storage")

    discardAndLockPersistWrites()
    expect(isPersistWriteLocked()).toBe(true)

    chromeStorageAdapter.setItem("conversations", JSON.stringify({ state: {}, version: 1 }))
    expect(gmEnv.data.has("conversations")).toBe(false)

    await userscriptStorage.set(RESTORE_FLAG_KEY, 999888)
    expect(gmEnv.data.get(RESTORE_FLAG_KEY)).toBe(999888)
  })
})
