/**
 * Ophel - 扩展 content script 核心启动入口。
 *
 * 由 ui-entry 单入口引入，避免 main / ui-entry 两份 bundle 重复打包。
 */

import {
  getAdapter,
  getEffectiveAdapter,
  getBrokenOriginBinding,
  initAdapterRegistry,
  reapplyBuiltinSiteConfig,
  resetBuiltinSiteConfig,
} from "~adapters"
import type { SiteAdapter } from "~adapters/base"
import { DEFAULT_FOLDERS, SITE_IDS, getDefaultPromptChains, getDefaultPrompts } from "~constants"
import {
  initCoreModules,
  initUrlChangeObserver,
  destroyCoreModules,
  handleClearAllData,
  subscribeModuleUpdates,
  type ModulesContext,
} from "~core/modules-init"
import { startPageUrlChangeBroadcaster } from "~core/page-url-change-broadcaster"
// KaTeX 渲染器与样式经自注册注入 platform.math；本入口承担复制/导出/
// 用户消息公式渲染，必须静态打包（Parcel 动态 import 在 content script
// 中不可靠），在此显式引入完成注册
import "~platform/katex-render"
import "~platform/katex"
import { APP_DISPLAY_NAME } from "~utils/config"
import { INTER_LOCAL_FONT_FACE, getPlatformFontFamily } from "~utils/font"
import { initI18n } from "~utils/i18n"
import { EVENT_PAGE_URL_CHANGE } from "~utils/messaging"
import { useBookmarkStore } from "~stores/bookmarks-store"
import { useClaudeSessionKeysStore } from "~stores/claude-sessionkeys-store"
import { useConversationsStore } from "~stores/conversations-store"
import { useFoldersStore } from "~stores/folders-store"
import { usePromptChainsStore } from "~stores/prompt-chains-store"
import { usePromptsStore } from "~stores/prompts-store"
import { useReadingHistoryStore } from "~stores/reading-history-store"
import {
  claimLegacySiteSettings,
  getSettingsState,
  subscribeSettings,
  useSettingsStore,
} from "~stores/settings-store"
import { useTagsStore } from "~stores/tags-store"
import {
  EVENT_EXTENSION_UPDATE_AVAILABLE,
  MSG_CLEAR_ALL_DATA,
  MSG_EXTENSION_UPDATE_AVAILABLE,
  MSG_OPEN_URL,
  MSG_RESTORE_DATA,
  MSG_RESET_REMOTE_CONFIG_SITE,
  MSG_REAPPLY_REMOTE_CONFIG_SITE,
  MSG_START_NEW_CONVERSATION,
} from "~utils/messaging"
import { showSitePackBindingIssueNotice } from "~utils/binding-issue-notice"

const resetAllStores = () => {
  useSettingsStore.getState().resetSettings()
  usePromptsStore.getState().setPrompts(getDefaultPrompts())
  usePromptChainsStore.getState().setChains(getDefaultPromptChains())
  useFoldersStore.setState({ folders: DEFAULT_FOLDERS })
  useTagsStore.setState({ tags: [] })
  useConversationsStore.setState({
    conversations: {},
    lastUsedFolderId: "inbox",
    initialSyncStates: {},
  })
  useReadingHistoryStore.setState({ history: {}, lastCleanupRun: 0 })
  useBookmarkStore.getState().clearAllBookmarks()
  useClaudeSessionKeysStore.setState({ keys: [], currentKeyId: "" })
}

const OPHEL_EXTENSION_UPDATE_FALLBACK_ID = "ophel-extension-update-fallback"
const PLASMO_RUNTIME_RELOAD_PROMPT_ID = "__plasmo-loading__"
let extensionUpdateFallbackTimer: number | null = null

function getExtensionUpdateCopy(version?: string) {
  const isZh = navigator.language.toLowerCase().startsWith("zh")

  return {
    kicker: isZh ? "插件已更新" : "Extension updated",
    description: version
      ? isZh
        ? `${APP_DISPLAY_NAME} 已更新至 v${version}。刷新当前页面后即可继续使用最新版本。`
        : `${APP_DISPLAY_NAME} has been updated to v${version}. Reload this page to keep using the latest version.`
      : isZh
        ? `${APP_DISPLAY_NAME} 已更新。刷新当前页面后即可继续使用最新版本。`
        : `${APP_DISPLAY_NAME} has been updated. Reload this page to keep using the latest version.`,
    reloadLabel: isZh ? "刷新页面" : "Reload page",
    closeLabel: isZh ? "关闭" : "Close",
  }
}

