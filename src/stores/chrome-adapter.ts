/**
 * 跨平台存储适配器
 *
 * 用于 Zustand persist 中间件，根据运行环境自动选择存储后端：
 * - 浏览器扩展：chrome.storage.local
 * - 油猴脚本：GM_getValue / GM_setValue
 */

import type { PersistStorage, StateStorage, StorageValue } from "zustand/middleware"

// 构建时注入的平台标识
declare const __PLATFORM__: "extension" | "userscript"

// GM API 类型声明（仅在 userscript 环境使用）
declare function GM_getValue<T>(key: string, defaultValue?: T): T
declare function GM_setValue(key: string, value: unknown): void
declare function GM_deleteValue(key: string): void

const tryParseJSON = (value: string): unknown => {
  try {
    return JSON.parse(value)
  } catch {
    return undefined
  }
}

const isPersistEnvelope = (value: unknown): value is { state: unknown; version?: unknown } =>
  typeof value === "object" && value !== null && "state" in value

const isLegacySettingsPayload = (value: unknown): value is Record<string, unknown> => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false
  }

  return ["hasAgreedToTerms", "panel", "content", "theme", "layout"].some((key) => key in value)
}

const normalizeUserscriptPersistValue = (name: string, value: unknown): string | null => {
  if (value === undefined || value === null) {
    return null
  }

  const parsed = typeof value === "string" ? tryParseJSON(value) : value

  // 兼容旧版 userscript 直接把 settings 原始对象存到 GM 存储的格式。
  // Zustand persist 需要 { state, version } 包装，否则会把它视为“无持久化数据”。
  if (
    name === "settings" &&
    parsed !== undefined &&
    !isPersistEnvelope(parsed) &&
    isLegacySettingsPayload(parsed)
  ) {
    return JSON.stringify({
      state: { settings: parsed },
      version: 0,
    })
  }

  return typeof value === "string" ? value : JSON.stringify(value)
}

interface PlatformStateStorage extends StateStorage {
  getItem: (name: string) => string | null | Promise<string | null>
  setItem: (name: string, value: string) => void | Promise<void>
  removeItem: (name: string) => void | Promise<void>
}

/**
 * 油猴脚本存储适配器
 *
 * 关键设计：GM_* API 是同步的，我们直接返回 string | null（而非 Promise）
 * 让 Zustand persist 执行**同步 hydration**，在 store 创建时立即完成数据加载。
 * 这可避免异步 hydration 带来的竞态条件，但也意味着 onRehydrateStorage 回调
 * 会在 create() 返回之前触发，此时 store 变量仍处于 TDZ/未初始化状态。
 * 因此回调内必须避免直接引用 useXxxStore，应改用闭包捕获的 set/api.setState。
 */
const userscriptStorageAdapter: PlatformStateStorage = {
  getItem: (name: string): string | null => {
    try {
      const value = GM_getValue(name)
      return normalizeUserscriptPersistValue(name, value)
    } catch (e) {
      console.error(`[ophel] userscriptStorageAdapter.getItem("${name}") THREW:`, e)
      throw e
    }
  },

  setItem: (name: string, value: string): void => {
    GM_setValue(name, value)
  },

  removeItem: (name: string): void => {
    GM_deleteValue(name)
  },
}

/**
 * 浏览器扩展存储适配器
 *
 * Zustand persist 存储格式: { state: { [storeName]: ... }, version: number }
 */
const extensionStorageAdapter: PlatformStateStorage = {
  getItem: async (name: string): Promise<string | null> => {
    return new Promise((resolve, reject) => {
      chrome.storage.local.get(name, (result) => {
        // 读取失败（如扩展上下文失效）必须显式暴露，
        // 否则 persist 会把失败当成“无数据”水合默认值，后续写回覆盖真实数据
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message))
          return
        }

        const value = result[name]
        if (value === undefined) {
          resolve(null)
          return
        }

        // storage 中存储的是 JSON 字符串
        if (typeof value === "string") {
          resolve(value)
        } else {
          // 对象格式（理论上不应出现），转换为字符串
          resolve(JSON.stringify(value))
        }
      })
    })
  },

  setItem: async (name: string, value: string): Promise<void> => {
    return new Promise((resolve, reject) => {
      // 存储 JSON 字符串
      chrome.storage.local.set({ [name]: value }, () => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message))
          return
        }
        resolve()
      })
    })
  },

  removeItem: async (name: string): Promise<void> => {
    return new Promise((resolve, reject) => {
      chrome.storage.local.remove(name, () => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message))
          return
        }
        resolve()
      })
    })
  },
}

