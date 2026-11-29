import React from "react"
import ReactDOM from "react-dom/client"

import type { SiteAdapter } from "~adapters/base"
import { SYNC_TARGET_HINT_STORAGE_KEY } from "~constants/storage-keys"
import { BACKUP_EXCLUDED_STORAGE_KEYS, BACKUP_USER_DATA_STORAGE_KEYS } from "~core/backup-codec"
import { startPageUrlChangeBroadcaster } from "~core/page-url-change-broadcaster"
import {
  handleUserscriptRemoteStorageChange,
  isStorageResetInProgress,
  registerStorageResetListener,
} from "~core/storage-lifecycle"
import { applyOphelPlatformFontClass } from "~utils/font"
import { GUIDANCE_IDS, guidanceStorageKey } from "~utils/guidance"
import { matchesHiddenPath } from "~utils/hidden-paths"
import { EVENT_PAGE_URL_CHANGE } from "~utils/messaging"
import { CLEAR_ALL_FLAG_KEY, RESTORE_FLAG_KEY } from "~utils/storage"

import { USERSCRIPT_RESOURCE_DEFINITIONS } from "./resource-manifest"
import { ensureUserscriptHostStyles } from "./text-resources"
import { injectGeminiCanvasCodeBridge } from "./gemini-canvas-inject"
import { getInitialUserscriptLanguage, primeUserscriptLocales, subscribeI18nChanges } from "./i18n"
import { injectScrollLock } from "./scroll-lock-inject"
import { injectKeyboardGuard } from "./keyboard-guard-inject"
import { injectYuanbaoMonacoWrap } from "./yuanbao-monaco-wrap-inject"
import { injectChatGptCmBatchMount } from "./chatgpt-cm-mount-inject"

const USERSCRIPT_OBJECT_URLS = new Set<string>()

type ChromeStorageAreaPolyfill = {
  get: (keys: string | string[] | null, callback: (items: Record<string, unknown>) => void) => void
  set: (items: Record<string, unknown>, callback?: () => void) => void
  remove: (keys: string | string[], callback?: () => void) => void
  clear: (callback?: () => void) => void
}

type ChromeEventPolyfill = {
  addListener: () => void
  removeListener: () => void
}

type ChromePolyfill = {
  storage?: {
    local: ChromeStorageAreaPolyfill
    sync: ChromeStorageAreaPolyfill
    onChanged?: ChromeEventPolyfill
  }
  runtime?: {
    getManifest: () => { version: string }
    getURL: (path: string) => string
    sendMessage: () => Promise<Record<string, unknown>>
    onMessage?: ChromeEventPolyfill
  }
}

const userscriptWindow = window as unknown as { chrome?: ChromePolyfill }

const USERSCRIPT_AUDIO_RESOURCE_NAMES = new Set<string>(
  Object.values(USERSCRIPT_RESOURCE_DEFINITIONS)
    .filter(({ fileName }) => /\.(mp3|ogg)$/i.test(fileName))
    .map(({ metaName }) => metaName),
)

const USERSCRIPT_RESOURCE_MIME_TYPES = Object.fromEntries(
  Object.values(USERSCRIPT_RESOURCE_DEFINITIONS).map(({ metaName, fileName }) => {
    const extension = fileName.split(".").pop()?.toLowerCase()
    const mimeType =
      extension === "css"
        ? "text/css"
        : extension === "png"
          ? "image/png"
          : extension === "jpg" || extension === "jpeg"
            ? "image/jpeg"
            : extension === "mp3"
              ? "audio/mpeg"
              : extension === "ogg"
                ? "audio/ogg"
                : "application/octet-stream"

    return [metaName, mimeType]
  }),
)

function decodeBase64ToBytes(base64Data: string): Uint8Array {
  const binary = atob(base64Data)
  const bytes = new Uint8Array(binary.length)

  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index)
  }

  return bytes
}

