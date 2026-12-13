import {
  isSiteMatchPatternOriginPattern,
  siteMatchPatternMatchesUrl,
} from "~adapters/declarative/match-pattern"
import type { PackManager } from "~core/pack-manager"
import { MSG_PERMISSION_REQUEST_RESULT } from "~utils/messaging"

import { extensionCapabilities } from "./browser-policy"
import {
  createSitePackRegistrationManager,
  SITE_PACK_DYNAMIC_SCRIPT_ID_PREFIX,
  type ManifestContentScriptDescriptor,
  type SitePackOriginPermissionRequestContext,
} from "./site-pack-registration"
import { extensionStorage } from "./storage"

const SITE_PACK_PERMISSION_WINDOW_TIMEOUT_MS = 120_000
const SITE_PACK_PERMISSION_WINDOW_WIDTH = 480
const SITE_PACK_PERMISSION_WINDOW_HEIGHT = 480
const pendingGoogleActivations = new Set<string | number>()

// 动态注册只在文档加载时执行。普通搜索页通过 SPA 进入 AI 模式时，补注入已授权的同一组脚本。
export async function activateGoogleAiMode(tabId: number, href: string): Promise<void> {
  const url = new URL(href)
  if (url.pathname !== "/search" || !url.searchParams.getAll("udm").includes("50")) return
  const registered = await chrome.scripting.getRegisteredContentScripts()
  const matchesRoute = (script: chrome.scripting.RegisteredContentScript, target: URL) =>
    script.matches?.some(
      (pattern) =>
        !isSiteMatchPatternOriginPattern(pattern) && siteMatchPatternMatchesUrl(target, pattern),
    )
  const scripts = registered.filter(
    (script) =>
      script.id.startsWith(SITE_PACK_DYNAMIC_SCRIPT_ID_PREFIX) && matchesRoute(script, url),
  )
  if (!scripts.length) return

  const [page] = await chrome.scripting.executeScript({
    target: { tabId },
    func: (expectedUrl: string) => {
      if (location.href !== expectedUrl || window.__ophelUiEntryLoaded) return null
      return { initialUrl: performance.getEntriesByType("navigation")[0]?.name }
    },
    args: [href],
  })
  if (!page?.result) return
  // 加载期间 Google 可能改写查询参数。初始地址已命中注册规则时，仍由 document_idle 接管。
  if (page.result.initialUrl) {
    const initialUrl = new URL(page.result.initialUrl)
    if (scripts.some((script) => matchesRoute(script, initialUrl))) return
  }
  const documentId =
    "documentId" in page && typeof page.documentId === "string" ? page.documentId : null
  const key = documentId ?? tabId
  if (pendingGoogleActivations.has(key)) return
  pendingGoogleActivations.add(key)
  try {
    const target = documentId ? { tabId, documentIds: [documentId] } : { tabId }
    // 先安装主世界钩子，再启动依赖它们的 UI 和核心模块。
    scripts.sort((a, b) => Number(b.world === "MAIN") - Number(a.world === "MAIN"))
    for (const script of scripts) {
      if (script.css?.length) await chrome.scripting.insertCSS({ target, files: script.css })
      if (script.js?.length) {
        await chrome.scripting.executeScript({ target, world: script.world, files: script.js })
      }
    }
  } finally {
    pendingGoogleActivations.delete(key)
  }
}

type PermissionAddedListener = Parameters<typeof chrome.permissions.onAdded.addListener>[0]
type RuntimeMessageListener = Parameters<typeof chrome.runtime.onMessage.addListener>[0]

const getPermissionAddedEvent = () =>
  chrome.permissions.onAdded as typeof chrome.permissions.onAdded & {
    removeListener(callback: PermissionAddedListener): void
  }

const isPermRequestSender = (sender: chrome.runtime.MessageSender): boolean => {
  if (sender.id !== chrome.runtime.id || typeof sender.url !== "string") return false
  const base = chrome.runtime.getURL("tabs/perm-request.html")
  return (
    sender.url === base || sender.url.startsWith(`${base}?`) || sender.url.startsWith(`${base}#`)
  )
}

const getPermissionWindowPosition = async (): Promise<{
  left?: number
  top?: number
}> => {
  const currentWindow = await chrome.windows.getCurrent()
  return {
    ...(currentWindow.left !== undefined && currentWindow.width !== undefined
      ? {
          left:
            currentWindow.left +
            Math.round((currentWindow.width - SITE_PACK_PERMISSION_WINDOW_WIDTH) / 2),
        }
      : {}),
    ...(currentWindow.top !== undefined && currentWindow.height !== undefined
      ? {
          top:
            currentWindow.top +
            Math.round((currentWindow.height - SITE_PACK_PERMISSION_WINDOW_HEIGHT) / 2),
        }
      : {}),
  }
}

