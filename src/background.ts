import {
  scheduleWebDAVBackup,
  runScheduledWebDAVBackup,
  WEBDAV_BACKUP_ALARM,
  webdavBackupService,
} from "~platform/extension/webdav-backup"
import { fetchWebDAV } from "~platform/extension/webdav"
import { isSiteMatchPatternOriginPattern } from "~adapters/declarative/match-pattern"
import { DEFAULT_SHORTCUTS_SETTINGS } from "~constants/shortcuts"
import {
  INSTALLED_SITE_PACKS_STORAGE_KEY,
  isInstalledSitePackEffectivelyEnabled,
} from "~core/pack-manager"
import { createRuntimePackManager } from "~core/pack-manager-runtime"
import { createRuntimeRemoteConfigManager } from "~core/remote-config-runtime"
import {
  REMOTE_CONFIG_ALARM_NAME,
  REMOTE_CONFIG_ALARM_PERIOD_MINUTES,
} from "~core/remote-config-types"
import { SITE_PACK_ORIGIN_BINDINGS_STORAGE_KEY } from "~core/site-pack-storage-constants"
import { extensionRegistryTransport } from "~platform/extension/registry-transport"
import { createRuntimeSitePackRegistrationManager } from "~platform/extension/site-pack-registration-runtime"
import { extensionStorage } from "~platform/extension/storage"
import { extensionCapabilities } from "~platform/extension/browser-policy"
import { APP_DISPLAY_NAME } from "~utils/config"
import {
  MSG_CLEAR_ALL_DATA,
  MSG_CHECK_CLAUDE_GENERATING,
  MSG_CHECK_PERMISSION,
  MSG_CHECK_PERMISSIONS,
  MSG_CHECK_REMOTE_CONFIG,
  MSG_CLEAR_REMOTE_CONFIG_CACHE,
  MSG_ENSURE_SITE_PACK_BINDING_ORIGIN,
  MSG_ENSURE_SITE_PACK_ORIGINS,
  MSG_EXTENSION_UPDATE_AVAILABLE,
  MSG_FOCUS_TAB,
  MSG_GET_AISTUDIO_MODELS,
  MSG_GET_CLAUDE_SESSION_KEY,
  MSG_GET_REMOTE_CONFIG_STATE,
  MSG_IGNORE_REMOTE_CONFIG_PATCH,
  MSG_INSTALL_LOCAL_REMOTE_CONFIG_PATCH,
  MSG_OPEN_OPTIONS_PAGE,
  MSG_OPEN_URL,
  MSG_PREPARE_STORAGE_RESET,
  MSG_PROXY_FETCH,
  MSG_RECONCILE_SITE_PACK_REGISTRATIONS,
  MSG_REMOVE_LOCAL_REMOTE_CONFIG_PATCH,
  MSG_REQUEST_PERMISSIONS,
  MSG_RESTORE_DATA,
  MSG_RESET_REMOTE_CONFIG_SITE,
  MSG_REAPPLY_REMOTE_CONFIG_SITE,
  MSG_REVOKE_PERMISSIONS,
  MSG_SET_CLAUDE_SESSION_KEY,
  MSG_SHOW_NOTIFICATION,
  MSG_SWITCH_NEXT_CLAUDE_KEY,
  MSG_TEST_CLAUDE_TOKEN,
  MSG_WEBDAV_REQUEST,
  MSG_WEBDAV_ACTION,
  MSG_WEBDAV_FETCH_BACKUP,
  MSG_WEBDAV_COMMIT_RESTORE,
  type ExtensionMessage,
  type RequestPermissionsMessage,
} from "~utils/messaging"
import {
  PERSISTED_SETTINGS_STORAGE_KEY,
  readRemoteConfigAutoUpdate,
} from "~utils/persisted-settings"
import { localStorage, type Settings } from "~utils/storage"
import { btoaUtf8 } from "~utils/encoding"

/**
 * Ophel - Background Service Worker
 *
 * 后台服务，处理：
 * - 桌面通知
 * - 标签页管理
 * - 跨标签页消息
 * - 代理请求（图片 Base64 转换等）
 */

const STATIC_OPHEL_TARGET_URLS = Array.from(
  new Set(
    (chrome.runtime.getManifest().content_scripts ?? []).flatMap((script) => script.matches ?? []),
  ),
)

// 卸载问卷：浏览器在用户移除扩展后自动打开该地址（Chrome/Edge/Firefox 支持，Safari 无效果）。
// 参数仅携带版本、浏览器、界面语言与安装日期，不含任何用户标识。
const UNINSTALL_SURVEY_PAGE_URL = "https://ophel.app/uninstall/"
const INSTALL_DATE_STORAGE_KEY = "installDate"

