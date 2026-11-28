import { create } from "zustand"
import { createJSONStorage, persist } from "zustand/middleware"

import { BOOKMARKS_STORAGE_KEY } from "~constants/storage-keys"

import { chromeStorageAdapter } from "./chrome-adapter"
import type { OutlineItem } from "~adapters/base"

export interface Bookmark {
  id: string
  sessionId: string
  siteId: string // 沿用存储字段名，值为站点数据分区键；多 host 站点含 origin。
  cid: string // 账号/团队 ID
  title: string
  level: number
  signature: string // 模糊匹配签名: title + nextSiblingText
  scrollTop: number // 回退位置
  timestamp: number
}

interface BookmarkStore {
  bookmarks: Bookmark[]

  // Actions
  addBookmark: (
    sessionId: string,
    siteInstanceKey: string,
    cid: string,
    node: OutlineItem,
    signature: string,
    scrollTop: number,
  ) => void
  removeBookmark: (id: string) => void
  toggleBookmark: (
    sessionId: string,
    siteInstanceKey: string,
    cid: string,
    node: OutlineItem,
    signature: string,
    scrollTop: number,
    legacySiteId?: string,
  ) => void
  updateBookmark: (id: string, updates: Partial<Omit<Bookmark, "id">>) => void
  getBookmarksBySession: (
    sessionId: string,
    siteInstanceKey: string,
    legacySiteId?: string,
  ) => Bookmark[]
  getBookmarkId: (
    sessionId: string,
    siteInstanceKey: string,
    signature: string,
    legacySiteId?: string,
  ) => string | null
  clearSessionBookmarks: (sessionId: string, siteInstanceKey: string, legacySiteId?: string) => void
  clearAllBookmarks: () => void
}

/**
 * 仅为能够安全认领旧数据的站点保留裸 siteId 匹配。
 * 多 host 内置站点只匹配完整分区键，不继承旧收藏。
 */
const matchesSiteScope = (
  bookmark: Bookmark,
  siteInstanceKey: string,
  legacySiteId?: string,
): boolean => {
  return (
    bookmark.siteId === siteInstanceKey || Boolean(legacySiteId && bookmark.siteId === legacySiteId)
  )
}

interface BookmarkIndexes {
  bySignatureKey: Map<string, string>
  bySessionKey: Map<string, Bookmark[]>
}

// 基于 bookmarks 数组引用自动失效的内存索引：
// 任何增删改或 hydration 都会产生新数组引用，零脏读同时将查询从 O(M) 降至 O(1)。
const bookmarkIndexesCache = new WeakMap<Bookmark[], BookmarkIndexes>()

const buildSignatureIndexKey = (siteId: string, sessionId: string, signature: string): string =>
  `${siteId}\0${sessionId}\0${signature}`

const buildSessionIndexKey = (siteId: string, sessionId: string): string =>
  `${siteId}\0${sessionId}`

const getBookmarkIndexes = (bookmarks: Bookmark[]): BookmarkIndexes => {
  const cached = bookmarkIndexesCache.get(bookmarks)
  if (cached) return cached

  const bySignatureKey = new Map<string, string>()
  const bySessionKey = new Map<string, Bookmark[]>()

  for (const bookmark of bookmarks) {
    const sigKey = buildSignatureIndexKey(bookmark.siteId, bookmark.sessionId, bookmark.signature)
    if (!bySignatureKey.has(sigKey)) {
      bySignatureKey.set(sigKey, bookmark.id)
    }

    const sessionKey = buildSessionIndexKey(bookmark.siteId, bookmark.sessionId)
    let list = bySessionKey.get(sessionKey)
    if (!list) {
      list = []
      bySessionKey.set(sessionKey, list)
    }
    list.push(bookmark)
  }

  const indexes = { bySignatureKey, bySessionKey }
  bookmarkIndexesCache.set(bookmarks, indexes)
  return indexes
}