function normalizeUserscriptResourceUrl(resourceName: string, resourceUrl: string): string {
  if (!resourceUrl.startsWith("data:") || !USERSCRIPT_AUDIO_RESOURCE_NAMES.has(resourceName)) {
    return resourceUrl
  }

  try {
    const separatorIndex = resourceUrl.indexOf(",")
    if (separatorIndex === -1) {
      return resourceUrl
    }

    const metadata = resourceUrl.slice(5, separatorIndex)
    const payload = resourceUrl.slice(separatorIndex + 1)
    const metadataSegments = metadata.split(";").filter(Boolean)
    const rawMimeType = metadataSegments[0] || ""
    const mimeType =
      USERSCRIPT_RESOURCE_MIME_TYPES[resourceName as keyof typeof USERSCRIPT_RESOURCE_MIME_TYPES] ||
      rawMimeType ||
      "application/octet-stream"
    const bytes = metadataSegments.includes("base64")
      ? decodeBase64ToBytes(payload)
      : new TextEncoder().encode(decodeURIComponent(payload))
    const blobUrl = URL.createObjectURL(new Blob([bytes], { type: mimeType }))

    USERSCRIPT_OBJECT_URLS.add(blobUrl)
    return blobUrl
  } catch (error) {
    console.warn(`[Ophel] Failed to normalize userscript resource URL: ${resourceName}`, error)
    return resourceUrl
  }
}

function cleanupUserscriptObjectUrls(): void {
  for (const objectUrl of USERSCRIPT_OBJECT_URLS) {
    URL.revokeObjectURL(objectUrl)
  }

  USERSCRIPT_OBJECT_URLS.clear()
}

function getUserscriptResourceText(resourceName: string): string {
  try {
    return GM_getResourceText(resourceName)
  } catch (error) {
    console.warn(`[Ophel] Failed to load userscript text resource: ${resourceName}`, error)
    return ""
  }
}

function getUserscriptResourceUrl(resourceName: string): string | undefined {
  try {
    const resourceUrl = GM_getResourceURL(resourceName)
    return resourceUrl ? normalizeUserscriptResourceUrl(resourceName, resourceUrl) : undefined
  } catch (error) {
    console.warn(`[Ophel] Failed to load userscript URL resource: ${resourceName}`, error)
    return undefined
  }
}

const userscriptStyleText = getUserscriptResourceText(
  USERSCRIPT_RESOURCE_DEFINITIONS.styles.metaName,
)

window.__OPHEL_MARKDOWN_PREVIEW_STYLES__ = getUserscriptResourceText(
  USERSCRIPT_RESOURCE_DEFINITIONS.markdownPreviewStyles.metaName,
)
window.__OPHEL_USER_QUERY_MARKDOWN_STYLES__ = getUserscriptResourceText(
  USERSCRIPT_RESOURCE_DEFINITIONS.userQueryMarkdownStyles.metaName,
)
try {
  const siteIconsText = getUserscriptResourceText(
    USERSCRIPT_RESOURCE_DEFINITIONS.siteIcons.metaName,
  )
  window.__OPHEL_SITE_ICONS__ = siteIconsText ? JSON.parse(siteIconsText) : {}
} catch (error) {
  console.warn("[Ophel] Failed to load userscript site icons", error)
  window.__OPHEL_SITE_ICONS__ = {}
}

const notificationSoundUrls = {
  default: getUserscriptResourceUrl(USERSCRIPT_RESOURCE_DEFINITIONS.notificationDefault.metaName),
  softChime: getUserscriptResourceUrl(
    USERSCRIPT_RESOURCE_DEFINITIONS.notificationSoftChime.metaName,
  ),
  glassPing: getUserscriptResourceUrl(
    USERSCRIPT_RESOURCE_DEFINITIONS.notificationGlassPing.metaName,
  ),
  brightAlert: getUserscriptResourceUrl(
    USERSCRIPT_RESOURCE_DEFINITIONS.notificationBrightAlert.metaName,
  ),
}

window.__OPHEL_NOTIFICATION_SOUND_URLS__ = Object.fromEntries(
  Object.entries(notificationSoundUrls).filter(
    ([, url]) => typeof url === "string" && url.length > 0,
  ),
)

