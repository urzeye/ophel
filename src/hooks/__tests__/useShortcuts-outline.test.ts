import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { OutlineItem, SiteAdapter } from "~adapters/base"
import { DEFAULT_SETTINGS } from "~constants/default-settings"
import { SHORTCUT_ACTIONS, type ShortcutActionId } from "~constants/shortcuts"
import { OutlineManager } from "~core/outline-manager"
import { getShortcutManager } from "~core/shortcut-manager"
import {
  createMockChromeEnv,
  createMockDomEnv,
  createMockGmEnv,
  type MockChromeEnv,
  type MockDomEnv,
  type MockGmEnv,
} from "../../test-utils/mocks"

function createMockOutlineAdapter(headingsRef: { current: OutlineItem[] }): SiteAdapter {
  const stub = {
    getSiteId: () => "chatgpt",
    getSiteInstanceKey: () => "chatgpt",
    canClaimLegacySiteData: () => false,
    getCurrentCid: () => "",
    getSessionId: () => "session-shortcut",
    getOutlineSources: () => [
      { id: "conversation", kind: "conversation", label: "对话", available: true },
    ],
    getOutlineContentId: () => "conversation",
    getOutlineNavigationContext: () => null,
    getOutlineScrollContainer: () => null,
    getObserveTarget: () => null,
    supportsDynamicOutlineSources: () => false,
    getOutlineSourcesSignature: () => "conversation",
    usesPeriodicOutlineRefreshFallback: () => false,
    supportsOutlineBookmarks: () => true,
    isNewConversationLanding: () => false,
    isGenerating: () => false,
    enforcesCapabilityShortcuts: () => false,
    getFeatureCapabilities: () => new Set(),
    getFeatureCapabilityPolicy: () => "permissive",
    hasFeatureCapability: () => true,
    supportsPromptSubmit: () => true,
    getEnhancementMode: () => "full",
    extractOutlineForSource: (_sourceId: string, maxLevel?: number, showUserQueries?: boolean) =>
      headingsRef.current
        .filter((item) => {
          if (item.isUserQuery) return Boolean(showUserQueries)
          return maxLevel === undefined || item.level <= maxLevel
        })
        .map((item) => ({ ...item })),
    extractUserQueryText: () => "",
    findElementByHeading: () => null,
    findUserQueryElement: () => null,
    resolveOutlineTarget: async (item: OutlineItem) => item.element ?? null,
    scrollToOutlineSourceTarget: () => {},
    prepareProgrammaticScroll: () => {},
    findActiveOutlineItemId: () => null,
  }
  return stub as unknown as SiteAdapter
}

