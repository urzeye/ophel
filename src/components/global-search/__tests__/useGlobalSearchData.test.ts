import React from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { SettingsSearchItem } from "~constants"
import type { ConversationManager } from "~core/conversation/manager"
import type { OutlineManager, OutlineNode } from "~core/outline-manager"
import { createMockChromeEnv, type MockChromeEnv } from "../../../test-utils/mocks"

type UseGlobalSearchDataFn =
  (typeof import("~components/global-search/useGlobalSearchData"))["useGlobalSearchData"]

function runUseGlobalSearchData(
  hook: UseGlobalSearchDataFn,
  params: Parameters<UseGlobalSearchDataFn>[0],
): ReturnType<UseGlobalSearchDataFn> {
  let captured: ReturnType<UseGlobalSearchDataFn> | null = null

  const Harness: React.FC = () => {
    captured = hook(params)
    return null
  }

  renderToStaticMarkup(React.createElement(Harness))
  if (!captured) {
    throw new Error("Hook did not produce a result")
  }
  return captured
}

describe("useGlobalSearchData", () => {
  let chromeEnv: MockChromeEnv
  let restoreChrome: () => void

  beforeEach(() => {
    chromeEnv = createMockChromeEnv()
    restoreChrome = chromeEnv.install()
    vi.stubGlobal("__PLATFORM__", "extension")
    vi.resetModules()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    restoreChrome()
    vi.restoreAllMocks()
  })

  const baseSettingsItems: SettingsSearchItem[] = [
    { settingId: "theme-mode", title: "Theme Mode", keywords: ["dark", "light"] },
    { settingId: "outline-enabled", title: "Enable Outline", keywords: ["heading", "toc"] },
  ]

  const createMockOutlineManager = (tree: OutlineNode[]) => {
    const getTree = vi.fn(() => tree)
    return {
      manager: { getTree } as unknown as OutlineManager,
      getTree,
    }
  }

  const createMockConversationManager = () => {
    const getConversations = vi.fn(() => [
      {
        id: "conv-1",
        siteId: "chatgpt",
        siteInstanceKey: "chatgpt",
        cid: "c1",
        title: "React Fiber Architecture",
        url: "https://chatgpt.com/c/conv-1",
        folderId: "inbox",
        pinned: true,
        tagIds: ["tag-1"],
        createdAt: 1000,
        updatedAt: 2000,
      },
      {
        id: "conv-2",
        siteId: "chatgpt",
        siteInstanceKey: "chatgpt",
        cid: "c1",
        title: "TypeScript Compiler Notes",
        url: "https://chatgpt.com/c/conv-2",
        folderId: "work",
        pinned: false,
        tagIds: [],
        createdAt: 1000,
        updatedAt: 3000,
      },
    ])
    const getFolders = vi.fn(() => [
      { id: "inbox", name: "Inbox", icon: "📥", isDefault: true },
      { id: "work", name: "Work", icon: "💼" },
    ])
    const getTags = vi.fn(() => [{ id: "tag-1", name: "Frontend", color: "#3b82f6" }])
    const getSiteInstanceKey = vi.fn(() => "chatgpt")

    return {
      manager: {
        getConversations,
        getFolders,
        getTags,
        getSiteInstanceKey,
      } as unknown as ConversationManager,
      getConversations,
    }
  }

  const makeOutlineNode = (
    overrides: Partial<OutlineNode> & { level: number; text: string; index: number },
  ): OutlineNode => ({
    relativeLevel: overrides.level,
    collapsed: false,
    element: null,
    children: [],
    ...overrides,
  })

  it("short-circuits with empty stable structures when disabled and avoids reading outline/conversations", async () => {
    const { useGlobalSearchData } = await import("~components/global-search/useGlobalSearchData")
    const { manager: outlineManager, getTree } = createMockOutlineManager([
      makeOutlineNode({ level: 1, text: "Hidden heading", index: 0, isUserQuery: false }),
    ])
    const { manager: conversationManager, getConversations } = createMockConversationManager()

    const first = runUseGlobalSearchData(useGlobalSearchData, {
      enabled: false,
      activeGlobalSearchPlainQuery: "react",
      enableFuzzySearch: true,
      activeGlobalSearchSyntaxFilters: [],
      settingsSearchResults: baseSettingsItems,
      resolveSettingSearchTitle: (item) => item.title || item.settingId,
      getSettingsBreadcrumb: () => "General",
      conversationManager,
      conversationsSnapshot: {},
      foldersSnapshot: [],
      tagsSnapshot: [],
      promptsSnapshot: [
        {
          id: "p1",
          title: "Summarize",
          content: "Summarize the article",
          category: "Writing",
        },
      ],
      outlineManager,
      outlineSearchVersion: 1,
      getLocalizedText: (def) => def.fallback,
      resolveShortcutLabel: () => null,
      passThroughModifierLabel: "Ctrl",
      activeGlobalSearchCategory: "all",
      expandedGlobalSearchCategories: {},
      allCategoryItemLimit: 5,
    })

    const second = runUseGlobalSearchData(useGlobalSearchData, {
      enabled: false,
      activeGlobalSearchPlainQuery: "other query",
      enableFuzzySearch: true,
      activeGlobalSearchSyntaxFilters: [],
      settingsSearchResults: baseSettingsItems,
      resolveSettingSearchTitle: (item) => item.title || item.settingId,
      getSettingsBreadcrumb: () => "General",
      conversationManager,
      conversationsSnapshot: {},
      foldersSnapshot: [],
      tagsSnapshot: [],
      promptsSnapshot: [],
      outlineManager,
      outlineSearchVersion: 2,
      getLocalizedText: (def) => def.fallback,
      resolveShortcutLabel: () => null,
      passThroughModifierLabel: "Ctrl",
      activeGlobalSearchCategory: "all",
      expandedGlobalSearchCategories: {},
      allCategoryItemLimit: 5,
    })

    expect(getTree).not.toHaveBeenCalled()
    expect(getConversations).not.toHaveBeenCalled()
    expect(first.filteredGlobalSearchResults).toBe(second.filteredGlobalSearchResults)
    expect(first.groupedGlobalSearchResults).toBe(second.groupedGlobalSearchResults)
    expect(first.globalSearchResultCounts).toBe(second.globalSearchResultCounts)
    expect(first.visibleGlobalSearchResults).toBe(second.visibleGlobalSearchResults)
    expect(first.globalSearchResultCounts.all).toBe(0)
  })

  it("indexes, scores, filters, and groups settings, conversations, prompts, and outline when enabled", async () => {
    const { useGlobalSearchData } = await import("~components/global-search/useGlobalSearchData")
    const { manager: outlineManager, getTree } = createMockOutlineManager([
      makeOutlineNode({
        level: 0,
        text: "Explain React hooks",
        index: 0,
        isUserQuery: true,
        queryIndex: 1,
        children: [
          makeOutlineNode({
            level: 2,
            text: "React useMemo details",
            index: 1,
            isUserQuery: false,
          }),
        ],
      }),
    ])
    const { manager: conversationManager, getConversations } = createMockConversationManager()

    const result = runUseGlobalSearchData(useGlobalSearchData, {
      enabled: true,
      activeGlobalSearchPlainQuery: "react",
      enableFuzzySearch: true,
      activeGlobalSearchSyntaxFilters: [],
      settingsSearchResults: baseSettingsItems,
      resolveSettingSearchTitle: (item) => item.title || item.settingId,
      getSettingsBreadcrumb: () => "General / Appearance",
      conversationManager,
      conversationsSnapshot: {},
      foldersSnapshot: [],
      tagsSnapshot: [],
      promptsSnapshot: [
        {
          id: "p-react",
          title: "React",
          content: "Review React component performance",
          category: "Code",
        },
        {
          id: "p-other",
          title: "SQL Helper",
          content: "Write PostgreSQL query",
          category: "Data",
        },
      ],
      outlineManager,
      outlineSearchVersion: 1,
      getLocalizedText: (def) => def.fallback,
      resolveShortcutLabel: () => null,
      passThroughModifierLabel: "Ctrl",
      activeGlobalSearchCategory: "all",
      expandedGlobalSearchCategories: {},
      allCategoryItemLimit: 5,
    })

    expect(getTree).toHaveBeenCalledTimes(1)
    expect(getConversations).toHaveBeenCalledTimes(1)

    expect(result.globalSearchResultCounts).toEqual({
      all: 4,
      outline: 2,
      conversations: 1,
      prompts: 1,
      settings: 0,
      tips: 0,
    })

    // 分类顺序保持 outline -> conversations -> prompts；prefix 匹配 "React useMemo details" (outline:1) 优先于 includes 匹配 "Explain React hooks" (outline:0)
    expect(result.groupedGlobalSearchResults.map((g) => g.category)).toEqual([
      "outline",
      "conversations",
      "prompts",
    ])
    expect(result.visibleGlobalSearchResults.map((item) => item.id)).toEqual([
      "outline:1",
      "outline:0",
      "conversations:conv-1",
      "prompts:p-react",
    ])
  })

  it("supports category filtering, syntax filters, and exact vs prefix ranking", async () => {
    const { useGlobalSearchData } = await import("~components/global-search/useGlobalSearchData")
    const { manager: outlineManager } = createMockOutlineManager([])
    const { manager: conversationManager } = createMockConversationManager()

    const ranked = runUseGlobalSearchData(useGlobalSearchData, {
      enabled: true,
      activeGlobalSearchPlainQuery: "mode",
      enableFuzzySearch: false,
      activeGlobalSearchSyntaxFilters: [],
      settingsSearchResults: [
        { settingId: "theme-mode-extra", title: "Mode Selector Extra", keywords: [] },
        { settingId: "theme-mode", title: "Mode", keywords: [] },
        { settingId: "dark-mode", title: "Dark Mode", keywords: [] },
      ],
      resolveSettingSearchTitle: (item) => item.title || item.settingId,
      getSettingsBreadcrumb: () => "General",
      conversationManager,
      conversationsSnapshot: {},
      foldersSnapshot: [],
      tagsSnapshot: [],
      promptsSnapshot: [],
      outlineManager,
      outlineSearchVersion: 1,
      getLocalizedText: (def) => def.fallback,
      resolveShortcutLabel: () => null,
      passThroughModifierLabel: "Ctrl",
      activeGlobalSearchCategory: "settings",
      expandedGlobalSearchCategories: {},
      allCategoryItemLimit: 5,
    })

    // exact ("Mode") > prefix ("Mode Selector Extra") > includes ("Dark Mode")
    expect(ranked.visibleGlobalSearchResults.map((item) => item.settingId)).toEqual([
      "theme-mode",
      "theme-mode-extra",
      "dark-mode",
    ])

    // 语法过滤 tag:Frontend 应命中带有 Frontend 标签的 conv-1
    const tagFiltered = runUseGlobalSearchData(useGlobalSearchData, {
      enabled: true,
      activeGlobalSearchPlainQuery: "",
      enableFuzzySearch: false,
      activeGlobalSearchSyntaxFilters: [
        { id: "tag:frontend", key: "tag", value: "Frontend", normalizedValue: "frontend" },
      ],
      settingsSearchResults: baseSettingsItems,
      resolveSettingSearchTitle: (item) => item.title || item.settingId,
      getSettingsBreadcrumb: () => "General",
      conversationManager,
      conversationsSnapshot: {},
      foldersSnapshot: [],
      tagsSnapshot: [],
      promptsSnapshot: [],
      outlineManager,
      outlineSearchVersion: 1,
      getLocalizedText: (def) => def.fallback,
      resolveShortcutLabel: () => null,
      passThroughModifierLabel: "Ctrl",
      activeGlobalSearchCategory: "all",
      expandedGlobalSearchCategories: {},
      allCategoryItemLimit: 5,
    })

    expect(tagFiltered.visibleGlobalSearchResults.map((item) => item.conversationId)).toEqual([
      "conv-1",
    ])
  })
})