function suppressPlasmoReloadPrompt(): void {
  const prompt = document.getElementById(PLASMO_RUNTIME_RELOAD_PROMPT_ID) as HTMLElement | null
  if (!prompt) return

  prompt.style.setProperty("display", "none", "important")
  prompt.style.setProperty("visibility", "hidden", "important")
  prompt.setAttribute("aria-hidden", "true")
}

function removeFallbackExtensionUpdateNotice(): void {
  if (extensionUpdateFallbackTimer !== null) {
    window.clearTimeout(extensionUpdateFallbackTimer)
    extensionUpdateFallbackTimer = null
  }

  const existingHost = document.getElementById(OPHEL_EXTENSION_UPDATE_FALLBACK_ID)
  existingHost?.remove()
}

function dispatchExtensionUpdateNotice(version?: string): void {
  if (window.__OPHEL_EXTENSION_UPDATE_DISMISSED__) return

  window.__OPHEL_PENDING_UPDATE_VERSION__ = version || window.__OPHEL_PENDING_UPDATE_VERSION__
  window.__OPHEL_EXTENSION_UPDATE_AVAILABLE__ = true
  window.dispatchEvent(
    new CustomEvent(EVENT_EXTENSION_UPDATE_AVAILABLE, {
      detail: { version: version || window.__OPHEL_PENDING_UPDATE_VERSION__ },
    }),
  )
}

function isExtensionContextInvalidatedMessage(message: string): boolean {
  return /Extension context invalidated/i.test(message)
}

function suppressDefaultReloadPrompt(): void {
  suppressPlasmoReloadPrompt()

  const root = document.body || document.documentElement
  if (!root) return

  const candidates = Array.from(root.querySelectorAll<HTMLElement>("*")).filter((element) => {
    const text = element.textContent?.replace(/\s+/g, " ").trim()
    return Boolean(text) && /Context Invalidated/i.test(text)
  })

  candidates.forEach((candidate) => {
    let current: HTMLElement | null = candidate

    for (let depth = 0; current && depth < 6; depth += 1) {
      const style = window.getComputedStyle(current)
      const rect = current.getBoundingClientRect()
      const isLikelyPrompt =
        (style.position === "fixed" || style.position === "sticky") &&
        rect.width <= 480 &&
        rect.height <= 220 &&
        rect.bottom >= window.innerHeight - 240

      if (isLikelyPrompt) {
        current.style.setProperty("display", "none", "important")
        break
      }

      current = current.parentElement
    }
  })
}

function startSuppressingDefaultReloadPrompt(): void {
  suppressDefaultReloadPrompt()

  window.__ophelExtensionUpdatePromptObserver?.disconnect()

  const observer = new MutationObserver(() => {
    suppressDefaultReloadPrompt()
  })

  observer.observe(document.documentElement, {
    childList: true,
    subtree: true,
  })

  window.__ophelExtensionUpdatePromptObserver = observer

  window.setTimeout(() => {
    if (window.__ophelExtensionUpdatePromptObserver === observer) {
      observer.disconnect()
      window.__ophelExtensionUpdatePromptObserver = null
    }
  }, 12000)
}

