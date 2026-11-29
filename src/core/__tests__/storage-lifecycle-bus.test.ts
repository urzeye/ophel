import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { WEBDAV_BACKUP_STATE_KEY, WEBDAV_BACKUP_STATUS_STORAGE_KEY } from "~constants/storage-keys"
import type { SiteAdapter } from "~adapters/base"
import type { BackupDocument } from "~core/backup-codec"
import {
  MSG_CLEAR_ALL_DATA,
  MSG_PREPARE_STORAGE_RESET,
  MSG_RESTORE_DATA,
  MSG_WEBDAV_COMMIT_RESTORE,
  MSG_WEBDAV_FETCH_BACKUP,
} from "~utils/messaging"
import { PERSISTED_SETTINGS_STORAGE_KEY } from "~utils/persisted-settings"
import { CLEAR_ALL_FLAG_KEY, RESTORE_FLAG_KEY } from "~utils/storage"

import { createMockChromeEnv, createMockDomEnv, createMockGmEnv } from "../../test-utils/mocks"

const createLocalStorageStub = () => {
  const map = new Map<string, string>()
  return {
    map,
    storage: {
      getItem: (key: string) => map.get(key) ?? null,
      setItem: (key: string, value: string) => {
        map.set(key, String(value))
      },
      removeItem: (key: string) => {
        map.delete(key)
      },
      clear: () => {
        map.clear()
      },
    },
  }
}

