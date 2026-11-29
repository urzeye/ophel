import { useRef } from "react"

import type { Settings } from "~utils/storage"

export type OutlineSettingsSlice = Settings["features"]["outline"]

export interface GlobalSearchOutlineController {
  getIsActive: () => boolean
  setGlobalSearchActive: (active: boolean) => void
  refresh: (overrideLevel?: number, immediate?: boolean) => void
}

/**
 * 通用对象浅比较（Object.is），新增大纲设置字段时无需手工同步字段清单。
 */
export function areOutlineSettingsEqual(
  left: OutlineSettingsSlice | undefined,
  right: OutlineSettingsSlice | undefined,
): boolean {
  if (Object.is(left, right)) return true
  if (!left || !right) return false
  const leftKeys = Object.keys(left) as Array<keyof OutlineSettingsSlice>
  const rightKeys = Object.keys(right)
  if (leftKeys.length !== rightKeys.length) return false
  return leftKeys.every(
    (key) => Object.prototype.hasOwnProperty.call(right, key) && Object.is(left[key], right[key]),
  )
}

/**
 * 为大纲设置切片提供按值浅比较稳定化后的对象引用，避免 normalizeSettings()
 * 在修改无关设置时重建 features.outline 引用并误触发 OutlineManager.updateSettings。
 */
export function useStableOutlineSettings(
  rawOutlineSettings: OutlineSettingsSlice | undefined,
): OutlineSettingsSlice | undefined {
  const stableRef = useRef<OutlineSettingsSlice | undefined>(rawOutlineSettings)
  if (!areOutlineSettingsEqual(stableRef.current, rawOutlineSettings)) {
    stableRef.current = rawOutlineSettings
  }
  return stableRef.current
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