window.__OPHEL_USERSCRIPT_ASSET_URLS__ = {
  icon: getUserscriptResourceUrl(USERSCRIPT_RESOURCE_DEFINITIONS.icon.metaName) || "",
  watermarkBg48:
    getUserscriptResourceUrl(USERSCRIPT_RESOURCE_DEFINITIONS.watermarkBg48.metaName) || "",
  watermarkBg96:
    getUserscriptResourceUrl(USERSCRIPT_RESOURCE_DEFINITIONS.watermarkBg96.metaName) || "",
  assistantMermaidRunner:
    getUserscriptResourceUrl(USERSCRIPT_RESOURCE_DEFINITIONS.assistantMermaidRunner.metaName) || "",
  assistantMermaidVendor:
    getUserscriptResourceUrl(USERSCRIPT_RESOURCE_DEFINITIONS.assistantMermaidVendor.metaName) || "",
  wechatPay: getUserscriptResourceUrl(USERSCRIPT_RESOURCE_DEFINITIONS.wechatPay.metaName) || "",
  alipay: getUserscriptResourceUrl(USERSCRIPT_RESOURCE_DEFINITIONS.alipay.metaName) || "",
}

primeUserscriptLocales(getInitialUserscriptLanguage())

/**
 * Ophel - Userscript Entry Point
 *
 * 油猴脚本入口文件
 * 浏览器扩展的核心组件，使用油猴 API 替代 chrome.* API
 */

// ========== 全局 Chrome API Polyfill ==========
// 必须在其他模块导入之前执行，为使用 chrome.storage.local 的代码提供兼容层
declare function GM_getValue<T>(key: string, defaultValue?: T): T
declare function GM_setValue(key: string, value: unknown): void
declare function GM_deleteValue(key: string): void
declare function GM_addValueChangeListener(
  key: string,
  callback: (name: string, oldValue: unknown, newValue: unknown, remote: boolean) => void,
): string | number
declare function GM_removeValueChangeListener(listenerId: string | number): void

if (typeof chrome === "undefined" || !chrome.storage) {
  // 创建 chrome.storage.local polyfill
  // 定义所有已知的 storage keys（用于 get(null) 时获取全部数据）
  const KNOWN_STORAGE_KEYS = Array.from(
    new Set([
      ...BACKUP_USER_DATA_STORAGE_KEYS,
      // 引导状态键从规则表派生，新增引导自动纳入 get(null) 与 clear-all
      ...GUIDANCE_IDS.map(guidanceStorageKey),
      "ophel:global-search-shortcut-nudge:v1",
      "ophel:releaseNotesState",
      SYNC_TARGET_HINT_STORAGE_KEY,
      "ophel:clearAllFlag",
      "ophel:restoreFlag",
    ]),
  )
  const CLEARABLE_STORAGE_KEYS = Array.from(
    new Set([...KNOWN_STORAGE_KEYS, ...BACKUP_EXCLUDED_STORAGE_KEYS]),
  )

  userscriptWindow.chrome = {
    storage: {
      local: {
        get: (
          keys: string | string[] | null,
          callback: (items: Record<string, unknown>) => void,
        ) => {
          if (keys === null) {
            // 获取所有数据 - 遍历已知的 keys
            const result: Record<string, unknown> = {}
            for (const key of KNOWN_STORAGE_KEYS) {
              const value = GM_getValue(key)
              if (value !== undefined && value !== null) {
                result[key] = value
              }
            }
            callback(result)
          } else if (typeof keys === "string") {
            const value = GM_getValue(keys)
            callback({ [keys]: value })
          } else {
            const result: Record<string, unknown> = {}
            for (const key of keys) {
              result[key] = GM_getValue(key)
            }
            callback(result)
          }
        },
        set: (items: Record<string, unknown>, callback?: () => void) => {
          for (const [key, value] of Object.entries(items)) {
            GM_setValue(key, value)
          }
          callback?.()
        },
        remove: (keys: string | string[], callback?: () => void) => {
          const keyArray = typeof keys === "string" ? [keys] : keys
          for (const key of keyArray) {
            GM_deleteValue(key)
          }
          callback?.()
        },
        clear: (callback?: () => void) => {
          // remote-state 不参与 get(null) 备份，但清除全部数据时仍需删除。
          for (const key of CLEARABLE_STORAGE_KEYS) {
            GM_deleteValue(key)
          }
          callback?.()
        },
      },
      // sync 在油猴脚本中与 local 共用相同实现
      sync: {
        get: (
          keys: string | string[] | null,
          callback: (items: Record<string, unknown>) => void,
        ) => {
          if (keys === null) {
            const result: Record<string, unknown> = {}
            for (const key of KNOWN_STORAGE_KEYS) {
              const value = GM_getValue(key)
              if (value !== undefined && value !== null) {
                result[key] = value
              }
            }
            callback(result)
          } else if (typeof keys === "string") {
            const value = GM_getValue(keys)
            callback({ [keys]: value })
          } else {
            const result: Record<string, unknown> = {}
            for (const key of keys) {
              result[key] = GM_getValue(key)
            }
            callback(result)
          }
        },
        set: (items: Record<string, unknown>, callback?: () => void) => {
          for (const [key, value] of Object.entries(items)) {
            GM_setValue(key, value)
          }
          callback?.()
        },
        remove: (keys: string | string[], callback?: () => void) => {
          const keyArray = typeof keys === "string" ? [keys] : keys
          for (const key of keyArray) {
            GM_deleteValue(key)
          }
          callback?.()
        },
        clear: (callback?: () => void) => {
          for (const key of CLEARABLE_STORAGE_KEYS) {
            GM_deleteValue(key)
          }
          callback?.()
        },
      },
      onChanged: {
        addListener: () => {
          // 不支持 onChanged，但不能报错，静默忽略
        },
        removeListener: () => {},
      },
    },
    runtime: {
      getManifest: () => ({ version: "1.0.0" }),
      getURL: (path: string) => path,
      sendMessage: () => Promise.resolve({}),
    },
  }
}