const getRawStorageAdapter = (): PlatformStateStorage =>
  typeof __PLATFORM__ !== "undefined" && __PLATFORM__ === "userscript"
    ? userscriptStorageAdapter
    : extensionStorageAdapter

interface PendingPersistEntry {
  value: StorageValue<unknown>
  timer: ReturnType<typeof setTimeout> | null
  serialize: (value: StorageValue<unknown>) => string
}

let persistWriteLocked = false
const pendingPersistWrites = new Map<string, PendingPersistEntry>()
const inFlightPersistWrites = new Set<Promise<void>>()
const registeredLifecycleWindows = new WeakSet<object>()
const registeredLifecycleDocuments = new WeakSet<object>()

const clearPendingPersistEntry = (name: string): void => {
  const entry = pendingPersistWrites.get(name)
  if (!entry) return
  if (entry.timer !== null) {
    clearTimeout(entry.timer)
  }
  pendingPersistWrites.delete(name)
}

const trackInFlightWrite = <T extends void | Promise<void>>(result: T): T => {
  if (result instanceof Promise) {
    const tracked = result.finally(() => {
      inFlightPersistWrites.delete(tracked)
    })
    inFlightPersistWrites.add(tracked)
    return tracked as T
  }
  return result
}

const flushSinglePendingKey = (name: string): void => {
  const entry = pendingPersistWrites.get(name)
  if (!entry) return
  if (entry.timer !== null) {
    clearTimeout(entry.timer)
  }
  pendingPersistWrites.delete(name)

  if (persistWriteLocked) return

  try {
    const serialized = entry.serialize(entry.value)
    const res = chromeStorageAdapter.setItem(name, serialized)
    if (res instanceof Promise) {
      void res.catch((err) => {
        console.error(`[ophel] coalesced persist write("${name}") failed:`, err)
      })
    }
  } catch (err) {
    console.error(`[ophel] coalesced persist serialize("${name}") failed:`, err)
  }
}

export const lockPersistWrites = (): void => {
  persistWriteLocked = true
}

export const unlockPersistWrites = (): void => {
  persistWriteLocked = false
}

export const isPersistWriteLocked = (): boolean => persistWriteLocked

export const discardAndLockPersistWrites = (): void => {
  persistWriteLocked = true
  for (const entry of pendingPersistWrites.values()) {
    if (entry.timer !== null) {
      clearTimeout(entry.timer)
    }
  }
  pendingPersistWrites.clear()
}

export const flushPendingPersistWrites = async (): Promise<void> => {
  while (!persistWriteLocked && (pendingPersistWrites.size > 0 || inFlightPersistWrites.size > 0)) {
    if (pendingPersistWrites.size > 0) {
      const batch = Array.from(pendingPersistWrites.entries())
      pendingPersistWrites.clear()

      const tasks: Promise<void>[] = []
      for (const [name, entry] of batch) {
        if (entry.timer !== null) {
          clearTimeout(entry.timer)
        }
        if (persistWriteLocked) continue
        try {
          const serialized = entry.serialize(entry.value)
          const res = chromeStorageAdapter.setItem(name, serialized)
          if (res instanceof Promise) {
            tasks.push(res)
          }
        } catch (err) {
          console.error(`[ophel] flushPendingPersistWrites("${name}") failed:`, err)
        }
      }

      if (tasks.length > 0) {
        await Promise.allSettled(tasks)
      }
      continue
    }

    if (!persistWriteLocked && inFlightPersistWrites.size > 0) {
      await Promise.allSettled(Array.from(inFlightPersistWrites))
    }
  }
}