function renderFallbackExtensionUpdateNotice(version?: string): void {
  const copy = getExtensionUpdateCopy(version || window.__OPHEL_PENDING_UPDATE_VERSION__)
  removeFallbackExtensionUpdateNotice()

  const host = document.createElement("div")
  host.id = OPHEL_EXTENSION_UPDATE_FALLBACK_ID
  host.style.cssText = [
    "position: fixed",
    "right: 24px",
    "bottom: 24px",
    "z-index: 2147483647",
    "pointer-events: auto",
  ].join(";")

  const shadowRoot = host.attachShadow({ mode: "open" })
  shadowRoot.innerHTML = `
    <style>
      ${INTER_LOCAL_FONT_FACE}
      :host {
        all: initial;
      }
      .ophel-update-card {
        width: min(380px, calc(100vw - 32px));
        border-radius: 20px;
        border: 1px solid rgba(148, 163, 184, 0.2);
        background: rgba(255, 255, 255, 0.85);
        backdrop-filter: blur(24px) saturate(180%);
        -webkit-backdrop-filter: blur(24px) saturate(180%);
        box-shadow: 0 24px 48px -12px rgba(0, 0, 0, 0.15), 0 0 0 1.5px inset rgba(255, 255, 255, 0.5);
        color: #111827;
        font-family: ${getPlatformFontFamily()};
        padding: 20px 24px;
        position: relative;
        overflow: hidden;
        animation: ophel-update-notice-enter 0.4s cubic-bezier(0.16, 1, 0.3, 1);
      }
      .ophel-update-card::before {
        content: "";
        position: absolute;
        top: 0; left: 0; width: 100%; height: 100%;
        background: radial-gradient(circle at top right, rgba(37, 99, 235, 0.15), transparent 50%),
                    radial-gradient(circle at bottom left, rgba(168, 85, 247, 0.08), transparent 40%);
        pointer-events: none;
        z-index: -1;
      }
      .ophel-update-kicker {
        display: flex;
        align-items: center;
        gap: 6px;
        color: #2563eb;
        font-size: 13px;
        font-weight: 700;
        letter-spacing: 0.02em;
        margin-bottom: 8px;
      }
      .ophel-update-icon {
        width: 16px;
        height: 16px;
        color: #2563eb;
        animation: ophel-update-icon-pulse 2s infinite ease-in-out;
      }
      @keyframes ophel-update-icon-pulse {
        0%, 100% { transform: scale(1) rotate(0deg); opacity: 1; }
        50% { transform: scale(1.1) rotate(5deg); opacity: 0.8; }
      }
      .ophel-update-message {
        color: #374151;
        font-size: 14px;
        line-height: 1.6;
        margin: 0 0 18px;
        padding-right: 28px;
      }
      .ophel-update-actions {
        display: flex;
        justify-content: flex-end;
      }
      .ophel-update-button {
        appearance: none;
        border: none;
        border-radius: 12px;
        background: #2563eb;
        box-shadow: 0 8px 20px -6px rgba(37, 99, 235, 0.6);
        color: #ffffff;
        cursor: pointer;
        font-size: 13px;
        font-weight: 600;
        padding: 10px 18px;
        transition: all 0.2s cubic-bezier(0.16, 1, 0.3, 1);
        position: relative;
        overflow: hidden;
      }
      .ophel-update-button::after {
        content: '';
        position: absolute;
        top: 0; left: 0; width: 100%; height: 100%;
        background: linear-gradient(rgba(255,255,255,0.1), transparent);
        opacity: 0;
        transition: opacity 0.2s;
      }
      .ophel-update-button:hover {
        transform: translateY(-2px) scale(1.02);
        box-shadow: 0 12px 28px -6px rgba(37, 99, 235, 0.8);
      }
      .ophel-update-button:hover::after {
        opacity: 1;
      }
      .ophel-update-close {
        position: absolute;
        top: 16px;
        right: 16px;
        appearance: none;
        border: none;
        outline: none;
        background: rgba(107, 114, 128, 0.1);
        color: #6b7280;
        cursor: pointer;
        width: 28px;
        height: 28px;
        border-radius: 50%;
        display: flex;
        align-items: center;
        justify-content: center;
        font-size: 18px;
        line-height: 1;
        padding: 0;
        transition: all 0.2s;
      }
      .ophel-update-close:hover {
        background: rgba(107, 114, 128, 0.2);
        color: #111827;
        transform: rotate(90deg);
      }
      @keyframes ophel-update-notice-enter {
        0% { opacity: 0; transform: translateY(20px) scale(0.95); }
        100% { opacity: 1; transform: translateY(0) scale(1); }
      }
    </style>
    <section class="ophel-update-card" role="status" aria-live="polite">
      <button class="ophel-update-close" type="button" aria-label="${copy.closeLabel}">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
          <path d="M18 6 6 18"/><path d="m6 6 12 12"/>
        </svg>
      </button>
      <div class="ophel-update-kicker">
        <svg class="ophel-update-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
          <path d="m12 3-1.912 5.813a2 2 0 0 1-1.275 1.275L3 12l5.813 1.912a2 2 0 0 1 1.275 1.275L12 21l1.912-5.813a2 2 0 0 1 1.275-1.275L21 12l-5.813-1.912a2 2 0 0 1-1.275-1.275L12 3Z"/>
        </svg>
        ${copy.kicker}
      </div>
      <p class="ophel-update-message">${copy.description.replace(/</g, "&lt;").replace(/>/g, "&gt;")}</p>
      <div class="ophel-update-actions">
        <button class="ophel-update-button" type="button">${copy.reloadLabel}</button>
      </div>
    </section>
  `

  shadowRoot
    .querySelector<HTMLButtonElement>(".ophel-update-button")
    ?.addEventListener("click", () => {
      window.location.reload()
    })

  shadowRoot
    .querySelector<HTMLButtonElement>(".ophel-update-close")
    ?.addEventListener("click", () => {
      window.__OPHEL_EXTENSION_UPDATE_DISMISSED__ = true
      window.__OPHEL_EXTENSION_UPDATE_AVAILABLE__ = false
      removeFallbackExtensionUpdateNotice()
    })
  ;(document.body || document.documentElement).appendChild(host)
}

