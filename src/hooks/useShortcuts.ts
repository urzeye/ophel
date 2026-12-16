/**
 * 快捷键 Hook
 *
 * 在 App 组件中使用，注册和管理所有快捷键处理器
 */

import { useCallback, useEffect, useMemo, useRef } from "react"

import type { SiteAdapter } from "~adapters/base"
import type { SitePackCapability } from "~adapters/feature-capabilities"
import { TAB_IDS, getVisiblePanelTabIds, isBuiltinSiteId } from "~constants"
import { SHORTCUT_ACTIONS, isMacOS, type ShortcutActionId } from "~constants/shortcuts"
import type { ConversationManager } from "~core/conversation-manager"
import type { OutlineManager } from "~core/outline-manager"
import { getShortcutManager } from "~core/shortcut-manager"
import { anchorStore, withAnchorOp } from "~stores/anchor-store"
import { useSettingsStore } from "~stores/settings-store"
import { loadHistoryUntil } from "~utils/history-loader"
import { t } from "~utils/i18n"
import {
  getScrollInfo,
  smartScrollTo,
  smartScrollToBottom,
  smartScrollToTop,
} from "~utils/scroll-helper"
import { DEFAULT_SETTINGS, getSiteZenMode, type Settings } from "~utils/storage"
import { showToast } from "~utils/toast"
import { navigateOutlineContext } from "~utils/outline-navigation"

/**
 * 辅助函数：导航到上/下一个对话
 */
function navigateConversation(
  conversationManager: ConversationManager,
  adapter: SiteAdapter | null,
  direction: "prev" | "next",
) {
  if (!adapter) return

  // 获取当前对话 ID 和对话列表
  const currentSessionId = adapter.getSessionId()
  const conversations = conversationManager.getConversations()

  if (conversations.length === 0) {
    showToast(t("noConversations"))
    return
  }

  // 按更新时间排序
  const sorted = [...conversations].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))

  // 找到当前对话的位置
  const currentIndex = sorted.findIndex((c) => c.id === currentSessionId)

  let targetIndex: number
  if (currentIndex === -1) {
    // 当前对话不在列表中，跳转到第一个
    targetIndex = 0
  } else if (direction === "prev") {
    targetIndex = currentIndex > 0 ? currentIndex - 1 : sorted.length - 1
  } else {
    targetIndex = currentIndex < sorted.length - 1 ? currentIndex + 1 : 0
  }

  const target = sorted[targetIndex]
  if (target) {
    adapter.navigateToConversation(target.id, target.url)
    showToast(target.title || t("untitledConversation"))
  }
}

interface UseShortcutsOptions {
  disabled?: boolean
  settings: Settings | undefined
  adapter: SiteAdapter | null
  outlineManager: OutlineManager | null
  conversationManager: ConversationManager | null
  onPanelToggle: () => void
  onThemeToggle: () => void
  onOpenSettings: () => void
  onOpenGlobalSearch?: () => void
  onShowShortcuts?: () => void // 显示快捷键一览
  isPanelVisible?: boolean
  isSnapped?: boolean // 面板是否处于吸附状态
  onShowSnappedPanel?: () => void // 强制显示吸附的面板
  onToggleScrollLock?: () => void // 切换滚动锁定
  onTogglePanelMode?: () => void // 切换面板模式（自动吸附/悬浮）
}

