import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { OutlineItem, SiteAdapter } from "~adapters/base"
import { DEFAULT_SETTINGS } from "~constants/default-settings"
import { OutlineManager } from "~core/outline-manager"
import { EVENT_OUTLINE_DATA_UPDATED, EVENT_OUTLINE_JUMP_COMPLETED } from "~utils/messaging"
import {
  createMockChromeEnv,
  createMockDomEnv,
  createMockGmEnv,
  type MockChromeEnv,
  type MockDomEnv,
  type MockGmEnv,
} from "../../test-utils/mocks"

function createMockOutlineAdapter(options: {
  headingsRef: { current: OutlineItem[] }
  isGeneratingRef?: { current: boolean }
  extractSpy?: ReturnType<typeof vi.fn>
}): SiteAdapter {
  const { headingsRef, isGeneratingRef = { current: false }, extractSpy } = options
  const stub = {
    getSiteId: () => "chatgpt",
    getSiteInstanceKey: () => "chatgpt",
    canClaimLegacySiteData: () => false,
    getCurrentCid: () => "",
    getSessionId: () => "session-1",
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
    isGenerating: () => isGeneratingRef.current,
    extractOutlineForSource: (
      sourceId: string,
      maxLevel?: number,
      showUserQueries?: boolean,
      showWordCount?: boolean,
    ) => {
      extractSpy?.(sourceId, maxLevel, showUserQueries, showWordCount)
      return headingsRef.current
        .filter((item) => {
          if (item.isUserQuery) return Boolean(showUserQueries)
          return maxLevel === undefined || item.level <= maxLevel
        })
        .map((item) => ({ ...item }))
    },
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

describe("OutlineManager lifecycle, gating & timers (H2, M6, M4)", () => {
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
    restoreGm?.()
    restoreChrome?.()
    restoreDom?.()
    vi.unstubAllGlobals()
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it("defers updateSettings DOM extraction while inactive or hidden and ignores non-structural settings (H2)", () => {
    const headingsRef: { current: OutlineItem[] } = {
      current: [{ level: 1, text: "H1 Title", element: null }],
    }
    const extractSpy = vi.fn()
    const adapter = createMockOutlineAdapter({ headingsRef, extractSpy })
    const baseOutline = { ...DEFAULT_SETTINGS.features.outline, enabled: true, autoUpdate: false }
    const manager = new OutlineManager(adapter, baseOutline)

    expect(extractSpy).toHaveBeenCalledTimes(0)

    // 1. 折叠态下修改结构字段（maxLevel）：只记录脏标记，不触发提取
    manager.updateSettings({ ...baseOutline, maxLevel: 4 })
    vi.advanceTimersByTime(500)
    expect(extractSpy).toHaveBeenCalledTimes(0)

    // 2. 展开面板后立刻同步补刷 1 次
    manager.setActive(true)
    expect(extractSpy).toHaveBeenCalledTimes(1)
    expect(manager.getTree()).toHaveLength(1)

    // 3. 活跃态修改不影响树结构的配置（updateInterval / followMode / inlineBookmarkMode）：0 次重建
    manager.updateSettings({
      ...baseOutline,
      maxLevel: 4,
      updateInterval: 5,
      followMode: "manual",
      inlineBookmarkMode: "hover",
    })
    vi.advanceTimersByTime(500)
    expect(extractSpy).toHaveBeenCalledTimes(1)

    // 4. 页面切入后台（document.hidden = true）后修改结构字段：不触发提取，恢复可见后立即同步补刷
    domEnv.document.hidden = true
    domEnv.document.dispatchEvent({ type: "visibilitychange" })
    manager.updateSettings({
      ...baseOutline,
      maxLevel: 3,
      updateInterval: 5,
      followMode: "manual",
      inlineBookmarkMode: "hover",
    })
    vi.advanceTimersByTime(500)
    expect(extractSpy).toHaveBeenCalledTimes(1)

    domEnv.document.hidden = false
    domEnv.document.dispatchEvent({ type: "visibilitychange" })
    expect(extractSpy).toHaveBeenCalledTimes(2)

    manager.destroy()
  })

  it("does not schedule [80, 250, 600, 1200]ms route probes on handleUrlChange while inactive, and refreshes synchronously on activation (H2)", () => {
    const headingsRef: { current: OutlineItem[] } = {
      current: [{ level: 1, text: "Old Route Heading", element: null }],
    }
    const extractSpy = vi.fn()
    const adapter = createMockOutlineAdapter({ headingsRef, extractSpy })
    const manager = new OutlineManager(adapter, {
      ...DEFAULT_SETTINGS.features.outline,
      enabled: true,
      autoUpdate: false,
    })

    // 先激活以构造旧树，再折叠
    manager.setActive(true)
    expect(manager.getTree()).toHaveLength(1)
    manager.setActive(false)
    extractSpy.mockClear()

    // 切到新路由并切换页面内容
    headingsRef.current = [{ level: 2, text: "New Route Heading", element: null }]
    manager.handleUrlChange()
    expect(manager.getTree()).toHaveLength(0)

    // 推进超过全部 1200ms 路由探测窗口：折叠态应 0 次提取
    vi.advanceTimersByTime(2000)
    expect(extractSpy).toHaveBeenCalledTimes(0)

    // 展开面板时立刻消费 pendingPostGenerationRefresh 并同步抓到新路由树
    manager.setActive(true)
    expect(extractSpy).toHaveBeenCalledTimes(1)
    expect(manager.getTree().map((n) => n.text)).toEqual(["New Route Heading"])

    manager.destroy()
  })

  it("cancels 500ms postGenerationTimer, route timers, and jump timers on destroy and clears treeKey/levelCounts on empty tree (M6)", () => {
    const headingsRef: { current: OutlineItem[] } = {
      current: [
        { level: 1, text: "Heading 1", element: null },
        { level: 2, text: "Heading 2", element: null },
      ],
    }
    const isGeneratingRef = { current: true }
    const extractSpy = vi.fn()
    const adapter = createMockOutlineAdapter({ headingsRef, isGeneratingRef, extractSpy })
    const manager = new OutlineManager(adapter, {
      ...DEFAULT_SETTINGS.features.outline,
      enabled: true,
      autoUpdate: true,
      updateInterval: 1,
    })

    manager.setActive(true)
    expect(manager.getState().levelCounts).toEqual({ 1: 1, 2: 1 })
    expect(manager.getTree()).toHaveLength(1)

    // 触发一次生成期 -> 生成结束，安排 500ms postGenerationTimer
    const internal = manager as unknown as { executeAutoUpdate: () => void }
    internal.executeAutoUpdate() // wasGenerating = true
    isGeneratingRef.current = false
    internal.executeAutoUpdate() // 调度 500ms postGenerationTimer

    // 同时调度 handleUrlChange 路由探测与 EVENT_OUTLINE_JUMP_COMPLETED 跳转探测
    // （此时添加无 element 的树节点使 hasPositionlessOutlineNodes() 为 true）
    domEnv.window.postMessage({ type: EVENT_OUTLINE_JUMP_COMPLETED })
    manager.handleUrlChange()

    extractSpy.mockClear()
    // 立即销毁：所有托管定时器应被 clearTimeout，推进 5s 后 0 次调用
    manager.destroy()
    vi.advanceTimersByTime(5000)
    expect(extractSpy).toHaveBeenCalledTimes(0)

    // 另建实例验证空树刷新清空 treeKey / levelCounts / isAllExpanded
    const manager2 = new OutlineManager(adapter, {
      ...DEFAULT_SETTINGS.features.outline,
      enabled: true,
      autoUpdate: false,
      expandLevel: 6,
    })
    manager2.setActive(true)
    expect(Object.keys(manager2.getState().levelCounts).length).toBeGreaterThan(0)
    expect(manager2.getState().isAllExpanded).toBe(true)

    headingsRef.current = []
    manager2.refresh(undefined, true)
    expect(manager2.getTree()).toEqual([])
    expect(manager2.getState().levelCounts).toEqual({})
    expect(manager2.getState().isAllExpanded).toBe(false)

    // 重新出现相同标题时，因 treeKey 已清空，必须完整重建而非静默跳过
    headingsRef.current = [
      { level: 1, text: "Heading 1", element: null },
      { level: 2, text: "Heading 2", element: null },
    ]
    manager2.refresh(undefined, true)
    expect(manager2.getTree()).toHaveLength(1)
    expect(manager2.getState().levelCounts).toEqual({ 1: 1, 2: 1 })

    manager2.destroy()
  })

  it("supports immediate mode in setShowUserQueries and gates EVENT_OUTLINE_DATA_UPDATED when inactive (H2, M4)", () => {
    const headingsRef: { current: OutlineItem[] } = {
      current: [
        { level: 0, text: "User Prompt", isUserQuery: true, element: null },
        { level: 1, text: "Answer Section", element: null },
      ],
    }
    const extractSpy = vi.fn()
    const adapter = createMockOutlineAdapter({ headingsRef, extractSpy })
    const onShowChange = vi.fn()
    const manager = new OutlineManager(
      adapter,
      {
        ...DEFAULT_SETTINGS.features.outline,
        enabled: true,
        autoUpdate: false,
        showUserQueries: false,
      },
      undefined,
      onShowChange,
    )

    // 折叠态收到 EVENT_OUTLINE_DATA_UPDATED 时只记脏，不提取
    domEnv.window.postMessage({ type: EVENT_OUTLINE_DATA_UPDATED })
    vi.advanceTimersByTime(500)
    expect(extractSpy).toHaveBeenCalledTimes(0)

    // 折叠态通过 immediate: true 立即重建含用户提问的树（供快捷键 onlyUserQueries 紧接着 setLevel(0)）
    manager.setShowUserQueries(true, { immediate: true })
    expect(extractSpy).toHaveBeenCalledTimes(1)
    expect(manager.getTree().some((n) => n.isUserQuery)).toBe(true)
    expect(onShowChange).toHaveBeenCalledWith(true)

    // 回流同步同值 updateSettings 不应触发冗余提取
    manager.updateSettings({
      ...DEFAULT_SETTINGS.features.outline,
      enabled: true,
      autoUpdate: false,
      showUserQueries: true,
    })
    vi.advanceTimersByTime(500)
    expect(extractSpy).toHaveBeenCalledTimes(1)

    manager.destroy()
  })

  it("recalculates collapsed state on cross-tab expandLevel sync in both inactive and active states without redundant triggers", () => {
    const headingsRef: { current: OutlineItem[] } = {
      current: [
        { level: 1, text: "Root H1", element: null },
        { level: 2, text: "Child H2", element: null },
      ],
    }
    const extractSpy = vi.fn()
    const adapter = createMockOutlineAdapter({ headingsRef, extractSpy })
    const baseOutline = {
      ...DEFAULT_SETTINGS.features.outline,
      enabled: true,
      autoUpdate: false,
      expandLevel: 6,
    }
    const manager = new OutlineManager(adapter, baseOutline)

    // 1. 首次激活展开全部层级
    manager.setActive(true)
    expect(extractSpy).toHaveBeenCalledTimes(1)
    expect(manager.getTree()[0].collapsed).toBe(false)
    expect(manager.getState().isAllExpanded).toBe(true)

    // 2. 折叠态下跨标签同步 expandLevel -> 1：不立即提取，展开时重算 initializeCollapsedState
    manager.setActive(false)
    manager.updateSettings({ ...baseOutline, expandLevel: 1 })
    vi.advanceTimersByTime(500)
    expect(extractSpy).toHaveBeenCalledTimes(1)

    manager.setActive(true)
    expect(extractSpy).toHaveBeenCalledTimes(2)
    expect(manager.getTree()[0].collapsed).toBe(true)
    expect(manager.getState().isAllExpanded).toBe(false)

    // 3. 活跃态下跨标签同步 expandLevel -> 6：走 300ms 防抖后重算为展开
    manager.updateSettings({ ...baseOutline, expandLevel: 6 })
    expect(extractSpy).toHaveBeenCalledTimes(2)
    vi.advanceTimersByTime(350)
    expect(extractSpy).toHaveBeenCalledTimes(3)
    expect(manager.getTree()[0].collapsed).toBe(false)
    expect(manager.getState().isAllExpanded).toBe(true)

    // 4. 同页 setLevel 触发同值回流与无关设置更新均不应再触发提取
    manager.setLevel(1)
    manager.updateSettings({ ...baseOutline, expandLevel: 1, followMode: "manual" })
    vi.advanceTimersByTime(500)
    expect(extractSpy).toHaveBeenCalledTimes(3)

    manager.destroy()
  })
})
