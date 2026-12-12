/**
 * Queue Store - Zustand 状态管理
 *
 * 管理提示词队列状态（纯内存，不持久化）
 * 预留 type 字段以支持未来扩展（收藏夹、快捷操作等）
 */

import { create } from "zustand"

import type { PromptActionRunMode, PromptQuoteReference } from "~core/prompt-action-types"

// ==================== 类型定义 ====================

export interface QueueItem {
  id: string
  content: string
  createdAt: number
  status: "pending" | "sending" | "sent" | "failed"
  /** 预留扩展：队列项类型，默认 'prompt' */
  type?: "prompt" | "bookmark" | "shortcut"
  metadata?: QueueItemMetadata
}

export interface QueueItemMetadata {
  source?: "prompt-library" | "prompt-queue" | "quick-follow-up" | "inline-selection"
  promptId?: string
  promptTitle?: string
  chainId?: string
  chainTitle?: string
  stepId?: string
  stepIndex?: number
  stepTotal?: number
  quoteRef?: PromptQuoteReference
  quoteMarkerKind?: "full" | "ref"
  runMode?: PromptActionRunMode
}

export interface QueueEnqueueInput {
  content: string
  metadata?: QueueItemMetadata
}

export interface QueueUndoEntry {
  item: QueueItem
  index: number
}

export interface QueueUndoBatch {
  kind: "remove" | "clear"
  entries: QueueUndoEntry[]
  revision: number
}

interface QueueState {
  // 状态
  items: QueueItem[]
  isProcessing: boolean
  isPaused: boolean
  undoBatch: QueueUndoBatch | null

  // Actions
  enqueue: (content: string, metadata?: QueueItemMetadata) => QueueItem
  enqueueFront: (content: string, metadata?: QueueItemMetadata) => QueueItem
  enqueueMany: (contents: Array<string | QueueEnqueueInput>) => QueueItem[]
  moveToFront: (id: string) => boolean
  dequeue: () => QueueItem | null
  remove: (id: string) => void
  removeWithUndo: (id: string) => boolean
  updateContent: (id: string, content: string) => void
  updateStatus: (id: string, status: QueueItem["status"]) => void
  clear: () => void
  clearWithUndo: () => number
  undoRemove: () => number
  expireUndo: (revision: number) => void
  clearUndo: () => void
  pause: () => void
  resume: () => void
}

// ==================== Store 创建 ====================

let undoSequence = 0

const isActiveQueueItem = (item: QueueItem): boolean =>
  item.status === "pending" || item.status === "sending"

const isVisibleQueueItem = (item: QueueItem): boolean =>
  item.status === "pending" || item.status === "sending" || item.status === "failed"

const adjustUndoEntriesAfterRemove = (
  entries: QueueUndoEntry[],
  removedIndex: number,
): QueueUndoEntry[] => {
  const adjusted = new Array<QueueUndoEntry>(entries.length)
  let cursor = removedIndex
  // 按撤销回放顺序（逆序）同步索引：位于移除位置或之前的项让光标后移，之后的项索引前移一位
  for (let i = entries.length - 1; i >= 0; i--) {
    const entry = entries[i]
    if (entry.index <= cursor) {
      adjusted[i] = entry
      cursor++
    } else {
      adjusted[i] = { ...entry, index: entry.index - 1 }
    }
  }
  return adjusted
}

const adjustUndoEntriesAfterInsert = (
  entries: QueueUndoEntry[],
  insertedIndex: number,
): QueueUndoEntry[] => {
  const adjusted = new Array<QueueUndoEntry>(entries.length)
  let cursor = insertedIndex
  // 按撤销回放顺序（逆序）同步索引：位于插入位置之前的项让光标后移，位于插入位置及之后的项后移一位
  for (let i = entries.length - 1; i >= 0; i--) {
    const entry = entries[i]
    if (entry.index < cursor) {
      adjusted[i] = entry
      cursor++
    } else {
      adjusted[i] = { ...entry, index: entry.index + 1 }
    }
  }
  return adjusted
}