function scheduleFallbackExtensionUpdateNotice(version?: string): void {
  if (window.__OPHEL_EXTENSION_UPDATE_DISMISSED__) return

  removeFallbackExtensionUpdateNotice()

  extensionUpdateFallbackTimer = window.setTimeout(() => {
    extensionUpdateFallbackTimer = null

    const hasPrimaryNotice =
      window.__OPHEL_EXTENSION_UPDATE_NOTICE_ACTIVE__ ||
      Boolean(document.querySelector(".gh-update-notice"))

    if (hasPrimaryNotice || document.getElementById(OPHEL_EXTENSION_UPDATE_FALLBACK_ID)) {
      return
    }

    renderFallbackExtensionUpdateNotice(version)
  }, 600)
}

function handleExtensionContextInvalidated(message: string): void {
  if (!isExtensionContextInvalidatedMessage(message)) return

  dispatchExtensionUpdateNotice()
  startSuppressingDefaultReloadPrompt()
  scheduleFallbackExtensionUpdateNotice()
}

if (!window.__ophelExtensionUpdateGuardsInstalled) {
  window.__ophelExtensionUpdateGuardsInstalled = true

  suppressPlasmoReloadPrompt()

  // Plasmo 热重载提示 #__plasmo-loading__ 挂载在顶层节点下；仅观察 html/body 直接子节点，
  // 避免在 document.documentElement 永久开启 subtree: true 导致页面每次流式 DOM 变更都被唤醒。
  const observeTopLevelPrompt = () => {
    const promptObserver = new MutationObserver(() => {
      suppressPlasmoReloadPrompt()
    })
    promptObserver.observe(document.documentElement, {
      childList: true,
      subtree: false,
    })
    if (document.body) {
      promptObserver.observe(document.body, {
        childList: true,
        subtree: false,
      })
    } else {
      window.addEventListener(
        "DOMContentLoaded",
        () => {
          if (document.body) {
            promptObserver.observe(document.body, {
              childList: true,
              subtree: false,
            })
          }
          suppressPlasmoReloadPrompt()
        },
        { once: true },
      )
    }
  }
  observeTopLevelPrompt()

  window.addEventListener(
    "error",
    (event) => {
      const message =
        event.error instanceof Error
          ? event.error.message
          : typeof event.message === "string"
            ? event.message
            : ""

      if (!isExtensionContextInvalidatedMessage(message)) return

      handleExtensionContextInvalidated(message)
      event.preventDefault()
      event.stopImmediatePropagation()
    },
    true,
  )

  window.addEventListener(
    "unhandledrejection",
    (event) => {
      const reason = event.reason
      const message =
        reason instanceof Error
          ? reason.message
          : typeof reason === "string"
            ? reason
            : String(reason ?? "")

      if (!isExtensionContextInvalidatedMessage(message)) return

      handleExtensionContextInvalidated(message)
      event.preventDefault()
      event.stopImmediatePropagation()
    },
    true,
  )
}

if (!window.__ophelExtensionUpdateMessageListenerInstalled && typeof chrome !== "undefined") {
  window.__ophelExtensionUpdateMessageListenerInstalled = true

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type !== MSG_EXTENSION_UPDATE_AVAILABLE) {
      return false
    }

    dispatchExtensionUpdateNotice(message.version)
    startSuppressingDefaultReloadPrompt()
    sendResponse({ success: true })
    return true
  })
}

