import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { SiteAdapter } from "~adapters/base"
import {
  LAYOUT_STYLE_IDS,
  LIGHT_STYLE_PRIORITY_ORDER,
  SHADOW_STYLE_PRIORITY_ORDER,
} from "~core/layout/style-registry"
import { createMockChromeEnv, createMockDomEnv, type MockDomEnv } from "../../test-utils/mocks"

function createLayoutAdapter(options?: { usesShadowDOM?: boolean }): SiteAdapter {
  return {
    getSiteId: () => (options?.usesShadowDOM ? "gemini-enterprise" : "chatgpt"),
    getSiteSettingsKey: () => (options?.usesShadowDOM ? "gemini-enterprise" : "chatgpt"),
    usesShadowDOM: () => Boolean(options?.usesShadowDOM),
    shouldInjectIntoShadow: (host: Element) => {
      const tag = host.tagName.toLowerCase()
      return tag !== "plasmo-csui" && host.id !== "ophel-userscript-root"
    },
    getCapabilities: () => ({}),
    getWidthSelectors: () => [{ selector: ".chat-main", property: "max-width" }],
    getUserQueryWidthSelectors: () => [{ selector: ".user-query", property: "max-width" }],
    getPanelAvoidanceConfig: () => ({
      scopeSelector: ".chat-scope",
      obstacleSelectors: [".host-sidebar"],
      widthSelectors: [{ selector: ".chat-main", property: "max-width" }],
      defaultWidth: "100%",
    }),
    getZenModeConfig: () => ({
      hide: [".zen-hide"],
      rootClass: { selector: "body", className: "zen-active" },
    }),
    getCleanModeConfig: () => ({
      hide: [".clean-hide"],
    }),
    getAutoHideInputConfig: () => ({
      container: ".broken:has(.x), .input-box",
    }),
    getChatContentSelectors: () => [".chat-message"],
    getUserQuerySelector: () => ".user-query",
    getThemeColors: () => ({ primary: "#2563eb", secondary: "#34a853" }),
    hasInputDraft: () => false,
  } as unknown as SiteAdapter
}

function mountPanelAndScope(domEnv: MockDomEnv, withThirdPartyShadow = false) {
  const csui = domEnv.document.createElement("plasmo-csui")
  const csuiShadow = csui.attachShadow({ mode: "open" })
  const root = domEnv.document.createElement("div")
  root.className = "gh-root"
  const panel = domEnv.document.createElement("div")
  panel.className = "gh-main-panel"
  panel.setBoundingClientRect({ left: 1080, top: 80, width: 320, height: 500 })
  root.appendChild(panel)
  csuiShadow.appendChild(root)
  domEnv.document.body!.appendChild(csui)

  let thirdPartyShadow: ReturnType<typeof csui.attachShadow> | null = null
  if (withThirdPartyShadow) {
    const appHost = domEnv.document.createElement("ucs-app")
    thirdPartyShadow = appHost.attachShadow({ mode: "open" })
    const scope = domEnv.document.createElement("div")
    scope.className = "chat-scope"
    scope.setBoundingClientRect({ left: 0, top: 0, width: 1440, height: 800 })
    const main = domEnv.document.createElement("div")
    main.className = "chat-main"
    scope.appendChild(main)
    thirdPartyShadow.appendChild(scope)
    domEnv.document.body!.appendChild(appHost)
  } else {
    const scope = domEnv.document.createElement("div")
    scope.className = "chat-scope"
    scope.setBoundingClientRect({ left: 0, top: 0, width: 1440, height: 800 })
    domEnv.document.body!.appendChild(scope)
  }

  return { thirdPartyShadow }
}