// 扁平化 storage adapter：直接存储 bookmarks 数组到根节点
const flatBookmarkStorage = {
  getItem: async (_name: string) => {
    const data = await chromeStorageAdapter.getItem(BOOKMARKS_STORAGE_KEY)
    if (data) {
      return JSON.stringify({ state: { bookmarks: JSON.parse(data) }, version: 0 })
    }
    return null
  },
  setItem: async (_name: string, value: string) => {
    const parsed = JSON.parse(value)
    const bookmarks = parsed.state?.bookmarks || []
    await chromeStorageAdapter.setItem(BOOKMARKS_STORAGE_KEY, JSON.stringify(bookmarks))
  },
  removeItem: async (_name: string) => {
    await chromeStorageAdapter.removeItem(BOOKMARKS_STORAGE_KEY)
  },
}

export const useBookmarkStore = create<BookmarkStore>()(
  persist(
    (set, get) => ({
      bookmarks: [],

      addBookmark: (sessionId, siteInstanceKey, cid, node, signature, scrollTop) => {
        const newBookmark: Bookmark = {
          id: crypto.randomUUID(),
          sessionId,
          siteId: siteInstanceKey,
          cid,
          title: node.text,
          level: node.level,
          signature,
          scrollTop,
          timestamp: Date.now(),
        }

        set((state) => ({
          bookmarks: [...state.bookmarks, newBookmark],
        }))
      },

      removeBookmark: (id) => {
        set((state) => ({
          bookmarks: state.bookmarks.filter((b) => b.id !== id),
        }))
      },

      updateBookmark: (id, updates) => {
        set((state) => ({
          bookmarks: state.bookmarks.map((b) => (b.id === id ? { ...b, ...updates } : b)),
        }))
      },

      toggleBookmark: (
        sessionId,
        siteInstanceKey,
        cid,
        node,
        signature,
        scrollTop,
        legacySiteId,
      ) => {
        const state = get()
        const existingId = state.getBookmarkId(sessionId, siteInstanceKey, signature, legacySiteId)

        if (existingId) {
          state.removeBookmark(existingId)
        } else {
          state.addBookmark(sessionId, siteInstanceKey, cid, node, signature, scrollTop)
        }
      },

      getBookmarksBySession: (sessionId, siteInstanceKey, legacySiteId) => {
        const bookmarks = get().bookmarks
        if (bookmarks.length === 0) return []
        const { bySessionKey } = getBookmarkIndexes(bookmarks)
        const primary = bySessionKey.get(buildSessionIndexKey(siteInstanceKey, sessionId))
        if (!legacySiteId || legacySiteId === siteInstanceKey) {
          return primary ? [...primary] : []
        }
        const legacy = bySessionKey.get(buildSessionIndexKey(legacySiteId, sessionId))
        if (!primary && !legacy) return []
        if (!legacy) return [...primary!]
        if (!primary) return [...legacy]
        // 两者都存在时按原数组顺序合并，保持与 filter() 顺序完全一致
        return bookmarks.filter(
          (b) => b.sessionId === sessionId && matchesSiteScope(b, siteInstanceKey, legacySiteId),
        )
      },

      getBookmarkId: (sessionId, siteInstanceKey, signature, legacySiteId) => {
        const bookmarks = get().bookmarks
        if (bookmarks.length === 0) return null
        const { bySignatureKey } = getBookmarkIndexes(bookmarks)
        const directId = bySignatureKey.get(
          buildSignatureIndexKey(siteInstanceKey, sessionId, signature),
        )
        if (directId !== undefined) return directId
        if (legacySiteId && legacySiteId !== siteInstanceKey) {
          return (
            bySignatureKey.get(buildSignatureIndexKey(legacySiteId, sessionId, signature)) ?? null
          )
        }
        return null
      },

      clearSessionBookmarks: (sessionId, siteInstanceKey, legacySiteId) => {
        set((state) => ({
          bookmarks: state.bookmarks.filter(
            (b) =>
              !(b.sessionId === sessionId && matchesSiteScope(b, siteInstanceKey, legacySiteId)),
          ),
        }))
      },

      clearAllBookmarks: () => {
        set({ bookmarks: [] })
      },
    }),
    {
      name: BOOKMARKS_STORAGE_KEY,
      storage: createJSONStorage(() => flatBookmarkStorage),
    },
  ),
)
