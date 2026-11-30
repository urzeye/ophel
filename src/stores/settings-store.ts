/**
 * Settings Store - Zustand 状态管理
 *
 * 统一管理 settings 状态，替代多处 useStorage 调用
 * 使用 persist 中间件与 chrome.storage.local 同步
 */

import { create } from "zustand"
import { createJSONStorage, persist, type StateStorage } from "zustand/middleware"

import { DEFAULT_SETTINGS, type Settings } from "~utils/storage"
import {
  migrateLegacySiteSettings,
  normalizeSettings,
  type SettingsInput,
} from "~utils/settings-normalize"

import { chromeStorageAdapter } from "./chrome-adapter"

// 构建时注入的平台标识
declare const __PLATFORM__: "extension" | "userscript"

// 仅浏览器扩展环境会注册 chrome.storage.onChanged 监听（油猴端存在空 polyfill，必须显式排除）
const isExtension = Boolean(
  (typeof __PLATFORM__ === "undefined" || __PLATFORM__ !== "userscript") &&
    typeof chrome !== "undefined" &&
    chrome.storage?.onChanged,
)

let isUpdatingFromStorage = false
let skippedPersistWrites = 0
// 有界记录本上下文最近发出的写入原始串，用于 chrome.storage.onChanged O(1) 跳过自回弹序列化
// （支持同上下文短时间内连续多次 setSettings 产生的多个在途 onChanged，避免旧事件回滚新状态）
const MAX_RECENT_SELF_WRITES = 16
const recentSelfWrittenSettingsRaw: string[] = []
export const SETTINGS_STORAGE_SCHEMA_VERSION = 1

const releaseSkippedPersistWrite = () => {
  const release = () => {
    skippedPersistWrites = Math.max(0, skippedPersistWrites - 1)
  }

  if (typeof queueMicrotask === "function") {
    queueMicrotask(release)
    return
  }

  void Promise.resolve().then(release)
}

const runWithoutPersist = <T>(callback: () => T): T => {
  skippedPersistWrites += 1

  try {
    return callback()
  } finally {
    releaseSkippedPersistWrite()
  }
}

const sortedStringify = (obj: unknown): string => {
  if (typeof obj !== "object" || obj === null) return JSON.stringify(obj)
  if (Array.isArray(obj)) return JSON.stringify(obj.map(sortedStringify))
  return JSON.stringify(
    Object.keys(obj)
      .sort()
      .reduce<Record<string, string>>((result, key) => {
        result[key] = sortedStringify((obj as Record<string, unknown>)[key])
        return result
      }, {}),
  )
}

// 包装 adapter 以支持防循环写入与自回弹快速去重
const storageAdapter: StateStorage = {
  ...chromeStorageAdapter,
  setItem: async (name, value) => {
    if (isUpdatingFromStorage || skippedPersistWrites > 0) {
      return
    }
    if (isExtension && name === "settings") {
      recentSelfWrittenSettingsRaw.push(value)
      if (recentSelfWrittenSettingsRaw.length > MAX_RECENT_SELF_WRITES) {
        recentSelfWrittenSettingsRaw.shift()
      }
    }
    try {
      return await chromeStorageAdapter.setItem(name, value)
    } catch (error) {
      if (isExtension && name === "settings") {
        const failedIndex = recentSelfWrittenSettingsRaw.lastIndexOf(value)
        if (failedIndex !== -1) {
          recentSelfWrittenSettingsRaw.splice(failedIndex, 1)
        }
      }
      throw error
    }
  },
  removeItem: async (name) => {
    if (isExtension && name === "settings") {
      recentSelfWrittenSettingsRaw.length = 0
    }
    return chromeStorageAdapter.removeItem(name)
  },
}

// ==================== Store 类型定义 ====================

interface SettingsState {
  // 状态
  settings: Settings
  persistedSettings: Settings
  previewSettings: Partial<Settings> | null
  _hasHydrated: boolean
  _syncVersion: number // 跨上下文同步版本号，每次同步时递增，用于强制 React 重渲染

  // Actions
  setSettings: (settings: Partial<Settings>) => void
  setPreviewSettings: (settings: Partial<Settings> | null) => void
  clearPreviewSettings: () => void
  updateNestedSetting: <K extends keyof Settings>(
    section: K,
    key: keyof Settings[K],
    value: unknown,
  ) => void
  updateDeepSetting: (
    section: keyof Settings,
    subsection: string,
    key: string,
    value: unknown,
  ) => void
  replaceSettings: (settings: Settings) => void
  resetSettings: () => void
  setHasHydrated: (state: boolean) => void
}

// ==================== Store 创建 ====================

const buildEffectiveSettings = (
  persistedSettings: Settings,
  previewSettings: Partial<Settings> | null,
): Settings =>
  previewSettings
    ? normalizeSettings({ ...persistedSettings, ...previewSettings })
    : persistedSettings

// Captured set for safe hydration (avoids referencing store variable before assignment in sync hydration)
let _hydrationSet: ((partial: Partial<SettingsState>) => void) | null = null

