import { renderToStaticMarkup } from "react-dom/server"
import React from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { OutlineItem, SiteAdapter } from "~adapters/base"
import { DEFAULT_SETTINGS } from "~constants/default-settings"
import { OutlineManager } from "~core/outline-manager"
import {
  areOutlineSettingsEqual,
  prepareOutlineForGlobalSearch,
  useStableOutlineSettings,
  type OutlineSettingsSlice,
} from "~components/global-search/outline-sync"
import {
  createMockChromeEnv,
  createMockDomEnv,
  createMockGmEnv,
  type MockChromeEnv,
  type MockDomEnv,
  type MockGmEnv,
} from "../../test-utils/mocks"

function createTestOutlineAdapter(headingsRef: { current: OutlineItem[] }): SiteAdapter {
  const stub = {
    getSiteId: () => "chatgpt",
    getSiteInstanceKey: () => "chatgpt",
    canClaimLegacySiteData: () => false,
    getCurrentCid: () => "",
    getSessionId: () => "session-1",
    getOutlineSources: () => [{ id: "conversation", label: "Conversation", isDefault: true }],
    getOutlineContentId: () => "conversation",
    getOutlineNavigationContext: () => null,
    getOutlineScrollContainer: () => null,
    getObserveTarget: () => null,
    supportsDynamicOutlineSources: () => false,
    getOutlineSourcesSignature: () => "conversation",
    usesPeriodicOutlineRefreshFallback: () => false,
    supportsOutlineBookmarks: () => false,
    isNewConversationLanding: () => false,
    isGenerating: () => false,
    extractOutlineForSource: (_sourceId: string) =>
      headingsRef.current.map((item) => ({ ...item })),
    extractUserQueryText: () => "",
    findElementByHeading: () => null,
    findUserQueryElement: () => null,
    resolveOutlineTarget: () => null,
    scrollToOutlineSourceTarget: () => {},
    prepareProgrammaticScroll: () => {},
    findActiveOutlineItemId: () => null,
  }
  return stub as unknown as SiteAdapter
}