let activeAdapterInstance: SiteAdapter | null = null
let pendingAdapterInstance: SiteAdapter | null = null
let activeModulesCleanup: (() => void) | null = null
let initGeneration = 0
let bindingIssueNoticeShown = false
let messageListenerRegistered = false

function teardownActiveModules() {
  activeModulesCleanup?.()
  activeModulesCleanup = null
  activeAdapterInstance = null
  initGeneration++
  // 订阅解除后再统一停掉旧适配器创建的全部模块实例，
  // 否则 initCoreModules 重新 new 时旧实例的监听器会持续累积
  destroyCoreModules()
}

function registerBackgroundMessageListener() {
  if (messageListenerRegistered) return
  messageListenerRegistered = true

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message.type === MSG_CLEAR_ALL_DATA) {
      handleClearAllData()
      resetAllStores()
      sendResponse({ success: true })
      return true
    }

    if (message.type === MSG_RESTORE_DATA) {
      window.location.reload()
      sendResponse({ success: true })
      return true
    }

    if (message.type === MSG_RESET_REMOTE_CONFIG_SITE) {
      const reset = resetBuiltinSiteConfig(message.siteId)
      sendResponse({
        success: reset,
        ...(reset ? {} : { error: `No configurable built-in adapter for ${message.siteId}` }),
      })
      return true
    }

    if (message.type === MSG_REAPPLY_REMOTE_CONFIG_SITE) {
      ;(async () => {
        const reapplied = await reapplyBuiltinSiteConfig(message.siteId)
        sendResponse({
          success: reapplied,
          ...(reapplied ? {} : { error: `No configurable built-in adapter for ${message.siteId}` }),
        })
      })()
      return true
    }

    // 必须使用实际运行的适配器实例：getAdapter() 会绕过站点停用状态，
    // 也无法把消息派发给接管该站点的社区 SitePack
    const adapter = activeAdapterInstance

    if (message.type === "CHECK_IS_GENERATING") {
      const isGenerating = adapter?.isGenerating?.() ?? false
      sendResponse({ isGenerating })
      return true
    }

    if (message.type === MSG_START_NEW_CONVERSATION) {
      if (!adapter) {
        sendResponse({ success: false, error: "No active adapter" })
        return true
      }
      try {
        const success = adapter.startNewConversation()
        sendResponse({ success })
      } catch (err) {
        console.error("[Ophel] startNewConversation failed:", err)
        sendResponse({ success: false, error: (err as Error).message })
      }
      return true
    }

    if (message.type === "GET_MODEL_LIST") {
      if (
        adapter?.getSiteId() === SITE_IDS.AISTUDIO &&
        typeof (adapter as any).getModelList === "function"
      ) {
        ;(async () => {
          try {
            const models = await (adapter as any).getModelList()
            sendResponse({ success: true, models })
          } catch (err) {
            console.error("[Ophel] getModelList failed:", err)
            sendResponse({ success: false, error: (err as Error).message })
          }
        })()
        return true
      }

      sendResponse({ success: false, error: "NOT_AISTUDIO" })
      return true
    }

    return false
  })
}

const waitForSettingsHydration = (): Promise<void> =>
  new Promise<void>((resolve) => {
    if (useSettingsStore.getState()._hasHydrated) {
      resolve()
      return
    }
    const unsub = useSettingsStore.subscribe((state) => {
      if (state._hasHydrated) {
        unsub()
        resolve()
      }
    })
  })

