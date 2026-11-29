import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { SiteAdapter } from "~adapters/base"
import { SITE_IDS } from "~constants/defaults"
import { createMockDomEnv } from "../../test-utils/mocks"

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

function createThemeAdapter(siteId: string = SITE_IDS.GEMINI): SiteAdapter {
  return {
    getSiteId: () => siteId,
    supportsHostThemeSync: () => true,
    hasCustomToggleTheme: () => false,
    acceptsSystemThemePreference: () => false,
    detectHostThemeMode: () => null,
    detectHostThemePreference: () => null,
    getNativeThemeCss: () => "",
  } as unknown as SiteAdapter
}

describe("ThemeManager null-body resilience, bodyReadyObserver & ShadowRoot cascade alignment (M1)", () => {
  const cleanups: Array<() => void> = []

  beforeEach(() => {
    vi.resetModules()
  })

  afterEach(() => {
    delete (globalThis as { window?: { __ophelThemeManager?: unknown } }).window
      ?.__ophelThemeManager
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    while (cleanups.length > 0) {
      cleanups.pop()?.()
    }
  })

  it("handles document.body === null safely across host sync/detection and auto-binds hostThemeObserver when body mounts", async () => {
    const domEnv = createMockDomEnv({ withBody: false })
    const ls = createLocalStorageStub()
    cleanups.push(domEnv.install())
    vi.stubGlobal("localStorage", ls.storage)

    const { ThemeManager } = await import("~core/theme-manager")

    for (const siteId of [SITE_IDS.ZAI, SITE_IDS.AISTUDIO, SITE_IDS.GEMINI]) {
      const tm = new ThemeManager("light", undefined, createThemeAdapter(siteId))
      expect(() => tm.startThemeMonitoring()).not.toThrow()
      expect(() => tm.applyTheme("dark")).not.toThrow()
      expect(() => tm.applyModePreference("system")).not.toThrow()
      tm.destroy()
    }
    domEnv.document.documentElement.classList.remove("light", "dark")

    const onModeChange = vi.fn()
    // 使用走通用 DOM 检测的适配器，使 body.dark-theme 决定检测结果
    const tm = new ThemeManager("light", onModeChange, createThemeAdapter("generic"))
    tm.startThemeMonitoring()

    const readyObservers = domEnv.observers.filter(
      (obs) =>
        !obs.disconnected &&
        obs.target === domEnv.document.documentElement &&
        obs.options?.childList,
    )
    expect(readyObservers.length).toBe(1)

    const body = domEnv.document.createElement("body")
    body.className = "dark-theme"
    domEnv.document.body = body
    domEnv.document.documentElement.appendChild(body)
    domEnv.emitMutations(domEnv.document.documentElement, [
      {
        type: "childList",
        target: domEnv.document.documentElement as unknown as Node,
        addedNodes: [body] as unknown as NodeList,
      },
    ])

    expect(readyObservers[0].disconnected).toBe(true)
    const bodyAttrObservers = domEnv.observers.filter(
      (obs) => !obs.disconnected && obs.target === body && obs.options?.attributes,
    )
    expect(bodyAttrObservers.length).toBe(1)
    expect(tm.getMode()).toBe("dark")
    expect(onModeChange).toHaveBeenCalledWith("dark", "dark")

    tm.stopThemeMonitoring()
    expect(domEnv.observers.every((obs) => obs.disconnected)).toBe(true)
    tm.destroy()
  })

  it("does not return false-aligned when no shadow host exists and keeps #gh-theme-vars at the end of shadowRoot style nodes", async () => {
    const domEnv = createMockDomEnv({ withBody: true })
    const ls = createLocalStorageStub()
    cleanups.push(domEnv.install())
    vi.stubGlobal("localStorage", ls.storage)

    const { ThemeManager } = await import("~core/theme-manager")
    const { ensurePanelLazyStyles, registerPanelLazyStyles } = await import(
      "~utils/panel-lazy-styles"
    )

    const adapter = {
      ...createThemeAdapter(SITE_IDS.CHATGPT),
      detectHostThemeMode: () => "light" as const,
      detectHostThemePreference: () => "light" as const,
    } as unknown as SiteAdapter

    const tm = new ThemeManager("light", undefined, adapter, "google-gradient", "classic-dark")
    const rootSetSpy = vi.spyOn(domEnv.document.documentElement.style, "setProperty")

    tm.startThemeMonitoring()
    rootSetSpy.mockClear()
    tm.setPresets("google-gradient", "classic-dark")
    expect(rootSetSpy).toHaveBeenCalled()

    const host = domEnv.document.createElement("plasmo-csui")
    domEnv.document.body!.appendChild(host)
    rootSetSpy.mockClear()
    tm.setPresets("google-gradient", "classic-dark")
    expect(rootSetSpy).toHaveBeenCalled()

    const shadowRoot = host.attachShadow({ mode: "open" })
    const baseStyle = domEnv.document.createElement("style")
    baseStyle.textContent = ".gh-root { color: var(--gh-text); }"
    shadowRoot.appendChild(baseStyle)

    registerPanelLazyStyles({ settings: "chrome-extension://id/settings.css" })
    ensurePanelLazyStyles(shadowRoot as unknown as ShadowRoot, ["settings"])
    expect(shadowRoot.querySelector('link[rel="stylesheet"]')).not.toBeNull()

    domEnv.window.dispatchEvent({ type: "ophel:shadowHostMounted" })
    const themeVars = shadowRoot.querySelector("#gh-theme-vars")
    expect(themeVars).not.toBeNull()
    const styleNodesAfterMount = shadowRoot.querySelectorAll('style, link[rel="stylesheet"]')
    expect(styleNodesAfterMount[styleNodesAfterMount.length - 1]).toBe(themeVars)

    rootSetSpy.mockClear()
    tm.setPresets("google-gradient", "classic-dark")
    expect(rootSetSpy).not.toHaveBeenCalled()

    domEnv.emitMutations(domEnv.document.body!, [
      {
        type: "attributes",
        attributeName: "class",
        target: domEnv.document.body! as unknown as Node,
      },
    ])
    expect(rootSetSpy).not.toHaveBeenCalled()

    const trailingStyle = domEnv.document.createElement("style")
    trailingStyle.textContent = ".override {}"
    shadowRoot.appendChild(trailingStyle)
    expect(shadowRoot.children[shadowRoot.children.length - 1]).toBe(trailingStyle)

    domEnv.emitMutations(domEnv.document.body!, [
      {
        type: "attributes",
        attributeName: "class",
        target: domEnv.document.body! as unknown as Node,
      },
    ])
    const styleNodesAfterReconcile = shadowRoot.querySelectorAll('style, link[rel="stylesheet"]')
    expect(styleNodesAfterReconcile[styleNodesAfterReconcile.length - 1]).toBe(themeVars)

    tm.destroy()
  })

  it("supports customStyles in ensureGlobalThemeManager on first frame without getPreset FAILED error", async () => {
    const domEnv = createMockDomEnv({ withBody: true })
    const ls = createLocalStorageStub()
    cleanups.push(domEnv.install())
    vi.stubGlobal("localStorage", ls.storage)

    const { ensureGlobalThemeManager } = await import("~core/theme-manager")

    const host = domEnv.document.createElement("div")
    host.id = "ophel-userscript-root"
    const shadowRoot = host.attachShadow({ mode: "open" })
    domEnv.document.body!.appendChild(host)

    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {})
    const tm = ensureGlobalThemeManager({
      mode: "light",
      adapter: createThemeAdapter(SITE_IDS.CHATGPT),
      lightPresetId: "my-custom-light",
      darkPresetId: "classic-dark",
      customStyles: [
        {
          id: "my-custom-light",
          name: "My Custom Light",
          mode: "light",
          css: ":host { --gh-primary: #ff5500; }",
        },
      ],
      apply: true,
    })

    expect(errorSpy).not.toHaveBeenCalled()
    expect(shadowRoot.querySelector("#gh-theme-vars")?.textContent).toContain(
      "--gh-primary: #ff5500",
    )
    tm.destroy()
  })
})