describe("App outline sync & global search warmup (M3)", () => {
  let domEnv: MockDomEnv
  let chromeEnv: MockChromeEnv
  let gmEnv: MockGmEnv
  let restoreDom: () => void
  let restoreChrome: () => void
  let restoreGm: () => void

  beforeEach(() => {
    vi.useFakeTimers()
    domEnv = createMockDomEnv({ withBody: true })
    const docListeners = new Map<string, Set<EventListener>>()
    Object.assign(domEnv.document, {
      hidden: false,
      addEventListener: (type: string, listener: EventListener) => {
        if (!docListeners.has(type)) docListeners.set(type, new Set())
        docListeners.get(type)!.add(listener)
      },
      removeEventListener: (type: string, listener: EventListener) => {
        docListeners.get(type)?.delete(listener)
      },
    })
    chromeEnv = createMockChromeEnv()
    gmEnv = createMockGmEnv()
    restoreDom = domEnv.install()
    restoreChrome = chromeEnv.install()
    restoreGm = gmEnv.install()
    vi.stubGlobal("__PLATFORM__", "userscript")
  })

  afterEach(() => {
    restoreGm?.()
    restoreChrome?.()
    restoreDom?.()
    vi.unstubAllGlobals()
    vi.useRealTimers()
    vi.doUnmock("react")
    vi.resetModules()
    vi.restoreAllMocks()
  })

  it("keeps outlineSettings reference stable across unrelated store updates and triggers updateSettings only on outline field changes", async () => {
    // 1. 先验证真实 react SSR 渲染下 useStableOutlineSettings 输出完整字段
    let ssrResult: OutlineSettingsSlice | undefined
    function ProbeComponent({ raw }: { raw: OutlineSettingsSlice | undefined }) {
      ssrResult = useStableOutlineSettings(raw)
      return React.createElement("div", null, ssrResult?.enabled ? "on" : "off")
    }
    const html = renderToStaticMarkup(
      React.createElement(ProbeComponent, { raw: DEFAULT_SETTINGS.features.outline }),
    )
    expect(html).toContain("on")
    expect(areOutlineSettingsEqual(ssrResult, DEFAULT_SETTINGS.features.outline)).toBe(true)

    const undefHtml = renderToStaticMarkup(React.createElement(ProbeComponent, { raw: undefined }))
    expect(undefHtml).toContain("off")
    expect(ssrResult).toBeUndefined()

    // 2. 在可跨次渲染保留槽位的标准 useMemo 驱动下，结合真实 useSettingsStore + OutlineManager 验证
    vi.resetModules()
    let memoSlot: { deps: readonly unknown[]; value: unknown } | null = null
    vi.doMock("react", async () => {
      const actual = await vi.importActual<typeof import("react")>("react")
      return {
        ...actual,
        useMemo: <T>(factory: () => T, deps: readonly unknown[]): T => {
          if (
            memoSlot &&
            memoSlot.deps.length === deps.length &&
            deps.every((dep, idx) => Object.is(dep, memoSlot!.deps[idx]))
          ) {
            return memoSlot.value as T
          }
          const value = factory()
          memoSlot = { deps: [...deps], value }
          return value
        },
      }
    })

    const { useStableOutlineSettings: useHookWithMemo } = await import(
      "~components/global-search/outline-sync"
    )
    const { useSettingsStore } = await import("~stores/settings-store")
    const { OutlineManager: RealOutlineManager } = await import("~core/outline-manager")

    const headingsRef = { current: [{ level: 1, text: "H1", element: null as unknown as Element }] }
    const adapter = createTestOutlineAdapter(headingsRef)
    const manager = new RealOutlineManager(
      adapter,
      useSettingsStore.getState().settings.features.outline,
    )
    const updateSpy = vi.spyOn(manager, "updateSettings")

    let previousStableRef: OutlineSettingsSlice | undefined
    const useOutlineSyncHarness = () => {
      const nextStableRef = useHookWithMemo(useSettingsStore.getState().settings.features.outline)
      if (!Object.is(nextStableRef, previousStableRef)) {
        previousStableRef = nextStableRef
        if (nextStableRef) {
          manager.updateSettings(nextStableRef)
        }
      }
      return nextStableRef
    }

    const initialRef = useOutlineSyncHarness()
    expect(updateSpy).toHaveBeenCalledTimes(1)

    // 修改完全无关设置：normalizeSettings() 会重建 features.outline 对象引用
    const rawBefore = useSettingsStore.getState().settings.features.outline
    useSettingsStore.getState().updateNestedSetting("panel", "panelExpanded", false)
    const rawAfterPanel = useSettingsStore.getState().settings.features.outline
    expect(rawAfterPanel).not.toBe(rawBefore)

    const afterPanelRef = useOutlineSyncHarness()
    expect(afterPanelRef).toBe(initialRef)
    expect(updateSpy).toHaveBeenCalledTimes(1)

    // 继续修改 theme 与 shortcuts 等无关设置
    useSettingsStore.getState().updateNestedSetting("theme", "syncNativePageTheme", true)
    useSettingsStore.getState().updateNestedSetting("shortcuts", "enabled", false)
    const afterThemeRef = useOutlineSyncHarness()
    expect(afterThemeRef).toBe(initialRef)
    expect(updateSpy).toHaveBeenCalledTimes(1)

    // 真正修改 features.outline 内字段时精确触发
    useSettingsStore.getState().updateDeepSetting("features", "outline", "maxLevel", 3)
    const afterMaxLevelRef = useOutlineSyncHarness()
    expect(afterMaxLevelRef).not.toBe(initialRef)
    expect(afterMaxLevelRef?.maxLevel).toBe(3)
    expect(updateSpy).toHaveBeenCalledTimes(2)

    useSettingsStore.getState().updateDeepSetting("features", "outline", "showWordCount", true)
    const afterWordCountRef = useOutlineSyncHarness()
    expect(afterWordCountRef).not.toBe(afterMaxLevelRef)
    expect(afterWordCountRef?.showWordCount).toBe(true)
    expect(updateSpy).toHaveBeenCalledTimes(3)

    manager.destroy()
  })

  it("extracts outline exactly once at 0ms without 300ms duplicate refresh when outline was initially inactive", () => {
    const headingsRef = {
      current: [
        { level: 1, text: "First Heading", element: null as unknown as Element },
        { level: 2, text: "Second Heading", element: null as unknown as Element },
      ],
    }
    const adapter = createTestOutlineAdapter(headingsRef)
    const extractSpy = vi.spyOn(adapter, "extractOutlineForSource")
    const manager = new OutlineManager(adapter, {
      ...DEFAULT_SETTINGS.features.outline,
      enabled: true,
      autoUpdate: false,
    })

    expect(manager.getIsActive()).toBe(false)
    expect(extractSpy).toHaveBeenCalledTimes(0)

    prepareOutlineForGlobalSearch(manager)

    expect(manager.getIsActive()).toBe(true)
    expect(extractSpy).toHaveBeenCalledTimes(1)
    expect(manager.getTree().map((node) => node.text)).toEqual(["First Heading"])
    expect(manager.getTree()[0]?.children.map((node) => node.text)).toEqual(["Second Heading"])

    // 推进超过 REFRESH_DEBOUNCE_MS (300ms)，确认无冗余二次重建
    vi.advanceTimersByTime(350)
    expect(extractSpy).toHaveBeenCalledTimes(1)

    manager.setGlobalSearchActive(false)
    expect(manager.getIsActive()).toBe(false)
    manager.destroy()
  })

  it("refreshes outline synchronously at 0ms without trailing duplicate when outline was already active", () => {
    const headingsRef = {
      current: [{ level: 1, text: "Initial Heading", element: null as unknown as Element }],
    }
    const adapter = createTestOutlineAdapter(headingsRef)
    const extractSpy = vi.spyOn(adapter, "extractOutlineForSource")
    const manager = new OutlineManager(adapter, {
      ...DEFAULT_SETTINGS.features.outline,
      enabled: true,
      autoUpdate: false,
    })

    // 先由 OutlineTab 激活
    manager.setActive(true)
    expect(manager.getIsActive()).toBe(true)
    expect(extractSpy).toHaveBeenCalledTimes(1)
    expect(manager.getTree().map((node) => node.text)).toEqual(["Initial Heading"])

    // DOM 新增标题（尚未自动刷新）
    headingsRef.current = [
      { level: 1, text: "Initial Heading", element: null as unknown as Element },
      { level: 2, text: "New Heading Added", element: null as unknown as Element },
    ]

    prepareOutlineForGlobalSearch(manager)

    // 0ms 首帧即拿到最新大纲，且仅新增 1 次提取
    expect(extractSpy).toHaveBeenCalledTimes(2)
    expect(manager.getTree().map((node) => node.text)).toEqual(["Initial Heading"])
    expect(manager.getTree()[0]?.children.map((node) => node.text)).toEqual(["New Heading Added"])

    // 推进 350ms 后无多余二次刷新
    vi.advanceTimersByTime(350)
    expect(extractSpy).toHaveBeenCalledTimes(2)

    // 关闭全局搜索后，OutlineTab 仍处于激活态，getIsActive() 保持 true
    manager.setGlobalSearchActive(false)
    expect(manager.getIsActive()).toBe(true)

    manager.setActive(false)
    expect(manager.getIsActive()).toBe(false)
    manager.destroy()
  })
})
