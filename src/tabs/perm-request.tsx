/**
 * 最小化权限请求页面
 * 专用于请求可选权限，尺寸小（400x300），授权后自动关闭
 *
 * URL 参数：
 * - type: allUrls | webdavOrigin | notifications | cookies | sitePack
 * - origin: WebDAV 服务器的访问模式或 SitePack 域名
 */
import React, { useCallback, useEffect, useRef, useState } from "react"

import { isSiteMatchPatternOriginPattern } from "~adapters/declarative/match-pattern"
import { CheckIcon, ClearIcon, ShieldCheckIcon } from "~components/icons"
import { Button } from "~components/ui"
import { platform } from "~platform"
import { useSettingsHydrated, useSettingsStore } from "~stores/settings-store"
import { SafariWebsiteAccessGuide } from "~tabs/options/components/SafariWebsiteAccessGuide"
import { getPlatformFontFamily } from "~utils/font"
import { initI18n, setLanguage, t } from "~utils/i18n"
import { MSG_PERMISSION_REQUEST_RESULT, sendToBackground } from "~utils/messaging"

import "~styles/settings.css"

// 授权指引展开后允许滚动，避免小窗口截断操作。
const PERM_PAGE_STYLES = `
  html, body {
    overflow-x: hidden;
    margin: 0;
    padding: 0;
    min-height: 100%;
  }
`

// 权限配置
const PERMISSION_CONFIGS = {
  allUrls: {
    titleKey: "permAllUrlsTitle",
    descKey: "permAllUrlsDesc",
    deniedKey: "permissionDenied",
    origins: ["<all_urls>"],
    permissions: [] as string[],
  },
  webdavOrigin: {
    titleKey: "permWebdavTitle",
    descKey: "permWebdavDesc",
    deniedKey: "permissionDenied",
    origins: [] as string[],
    permissions: [] as string[],
  },
  notifications: {
    titleKey: "permNotifyTitle",
    descKey: "permNotifyDesc",
    deniedKey: "permissionDenied",
    origins: [] as string[],
    permissions: ["notifications"],
  },
  cookies: {
    titleKey: "permCookiesTitle",
    descKey: "permCookiesDesc",
    deniedKey: "permissionDenied",
    origins: [] as string[],
    permissions: ["cookies"],
  },
}

type PermissionType = keyof typeof PERMISSION_CONFIGS

interface PermissionRequestConfig {
  type: PermissionType | "sitePack"
  titleKey: string
  descKey: string
  deniedKey: string
  descParams?: Record<string, string>
  origins: string[]
  permissions: string[]
}

const readPermissionRequestConfig = (): PermissionRequestConfig => {
  const params = new URLSearchParams(window.location.search)
  if (params.get("type") === "sitePack") {
    const origins = Array.from(
      new Set(params.getAll("origin").filter(isSiteMatchPatternOriginPattern)),
    ).sort((left, right) => left.localeCompare(right))
    return {
      type: "sitePack",
      titleKey: "sitePacksPermissionTitle",
      descKey: "sitePacksPermissionDesc",
      deniedKey: "sitePacksPermissionDenied",
      descParams: {
        name: params.get("name")?.trim() || "SitePack",
        origins: origins.join(", "),
      },
      origins,
      permissions: [],
    }
  }

  const type = params.get("type") as PermissionType
  const permissionType = type && type in PERMISSION_CONFIGS ? type : "allUrls"
  const config: PermissionRequestConfig = {
    type: permissionType,
    ...PERMISSION_CONFIGS[permissionType],
  }
  if (permissionType === "webdavOrigin") {
    const origin = params.get("origin")
    config.origins = origin && isSiteMatchPatternOriginPattern(origin) ? [origin] : []
  }
  return config
}

