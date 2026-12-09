/**
 * Reading History Manager
 *
 * 管理阅读进度的记录与恢复
 * 数据存储已迁移到 reading-history-store.ts
 */

import type { AnchorData, SiteAdapter } from "~adapters/base"
import {
  getReadingHistoryStore,
  useReadingHistoryStore,
  type ReadingPosition,
} from "~stores/reading-history-store"
import { loadHistoryUntil } from "~utils/history-loader"
import { t } from "~utils/i18n"
import {
  READING_HISTORY_RESTORE_TOKEN_ATTRIBUTE,
  READING_HISTORY_USER_NAVIGATION_EVENT,
} from "~utils/reading-history-navigation"
import { smartScrollTo } from "~utils/scroll-helper"
import { createSiteScopedStorageKey } from "~utils/site-identity"
import type { Settings } from "~utils/storage"

// 重新导出类型供其他模块使用
export type { ReadingPosition }

export class ReadingHistoryManager {
  private static readonly HYDRATION_TIMEOUT_MS = 5000
  private static readonly SESSION_READY_TIMEOUT_MS = 3000
  private static readonly SESSION_READY_POLL_MS = 100
  private static readonly SCROLL_SAVE_THROTTLE_MS = 1000

  private adapter: SiteAdapter
  private settings: Settings["readingHistory"]

  private isRecording = false
  private isRestoring = false // 恢复过程中暂停记录
  private destroyed = false
  private currentSessionId: string | null = null
  private listeningContainer: Element | null = null
  private scrollHandler: ((e: Event) => void) | null = null
  private userInteractionHandler: ((e: Event) => void) | null = null
  private restoreAbortController: AbortController | null = null
  private restoreStateResetTimer: number | null = null
  private restoreToken: string | null = null
  private lastSaveTime = 0
  private trailingSaveTimer: number | null = null
  private ignoreScrollUntil = 0 // 初始化冷却期
  private positionKeeperRaF = 0 // 位置保持器的动画帧 ID

  public restoredTop: number | undefined

  constructor(adapter: SiteAdapter, settings: Settings["readingHistory"]) {
    this.adapter = adapter
    this.settings = settings
  }

  /**
   * 等待 store hydration 完成
   */
  async waitForHydration(
    timeoutMs = ReadingHistoryManager.HYDRATION_TIMEOUT_MS,
    signal?: AbortSignal,
  ): Promise<boolean> {
    if (useReadingHistoryStore.getState()._hasHydrated) {
      return true
    }
    if (signal?.aborted) return false

    return new Promise<boolean>((resolve) => {
      let resolved = false
      let timeoutId = 0

      const finish = (value: boolean) => {
        if (resolved) return
        resolved = true
        window.clearTimeout(timeoutId)
        unsubscribe()
        signal?.removeEventListener("abort", handleAbort)
        resolve(value)
      }

      const unsubscribe = useReadingHistoryStore.subscribe((state) => {
        if (state._hasHydrated) {
          finish(true)
        }
      })
      const handleAbort = () => finish(false)
      signal?.addEventListener("abort", handleAbort, { once: true })
      if (signal?.aborted) {
        handleAbort()
        return
      }

      timeoutId = window.setTimeout(() => {
        useReadingHistoryStore.setState({ _hasHydrated: true })
        finish(false)
      }, timeoutMs)
    })
  }

  updateSettings(settings: Settings["readingHistory"]) {
    if (this.destroyed) return
    this.settings = settings
    if (!this.settings.persistence) {
      this.stopRecording()
      return
    }

    if (!this.settings.autoRestore) {
      this.cancelRestore()
    }
    this.startRecording()
  }