describe("LayoutManager lifecycle & cross-collaborator integration (H10, M9)", () => {
  const cleanups: Array<() => void> = []

  beforeEach(() => {
    vi.resetModules()
    vi.useFakeTimers()
  })

  afterEach(async () => {
    try {
      const { clearSelectorCompileCacheForTest } = await import("~core/layout/selector-utils")
      clearSelectorCompileCacheForTest()
    } catch {
      // ignore
    }
    vi.useRealTimers()
    vi.restoreAllMocks()
    while (cleanups.length > 0) {
      cleanups.pop()?.()
    }
  })

  it("keeps avoidance after width styles in both Light DOM and ShadowRoot immediately when width is enabled after avoidance (H10, M9)", async () => {
    const domEnv = createMockDomEnv()
    cleanups.push(domEnv.install())
    const chromeEnv = createMockChromeEnv()
    cleanups.push(chromeEnv.install())

    const { LayoutManager } = await import("~core/layout-manager")

    const { thirdPartyShadow } = mountPanelAndScope(domEnv, true)
    const manager = new LayoutManager(createLayoutAdapter({ usesShadowDOM: true }), {
      enabled: false,
      value: "80",
      unit: "%",
    })

    // 1. 先开启避让
    manager.startPanelAvoidance()
    vi.advanceTimersByTime(20)

    expect(domEnv.document.head.children.map((el) => el.id)).toContain(
      LAYOUT_STYLE_IDS.PANEL_AVOIDANCE,
    )
    expect(thirdPartyShadow!.children.map((el) => el.id)).toContain(
      LAYOUT_STYLE_IDS.PANEL_AVOIDANCE_SHADOW,
    )

    // 2. 后开启页面宽度与用户提问宽度（在下一帧 rAF 尚未运行之前立刻断言 DOM 级联顺序）
    manager.updateConfig({ enabled: true, value: "900", unit: "px" })
    manager.updateUserQueryConfig({ enabled: true, value: "700", unit: "px" })

    const headIdsImmediate = domEnv.document.head.children.map((el) => el.id)
    expect(headIdsImmediate.indexOf(LAYOUT_STYLE_IDS.PAGE_WIDTH)).toBeLessThan(
      headIdsImmediate.indexOf(LAYOUT_STYLE_IDS.USER_QUERY_WIDTH),
    )
    expect(headIdsImmediate.indexOf(LAYOUT_STYLE_IDS.USER_QUERY_WIDTH)).toBeLessThan(
      headIdsImmediate.indexOf(LAYOUT_STYLE_IDS.PANEL_AVOIDANCE),
    )

    const shadowIdsImmediate = thirdPartyShadow!.children
      .filter((el) => el.tagName === "STYLE")
      .map((el) => el.id)
    expect(shadowIdsImmediate).toEqual([
      LAYOUT_STYLE_IDS.PAGE_WIDTH_SHADOW,
      LAYOUT_STYLE_IDS.USER_QUERY_WIDTH_SHADOW,
      LAYOUT_STYLE_IDS.PANEL_AVOIDANCE_SHADOW,
    ])

    // 3. 再开启 Zen/Clean/AutoHideInput，全部严格遵从优先级序
    manager.updateZenMode({ enabled: true, showExitButton: true })
    manager.updateCleanMode(true)
    manager.updateAutoHideInput(true)
    vi.advanceTimersByTime(20)

    expect(domEnv.document.head.children.map((el) => el.id)).toEqual([
      ...LIGHT_STYLE_PRIORITY_ORDER,
    ])
    expect(
      thirdPartyShadow!.children.filter((el) => el.tagName === "STYLE").map((el) => el.id),
    ).toEqual([...SHADOW_STYLE_PRIORITY_ORDER])

    manager.stop()
  })

  it("handles unsupported AutoHideInput selector branches safely and cleans up all styles, observers, timers, and Zen UI on stop()", async () => {
    const domEnv = createMockDomEnv({
      unsupportedSelectorMatcher: (sel) => sel.includes(":has("),
    })
    cleanups.push(domEnv.install())
    const chromeEnv = createMockChromeEnv()
    cleanups.push(chromeEnv.install())

    const { LayoutManager } = await import("~core/layout-manager")

    const { thirdPartyShadow } = mountPanelAndScope(domEnv, true)
    const inputBox = domEnv.document.createElement("div")
    inputBox.className = "input-box"
    domEnv.document.body!.appendChild(inputBox)

    const manager = new LayoutManager(createLayoutAdapter({ usesShadowDOM: true }), {
      enabled: true,
      value: "80",
      unit: "%",
    })

    manager.apply()
    manager.startPanelAvoidance()
    manager.updateUserQueryConfig({ enabled: true, value: "81", unit: "%" })
    manager.updateZenMode({ enabled: true, showExitButton: true })
    manager.updateCleanMode(true)
    manager.updateAutoHideInput(true)
    vi.advanceTimersByTime(20)

    expect(domEnv.document.body!.classList.contains("zen-active")).toBe(true)
    expect(domEnv.document.getElementById("gh-zen-mode-exit-host")).not.toBeNull()
    expect(domEnv.document.getElementById(LAYOUT_STYLE_IDS.AUTO_HIDE_INPUT)).not.toBeNull()

    manager.refreshLocalizedTexts()
    manager.refreshPanelAvoidance()
    manager.stop()

    for (const id of LIGHT_STYLE_PRIORITY_ORDER) {
      expect(domEnv.document.getElementById(id)).toBeNull()
    }
    for (const id of SHADOW_STYLE_PRIORITY_ORDER) {
      expect(thirdPartyShadow!.getElementById(id)).toBeNull()
    }
    expect(domEnv.document.body!.classList.contains("zen-active")).toBe(false)
    expect(domEnv.document.getElementById("gh-zen-mode-exit-host")).toBeNull()
    expect(domEnv.observers.every((obs) => obs.disconnected)).toBe(true)
  })
})