describe("useShortcuts outline actions ensureFresh & sync refresh (M4)", () => {
  let domEnv: MockDomEnv
  let chromeEnv: MockChromeEnv
  let gmEnv: MockGmEnv
  let restoreDom: () => void
  let restoreChrome: () => void
  let restoreGm: () => void

  beforeEach(() => {
    vi.useFakeTimers()
    domEnv = createMockDomEnv({ withBody: true })
    chromeEnv = createMockChromeEnv()
    gmEnv = createMockGmEnv()
    restoreDom = domEnv.install()
    restoreChrome = chromeEnv.install()
    restoreGm = gmEnv.install()
    vi.stubGlobal("__PLATFORM__", "userscript")
  })

  afterEach(() => {
    getShortcutManager().destroy()
    restoreGm?.()
    restoreChrome?.()
    restoreDom?.()
    vi.unstubAllGlobals()
    vi.useRealTimers()
    vi.doUnmock("react")
    vi.resetModules()
    vi.restoreAllMocks()
  })

  async function mountUseShortcuts(options: {
    adapter: SiteAdapter
    outlineManager: OutlineManager
    isPanelVisible: boolean
  }) {
    const cleanups: Array<() => void> = []
    vi.doMock("react", () => ({
      useCallback: <T extends (...args: never[]) => unknown>(fn: T) => fn,
      useMemo: <T>(fn: () => T) => fn(),
      useRef: <T>(initial: T) => ({ current: initial }),
      useSyncExternalStore: <T>(_sub: unknown, getSnapshot: () => T) => getSnapshot(),
      useEffect: (effect: () => void | (() => void)) => {
        const cleanup = effect()
        if (typeof cleanup === "function") {
          cleanups.push(cleanup)
        }
      },
    }))

    let capturedHandlers: Partial<Record<ShortcutActionId, () => void>> = {}
    const shortcutManager = getShortcutManager()
    vi.spyOn(shortcutManager, "registerAll").mockImplementation((handlers) => {
      capturedHandlers = handlers
    })

    const { useShortcuts } = await import("~hooks/useShortcuts")
    const MountShortcutsHarness = () => {
      useShortcuts({
        settings: {
          ...DEFAULT_SETTINGS,
          features: {
            ...DEFAULT_SETTINGS.features,
            outline: {
              ...DEFAULT_SETTINGS.features.outline,
              enabled: true,
              autoUpdate: false,
              showUserQueries: false,
            },
          },
        },
        adapter: options.adapter,
        outlineManager: options.outlineManager,
        conversationManager: null,
        onPanelToggle: () => {},
        onThemeToggle: () => {},
        onOpenSettings: () => {},
        isPanelVisible: options.isPanelVisible,
      })
      return null
    }
    MountShortcutsHarness()

    return {
      handlers: capturedHandlers,
      unmount: () => cleanups.forEach((fn) => fn()),
    }
  }

  it("ensures fresh outline across all 7 outline shortcut actions while panel is collapsed and eliminates onlyUserQueries 300ms race", async () => {
    const headingEl = domEnv.document.createElement("h2")
    headingEl.textContent = "Lazy Heading"
    domEnv.document.body!.appendChild(headingEl)

    const headingsRef: { current: OutlineItem[] } = {
      current: [
        { level: 0, text: "User Query 1", isUserQuery: true, element: null },
        { level: 1, text: "Section 1", element: headingEl as unknown as Element },
        { level: 2, text: "Subsection 1.1", element: headingEl as unknown as Element },
      ],
    }
    const adapter = createMockOutlineAdapter(headingsRef)
    const onShowUserQueriesChange = vi.fn()
    const outlineManager = new OutlineManager(
      adapter,
      {
        ...DEFAULT_SETTINGS.features.outline,
        enabled: true,
        autoUpdate: false,
        showUserQueries: false,
      },
      undefined,
      onShowUserQueriesChange,
    )

    // 折叠态下，初始树为空且处于非活跃态
    expect(outlineManager.getIsActive()).toBe(false)
    expect(outlineManager.getTree()).toHaveLength(0)

    const ensureFreshSpy = vi.spyOn(outlineManager, "ensureFresh")
    const refreshSpy = vi.spyOn(outlineManager, "refresh")
    const setLevelSpy = vi.spyOn(outlineManager, "setLevel")
    const toggleGroupSpy = vi.spyOn(outlineManager, "toggleGroupMode")
    const toggleBookmarkSpy = vi.spyOn(outlineManager, "toggleBookmarkMode")
    const setShowUserQueriesSpy = vi.spyOn(outlineManager, "setShowUserQueries")

    const { handlers, unmount } = await mountUseShortcuts({
      adapter,
      outlineManager,
      isPanelVisible: false,
    })

    // 1. refreshOutline
    handlers[SHORTCUT_ACTIONS.REFRESH_OUTLINE]?.()
    expect(ensureFreshSpy).toHaveBeenCalledTimes(1)
    expect(outlineManager.getTree()).toHaveLength(1)

    // 2. toggleOutlineExpand
    handlers[SHORTCUT_ACTIONS.TOGGLE_OUTLINE_EXPAND]?.()
    expect(ensureFreshSpy).toHaveBeenCalledTimes(2)

    // 3. expandToLevel
    handlers[SHORTCUT_ACTIONS.EXPAND_LEVEL_1]?.()
    expect(ensureFreshSpy).toHaveBeenCalledTimes(3)
    expect(setLevelSpy).toHaveBeenCalledWith(1)

    // 4. toggleUserQueries (必须走 immediate: true)
    handlers[SHORTCUT_ACTIONS.TOGGLE_USER_QUERIES]?.()
    expect(ensureFreshSpy).toHaveBeenCalledTimes(4)
    expect(toggleGroupSpy).toHaveBeenCalledWith({ immediate: true })
    expect(outlineManager.getState().includeUserQueries).toBe(true)

    // 重置回 false 测试 onlyUserQueries
    outlineManager.setShowUserQueries(false, { immediate: true })
    refreshSpy.mockClear()
    setShowUserQueriesSpy.mockClear()
    setLevelSpy.mockClear()

    // 5. onlyUserQueries: ensureFresh -> setShowUserQueries(true, { immediate: true }) -> setLevel(0)
    handlers[SHORTCUT_ACTIONS.ONLY_USER_QUERIES]?.()
    expect(ensureFreshSpy).toHaveBeenCalledTimes(5)
    expect(setShowUserQueriesSpy).toHaveBeenCalledWith(true, { immediate: true })
    expect(setLevelSpy).toHaveBeenCalledWith(0)
    expect(outlineManager.getState().includeUserQueries).toBe(true)
    expect(outlineManager.getState().expandLevel).toBe(0)
    // 树中用户提问节点已同步就位且未挂载在旧树上
    const userNode = outlineManager.getTree().find((node) => node.isUserQuery)
    expect(userNode).toBeDefined()
    expect(userNode?.collapsed).toBe(true)

    // 推进 350ms：不应再有异步防抖 refresh 覆盖折叠状态
    const syncRefreshCount = refreshSpy.mock.calls.length
    vi.advanceTimersByTime(350)
    expect(refreshSpy).toHaveBeenCalledTimes(syncRefreshCount)

    // 6. toggleBookmarks
    handlers[SHORTCUT_ACTIONS.TOGGLE_BOOKMARKS]?.()
    expect(ensureFreshSpy).toHaveBeenCalledTimes(6)
    expect(toggleBookmarkSpy).toHaveBeenCalledTimes(1)

    // 7. navigateHeading
    await handlers[SHORTCUT_ACTIONS.NEXT_HEADING]?.()
    expect(ensureFreshSpy).toHaveBeenCalledTimes(7)

    unmount()
    outlineManager.destroy()
  })
})