  startRecording(options: { initialCooldownMs?: number } = {}) {
    if (this.destroyed || !this.settings.persistence || this.isRecording) return
    this.isRecording = true
    this.currentSessionId = null

    this.scrollHandler = (e: Event) => this.handleScroll(e)

    const container = this.adapter.getScrollContainer()
    if (container) {
      container.addEventListener("scroll", this.scrollHandler, {
        passive: true,
      })
      this.listeningContainer = container
    }

    // 默认保留 2 秒冷却期，防止 SPA 切换时的站点自动滚动被误记录。
    // 用户主动接管恢复时传入 0，确保随后的新位置可以立即保存。
    const initialCooldownMs = options.initialCooldownMs ?? 2000
    this.ignoreScrollUntil = initialCooldownMs > 0 ? Date.now() + initialCooldownMs : 0

    this.startUserInteractionTracking()

    window.addEventListener("scroll", this.scrollHandler, {
      capture: true,
      passive: true,
    })

    // 监听页面可见性变化和卸载，确保离开前保存
    window.addEventListener("visibilitychange", this.scrollHandler)
    window.addEventListener("beforeunload", this.scrollHandler)
  }

  stopRecording() {
    this.isRecording = false
    this.currentSessionId = null
    this.clearTrailingSaveTimer()

    if (this.scrollHandler) {
      if (this.listeningContainer) {
        this.listeningContainer.removeEventListener("scroll", this.scrollHandler)
        this.listeningContainer = null
      }
      window.removeEventListener("scroll", this.scrollHandler, {
        capture: true,
      })
      window.removeEventListener("visibilitychange", this.scrollHandler)
      window.removeEventListener("beforeunload", this.scrollHandler)
      this.scrollHandler = null
    }

    // 即使记录已停止，SPA 切换期间仍可能存在独立运行的恢复任务。
    this.stopUserInteractionTracking()
    this.cancelRestore()
  }

  destroy() {
    if (this.destroyed) return
    this.destroyed = true
    this.stopRecording()
  }

  private startUserInteractionTracking() {
    if (this.userInteractionHandler) return

    this.userInteractionHandler = (event: Event) => {
      if (this.destroyed) return
      const isExplicitNavigation = event.type === READING_HISTORY_USER_NAVIGATION_EVENT

      // loadHistoryUntil 会派发合成 wheel 事件来触发懒加载，不能把它当作用户输入。
      if (!isExplicitNavigation && !event.isTrusted) return

      if (event.type === "keydown") {
        const source = event.composedPath?.()?.[0]
        if (
          source instanceof HTMLElement &&
          (source.isContentEditable || source.matches("input, textarea, select"))
        ) {
          return
        }

        const scrollKeys = new Set([
          "ArrowUp",
          "ArrowDown",
          "PageUp",
          "PageDown",
          "Home",
          "End",
          " ",
          "Spacebar",
        ])
        if (!scrollKeys.has((event as KeyboardEvent).key)) return
      }

      // Ophel 面板内部操作不会改变正文位置，不应中断恢复。不能把所有 Shadow DOM
      // 都视为 Ophel：Gemini Enterprise 等站点的正文也运行在第三方 Shadow Root 中。
      // 大纲等正文导航会通过 READING_HISTORY_USER_NAVIGATION_EVENT 显式表达用户意图。
      if (!isExplicitNavigation) {
        const path = event.composedPath?.() || []
        const isInsideOphelPanel = path.some(
          (target) =>
            target instanceof HTMLElement &&
            (target.matches("plasmo-csui, #ophel-userscript-root") ||
              target.classList.contains("gh-root")),
        )
        if (isInsideOphelPanel) return
      }

      // 仅在恢复、冷却、位置锁定、未录制或显式导航时接管；正常阅读滚动不重置 lastSaveTime，避免击穿节流
      const needsTakeover =
        isExplicitNavigation ||
        this.isRestoring ||
        this.restoreAbortController !== null ||
        this.positionKeeperRaF !== 0 ||
        this.ignoreScrollUntil > Date.now() ||
        !this.isRecording
      if (!needsTakeover) return

      this.ignoreScrollUntil = 0
      this.lastSaveTime = 0
      this.cancelRestore()
      this.startRecording({ initialCooldownMs: 0 })
    }

    window.addEventListener("pointerdown", this.userInteractionHandler, {
      capture: true,
      passive: true,
    })
    window.addEventListener("wheel", this.userInteractionHandler, {
      capture: true,
      passive: true,
    })
    window.addEventListener("touchmove", this.userInteractionHandler, {
      capture: true,
      passive: true,
    })
    window.addEventListener("keydown", this.userInteractionHandler, {
      capture: true,
      passive: true,
    })
    window.addEventListener(READING_HISTORY_USER_NAVIGATION_EVENT, this.userInteractionHandler)
  }