const chromeStorage = userscriptWindow.chrome?.storage
if (chromeStorage && !chromeStorage.onChanged) {
  chromeStorage.onChanged = {
    addListener: () => {},
    removeListener: () => {},
  }
}

const chromeRuntime = userscriptWindow.chrome?.runtime
if (chromeRuntime && !chromeRuntime.onMessage) {
  chromeRuntime.onMessage = {
    addListener: () => {},
    removeListener: () => {},
  }
}

// ========== 早期白名单检查（仅 userscript） ==========
// 虽然 @match 设为 http(s)://*/*（技术原因，油猴无法动态添加 match，
// 且必须覆盖 http 以支持自托管 http 站点的 SitePack 绑定），
// 但只在白名单站点（内置 15 个站点 + 已安装 SitePack + 自定义绑定）上初始化。
// 非白名单站点在此处早期退出，性能影响极小（<1ms）。
// 注意：不要用顶层 throw 退出——每个非白名单页面都会在控制台留下一条
// 未捕获错误噪音。用条件分支跳过所有后续副作用。
const { shouldInitializeOnCurrentSite } = await import("./whitelist-check")
const shouldRun = await shouldInitializeOnCurrentSite()
if (!shouldRun) {
  console.debug(
    "[Ophel] Current site is not in whitelist (built-in sites, installed SitePacks, or custom bindings). Skipping initialization.",
  )
} else if (window.top !== window.self) {
  // 防止在 iframe 中执行（@noframes 之外的兜底防御）
  console.debug("[Ophel] Running in iframe, skipping initialization")
} else if (window.ophelUserscriptInitialized) {
  // 防止重复初始化
  console.debug("[Ophel] Already initialized, skipping")
} else {
  window.ophelUserscriptInitialized = true

  // 注入滚动锁定 API 劫持到页面主世界
  // 等效于浏览器扩展中的 scroll-lock-main.ts (MAIN World content script)
  // 必须在 document-start 时同步执行，在页面代码加载前劫持滚动 API
  // 否则 ChatGPT 等平台可能缓存原始 API 引用，导致位置锁被绕过
  injectScrollLock()
  // 键盘屏障同理：必须先于站点脚本劫持 addEventListener（等效 keyboard-guard-main.ts）
  injectKeyboardGuard()
  injectGeminiCanvasCodeBridge()
  injectYuanbaoMonacoWrap()
  injectChatGptCmBatchMount()

  // 启动：document-start 时 DOM 未就绪，需等待
  // injectScrollLock() 已在上方同步执行，后续初始化延迟到 DOM 就绪
  startWhenReady()
}

/**
 * 初始化油猴脚本
 * document-start 时 DOM 尚未就绪，需等待 document.readyState 变化
 */