const PermissionRequestPage: React.FC = () => {
  const [status, setStatus] = useState<"pending" | "granted" | "denied">("pending")
  const [config] = useState(readPermissionRequestConfig)
  const [requestId] = useState(() => new URLSearchParams(window.location.search).get("requestId"))
  const reportedRef = useRef(false)
  const [requestingScope, setRequestingScope] = useState<"default" | "allUrls" | null>(null)
  const [checkFailed, setCheckFailed] = useState(false)
  const [allUrlsDeclined, setAllUrlsDeclined] = useState(false)
  const checking = requestingScope !== null
  const browserManagedHostPermissions = platform.hasCapability("browserManagedHostPermissions")
  const browserManagedRequest =
    browserManagedHostPermissions && (config.type === "allUrls" || config.type === "webdavOrigin")
  const showAllWebsitesDescription = browserManagedRequest && config.type === "allUrls"
  const showSitePackAllUrlsOption = config.type === "sitePack" && !browserManagedHostPermissions
  const [_langReady, setLangReady] = useState(false)
  const { settings } = useSettingsStore()
  const isHydrated = useSettingsHydrated()

  const notifyPermissionResult = useCallback(
    (granted: boolean) => {
      if (!requestId || reportedRef.current) return
      reportedRef.current = true
      void sendToBackground({
        type: MSG_PERMISSION_REQUEST_RESULT,
        requestId,
        granted,
      }).catch(() => {})
    },
    [requestId],
  )

  // 初始化语言
  useEffect(() => {
    if (isHydrated) {
      let cancelled = false
      // 等语言资源加载完成后再标记就绪，避免非英语用户看到英文闪帧
      void initI18n().then(() => {
        if (cancelled) return
        if (settings?.language) {
          setLanguage(settings.language)
        }
        // 语言设置完成后标记为就绪，触发重渲染
        setLangReady(true)
      })
      return () => {
        cancelled = true
      }
    }
  }, [isHydrated, settings?.language])

  // 注入权限请求页的文档布局样式。
  useEffect(() => {
    const style = document.createElement("style")
    style.textContent = PERM_PAGE_STYLES
    document.head.appendChild(style)
    return () => {
      document.head.removeChild(style)
    }
  }, [])

  // 无效请求（如 sitePack 的 origin 参数全部被过滤）直接按失败处理，
  // 不展示一个点击后才会报错的空授权弹窗。
  useEffect(() => {
    if (config.origins.length > 0 || config.permissions.length > 0) return
    console.error("[PermRequest] Permission request contains no valid origins or permissions")
    notifyPermissionResult(false)
    setStatus("denied")
    const timer = setTimeout(() => {
      window.close()
    }, 1000)
    return () => clearTimeout(timer)
  }, [config, notifyPermissionResult])

  // 请求权限
  const handleRequest = async () => {
    setRequestingScope("default")
    setCheckFailed(false)
    setAllUrlsDeclined(false)
    try {
      if (config.origins.length === 0 && config.permissions.length === 0) {
        throw new Error("Permission request contains no valid permissions")
      }
      console.debug("[PermRequest] Requesting permissions:", {
        origins: config.origins,
        permissions: config.permissions,
      })
      const query = {
        origins: config.origins.length > 0 ? config.origins : undefined,
        permissions: config.permissions.length > 0 ? config.permissions : undefined,
      }
      // Safari 的网站访问在系统设置中管理；刷新只核验本次请求的范围。
      if (!browserManagedRequest) await chrome.permissions.request(query)
      const granted = await chrome.permissions.contains(query)

      if (browserManagedRequest && !granted) return

      console.debug("[PermRequest] Permission granted:", granted)
      if (granted) {
        notifyPermissionResult(true)
        setStatus("granted")
        // 延迟关闭窗口
        setTimeout(() => {
          window.close()
        }, 1500)
      } else {
        notifyPermissionResult(false)
        setStatus("denied")
        // 被拒绝时也关闭窗口
        setTimeout(() => {
          window.close()
        }, 1000)
      }
    } catch (e) {
      console.error("[PermRequest] Permission request failed:", e)
      if (browserManagedRequest) {
        setCheckFailed(true)
        return
      }
      notifyPermissionResult(false)
      setStatus("denied")
      setTimeout(() => {
        window.close()
      }, 1000)
    } finally {
      setRequestingScope(null)
    }
  }

  // 在单站点适配包授权弹窗中原地升级为全站权限：
  // 授权成功后直接覆盖当前适配包并自动关闭；取消时留在当前弹窗，仍可仅允许当前站点。
  const handleRequestAllUrls = async () => {
    setRequestingScope("allUrls")
    setAllUrlsDeclined(false)
    try {
      await chrome.permissions.request({ origins: ["<all_urls>"] })
      const covered = await chrome.permissions.contains({ origins: config.origins })
      if (covered) {
        notifyPermissionResult(true)
        setStatus("granted")
        setTimeout(() => {
          window.close()
        }, 1500)
      } else {
        setAllUrlsDeclined(true)
      }
    } catch (e) {
      console.error("[PermRequest] All-sites permission request failed:", e)
      setAllUrlsDeclined(true)
    } finally {
      setRequestingScope(null)
    }
  }

  // 取消
  const handleCancel = () => {
    notifyPermissionResult(false)
    setStatus("denied")
    setTimeout(() => {
      window.close()
    }, 500)
  }

  return (
    <div className="perm-request-page" style={{ fontFamily: getPlatformFontFamily() }}>
      <div className="perm-request-content">
        {status === "pending" && (
          <>
            {/* 图标 */}
            <div className="perm-request-icon" aria-hidden="true">
              <ShieldCheckIcon size={28} />
            </div>

            {/* 标题 */}
            <h1
              style={{
                fontSize: "18px",
                fontWeight: 600,
                marginBottom: "12px",
                color: "var(--gh-text, #1f2937)",
              }}>
              {t(showAllWebsitesDescription ? "safariWebsiteAccess" : config.titleKey)}
            </h1>

            {/* 描述 */}
            <p
              style={{
                fontSize: "14px",
                color: "var(--gh-text-secondary, #6b7280)",
                marginBottom: "24px",
                lineHeight: 1.5,
              }}>
              {t(
                showAllWebsitesDescription ? "safariWebsiteAccessDesc" : config.descKey,
                config.descParams,
              )}
            </p>

            {config.type === "webdavOrigin" && (
              <p className="perm-request-origin">{config.origins[0]}</p>
            )}

            {browserManagedRequest && (
              <>
                <div aria-live="polite" className="settings-perm-request-status">
                  {t(checkFailed ? "permissionCheckFailed" : "safariWebsiteAccessManaged")}
                </div>
                <SafariWebsiteAccessGuide showAllWebsitesHint={config.type === "allUrls"} />
              </>
            )}

            {/* 按钮 */}
            <div className="perm-request-actions">
              <Button onClick={handleCancel} disabled={checking}>
                {t("cancel")}
              </Button>
              <Button variant="primary" onClick={handleRequest} disabled={checking}>
                {t(
                  requestingScope === "default"
                    ? "refreshing"
                    : browserManagedRequest
                      ? "refreshStatus"
                      : "allow",
                )}
              </Button>
            </div>

            {showSitePackAllUrlsOption && (
              <div className="perm-request-upgrade">
                <div className="perm-request-upgrade-header">
                  <span className="perm-request-upgrade-title">{t("permissionWebdavAccess")}</span>
                  <span className="settings-perm-recommended-badge">
                    {t("permissionStronglyRecommended")}
                  </span>
                </div>
                <p className="perm-request-upgrade-desc">{t("sitePacksPermissionAllUrlsHint")}</p>
                {allUrlsDeclined && (
                  <p className="perm-request-upgrade-note" role="status">
                    {t("sitePacksPermissionAllUrlsCancelled")}
                  </p>
                )}
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={handleRequestAllUrls}
                  disabled={checking}>
                  {t(requestingScope === "allUrls" ? "refreshing" : "sitePacksPermissionAllowAll")}
                </Button>
              </div>
            )}
          </>
        )}

        {status === "granted" && (
          <>
            <div className="perm-request-icon is-success" aria-hidden="true">
              <CheckIcon size={28} />
            </div>
            <h1
              style={{
                fontSize: "18px",
                fontWeight: 600,
                color: "var(--gh-success, #10b981)",
              }}>
              {t("permissionGranted")}
            </h1>
            <p
              style={{
                fontSize: "14px",
                color: "var(--gh-text-secondary, #6b7280)",
                marginTop: "8px",
              }}>
              {t("windowClosing")}
            </p>
          </>
        )}

        {status === "denied" && (
          <>
            <div className="perm-request-icon is-danger" aria-hidden="true">
              <ClearIcon size={28} />
            </div>
            <h1
              style={{
                fontSize: "18px",
                fontWeight: 600,
                color: "var(--gh-text-danger, #ef4444)",
              }}>
              {t(config.deniedKey, config.descParams)}
            </h1>
          </>
        )}
      </div>
    </div>
  )
}

export default PermissionRequestPage
