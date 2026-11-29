import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { SiteAdapter } from "~adapters/base"
import { SITE_IDS } from "~constants/defaults"
import {
  createMockChromeEnv,
  createMockDomEnv,
  type MockChromeEnv,
  type MockDomEnv,
} from "../../test-utils/mocks"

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

function createModuleInitAdapter(options?: {
  enhancementMode?: "full" | "minimal"
  mermaidSupportMode?: "native" | "fallback"
}): SiteAdapter {
  let currentHostMode: "light" | "dark" = "light"
  const toggleThemeSpy = vi.fn().mockImplementation(async (target: "light" | "dark" | "system") => {
    if (target === "light" || target === "dark") {
      currentHostMode = target
    }
    return true
  })
  return {
    getSiteId: () => SITE_IDS.CHATGPT,
    getName: () => "ChatGPT",
    getSiteSettingsKey: () => "chatgpt",
    getEnhancementMode: () => options?.enhancementMode ?? "full",
    getAssistantMermaidSupportMode: () => options?.mermaidSupportMode ?? "fallback",
    supportsHostThemeSync: () => true,
    hasCustomToggleTheme: () => false,
    acceptsSystemThemePreference: () => false,
    detectHostThemeMode: () => currentHostMode,
    detectHostThemePreference: () => currentHostMode,
    getNativeThemeCss: () => "",
    toggleTheme: toggleThemeSpy,
    setNetworkGenerationState: () => {},
    usesShadowDOM: () => false,
    shouldInjectIntoShadow: () => false,
    getCapabilities: () => ({}),
    getWidthSelectors: () => [{ selector: "main", property: "max-width" }],
    getUserQueryWidthSelectors: () => [],
    getPanelAvoidanceConfig: () => null,
    getZenModeConfig: () => null,
    getCleanModeConfig: () => null,
    getAutoHideInputConfig: () => null,
    getMarkdownFixerConfig: () => ({
      selector: ".markdown",
      fixParagraph: true,
    }),
    getModelLockConfig: () => ({
      selector: "button",
    }),
    getObserveTarget: () => null,
    getScrollContainer: () => null,
    getChatContentSelectors: () => [".markdown"],
    getUserQuerySelector: () => ".user-query",
    getResponseContainerSelector: () => ".response",
    getExportConfig: () => ({
      assistantResponseSelector: ".response",
      userQuerySelector: ".user-query",
    }),
    getThemeColors: () => ({ primary: "#2563eb", secondary: "#34a853" }),
    hasFeatureCapability: () => false,
    supportsFormulaCopy: () => false,
    supportsTableCopy: () => false,
    isSharePage: () => false,
    isNewConversation: () => false,
    getConversationTitle: () => null,
    getSessionName: () => null,
    getCurrentCid: () => "",
    getSessionId: () => "session-1",
    isGenerating: () => false,
    findTextarea: () => null,
    hasInputDraft: () => false,
  } as unknown as SiteAdapter
}

