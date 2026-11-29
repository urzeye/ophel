import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { createMockChromeEnv, createMockGmEnv } from "../../test-utils/mocks"

describe("settings-store userscript sync hydration & state updates", () => {
  let cleanups: Array<() => void> = []

  beforeEach(() => {
    cleanups = []
    vi.resetModules()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    cleanups.reverse().forEach((fn) => fn())
  })

  it("synchronously hydrates persisted settings in userscript mode via GM_getValue", async () => {
    const gmEnv = createMockGmEnv({
      settings: JSON.stringify({
        state: {
          settings: {
            language: "en",
            panel: {
              defaultPosition: "left",
              panelExpanded: false,
            },
          },
        },
        version: 1,
      }),
    })
    cleanups.push(gmEnv.install())
    vi.stubGlobal("__PLATFORM__", "userscript")

    const { useSettingsStore } = await import("~stores/settings-store")

    // 油猴端同步 GM_getValue 应在模块导入返回时即完成 hydration（无需等待微任务）
    const state = useSettingsStore.getState()
    expect(state._hasHydrated).toBe(true)
    expect(state.settings.language).toBe("en")
    expect(state.settings.panel.defaultPosition).toBe("left")
    expect(state.settings.panel.panelExpanded).toBe(false)
    expect(state.persistedSettings).toEqual(state.settings)
    expect(state.previewSettings).toBeNull()
  })

  it("synchronously hydrates legacy userscript settings object without persist envelope", async () => {
    const gmEnv = createMockGmEnv({
      settings: {
        hasAgreedToTerms: true,
        language: "ja",
        panel: { defaultPosition: "right" },
      },
    })
    cleanups.push(gmEnv.install())
    vi.stubGlobal("__PLATFORM__", "userscript")

    const { useSettingsStore } = await import("~stores/settings-store")

    const state = useSettingsStore.getState()
    expect(state._hasHydrated).toBe(true)
    expect(state.settings.hasAgreedToTerms).toBe(true)
    expect(state.settings.language).toBe("ja")
  })

  it("updates nested/deep settings and keeps preview settings isolated from persistence", async () => {
    const gmEnv = createMockGmEnv()
    cleanups.push(gmEnv.install())
    vi.stubGlobal("__PLATFORM__", "userscript")

    const { useSettingsStore } = await import("~stores/settings-store")
    const store = useSettingsStore.getState()

    expect(store._hasHydrated).toBe(true)

    store.updateNestedSetting("panel", "panelExpanded", false)
    expect(useSettingsStore.getState().settings.panel.panelExpanded).toBe(false)
    expect(useSettingsStore.getState().persistedSettings.panel.panelExpanded).toBe(false)

    store.updateDeepSetting("features", "outline", "expandLevel", 3)
    expect(useSettingsStore.getState().settings.features.outline.expandLevel).toBe(3)
    expect(gmEnv.GM_getValue<string>("settings")).toContain('"expandLevel":3')

    // 预览态应修改 effective settings 但不污染 persistedSettings，也不写入存储
    const rawBeforePreview = gmEnv.GM_getValue<string>("settings")
    useSettingsStore.getState().setPreviewSettings({ language: "fr" })
    expect(useSettingsStore.getState().settings.language).toBe("fr")
    expect(useSettingsStore.getState().persistedSettings.language).not.toBe("fr")
    expect(gmEnv.GM_getValue<string>("settings")).toBe(rawBeforePreview)

    useSettingsStore.getState().clearPreviewSettings()
    expect(useSettingsStore.getState().settings.language).toBe(
      useSettingsStore.getState().persistedSettings.language,
    )
  })

  it("avoids duplicate state updates in chrome.storage.onChanged when normalized settings are identical", async () => {
    const chromeEnv = createMockChromeEnv()
    cleanups.push(chromeEnv.install())
    vi.stubGlobal("__PLATFORM__", "extension")

    const { useSettingsStore } = await import("~stores/settings-store")
    await Promise.resolve()

    const initialSettings = useSettingsStore.getState().persistedSettings
    const initialSyncVersion = useSettingsStore.getState()._syncVersion

    // 推送等价的规范化设置（仅键顺序不同或同值）不应递增 _syncVersion
    chromeEnv.emitStorageChange(
      {
        settings: {
          newValue: JSON.stringify({
            state: { settings: { ...initialSettings } },
            version: 1,
          }),
        },
      },
      "local",
    )
    expect(useSettingsStore.getState()._syncVersion).toBe(initialSyncVersion)

    // 推送真正变化的设置应递增 _syncVersion
    chromeEnv.emitStorageChange(
      {
        settings: {
          newValue: JSON.stringify({
            state: { settings: { ...initialSettings, language: "de" } },
            version: 1,
          }),
        },
      },
      "local",
    )
    expect(useSettingsStore.getState()._syncVersion).toBe(initialSyncVersion + 1)
    expect(useSettingsStore.getState().settings.language).toBe("de")
  })
})
