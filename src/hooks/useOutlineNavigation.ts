import { useCallback, useSyncExternalStore } from "react"

import type { OutlineManager } from "~core/outline-manager"
import { anchorStore } from "~stores/anchor-store"
import {
  canNavigateOutlineContext,
  navigateOutlineContext,
  type OutlineNavigationAction,
} from "~utils/outline-navigation"

/**
 * 仅订阅大纲导航上下文（不订阅 anchorStore 数值变更），
 * 避免点击大纲/保存锚点时触发整个 MainPanel 或 QuickButtons 重渲染。
 */
export function useOutlineNavigationContext(manager?: OutlineManager | null) {
  const subscribe = useCallback(
    (listener: () => void) => manager?.subscribe(listener) ?? (() => {}),
    [manager],
  )
  const getContext = useCallback(() => manager?.getNavigationContext() ?? null, [manager])
  const getKey = useCallback(() => getContext()?.key ?? "default", [getContext])
  const key = useSyncExternalStore(subscribe, getKey)
  const context = getContext()
  const navigate = useCallback(
    (action: OutlineNavigationAction) => navigateOutlineContext(getContext, action),
    [getContext],
  )

  return {
    key,
    isSourceNavigation: context !== null,
    canNavigate: context === null || canNavigateOutlineContext(context),
    navigate,
  }
}

/**
 * 仅订阅当前导航上下文是否存在锚点（boolean），
 * 锚点位置在非空数值之间更新时（如多次点击大纲）不触发 React 重渲染。
 */
export function useHasOutlineAnchor(manager?: OutlineManager | null): boolean {
  const { key } = useOutlineNavigationContext(manager)
  const getHasAnchor = useCallback(() => anchorStore.getSnapshot(key) !== null, [key])
  return useSyncExternalStore(anchorStore.subscribe, getHasAnchor)
}

export function useOutlineNavigation(manager?: OutlineManager | null) {
  const { key, isSourceNavigation, canNavigate, navigate } = useOutlineNavigationContext(manager)
  const getAnchor = useCallback(() => anchorStore.getSnapshot(key), [key])
  const anchorPosition = useSyncExternalStore(anchorStore.subscribe, getAnchor)

  return {
    isSourceNavigation,
    canNavigate,
    anchorPosition,
    hasAnchor: anchorPosition !== null,
    navigate,
  }
}