  private stopUserInteractionTracking() {
    if (!this.userInteractionHandler) return

    window.removeEventListener("pointerdown", this.userInteractionHandler, true)
    window.removeEventListener("wheel", this.userInteractionHandler, true)
    window.removeEventListener("touchmove", this.userInteractionHandler, true)
    window.removeEventListener("keydown", this.userInteractionHandler, true)
    window.removeEventListener(READING_HISTORY_USER_NAVIGATION_EVENT, this.userInteractionHandler)
    this.userInteractionHandler = null
  }

  private cancelRestore() {
    this.restoreAbortController?.abort()
    this.restoreAbortController = null
    this.clearRestoreToken()

    if (this.restoreStateResetTimer !== null) {
      window.clearTimeout(this.restoreStateResetTimer)
      this.restoreStateResetTimer = null
    }

    this.isRestoring = false
    this.stopPositionKeeper()
  }

  private clearTrailingSaveTimer() {
    if (this.trailingSaveTimer !== null) {
      window.clearTimeout(this.trailingSaveTimer)
      this.trailingSaveTimer = null
    }
  }

  restartRecording() {
    this.stopRecording()
    this.startRecording()
  }

  private handleScroll(e: Event) {
    if (this.destroyed || !this.settings.persistence) return

    // 如果是滚动事件，过滤非主容器的滚动（例如侧边栏）
    if (e.type === "scroll") {
      const container = this.adapter.getScrollContainer()
      const target = e.target as HTMLElement | Document | Window
      // 如果有明确的主容器，且由于 capture=true 捕捉到了其他容器的滚动，则忽略
      if (container && target && target !== document && target !== window && target !== container) {
        return
      }
    }

    const now = Date.now()
    const elapsed = now - this.lastSaveTime
    // 对于 beforeunload 和 visibilitychange 等退出/切台关键事件，绕过节流立即保存
    if (
      e.type === "beforeunload" ||
      e.type === "visibilitychange" ||
      elapsed >= ReadingHistoryManager.SCROLL_SAVE_THROTTLE_MS
    ) {
      this.clearTrailingSaveTimer()
      if (this.saveProgress()) {
        this.lastSaveTime = now
      }
      return
    }

    // 节流窗口内收到 scroll 时补一次尾随保存，避免停滚或切会话前丢失最终位置
    if (this.trailingSaveTimer === null) {
      const remainingMs = Math.max(0, ReadingHistoryManager.SCROLL_SAVE_THROTTLE_MS - elapsed)
      this.trailingSaveTimer = window.setTimeout(() => {
        this.trailingSaveTimer = null
        if (this.destroyed || !this.settings.persistence) return
        if (this.saveProgress()) {
          this.lastSaveTime = Date.now()
        }
      }, remainingMs)
    }
  }

  private prefersContainerScrollRestore(): boolean {
    return this.adapter.usesVirtualOutlineFill?.() ?? false
  }

  private getKey(sessionId = this.getSessionId()): string {
    const normalizedSessionId = sessionId || "unknown"
    return createSiteScopedStorageKey(this.adapter.getSiteInstanceKey(), normalizedSessionId)
  }

  private getLegacyKey(sessionId = this.getSessionId()): string {
    const normalizedSessionId = sessionId || "unknown"
    return `${this.adapter.getSiteId()}:${normalizedSessionId}`
  }

