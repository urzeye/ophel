import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

type StorageChangeListener = (
  changes: Record<string, { oldValue?: unknown; newValue?: unknown }>,
  areaName: string,
) => void

const installGmStorage = (initial: Record<string, unknown> = {}) => {
  const store = new Map<string, unknown>(Object.entries(initial))
  vi.stubGlobal("GM_getValue", (key: string, fallback?: unknown) =>
    store.has(key) ? store.get(key) : fallback,
  )
  vi.stubGlobal("GM_setValue", (key: string, value: unknown) => {
    store.set(key, value)
  })
  vi.stubGlobal("GM_deleteValue", (key: string) => {
    store.delete(key)
  })
  return store
}

const installChromeStorage = () => {
  const store = new Map<string, unknown>()
  const listeners = new Set<StorageChangeListener>()
  vi.stubGlobal("chrome", {
    runtime: { id: "test-ext", lastError: undefined },
    storage: {
      local: {
        get: (key: string | string[], cb?: (items: Record<string, unknown>) => void) => {
          const keys = Array.isArray(key) ? key : [key]
          const result: Record<string, unknown> = {}
          for (const k of keys) {
            if (store.has(k)) result[k] = store.get(k)
          }
          cb?.(result)
          return Promise.resolve(result)
        },
        set: (items: Record<string, unknown>, cb?: () => void) => {
          Object.entries(items).forEach(([k, v]) => store.set(k, v))
          cb?.()
          return Promise.resolve()
        },
        remove: (key: string | string[], cb?: () => void) => {
          const keys = Array.isArray(key) ? key : [key]
          keys.forEach((k) => store.delete(k))
          cb?.()
          return Promise.resolve()
        },
      },
      onChanged: {
        addListener: (fn: StorageChangeListener) => listeners.add(fn),
        removeListener: (fn: StorageChangeListener) => listeners.delete(fn),
      },
    },
  })
  return {
    emitChange: (
      changes: Record<string, { oldValue?: unknown; newValue?: unknown }>,
      area = "local",
    ) => {
      listeners.forEach((fn) => fn(changes, area))
    },
  }
}

describe("settings-store hydration & cross-tab dedupe", () => {
  beforeEach(() => {
    vi.resetModules()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it("synchronously hydrates persisted settings in userscript mode via GM_getValue", async () => {
    installGmStorage({
      settings: JSON.stringify({
        state: {
          settings: {
            language: "en",
            panel: { defaultPosition: "left", panelExpanded: false },
          },
        },
        version: 1,
      }),
    })
    vi.stubGlobal("__PLATFORM__", "userscript")

    const { useSettingsStore } = await import("~stores/settings-store")
    const state = useSettingsStore.getState()

    expect(state._hasHydrated).toBe(true)
    expect(state.settings.language).toBe("en")
    expect(state.settings.panel.defaultPosition).toBe("left")
    expect(state.settings.panel.panelExpanded).toBe(false)
  })

  it("keeps previewSettings isolated from persistence", async () => {
    const gmStore = installGmStorage()
    vi.stubGlobal("__PLATFORM__", "userscript")

    const { useSettingsStore } = await import("~stores/settings-store")
    const store = useSettingsStore.getState()
    store.updateDeepSetting("features", "outline", "expandLevel", 3)

    const persistedRaw = gmStore.get("settings")
    expect(String(persistedRaw)).toContain('"expandLevel":3')

    store.setPreviewSettings({ language: "fr" })
    expect(useSettingsStore.getState().settings.language).toBe("fr")
    expect(useSettingsStore.getState().persistedSettings.language).not.toBe("fr")
    expect(gmStore.get("settings")).toBe(persistedRaw)

    useSettingsStore.getState().clearPreviewSettings()
    expect(useSettingsStore.getState().settings.language).toBe(
      useSettingsStore.getState().persistedSettings.language,
    )
  })

  it("skips redundant cross-tab sync when oldValue === newValue or normalized settings match", async () => {
    const { emitChange } = installChromeStorage()
    vi.stubGlobal("__PLATFORM__", "extension")

    const { useSettingsStore } = await import("~stores/settings-store")
    await Promise.resolve()

    const initialSettings = useSettingsStore.getState().persistedSettings
    const initialVersion = useSettingsStore.getState()._syncVersion
    const serialized = JSON.stringify({ state: { settings: { ...initialSettings } }, version: 1 })

    // oldValue === newValue 短路
    emitChange({ settings: { oldValue: serialized, newValue: serialized } })
    expect(useSettingsStore.getState()._syncVersion).toBe(initialVersion)

    // 规范化后语义等价不递增 _syncVersion
    emitChange({ settings: { newValue: serialized } })
    expect(useSettingsStore.getState()._syncVersion).toBe(initialVersion)

    // 真实变更应同步并递增 _syncVersion
    emitChange({
      settings: {
        newValue: JSON.stringify({
          state: { settings: { ...initialSettings, language: "de" } },
          version: 1,
        }),
      },
    })
    expect(useSettingsStore.getState()._syncVersion).toBe(initialVersion + 1)
    expect(useSettingsStore.getState().settings.language).toBe("de")
  })
})