const removeUndoEntriesByItemId = (entries: QueueUndoEntry[], itemId: string): QueueUndoEntry[] => {
  let nextEntries = entries
  for (let i = nextEntries.length - 1; i >= 0; i--) {
    if (nextEntries[i].item.id !== itemId) continue
    const removedEntry = nextEntries[i]
    const adjustedPrefix = adjustUndoEntriesAfterRemove(nextEntries.slice(0, i), removedEntry.index)
    nextEntries = [...adjustedPrefix, ...nextEntries.slice(i + 1)]
  }
  return nextEntries
}

const createQueueItem = (content: string, metadata?: QueueItemMetadata): QueueItem => ({
  id: `q_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
  content,
  createdAt: Date.now(),
  status: "pending",
  type: "prompt",
  metadata,
})

const normalizeQueueInput = (input: string | QueueEnqueueInput): QueueEnqueueInput | null => {
  const content = typeof input === "string" ? input : input.content
  const trimmed = content.trim()
  if (!trimmed) return null

  return {
    content: trimmed,
    metadata: typeof input === "string" ? undefined : input.metadata,
  }
}

export const useQueueStore = create<QueueState>()((set, get) => ({
  items: [],
  isProcessing: false,
  isPaused: false,
  undoBatch: null,

  enqueue: (content, metadata) => {
    const item = createQueueItem(content.trim(), metadata)
    set((state) => ({
      items: [...state.items, item],
    }))
    return item
  },

  enqueueFront: (content, metadata) => {
    const item = createQueueItem(content.trim(), metadata)
    set((state) => ({
      items: [item, ...state.items],
      // 头部插入会让原列表各项下标整体后移 1 位，同步平移撤销批次下标以维持原位恢复
      undoBatch: state.undoBatch
        ? {
            ...state.undoBatch,
            entries: adjustUndoEntriesAfterInsert(state.undoBatch.entries, 0),
          }
        : null,
    }))
    return item
  },

  enqueueMany: (contents) => {
    const items = contents
      .map(normalizeQueueInput)
      .filter((input): input is QueueEnqueueInput => input !== null)
      .map((input) => createQueueItem(input.content, input.metadata))

    if (items.length === 0) return []

    set((state) => ({
      items: [...state.items, ...items],
    }))

    return items
  },

  moveToFront: (id) => {
    let moved = false
    set((state) => {
      const fromIndex = state.items.findIndex((item) => item.id === id && item.status === "pending")
      if (fromIndex === -1) return state

      const firstPendingIndex = state.items.findIndex((item) => item.status === "pending")
      if (firstPendingIndex === -1 || fromIndex <= firstPendingIndex) return state

      moved = true
      const target = state.items[fromIndex]
      const nextItems = state.items.filter((item) => item.id !== id)
      nextItems.splice(firstPendingIndex, 0, target)

      if (!state.undoBatch) return { items: nextItems }

      const afterRemove = adjustUndoEntriesAfterRemove(state.undoBatch.entries, fromIndex)
      const afterInsert = adjustUndoEntriesAfterInsert(afterRemove, firstPendingIndex)
      return {
        items: nextItems,
        undoBatch: {
          ...state.undoBatch,
          entries: afterInsert,
        },
      }
    })
    return moved
  },

  dequeue: () => {
    const { items } = get()
    const next = items.find((item) => item.status === "pending")
    if (!next) return null
    set((state) => ({
      items: state.items.map((item) =>
        item.id === next.id ? { ...item, status: "sending" as const } : item,
      ),
      isProcessing: true,
    }))
    return next
  },

  remove: (id) =>
    set((state) => {
      const removedIndex = state.items.findIndex((item) => item.id === id)
      const hasInUndo = Boolean(state.undoBatch?.entries.some((entry) => entry.item.id === id))
      if (removedIndex === -1 && !hasInUndo) return state

      const nextItems =
        removedIndex === -1 ? state.items : state.items.filter((item) => item.id !== id)
      const hasActive = nextItems.some(isActiveQueueItem)

      let nextUndoBatch = state.undoBatch
      if (nextUndoBatch) {
        let nextEntries = nextUndoBatch.entries
        if (removedIndex !== -1) {
          nextEntries = adjustUndoEntriesAfterRemove(nextEntries, removedIndex)
        }
        if (hasInUndo) {
          nextEntries = removeUndoEntriesByItemId(nextEntries, id)
        }
        nextUndoBatch = nextEntries.length > 0 ? { ...nextUndoBatch, entries: nextEntries } : null
      }

      return {
        items: nextItems,
        isProcessing: state.isProcessing && hasActive,
        undoBatch: nextUndoBatch,
      }
    }),

  removeWithUndo: (id) => {
    let removed = false
    set((state) => {
      const index = state.items.findIndex((item) => item.id === id)
      if (index === -1) return state

      removed = true
      const removedItem = state.items[index]
      const nextItems = state.items.filter((item) => item.id !== id)
      return {
        items: nextItems,
        isProcessing: state.isProcessing && nextItems.some(isActiveQueueItem),
        undoBatch: {
          kind: "remove",
          entries: [...(state.undoBatch?.entries ?? []), { item: removedItem, index }],
          revision: ++undoSequence,
        },
      }
    })
    return removed
  },

  updateContent: (id, content) =>
    set((state) => ({
      items: state.items.map((item) => (item.id === id ? { ...item, content } : item)),
    })),

  updateStatus: (id, status) =>
    set((state) => {
      const newItems = state.items.map((item) => (item.id === id ? { ...item, status } : item))
      // 如果没有 pending 或 sending 的了，标记为非处理中
      const hasActive = newItems.some(isActiveQueueItem)
      return { items: newItems, isProcessing: hasActive }
    }),

  clear: () => set({ items: [], isProcessing: false, undoBatch: null }),

  clearWithUndo: () => {
    let clearedCount = 0
    set((state) => {
      const visibleItems = state.items.filter(isVisibleQueueItem)
      clearedCount = visibleItems.length
      if (clearedCount === 0) {
        return { items: [], isProcessing: false }
      }

      // 逆序记录索引，撤销时按 LIFO 依次插回即可还原原有顺序，且排在新入队项之前
      const clearedEntries: QueueUndoEntry[] = []
      for (let i = visibleItems.length - 1; i >= 0; i--) {
        clearedEntries.push({ item: visibleItems[i], index: i })
      }

      return {
        items: [],
        isProcessing: false,
        undoBatch: {
          kind: "clear",
          entries: [...(state.undoBatch?.entries ?? []), ...clearedEntries],
          revision: ++undoSequence,
        },
      }
    })
    return clearedCount
  },

  undoRemove: () => {
    let restoredCount = 0
    set((state) => {
      const batch = state.undoBatch
      if (!batch || batch.entries.length === 0) return state

      restoredCount = batch.entries.length
      const nextItems = [...state.items]
      for (let i = batch.entries.length - 1; i >= 0; i--) {
        const { item, index } = batch.entries[i]
        // 曾经处于 sending 状态的项以 pending 恢复，避免调度器误读编辑器状态
        const restoredItem: QueueItem = { ...item, status: "pending" }
        nextItems.splice(Math.min(index, nextItems.length), 0, restoredItem)
      }

      return {
        items: nextItems,
        undoBatch: null,
      }
    })
    return restoredCount
  },

  expireUndo: (revision) =>
    set((state) => (state.undoBatch?.revision === revision ? { undoBatch: null } : state)),

  clearUndo: () => set((state) => (state.undoBatch ? { undoBatch: null } : state)),

  pause: () => set({ isPaused: true }),

  resume: () => set({ isPaused: false }),
}))

// ==================== 便捷 Hooks ====================

export const useQueueItems = () => useQueueStore((state) => state.items)
export const usePendingCount = () =>
  useQueueStore((state) => state.items.filter((i) => i.status === "pending").length)
export const useQueueProcessing = () => useQueueStore((state) => state.isProcessing)
export const useQueueUndoBatch = () => useQueueStore((state) => state.undoBatch)

// ==================== 非 React 环境使用 ====================

export const getQueueState = () => useQueueStore.getState()
export const getQueueStore = () => useQueueStore.getState()