  private claimLegacyPosition(sessionId: string): ReadingPosition | undefined {
    const store = getReadingHistoryStore()
    const key = this.getKey(sessionId)
    const current = store.getPosition(key)
    if (!this.adapter.canClaimLegacySiteData()) return current
    return store.claimPosition(this.getLegacyKey(sessionId), key)
  }

  private getSessionId(): string {
    return this.adapter.getSessionId()?.trim() || ""
  }

  private canUseCurrentSession(sessionId = this.getSessionId()): boolean {
    return !!sessionId && this.adapter.isUserConversationPage()
  }

  private lockCurrentSessionId(sessionId: string) {
    if (!sessionId) return
    if (!this.currentSessionId) {
      this.currentSessionId = sessionId
    }
  }

  private createRestoreToken(): string {
    return typeof globalThis.crypto?.randomUUID === "function"
      ? globalThis.crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`
  }

  private setRestoreToken(token: string) {
    this.restoreToken = token
    document.documentElement.setAttribute(READING_HISTORY_RESTORE_TOKEN_ATTRIBUTE, token)
  }

  private clearRestoreToken() {
    if (
      this.restoreToken &&
      document.documentElement.getAttribute(READING_HISTORY_RESTORE_TOKEN_ATTRIBUTE) ===
        this.restoreToken
    ) {
      document.documentElement.removeAttribute(READING_HISTORY_RESTORE_TOKEN_ATTRIBUTE)
    }
    this.restoreToken = null
  }

  private waitForAbortableDelay(delayMs: number, signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) return Promise.resolve()

    return new Promise((resolve) => {
      let timeoutId = 0
      const finish = () => {
        window.clearTimeout(timeoutId)
        signal?.removeEventListener("abort", finish)
        resolve()
      }

      timeoutId = window.setTimeout(finish, delayMs)
      signal?.addEventListener("abort", finish, { once: true })
      if (signal?.aborted) finish()
    })
  }

  private async waitForReadySessionId(
    timeoutMs = ReadingHistoryManager.SESSION_READY_TIMEOUT_MS,
    signal?: AbortSignal,
  ): Promise<string> {
    const deadline = Date.now() + timeoutMs

    while (Date.now() <= deadline && !signal?.aborted) {
      const sessionId = this.getSessionId()
      if (this.canUseCurrentSession(sessionId)) {
        return sessionId
      }

      await this.waitForAbortableDelay(ReadingHistoryManager.SESSION_READY_POLL_MS, signal)
    }

    if (signal?.aborted) return ""

    const sessionId = this.getSessionId()
    if (this.canUseCurrentSession(sessionId)) {
      return sessionId
    }

    return ""
  }

  private saveProgress(): boolean {
    if (this.destroyed || !this.isRecording || this.isRestoring) return false
    const sessionId = this.getSessionId()
    // 检查对话一致性：如果当前 URL 的对话 ID 与记录时不一致，说明发生了切换但还没重置
    if (this.currentSessionId && sessionId && sessionId !== this.currentSessionId) {
      return false
    }
    if (Date.now() < this.ignoreScrollUntil) {
      return false
    }
    if (!this.canUseCurrentSession(sessionId)) {
      return false
    }

    this.lockCurrentSessionId(sessionId)

    const container = this.adapter.getScrollContainer()
    const scrollTop = container ? container.scrollTop : window.scrollY

    // 注意：Mac 等设备可能有弹性滚动（Overscroll）导致 scrollTop 为负数，故默认忽略小于 0 的值。
    // 但是！对于豆包这种 column-reverse 容器，其正常的往上滚动坐标就是负数。
    if (scrollTop < 0) {
      if (container) {
        const style = window.getComputedStyle(container)
        if (style.flexDirection !== "column-reverse") {
          return false
        }
      } else {
        return false
      }
    }

    const key = this.getKey(sessionId)
    this.claimLegacyPosition(sessionId)

    let anchorInfo = {}
    try {
      if (this.adapter.isVirtualScrollConversation()) {
        // 虚拟滚动的窗口下标和像素都不是全局位置，只存稳定行身份
        anchorInfo = this.adapter.getVirtualAnchorElement() || {}
      } else if (this.adapter.getVisibleAnchorElement) {
        anchorInfo = this.adapter.getVisibleAnchorElement() || {}
      }
    } catch {
      // 静默处理锚点获取错误
    }

    const data: ReadingPosition = {
      top: scrollTop,
      ts: Date.now(),
      ...anchorInfo,
    }

    getReadingHistoryStore().savePosition(key, data)
    return true
  }

  async restoreProgress(
    onProgress?: (msg: string) => void,
    options: { delayMs?: number } = {},
  ): Promise<boolean> {
    if (this.destroyed || !this.settings.persistence || !this.settings.autoRestore) {
      return false
    }

    this.cancelRestore()
    const restoreController = new AbortController()
    const restoreToken = this.createRestoreToken()
    this.restoreAbortController = restoreController
    this.setRestoreToken(restoreToken)
    this.isRestoring = true
    this.startUserInteractionTracking()

    this.restoredTop = undefined
    let restoredSuccessfully = false

    try {
      if (options.delayMs && options.delayMs > 0) {
        await this.waitForAbortableDelay(options.delayMs, restoreController.signal)
        if (restoreController.signal.aborted) return false
      }

      await this.waitForHydration(
        ReadingHistoryManager.HYDRATION_TIMEOUT_MS,
        restoreController.signal,
      )
      if (restoreController.signal.aborted) return false

      const sessionId = await this.waitForReadySessionId(
        ReadingHistoryManager.SESSION_READY_TIMEOUT_MS,
        restoreController.signal,
      )
      if (!sessionId || restoreController.signal.aborted) {
        return false
      }

      this.lockCurrentSessionId(sessionId)

      const data = this.claimLegacyPosition(sessionId)

      if (!data) {
        if (this.prefersContainerScrollRestore()) {
          console.debug("[Ophel] Reading history restore skipped: no saved position", sessionId)
        }
        return false
      }

      // 虚拟滚动站点（Claude/DeepSeek）：只按稳定行身份或确认非虚拟后的内容锚点
      // 恢复，任何失败都停在站点自己打开的位置，绝不回退像素（像素会落到另一段对话）。
      if (this.prefersContainerScrollRestore()) {
        restoredSuccessfully = await this.restoreVirtualSitePosition(data, restoreController.signal)
        if (restoreController.signal.aborted) return false
        return restoredSuccessfully
      }

      // 1. 精确恢复：尝试通过内容锚点定位。
      if (data.type && this.adapter.restoreScroll) {
        try {
          const contentRestored = await this.adapter.restoreScroll(data as any)
          if (restoreController.signal.aborted) return false

          if (contentRestored) {
            const scrollContainer = this.adapter.getScrollContainer() || document.documentElement
            this.restoredTop = (scrollContainer as HTMLElement).scrollTop || window.scrollY
            document.documentElement.dataset.ophelPositionLock = String(this.restoredTop)
            restoredSuccessfully = true
          }
        } catch {
          // 精确恢复失败，继续尝试位置恢复
        }
      }

      if (!restoredSuccessfully) {
        if (data.top === undefined) {
          return false
        }

        try {
          const result = await loadHistoryUntil({
            adapter: this.adapter,
            loadAll: true,
            preserveReadingHistoryRestore: true,
            restoreToken,
            signal: restoreController.signal,
            onProgress: (msg) => {
              onProgress?.(`${t("exportLoading")} ${msg}`)
            },
          })

          if (!result.success || restoreController.signal.aborted) {
            return false
          }

          const newScrollTop = data.top
          document.documentElement.dataset.ophelPositionLock = String(newScrollTop)

          await smartScrollTo(this.adapter, newScrollTop, {
            preservePositionLock: true,
            preserveReadingHistoryRestore: true,
            restoreToken,
            signal: restoreController.signal,
          })
          if (restoreController.signal.aborted) return false

          this.restoredTop = newScrollTop
          restoredSuccessfully = true
        } catch {
          return false
        }
      }

      return restoredSuccessfully
    } finally {
      if (this.restoreAbortController === restoreController) {
        this.restoreAbortController = null

        if (this.destroyed) {
          this.isRestoring = false
          this.stopPositionKeeper()
        } else {
          if (
            restoredSuccessfully &&
            !restoreController.signal.aborted &&
            this.restoredTop !== undefined
          ) {
            this.startPositionKeeper(this.restoredTop)
          } else {
            this.stopPositionKeeper()
          }

          this.restoreStateResetTimer = window.setTimeout(() => {
            this.restoreStateResetTimer = null
            if (this.destroyed) return
            this.isRestoring = false
          }, 1000)
        }
      }
    }
  }

  cleanup() {
    if (this.destroyed) return
    const days = this.settings.cleanupDays || 7
    getReadingHistoryStore().cleanup(days)
  }

  /**
   * virtualOutlineFill 站点（Claude/DeepSeek）的恢复入口。
   * 只认两类已存数据：
   * - virtual-row 锚点：交给适配器按稳定行身份挂载对齐。虚拟列表布局仍在变化，
   *   不设置 restoredTop，避免 finally 再启动像素 PositionKeeper 与重挂载打架。
   * - 普通内容锚点：仅当前会话确认非虚拟（短对话）时走原 restoreScroll。
   * 其余情况（旧版本只存像素的记录、探测失败）一律放弃，停在站点自己打开的位置。
   */
  private async restoreVirtualSitePosition(
    data: ReadingPosition,
    signal: AbortSignal,
  ): Promise<boolean> {
    if (
      data.type === "virtual-row" &&
      (typeof data.rowKey === "number" || typeof data.rowKey === "string")
    ) {
      const anchor: AnchorData = {
        type: "virtual-row",
        rowKey: data.rowKey,
        offset: data.offset ?? 0,
        textSignature: data.textSignature,
      }
      const restored = await this.adapter.restoreVirtualAnchor(anchor, signal)
      if (signal.aborted) return false
      if (!restored) {
        console.warn("[Ophel] Reading history restore failed for virtual row", data.rowKey)
        return false
      }
      return true
    }

    if (!data.type || !this.adapter.restoreScroll) {
      // 旧版本只存了像素位置的记录走到这里：像素在虚拟列表里会落到另一段对话，放弃
      console.debug(
        "[Ophel] Reading history restore skipped: saved position predates stable anchors",
        { top: data.top },
      )
      return false
    }

    const isVirtual = await this.waitForVirtualConversation(signal)
    if (signal.aborted) return false
    if (isVirtual) {
      console.debug(
        "[Ophel] Reading history restore skipped: stale anchor inside a virtual conversation",
      )
      return false
    }

    try {
      const restored = this.adapter.restoreScroll(data as AnchorData)
      if (signal.aborted) return false
      if (!restored) {
        console.warn("[Ophel] Reading history restore failed: content anchor not found", {
          type: data.type,
        })
        return false
      }
      const container = this.adapter.getScrollContainer() || document.documentElement
      this.restoredTop = (container as HTMLElement).scrollTop || window.scrollY
      document.documentElement.dataset.ophelPositionLock = String(this.restoredTop)
      return true
    } catch {
      return false
    }
  }

  /**
   * 等待虚拟化判定稳定：虚拟列表出现即确认；内容已持续渲染约 500ms 仍无
   * 虚拟化信号则判定为短对话。中止时按虚拟处理，避免误用陈旧锚点跳错。
   */
  private async waitForVirtualConversation(signal: AbortSignal): Promise<boolean> {
    const deadline = Date.now() + 3000
    let stableContentChecks = 0

    while (Date.now() < deadline) {
      if (signal.aborted) return true
      if (this.adapter.isVirtualScrollConversation()) return true

      let hasContent = false
      try {
        hasContent = !!this.adapter.getVisibleAnchorElement?.()
      } catch {
        hasContent = false
      }
      stableContentChecks = hasContent ? stableContentChecks + 1 : 0
      if (stableContentChecks >= 5) return false

      await this.waitForAbortableDelay(100, signal)
    }

    return this.adapter.isVirtualScrollConversation()
  }

  /**
   * 启动位置保持器 (Position Keeper)
   * 使用 requestAnimationFrame 持续强制锁定滚动位置，对抗页面的自动滚动
   * 用户交互（pointerdown/wheel/touchmove/keydown）会立即终止此锁定
   * 大纲跳转会显式发送导航事件，在滚动发生前释放锁定
   *
   * 自适应超时策略：
   * - 最短保持 minHoldMs（2秒）
   * - 主世界每次拦截滚动时更新 lastBlock 时间戳（DOM 属性）
   * - 当无拦截超过 quietMs（2秒）后释放
   * - 最长不超过 maxHoldMs（15秒）
   */
  private startPositionKeeper(targetTop: number) {
    this.stopPositionKeeper()

    const startTime = Date.now()
    const minHoldMs = 2000
    const quietMs = 2000
    const maxHoldMs = 15000

    // 在主世界启用精确位置锁，拦截所有偏离 targetTop 的滚动（scrollTop/scrollTo/scrollIntoView 等）
    // 使用 DOM 属性实现同步跨世界通信，避免 postMessage 的异步竞态
    document.documentElement.dataset.ophelPositionLock = String(targetTop)
    // 初始化拦截时间戳，确保无拦截场景下不会锁到 maxHoldMs
    document.documentElement.dataset.ophelPositionLockLastBlock = String(startTime)

    const keepOpen = () => {
      const now = Date.now()
      const elapsed = now - startTime

      // 硬上限：最长保持 15 秒
      if (elapsed > maxHoldMs) {
        this.stopPositionKeeper()
        return
      }

      // 自适应释放：至少保持 2 秒后，若主世界无拦截超过 2 秒则释放
      if (elapsed > minHoldMs) {
        const lastBlock = Number(document.documentElement.dataset.ophelPositionLockLastBlock || "0")
        if (lastBlock > 0 && now - lastBlock > quietMs) {
          this.stopPositionKeeper()
          return
        }
      }

      const container = this.adapter.getScrollContainer()
      if (container) {
        // 若恢复阶段根据平台实际落点修正了锁目标，Position Keeper 跟随最新值。
        const currentLockStr = document.documentElement.dataset.ophelPositionLock
        if (currentLockStr !== undefined) {
          const currentLock = Number(currentLockStr)
          if (!isNaN(currentLock) && Math.abs(currentLock - targetTop) > 5) {
            targetTop = currentLock
          }
        }

        // Content Script 的 scrollTop setter 走原始原型链，不受主世界劫持影响
        if (Math.abs(container.scrollTop - targetTop) > 5) {
          container.scrollTop = targetTop
        }
      }

      this.positionKeeperRaF = requestAnimationFrame(keepOpen)
    }

    this.positionKeeperRaF = requestAnimationFrame(keepOpen)
  }

  private stopPositionKeeper() {
    if (this.positionKeeperRaF) {
      cancelAnimationFrame(this.positionKeeperRaF)
      this.positionKeeperRaF = 0
    }

    // 恢复可能在 Position Keeper 启动前被取消，此时也必须释放主世界锁。
    delete document.documentElement.dataset.ophelPositionLock
    delete document.documentElement.dataset.ophelPositionLockLastBlock
    this.clearRestoreToken()
  }
}