export function useShortcuts({
  disabled = false,
  settings,
  adapter,
  outlineManager,
  conversationManager,
  onPanelToggle,
  onThemeToggle,
  onOpenSettings,
  onOpenGlobalSearch,
  onShowShortcuts,
  isPanelVisible,
  isSnapped,
  onShowSnappedPanel,
  onToggleScrollLock,
  onTogglePanelMode,
}: UseShortcutsOptions) {
  const shortcutManager = useMemo(() => getShortcutManager(), [])

  // 全局搜索关闭时不注册快捷键 handler，避免拦截按键，
  // 让 Cmd+K / Ctrl+K 等组合键回落到网站原生功能
  const isGlobalSearchEnabled = settings?.globalSearch?.enabled ?? true
  const featureCapabilities = useMemo(
    () => adapter?.getFeatureCapabilities() ?? new Set<SitePackCapability>(),
    [adapter],
  )
  const visiblePanelTabIds = useMemo(
    () =>
      getVisiblePanelTabIds(
        settings?.features?.order ?? DEFAULT_SETTINGS.features.order,
        settings?.features,
        featureCapabilities,
        adapter?.getFeatureCapabilityPolicy() === "strict",
      ),
    [adapter, featureCapabilities, settings?.features],
  )
  // 按需读取当前导航上下文，避免订阅 anchorStore / outlineManager 导致每次点击大纲重渲染整棵 <App>
  const getNavigationContext = useCallback(
    () => outlineManager?.getNavigationContext() ?? null,
    [outlineManager],
  )

  // 去顶部
  const scrollToTop = useCallback(async () => {
    if (getNavigationContext() !== null) {
      await navigateOutlineContext(getNavigationContext, "top")
      return
    }
    if (!adapter) return

    await withAnchorOp(async (signal) => {
      // 异步跳转可能取消，确认到达且仍在同一会话后再覆盖锚点。
      const session = adapter.supportsAsyncOutlineNavigation?.() ? adapter.getSessionId() : null
      const scrollInfo = await getScrollInfo(adapter)
      // 已在顶部时不覆盖锚点，避免重复点击丢失原位置
      if (session === null && !scrollInfo.atTop) anchorStore.set(scrollInfo.scrollTop)

      const result = await loadHistoryUntil({
        adapter,
        loadAll: true,
        allowShortCircuit: true,
        signal,
      })

      // 被新锚点操作抢占时，用户已离开顶部，不再回滚或提示
      if (signal.aborted) return

      // 虚拟列表站点没等到真正到顶时，不再二次滚动，也不提示成功
      if (!result.success) return

      // 接管历史加载的站点已经确认过首轮挂载，避免重新启动一次滚动。
      if (session === null) {
        await smartScrollToTop(adapter)
      } else {
        if (adapter.getSessionId() !== session) return
        if (!scrollInfo.atTop) anchorStore.set(scrollInfo.scrollTop)
      }

      showToast(t("scrolledToTop"))
    })
  }, [adapter, getNavigationContext])

  // 去底部
  const scrollToBottom = useCallback(async () => {
    if (getNavigationContext() !== null) {
      await navigateOutlineContext(getNavigationContext, "bottom")
      return
    }
    if (!adapter) return

    await withAnchorOp(async (signal) => {
      const session = adapter.supportsAsyncOutlineNavigation?.() ? adapter.getSessionId() : null
      const scrollInfo = await getScrollInfo(adapter)
      // 已在底部时不覆盖锚点，避免重复点击丢失原位置
      if (session === null && !scrollInfo.atBottom) anchorStore.set(scrollInfo.scrollTop)

      const { virtualEdgeSettled } = await smartScrollToBottom(adapter, { signal })

      // 被新锚点操作抢占，或虚拟列表没等到真正到底时，不提示成功
      if (signal.aborted || !virtualEdgeSettled) return
      if (session !== null) {
        if (adapter.getSessionId() !== session) return
        if (!scrollInfo.atBottom) anchorStore.set(scrollInfo.scrollTop)
      }

      showToast(t("scrolledToBottom"))
    })
  }, [adapter, getNavigationContext])

  // 返回锚点
  const goToAnchor = useCallback(async () => {
    if (getNavigationContext() !== null) {
      await navigateOutlineContext(getNavigationContext, "anchor")
      return
    }
    if (!adapter) return

    await withAnchorOp(async () => {
      const savedAnchor = anchorStore.get()
      if (savedAnchor === null) {
        showToast(t("noAnchor"))
        return
      }

      // 获取当前位置
      const scrollInfo = await getScrollInfo(adapter)
      const currentPos = scrollInfo.scrollTop

      // 跳转到锚点
      await smartScrollTo(adapter, savedAnchor)

      // 交换位置（双向跳转）
      anchorStore.set(currentPos)
    })
  }, [adapter, getNavigationContext])

  // 刷新大纲
  const refreshOutline = useCallback(() => {
    if (!outlineManager) return
    if (!outlineManager.getIsActive()) {
      outlineManager.ensureFresh()
    } else {
      outlineManager.refresh(undefined, true)
    }
    showToast(t("outlineRefreshed"))
  }, [outlineManager])

  // 展开/折叠大纲
  const toggleOutlineExpand = useCallback(() => {
    if (!outlineManager) return
    outlineManager.ensureFresh()
    const state = outlineManager.getState()
    if (state.isAllExpanded) {
      outlineManager.collapseAll()
    } else {
      outlineManager.expandAll()
    }
  }, [outlineManager])

  // 展开到指定层级
  const expandToLevel = useCallback(
    (level: number) => {
      if (!outlineManager) return
      outlineManager.ensureFresh()
      outlineManager.setLevel(level)
    },
    [outlineManager],
  )

  // 切换显示用户问题
  const toggleUserQueries = useCallback(() => {
    if (!outlineManager) return
    outlineManager.ensureFresh()
    outlineManager.toggleGroupMode({ immediate: true })
  }, [outlineManager])

  // 切换显示用户收藏
  const toggleBookmarks = useCallback(() => {
    if (!outlineManager) return
    outlineManager.ensureFresh()
    outlineManager.toggleBookmarkMode()
  }, [outlineManager])

  // 只显示用户问题
  const onlyUserQueries = useCallback(() => {
    if (!outlineManager) return
    outlineManager.ensureFresh()
    outlineManager.setShowUserQueries(true, { immediate: true })
    outlineManager.setLevel(0)
  }, [outlineManager])

  // 上一个/下一个标题
  // 追踪上次导航的目标索引，避免重复依赖视口判定
  const lastNavigatedIndexRef = useRef<number | null>(null)
  const headingNavRequestIdRef = useRef(0)
  const navigateHeading = useCallback(
    async (direction: "prev" | "next") => {
      if (!outlineManager) return
      const asyncNavigation = outlineManager.supportsAsyncOutlineNavigation()
      const requestId = ++headingNavRequestIdRef.current

      // 面板折叠或停留在其他 Tab 时大纲暂停了后台更新，按键跳转前先同步拉取最新树（含消费待重建标记）
      outlineManager.ensureFresh()

      // 获取大纲状态
      const state = outlineManager.getState()
      const tree = state.tree
      if (!tree || tree.length === 0) return

      // 扁平化树结构获取所有可见项
      const flattenTree = (nodes: typeof tree): typeof tree => {
        const result: typeof tree = []
        for (const node of nodes) {
          result.push(node)
          if (node.children && node.children.length > 0 && !node.collapsed) {
            result.push(...flattenTree(node.children))
          }
        }
        return result
      }
      const flatItems = flattenTree(tree)
      if (flatItems.length === 0) return

      // 确定当前起始位置：
      // 1. 优先使用上次导航的目标（如果它还在视口附近）
      // 2. 如果上次目标不存在或离视口太远，从视口判断
      let currentFlatIndex = -1

      // 尝试使用上次导航的目标
      if (lastNavigatedIndexRef.current !== null) {
        const idx = flatItems.findIndex((item) => item.index === lastNavigatedIndexRef.current)
        if (idx !== -1) {
          // 检查该项的元素是否在视口附近（±2屏以内）
          const targetItem = flatItems[idx]
          let element = targetItem.element
          // 异步定位可能触发探测滚动，不用它检查上次目标是否仍可见。
          if (!asyncNavigation && (!element || !element.isConnected)) {
            element = (await outlineManager.resolveOutlineTarget(
              targetItem,
              targetItem.queryIndex,
            )) as HTMLElement
          }
          if (element && element.isConnected) {
            const rect = element.getBoundingClientRect()
            const viewportHeight = window.innerHeight
            // 如果距离视口中心超过 2 屏，认为用户手动滚动了
            if (Math.abs(rect.top - viewportHeight / 2) < viewportHeight * 2) {
              currentFlatIndex = idx
            }
          }
        }
      }

      // 回退到视口判断
      if (currentFlatIndex === -1) {
        const scrollContainer = outlineManager.getScrollContainer()
        if (scrollContainer) {
          const visibleItemIndex = outlineManager.findMountedActiveItemIndex(scrollContainer)
          if (visibleItemIndex !== null) {
            currentFlatIndex = flatItems.findIndex((item) => item.index === visibleItemIndex)
          }
        }
      }

      // 计算目标索引
      let targetFlatIndex: number
      if (currentFlatIndex === -1) {
        // 如果没有找到可见项，默认从头或尾开始
        targetFlatIndex = direction === "prev" ? flatItems.length - 1 : 0
      } else {
        if (direction === "prev") {
          targetFlatIndex = Math.max(0, currentFlatIndex - 1)
        } else {
          targetFlatIndex = Math.min(flatItems.length - 1, currentFlatIndex + 1)
        }
      }

      const targetItem = flatItems[targetFlatIndex]
      if (targetItem) {
        if (!asyncNavigation) {
          lastNavigatedIndexRef.current = targetItem.index
          outlineManager.revealNode(targetItem.index)
        }

        // 2. 页面滚动到目标位置
        let element = targetItem.element
        // 如果元素丢失重新查找（复用 OutlineTab 的逻辑）
        if (!element || !element.isConnected) {
          element = (await outlineManager.resolveOutlineTarget(
            targetItem,
            targetItem.queryIndex,
          )) as HTMLElement
          if (asyncNavigation && requestId !== headingNavRequestIdRef.current) return
          if (element) {
            targetItem.element = element
          }
        }

        if (element && element.isConnected) {
          const pending = outlineManager.scrollToOutlineTarget(element as HTMLElement)
          if (pending) {
            if (!(await pending) || requestId !== headingNavRequestIdRef.current) return
            const retained = outlineManager.findRetainedOutlineNode(targetItem)
            lastNavigatedIndexRef.current = retained?.index ?? null
            if (retained) outlineManager.revealNode(retained.index)
          }
          const toastText = targetItem.text?.replace(/\s+/g, " ").trim() || t("locatingOutline")
          showToast(toastText, 1000, { className: "gh-toast--outline-nav", maxWidth: 360 })
        }
      }
    },
    [outlineManager],
  )

  const prevHeading = useCallback(() => navigateHeading("prev"), [navigateHeading])
  const nextHeading = useCallback(() => navigateHeading("next"), [navigateHeading])

  // 刷新对话列表
  const refreshConversations = useCallback(() => {
    showToast(t("syncingConversations"))
    // 触发事件，ConversationsTab 会监听并执行同步
    window.dispatchEvent(new CustomEvent("ophel:refreshConversations"))
  }, [])

  // 打开设置（Alt+,）
  const openSettings = useCallback(() => {
    onOpenSettings()
  }, [onOpenSettings])

  const openGlobalSearch = useCallback(() => {
    onOpenGlobalSearch?.()
  }, [onOpenGlobalSearch])

  // 切换 Tab 辅助函数
  const switchTab = useCallback(
    (index: 0 | 1 | 2) => {
      const tabId = visiblePanelTabIds[index]
      if (!tabId) return

      // 1. 如果面板未打开，打开面板
      if (!isPanelVisible) {
        onPanelToggle()
      } else if (isSnapped && onShowSnappedPanel) {
        onShowSnappedPanel()
      }

      // 2. 按当前可见顺序解析后，用稳定 Tab ID 通知 MainPanel
      window.dispatchEvent(
        new CustomEvent("ophel:switchTab", {
          detail: { tabId },
        }),
      )
    },
    [visiblePanelTabIds, isPanelVisible, onPanelToggle, isSnapped, onShowSnappedPanel],
  )

  const switchTab1 = useCallback(() => switchTab(0), [switchTab])
  const switchTab2 = useCallback(() => switchTab(1), [switchTab])
  const switchTab3 = useCallback(() => switchTab(2), [switchTab])

  // 定位大纲（Alt+L）
  const locateOutline = useCallback(() => {
    // 检查大纲功能是否启用
    if (!settings?.features?.outline?.enabled) {
      showToast(t("outlineDisabled"))
      return
    }

    // 如果面板未打开，先打开面板
    const needOpenPanel = !isPanelVisible
    if (needOpenPanel) {
      onPanelToggle()
    } else if (isSnapped && onShowSnappedPanel) {
      // 如果面板已打开但处于吸附状态，强制显示
      onShowSnappedPanel()
    }

    // 设置全局标记，OutlineTab 挂载时会检查这个标记
    // 同时触发事件，如果组件已挂载则立即处理
    window.__ophelPendingLocateOutline = true
    window.dispatchEvent(new CustomEvent("ophel:locateOutline"))

    showToast(t("locatingOutline"))
  }, [settings, isPanelVisible, isSnapped, onPanelToggle, onShowSnappedPanel])

  // 搜索大纲（Alt+F）
  const searchOutline = useCallback(() => {
    // 检查大纲功能是否启用
    if (!settings?.features?.outline?.enabled) {
      showToast(t("outlineDisabled"))
      return
    }

    // 如果面板未打开，先打开面板
    const needOpenPanel = !isPanelVisible
    if (needOpenPanel) {
      onPanelToggle()
    } else if (isSnapped && onShowSnappedPanel) {
      // 如果面板已打开但处于吸附状态，强制显示
      onShowSnappedPanel()
    }

    // 设置全局标记，确保 OutlineTab 挂载后能检测到
    window.__ophelPendingSearchOutline = true

    // 触发事件通知 MainPanel 切换 Tab，以及 OutlineTab 聚焦输入框
    setTimeout(() => {
      window.dispatchEvent(new CustomEvent("ophel:searchOutline"))
    }, 50)
  }, [settings, isPanelVisible, isSnapped, onPanelToggle, onShowSnappedPanel])

  // 定位当前对话（Alt+Shift+L）
  const locateConversation = useCallback(() => {
    // 检查对话功能是否启用
    if (!settings?.features?.conversations?.enabled) {
      showToast(t("conversationsDisabled"))
      return
    }

    // 分享页面或新对话页面不执行定位
    if (adapter?.isSharePage() || adapter?.isNewConversation()) {
      showToast(t("noConversationToLocate"))
      return
    }

    // 如果面板未打开，先打开面板
    const needOpenPanel = !isPanelVisible
    if (needOpenPanel) {
      onPanelToggle()
    } else if (isSnapped && onShowSnappedPanel) {
      // 如果面板已打开但处于吸附状态，强制显示
      onShowSnappedPanel()
    }

    // 设置全局标记，ConversationsTab 挂载时会检查这个标记
    window.__ophelPendingLocateConversation = true
    window.dispatchEvent(new CustomEvent("ophel:locateConversation"))

    showToast(t("locatingConversation"))
  }, [adapter, settings, isPanelVisible, isSnapped, onPanelToggle, onShowSnappedPanel])

  // 新对话（主修饰键 + Shift + O）
  const newConversation = useCallback(() => {
    if (adapter?.startNewConversation()) {
      return
    }

    // 保留旧兜底，兼容少数仍监听站点原生快捷键的页面
    const isMac = isMacOS()
    const event = new KeyboardEvent("keydown", {
      key: "o",
      code: "KeyO",
      ctrlKey: !isMac,
      metaKey: isMac,
      shiftKey: true,
      bubbles: true,
    })
    document.dispatchEvent(event)
  }, [adapter])

  // 导出对话
  const exportConversation = useCallback(async () => {
    if (!conversationManager) return

    const sessionId = conversationManager.getCurrentExportSessionId()
    if (!sessionId) {
      showToast(t("exportNeedOpenFirst"))
      return
    }

    try {
      // 默认按用户在设置中选择的默认导出格式导出文件
      const liveSettings = useSettingsStore.getState().settings
      const format = liveSettings.export?.defaultExportFormat ?? "markdown"
      const success = await conversationManager.exportConversation(sessionId, format)
      if (success === false) {
        showToast(t("exportFailed"))
      }
    } catch (error) {
      console.error("Export failed:", error)
      showToast(t("exportFailed"))
    }
  }, [conversationManager])

  // 复制最新回复
  const copyLatestReply = useCallback(async () => {
    if (!adapter) return

    const text = adapter.getLatestReplyText()
    if (!text) {
      showToast(t("noReplyToCopy"))
      return
    }

    try {
      await navigator.clipboard.writeText(text)
      showToast(t("replyCopied"))
    } catch {
      showToast(t("copyFailed"))
    }
  }, [adapter])

  // 锁定滚动
  const toggleScrollLock = useCallback(() => {
    if (onToggleScrollLock) {
      onToggleScrollLock()
    } else {
      // Fallback 仅提示
      showToast(t("scrollLockToggled"))
    }
  }, [onToggleScrollLock])

  // 切换面板模式（自动吸附 ↔ 悬浮）
  const togglePanelMode = useCallback(() => {
    if (onTogglePanelMode) {
      onTogglePanelMode()
    } else {
      const { settings: liveSettings, updateNestedSetting } = useSettingsStore.getState()
      const current = liveSettings?.panel?.panelMode ?? "floating"
      const next = current === "edge-snap" ? "floating" : "edge-snap"
      updateNestedSetting("panel", "panelMode", next)
    }
  }, [onTogglePanelMode])

  // 切换禅模式
  const toggleZenMode = useCallback(() => {
    if (!adapter) return

    const siteSettingsKey = adapter.getSiteSettingsKey()
    const liveSettings = useSettingsStore.getState().settings
    const currentZenMode = getSiteZenMode(liveSettings, siteSettingsKey)
    const nextEnabled = !currentZenMode.enabled

    useSettingsStore.getState().updateDeepSetting("layout", "zenMode", siteSettingsKey, {
      ...currentZenMode,
      enabled: nextEnabled,
    })

    showToast(t(nextEnabled ? "zenModeEnabledToast" : "zenModeDisabledToast"))
  }, [adapter])

  // 聚焦输入框 (Alt+I)
  const focusInput = useCallback(() => {
    if (!adapter) return
    const textarea = adapter.findTextarea()
    if (textarea) {
      textarea.focus()
      showToast(t("inputFocused"))
    } else {
      showToast(t("noTextarea"))
    }
  }, [adapter])

  // 停止生成 (Alt+K)
  const stopGeneration = useCallback(() => {
    if (!adapter) return

    if (adapter.stopGeneration()) {
      showToast(t("generationStopped"))
      return
    }

    // 保留旧兜底，降低未覆写站点的回归风险
    const stopSelectors = [
      '[data-testid="stop-button"]',
      'button[aria-label*="Stop"]',
      'button[aria-label*="停止"]',
      ".stop-button",
      'md-icon-button[aria-label*="Stop"]',
    ]
    for (const selector of stopSelectors) {
      const btn = document.querySelector(selector) as HTMLElement
      if (btn && btn.offsetParent !== null) {
        btn.click()
        showToast(t("generationStopped"))
        return
      }
    }
    showToast(t("notGenerating"))
  }, [adapter])

  // 上一个对话 (Alt+[)
  const prevConversation = useCallback(() => {
    if (!conversationManager) return
    navigateConversation(conversationManager, adapter, "prev")
  }, [conversationManager, adapter])

  // 下一个对话 (Alt+])
  const nextConversation = useCallback(() => {
    if (!conversationManager) return
    navigateConversation(conversationManager, adapter, "next")
  }, [conversationManager, adapter])

  // 复制最后代码块 (Alt+;)
  const copyLastCodeBlock = useCallback(async () => {
    const adapterCode = adapter?.getLastCodeBlockText?.() || ""
    if (adapterCode.trim()) {
      try {
        await navigator.clipboard.writeText(adapterCode)
        showToast(t("codeBlockCopied"))
      } catch {
        showToast(t("copyFailed"))
      }
      return
    }

    // 通用兜底：查找页面中所有代码块，排除扩展自身 UI
    const codeBlocks = Array.from(
      document.querySelectorAll("pre code, pre, pre.code-block, .code-block code"),
    ).filter(
      (element) => !element.closest(".gh-root, .gh-user-query-markdown, .gh-markdown-preview"),
    )
    if (codeBlocks.length === 0) {
      showToast(t("noCodeBlock"))
      return
    }

    const lastCodeBlock = codeBlocks[codeBlocks.length - 1] as HTMLElement
    const clone = lastCodeBlock.cloneNode(true) as HTMLElement
    clone
      .querySelectorAll('button, [role="button"], svg, [aria-hidden="true"]')
      .forEach((node) => node.remove())

    const code = (clone.textContent || "").replace(/\r\n/g, "\n").replace(/\n+$/, "")
    if (!code.trim()) {
      showToast(t("noCodeBlock"))
      return
    }
    try {
      await navigator.clipboard.writeText(code)
      showToast(t("codeBlockCopied"))
    } catch {
      showToast(t("copyFailed"))
    }
  }, [adapter])

  // 快捷键一览 (Alt+\)
  const showShortcuts = useCallback(() => {
    if (onShowShortcuts) {
      onShowShortcuts()
    } else {
      // 打开设置面板并导航到键位设置页
      openSettings()
      // 延迟发送导航事件，确保设置面板已打开
      setTimeout(() => {
        window.dispatchEvent(
          new CustomEvent("ophel:navigateSettingsPage", { detail: { page: "shortcuts" } }),
        )
      }, 100)
    }
  }, [onShowShortcuts, openSettings])

  // 显示模型选择菜单 (Alt+/)
  const showModelSelector = useCallback(() => {
    if (!adapter) return
    // 使用适配器的 clickModelSelector 方法，确保使用正确的点击模拟
    const success = adapter.clickModelSelector()
    if (!success) {
      showToast(t("modelSelectorNotFound"))
    }
  }, [adapter])

  // 显示/隐藏提示词队列
  const togglePromptQueue = useCallback(() => {
    window.dispatchEvent(new CustomEvent("ophel:togglePromptQueue"))
  }, [])

  // 导航到设置页面的通用函数；settingId 用于页内滚动定位到具体设置项
  const navigateToSettings = useCallback(
    (page: string, subTab?: string, settingId?: string) => {
      // 1. 打开设置面板
      openSettings()

      // 2. 延迟发送导航事件
      setTimeout(() => {
        window.dispatchEvent(
          new CustomEvent("ophel:navigateSettingsPage", {
            detail: { page, subTab, settingId },
          }),
        )
      }, 100)
    },
    [openSettings],
  )

  const openClaudeSettings = useCallback(
    () => navigateToSettings("siteSettings", "claude"),
    [navigateToSettings],
  )
  const openGeminiSettings = useCallback(
    () => navigateToSettings("siteSettings", "gemini"),
    [navigateToSettings],
  )
  const openThemeSettings = useCallback(
    () => navigateToSettings("appearance"),
    [navigateToSettings],
  )
  const openModelLockSettings = useCallback(() => {
    // 当前站点支持模型锁定时定位到对应卡片，否则只打开站点设置页
    const siteId = adapter?.getSiteId()
    const modelLockSettingId =
      siteId && adapter?.getFeatureCapabilities().has("model-lock")
        ? isBuiltinSiteId(siteId)
          ? `model-lock-${siteId}`
          : "model-lock-community-site-pack"
        : undefined
    navigateToSettings("siteSettings", undefined, modelLockSettingId)
  }, [navigateToSettings, adapter])

  // 一键切换 Claude Key
  const switchClaudeKey = useCallback(async () => {
    // 仅在 Claude 站点生效
    if (!location.hostname.includes("claude.ai")) {
      showToast(t("claudeShortcutOnlyOnSite"), 2000)
      return
    }

    try {
      // 使用平台抽象层，支持扩展版和油猴脚本版
      const { platform } = await import("~platform")

      const result = await platform.switchNextClaudeKey()

      if (result.success) {
        showToast(t("claudeKeySwitched") + `: ${result.keyName}`, 2000)
      } else {
        if (result.error === "claudeOnlyOneKey") {
          showToast(t("claudeOnlyOneKeyTip"), 2000)
        } else if (result.error === "noClaudeKeys") {
          showToast(t("noClaudeKeys"), 2000)
        } else {
          // 尝试翻译错误信息，如果没有翻译则显示原始错误
          const translatedError = t(result.error as any)
          showToast(
            translatedError !== result.error
              ? translatedError
              : result.error || t("operationFailed"),
            2000,
          )
        }
      }
    } catch {
      showToast(t("operationFailed"), 2000)
    }
  }, [])

  // 页面刷新后兜底恢复焦点，减少首次快捷键需点击页面的问题
  useEffect(() => {
    const ensurePageFocus = () => {
      if (document.visibilityState !== "visible") return
      if (document.hasFocus()) return

      try {
        window.focus()
      } catch {
        // ignore
      }
    }

    const timerId = window.setTimeout(ensurePageFocus, 150)
    window.addEventListener("pageshow", ensurePageFocus)

    return () => {
      window.clearTimeout(timerId)
      window.removeEventListener("pageshow", ensurePageFocus)
    }
  }, [])

  // 更新设置
  useEffect(() => {
    shortcutManager.updateSettings(settings?.shortcuts)
  }, [shortcutManager, settings?.shortcuts])

  // 注册处理器
  useEffect(() => {
    if (disabled) return

    const conversationsTabVisible = visiblePanelTabIds.includes(TAB_IDS.CONVERSATIONS)
    const handlers: Partial<Record<ShortcutActionId, () => void>> = {
      [SHORTCUT_ACTIONS.SCROLL_TOP]: scrollToTop,
      [SHORTCUT_ACTIONS.SCROLL_BOTTOM]: scrollToBottom,
      [SHORTCUT_ACTIONS.GO_TO_ANCHOR]: goToAnchor,
      [SHORTCUT_ACTIONS.TOGGLE_PANEL]: onPanelToggle,
      [SHORTCUT_ACTIONS.TOGGLE_PANEL_MODE]: togglePanelMode,
      [SHORTCUT_ACTIONS.TOGGLE_THEME]: onThemeToggle,
      [SHORTCUT_ACTIONS.OPEN_SETTINGS]: openSettings,
      [SHORTCUT_ACTIONS.SWITCH_TAB_1]: switchTab1,
      [SHORTCUT_ACTIONS.SWITCH_TAB_2]: switchTab2,
      [SHORTCUT_ACTIONS.SWITCH_TAB_3]: switchTab3,
      [SHORTCUT_ACTIONS.REFRESH_OUTLINE]: refreshOutline,
      [SHORTCUT_ACTIONS.TOGGLE_OUTLINE_EXPAND]: toggleOutlineExpand,
      [SHORTCUT_ACTIONS.EXPAND_LEVEL_1]: () => expandToLevel(1),
      [SHORTCUT_ACTIONS.EXPAND_LEVEL_2]: () => expandToLevel(2),
      [SHORTCUT_ACTIONS.EXPAND_LEVEL_3]: () => expandToLevel(3),
      [SHORTCUT_ACTIONS.EXPAND_LEVEL_4]: () => expandToLevel(4),
      [SHORTCUT_ACTIONS.EXPAND_LEVEL_5]: () => expandToLevel(5),
      [SHORTCUT_ACTIONS.EXPAND_LEVEL_6]: () => expandToLevel(6),
      [SHORTCUT_ACTIONS.TOGGLE_USER_QUERIES]: toggleUserQueries,
      [SHORTCUT_ACTIONS.TOGGLE_BOOKMARKS]: toggleBookmarks,
      [SHORTCUT_ACTIONS.ONLY_USER_QUERIES]: onlyUserQueries,
      [SHORTCUT_ACTIONS.PREV_HEADING]: prevHeading,
      [SHORTCUT_ACTIONS.NEXT_HEADING]: nextHeading,
      [SHORTCUT_ACTIONS.LOCATE_OUTLINE]: locateOutline,
      [SHORTCUT_ACTIONS.SEARCH_OUTLINE]: searchOutline,
      [SHORTCUT_ACTIONS.NEW_CONVERSATION]: newConversation,
      [SHORTCUT_ACTIONS.REFRESH_CONVERSATIONS]: conversationsTabVisible
        ? refreshConversations
        : undefined,
      [SHORTCUT_ACTIONS.LOCATE_CONVERSATION]: conversationsTabVisible
        ? locateConversation
        : undefined,
      [SHORTCUT_ACTIONS.PREV_CONVERSATION]: prevConversation,
      [SHORTCUT_ACTIONS.NEXT_CONVERSATION]: nextConversation,
      [SHORTCUT_ACTIONS.EXPORT_CONVERSATION]: exportConversation,
      [SHORTCUT_ACTIONS.COPY_LATEST_REPLY]: copyLatestReply,
      [SHORTCUT_ACTIONS.COPY_LAST_CODE_BLOCK]: copyLastCodeBlock,
      [SHORTCUT_ACTIONS.TOGGLE_SCROLL_LOCK]: toggleScrollLock,
      [SHORTCUT_ACTIONS.TOGGLE_ZEN_MODE]: toggleZenMode,
      [SHORTCUT_ACTIONS.FOCUS_INPUT]: focusInput,
      [SHORTCUT_ACTIONS.OPEN_GLOBAL_SEARCH]: isGlobalSearchEnabled ? openGlobalSearch : undefined,
      [SHORTCUT_ACTIONS.STOP_GENERATION]: stopGeneration,
      [SHORTCUT_ACTIONS.SHOW_SHORTCUTS]: showShortcuts,
      [SHORTCUT_ACTIONS.SHOW_MODEL_SELECTOR]: showModelSelector,

      // 新增处理器
      [SHORTCUT_ACTIONS.OPEN_CLAUDE_SETTINGS]: openClaudeSettings,
      [SHORTCUT_ACTIONS.SWITCH_CLAUDE_KEY]: switchClaudeKey,
      [SHORTCUT_ACTIONS.OPEN_GEMINI_SETTINGS]: openGeminiSettings,
      [SHORTCUT_ACTIONS.OPEN_THEME_SETTINGS]: openThemeSettings,
      [SHORTCUT_ACTIONS.OPEN_MODEL_LOCK_SETTINGS]: openModelLockSettings,
      [SHORTCUT_ACTIONS.TOGGLE_PROMPT_QUEUE]: togglePromptQueue,
    }

    if (adapter?.enforcesCapabilityShortcuts()) {
      const requirements: Partial<Record<ShortcutActionId, SitePackCapability>> = {
        [SHORTCUT_ACTIONS.NEW_CONVERSATION]: "new-chat",
        [SHORTCUT_ACTIONS.REFRESH_CONVERSATIONS]: "conversation-list",
        [SHORTCUT_ACTIONS.LOCATE_CONVERSATION]: "conversation-list",
        [SHORTCUT_ACTIONS.PREV_CONVERSATION]: "conversation-list",
        [SHORTCUT_ACTIONS.NEXT_CONVERSATION]: "conversation-list",
        [SHORTCUT_ACTIONS.EXPORT_CONVERSATION]: "export-basic",
        [SHORTCUT_ACTIONS.COPY_LATEST_REPLY]: "export-basic",
        [SHORTCUT_ACTIONS.COPY_LAST_CODE_BLOCK]: "export-basic",
        [SHORTCUT_ACTIONS.TOGGLE_ZEN_MODE]: "zen",
        [SHORTCUT_ACTIONS.STOP_GENERATION]: "stop-generation",
        [SHORTCUT_ACTIONS.SHOW_MODEL_SELECTOR]: "model-lock",
        [SHORTCUT_ACTIONS.OPEN_MODEL_LOCK_SETTINGS]: "model-lock",
      }
      for (const [action, capability] of Object.entries(requirements)) {
        if (!adapter.hasFeatureCapability(capability)) delete handlers[action as ShortcutActionId]
      }
      if (!adapter.supportsPromptSubmit()) delete handlers[SHORTCUT_ACTIONS.TOGGLE_PROMPT_QUEUE]
      if (adapter.getEnhancementMode() === "minimal")
        delete handlers[SHORTCUT_ACTIONS.TOGGLE_SCROLL_LOCK]
    }

    shortcutManager.registerAll(handlers)
    shortcutManager.startListening()

    return () => {
      shortcutManager.stopListening()
      shortcutManager.clearAll()
    }
  }, [
    disabled,
    shortcutManager,
    adapter,
    scrollToTop,
    scrollToBottom,
    goToAnchor,
    onPanelToggle,
    onThemeToggle,
    togglePanelMode,
    openSettings,
    switchTab1,
    switchTab2,
    switchTab3,
    refreshOutline,
    toggleOutlineExpand,
    expandToLevel,
    toggleUserQueries,
    toggleBookmarks,
    onlyUserQueries,
    prevHeading,
    nextHeading,
    locateOutline,
    searchOutline,
    newConversation,
    refreshConversations,
    locateConversation,
    prevConversation,
    nextConversation,
    exportConversation,
    copyLatestReply,
    copyLastCodeBlock,
    toggleScrollLock,
    toggleZenMode,
    focusInput,
    openGlobalSearch,
    isGlobalSearchEnabled,
    stopGeneration,
    showShortcuts,
    openClaudeSettings,
    showModelSelector,
    switchClaudeKey,
    openGeminiSettings,
    openThemeSettings,
    openModelLockSettings,
    togglePromptQueue,
    visiblePanelTabIds,
  ])

  return shortcutManager
}