describe("storage-lifecycle bus & cross-platform Clear-All / Restore orchestration", () => {
  let cleanups: Array<() => void> = []

  beforeEach(() => {
    cleanups = []
    vi.resetModules()
  })

  afterEach(async () => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    try {
      const { resetStorageLifecycleForTest } = await import("~core/storage-lifecycle")
      resetStorageLifecycleForTest()
    } catch {
      // ignore
    }
    try {
      const { unlockPersistWrites } = await import("~stores/chrome-adapter")
      unlockPersistWrites()
    } catch {
      // ignore
    }
    vi.unstubAllGlobals()
    vi.doUnmock("~platform/impl")
    cleanups.reverse().forEach((fn) => fn())
  })

  it("executes discardAndLockPersistWrites before listeners, clears theme caches, and isolates listener failures idempotently", async () => {
    vi.useFakeTimers()
    const domEnv = createMockDomEnv()
    const chromeEnv = createMockChromeEnv()
    const ls = createLocalStorageStub()
    cleanups.push(chromeEnv.install())
    cleanups.push(domEnv.install())
    vi.stubGlobal("__PLATFORM__", "extension")
    vi.stubGlobal("localStorage", ls.storage)

    ls.map.set("ophel_ext_theme_cache", ":host { --gh-bg: #fff; }")
    ls.map.set("ophel_us_theme_cache", ":host { --gh-bg: #000; }")
    ls.map.set("ophel:global-search-shortcut-nudge:v1", "1")

    const setSpy = vi.spyOn(chromeEnv.chrome.storage.local, "set")
    const { isPersistWriteLocked } = await import("~stores/chrome-adapter")
    const { useConversationsStore } = await import("~stores/conversations-store")
    const {
      isStorageResetInProgress,
      prepareContextForStorageReset,
      registerStorageResetListener,
    } = await import("~core/storage-lifecycle")

    await vi.waitFor(() => {
      expect(useConversationsStore.getState()._hasHydrated).toBe(true)
    })

    // 挂载一个尚未落盘的写操作
    useConversationsStore.getState().applyConversationChanges({
      upserts: [
        {
          id: "c-pending",
          siteId: "chatgpt",
          siteInstanceKey: "chatgpt",
          cid: "default",
          title: "Pending",
          url: "https://chatgpt.com/c/c-pending",
          folderId: "inbox",
          pinned: false,
          createdAt: 1000,
          updatedAt: 1000,
        },
      ],
    })

    const executionOrder: string[] = []
    let lockedDuringListener = false

    registerStorageResetListener(() => {
      lockedDuringListener = isPersistWriteLocked()
      executionOrder.push("failing-listener")
      throw new Error("boom in listener")
    })
    const secondListener = vi.fn(() => {
      executionOrder.push("second-listener")
    })
    registerStorageResetListener(secondListener)

    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {})

    prepareContextForStorageReset()

    expect(lockedDuringListener).toBe(true)
    expect(isStorageResetInProgress()).toBe(true)
    expect(executionOrder).toEqual(["failing-listener", "second-listener"])
    expect(secondListener).toHaveBeenCalledTimes(1)
    expect(warnSpy).toHaveBeenCalled()
    expect(ls.map.has("ophel_ext_theme_cache")).toBe(false)
    expect(ls.map.has("ophel_us_theme_cache")).toBe(false)
    expect(ls.map.has("ophel:global-search-shortcut-nudge:v1")).toBe(false)

    // 推进定时器，原挂起写入不得落盘；且二次调用 prepareContextForStorageReset 幂等不重复触发回调
    await vi.advanceTimersByTimeAsync(200)
    expect(setSpy).not.toHaveBeenCalled()

    prepareContextForStorageReset()
    expect(secondListener).toHaveBeenCalledTimes(1)
  })

  it("tracks self-initiated flag with one-shot consumption", async () => {
    const { consumeSelfInitiatedStorageReset, markSelfInitiatedStorageReset } = await import(
      "~core/storage-lifecycle"
    )

    expect(consumeSelfInitiatedStorageReset()).toBe(false)
    markSelfInitiatedStorageReset()
    expect(consumeSelfInitiatedStorageReset()).toBe(true)
    expect(consumeSelfInitiatedStorageReset()).toBe(false)
  })

  it("prevents destroyed ThemeManager from writing back localStorage cache or reviving via ensureGlobalThemeManager", async () => {
    const domEnv = createMockDomEnv()
    const ls = createLocalStorageStub()
    cleanups.push(domEnv.install())
    vi.stubGlobal("localStorage", ls.storage)

    const { ensureGlobalThemeManager } = await import("~core/theme-manager")
    const stubAdapter = {
      getSiteId: () => "chatgpt",
      supportsHostThemeSync: () => true,
      hasCustomToggleTheme: () => false,
      detectHostThemeMode: () => "light" as const,
      detectHostThemePreference: () => "light" as const,
      getNativeThemeCss: () => "",
    } as unknown as SiteAdapter

    const themeManager = ensureGlobalThemeManager({
      mode: "light",
      adapter: stubAdapter,
      apply: true,
    })

    // 初始已写入主题缓存
    expect(ls.map.get("ophel_us_theme_cache")).toBeTruthy()

    // 启动监听并模拟重置：销毁 ThemeManager 并删除缓存
    themeManager.startThemeMonitoring()
    themeManager.destroy()
    expect(themeManager.isDestroyed()).toBe(true)
    ls.map.delete("ophel_us_theme_cache")

    // 销毁后各种触发入口均不得向 localStorage 写回主题缓存
    themeManager.setPresets("google-gradient", "classic-dark")
    themeManager.applyModePreference("dark")
    themeManager.applyTheme("dark")
    themeManager.startThemeMonitoring()
    domEnv.window.dispatchEvent({ type: "ophel:shadowHostMounted" })
    domEnv.emitMutations(domEnv.document.body!, [
      {
        type: "attributes",
        attributeName: "class",
        target: domEnv.document.body! as unknown as Node,
      },
    ])
    await themeManager.toggle()

    // ensureGlobalThemeManager 不得重建或重新激活已销毁单例
    const reused = ensureGlobalThemeManager({
      mode: "dark",
      adapter: stubAdapter,
      apply: true,
    })
    expect(reused).toBe(themeManager)
    expect(reused.isDestroyed()).toBe(true)
    expect(ls.map.get("ophel_us_theme_cache")).toBeUndefined()
  })

  it("prevents destroyed ReadingHistoryManager from saving on beforeunload/visibilitychange or restarting", async () => {
    const domEnv = createMockDomEnv()
    const chromeEnv = createMockChromeEnv()
    cleanups.push(chromeEnv.install())
    cleanups.push(domEnv.install())
    vi.stubGlobal("__PLATFORM__", "extension")

    const { useReadingHistoryStore } = await import("~stores/reading-history-store")
    await vi.waitFor(() => {
      expect(useReadingHistoryStore.getState()._hasHydrated).toBe(true)
    })

    const { ReadingHistoryManager } = await import("~core/reading-history")
    const stubAdapter = {
      getSiteId: () => "chatgpt",
      getSiteInstanceKey: () => "chatgpt",
      getSessionId: () => "sess-1",
      isUserConversationPage: () => true,
      canClaimLegacySiteData: () => false,
      getScrollContainer: () => ({
        scrollTop: 320,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }),
      isVirtualScrollConversation: () => false,
      usesVirtualOutlineFill: () => false,
    } as unknown as SiteAdapter

    const manager = new ReadingHistoryManager(stubAdapter, {
      persistence: true,
      autoRestore: true,
      cleanupDays: 7,
    })

    manager.startRecording({ initialCooldownMs: 0 })
    // 销毁并清空内存历史与写请求计数
    manager.destroy()
    useReadingHistoryStore.setState({ history: {}, lastCleanupRun: 0 })
    const setSpy = vi.spyOn(chromeEnv.chrome.storage.local, "set")

    // 触发 beforeunload 与 visibilitychange，以及再次尝试 startRecording/restoreProgress
    domEnv.window.dispatchEvent({ type: "beforeunload" })
    domEnv.window.dispatchEvent({ type: "visibilitychange" })
    manager.startRecording({ initialCooldownMs: 0 })
    const restored = await manager.restoreProgress()

    expect(restored).toBe(false)
    expect(useReadingHistoryStore.getState().history).toEqual({})
    expect(setSpy).not.toHaveBeenCalled()
  })

  it("delays extension spectator reload on MSG_CLEAR_ALL_DATA until CLEAR_ALL_FLAG_KEY is written and supports two-phase restore without self-reload", async () => {
    vi.useFakeTimers()
    const domEnv = createMockDomEnv()
    const chromeEnv = createMockChromeEnv({
      settings: '{"state":{"theme":"dark"}}',
      [CLEAR_ALL_FLAG_KEY]: 111,
    })
    cleanups.push(chromeEnv.install())
    cleanups.push(domEnv.install())
    vi.stubGlobal("__PLATFORM__", "extension")

    const reloadSpy = vi.fn()
    domEnv.window.location.reload = reloadSpy

    const {
      clearSelfInitiatedStorageReset,
      handleExtensionStorageMessage,
      isSelfInitiatedStorageReset,
      isStorageResetInProgress,
      markSelfInitiatedStorageReset,
      prepareContextForStorageReset,
      registerStorageResetListener,
      resetStorageLifecycleForTest,
    } = await import("~core/storage-lifecycle")
    const { isPersistWriteLocked, unlockPersistWrites } = await import("~stores/chrome-adapter")

    // 注册真实生产分发函数到 chrome.runtime.onMessage
    chromeEnv.chrome.runtime.onMessage.addListener((message, _sender, sendResponse) =>
      handleExtensionStorageMessage(
        message as { type?: string },
        sendResponse as (response: { success: boolean }) => void,
      ),
    )

    // 场景 1：旁观标签页收到 MSG_CLEAR_ALL_DATA -> 立即锁盘停用并回复，但绝不抢先 reload
    const spectatorTeardown = vi.fn()
    registerStorageResetListener(spectatorTeardown)

    const responses1 = await chromeEnv.emitRuntimeMessage({ type: MSG_CLEAR_ALL_DATA })
    expect(responses1).toEqual([{ success: true }])
    expect(isPersistWriteLocked()).toBe(true)
    expect(isStorageResetInProgress()).toBe(true)
    expect(spectatorTeardown).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(100)
    expect(reloadSpy).not.toHaveBeenCalled()

    // 发起页执行 clear()（清空含旧 CLEAR_ALL_FLAG_KEY）与非目标写入，均不得触发 reload
    await chromeEnv.chrome.storage.local.clear()
    await chromeEnv.chrome.storage.sync.set({ [CLEAR_ALL_FLAG_KEY]: 999 })
    await chromeEnv.chrome.storage.local.set({ otherKey: 123 })
    expect(reloadSpy).not.toHaveBeenCalled()

    // 直到发起页写入 local[CLEAR_ALL_FLAG_KEY] = number 后才一次性 reload 并注销监听
    await chromeEnv.chrome.storage.local.set({ [CLEAR_ALL_FLAG_KEY]: Date.now() })
    expect(reloadSpy).toHaveBeenCalledTimes(1)
    await chromeEnv.chrome.storage.local.set({ [CLEAR_ALL_FLAG_KEY]: Date.now() + 1 })
    expect(reloadSpy).toHaveBeenCalledTimes(1)

    // 场景 2：扩展端双段 Restore（旁观页收到 MSG_PREPARE_STORAGE_RESET 立即锁盘不 reload，MSG_RESTORE_DATA 后才 reload）
    resetStorageLifecycleForTest()
    unlockPersistWrites()
    reloadSpy.mockClear()
    const restoreTeardown = vi.fn()
    registerStorageResetListener(restoreTeardown)

    const prepResponses = await chromeEnv.emitRuntimeMessage({ type: MSG_PREPARE_STORAGE_RESET })
    expect(prepResponses).toEqual([{ success: true }])
    expect(isPersistWriteLocked()).toBe(true)
    expect(isStorageResetInProgress()).toBe(true)
    expect(restoreTeardown).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(50)
    expect(reloadSpy).not.toHaveBeenCalled()

    const responses2 = await chromeEnv.emitRuntimeMessage({ type: MSG_RESTORE_DATA })
    expect(responses2).toEqual([{ success: true }])
    await vi.advanceTimersByTimeAsync(0)
    expect(reloadSpy).toHaveBeenCalledTimes(1)

    // 场景 3：发起标签页（先停用并标记自发起）连收 MSG_PREPARE_STORAGE_RESET 与 MSG_RESTORE_DATA 均不自伤 reload
    resetStorageLifecycleForTest()
    unlockPersistWrites()
    reloadSpy.mockClear()

    prepareContextForStorageReset()
    markSelfInitiatedStorageReset()
    expect(isSelfInitiatedStorageReset()).toBe(true)

    const selfPrepResponses = await chromeEnv.emitRuntimeMessage({
      type: MSG_PREPARE_STORAGE_RESET,
    })
    const selfRestoreResponses = await chromeEnv.emitRuntimeMessage({ type: MSG_RESTORE_DATA })
    expect(selfPrepResponses).toEqual([{ success: true }])
    expect(selfRestoreResponses).toEqual([{ success: true }])
    await vi.advanceTimersByTimeAsync(50)
    expect(reloadSpy).not.toHaveBeenCalled()
    expect(isSelfInitiatedStorageReset()).toBe(true)

    // 异常未重载路径可显式清除自发起标记
    clearSelfInitiatedStorageReset()
    expect(isSelfInitiatedStorageReset()).toBe(false)
  })

  it("blocks ThemeManager async startViewTransition callback after destroy() from toggling host or writing localStorage", async () => {
    const domEnv = createMockDomEnv()
    const ls = createLocalStorageStub()
    cleanups.push(domEnv.install())
    vi.stubGlobal("localStorage", ls.storage)

    let pendingTransitionCallback: (() => void | Promise<void>) | null = null
    domEnv.window.innerWidth = 1280
    domEnv.window.innerHeight = 720
    domEnv.window.matchMedia = () =>
      ({
        matches: false,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }) as unknown as MediaQueryList
    Object.assign(domEnv.document.documentElement, {
      getAnimations: () => [],
      animate: vi.fn(() => ({ cancel: vi.fn() })),
    })
    Object.assign(domEnv.document, {
      startViewTransition: (cb?: () => void | Promise<void>) => {
        pendingTransitionCallback = cb ?? null
        return {
          ready: Promise.resolve(),
          finished: Promise.resolve(),
          updateCallbackDone: Promise.resolve(),
          skipTransition: vi.fn(),
        }
      },
    })

    const toggleThemeSpy = vi.fn().mockResolvedValue(true)
    const stubAdapter = {
      getSiteId: () => "chatgpt",
      supportsHostThemeSync: () => true,
      acceptsSystemThemePreference: () => false,
      hasCustomToggleTheme: () => false,
      detectHostThemeMode: () => "light" as const,
      detectHostThemePreference: () => "light" as const,
      getNativeThemeCss: () => "",
      toggleTheme: toggleThemeSpy,
    } as unknown as SiteAdapter

    const { ThemeManager } = await import("~core/theme-manager")

    // 1. toggle(event) 创建异步 View Transition 后、回调执行前销毁实例 -> 不得调用 adapter.toggleTheme
    const tm1 = new ThemeManager("light", undefined, stubAdapter)
    const togglePromise = tm1.toggle({ clientX: 100, clientY: 100 })
    expect(pendingTransitionCallback).not.toBeNull()

    tm1.destroy()
    ls.map.clear()
    await pendingTransitionCallback?.()
    await togglePromise

    expect(toggleThemeSpy).not.toHaveBeenCalled()
    expect(ls.map.size).toBe(0)

    // 2. setMode("system", event) 创建异步 View Transition 后、回调执行前销毁实例 -> 不得写宿主 localStorage
    pendingTransitionCallback = null
    const tm2 = new ThemeManager("dark", undefined, stubAdapter)
    const setModePromise = tm2.setMode("system", { clientX: 120, clientY: 120 })
    expect(pendingTransitionCallback).not.toBeNull()

    tm2.destroy()
    ls.map.clear()
    await pendingTransitionCallback?.()
    await setModePromise

    expect(toggleThemeSpy).not.toHaveBeenCalled()
    expect(ls.map.get("theme")).toBeUndefined()
    expect(ls.map.size).toBe(0)
  })

  it("does not invoke WebDAVSyncManager.download onBeforeRestore when remote fetch or validation fails, and invokes it before writing on success", async () => {
    const chromeEnv = createMockChromeEnv()
    cleanups.push(chromeEnv.install())
    vi.stubGlobal("__PLATFORM__", "extension")

    const onBeforeRestore = vi.fn()
    const storageMap = new Map<string, unknown>()
    const stubStorage = {
      get: vi.fn(async (key: string) => storageMap.get(key)),
      set: vi.fn(async (key: string, value: unknown) => {
        storageMap.set(key, value)
      }),
      remove: vi.fn(async (key: string) => {
        storageMap.delete(key)
      }),
      clear: vi.fn(async () => {
        storageMap.clear()
      }),
      getAll: vi.fn(async () => Object.fromEntries(storageMap.entries())),
      watch: vi.fn(() => () => {}),
    }

    const { WebDAVSyncManager } = await import("~core/webdav-sync")
    const baseRuntime = {
      config: {
        enabled: true,
        url: "https://dav.example.com/dav/",
        username: "u",
        password: "p",
        syncMode: "manual" as const,
        syncInterval: 1440,
        remoteDir: "ophel",
      },
      storage: stubStorage as unknown as import("~platform/types").PlatformStorage,
      saveStatus: vi.fn().mockResolvedValue(undefined),
    }

    // 1. 网络失败 (HTTP 500) -> 不触发 onBeforeRestore
    const failedManager = new WebDAVSyncManager({
      ...baseRuntime,
      request: vi.fn().mockResolvedValue(new Response("error", { status: 500 })),
    })
    const failRes = await failedManager.download("ophel_backup_test.json", { onBeforeRestore })
    expect(failRes.success).toBe(false)
    expect(onBeforeRestore).not.toHaveBeenCalled()

    // 2. 格式校验失败 -> 不触发 onBeforeRestore
    const invalidManager = new WebDAVSyncManager({
      ...baseRuntime,
      request: vi.fn().mockResolvedValue(new Response("{not-valid-backup", { status: 200 })),
    })
    const invalidRes = await invalidManager.download("ophel_backup_test.json", { onBeforeRestore })
    expect(invalidRes.success).toBe(false)
    expect(invalidRes.messageKey).toBe("webdavInvalidFormat")
    expect(onBeforeRestore).not.toHaveBeenCalled()

    // 3. 校验通过 -> 严格在 restoreBackupDocument 写入存储之前触发 onBeforeRestore
    const callOrder: string[] = []
    const orderedStorage = {
      ...stubStorage,
      set: vi.fn(async (key: string, value: unknown) => {
        callOrder.push(`storage.set:${key}`)
        storageMap.set(key, value)
      }),
    }
    const validBackup = JSON.stringify({
      version: 4,
      timestamp: "2026-11-29T00:00:00.000Z",
      type: "settings",
      data: {
        settings: { language: "en" },
      },
    })
    const successManager = new WebDAVSyncManager({
      ...baseRuntime,
      storage: orderedStorage as unknown as import("~platform/types").PlatformStorage,
      request: vi.fn().mockResolvedValue(new Response(validBackup, { status: 200 })),
    })
    const successRes = await successManager.download("ophel_backup_test.json", {
      onBeforeRestore: () => {
        callOrder.push("onBeforeRestore")
      },
    })
    expect(successRes.success).toBe(true)
    expect(callOrder[0]).toBe("onBeforeRestore")
    expect(callOrder.some((entry) => entry.startsWith("storage.set:"))).toBe(true)
  })

  it("handles userscript GM_addValueChangeListener cross-tab sync and guards against local/invalid/self events", async () => {
    const domEnv = createMockDomEnv()
    const gmEnv = createMockGmEnv()
    cleanups.push(gmEnv.install())
    cleanups.push(domEnv.install())
    vi.stubGlobal("__PLATFORM__", "userscript")

    const reloadSpy = vi.fn()
    domEnv.window.location.reload = reloadSpy

    const {
      handleUserscriptRemoteStorageChange,
      isStorageResetInProgress,
      markSelfInitiatedStorageReset,
      prepareContextForStorageReset,
      registerStorageResetListener,
      resetStorageLifecycleForTest,
    } = await import("~core/storage-lifecycle")
    const { isPersistWriteLocked, unlockPersistWrites } = await import("~stores/chrome-adapter")

    gmEnv.GM_addValueChangeListener(CLEAR_ALL_FLAG_KEY, handleUserscriptRemoteStorageChange)
    gmEnv.GM_addValueChangeListener(RESTORE_FLAG_KEY, handleUserscriptRemoteStorageChange)

    // 1. 同页写入（remote === false）不触发 reload
    const localTeardown = vi.fn()
    registerStorageResetListener(localTeardown)
    gmEnv.GM_setValue(CLEAR_ALL_FLAG_KEY, Date.now())
    expect(reloadSpy).not.toHaveBeenCalled()
    expect(localTeardown).not.toHaveBeenCalled()

    // 2. 删除键或非数字值（newValue === undefined / string）不触发 reload
    gmEnv.emitRemoteValueChange(CLEAR_ALL_FLAG_KEY, 123, undefined)
    gmEnv.emitRemoteValueChange(RESTORE_FLAG_KEY, undefined, "invalid")
    expect(reloadSpy).not.toHaveBeenCalled()

    // 3. 远端标签页写入 CLEAR_ALL_FLAG_KEY (remote === true, number) -> 立即锁写盘、停用并 reload
    gmEnv.emitRemoteValueChange(CLEAR_ALL_FLAG_KEY, undefined, Date.now())
    expect(isPersistWriteLocked()).toBe(true)
    expect(isStorageResetInProgress()).toBe(true)
    expect(localTeardown).toHaveBeenCalledTimes(1)
    expect(reloadSpy).toHaveBeenCalledTimes(1)

    // 4. 远端标签页写入 RESTORE_FLAG_KEY -> 同样生效
    resetStorageLifecycleForTest()
    unlockPersistWrites()
    reloadSpy.mockClear()
    const restoreTeardown = vi.fn()
    registerStorageResetListener(restoreTeardown)

    gmEnv.emitRemoteValueChange(RESTORE_FLAG_KEY, undefined, Date.now())
    expect(isPersistWriteLocked()).toBe(true)
    expect(restoreTeardown).toHaveBeenCalledTimes(1)
    expect(reloadSpy).toHaveBeenCalledTimes(1)

    // 5. 自发起上下文即便误收 remote === true 事件也不抢先 reload
    resetStorageLifecycleForTest()
    unlockPersistWrites()
    reloadSpy.mockClear()
    prepareContextForStorageReset()
    markSelfInitiatedStorageReset()

    gmEnv.emitRemoteValueChange(CLEAR_ALL_FLAG_KEY, undefined, Date.now())
    expect(reloadSpy).not.toHaveBeenCalled()
  })

  it("executes UI onBeforeRestore before restoreBackupDocument on extension runtime-less WebDAV proxy path and handles fetch/write errors safely", async () => {
    vi.useFakeTimers()
    const domEnv = createMockDomEnv()
    const chromeEnv = createMockChromeEnv()
    cleanups.push(chromeEnv.install())
    cleanups.push(domEnv.install())
    vi.stubGlobal("__PLATFORM__", "extension")

    const { WebDAVBackupService } = await import("~core/webdav-backup")
    const { extensionStorage } = await import("~platform/extension/storage")
    const { WebDAVSyncManager } = await import("~core/webdav-sync")
    const { useConversationsStore } = await import("~stores/conversations-store")
    const { isPersistWriteLocked, unlockPersistWrites } = await import("~stores/chrome-adapter")
    const {
      clearSelfInitiatedStorageReset,
      isSelfInitiatedStorageReset,
      isStorageResetInProgress,
      markSelfInitiatedStorageReset,
      prepareContextForStorageReset,
      resetStorageLifecycleForTest,
    } = await import("~core/storage-lifecycle")

    await vi.waitFor(() => {
      expect(useConversationsStore.getState()._hasHydrated).toBe(true)
    })

    const mockWebdavConfig = {
      enabled: true,
      url: "https://dav.example.com/dav/",
      username: "u",
      password: "p",
      syncMode: "manual" as const,
      syncInterval: 1440,
      remoteDir: "ophel",
    }

    let remoteResponseFactory: () => Response = () => new Response("server error", { status: 500 })
    const backgroundService = new WebDAVBackupService({
      storage: extensionStorage,
      request: vi.fn(async () => remoteResponseFactory()),
    })

    const aiTabPrepareSpy = vi.fn()
    chromeEnv.chrome.runtime.onMessage.addListener((rawMessage, _sender, sendResponse) => {
      const msg = rawMessage as {
        type?: string
        config?: typeof mockWebdavConfig
        fileName?: string
        backupData?: BackupDocument
      }
      if (msg.type === MSG_WEBDAV_FETCH_BACKUP && msg.config) {
        void backgroundService.fetchBackupForRestore(msg.config, msg.fileName).then(sendResponse)
        return true
      }
      if (msg.type === MSG_WEBDAV_COMMIT_RESTORE && msg.backupData) {
        void backgroundService.commitBackupForRestore(msg.backupData).then(sendResponse)
        return true
      }
      if (msg.type === MSG_PREPARE_STORAGE_RESET) {
        aiTabPrepareSpy()
        sendResponse({ success: true, tabs: 1 })
        return true
      }
      return false
    })

    const configStore = {
      getConfig: () => mockWebdavConfig,
      saveConfig: vi.fn(),
    }

    const createUiOnBeforeRestore = () =>
      vi.fn(async () => {
        prepareContextForStorageReset()
        markSelfInitiatedStorageReset()
        const prep = (await chromeEnv.chrome.runtime.sendMessage({
          type: MSG_PREPARE_STORAGE_RESET,
        })) as { success?: boolean; error?: string }
        if (!prep?.success) {
          throw new Error(prep?.error || "Failed to prepare pages for restore")
        }
      })

    // 1. 拉取失败 (HTTP 500) -> 不触发 onBeforeRestore、不锁 Options 写盘、不向 AI 页广播停用
    const onBeforeFail = createUiOnBeforeRestore()
    const managerFail = new WebDAVSyncManager(undefined, configStore)
    const failRes = await managerFail.download("ophel_backup_test.json", {
      onBeforeRestore: onBeforeFail,
    })
    expect(failRes.success).toBe(false)
    expect(onBeforeFail).not.toHaveBeenCalled()
    expect(aiTabPrepareSpy).not.toHaveBeenCalled()
    expect(isPersistWriteLocked()).toBe(false)
    expect(isStorageResetInProgress()).toBe(false)

    // 2. 格式校验失败 -> 同样不触发 onBeforeRestore、不锁写盘、不广播停用
    remoteResponseFactory = () => new Response("{not-valid-json", { status: 200 })
    const onBeforeInvalid = createUiOnBeforeRestore()
    const managerInvalid = new WebDAVSyncManager(undefined, configStore)
    const invalidRes = await managerInvalid.download("ophel_backup_test.json", {
      onBeforeRestore: onBeforeInvalid,
    })
    expect(invalidRes.success).toBe(false)
    expect(invalidRes.messageKey).toBe("webdavInvalidFormat")
    expect(onBeforeInvalid).not.toHaveBeenCalled()
    expect(aiTabPrepareSpy).not.toHaveBeenCalled()
    expect(isPersistWriteLocked()).toBe(false)
    expect(isStorageResetInProgress()).toBe(false)

    // 3. 拉取与校验成功 -> Options 80ms 挂起 conversations 尾写被 onBeforeRestore 锁盘丢弃，绝不覆写恢复结果
    useConversationsStore.getState().applyConversationChanges({
      upserts: [
        {
          id: "stale_local_conv",
          siteId: "chatgpt",
          siteInstanceKey: "chatgpt",
          cid: "default",
          title: "Stale Local",
          url: "https://chatgpt.com/c/stale_local_conv",
          folderId: "inbox",
          pinned: false,
          createdAt: 1000,
          updatedAt: 1000,
        },
      ],
    })

    const validBackupPayload = JSON.stringify({
      version: 4,
      timestamp: "2026-11-29T06:00:00.000Z",
      type: "full",
      data: {
        conversations: {
          conversations: {
            restored_conv: {
              id: "restored_conv",
              siteId: "chatgpt",
              siteInstanceKey: "chatgpt",
              cid: "default",
              title: "Restored Backup",
              url: "https://chatgpt.com/c/restored_conv",
              folderId: "inbox",
              pinned: false,
              createdAt: 2000,
              updatedAt: 2000,
            },
          },
          lastUsedFolderId: "inbox",
          initialSyncStates: {},
        },
      },
    })
    remoteResponseFactory = () => new Response(validBackupPayload, { status: 200 })

    const origSet = chromeEnv.chrome.storage.local.set
    let lockStateAtRestoreWrite: boolean | undefined
    const setSpy = vi
      .spyOn(chromeEnv.chrome.storage.local, "set")
      .mockImplementation(async (items, callback) => {
        if ("conversations" in items) {
          lockStateAtRestoreWrite = isPersistWriteLocked()
        }
        return origSet(items, callback)
      })

    const onBeforeSuccess = createUiOnBeforeRestore()
    const managerSuccess = new WebDAVSyncManager(undefined, configStore)
    const successRes = await managerSuccess.download("ophel_backup_ok.json", {
      onBeforeRestore: onBeforeSuccess,
    })

    expect(successRes.success).toBe(true)
    expect(onBeforeSuccess).toHaveBeenCalledTimes(1)
    expect(aiTabPrepareSpy).toHaveBeenCalledTimes(1)
    expect(lockStateAtRestoreWrite).toBe(true)
    expect(isPersistWriteLocked()).toBe(true)
    expect(isStorageResetInProgress()).toBe(true)

    // 推进 80ms 防抖窗口，确认挂起旧数据未覆写刚恢复的备份
    await vi.advanceTimersByTimeAsync(200)
    const savedConversationsRaw = chromeEnv.localData.get("conversations") as string
    expect(savedConversationsRaw).toContain("restored_conv")
    expect(savedConversationsRaw).not.toContain("stale_local_conv")
    expect(
      (chromeEnv.localData.get(WEBDAV_BACKUP_STATUS_STORAGE_KEY) as { lastSyncStatus?: string })
        ?.lastSyncStatus,
    ).toBe("success")

    // 4. onBeforeRestore 成功后若 restoreBackupDocument 写盘抛错（如 QuotaExceededError）：
    //    Options 页保持 isStorageResetInProgress() === true（展示刷新提示）且可清理 selfInitiated 标记
    resetStorageLifecycleForTest()
    unlockPersistWrites()
    aiTabPrepareSpy.mockClear()
    setSpy.mockImplementation(async (items, callback) => {
      if ("conversations" in items) {
        throw new Error("QuotaExceededError")
      }
      return origSet(items, callback)
    })

    const consoleErrSpy = vi.spyOn(console, "error").mockImplementation(() => {})
    const onBeforeWriteFail = createUiOnBeforeRestore()
    const managerWriteFail = new WebDAVSyncManager(undefined, configStore)
    const writeFailRes = await managerWriteFail.download("ophel_backup_fail_write.json", {
      onBeforeRestore: onBeforeWriteFail,
    })

    expect(writeFailRes.success).toBe(false)
    expect(writeFailRes.messageKey).toBe("webdavDownloadFailed")
    expect(onBeforeWriteFail).toHaveBeenCalledTimes(1)
    expect(aiTabPrepareSpy).toHaveBeenCalledTimes(1)
    expect(isStorageResetInProgress()).toBe(true)
    expect(isSelfInitiatedStorageReset()).toBe(true)
    clearSelfInitiatedStorageReset()
    expect(isSelfInitiatedStorageReset()).toBe(false)
    expect(consoleErrSpy).toHaveBeenCalled()
    expect(
      (chromeEnv.localData.get(WEBDAV_BACKUP_STATUS_STORAGE_KEY) as { lastSyncStatus?: string })
        ?.lastSyncStatus,
    ).toBe("failed")
  })

  it("executes onBeforeRestore before GM_setValue on userscript runtime-less WebDAV proxy path and skips it on failure", async () => {
    const gmEnv = createMockGmEnv()
    cleanups.push(gmEnv.install())
    vi.stubGlobal("__PLATFORM__", "userscript")
    vi.stubGlobal("GM_info", { script: { version: "1.3.7" } })

    const tabState: Record<string, unknown> = {}
    vi.stubGlobal("GM_getTab", (cb: (tab: Record<string, unknown>) => void) => cb(tabState))
    vi.stubGlobal("GM_saveTab", (tab: Record<string, unknown>) => {
      Object.assign(tabState, tab)
    })
    vi.stubGlobal("GM_getTabs", (cb: (tabs: Record<string, Record<string, unknown>>) => void) =>
      cb({ self: tabState }),
    )

    const callOrder: string[] = []
    let nextResponse = { status: 500, statusText: "Server Error", responseText: "error" }
    vi.stubGlobal(
      "GM_xmlhttpRequest",
      (details: {
        onload?: (res: {
          status: number
          statusText: string
          responseText: string
          responseHeaders: string
        }) => void
      }) => {
        details.onload?.({
          ...nextResponse,
          responseHeaders: "content-type: application/json\r\n",
        })
      },
    )

    vi.doMock("~platform/impl", async () => import("~platform/userscript/index"))
    const { WebDAVSyncManager } = await import("~core/webdav-sync")

    const configStore = {
      getConfig: () => ({
        enabled: true,
        url: "https://dav.example.com/dav/",
        username: "u",
        password: "p",
        syncMode: "manual" as const,
        syncInterval: 1440,
        remoteDir: "ophel",
      }),
      saveConfig: vi.fn(),
    }

    // 1. 远端失败 -> 不触发 onBeforeRestore，不写 settings 到 GM_setValue
    const onBeforeFail = vi.fn(() => {
      callOrder.push("onBeforeRestore:fail")
    })
    const failManager = new WebDAVSyncManager(undefined, configStore)
    const failRes = await failManager.download("ophel_backup_us.json", {
      onBeforeRestore: onBeforeFail,
    })
    expect(failRes.success).toBe(false)
    expect(onBeforeFail).not.toHaveBeenCalled()
    expect(gmEnv.data.has("settings")).toBe(false)

    // 2. 远端校验成功 -> 先执行 onBeforeRestore，再经 GM_setValue 写入恢复数据
    const origGmSetValue = globalThis.GM_setValue
    vi.stubGlobal("GM_setValue", (key: string, value: unknown) => {
      if (key === "settings") {
        callOrder.push(`GM_setValue:${key}`)
      }
      origGmSetValue(key, value)
    })

    nextResponse = {
      status: 200,
      statusText: "OK",
      responseText: JSON.stringify({
        version: 4,
        timestamp: "2026-11-29T06:00:00.000Z",
        type: "settings",
        data: {
          settings: { language: "ja" },
        },
      }),
    }

    const okManager = new WebDAVSyncManager(undefined, configStore)
    const okRes = await okManager.download("ophel_backup_us.json", {
      onBeforeRestore: () => {
        callOrder.push("onBeforeRestore:success")
      },
    })
    expect(okRes.success).toBe(true)
    expect(callOrder).toEqual(["onBeforeRestore:success", "GM_setValue:settings"])
    expect(String(gmEnv.data.get("settings"))).toContain('"language":"ja"')
    expect(
      (gmEnv.data.get(WEBDAV_BACKUP_STATUS_STORAGE_KEY) as { lastSyncStatus?: string })
        ?.lastSyncStatus,
    ).toBe("success")
  })

  it("prevents cross-process syncing status regression and blocks concurrent runScheduled() during two-step settings restore (T4)", async () => {
    const domEnv = createMockDomEnv()
    const autoWebdavConfig = {
      enabled: true,
      url: "https://dav.example.com/dav/",
      username: "u",
      password: "p",
      syncMode: "auto" as const,
      syncInterval: 60,
      remoteDir: "ophel",
    }
    const chromeEnv = createMockChromeEnv({
      [PERSISTED_SETTINGS_STORAGE_KEY]: JSON.stringify({
        state: {
          settings: {
            language: "zh-CN",
            webdav: autoWebdavConfig,
          },
        },
        version: 0,
      }),
      [WEBDAV_BACKUP_STATE_KEY]: {
        deviceId: "dev-1",
        scheduleKey: JSON.stringify(["https://dav.example.com/dav/", "u", "ophel", 60]),
        // 已到期，若未被 running 锁拦截则 runScheduled 会直接触发上传
        nextBackupAt: Date.now() - 10_000,
      },
    })
    cleanups.push(chromeEnv.install())
    cleanups.push(domEnv.install())
    vi.stubGlobal("__PLATFORM__", "extension")

    // 注入 1-tick 异步 storage.get 延迟，主动放大微任务交错窗口（复现原 T4 竞态条件）
    const origGet = chromeEnv.chrome.storage.local.get
    chromeEnv.chrome.storage.local.get = async (keys, callback) => {
      await Promise.resolve()
      return origGet(keys, callback)
    }

    const statusWriteSequence: Array<string | undefined> = []
    const origSet = chromeEnv.chrome.storage.local.set
    let concurrentRunScheduledPromise: Promise<unknown> | null = null
    let statusAtStep2Start: string | undefined

    const requestSpy = vi.fn(async (method: string) => {
      if (method === "GET") {
        return new Response(
          JSON.stringify({
            version: 4,
            timestamp: "2026-11-29T06:00:00.000Z",
            type: "settings",
            data: {
              settings: {
                language: "ja",
                webdav: { ...autoWebdavConfig, syncMode: "manual", enabled: false },
              },
            },
          }),
          { status: 200 },
        )
      }
      throw new Error(`Unexpected WebDAV method during restore: ${method}`)
    })

    const { WebDAVBackupService } = await import("~core/webdav-backup")
    const { extensionStorage } = await import("~platform/extension/storage")
    const { extensionWebDAV } = await import("~platform/extension/webdav")
    const { prepareContextForStorageReset, markSelfInitiatedStorageReset } = await import(
      "~core/storage-lifecycle"
    )

    const backgroundService = new WebDAVBackupService({
      storage: extensionStorage,
      request: requestSpy,
    })

    // 接入与 background.ts:245-250 / webdav-backup.ts:24-45 一致的 onChanged -> scheduleWebDAVBackup 链
    let scheduling = Promise.resolve()
    const scheduleWebDAVBackup = () => {
      scheduling = scheduling
        .then(async () => {
          await backgroundService.getNextBackupAt()
        })
        .catch(() => {})
    }
    chromeEnv.chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== "local") return
      if (changes[PERSISTED_SETTINGS_STORAGE_KEY]) {
        scheduleWebDAVBackup()
      }
    })

    chromeEnv.chrome.storage.local.set = async (items, callback) => {
      if (WEBDAV_BACKUP_STATUS_STORAGE_KEY in items) {
        const status = items[WEBDAV_BACKUP_STATUS_STORAGE_KEY] as { lastSyncStatus?: string }
        statusWriteSequence.push(status?.lastSyncStatus)
      }
      const res = await origSet(items, callback)
      // 当 Step 2 落盘 settings 时并发触发 runScheduled()，验证其被 running 互斥锁严格阻塞
      if (PERSISTED_SETTINGS_STORAGE_KEY in items && !concurrentRunScheduledPromise) {
        concurrentRunScheduledPromise = backgroundService.runScheduled()
      }
      return res
    }

    chromeEnv.chrome.runtime.onMessage.addListener((rawMessage, _sender, sendResponse) => {
      const msg = rawMessage as {
        type?: string
        config?: typeof autoWebdavConfig
        fileName?: string
        backupData?: BackupDocument
      }
      if (msg.type === MSG_WEBDAV_FETCH_BACKUP && msg.config) {
        void backgroundService.fetchBackupForRestore(msg.config, msg.fileName).then(sendResponse)
        return true
      }
      if (msg.type === MSG_WEBDAV_COMMIT_RESTORE && msg.backupData) {
        void backgroundService.commitBackupForRestore(msg.backupData).then(sendResponse)
        return true
      }
      return false
    })

    const result = await extensionWebDAV.runAction(
      "download",
      autoWebdavConfig,
      "ophel_backup_settings.json",
      {
        onBeforeRestore: () => {
          statusAtStep2Start = (
            chromeEnv.localData.get(WEBDAV_BACKUP_STATUS_STORAGE_KEY) as
              | { lastSyncStatus?: string }
              | undefined
          )?.lastSyncStatus
          prepareContextForStorageReset()
          markSelfInitiatedStorageReset()
        },
      },
    )

    // 等待全部由 onChanged 触发的异步 getNextBackupAt 调度收口完成
    await scheduling
    const scheduledResult = await concurrentRunScheduledPromise

    expect(result.success).toBe(true)
    expect(statusAtStep2Start).not.toBe("syncing")
    expect(statusWriteSequence).not.toContain("failed")
    expect(statusWriteSequence[statusWriteSequence.length - 1]).toBe("success")
    expect(
      (chromeEnv.localData.get(WEBDAV_BACKUP_STATUS_STORAGE_KEY) as { lastSyncStatus?: string })
        ?.lastSyncStatus,
    ).toBe("success")
    expect(scheduledResult).toBeNull()
    expect(requestSpy).toHaveBeenCalledTimes(1)
    expect(requestSpy).toHaveBeenCalledWith(
      "GET",
      expect.any(String),
      undefined,
      expect.any(Object),
    )
    expect(String(chromeEnv.localData.get(PERSISTED_SETTINGS_STORAGE_KEY))).toContain(
      '"language":"ja"',
    )
  })

  it("rejects missing or malformed backupData in extensionWebDAV.runAction before invoking onBeforeRestore or locking PersistWriteGate (T3a)", async () => {
    const domEnv = createMockDomEnv()
    const chromeEnv = createMockChromeEnv()
    cleanups.push(chromeEnv.install())
    cleanups.push(domEnv.install())
    vi.stubGlobal("__PLATFORM__", "extension")

    const { extensionWebDAV } = await import("~platform/extension/webdav")
    const { isPersistWriteLocked } = await import("~stores/chrome-adapter")
    const { isStorageResetInProgress } = await import("~core/storage-lifecycle")

    const mockConfig = {
      enabled: true,
      url: "https://dav.example.com/dav/",
      username: "u",
      password: "p",
      syncMode: "manual" as const,
      syncInterval: 1440,
      remoteDir: "ophel",
    }

    const payloads: Array<Record<string, unknown>> = [
      { success: true, fileName: "missing-data.json" },
      {
        success: true,
        fileName: "bad-version.json",
        backupData: { version: 999, timestamp: "2026-11-29T00:00:00Z", type: "full", data: {} },
      },
      {
        success: true,
        fileName: "bad-settings-shape.json",
        backupData: {
          version: 4,
          timestamp: "2026-11-29T00:00:00Z",
          type: "settings",
          data: { settings: "invalid" },
        },
      },
    ]

    let payloadIndex = 0
    const aiTabPrepareSpy = vi.fn()
    const commitSpy = vi.fn()
    chromeEnv.chrome.runtime.onMessage.addListener((rawMessage, _sender, sendResponse) => {
      const msg = rawMessage as { type?: string }
      if (msg.type === MSG_WEBDAV_FETCH_BACKUP) {
        sendResponse(payloads[payloadIndex++])
        return true
      }
      if (msg.type === MSG_PREPARE_STORAGE_RESET) {
        aiTabPrepareSpy()
        sendResponse({ success: true })
        return true
      }
      if (msg.type === MSG_WEBDAV_COMMIT_RESTORE) {
        commitSpy()
        sendResponse({ success: true })
        return true
      }
      return false
    })

    const consoleErrSpy = vi.spyOn(console, "error").mockImplementation(() => {})
    const onBeforeRestore = vi.fn()

    for (const _ of payloads) {
      const res = await extensionWebDAV.runAction("download", mockConfig, "test.json", {
        onBeforeRestore,
      })
      expect(res).toEqual({ success: false, messageKey: "webdavInvalidFormat" })
      expect(onBeforeRestore).not.toHaveBeenCalled()
      expect(aiTabPrepareSpy).not.toHaveBeenCalled()
      expect(commitSpy).not.toHaveBeenCalled()
      expect(isPersistWriteLocked()).toBe(false)
      expect(isStorageResetInProgress()).toBe(false)
      expect(
        (chromeEnv.localData.get(WEBDAV_BACKUP_STATUS_STORAGE_KEY) as { lastSyncStatus?: string })
          ?.lastSyncStatus,
      ).toBe("failed")
    }

    expect(consoleErrSpy).toHaveBeenCalled()
  })

  it("leases Step 1 -> Step 2 async onBeforeRestore window against runScheduled() and releases lease on commit, failure, or 15s TTL expiry (T4-D)", async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-11-29T06:00:00.000Z"))

    const domEnv = createMockDomEnv()
    const autoWebdavConfig = {
      enabled: true,
      url: "https://dav.example.com/dav/",
      username: "u",
      password: "p",
      syncMode: "auto" as const,
      syncInterval: 60,
      remoteDir: "ophel",
    }
    const scheduleKey = JSON.stringify(["https://dav.example.com/dav/", "u", "ophel", 60])
    const chromeEnv = createMockChromeEnv({
      [PERSISTED_SETTINGS_STORAGE_KEY]: JSON.stringify({
        state: {
          settings: {
            language: "zh-CN",
            webdav: autoWebdavConfig,
          },
        },
        version: 0,
      }),
      conversations: JSON.stringify({
        state: {
          conversations: {
            stale_local_conv: {
              id: "stale_local_conv",
              siteId: "chatgpt",
              siteInstanceKey: "chatgpt",
              cid: "default",
              title: "Stale Local",
              url: "https://chatgpt.com/c/stale_local_conv",
              folderId: "inbox",
              pinned: false,
              createdAt: 1000,
              updatedAt: 1000,
            },
          },
          lastUsedFolderId: "inbox",
          initialSyncStates: {},
        },
        version: 0,
      }),
      [WEBDAV_BACKUP_STATE_KEY]: {
        deviceId: "dev-1",
        scheduleKey,
        nextBackupAt: Date.now() - 10_000,
      },
    })
    cleanups.push(chromeEnv.install())
    cleanups.push(domEnv.install())
    vi.stubGlobal("__PLATFORM__", "extension")

    const validBackupPayload = JSON.stringify({
      version: 4,
      timestamp: "2026-11-29T06:00:00.000Z",
      type: "full",
      data: {
        settings: {
          language: "ja",
          webdav: autoWebdavConfig,
        },
        conversations: {
          conversations: {
            restored_conv: {
              id: "restored_conv",
              siteId: "chatgpt",
              siteInstanceKey: "chatgpt",
              cid: "default",
              title: "Restored Backup",
              url: "https://chatgpt.com/c/restored_conv",
              folderId: "inbox",
              pinned: false,
              createdAt: 2000,
              updatedAt: 2000,
            },
          },
          lastUsedFolderId: "inbox",
          initialSyncStates: {},
        },
      },
    })

    let getResponseFactory: () => Response = () => new Response("server error", { status: 500 })
    let canRequestAllowed = true
    const requestMethods: string[] = []
    const requestSpy = vi.fn(async (method: string) => {
      requestMethods.push(method)
      if (method === "GET") return getResponseFactory()
      if (method === "MKCOL" || method === "PUT") return new Response(null, { status: 201 })
      if (method === "PROPFIND") {
        return new Response('<D:multistatus xmlns:D="DAV:"></D:multistatus>', { status: 207 })
      }
      throw new Error(`Unexpected WebDAV method: ${method}`)
    })

    const { WebDAVBackupService } = await import("~core/webdav-backup")
    const { extensionStorage } = await import("~platform/extension/storage")
    const { extensionWebDAV } = await import("~platform/extension/webdav")
    const {
      markSelfInitiatedStorageReset,
      prepareContextForStorageReset,
      resetStorageLifecycleForTest,
    } = await import("~core/storage-lifecycle")
    const { unlockPersistWrites } = await import("~stores/chrome-adapter")

    const backgroundService = new WebDAVBackupService({
      storage: extensionStorage,
      request: requestSpy,
      canRequest: async () => canRequestAllowed,
    })

    let aiTabPrepareCalls = 0
    let resolvePrepareResponse: ((res: { success: boolean; tabs: number }) => void) | null = null
    chromeEnv.chrome.runtime.onMessage.addListener((rawMessage, _sender, sendResponse) => {
      const msg = rawMessage as {
        type?: string
        config?: typeof autoWebdavConfig
        fileName?: string
        backupData?: BackupDocument
      }
      if (msg.type === MSG_WEBDAV_FETCH_BACKUP && msg.config) {
        void backgroundService.fetchBackupForRestore(msg.config, msg.fileName).then(sendResponse)
        return true
      }
      if (msg.type === MSG_WEBDAV_COMMIT_RESTORE && msg.backupData) {
        void backgroundService.commitBackupForRestore(msg.backupData).then(sendResponse)
        return true
      }
      if (msg.type === MSG_PREPARE_STORAGE_RESET) {
        aiTabPrepareCalls++
        if (resolvePrepareResponse) {
          sendResponse({ success: true, tabs: 1 })
        } else {
          resolvePrepareResponse = sendResponse as (res: { success: boolean; tabs: number }) => void
        }
        return true
      }
      return false
    })

    // 1. Step 1 失败路径（HTTP 500 与 canRequest 拒签）均不持有租约，runScheduled() 仍可正常执行
    const failedFetchRes = await backgroundService.fetchBackupForRestore(
      autoWebdavConfig,
      "fail.json",
    )
    expect(failedFetchRes.success).toBe(false)
    const scheduledAfterHttpFail = await backgroundService.runScheduled()
    expect(scheduledAfterHttpFail?.success).toBe(true)
    expect(requestMethods).toContain("PUT")

    // 重置到期时间并验证 canRequest 拒签同样不持有租约
    requestMethods.length = 0
    await extensionStorage.set(WEBDAV_BACKUP_STATE_KEY, {
      deviceId: "dev-1",
      scheduleKey,
      nextBackupAt: Date.now() - 1_000,
    })
    canRequestAllowed = false
    const deniedFetchRes = await backgroundService.fetchBackupForRestore(
      autoWebdavConfig,
      "denied.json",
    )
    expect(deniedFetchRes).toEqual({
      success: false,
      result: { success: false, messageKey: "webdavPermissionDenied" },
    })
    canRequestAllowed = true
    const scheduledAfterDenied = await backgroundService.runScheduled()
    expect(scheduledAfterDenied?.success).toBe(true)
    expect(requestMethods).toContain("PUT")

    // 2. 核心 T4-D 窗口：Step 1 成功后进入 onBeforeRestore() 异步等待 MSG_PREPARE_STORAGE_RESET 期间
    requestMethods.length = 0
    await extensionStorage.set(WEBDAV_BACKUP_STATE_KEY, {
      deviceId: "dev-1",
      scheduleKey,
      nextBackupAt: Date.now() - 1_000,
    })
    getResponseFactory = () => new Response(validBackupPayload, { status: 200 })

    let onBeforeEntered!: () => void
    const onBeforeEnteredPromise = new Promise<void>((resolve) => {
      onBeforeEntered = resolve
    })
    resolvePrepareResponse = null

    const downloadPromise = extensionWebDAV.runAction(
      "download",
      autoWebdavConfig,
      "ophel_backup_ok.json",
      {
        onBeforeRestore: async () => {
          prepareContextForStorageReset()
          markSelfInitiatedStorageReset()
          onBeforeEntered()
          const prep = (await chromeEnv.chrome.runtime.sendMessage({
            type: MSG_PREPARE_STORAGE_RESET,
          })) as { success?: boolean }
          if (!prep?.success) {
            throw new Error("prepare failed")
          }
        },
      },
    )

    // 等 UI 进入 onBeforeRestore 并挂起在 MSG_PREPARE_STORAGE_RESET 异步返回前
    await onBeforeEnteredPromise
    await vi.waitFor(() => {
      expect(aiTabPrepareCalls).toBe(1)
      expect(resolvePrepareResponse).not.toBeNull()
    })

    // 在交接异步窗口内触发后台闹钟 runScheduled()：必须主动让位返回 null 且不发起 PUT 上传旧数据
    const scheduledDuringWindow = await backgroundService.runScheduled()
    expect(scheduledDuringWindow).toBeNull()
    expect(requestMethods).toEqual(["GET"])

    // 放行 MSG_PREPARE_STORAGE_RESET，让 UI 发送 MSG_WEBDAV_COMMIT_RESTORE 完成恢复
    resolvePrepareResponse!({ success: true, tabs: 1 })
    const restoreRes = await downloadPromise
    expect(restoreRes.success).toBe(true)
    expect(requestMethods).toEqual(["GET"])
    expect(String(chromeEnv.localData.get(PERSISTED_SETTINGS_STORAGE_KEY))).toContain(
      '"language":"ja"',
    )
    expect(String(chromeEnv.localData.get("conversations"))).toContain("restored_conv")
    expect(String(chromeEnv.localData.get("conversations"))).not.toContain("stale_local_conv")
    expect(
      (chromeEnv.localData.get(WEBDAV_BACKUP_STATUS_STORAGE_KEY) as { lastSyncStatus?: string })
        ?.lastSyncStatus,
    ).toBe("success")

    // 3. commitBackupForRestore 完成后立即消费租约，runScheduled() 立即可用（不需等 15s）
    requestMethods.length = 0
    await extensionStorage.set(WEBDAV_BACKUP_STATE_KEY, {
      deviceId: "dev-1",
      scheduleKey,
      nextBackupAt: Date.now() - 1_000,
    })
    const scheduledAfterCommit = await backgroundService.runScheduled()
    expect(scheduledAfterCommit?.success).toBe(true)
    expect(requestMethods).toContain("PUT")

    // 4. Step 1 成功后若未进入 Step 2：runManual 与 fetchBackupForRestore 不被死锁，且 15s TTL 过期后 runScheduled() 自动恢复
    resetStorageLifecycleForTest()
    unlockPersistWrites()
    requestMethods.length = 0
    await extensionStorage.set(WEBDAV_BACKUP_STATE_KEY, {
      deviceId: "dev-1",
      scheduleKey,
      nextBackupAt: Date.now() - 1_000,
    })

    const orphanFetch = await backgroundService.fetchBackupForRestore(
      autoWebdavConfig,
      "orphan.json",
    )
    expect(orphanFetch.success).toBe(true)
    expect(await backgroundService.runScheduled()).toBeNull()

    // 手动操作与重新拉取均不被 pendingRestoreUntil 死锁
    const manualDuringLease = await backgroundService.runManual("upload", autoWebdavConfig)
    expect(manualDuringLease.success).toBe(true)
    expect(manualDuringLease.messageKey).not.toBe("webdavBusy")

    const refetchDuringLease = await backgroundService.fetchBackupForRestore(
      autoWebdavConfig,
      "orphan-retry.json",
    )
    expect(refetchDuringLease.success).toBe(true)
    expect(await backgroundService.runScheduled()).toBeNull()

    // 推进超过 RESTORE_COMMIT_LEASE_MS (15_000ms) -> 租约过期，runScheduled() 自动恢复
    requestMethods.length = 0
    vi.advanceTimersByTime(15_001)
    const scheduledAfterTtl = await backgroundService.runScheduled()
    expect(scheduledAfterTtl?.success).toBe(true)
    expect(requestMethods).toContain("PUT")
  })
})