function detectBrowserName(): string {
  const ua = navigator.userAgent
  if (/edg\//i.test(ua)) return "edge"
  if (/firefox\//i.test(ua)) return "firefox"
  if (/safari\//i.test(ua) && !/chrom(e|ium)\//i.test(ua)) return "safari"
  return "chrome"
}

// 首次后台启动时记录安装日期；存量用户从本次升级后的首次启动算起。
// 返回安装日的 epoch day 供问卷页换算天数：URL 是静态存储的，相对天数会随
// worker 休眠而过期，安装日期则始终准确。
async function readInstallEpochDay(): Promise<number> {
  const now = Date.now()
  const stored = await localStorage.get<number>(INSTALL_DATE_STORAGE_KEY)
  if (typeof stored === "number" && stored > 0 && stored <= now) {
    return Math.floor(stored / 86_400_000)
  }
  await localStorage.set(INSTALL_DATE_STORAGE_KEY, now)
  return Math.floor(now / 86_400_000)
}

async function buildUninstallSurveyUrl(): Promise<string> {
  const params = new URLSearchParams({
    v: chrome.runtime.getManifest().version,
    b: detectBrowserName(),
    l: chrome.i18n?.getUILanguage?.() || "en",
  })
  try {
    params.set("i", String(await readInstallEpochDay()))
  } catch (error) {
    console.warn("[Ophel] Failed to read install date for uninstall survey:", error)
  }
  return `${UNINSTALL_SURVEY_PAGE_URL}?${params.toString()}`
}

if (extensionCapabilities.uninstallSurvey && typeof chrome.runtime.setUninstallURL === "function") {
  void buildUninstallSurveyUrl()
    .then((url) => chrome.runtime.setUninstallURL(url))
    .catch((error) => {
      console.warn("[Ophel] Failed to set uninstall survey URL:", error)
    })
}

const remoteConfigManager = createRuntimeRemoteConfigManager(
  extensionStorage,
  extensionRegistryTransport,
)
const packManager = createRuntimePackManager(extensionStorage)
const sitePackRegistrationManager = createRuntimeSitePackRegistrationManager(packManager)

let sitePackReconciliationScheduled = false

function scheduleSitePackRegistrationReconciliation(reason: string) {
  if (sitePackReconciliationScheduled) return
  sitePackReconciliationScheduled = true
  queueMicrotask(() => {
    sitePackReconciliationScheduled = false
    void sitePackRegistrationManager
      .reconcile()
      .then((result) => {
        for (const issue of result.packIssues) {
          console.warn("[Ophel] SitePack registration ignored an invalid pack:", issue)
        }
        for (const issue of result.bindingIssues) {
          console.warn("[Ophel] SitePack registration ignored an invalid binding:", issue)
        }
        if (result.missingPermissionOrigins.length > 0) {
          console.warn(
            "[Ophel] SitePack origins are installed but not authorized:",
            result.missingPermissionOrigins,
          )
        }
      })
      .catch((error) => {
        console.error(`[Ophel] Failed to reconcile SitePack registrations (${reason}):`, error)
      })
  })
}

async function syncInstalledRegistryPacks(): Promise<void> {
  try {
    const result = await packManager.syncRegistryPacks()
    if (result.issues.length > 0) {
      console.warn("[Ophel] Installed SitePack sync issues:", result.issues)
    }
  } catch (error) {
    console.error("[Ophel] Failed to sync installed SitePacks:", error)
  }
}

async function shouldRunAutomaticRemoteConfig(): Promise<boolean> {
  try {
    const enabled = await readRemoteConfigAutoUpdate(extensionStorage)
    if (!enabled) {
      await chrome.alarms.clear(REMOTE_CONFIG_ALARM_NAME)
    }
    return enabled
  } catch (error) {
    await chrome.alarms.clear(REMOTE_CONFIG_ALARM_NAME)
    throw error
  }
}

async function runRemoteConfigCheck(force: boolean, sources?: readonly string[], silent = false) {
  if (!force && !(await shouldRunAutomaticRemoteConfig())) return null

  const result = await remoteConfigManager.checkForUpdates({
    force,
    ...(sources && sources.length > 0 ? { sources } : {}),
  })
  if (result.status === "failed") {
    // 后台定时/启动自动检查或设置页切入静默检查在离线或网络受限时属常态，
    // 错误已持久化到 lastError 供设置页展示，不应每次都打 console.warn 点亮扩展错误面板
    if (force && !silent) {
      console.warn("[Ophel] Remote config check failed:", result.error)
    } else {
      console.debug("[Ophel] Remote config check failed:", result.error)
    }
  } else {
    await syncInstalledRegistryPacks()
  }
  return result
}

async function ensureRemoteConfigAlarm() {
  const alarm = await chrome.alarms.get(REMOTE_CONFIG_ALARM_NAME)
  if (alarm?.periodInMinutes === REMOTE_CONFIG_ALARM_PERIOD_MINUTES) return
  await chrome.alarms.create(REMOTE_CONFIG_ALARM_NAME, {
    delayInMinutes: 1,
    periodInMinutes: REMOTE_CONFIG_ALARM_PERIOD_MINUTES,
  })
}

async function syncRemoteConfigAlarm() {
  if (!(await shouldRunAutomaticRemoteConfig())) return
  await ensureRemoteConfigAlarm()
}

function scheduleRemoteConfigCheck(force: boolean) {
  void runRemoteConfigCheck(force).catch((error) => {
    console.warn("[Ophel] Remote config check crashed:", error)
  })
}

function scheduleRemoteConfigAlarmSetup() {
  void syncRemoteConfigAlarm().catch((error) => {
    console.warn("[Ophel] Failed to initialize remote config alarm:", error)
  })
}

scheduleRemoteConfigAlarmSetup()
scheduleWebDAVBackup()
setTimeout(() => scheduleSitePackRegistrationReconciliation("background-init"), 0)

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== "local") return
  if (changes[PERSISTED_SETTINGS_STORAGE_KEY]) {
    scheduleRemoteConfigAlarmSetup()
    scheduleWebDAVBackup()
  }
  if (changes[INSTALLED_SITE_PACKS_STORAGE_KEY] || changes[SITE_PACK_ORIGIN_BINDINGS_STORAGE_KEY]) {
    scheduleSitePackRegistrationReconciliation("site-pack-state-changed")
  }
})

// 通知 ID 格式："ophel|{tabId}|{windowId}|{uuid}"
// 将 Tab 信息编码进 notifId，避免 MV3 Service Worker 重启后内存 Map 丢失
function encodeNotifId(tabId: number, windowId: number): string {
  return `ophel|${tabId}|${windowId}|${crypto.randomUUID()}`
}

function decodeNotifId(notifId: string): { tabId: number; windowId: number } | null {
  const parts = notifId.split("|")
  if (parts.length !== 4 || parts[0] !== "ophel") return null
  const tabId = parseInt(parts[1], 10)
  const windowId = parseInt(parts[2], 10)
  if (!Number.isFinite(tabId) || !Number.isFinite(windowId)) return null
  return { tabId, windowId }
}

async function focusTab(tabId: number) {
  const tab = await chrome.tabs.get(tabId)
  const targetWindow = await chrome.windows.get(tab.windowId)
  if (targetWindow.state === "minimized") {
    await chrome.windows.update(tab.windowId, { state: "normal" })
  }
  await chrome.tabs.update(tabId, { active: true })
  const focusedWindow = await chrome.windows.update(tab.windowId, { focused: true })
  if (!focusedWindow.focused) {
    throw new Error(`Browser did not focus window ${tab.windowId}`)
  }
}

// 点击通知时激活对应标签页并聚焦窗口
// 注意：notifications 是可选权限，需要安全访问以避免 Service Worker 初始化失败
if (chrome.notifications?.onClicked) {
  chrome.notifications.onClicked.addListener((notifId) => {
    const tab = decodeNotifId(notifId)
    if (tab) {
      void focusTab(tab.tabId).catch((error) => {
        console.error("[Ophel] Failed to focus notification tab:", error)
      })
    }
    // MV3 returns Promise at runtime; cast to handle both callback/Promise signatures
    void Promise.resolve(chrome.notifications.clear(notifId)).catch(() => {
      // ignore: permission may have been revoked
    })
  })
}

