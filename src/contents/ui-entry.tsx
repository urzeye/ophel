import cssText from "data-text:~style.css"
import conversationsCssText from "data-text:~styles/conversations.css"
import type { PlasmoCSConfig, PlasmoMountShadowHost } from "plasmo"
import releaseNotesCssUrl from "url:~styles/release-notes.css"
import settingsCssUrl from "url:~styles/settings.css"
import React from "react"

import { getAdapter, getEffectiveAdapter, registryReady } from "~adapters"
import type { SiteAdapter } from "~adapters/base"
import { App } from "~components/App"
import "~core/extension-bootstrap"
import { startPageUrlChangeBroadcaster } from "~core/page-url-change-broadcaster"
import { useSettingsStore } from "~stores/settings-store"
import { applyOphelPlatformFontClass } from "~utils/font"
import { initI18n } from "~utils/i18n"
import { matchesHiddenPath } from "~utils/hidden-paths"
import { EVENT_PAGE_URL_CHANGE } from "~utils/messaging"
import { registerPanelLazyStyles } from "~utils/panel-lazy-styles"

export const config: PlasmoCSConfig = {
  matches: [
    "https://gemini.google.com/*",
    "https://notebook.google.com/*",
    "https://business.gemini.google/*",
    "https://aistudio.google.com/*",
    "https://grok.com/*",
    "https://chat.openai.com/*",
    "https://chatgpt.com/*",
    "https://claude.ai/*",
    "https://www.doubao.com/*",
    "https://www.dola.com/*",
    "https://ima.qq.com/*",
    "https://chat.deepseek.com/*",
    "https://www.kimi.com/*",
    "https://www.kimi.ai/*",
    "https://chatglm.cn/*",
    "https://chat.qwen.ai/*",
    "https://www.qianwen.com/*",
    "https://qianwen.com/*",
    "https://yuanbao.tencent.com/*",
    "https://chat.z.ai/*",
    "https://zchat.z.ai/*",
    "https://www.zchat.z.ai/*",
  ],
  run_at: "document_idle",
}

window.__ophelUiEntryLoaded = true

registerPanelLazyStyles({
  settings: settingsCssUrl,
  "release-notes": releaseNotesCssUrl,
})

export const getStyle = () => {
  const style = document.createElement("style")

  // 注入 Inter 字体（仅扩展版；油猴版无此 @font-face，自动回退到 system-ui）
  const interFontUrl = chrome.runtime.getURL("assets/fonts/InterVariable.woff2")
  const interFontFace = `
@font-face {
  font-family: 'Inter';
  font-style: normal;
  font-weight: 100 900;
  font-display: swap;
  src: url('${interFontUrl}') format('woff2');
  unicode-range:
    U+0000-02FF, U+0304, U+0308, U+0329,
    U+0370-03FF, U+1D00-1DBF, U+1E00-1EFF, U+1F00-1FFF,
    U+0400-052F, U+1C80-1C88, U+2116, U+2DE0-2DFF, U+A640-A69F,
    U+1EA0-1EF9, U+20AB,
    U+2000-206F, U+20A0-20C0, U+20AC, U+2113, U+2122, U+2191, U+2193,
    U+2212, U+2215, U+2C60-2C7F, U+A720-A7FF, U+FEFF, U+FFFD;
}
`

  // 读取缓存的主题 CSS，预注入到 Shadow DOM 初始样式，避免主题闪烁（FOUC）
  let earlyThemeCSS = ""
  try {
    earlyThemeCSS = localStorage.getItem("ophel_ext_theme_cache") || ""
  } catch {}

  style.textContent =
    interFontFace +
    "\n" +
    cssText +
    "\n" +
    conversationsCssText +
    (earlyThemeCSS ? "\n" + earlyThemeCSS : "")
  return style
}

/**
 * 自定义 Shadow Host 挂载位置
 *
 * 默认挂载到 document.body（大多数站点）
 * ChatGPT / Grok 特殊处理：延迟挂载 + MutationObserver 监控重挂载
 * 因为这些站点的 React Hydration 会清除 body 下的非预期元素
 */