function initializeOphel() {
  const matchedAdapter = getAdapter()

  if (matchedAdapter) {
    // 只按 pending 防抖：这里不能用原始匹配结果与 activeAdapterInstance 判等，
    // 否则内置适配器运行中被停用并由 SitePack 接管时会被误判为"已初始化"而提前返回，
    // 造成旧模块未销毁、新模块未初始化的死锁
    if (pendingAdapterInstance === matchedAdapter) return

    pendingAdapterInstance = matchedAdapter
    ;(async () => {
      try {
        // 等待 Zustand hydration 完成后再判断站点停用状态
        await waitForSettingsHydration()

        // 等待期间适配器可能已被更新的调用取代（SPA 导航）
        if (pendingAdapterInstance !== matchedAdapter) return

        // 内置适配器被停用时跳过，允许已安装的 SitePack 接管同站点；
        // 无接管适配器则完全停用
        const adapter = getEffectiveAdapter(getSettingsState().disabledSites)
        if (!adapter) {
          teardownActiveModules()
          return
        }
        // 有效适配器未变化（例如同站点 SPA 导航）时不重复初始化
        if (activeAdapterInstance === adapter) return

        // 适配器切换（含 A→B 直接切换）时先销毁旧模块，避免订阅与观察者残留
        teardownActiveModules()
        activeAdapterInstance = adapter
        const generation = initGeneration

        console.debug(`[Ophel] Loaded ${adapter.getName()} adapter on:`, window.location.hostname)

        // 初始化适配器
        adapter.afterPropertiesSet({})

        const siteId = adapter.getSiteId()
        if (adapter.canClaimLegacySiteData()) {
          claimLegacySiteSettings(siteId, adapter.getSiteSettingsKey())
        }
        const settings = getSettingsState()

        // 创建模块上下文
        const ctx: ModulesContext = {
          adapter,
          settings,
          siteId,
          isStale: () => generation !== initGeneration || activeAdapterInstance !== adapter,
        }

        // 初始化所有核心模块
        await initCoreModules(ctx)

        // 订阅设置变化
        const unsubscribeModuleUpdates = subscribeModuleUpdates(ctx)

        // 初始化 URL 变化监听
        const cleanupUrlChangeObserver = initUrlChangeObserver(ctx)

        const cleanup = () => {
          unsubscribeModuleUpdates()
          cleanupUrlChangeObserver()
        }

        // 异步窗口内适配器可能已切换或被清空；过期初始化结果立即销毁，避免泄漏
        if (generation !== initGeneration || activeAdapterInstance !== adapter) {
          cleanup()
          return
        }
        activeModulesCleanup = cleanup
      } finally {
        if (pendingAdapterInstance === matchedAdapter) {
          pendingAdapterInstance = null
        }
      }
    })()
  } else {
    pendingAdapterInstance = null
    teardownActiveModules()

    // 绑定异常提示每次页面加载只展示一次，避免 SPA 导航反复弹出
    if (!bindingIssueNoticeShown) {
      const brokenBinding = getBrokenOriginBinding()
      if (brokenBinding) {
        bindingIssueNoticeShown = true
        showSitePackBindingIssueNotice({
          packId: brokenBinding.packId,
          onOpenSettings: () => {
            const url = chrome.runtime.getURL("tabs/options.html?page=sitePacks")
            void chrome.runtime.sendMessage({ type: MSG_OPEN_URL, url }).catch((error: unknown) => {
              console.warn("[Ophel] Failed to open Site Packs settings:", error)
            })
          },
        })
      }
    }
  }
}

async function bootstrapOphel() {
  // 语言资源需先于核心模块就绪：会话管理器依赖全语言「未命名会话」
  // 词表做标题识别，store 播种/归一也依赖本地化文案
  await initI18n()
  await initAdapterRegistry()
  registerBackgroundMessageListener()
  initializeOphel()

  // 内置站点停用状态即时生效：停用 → 回收全部核心模块；重新启用 → 重新初始化
  subscribeSettings((newSettings) => {
    if (!getAdapter()) return
    const effectiveAdapter = getEffectiveAdapter(newSettings.disabledSites)
    if (!effectiveAdapter) {
      // 无有效适配器（内置已停用且无 SitePack 接管）：回收全部核心模块
      if (activeAdapterInstance) teardownActiveModules()
      return
    }
    if (effectiveAdapter !== activeAdapterInstance && !pendingAdapterInstance) {
      initializeOphel()
    }
  })

  // 启动页面级 URL 广播，监听 SPA 路由变化
  const stopBroadcaster = startPageUrlChangeBroadcaster()
  window.addEventListener(EVENT_PAGE_URL_CHANGE, () => {
    initializeOphel()
  })
  // 页面卸载时释放广播器引用计数，避免引用计数单例泄漏。
  // 用 pagehide 替代 unload：部分站点通过 Permissions-Policy 禁用 unload；
  // persisted 表示页面进入 bfcache，JS 上下文仍存活，不清理
  window.addEventListener(
    "pagehide",
    (event) => {
      if (event.persisted) return
      stopBroadcaster()
    },
    { once: true },
  )
}

void bootstrapOphel().catch((error) => {
  console.error("[Ophel] Failed to initialize adapter registry:", error)
})