export const useSettingsStore = create<SettingsState>()(
  persist(
    (set, _get) => (
      (_hydrationSet = set),
      {
        settings: DEFAULT_SETTINGS,
        persistedSettings: DEFAULT_SETTINGS,
        previewSettings: null,
        _hasHydrated: false,
        _syncVersion: 0,

        /**
         * 合并更新 settings
         */
        setSettings: (newSettings) =>
          set((state) => {
            const nextPersistedSettings = normalizeSettings({
              ...state.persistedSettings,
              ...newSettings,
            })

            return {
              persistedSettings: nextPersistedSettings,
              previewSettings: null,
              settings: nextPersistedSettings,
            }
          }),

        /**
         * 设置临时预览 settings（不持久化）
         */
        setPreviewSettings: (previewSettings) =>
          runWithoutPersist(() =>
            set((state) => ({
              previewSettings,
              settings: buildEffectiveSettings(state.persistedSettings, previewSettings),
            })),
          ),

        /**
         * 清除临时预览 settings
         */
        clearPreviewSettings: () =>
          runWithoutPersist(() =>
            set((state) => ({
              previewSettings: null,
              settings: state.persistedSettings,
            })),
          ),

        /**
         * 更新嵌套设置项
         * 例如: updateNestedSetting("tab", "autoRename", true)
         */
        updateNestedSetting: (section, key, value) =>
          set((state) => {
            const nextPersistedSettings = normalizeSettings({
              ...state.persistedSettings,
              [section]: {
                ...(state.persistedSettings[section] as object),
                [key]: value,
              },
            })

            return {
              persistedSettings: nextPersistedSettings,
              previewSettings: null,
              settings: nextPersistedSettings,
            }
          }),

        /**
         * 更新深层嵌套设置项（三层）
         * 例如: updateDeepSetting("features", "outline", "enabled", true)
         */
        updateDeepSetting: (section, subsection, key, value) =>
          set((state) => {
            const sectionObj = state.persistedSettings[section] as Record<string, unknown>
            const subsectionObj = (sectionObj?.[subsection] || {}) as Record<string, unknown>
            const nextPersistedSettings = normalizeSettings({
              ...state.persistedSettings,
              [section]: {
                ...sectionObj,
                [subsection]: {
                  ...subsectionObj,
                  [key]: value,
                },
              },
            })

            return {
              persistedSettings: nextPersistedSettings,
              previewSettings: null,
              settings: nextPersistedSettings,
            }
          }),

        /**
         * 完全替换 settings（用于 WebDAV 恢复等场景）
         */
        replaceSettings: (settings) =>
          set(() => {
            const nextPersistedSettings = normalizeSettings({ ...DEFAULT_SETTINGS, ...settings })

            return {
              persistedSettings: nextPersistedSettings,
              previewSettings: null,
              settings: nextPersistedSettings,
            }
          }),

        /**
         * 重置为默认设置
         */
        resetSettings: () =>
          set(() => {
            const nextPersistedSettings = normalizeSettings(DEFAULT_SETTINGS)

            return {
              persistedSettings: nextPersistedSettings,
              previewSettings: null,
              settings: nextPersistedSettings,
            }
          }),

        /**
         * 设置 hydration 状态
         */
        setHasHydrated: (state) => runWithoutPersist(() => set({ _hasHydrated: state })),
      }
    ),
    {
      name: "settings", // chrome.storage key
      storage: createJSONStorage(() => storageAdapter),
      version: SETTINGS_STORAGE_SCHEMA_VERSION,
      migrate: (persistedState, version) => {
        if (version > SETTINGS_STORAGE_SCHEMA_VERSION) {
          throw new Error(`Unsupported settings storage schema: ${version}`)
        }
        return persistedState as SettingsState
      },
      // 只持久化 settings，不持久化 _hasHydrated
      partialize: (state) => ({ settings: state.persistedSettings }),
      // 自定义 merge，确保 hydration 后 settings / persistedSettings 同步一致，
      // 避免默认浅合并让 persistedSettings 暂时回落到 DEFAULT_SETTINGS。
      merge: (persistedState, currentState) => {
        try {
          const persistedSettings = (persistedState as { settings?: SettingsInput } | undefined)
            ?.settings
          const normalizedSettings = normalizeSettings(
            persistedSettings ?? currentState.persistedSettings,
          )

          return {
            ...currentState,
            settings: normalizedSettings,
            persistedSettings: normalizedSettings,
            previewSettings: null,
          }
        } catch (e) {
          console.error("[ophel] settings merge THREW:", e)
          throw e
        }
      },
      // Hydration 完成回调
      onRehydrateStorage: () => {
        return (state, _error) => {
          runWithoutPersist(() => {
            if (state) {
              const normalizedSettings = normalizeSettings(state.settings)
              _hydrationSet?.({
                persistedSettings: normalizedSettings,
                previewSettings: null,
                settings: normalizedSettings,
                _hasHydrated: true,
              })
              return
            }

            // 首次空存储时，persist 可能不会把 state 实例传入回调。
            // 这里直接用 captured set 兜底，确保 userscript / extension 都能结束 hydration。
            _hydrationSet?.({ _hasHydrated: true })
          })
        }
      },
    },
  ),
)