export const mountShadowHost: PlasmoMountShadowHost = ({
  shadowHost,
  anchor: _anchor,
  mountState: _mountState,
}) => {
  const hostname = window.location.hostname
  applyOphelPlatformFontClass(shadowHost)
  if (hostname.includes("chatglm.cn")) {
    shadowHost.classList.add("gh-site-chatglm")
  }
  // ChatGPT、Claude 和 Grok 都是 Next.js 应用，需要延迟挂载
  const needsDelayedMount =
    hostname.includes("chatgpt.com") ||
    hostname.includes("chat.openai.com") ||
    hostname.includes("grok.com") ||
    hostname.includes("claude.ai") ||
    hostname.includes("deepseek.com") ||
    hostname.includes("yuanbao.tencent.com")

  const doMount = () => {
    if (!shadowHost.parentElement) {
      document.body.appendChild(shadowHost)
      // 延迟挂载站点（ChatGPT/Claude/Grok/DeepSeek/Yuanbao）挂入 body 后主动通知 ThemeManager 与 LayoutManager 补同步
      window.dispatchEvent(new CustomEvent("ophel:shadowHostMounted"))
    }
  }

  if (needsDelayedMount) {
    // Next.js 站点需要延迟挂载，等待 React Hydration 完成
    // 使用多次延迟尝试，确保挂载成功
    const delays = [500, 1000, 2000, 3000]
    delays.forEach((delay) => {
      setTimeout(doMount, delay)
    })

    // 使用 MutationObserver 持续监控，如果被移除则重新挂载
    const observer = new MutationObserver(() => {
      if (!shadowHost.parentElement) {
        doMount()
      }
    })
    observer.observe(document.body, { childList: true, subtree: false })

    // 挂载窗口结束后停止观察，避免长期监听 body 的 childList 变化。
    // 若届时仍未挂载（异常情况），保留 observer 继续兜底。
    setTimeout(
      () => {
        if (shadowHost.parentElement) {
          observer.disconnect()
        }
      },
      Math.max(...delays) + 2000,
    )
  } else {
    // 其他站点直接挂载到 body
    doMount()
  }
}

const PlasmoApp = () => {
  const [isRegistryReady, setIsRegistryReady] = React.useState(false)
  const [adapter, setAdapter] = React.useState<SiteAdapter | null>(() => getAdapter())
  // SPA 路由切换后重算路径：同站内导航不会改变适配器实例，需要独立的状态驱动重渲染
  const [pathname, setPathname] = React.useState(() => window.location.pathname)
  const settingsHydrated = useSettingsStore((state) => state._hasHydrated)
  const disabledSites = useSettingsStore((state) => state.settings.disabledSites)
  const hiddenPaths = useSettingsStore((state) => state.settings.hiddenPaths)
  // 内置适配器被停用时跳过，允许已安装的 SitePack 接管同站点
  const effectiveAdapter = adapter && settingsHydrated ? getEffectiveAdapter(disabledSites) : null
  // 当前页面命中该站点的隐藏规则时不挂载 UI；离开这些页面会自动恢复
  const isPageHidden = effectiveAdapter
    ? matchesHiddenPath(hiddenPaths[effectiveAdapter.getSiteSettingsKey()], pathname)
    : false

  React.useEffect(() => {
    let mounted = true
    // 语言资源与适配器注册表并行加载，两者就绪后才允许首帧渲染
    void Promise.all([registryReady(), initI18n()])
      .then(() => {
        if (mounted) {
          setIsRegistryReady(true)
          setAdapter(getAdapter())
        }
      })
      .catch((error) => {
        console.error("[Ophel] Failed to initialize adapter registry:", error)
      })
    return () => {
      mounted = false
    }
  }, [])

  React.useEffect(() => {
    const stopBroadcaster = startPageUrlChangeBroadcaster()

    const handleUrlChange = () => {
      setPathname(window.location.pathname)
      const nextAdapter = getAdapter()
      setAdapter((prev) => (prev === nextAdapter ? prev : nextAdapter))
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
  }, [])

  // 设置 hydration 完成前不渲染，避免停用站点上面板闪现
  if (!isRegistryReady || !settingsHydrated || !effectiveAdapter || isPageHidden) return null
  return <App key={effectiveAdapter.getSiteInstanceKey()} adapter={effectiveAdapter} />
}

export default PlasmoApp