const waitForPermissionWindow = async (
  windowId: number,
  origins: readonly string[],
): Promise<boolean> =>
  new Promise<boolean>((resolve, reject) => {
    const permissionAddedEvent = getPermissionAddedEvent()
    let settled = false

    const cleanup = () => {
      permissionAddedEvent.removeListener(handlePermissionAdded)
      chrome.windows.onRemoved.removeListener(handleWindowRemoved)
      clearTimeout(timeoutId)
    }

    const finish = (granted: boolean) => {
      if (settled) return
      settled = true
      cleanup()
      resolve(granted)
    }

    const verify = async (finishWhenMissing: boolean) => {
      try {
        const granted = await chrome.permissions.contains({ origins: [...origins] })
        if (granted || finishWhenMissing) finish(granted)
      } catch (error) {
        if (settled) return
        settled = true
        cleanup()
        reject(error)
      }
    }

    const handlePermissionAdded = () => {
      void verify(false)
    }

    const handleWindowRemoved = (removedWindowId: number) => {
      if (removedWindowId === windowId) void verify(true)
    }

    const handleTimeout = async () => {
      try {
        await chrome.windows.remove(windowId)
        await verify(true)
      } catch (error) {
        console.error("[Ophel] Failed to close timed-out SitePack permission window:", error)
        finish(false)
      }
    }

    const timeoutId = setTimeout(() => void handleTimeout(), SITE_PACK_PERMISSION_WINDOW_TIMEOUT_MS)
    permissionAddedEvent.addListener(handlePermissionAdded)
    chrome.windows.onRemoved.addListener(handleWindowRemoved)
    void verify(false)
  })

// 单窗口浏览器不支持独立 popup 窗口，改用新标签页打开授权页并通过权限变更或回传消息结束等待
const waitForPermissionTab = async (
  requestId: string,
  origins: readonly string[],
): Promise<boolean> =>
  new Promise<boolean>((resolve, reject) => {
    const permissionAddedEvent = getPermissionAddedEvent()
    let settled = false

    const cleanup = () => {
      permissionAddedEvent.removeListener(handlePermissionAdded)
      chrome.runtime.onMessage.removeListener(handleRuntimeMessage)
      clearTimeout(timeoutId)
    }

    const finish = (granted: boolean) => {
      if (settled) return
      settled = true
      cleanup()
      resolve(granted)
    }

    const verify = async (finishWhenMissing: boolean) => {
      try {
        const granted = await chrome.permissions.contains({ origins: [...origins] })
        if (granted || finishWhenMissing) finish(granted)
      } catch (error) {
        if (settled) return
        settled = true
        cleanup()
        reject(error)
      }
    }

    const handlePermissionAdded = () => void verify(false)

    const handleRuntimeMessage: RuntimeMessageListener = (message, sender) => {
      if (
        !isPermRequestSender(sender) ||
        message?.type !== MSG_PERMISSION_REQUEST_RESULT ||
        message?.requestId !== requestId
      ) {
        return
      }
      void verify(true)
    }

    const timeoutId = setTimeout(() => void verify(true), SITE_PACK_PERMISSION_WINDOW_TIMEOUT_MS)
    permissionAddedEvent.addListener(handlePermissionAdded)
    chrome.runtime.onMessage.addListener(handleRuntimeMessage)
    void verify(false)
  })

export const requestSitePackOrigins = async (
  context: SitePackOriginPermissionRequestContext,
  origins: readonly string[],
): Promise<boolean> => {
  const params = new URLSearchParams({
    type: "sitePack",
    name: context.name,
  })
  origins.forEach((origin) => params.append("origin", origin))

  const usePopupWindow =
    extensionCapabilities.popupWindows &&
    typeof chrome.windows?.create === "function" &&
    typeof chrome.windows?.onRemoved?.addListener === "function"

  if (!usePopupWindow) {
    const requestId = crypto.randomUUID()
    params.set("requestId", requestId)
    await chrome.tabs.create({
      url: chrome.runtime.getURL(`tabs/perm-request.html?${params.toString()}`),
      active: true,
    })
    return waitForPermissionTab(requestId, origins)
  }

  const position = await getPermissionWindowPosition()
  const permissionWindow = await chrome.windows.create({
    url: chrome.runtime.getURL(`tabs/perm-request.html?${params.toString()}`),
    type: "popup",
    width: SITE_PACK_PERMISSION_WINDOW_WIDTH,
    height: SITE_PACK_PERMISSION_WINDOW_HEIGHT,
    ...position,
    focused: true,
  })
  if (permissionWindow.id === undefined) {
    throw new Error("SitePack permission window was created without an id")
  }
  return waitForPermissionWindow(permissionWindow.id, origins)
}

export const createRuntimeSitePackRegistrationManager = (packManager: PackManager) =>
  createSitePackRegistrationManager({
    packManager,
    storage: extensionStorage,
    scripting: {
      getRegisteredContentScripts: () => chrome.scripting.getRegisteredContentScripts(),
      registerContentScripts: (scripts) => chrome.scripting.registerContentScripts(scripts),
      unregisterContentScripts: (filter) => chrome.scripting.unregisterContentScripts(filter),
    },
    permissions: {
      contains: (origins) => chrome.permissions.contains({ origins }),
      remove: (origins) => chrome.permissions.remove({ origins }),
    },
    getManifestContentScripts: () =>
      (chrome.runtime.getManifest().content_scripts ?? []) as ManifestContentScriptDescriptor[],
    requestOrigins: requestSitePackOrigins,
  })