// ==================== 便捷 Hook ====================

/**
 * 等待 Store hydration 完成的 Hook
 * 在需要等待数据加载完成的场景使用
 */
export const useSettingsHydrated = () => useSettingsStore((state) => state._hasHydrated)

/**
 * 只订阅 settings 的便捷 Hook
 */
export const useSettings = () => useSettingsStore((state) => state.settings)

/**
 * 只订阅已持久化的 settings（不包含预览态）
 */
export const usePersistedSettings = () => useSettingsStore((state) => state.persistedSettings)

// ==================== 非 React 环境使用 ====================

/**
 * 在非 React 环境（如 extension-bootstrap）中获取当前 settings
 * 注意：首次调用时可能还未完成 hydration
 */
export const getSettingsState = () => useSettingsStore.getState().settings

/**
 * 在非 React 环境中更新 settings
 */
export const setSettingsState = (settings: Partial<Settings>) =>
  useSettingsStore.getState().setSettings(settings)

export const claimLegacySiteSettings = (legacySiteId: string, siteInstanceKey: string): boolean => {
  const store = useSettingsStore.getState()
  const migrated = migrateLegacySiteSettings(store.persistedSettings, legacySiteId, siteInstanceKey)
  if (migrated === store.persistedSettings) return false

  store.setSettings(migrated)
  return true
}

/**
 * 订阅 settings 变化（用于 extension-bootstrap 等非 React 模块）
 * 返回取消订阅函数
 */
export const subscribeSettings = (listener: (settings: Settings) => void) =>
  useSettingsStore.subscribe((state) => listener(state.settings))

/**
 * 监听 chrome.storage.onChanged 事件（仅浏览器扩展环境）
 * 当其他上下文（如 Options 页面）更新 settings 时，自动同步到当前 store
 * 实现设置的实时生效
 */
if (isExtension) {
  // 按 Settings 对象引用缓存规范化串，避免跨上下文同步每次对本地状态重复递归序列化
  const sortedSettingsCache = new WeakMap<Settings, string>()
  const getCachedSortedSettings = (settings: Settings): string => {
    let serialized = sortedSettingsCache.get(settings)
    if (serialized === undefined) {
      serialized = sortedStringify(settings)
      sortedSettingsCache.set(settings, serialized)
    }
    return serialized
  }

  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== "local") return
    if (!changes.settings) return

    const newValue = changes.settings.newValue
    if (!newValue) return
    if (changes.settings.oldValue !== undefined && changes.settings.oldValue === newValue) return
    // 命中本上下文最近发出的写入串时消费对应队列项并 O(1) 早退，省去 JSON.parse + normalize + sortedStringify
    if (typeof newValue === "string") {
      const matchedSelfWriteIndex = recentSelfWrittenSettingsRaw.indexOf(newValue)
      if (matchedSelfWriteIndex !== -1) {
        recentSelfWrittenSettingsRaw.splice(0, matchedSelfWriteIndex + 1)
        return
      }
    }
    // 收到来自其他上下文的新值时清空本地写入队列，防止后续跨上下文改回旧值被误判为自回弹
    recentSelfWrittenSettingsRaw.length = 0

    try {
      // 解析 Zustand persist 格式的数据
      const parsed = typeof newValue === "string" ? JSON.parse(newValue) : newValue
      const newSettings = parsed?.state?.settings

      if (newSettings) {
        const normalizedIncomingSettings = normalizeSettings(newSettings)
        const currentState = useSettingsStore.getState()
        const currentPersistedSettings = currentState.persistedSettings
        // 仅当设置确实发生变化时更新（避免循环更新）

        if (
          getCachedSortedSettings(currentPersistedSettings) !==
          getCachedSortedSettings(normalizedIncomingSettings)
        ) {
          // 标记为来自 Storage 的更新，防止回写导致死循环
          isUpdatingFromStorage = true

          try {
            // 同时更新 settings 和递增 _syncVersion
            // _syncVersion 变化会强制触发所有订阅它的 React 组件重渲染
            useSettingsStore.setState({
              persistedSettings: normalizedIncomingSettings,
              settings: buildEffectiveSettings(
                normalizedIncomingSettings,
                currentState.previewSettings,
              ),
              _syncVersion: currentState._syncVersion + 1,
            })
          } finally {
            // 恢复标记 (setTimeout 确保在 persist 异步写入之后)
            setTimeout(() => {
              isUpdatingFromStorage = false
            }, 100)
          }

          // 同步更新 i18n 模块的语言设置
          if (
            normalizedIncomingSettings.language &&
            normalizedIncomingSettings.language !== currentPersistedSettings.language
          ) {
            import("~utils/i18n")
              .then(({ setLanguage }) => {
                setLanguage(normalizedIncomingSettings.language)
              })
              .catch(() => {
                // ignore
              })
          }
        }
      }
    } catch (err) {
      console.error("[SettingsStore] 解析跨上下文设置变更失败:", err)
    }
  })
}