async function queryOphelTabs(dynamicMatches?: readonly string[]) {
  let resolvedDynamicMatches = dynamicMatches
  if (resolvedDynamicMatches === undefined) {
    try {
      resolvedDynamicMatches = await sitePackRegistrationManager.getRegisteredMatchPatterns()
    } catch (error) {
      console.error("[Ophel] Failed to load dynamic SitePack tab targets:", error)
      resolvedDynamicMatches = []
    }
  }
  return chrome.tabs.query({
    url: Array.from(new Set([...STATIC_OPHEL_TARGET_URLS, ...resolvedDynamicMatches])),
  })
}

async function broadcastToOphelTabs(message: ExtensionMessage) {
  const tabs = await queryOphelTabs()

  await broadcastToTabs(tabs, message)
  return tabs
}

async function broadcastToTabs(tabs: chrome.tabs.Tab[], message: ExtensionMessage) {
  await Promise.all(
    tabs
      .filter((tab) => tab.id)
      .map((tab) =>
        chrome.tabs.sendMessage(tab.id as number, message).catch(() => {
          // 忽略未注入内容脚本的页面
        }),
      ),
  )
}

// 监听扩展安装/更新
chrome.runtime.onInstalled.addListener(() => {
  if (extensionCapabilities.declarativeNetRequest) {
    void setupDynamicRules().catch((error) => {
      console.error("[Ophel] Failed to initialize network rules:", error)
    })
  }
  scheduleRemoteConfigAlarmSetup()
  scheduleRemoteConfigCheck(false)
  scheduleSitePackRegistrationReconciliation("runtime-installed")
})

chrome.runtime.onStartup.addListener(() => {
  scheduleRemoteConfigAlarmSetup()
  scheduleSitePackRegistrationReconciliation("runtime-startup")
})

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === WEBDAV_BACKUP_ALARM) runScheduledWebDAVBackup()
  if (alarm.name === REMOTE_CONFIG_ALARM_NAME) {
    scheduleRemoteConfigCheck(false)
  }
})

chrome.runtime.onUpdateAvailable?.addListener((details) => {
  void (async () => {
    try {
      await broadcastToOphelTabs({
        type: MSG_EXTENSION_UPDATE_AVAILABLE,
        version: details.version,
      })
    } catch (error) {
      console.warn("[Ophel] Failed to broadcast update notice:", error)
    }
  })()
})

// 监听权限移除
chrome.permissions.onRemoved.addListener(async (removed) => {
  scheduleSitePackRegistrationReconciliation("permission-removed")
  if (
    extensionCapabilities.watermarkRemoval &&
    removed.origins &&
    removed.origins.includes("<all_urls>")
  ) {
    // 获取当前设置
    const settings = await localStorage.get<Settings>("settings")
    if (settings && settings.content?.watermarkRemoval) {
      // 关闭去水印
      settings.content.watermarkRemoval = false
      await localStorage.set("settings", settings)
    }
  }
})

chrome.permissions.onAdded.addListener((added) => {
  // 单个 SitePack origin 由授权消息按实际启用状态对账，避免抢在 UI 启用前撤回权限。
  if (!added.origins?.includes("<all_urls>")) return
  scheduleSitePackRegistrationReconciliation("permission-added")
})

interface PersistedSettingsEnvelope {
  state: {
    settings: Settings
  }
}

function isPersistedSettingsEnvelope(value: unknown): value is PersistedSettingsEnvelope {
  if (typeof value !== "object" || value === null) return false

  const state = Reflect.get(value, "state")
  if (typeof state !== "object" || state === null) return false

  const settings = Reflect.get(state, "settings")
  return typeof settings === "object" && settings !== null
}

// 监听全局快捷键命令
chrome.commands.onCommand.addListener(async (command) => {
  if (command === "open-global-url") {
    const storedSettings = await localStorage.get<Settings | PersistedSettingsEnvelope>("settings")
    const settings = isPersistedSettingsEnvelope(storedSettings)
      ? storedSettings.state.settings
      : storedSettings
    const url = settings?.shortcuts?.globalUrl || DEFAULT_SHORTCUTS_SETTINGS.globalUrl
    chrome.tabs.create({ url, active: true })
  }
})

// 设置动态规则以支持CORS + Credentials（去水印功能）
// 使用 declarativeNetRequestWithHostAccess 权限 + 必需 host_permissions (*.googleusercontent.com)
async function setupDynamicRules() {
  // *.googleusercontent.com 已在 manifest host_permissions 中声明，无需额外权限检查

  const extensionOrigin = chrome.runtime.getURL("").slice(0, -1) // 移除末尾的 /

  // 移除旧规则
  const oldRules = await chrome.declarativeNetRequest.getDynamicRules()
  const oldRuleIds = oldRules.map((rule) => rule.id)
  await chrome.declarativeNetRequest.updateDynamicRules({
    removeRuleIds: oldRuleIds,
  })

  // 定义Header修改动作
  const headerActionHeaders = {
    requestHeaders: [
      {
        header: "Referer",
        operation: chrome.declarativeNetRequest.HeaderOperation.SET,
        value: "https://gemini.google.com/",
      },
      {
        header: "Origin",
        operation: chrome.declarativeNetRequest.HeaderOperation.SET,
        value: "https://gemini.google.com",
      },
    ],
    responseHeaders: [
      {
        header: "Access-Control-Allow-Origin",
        operation: chrome.declarativeNetRequest.HeaderOperation.SET,
        value: extensionOrigin,
      },
      {
        header: "Access-Control-Allow-Credentials",
        operation: chrome.declarativeNetRequest.HeaderOperation.SET,
        value: "true",
      },
    ],
  }

  // 添加新规则
  await chrome.declarativeNetRequest.updateDynamicRules({
    addRules: [
      {
        id: 1001,
        priority: 2, // 高优先级
        action: {
          type: chrome.declarativeNetRequest.RuleActionType.MODIFY_HEADERS,
          requestHeaders: headerActionHeaders.requestHeaders,
          responseHeaders: headerActionHeaders.responseHeaders,
        },
        condition: {
          // 排除页面本身发起的请求，主要针对扩展的后台请求
          excludedInitiatorDomains: ["google.com", "gemini.google.com"],
          urlFilter: "*://*.googleusercontent.com/*",
          resourceTypes: [
            chrome.declarativeNetRequest.ResourceType.XMLHTTPREQUEST,
            chrome.declarativeNetRequest.ResourceType.IMAGE,
            chrome.declarativeNetRequest.ResourceType.OTHER,
          ],
        },
      },
      {
        id: 1002,
        priority: 2,
        action: {
          type: chrome.declarativeNetRequest.RuleActionType.MODIFY_HEADERS,
          requestHeaders: headerActionHeaders.requestHeaders,
          responseHeaders: headerActionHeaders.responseHeaders,
        },
        condition: {
          // 排除页面本身发起的请求
          excludedInitiatorDomains: ["google.com", "gemini.google.com"],
          urlFilter: "*://*.google.com/*",
          resourceTypes: [
            chrome.declarativeNetRequest.ResourceType.XMLHTTPREQUEST,
            chrome.declarativeNetRequest.ResourceType.IMAGE,
            chrome.declarativeNetRequest.ResourceType.OTHER,
          ],
        },
      },
    ],
  })
}