export const PersistWriteGate = {
  lockPersistWrites,
  unlockPersistWrites,
  isPersistWriteLocked,
  flushPendingPersistWrites,
  discardAndLockPersistWrites,
}

const handleLifecycleFlush = (): void => {
  if (persistWriteLocked) return
  void flushPendingPersistWrites()
}

const ensurePersistFlushListenersRegistered = (): void => {
  if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
    const win = window
    if (!registeredLifecycleWindows.has(win)) {
      registeredLifecycleWindows.add(win)
      win.addEventListener("pagehide", handleLifecycleFlush)
    }
  }

  if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
    const doc = document
    if (!registeredLifecycleDocuments.has(doc)) {
      registeredLifecycleDocuments.add(doc)
      doc.addEventListener("visibilitychange", () => {
        if (doc.visibilityState === "hidden") {
          handleLifecycleFlush()
        }
      })
    }
  }
}

/**
 * 导出的跨平台存储适配器（接入 PersistWriteGate 全局写门闩）
 */
export const chromeStorageAdapter: PlatformStateStorage = {
  getItem: (name: string): string | null | Promise<string | null> => {
    return getRawStorageAdapter().getItem(name)
  },

  setItem: (name: string, value: string): void | Promise<void> => {
    clearPendingPersistEntry(name)
    if (persistWriteLocked) return
    return trackInFlightWrite(getRawStorageAdapter().setItem(name, value))
  },

  removeItem: (name: string): void | Promise<void> => {
    clearPendingPersistEntry(name)
    if (persistWriteLocked) return
    return trackInFlightWrite(getRawStorageAdapter().removeItem(name))
  },
}

/**
 * 创建带防抖写合并与延迟 JSON 序列化的 Zustand PersistStorage：
 * - getItem 绝不使用 async，严格保留油猴端同步 hydration 语义；
 * - setItem 在未锁定时合并引用并在 debounceMs 后执行 JSON.stringify 落盘；
 * - 锁定时静默丢弃写入，并在 pagehide / visibilitychange(hidden) 自动刷盘。
 */
export const createCoalescedPersistStorage = <S>(options?: {
  debounceMs?: number
}): PersistStorage<S> => {
  const debounceMs = options?.debounceMs ?? 80
  ensurePersistFlushListenersRegistered()

  return {
    getItem: (name: string): StorageValue<S> | null | Promise<StorageValue<S> | null> => {
      if (!persistWriteLocked) {
        const pending = pendingPersistWrites.get(name)
        if (pending) {
          return pending.value as StorageValue<S>
        }
      }

      const raw = chromeStorageAdapter.getItem(name)
      const parseRaw = (str: string | null): StorageValue<S> | null =>
        str === null ? null : (JSON.parse(str) as StorageValue<S>)

      return raw instanceof Promise ? raw.then(parseRaw) : parseRaw(raw)
    },

    setItem: (name: string, value: StorageValue<S>): void => {
      ensurePersistFlushListenersRegistered()
      if (persistWriteLocked) return

      if (debounceMs <= 0) {
        clearPendingPersistEntry(name)
        try {
          const res = chromeStorageAdapter.setItem(name, JSON.stringify(value))
          if (res instanceof Promise) {
            void res.catch((err) => {
              console.error(`[ophel] persist write("${name}") failed:`, err)
            })
          }
        } catch (err) {
          console.error(`[ophel] persist serialize("${name}") failed:`, err)
        }
        return
      }

      const prev = pendingPersistWrites.get(name)
      if (prev && prev.timer !== null) {
        clearTimeout(prev.timer)
      }

      const timer = setTimeout(() => {
        flushSinglePendingKey(name)
      }, debounceMs)

      pendingPersistWrites.set(name, {
        value: value as StorageValue<unknown>,
        timer,
        serialize: JSON.stringify,
      })
    },

    removeItem: (name: string): void | Promise<void> => {
      return chromeStorageAdapter.removeItem(name)
    },
  }
}
