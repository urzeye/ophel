/**
 * 统一存储生命周期总线（Clear-All / Restore）
 *
 * 严格保持零业务管理器静态依赖（DAG）：仅依赖 PersistWriteGate 与消息常量。
 * 各上下文宿主（extension-bootstrap / userscript entry / App）向总线注册清理回调，
 * 在清库或恢复备份写入生效前同步锁死 persist 写盘并停用所有活跃模块。
 */

import { discardAndLockPersistWrites } from "~stores/chrome-adapter"
import {
  EVENT_CLEAR_ALL_DATA,
  MSG_CLEAR_ALL_DATA,
  MSG_PREPARE_STORAGE_RESET,
  MSG_RESTORE_DATA,
} from "~utils/messaging"
import { CLEAR_ALL_FLAG_KEY } from "~utils/storage"

export type StorageResetListener = () => void

type ChromeStorageChangeListener = (
  changes: Record<string, { oldValue?: unknown; newValue?: unknown }>,
  areaName: string,
) => void

const STORAGE_RESET_LOCAL_CACHE_KEYS = [
  "ophel_ext_theme_cache",
  "ophel_us_theme_cache",
  "ophel:global-search-shortcut-nudge:v1",
] as const

const resetListeners = new Set<StorageResetListener>()
let selfInitiatedStorageReset = false
let storageResetInProgress = false
let pendingClearAllStorageListener: ChromeStorageChangeListener | null = null

const clearPendingClearAllStorageListener = (): void => {
  if (!pendingClearAllStorageListener) return
  if (typeof chrome !== "undefined" && chrome?.storage?.onChanged?.removeListener) {
    chrome.storage.onChanged.removeListener(pendingClearAllStorageListener)
  }
  pendingClearAllStorageListener = null
}

const clearThemeCacheFromLocalStorage = (): void => {
  if (typeof localStorage === "undefined") return
  try {
    for (const key of STORAGE_RESET_LOCAL_CACHE_KEYS) {
      localStorage.removeItem(key)
    }
  } catch (error) {
    console.warn("[Ophel] Failed to clear cached theme entries from localStorage:", error)
  }
}

/**
 * 注册页面级存储重置（Clear-All / Restore）清理回调，返回注销函数
 */
export function registerStorageResetListener(listener: StorageResetListener): () => void {
  resetListeners.add(listener)
  return () => {
    resetListeners.delete(listener)
  }
}

/**
 * 标记当前上下文主动发起了 Clear-All / Restore（防止接收自身广播时抢先 reload）
 */
export function markSelfInitiatedStorageReset(): void {
  selfInitiatedStorageReset = true
}

/**
 * 只读判断当前上下文是否为主动发起存储重置的页面（不消费标记）
 */
export function isSelfInitiatedStorageReset(): boolean {
  return selfInitiatedStorageReset
}

/**
 * 显式清除自发起标记（用于操作异常未重载的恢复分支）
 */
export function clearSelfInitiatedStorageReset(): void {
  selfInitiatedStorageReset = false
}

/**
 * 消费自发起标记（命中一次后清零并返回 true，否则返回 false）
 */
export function consumeSelfInitiatedStorageReset(): boolean {
  if (!selfInitiatedStorageReset) {
    return false
  }
  selfInitiatedStorageReset = false
  return true
}

/**
 * 当前上下文是否已进入存储重置停用态（用于阻断异步初始化与设置订阅重入）
 */
export function isStorageResetInProgress(): boolean {
  return storageResetInProgress
}

/**
 * 同步停用当前上下文所有持久化写入与活跃模块（幂等且异常隔离）：
 * 1. 调用 discardAndLockPersistWrites() 丢弃挂起队列并永久锁死 Store persist 写入
 * 2. 置 storageResetInProgress = true
 * 3. 依次执行全部已注册清理回调（单条异常不中断后续清理）
 * 4. 清理 localStorage 主题缓存并派发兼容事件
 */
export function prepareContextForStorageReset(): void {
  discardAndLockPersistWrites()

  if (storageResetInProgress) {
    return
  }
  storageResetInProgress = true

  for (const listener of Array.from(resetListeners)) {
    try {
      listener()
    } catch (error) {
      console.warn("[Ophel] Storage reset listener failed:", error)
    }
  }

  clearThemeCacheFromLocalStorage()

  if (
    typeof window !== "undefined" &&
    typeof window.dispatchEvent === "function" &&
    typeof CustomEvent === "function"
  ) {
    try {
      window.dispatchEvent(new CustomEvent(EVENT_CLEAR_ALL_DATA))
    } catch {
      // 忽略测试桩或不完整环境下的事件派发错误
    }
  }
}

/**
 * 扩展端唯一承接 MSG_PREPARE_STORAGE_RESET / MSG_CLEAR_ALL_DATA / MSG_RESTORE_DATA 的消息分发处理器
 */
export function handleExtensionStorageMessage(
  message: { type?: string } | null | undefined,
  sendResponse: (response: { success: boolean }) => void,
): boolean {
  const type = message?.type
  if (
    type !== MSG_PREPARE_STORAGE_RESET &&
    type !== MSG_CLEAR_ALL_DATA &&
    type !== MSG_RESTORE_DATA
  ) {
    return false
  }

  const isSelfInitiated = isSelfInitiatedStorageReset()

  if (type === MSG_PREPARE_STORAGE_RESET) {
    if (!isSelfInitiated) {
      prepareContextForStorageReset()
    }
    sendResponse({ success: true })
    return true
  }

  prepareContextForStorageReset()
  sendResponse({ success: true })

  if (isSelfInitiated || typeof window === "undefined") {
    return true
  }

  if (type === MSG_CLEAR_ALL_DATA) {
    if (
      typeof chrome !== "undefined" &&
      typeof chrome?.storage?.onChanged?.addListener === "function" &&
      !pendingClearAllStorageListener
    ) {
      const listener: ChromeStorageChangeListener = (changes, areaName) => {
        if (areaName === "local" && typeof changes?.[CLEAR_ALL_FLAG_KEY]?.newValue === "number") {
          clearPendingClearAllStorageListener()
          window.location.reload()
        }
      }
      pendingClearAllStorageListener = listener
      chrome.storage.onChanged.addListener(listener)
    }
    return true
  }

  setTimeout(() => {
    window.location.reload()
  }, 0)

  return true
}

/**
 * 油猴端 GM_addValueChangeListener 跨标签页 Clear-All / Restore 处理器
 */
export function handleUserscriptRemoteStorageChange(
  _name: string,
  _oldValue: unknown,
  newValue: unknown,
  remote: boolean,
): void {
  if (!remote || typeof newValue !== "number") return
  if (isSelfInitiatedStorageReset() || isStorageResetInProgress()) return

  prepareContextForStorageReset()
  if (typeof window !== "undefined") {
    window.location.reload()
  }
}

/**
 * 仅用于测试环境的生命周期状态复位
 */
export function resetStorageLifecycleForTest(): void {
  clearPendingClearAllStorageListener()
  resetListeners.clear()
  selfInitiatedStorageReset = false
  storageResetInProgress = false
}