async function init() {
  const { startUserscriptWebDAVBackup } = await import("./webdav")
  startUserscriptWebDAVBackup()
  void import("./remote-config")
    .then(({ checkUserscriptRemoteConfigOnStartup }) => checkUserscriptRemoteConfigOnStartup())
    .then((result) => {
      if (result?.status === "failed") {
        console.debug("[Ophel] Remote config check failed:", result.error)
      }
    })
    .catch((error) => {
      console.warn("[Ophel] Failed to start remote config check:", error)
    })

  const [
    { getAdapter, getEffectiveAdapter, getBrokenOriginBinding, initAdapterRegistry },
    { App },
    { initNetworkMonitor },
    { initGeminiTitleGuard },
    { showSitePackBindingIssueNotice },
    { publishAdaptersVendorBridge },
  ] = await Promise.all([
    import("~adapters"),
    import("~components/App"),
    import("~core/network-monitor"),
    import("~core/gemini-title-guard"),
    import("~utils/binding-issue-notice"),
    import("./publish-vendor-bridge"),
  ])

  // 向 @require 引入的 adapters vendor 发布有状态模块单例，
  // 必须先于适配器注册与任何适配器方法调用。
  publishAdaptersVendorBridge()
  await initAdapterRegistry()
  initGeminiTitleGuard()
  ensureUserscriptHostStyles()

  let mountObserver: MutationObserver | null = null
  let mountInterval: number | null = null

  const cleanupMountWatchers = () => {
    mountObserver?.disconnect()
    mountObserver = null
    if (mountInterval !== null) {
      window.clearInterval(mountInterval)
      mountInterval = null
    }
  }

  const mountUserscriptApp = async () => {
    try {
      const shadowHost = document.createElement("div")
      shadowHost.id = "ophel-userscript-root"
      applyOphelPlatformFontClass(shadowHost)
      shadowHost.style.cssText =
        "all: initial; display: block; position: fixed; inset: 0; width: 0; height: 0; overflow: visible; pointer-events: none; z-index: 2147483647;"

      const getMountParent = () => document.body || document.documentElement

      const waitForMountParent = async () => {
        if (getMountParent()) return
        await new Promise<void>((resolve) => {
          const observer = new MutationObserver(() => {
            if (getMountParent()) {
              observer.disconnect()
              resolve()
            }
          })
          observer.observe(document.documentElement, { childList: true, subtree: true })
        })
      }

      const doMount = () => {
        const parent = getMountParent()
        if (!parent) return
        if (shadowHost.parentElement !== parent) {
          parent.appendChild(shadowHost)
          // 宿主被站点 Hydration 移除后重挂时，通知 ThemeManager 与 LayoutManager 补同步
          if (shadowHost.shadowRoot) {
            window.dispatchEvent(new CustomEvent("ophel:shadowHostMounted"))
          }
        }
      }

      await waitForMountParent()
      doMount()
      ;[250, 600, 1200, 2000, 3500, 5000].forEach((delay) => setTimeout(doMount, delay))

      mountObserver = new MutationObserver(() => {
        if (!shadowHost.isConnected) {
          doMount()
        }
      })
      mountObserver.observe(document.documentElement, { childList: true, subtree: true })

      mountInterval = window.setInterval(() => {
        if (!shadowHost.isConnected) {
          doMount()
        }
      }, 2000)

      if (window.location.hostname.includes("chatglm.cn")) {
        shadowHost.classList.add("gh-site-chatglm")
      }

      const shadowRoot = shadowHost.attachShadow({ mode: "open" })

      const styleEl = document.createElement("style")
      // 读取缓存的主题 CSS，预注入以避免主题闪烁（FOUC）
      let earlyThemeCSS = ""
      try {
        earlyThemeCSS = localStorage.getItem("ophel_us_theme_cache") || ""
      } catch {}
      styleEl.textContent =
        (userscriptStyleText || "") + (earlyThemeCSS ? "\n" + earlyThemeCSS : "")
      shadowRoot.appendChild(styleEl)

      const container = document.createElement("div")
      container.id = "ophel-app-container"
      shadowRoot.appendChild(container)
      if (shadowHost.isConnected) {
        window.dispatchEvent(new CustomEvent("ophel:shadowHostMounted"))
      }

      const UserscriptAppRoot = () => {
        const [currentAdapter, setCurrentAdapter] = React.useState<SiteAdapter | null>(() =>
          getAdapter(),
        )
        const [, forceUpdate] = React.useState(0)
        // settings-store 为动态 import，加载完成前退化为 getAdapter()
        const settingsStoreRef = React.useRef<
          typeof import("~stores/settings-store").useSettingsStore | null
        >(null)
        // 解析当前生效适配器：内置站点被停用后回退到接管它的社区 SitePack
        const resolveCurrentAdapter = React.useCallback((): SiteAdapter | null => {
          const store = settingsStoreRef.current
          if (!store) return getAdapter()
          return getEffectiveAdapter(store.getState().settings.disabledSites)
        }, [])

        // settings-store 加载前不渲染：与扩展端等 hydration 完成再挂载一致，避免隐藏页面上面板先闪一下
        const [settingsLoaded, setSettingsLoaded] = React.useState(false)
        // 当前页面命中该站点的隐藏规则时不挂载 UI；离开这些页面会自动恢复
        const [isPageHidden, setIsPageHidden] = React.useState(false)
        const resolvePageHidden = React.useCallback((adapter: SiteAdapter | null): boolean => {
          const store = settingsStoreRef.current
          if (!store || !adapter) return false
          return matchesHiddenPath(
            store.getState().settings.hiddenPaths[adapter.getSiteSettingsKey()],
            window.location.pathname,
          )
        }, [])

        React.useEffect(
          () =>
            subscribeI18nChanges(() => {
              forceUpdate((version) => version + 1)
            }),
          [],
        )

        // 订阅设置中的站点停用状态：停用后立即卸载面板；
        // 内置适配器被停用时允许已安装的 SitePack 接管同站点
        React.useEffect(() => {
          let disposed = false
          let unsubscribe: (() => void) | null = null
          void import("~stores/settings-store").then(({ useSettingsStore }) => {
            if (disposed || isStorageResetInProgress()) return
            settingsStoreRef.current = useSettingsStore
            const syncAdapter = () => {
              if (isStorageResetInProgress()) {
                setCurrentAdapter(null)
                return
              }
              const next = resolveCurrentAdapter()
              setCurrentAdapter((prev) => (prev === next ? prev : next))
              setIsPageHidden(resolvePageHidden(next))
            }
            syncAdapter()
            setSettingsLoaded(true)
            unsubscribe = useSettingsStore.subscribe(syncAdapter)
          })
          return () => {
            disposed = true
            unsubscribe?.()
          }
        }, [resolveCurrentAdapter, resolvePageHidden])

        React.useEffect(() => {
          const stopBroadcaster = startPageUrlChangeBroadcaster()

          const handleUrlChange = () => {
            const nextAdapter = resolveCurrentAdapter()
            setCurrentAdapter((prev) => (prev === nextAdapter ? prev : nextAdapter))
            setIsPageHidden(resolvePageHidden(nextAdapter))
          }

          window.addEventListener(EVENT_PAGE_URL_CHANGE, handleUrlChange)
          window.addEventListener("popstate", handleUrlChange)
          window.addEventListener("hashchange", handleUrlChange)
          return () => {
            window.removeEventListener(EVENT_PAGE_URL_CHANGE, handleUrlChange)
            window.removeEventListener("popstate", handleUrlChange)
            window.removeEventListener("hashchange", handleUrlChange)
            stopBroadcaster()
          }
        }, [resolveCurrentAdapter, resolvePageHidden])

        if (!settingsLoaded || !currentAdapter || isPageHidden) return null
        return React.createElement(App, {
          key: currentAdapter.getSiteInstanceKey(),
          adapter: currentAdapter,
        })
      }

      const root = ReactDOM.createRoot(container)
      root.render(React.createElement(UserscriptAppRoot))
    } catch (error) {
      cleanupMountWatchers()
      throw error
    }
  }

  await mountUserscriptApp()
  window.addEventListener("unload", cleanupMountWatchers)
  window.addEventListener("unload", cleanupUserscriptObjectUrls)

  // 等待 Zustand hydration 完成后初始化核心模块
  const { useSettingsStore, getSettingsState, claimLegacySiteSettings, subscribeSettings } =
    await import("~stores/settings-store")
  const { useConversationsStore } = await import("~stores/conversations-store")
  const { useFoldersStore } = await import("~stores/folders-store")
  const { useTagsStore } = await import("~stores/tags-store")
  const { usePromptsStore } = await import("~stores/prompts-store")
  const { useClaudeSessionKeysStore } = await import("~stores/claude-sessionkeys-store")
  const { useReadingHistoryStore } = await import("~stores/reading-history-store")

  // 等待所有 store hydration 完成
  const waitForHydration = (store: {
    getState: () => { _hasHydrated: boolean }
    subscribe: (fn: (state: { _hasHydrated: boolean }) => void) => () => void
    setState: (partial: Partial<{ _hasHydrated: boolean }>) => void
  }) => {
    if (store.getState()._hasHydrated) {
      return Promise.resolve(true)
    }

    const hydrationPromise = new Promise<boolean>((resolve) => {
      let timeoutId: number
      let resolved = false
      const finish = (value: boolean) => {
        if (resolved) return
        resolved = true
        window.clearTimeout(timeoutId)
        resolve(value)
      }

      const unsub = store.subscribe((state) => {
        if (state._hasHydrated) {
          unsub()
          finish(true)
        }
      })

      timeoutId = window.setTimeout(() => {
        unsub()
        // 首次空存储时，persist 可能不会自然结束 hydration。
        // userscript 环境下这里直接兜底结束 loading，允许默认配置先渲染出来。
        store.setState({ _hasHydrated: true })
        finish(false)
      }, 5000)
    })

    return hydrationPromise
  }

  let activeAdapter: SiteAdapter | null = null
  let pendingAdapter: SiteAdapter | null = null
  let activeModulesCleanup: (() => void) | null = null
  let initGeneration = 0
  let bindingIssueNoticeShown = false
  // modules-init 首次动态加载后缓存清理函数，teardown / clear-all 时同步调用；
  // 不依赖动态 import 的微任务顺序，尚未加载时无需清理
  let destroyCoreModulesFn: (() => void) | null = null
  let handleClearAllDataFn: (() => void) | null = null

  const teardownActiveModules = () => {
    activeModulesCleanup?.()
    activeModulesCleanup = null
    activeAdapter = null
    initGeneration++
    // 订阅解除后再统一停掉旧适配器创建的全部模块实例，
    // 否则 initCoreModules 重新 new 时旧实例的监听器会持续累积
    destroyCoreModulesFn?.()
  }

  const initializeUserscriptModules = async () => {
    if (isStorageResetInProgress()) return
    const matchedAdapter = getAdapter()

    if (matchedAdapter) {
      // 并发防抖：设置订阅与 SPA 导航可能同时触发初始化
      if (pendingAdapter === matchedAdapter) return
      pendingAdapter = matchedAdapter
      try {
        await Promise.all([
          waitForHydration(useSettingsStore),
          waitForHydration(useConversationsStore),
          waitForHydration(useFoldersStore),
          waitForHydration(useTagsStore),
          waitForHydration(usePromptsStore),
          waitForHydration(useClaudeSessionKeysStore),
          waitForHydration(useReadingHistoryStore),
        ])

        // 等待期间可能已触发 Clear-All/Restore 重置或适配器被更新的调用取代（SPA 导航）
        if (isStorageResetInProgress() || pendingAdapter !== matchedAdapter) return

        const settings = getSettingsState()

        // 内置适配器被停用时跳过，允许已安装的 SitePack 接管同站点；
        // 无接管适配器则完全停用
        const adapter = getEffectiveAdapter(settings.disabledSites)
        if (!adapter) {
          teardownActiveModules()
          return
        }
        // 有效适配器未变化（例如同站点 SPA 导航）时不重复初始化
        if (activeAdapter === adapter) return

        // 适配器切换（含 A→B 直接切换）时先销毁旧模块，避免订阅与观察者残留
        teardownActiveModules()
        activeAdapter = adapter
        const generation = initGeneration
        adapter.afterPropertiesSet({})

        const siteId = adapter.getSiteId()
        if (adapter.canClaimLegacySiteData()) {
          claimLegacySiteSettings(siteId, adapter.getSiteSettingsKey())
        }
        const effectiveSettings = getSettingsState()

        // ========== 初始化所有核心模块（使用共享模块） ==========
        const {
          initCoreModules,
          subscribeModuleUpdates,
          initUrlChangeObserver,
          destroyCoreModules,
          handleClearAllData,
        } = await import("~core/modules-init")
        destroyCoreModulesFn = destroyCoreModules
        handleClearAllDataFn = handleClearAllData

        if (isStorageResetInProgress() || pendingAdapter !== matchedAdapter) {
          teardownActiveModules()
          return
        }

        const ctx = {
          adapter,
          settings: effectiveSettings,
          siteId,
          isStale: () =>
            isStorageResetInProgress() ||
            generation !== initGeneration ||
            activeAdapter !== adapter,
        }

        await initCoreModules(ctx)

        if (
          isStorageResetInProgress() ||
          generation !== initGeneration ||
          activeAdapter !== adapter
        ) {
          teardownActiveModules()
          return
        }

        // 初始化 NetworkMonitor 消息监听器（必须显式调用以避免 tree-shaking）
        initNetworkMonitor()

        // 订阅设置变化
        const unsubscribeModuleUpdates = subscribeModuleUpdates(ctx)

        // 初始化 URL 变化监听 (SPA 导航)
        const cleanupUrlChangeObserver = initUrlChangeObserver(ctx)

        const cleanup = () => {
          unsubscribeModuleUpdates()
          cleanupUrlChangeObserver()
        }

        // 异步窗口内适配器可能已切换或被清空；过期初始化结果立即销毁，避免泄漏
        if (
          isStorageResetInProgress() ||
          generation !== initGeneration ||
          activeAdapter !== adapter
        ) {
          cleanup()
          return
        }
        activeModulesCleanup = cleanup
      } finally {
        if (pendingAdapter === matchedAdapter) {
          pendingAdapter = null
        }
      }
    } else {
      teardownActiveModules()

      // 绑定异常提示每次页面加载只展示一次，避免 SPA 导航反复弹出
      if (!bindingIssueNoticeShown) {
        const brokenBinding = getBrokenOriginBinding()
        if (brokenBinding) {
          bindingIssueNoticeShown = true
          showSitePackBindingIssueNotice({
            packId: brokenBinding.packId,
            onOpenSettings: () => {
              window.dispatchEvent(
                new CustomEvent("ophel:navigateSettingsPage", { detail: { page: "sitePacks" } }),
              )
            },
          })
        }
      }
    }
  }

  const unregisterResetListener = registerStorageResetListener(() => {
    handleClearAllDataFn?.()
    teardownActiveModules()
    window.__ophelThemeManager?.destroy()
  })

  const gmResetListenerIds: Array<string | number> = []
  if (typeof GM_addValueChangeListener === "function") {
    gmResetListenerIds.push(
      GM_addValueChangeListener(CLEAR_ALL_FLAG_KEY, handleUserscriptRemoteStorageChange),
      GM_addValueChangeListener(RESTORE_FLAG_KEY, handleUserscriptRemoteStorageChange),
    )
  }

  await initializeUserscriptModules()

  // 内置站点停用状态即时生效：停用 → 回收全部核心模块；重新启用 → 重新初始化
  subscribeSettings((newSettings) => {
    if (isStorageResetInProgress()) return
    if (!getAdapter()) return
    const effectiveAdapter = getEffectiveAdapter(newSettings.disabledSites)
    if (!effectiveAdapter) {
      // 无有效适配器（内置已停用且无 SitePack 接管）：回收全部核心模块
      if (activeAdapter) teardownActiveModules()
      return
    }
    if (effectiveAdapter !== activeAdapter) void initializeUserscriptModules()
  })

  const stopBroadcaster = startPageUrlChangeBroadcaster()
  window.addEventListener(EVENT_PAGE_URL_CHANGE, () => {
    if (isStorageResetInProgress()) return
    void initializeUserscriptModules()
  })
  window.addEventListener("unload", () => {
    stopBroadcaster()
    activeModulesCleanup?.()
    unregisterResetListener()
    if (typeof GM_removeValueChangeListener === "function") {
      for (const listenerId of gmResetListenerIds) {
        GM_removeValueChangeListener(listenerId)
      }
    }
  })
}

function startWhenReady() {
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => void init(), { once: true })
  } else {
    void init()
  }
}