// 消息监听 - 与 Content Script 通信
chrome.runtime.onMessage.addListener((message: ExtensionMessage, sender, sendResponse) => {
  switch (message.type) {
    case MSG_SHOW_NOTIFICATION: {
      if (!extensionCapabilities.notifications || !chrome.notifications?.create) {
        sendResponse({ success: false, error: "System notifications are unavailable" })
        break
      }
      // 将 tabId/windowId 编码进 notifId，SW 重启后点击通知仍可正确跳转
      const tabId = sender.tab?.id
      const windowId = sender.tab?.windowId
      const notifId =
        tabId != null && windowId != null
          ? encodeNotifId(tabId, windowId)
          : `ophel|${crypto.randomUUID()}`

      const options: chrome.notifications.NotificationOptions<true> = {
        type: "basic",
        iconUrl: chrome.runtime.getURL("assets/icon.png"),
        title: message.title || APP_DISPLAY_NAME,
        message: message.body || "",
      }
      // Firefox 不支持 silent；其他浏览器由扩展播放自定义声音。
      if (!/firefox/i.test(navigator.userAgent)) options.silent = true
      chrome.notifications.create(notifId, options, () => {
        if (chrome.runtime.lastError) {
          console.error("[Ophel] Notification create failed:", chrome.runtime.lastError.message)
        }
      })
      sendResponse({ success: true })
      break
    }

    case MSG_FOCUS_TAB: {
      if (!extensionCapabilities.windowFocus) {
        sendResponse({ success: false, error: "Automatic window focus is unavailable in Safari" })
        break
      }
      const tabId = sender.tab?.id
      if (tabId === undefined) {
        sendResponse({ success: false, error: "Window focus requires a sender tab" })
        break
      }
      void focusTab(tabId).then(
        () => sendResponse({ success: true }),
        (error) => {
          console.error("[Ophel] Failed to focus completion tab:", error)
          sendResponse({
            success: false,
            error: error instanceof Error ? error.message : String(error),
          })
        },
      )
      break
    }

    case MSG_CHECK_REMOTE_CONFIG:
      if (message.force !== undefined && typeof message.force !== "boolean") {
        sendResponse({ success: false, error: "force must be a boolean" })
        break
      }
      if (message.silent !== undefined && typeof message.silent !== "boolean") {
        sendResponse({ success: false, error: "silent must be a boolean" })
        break
      }
      if (
        message.sources !== undefined &&
        (!Array.isArray(message.sources) ||
          message.sources.some((source) => typeof source !== "string"))
      ) {
        sendResponse({ success: false, error: "sources must be a string array" })
        break
      }
      ;(async () => {
        const result = await runRemoteConfigCheck(
          message.force ?? true,
          message.sources,
          message.silent ?? false,
        )
        if (!result) {
          sendResponse({ success: true })
          return
        }
        sendResponse({
          success: result.status !== "failed",
          result,
          ...(result.error ? { error: result.error } : {}),
        })
      })().catch((error) => {
        sendResponse({ success: false, error: (error as Error).message })
      })
      break

    case MSG_GET_REMOTE_CONFIG_STATE:
      ;(async () => {
        const state = await remoteConfigManager.getState()
        sendResponse({ success: true, state })
      })().catch((error) => {
        sendResponse({ success: false, error: (error as Error).message })
      })
      break

    case MSG_IGNORE_REMOTE_CONFIG_PATCH:
      ;(async () => {
        const ignored = await remoteConfigManager.ignorePatch(message.siteId, {
          patchVersion: message.patchVersion,
        })
        if (ignored) {
          await broadcastToOphelTabs({
            type: MSG_RESET_REMOTE_CONFIG_SITE,
            siteId: message.siteId,
          })
        }
        sendResponse({
          success: ignored,
          ...(ignored ? {} : { error: "No active patch version to ignore" }),
        })
      })().catch((error) => {
        sendResponse({ success: false, error: (error as Error).message })
      })
      break

    case MSG_INSTALL_LOCAL_REMOTE_CONFIG_PATCH:
      ;(async () => {
        const result = await remoteConfigManager.installLocalPatch(message.patch, {
          ...(message.fileName ? { fileName: message.fileName } : {}),
        })
        await broadcastToOphelTabs({
          type: MSG_REAPPLY_REMOTE_CONFIG_SITE,
          siteId: result.siteId,
        })
        sendResponse({ success: true })
      })().catch((error) => {
        sendResponse({ success: false, error: (error as Error).message })
      })
      break

    case MSG_REMOVE_LOCAL_REMOTE_CONFIG_PATCH:
      ;(async () => {
        const result = await remoteConfigManager.removeLocalPatch(message.siteId)
        if (result.changed) {
          await broadcastToOphelTabs({
            type: MSG_REAPPLY_REMOTE_CONFIG_SITE,
            siteId: result.siteId,
          })
        }
        sendResponse({
          success: result.changed,
          ...(result.changed ? {} : { error: "No local patch to remove" }),
        })
      })().catch((error) => {
        sendResponse({ success: false, error: (error as Error).message })
      })
      break

    case MSG_CLEAR_REMOTE_CONFIG_CACHE:
      ;(async () => {
        // Idempotent: success even when there was no cached snapshot/error to drop.
        await remoteConfigManager.clearCachedRegistrySnapshot()
        sendResponse({ success: true })
      })().catch((error) => {
        sendResponse({ success: false, error: (error as Error).message })
      })
      break

    case MSG_PROXY_FETCH:
      ;(async () => {
        try {
          // 仅允许代理公网 http(s) 资源，避免被用来探测 localhost / 内网服务
          const target = new URL(message.url)
          if (target.protocol !== "http:" && target.protocol !== "https:") {
            throw new Error(`Blocked proxy fetch: unsupported protocol ${target.protocol}`)
          }
          const hostname = target.hostname.toLowerCase()
          if (
            hostname === "localhost" ||
            // URL API 的 IPv6 hostname 带方括号：[::1]
            hostname === "[::1]" ||
            hostname === "[::]" ||
            hostname === "::1" ||
            hostname === "0.0.0.0" ||
            hostname.endsWith(".local") ||
            /^127\./.test(hostname) ||
            /^10\./.test(hostname) ||
            /^192\.168\./.test(hostname) ||
            /^169\.254\./.test(hostname) ||
            /^172\.(1[6-9]|2\d|3[01])\./.test(hostname)
          ) {
            throw new Error(`Blocked proxy fetch: private address ${hostname}`)
          }

          // Safari 保留普通代理请求，不依赖请求头改写增强。
          if (extensionCapabilities.declarativeNetRequest) {
            const rules = await chrome.declarativeNetRequest.getDynamicRules()
            if (!rules || rules.length === 0 || !rules.find((r) => r.id === 1001)) {
              await setupDynamicRules()
            }
          }

          // 携带credentials以便访问需要认证的图片资源
          // Dynamic Rules会自动处理 Referer/Origin 和 Access-Control-Allow-Origin
          const response = await fetch(message.url, {
            credentials: "include",
          })

          if (!response.ok) {
            throw new Error(`HTTP error! status: ${response.status}`)
          }

          // 附件导出场景需要响应头识别真实文件名与类型（如 Drive 下载）
          const contentType = response.headers.get("content-type") || undefined
          const contentDisposition = response.headers.get("content-disposition") || undefined

          const blob = await response.blob()
          const reader = new FileReader()
          reader.onloadend = () => {
            sendResponse({ success: true, data: reader.result, contentType, contentDisposition })
          }
          reader.onerror = () => {
            sendResponse({ success: false, error: "Failed to read blob" })
          }
          reader.readAsDataURL(blob)
        } catch (err) {
          if (message.silentError) {
            console.debug("Proxy fetch candidate failed:", err)
          } else {
            console.error("Proxy fetch failed:", err)
          }
          sendResponse({ success: false, error: (err as Error).message })
        }
      })()
      break

    case MSG_WEBDAV_ACTION:
      if (message.action !== "upload") {
        sendResponse({
          success: false,
          messageKey: "webdavDownloadFailed",
        })
        break
      }
      void webdavBackupService
        .runManual("upload", message.config, message.fileName)
        .then(sendResponse)
        .catch((error) =>
          sendResponse({
            success: false,
            messageKey: "webdavUploadFailed",
            messageArgs: { detail: String(error) },
          }),
        )
      break

    case MSG_WEBDAV_FETCH_BACKUP:
      void webdavBackupService
        .fetchBackupForRestore(message.config, message.fileName)
        .then(sendResponse)
        .catch((error) =>
          sendResponse({
            success: false,
            result: {
              success: false,
              messageKey: "webdavDownloadFailed",
              messageArgs: { detail: String(error) },
            },
          }),
        )
      break

    case MSG_WEBDAV_COMMIT_RESTORE:
      void webdavBackupService
        .commitBackupForRestore(message.backupData)
        .then(sendResponse)
        .catch((error) =>
          sendResponse({
            success: false,
            messageKey: "webdavDownloadFailed",
            messageArgs: { detail: String(error) },
          }),
        )
      break

    case MSG_WEBDAV_REQUEST:
      ;(async () => {
        try {
          const { method, url, body, headers, auth } = message as any
          const fetchHeaders: Record<string, string> = { ...headers }

          // 添加 Basic Auth
          if (auth?.username && auth?.password) {
            const credentials = btoaUtf8(`${auth.username}:${auth.password}`)
            fetchHeaders["Authorization"] = `Basic ${credentials}`
          }

          const response = await fetchWebDAV(method, url, body, fetchHeaders)

          // 获取响应文本
          const responseText = await response.text()

          sendResponse({
            success: true,
            status: response.status,
            statusText: response.statusText,
            body: responseText,
            headers: Object.fromEntries(response.headers.entries()),
          })
        } catch (err) {
          console.error("WebDAV request failed:", err)
          sendResponse({ success: false, error: (err as Error).message })
        }
      })()
      break

    case MSG_CHECK_PERMISSION:
      ;(async () => {
        try {
          const { origin } = message as any
          const hasPermission = await chrome.permissions.contains({
            origins: [origin],
          })
          sendResponse({ success: true, hasPermission })
        } catch (err) {
          console.error("Permission check failed:", err)
          sendResponse({ success: false, error: (err as Error).message })
        }
      })()
      break

    // 检查多个权限
    case MSG_CHECK_PERMISSIONS:
      ;(async () => {
        try {
          const { origins, permissions } = message as any
          const hasPermission = await chrome.permissions.contains({
            origins,
            permissions,
          })
          sendResponse({ success: true, hasPermission })
        } catch (err) {
          console.error("Permissions check failed:", err)
          sendResponse({ success: false, error: (err as Error).message })
        }
      })()
      break

    case MSG_ENSURE_SITE_PACK_BINDING_ORIGIN:
      if (
        typeof message.origin !== "string" ||
        typeof message.requestName !== "string" ||
        message.requestName.trim().length === 0 ||
        message.requestName.trim().length > 120
      ) {
        sendResponse({
          success: false,
          error: "origin must be a string and requestName must contain 1-120 characters",
        })
        break
      }
      ;(async () => {
        try {
          const result = await sitePackRegistrationManager.ensureBindingOrigin(
            message.origin,
            message.binding,
            message.requestName,
          )
          sendResponse({ success: true, ...result })
        } catch (err) {
          console.error("SitePack binding origin permission request failed:", err)
          sendResponse({ success: false, error: (err as Error).message })
        }
      })()
      break

    case MSG_ENSURE_SITE_PACK_ORIGINS:
      if (typeof message.packId !== "string" || message.packId.length === 0) {
        sendResponse({ success: false, error: "packId must be a non-empty string" })
        break
      }
      ;(async () => {
        try {
          const result = await sitePackRegistrationManager.ensurePackOrigins(message.packId)
          const snapshot = await packManager.getSnapshot()
          const pack = snapshot.packs.find((candidate) => candidate.manifest.id === message.packId)
          if (pack && isInstalledSitePackEffectivelyEnabled(pack)) {
            if (!result.granted) {
              await packManager.setEnabled(message.packId, false)
            }
            await sitePackRegistrationManager.reconcile()
          }
          sendResponse({ success: true, ...result })
        } catch (err) {
          console.error("SitePack origin permission request failed:", err)
          sendResponse({ success: false, error: (err as Error).message })
        }
      })()
      break

    case MSG_RECONCILE_SITE_PACK_REGISTRATIONS:
      ;(async () => {
        try {
          const result = await sitePackRegistrationManager.reconcile()
          sendResponse({
            success: true,
            activeOrigins: result.activeOrigins,
            missingPermissionOrigins: result.missingPermissionOrigins,
            originReferences: result.originReferences,
            bindingIssues: result.bindingIssues,
          })
        } catch (err) {
          console.error("SitePack registration reconciliation failed:", err)
          sendResponse({ success: false, error: (err as Error).message })
        }
      })()
      break

    // 撤销权限
    case MSG_REVOKE_PERMISSIONS:
      ;(async () => {
        try {
          const { origins, permissions } = message as any
          const removed = await chrome.permissions.remove({
            origins,
            permissions,
          })
          sendResponse({ success: true, removed })
        } catch (err) {
          console.error("Permissions revoke failed:", err)
          sendResponse({ success: false, error: (err as Error).message })
        }
      })()
      break

    // 请求权限：打开最小化权限请求页面
    // 注意：chrome.permissions.request() 不能在 Service Worker 中调用，需要用户手势+可见页面
    // 此处通过打开独立弹窗让用户在弹窗中完成授权
    case MSG_REQUEST_PERMISSIONS:
      ;(async () => {
        try {
          // 支持 permType 或从 origins/permissions 推断类型
          const VALID_PERM_TYPES = ["allUrls", "webdavOrigin", "notifications", "cookies"] as const
          let permType: string = (message as any).permType
          if (!permType) {
            const { origins, permissions } = message as any
            if (origins?.includes("<all_urls>")) {
              permType = "allUrls"
            } else if (permissions?.includes("notifications")) {
              permType = "notifications"
            } else if (permissions?.includes("cookies")) {
              permType = "cookies"
            } else {
              permType = "allUrls"
            }
          }
          // 白名单校验，防止非法值
          if (!VALID_PERM_TYPES.includes(permType as any)) {
            permType = "allUrls"
          }
          const params = new URLSearchParams({ type: permType })
          if (permType === "webdavOrigin") {
            const { origins } = message as RequestPermissionsMessage
            if (origins?.length !== 1 || !isSiteMatchPatternOriginPattern(origins[0])) {
              throw new Error("WebDAV permission request requires one valid server origin")
            }
            params.set("origin", origins[0])
          }
          const url = chrome.runtime.getURL(`tabs/perm-request.html?${params.toString()}`)

          // 获取当前窗口信息以计算居中位置
          const currentWindow = await chrome.windows.getCurrent()
          const width = 450
          const height = 380
          const left = currentWindow.left! + Math.round((currentWindow.width! - width) / 2)
          const top = currentWindow.top! + Math.round((currentWindow.height! - height) / 2)

          // 最小化弹窗，居中显示
          await chrome.windows.create({
            url,
            type: "popup",
            width,
            height,
            left,
            top,
            focused: true,
          })

          sendResponse({ success: true })
        } catch (err) {
          console.error("Request permissions flow failed:", err)
          sendResponse({ success: false, error: (err as Error).message })
        }
      })()
      break

    case MSG_OPEN_OPTIONS_PAGE:
      ;(async () => {
        try {
          const optionsUrl = chrome.runtime.getURL("tabs/options.html")
          // 直接创建新标签页（不需要 tabs 权限）
          await chrome.tabs.create({
            url: optionsUrl,
            active: true,
          })
          sendResponse({ success: true })
        } catch (err) {
          console.error("Open options page failed:", err)
          sendResponse({ success: false, error: (err as Error).message })
        }
      })()
      break

    case MSG_OPEN_URL:
      ;(async () => {
        try {
          const { url } = message as any
          await chrome.tabs.create({
            url,
            active: true,
          })
          sendResponse({ success: true })
        } catch (err) {
          console.error("Open URL failed:", err)
          sendResponse({ success: false, error: (err as Error).message })
        }
      })()
      break

    case MSG_PREPARE_STORAGE_RESET:
      ;(async () => {
        try {
          const tabs = await queryOphelTabs()
          await broadcastToTabs(tabs, { type: MSG_PREPARE_STORAGE_RESET })
          sendResponse({ success: true, tabs: tabs.length })
        } catch (err) {
          console.error("Prepare storage reset failed:", err)
          sendResponse({ success: false, error: (err as Error).message })
        }
      })()
      break

    case MSG_CLEAR_ALL_DATA:
      ;(async () => {
        try {
          const dynamicMatches = await sitePackRegistrationManager.getRegisteredMatchPatterns()
          const tabs = await queryOphelTabs(dynamicMatches)
          await sitePackRegistrationManager.clearAll()
          await broadcastToTabs(tabs, { type: MSG_CLEAR_ALL_DATA })
          sendResponse({ success: true, tabs: tabs.length })
        } catch (err) {
          console.error("Clear all data runtime cleanup failed:", err)
          sendResponse({ success: false, error: (err as Error).message })
        }
      })()
      break

    case MSG_RESTORE_DATA:
      ;(async () => {
        try {
          const registrationResult = await sitePackRegistrationManager.reconcile()
          const tabs = await queryOphelTabs(registrationResult.activeOrigins)
          await broadcastToTabs(tabs, { type: MSG_RESTORE_DATA })
          sendResponse({
            success: true,
            tabs: tabs.length,
            activeOrigins: registrationResult.activeOrigins,
            missingPermissionOrigins: registrationResult.missingPermissionOrigins,
          })
        } catch (err) {
          console.error("Restore data reconciliation failed:", err)
          sendResponse({ success: false, error: (err as Error).message })
        }
      })()
      break

    case MSG_SET_CLAUDE_SESSION_KEY:
      ;(async () => {
        try {
          const { key } = message as any

          if (key) {
            // 设置cookie
            await chrome.cookies.set({
              url: "https://claude.ai",
              name: "sessionKey",
              value: key,
              domain: ".claude.ai",
              path: "/",
              secure: true,
              sameSite: "lax",
            })
          } else {
            // 移除cookie(使用默认)
            await chrome.cookies.remove({
              url: "https://claude.ai",
              name: "sessionKey",
            })
          }

          // 优先只刷新发起请求的 Claude 标签页，避免打断其他标签页的浏览与草稿；
          // 消息来自选项页等非 Claude 页面时，回退到刷新全部 Claude 标签页
          const senderClaudeTabId = sender.tab?.url?.startsWith("https://claude.ai/")
            ? sender.tab.id
            : undefined
          let reloadedTabs = 0
          if (senderClaudeTabId) {
            await chrome.tabs.reload(senderClaudeTabId)
            reloadedTabs = 1
          } else {
            const claudeTabs = await chrome.tabs.query({ url: "*://claude.ai/*" })
            for (const tab of claudeTabs) {
              if (tab.id) {
                await chrome.tabs.reload(tab.id)
              }
            }
            reloadedTabs = claudeTabs.length
          }

          sendResponse({ success: true, reloadedTabs })
        } catch (err) {
          console.error("Set Claude SessionKey failed:", err)
          sendResponse({ success: false, error: (err as Error).message })
        }
      })()
      break

    case MSG_SWITCH_NEXT_CLAUDE_KEY:
      ;(async () => {
        try {
          // 1. 获取所有 keys 和当前 ID
          // Zustand persist 存储结构: { state: { keys: [], currentKeyId: "" }, version: 0 }
          const storageData = await localStorage.get<any>("claudeSessionKeys")
          const rawKeys = storageData?.state?.keys || []

          if (rawKeys.length === 0) {
            sendResponse({ success: false, error: "No keys found" })
            return
          }

          const currentId = storageData?.state?.currentKeyId

          // 2. 筛选可用 Keys 并排序 (Pro 优先)
          // 规则: isValid !== false (undefined 也视为可用)，优先Pro，其次按名称排序
          let availableKeys = rawKeys.filter((k: any) => k.isValid !== false)

          // 如果没有可用 Key，尝试使用所有 Key (防止死循环或无法切换)
          if (availableKeys.length === 0) {
            availableKeys = [...rawKeys]
          }

          // 排序: Pro 优先，然后是名称
          availableKeys.sort((a: any, b: any) => {
            const isAPro = a.accountType?.toLowerCase()?.includes("pro")
            const isBPro = b.accountType?.toLowerCase()?.includes("pro")
            if (isAPro && !isBPro) return -1
            if (!isAPro && isBPro) return 1
            return a.name.localeCompare(b.name)
          })

          // 3. 找到下一个 Key
          // 在排序后的列表里找当前 Key 的位置
          const currentIndex = availableKeys.findIndex((k: any) => k.id === currentId)

          // 如果只有一个 Key 且当前正在使用它，则不执行切换
          if (availableKeys.length === 1 && currentIndex !== -1) {
            sendResponse({ success: false, error: "claudeOnlyOneKey" })
            return
          }

          let nextIndex = 0
          if (currentIndex !== -1) {
            nextIndex = (currentIndex + 1) % availableKeys.length
          }
          // 如果当前 Key 不在可用列表中（比如失效了），默认切换到排序后的第一个（Pro）

          const nextKey = availableKeys[nextIndex]
          if (!nextKey) {
            sendResponse({ success: false, error: "Next key not found" })
            return
          }

          // 4. 设置 Cookie
          if (nextKey.key) {
            await chrome.cookies.set({
              url: "https://claude.ai",
              name: "sessionKey",
              value: nextKey.key,
              domain: ".claude.ai",
              path: "/",
              secure: true,
              sameSite: "lax",
            })
          }

          // 5. 更新存储中的当前 Key ID (以保持状态一致)
          if (storageData?.state) {
            storageData.state.currentKeyId = nextKey.id
            await localStorage.set("claudeSessionKeys", storageData)
          }

          // 6. 跳转到首页 (而非刷新)
          // 优先只处理发起请求的 Claude 标签页，避免丢弃其他标签页的对话与草稿；
          // 消息来自非 Claude 页面时回退到全量处理
          const senderClaudeTabId = sender.tab?.url?.startsWith("https://claude.ai/")
            ? sender.tab.id
            : undefined
          if (senderClaudeTabId) {
            await chrome.tabs.update(senderClaudeTabId, { url: "https://claude.ai/" })
          } else {
            const claudeTabs = await chrome.tabs.query({ url: "*://claude.ai/*" })
            for (const tab of claudeTabs) {
              if (tab.id) {
                await chrome.tabs.update(tab.id, { url: "https://claude.ai/" })
              }
            }
          }

          sendResponse({ success: true, keyName: nextKey.name })
        } catch (err) {
          console.error("Switch Claude SessionKey failed:", err)
          sendResponse({ success: false, error: (err as Error).message })
        }
      })()
      break

    case MSG_TEST_CLAUDE_TOKEN:
      // 测试Claude Token有效性
      // 由于浏览器 fetch API 无法手动设置 Cookie header，需要临时设置 cookie 后使用 credentials: include
      ;(async () => {
        let originalCookie: chrome.cookies.Cookie | null = null

        try {
          const { sessionKey } = message as any

          // 1. 备份当前的 sessionKey cookie
          const existingCookies = await chrome.cookies.getAll({
            url: "https://claude.ai",
            name: "sessionKey",
          })
          originalCookie = existingCookies.length > 0 ? existingCookies[0] : null

          // 2. 临时设置待测试的 sessionKey cookie
          await chrome.cookies.set({
            url: "https://claude.ai",
            name: "sessionKey",
            value: sessionKey,
            domain: ".claude.ai",
            path: "/",
            secure: true,
            sameSite: "lax",
          })

          // 3. 发起请求（使用 credentials: include 让浏览器自动携带 cookie）
          const response = await fetch("https://claude.ai/api/organizations", {
            method: "GET",
            headers: {
              Accept: "application/json",
              "Cache-Control": "no-cache",
            },
            credentials: "include",
          })

          // 4. 恢复原来的 cookie
          if (originalCookie) {
            await chrome.cookies.set({
              url: "https://claude.ai",
              name: "sessionKey",
              value: originalCookie.value,
              domain: ".claude.ai",
              path: "/",
              secure: true,
              sameSite: "lax",
            })
          } else {
            // 原来没有 cookie，删除临时设置的
            await chrome.cookies.remove({
              url: "https://claude.ai",
              name: "sessionKey",
            })
          }

          // 5. 处理响应
          if (!response.ok) {
            sendResponse({
              success: true,
              isValid: false,
              error: `HTTP ${response.status}`,
            })
            return
          }

          const responseText = await response.text()

          // 检查 unauthorized
          if (responseText.toLowerCase().includes("unauthorized")) {
            sendResponse({
              success: true,
              isValid: false,
              error: "Unauthorized",
            })
            return
          }

          // 检查空响应
          if (!responseText.trim()) {
            sendResponse({
              success: true,
              isValid: false,
              error: "Empty response",
            })
            return
          }

          // 解析 JSON
          let orgs
          try {
            orgs = JSON.parse(responseText)
          } catch {
            sendResponse({
              success: true,
              isValid: false,
              error: "Invalid JSON",
            })
            return
          }

          if (!orgs || !Array.isArray(orgs) || orgs.length === 0) {
            sendResponse({
              success: true,
              isValid: false,
              error: "No organizations",
            })
            return
          }

          // 识别账号类型（参考油猴脚本的逻辑）
          const org = orgs[0]
          const tier = org?.rate_limit_tier
          const capabilities = org?.capabilities || []
          const apiDisabledReason = org?.api_disabled_reason

          let accountType = "Unknown"
          if (tier === "default_claude_max_5x") {
            accountType = "Max(5x)"
          } else if (tier === "default_claude_max_20x") {
            accountType = "Max(20x)"
          } else if (tier === "default_claude_ai") {
            accountType = "Free"
          } else if (tier === "auto_api_evaluation") {
            accountType = apiDisabledReason === "out_of_credits" ? "API(无额度)" : "API"
          } else if (capabilities.includes("claude_max")) {
            accountType = "Max"
          } else if (capabilities.includes("api")) {
            accountType = "API"
          } else if (capabilities.includes("chat")) {
            accountType = "Free"
          }

          sendResponse({
            success: true,
            isValid: true,
            accountType,
          })
        } catch (err) {
          // 确保即使出错也恢复原 cookie
          try {
            if (originalCookie) {
              await chrome.cookies.set({
                url: "https://claude.ai",
                name: "sessionKey",
                value: originalCookie.value,
                domain: ".claude.ai",
                path: "/",
                secure: true,
                sameSite: "lax",
              })
            }
          } catch {
            // 忽略恢复失败
          }

          console.error("Test Claude Token failed:", err)
          sendResponse({
            success: true,
            isValid: false,
            error: (err as Error).message,
          })
        }
      })()
      break

    case MSG_GET_CLAUDE_SESSION_KEY:
      // 获取Claude SessionKey Cookie
      ;(async () => {
        try {
          const cookies = await chrome.cookies.getAll({
            url: "https://claude.ai",
            name: "sessionKey",
          })

          if (cookies && cookies.length > 0) {
            sendResponse({
              success: true,
              sessionKey: cookies[0].value,
            })
          } else {
            sendResponse({
              success: false,
              error: "未找到sessionKey Cookie",
            })
          }
        } catch (err) {
          console.error("Get Claude SessionKey failed:", err)
          sendResponse({
            success: false,
            error: (err as Error).message,
          })
        }
      })()
      break

    case MSG_CHECK_CLAUDE_GENERATING:
      // 检测 claude.ai 页面是否正在生成（向所有 claude.ai 标签页查询）
      ;(async () => {
        try {
          // 查找所有 claude.ai 标签页
          const claudeTabs = await chrome.tabs.query({ url: "*://claude.ai/*" })

          if (claudeTabs.length === 0) {
            // 没有打开 claude.ai，安全
            sendResponse({ success: true, isGenerating: false })
            return
          }

          // 向每个标签页发送查询消息
          // 只要有一个正在生成，就返回 true
          let isGenerating = false

          for (const tab of claudeTabs) {
            if (!tab.id) continue
            try {
              const result = await chrome.tabs.sendMessage(tab.id, {
                type: "CHECK_IS_GENERATING",
              })
              if (result?.isGenerating) {
                isGenerating = true
                break
              }
            } catch {
              // 标签页可能没有内容脚本，忽略
            }
          }

          sendResponse({ success: true, isGenerating })
        } catch (err) {
          console.error("Check Claude generating failed:", err)
          // 出错时返回不确定，默认允许
          sendResponse({ success: true, isGenerating: false })
        }
      })()
      break

    case MSG_GET_AISTUDIO_MODELS:
      // 获取 AI Studio 模型列表（从 content script 获取）
      ;(async () => {
        try {
          const aistudioTabs = await chrome.tabs.query({
            url: "*://aistudio.google.com/*",
          })

          if (aistudioTabs.length === 0) {
            sendResponse({
              success: false,
              error: "NO_AISTUDIO_TAB",
              message: "请先打开 AI Studio 页面",
            })
            return
          }

          const tab = aistudioTabs[0]
          if (!tab.id) {
            sendResponse({ success: false, error: "INVALID_TAB" })
            return
          }

          try {
            const result = await chrome.tabs.sendMessage(tab.id, {
              type: "GET_MODEL_LIST",
            })
            sendResponse(result)
          } catch (err) {
            console.error("Send message to AI Studio tab failed:", err)
            sendResponse({
              success: false,
              error: "SEND_MESSAGE_FAILED",
              message: (err as Error).message,
            })
          }
        } catch (err) {
          console.error("Get AI Studio models failed:", err)
          sendResponse({ success: false, error: (err as Error).message })
        }
      })()
      break

    default:
      sendResponse({ success: false, error: "Unknown message type" })
  }

  return true // 保持消息通道打开
})

export {}
