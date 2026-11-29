import { useMemo } from "react"

import { DEFAULT_SETTINGS } from "~constants/default-settings"
import type { Settings } from "~utils/storage"

export type OutlineSettingsSlice = Settings["features"]["outline"]

export interface GlobalSearchOutlineController {
  getIsActive: () => boolean
  setGlobalSearchActive: (active: boolean) => void
  refresh: (overrideLevel?: number, immediate?: boolean) => void
}

/**
 * 比较两份大纲设置切片是否值相等
 */
export function areOutlineSettingsEqual(
  left: OutlineSettingsSlice | undefined,
  right: OutlineSettingsSlice | undefined,
): boolean {
  if (left === right) return true
  if (!left || !right) return false
  return (
    left.enabled === right.enabled &&
    left.maxLevel === right.maxLevel &&
    left.autoUpdate === right.autoUpdate &&
    left.updateInterval === right.updateInterval &&
    left.showUserQueries === right.showUserQueries &&
    left.followMode === right.followMode &&
    left.expandLevel === right.expandLevel &&
    left.inlineBookmarkMode === right.inlineBookmarkMode &&
    left.panelBookmarkMode === right.panelBookmarkMode &&
    left.showWordCount === right.showWordCount
  )
}

/**
 * 为大纲设置切片提供按值稳定化后的对象引用，避免 normalizeSettings()
 * 在修改无关设置时重建 features.outline 引用并误触发 OutlineManager.updateSettings。
 */
export function useStableOutlineSettings(
  rawOutlineSettings: OutlineSettingsSlice | undefined,
): OutlineSettingsSlice | undefined {
  const hasOutlineSettings = Boolean(rawOutlineSettings)
  const enabled = rawOutlineSettings?.enabled ?? DEFAULT_SETTINGS.features.outline.enabled
  const maxLevel = rawOutlineSettings?.maxLevel ?? DEFAULT_SETTINGS.features.outline.maxLevel
  const autoUpdate = rawOutlineSettings?.autoUpdate ?? DEFAULT_SETTINGS.features.outline.autoUpdate
  const updateInterval =
    rawOutlineSettings?.updateInterval ?? DEFAULT_SETTINGS.features.outline.updateInterval
  const showUserQueries =
    rawOutlineSettings?.showUserQueries ?? DEFAULT_SETTINGS.features.outline.showUserQueries
  const followMode = rawOutlineSettings?.followMode ?? DEFAULT_SETTINGS.features.outline.followMode
  const expandLevel =
    rawOutlineSettings?.expandLevel ?? DEFAULT_SETTINGS.features.outline.expandLevel
  const inlineBookmarkMode =
    rawOutlineSettings?.inlineBookmarkMode ?? DEFAULT_SETTINGS.features.outline.inlineBookmarkMode
  const panelBookmarkMode =
    rawOutlineSettings?.panelBookmarkMode ?? DEFAULT_SETTINGS.features.outline.panelBookmarkMode
  const showWordCount =
    rawOutlineSettings?.showWordCount ?? DEFAULT_SETTINGS.features.outline.showWordCount

  return useMemo<OutlineSettingsSlice | undefined>(() => {
    if (!hasOutlineSettings) return undefined
    return {
      enabled,
      maxLevel,
      autoUpdate,
      updateInterval,
      showUserQueries,
      followMode,
      expandLevel,
      inlineBookmarkMode,
      panelBookmarkMode,
      showWordCount,
    }
  }, [
    autoUpdate,
    enabled,
    expandLevel,
    followMode,
    hasOutlineSettings,
    inlineBookmarkMode,
    maxLevel,
    panelBookmarkMode,
    showUserQueries,
    showWordCount,
    updateInterval,
  ])
}

/**
 * 预热并同步刷新全局搜索所需的大纲树：
 * - 原关闭态：setGlobalSearchActive(true) 内部已同步执行 1 次立即刷新，绝不追加冗余 refresh()；
 * - 原开启态：setGlobalSearchActive(true) 不会刷新，显式调用 immediate = true 同步补齐首帧最新树。
 */
export function prepareOutlineForGlobalSearch(outlineManager: GlobalSearchOutlineController): void {
  const wasActive = outlineManager.getIsActive()
  outlineManager.setGlobalSearchActive(true)
  if (wasActive) {
    outlineManager.refresh(undefined, true)
  }
}