describe("modules-init lifecycle, minimal gating, ThemeManager single-source sync & Mermaid sync (M2, H1)", () => {
  let domEnv: MockDomEnv
  let chromeEnv: MockChromeEnv
  const cleanups: Array<() => void> = []

  beforeEach(() => {
    vi.resetModules()
    vi.useFakeTimers()
    domEnv = createMockDomEnv({ withBody: true })
    chromeEnv = createMockChromeEnv()
    cleanups.push(chromeEnv.install())
    cleanups.push(domEnv.install())
    const ls = createLocalStorageStub()
    vi.stubGlobal("localStorage", ls.storage)
    vi.stubGlobal("__PLATFORM__", "extension")
  })

  afterEach(async () => {
    try {
      const { destroyCoreModules, handleClearAllData } = await import("~core/modules-init")
      destroyCoreModules()
      handleClearAllData()
    } catch {
      // ignore
    }
    delete (globalThis as { window?: { __ophelThemeManager?: unknown } }).window
      ?.__ophelThemeManager
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    while (cleanups.length > 0) {
      cleanups.pop()?.()
    }
  })

  it("reads fresh getSettingsState in 1000ms delayed syncHostThemeWithSettings, clears timer on destroy, and guards null body", async () => {
    const { useSettingsStore } = await import("~stores/settings-store")
    await vi.waitFor(() => {
      expect(useSettingsStore.getState()._hasHydrated).toBe(true)
    })

    const { initCoreModules, destroyCoreModules, syncHostThemeWithSettings } = await import(
      "~core/modules-init"
    )
    const adapter = createModuleInitAdapter()
    const initialSettings = useSettingsStore.getState().settings

    await initCoreModules({
      adapter,
      settings: initialSettings,
      siteId: SITE_IDS.CHATGPT,
    })

    // 500ms 时用户修改设置中的站点主题为 dark；1000ms 时应同步新值 "dark" 而非旧快照 "light"
    vi.advanceTimersByTime(500)
    useSettingsStore.getState().setSettings({
      theme: {
        ...useSettingsStore.getState().settings.theme,
        sites: {
          ...useSettingsStore.getState().settings.theme.sites,
          chatgpt: {
            lightStyleId: "google-gradient",
            darkStyleId: "classic-dark",
            mode: "dark",
          },
        },
      },
    })

    await vi.advanceTimersByTimeAsync(600)
    expect(adapter.toggleTheme).toHaveBeenCalledWith("dark")

    // 重新初始化并在 1000ms 到期前调用 destroyCoreModules() -> 定时器必须被取消
    destroyCoreModules()
    ;(adapter.toggleTheme as ReturnType<typeof vi.fn>).mockClear()

    await initCoreModules({
      adapter,
      settings: useSettingsStore.getState().settings,
      siteId: SITE_IDS.CHATGPT,
    })
    vi.advanceTimersByTime(400)
    destroyCoreModules()
    await vi.advanceTimersByTimeAsync(1000)
    expect(adapter.toggleTheme).not.toHaveBeenCalled()

    // document.body === null 时 syncHostThemeWithSettings 不抛异常
    domEnv.document.body = null
    await expect(
      syncHostThemeWithSettings({
        adapter,
        settings: useSettingsStore.getState().settings,
        siteId: SITE_IDS.CHATGPT,
      }),
    ).resolves.toBeUndefined()
  })

  it("syncs siteTheme.mode and customStyles in subscribeModuleUpdates without self-triggering loops", async () => {
    const { useSettingsStore } = await import("~stores/settings-store")
    await vi.waitFor(() => {
      expect(useSettingsStore.getState()._hasHydrated).toBe(true)
    })

    const { initCoreModules, subscribeModuleUpdates, getModuleInstances } = await import(
      "~core/modules-init"
    )
    const adapter = createModuleInitAdapter()
    const ctx = {
      adapter,
      settings: useSettingsStore.getState().settings,
      siteId: SITE_IDS.CHATGPT,
    }

    await initCoreModules(ctx)
    const unsubscribe = subscribeModuleUpdates(ctx)
    const tm = getModuleInstances().themeManager!
    const applyModeSpy = vi.spyOn(tm, "applyModePreference")
    const setCustomStylesSpy = vi.spyOn(tm, "setCustomStyles")

    // 1. 外部修改设置中的 siteTheme.mode 与 customStyles -> 同步到 ThemeManager
    const customStyles = [
      {
        id: "custom-1",
        name: "Custom 1",
        mode: "dark" as const,
        css: ":host { --gh-primary: #112233; }",
      },
    ]
    useSettingsStore.getState().setSettings({
      theme: {
        ...useSettingsStore.getState().settings.theme,
        customStyles,
        sites: {
          ...useSettingsStore.getState().settings.theme.sites,
          chatgpt: {
            lightStyleId: "google-gradient",
            darkStyleId: "custom-1",
            mode: "dark",
          },
        },
      },
    })

    expect(setCustomStylesSpy).toHaveBeenCalledWith(customStyles)
    expect(applyModeSpy).toHaveBeenCalledTimes(1)
    expect(applyModeSpy).toHaveBeenCalledWith("dark")
    expect(tm.getPreference()).toBe("dark")
    expect(tm.getMode()).toBe("dark")

    // 2. 模拟 UI onModeChange 先通过 tm.setMode("dark") 同步宿主页后，再 tm.toggle() 切回 light 并回写 Store -> 不得二次触发 applyModePreference
    await tm.setMode("dark")
    applyModeSpy.mockClear()
    tm.setOnModeChange((_mode, pref) => {
      useSettingsStore.getState().setSettings({
        theme: {
          ...useSettingsStore.getState().settings.theme,
          sites: {
            ...useSettingsStore.getState().settings.theme.sites,
            chatgpt: {
              lightStyleId: "google-gradient",
              darkStyleId: "custom-1",
              mode: pref,
            },
          },
        },
      })
    })
    await tm.toggle()
    expect(tm.getPreference()).toBe("light")
    expect(applyModeSpy).not.toHaveBeenCalled()

    unsubscribe()
  })

  it("aligns minimal enhancement mode gate before ModelLocker, ScrollLockManager, and MarkdownFixer", async () => {
    const { useSettingsStore } = await import("~stores/settings-store")
    await vi.waitFor(() => {
      expect(useSettingsStore.getState()._hasHydrated).toBe(true)
    })

    const { initCoreModules, subscribeModuleUpdates, getModuleInstances } = await import(
      "~core/modules-init"
    )
    const minimalAdapter = createModuleInitAdapter({ enhancementMode: "minimal" })
    const ctx = {
      adapter: minimalAdapter,
      settings: useSettingsStore.getState().settings,
      siteId: SITE_IDS.CHATGPT,
    }

    await initCoreModules(ctx)
    const unsubscribe = subscribeModuleUpdates(ctx)

    // 修改 markdownFix / modelLock / preventAutoScroll / assistantMermaid 与页面宽度
    useSettingsStore.getState().setSettings({
      chatgpt: { ...useSettingsStore.getState().settings.chatgpt, markdownFix: true },
      content: {
        ...useSettingsStore.getState().settings.content,
        assistantMermaid: true,
        userQueryMarkdown: true,
      },
      panel: { ...useSettingsStore.getState().settings.panel, preventAutoScroll: true },
      layout: {
        ...useSettingsStore.getState().settings.layout,
        pageWidth: {
          chatgpt: { enabled: true, value: "900", unit: "px" },
        },
      },
    })

    const instances = getModuleInstances()
    // minimal 模式下允许 LayoutManager 与 ThemeManager 热更新，但绝不创建/启动 MarkdownFixer、ModelLocker、ScrollLockManager、Mermaid
    expect(instances.layoutManager).not.toBeNull()
    expect(instances.themeManager).not.toBeNull()
    expect(instances.markdownFixer).toBeNull()
    expect(instances.modelLocker).toBeNull()
    expect(instances.scrollLockManager).toBeNull()
    expect(instances.assistantMermaidRenderer).toBeNull()

    unsubscribe()
  })

  it("keeps initAssistantMermaidRenderer purely synchronous and coordinates stopThemeMonitoring vs destroy on reset", async () => {
    const { useSettingsStore } = await import("~stores/settings-store")
    await vi.waitFor(() => {
      expect(useSettingsStore.getState()._hasHydrated).toBe(true)
    })

    const {
      initCoreModules,
      initAssistantMermaidRenderer,
      destroyCoreModules,
      handleClearAllData,
      getModuleInstances,
    } = await import("~core/modules-init")

    const adapter = createModuleInitAdapter()
    const settings = {
      ...useSettingsStore.getState().settings,
      content: {
        ...useSettingsStore.getState().settings.content,
        assistantMermaid: true,
      },
    }

    // initAssistantMermaidRenderer 返回 undefined（同步，非 Promise）
    const ret = initAssistantMermaidRenderer({
      adapter,
      settings,
      siteId: SITE_IDS.CHATGPT,
    })
    expect(ret).toBeUndefined()
    expect(getModuleInstances().assistantMermaidRenderer).not.toBeNull()

    await initCoreModules({
      adapter,
      settings,
      siteId: SITE_IDS.CHATGPT,
    })

    const tm = getModuleInstances().themeManager!
    const stopMonitoringSpy = vi.spyOn(tm, "stopThemeMonitoring")

    // destroyCoreModules 停止监控但保留实例供跨适配器复用
    destroyCoreModules()
    expect(stopMonitoringSpy).toHaveBeenCalledTimes(1)
    expect(tm.isDestroyed()).toBe(false)
    expect(getModuleInstances().themeManager).toBe(tm)

    // handleClearAllData 彻底销毁 ThemeManager 并清除缓存
    handleClearAllData()
    expect(tm.isDestroyed()).toBe(true)
    expect(getModuleInstances().themeManager).toBeNull()
  })
})
