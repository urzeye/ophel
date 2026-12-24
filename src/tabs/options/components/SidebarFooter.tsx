import React, { useCallback, useMemo, useRef } from "react"

import { SidebarCommunityLinks } from "~components/SidebarCommunityLinks"
import {
  EarthIcon,
  ThemeDarkIcon,
  ThemeLightIcon,
  ThemeSystemIcon,
  TranslateIcon,
} from "~components/icons"
import { Tooltip } from "~components/ui/Tooltip"
import { getThemeTransitionOriginFromEvent } from "~core/theme-manager"
import { useSettingsStore } from "~stores/settings-store"
import { getEffectiveLanguage, setLanguage, t } from "~utils/i18n"
import { getSiteTheme } from "~utils/storage"

import { LanguageMenu } from "./LanguageMenu"

export const SidebarFooter = ({ siteId = "_default" }: { siteId?: string }) => {
  const { settings, setSettings } = useSettingsStore()

  // 检测是否在独立 Options 页面（非 content script 环境）
  // 如果是独立页面，不显示主题切换（因为主题是按站点配置的）
  const isStandalonePage = !window.__ophelThemeManager

  const siteTheme = settings ? getSiteTheme(settings, siteId) : undefined
  const currentThemePreference = siteTheme?.mode || "light"

  // 切换主题模式
  const handleThemeModeToggle = async (
    mode: "light" | "dark" | "system",
    event?: React.MouseEvent<HTMLButtonElement>,
  ) => {
    if (currentThemePreference === mode) return

    const themeManager = window.__ophelThemeManager
    if (themeManager?.setMode) {
      await themeManager.setMode(mode, getThemeTransitionOriginFromEvent(event))
    } else {
      // 尝试调用 themeManager，如果失败则手动更新 settings
      const sites = settings?.theme?.sites || {}
      const currentSite = settings ? getSiteTheme(settings, siteId) : undefined

      setSettings({
        theme: {
          ...settings?.theme,
          sites: {
            ...sites,
            [siteId]: {
              lightStyleId: "google-gradient",
              darkStyleId: "classic-dark",
              ...currentSite,
              mode,
            },
          },
        },
      })
    }
  }

  // 切换语言
  const handleLanguageChange = (lang: string) => {
    setSettings({ language: lang })
    setLanguage(lang)
  }

  // 获取设置中的语言值和实际生效的语言
  const settingLang = settings?.language || "auto"
  const effectiveLang = getEffectiveLanguage(settingLang)

  const [isMenuOpen, setIsMenuOpen] = React.useState(false)
  const langIconRef = useRef<HTMLButtonElement>(null)
  const moreBtnRef = useRef<HTMLButtonElement>(null)
  const languageMenuTriggerRefs = useMemo(() => [langIconRef, moreBtnRef], [])
  const closeLanguageMenu = useCallback(() => setIsMenuOpen(false), [])
  const themeSegmentRef = React.useRef<HTMLDivElement>(null)
  const [themeSegmentState, setThemeSegmentState] = React.useState<"normal" | "compact" | "icon">(
    "normal",
  )
  const themeSegmentStateRef = React.useRef<"normal" | "compact" | "icon">("normal")

  const SHORT_LANG_MAP: Record<string, string> = {
    en: "EN",
    "zh-CN": "简",
    "zh-TW": "繁",
    ja: "JP",
    ko: "KR",
    it: "IT",
    fr: "FR",
    de: "DE",
    ru: "RU",
    es: "ES",
    pt: "PT",
    vi: "VI",
  }

  // 语言快捷位：固定显示简体中文与英文；第三个位置优先放当前语言，
  // 当前语言已在固定位时放浏览器语言（两者都已在固定位就只显示两个），其余语言走更多菜单
  const fixedSlots = ["zh-CN", "en"]
  const browserLang = getEffectiveLanguage("auto")
  const extraSlot = !fixedSlots.includes(effectiveLang)
    ? effectiveLang
    : !fixedSlots.includes(browserLang)
      ? browserLang
      : null
  const visibleSlots = extraSlot ? [...fixedSlots, extraSlot] : fixedSlots

  React.useEffect(() => {
    themeSegmentStateRef.current = themeSegmentState
  }, [themeSegmentState])

  React.useEffect(() => {
    const container = themeSegmentRef.current
    if (!container) return

    const applyStateClass = (state: "normal" | "compact" | "icon") => {
      container.classList.toggle("is-compact", state === "compact")
      container.classList.toggle("is-icon", state === "icon")
    }

    const fitsContainer = (state: "normal" | "compact" | "icon") => {
      applyStateClass(state)
      if (container.scrollWidth > container.clientWidth + 1) return false
      if (state === "icon") return true
      // Trigger 上设置了 minWidth: 0 以保证三段等宽，文字超长时会直接在 .segment-label 内部裁剪省略，
      // 因此必须同时检查各段标签未横向截断，避免 normal 误判放行导致 compact/icon 降级失效。
      const labels = container.querySelectorAll<HTMLElement>(".segment-label")
      for (const label of Array.from(labels)) {
        if (label.scrollWidth > label.clientWidth + 1) {
          return false
        }
      }
      return true
    }

    const measureState = () => {
      const normalFits = fitsContainer("normal")
      let nextState: "normal" | "compact" | "icon" = "normal"
      if (!normalFits) {
        const compactFits = fitsContainer("compact")
        nextState = compactFits ? "compact" : "icon"
      }

      // 测量完毕后立即将正确状态同步到 DOM（不等 React 异步 setState）
      applyStateClass(nextState)
      if (nextState !== themeSegmentStateRef.current) {
        setThemeSegmentState(nextState)
      }
    }

    const scheduleMeasure = () => {
      if (typeof requestAnimationFrame === "function") {
        requestAnimationFrame(measureState)
        return
      }
      measureState()
    }

    scheduleMeasure()

    if (typeof ResizeObserver !== "undefined") {
      const observer = new ResizeObserver(() => scheduleMeasure())
      observer.observe(container)
      return () => observer.disconnect()
    }

    window.addEventListener("resize", scheduleMeasure)
    return () => window.removeEventListener("resize", scheduleMeasure)
  }, [effectiveLang])

  return (
    <div className="settings-sidebar-footer">
      {/* 社区链接与下面的主题、语言切换同属底部工具区 */}
      <SidebarCommunityLinks />

      {/* 主题切换 - 仅在 content script 环境显示（站点内） */}
      {!isStandalonePage && (
        <div
          ref={themeSegmentRef}
          className={`settings-theme-segmented ${themeSegmentState === "compact" ? "is-compact" : ""} ${themeSegmentState === "icon" ? "is-icon" : ""}`}>
          {/* icon 模式下标签隐藏，tooltip 是唯一名称来源；有文字时仅在截断时提示 */}
          <Tooltip
            content={t("themeLight")}
            placement="top"
            disabled={isMenuOpen}
            triggerStyle={{ flex: 1, minWidth: 0 }}
            showOnlyWhenTruncated={themeSegmentState !== "icon"}>
            <button
              className={`settings-theme-segment ${currentThemePreference === "light" ? "active" : ""}`}
              onClick={(event) => handleThemeModeToggle("light", event)}>
              <span className="segment-icon">
                <ThemeLightIcon size={16} />
              </span>
              <span className="segment-label">{t("themeLight")}</span>
            </button>
          </Tooltip>
          <Tooltip
            content={t("themeDark")}
            placement="top"
            disabled={isMenuOpen}
            triggerStyle={{ flex: 1, minWidth: 0 }}
            showOnlyWhenTruncated={themeSegmentState !== "icon"}>
            <button
              className={`settings-theme-segment ${currentThemePreference === "dark" ? "active" : ""}`}
              onClick={(event) => handleThemeModeToggle("dark", event)}>
              <span className="segment-icon">
                <ThemeDarkIcon size={16} />
              </span>
              <span className="segment-label">{t("themeDark")}</span>
            </button>
          </Tooltip>
          <Tooltip
            content={t("themeSystem")}
            placement="top"
            disabled={isMenuOpen}
            triggerStyle={{ flex: 1, minWidth: 0 }}
            showOnlyWhenTruncated={themeSegmentState !== "icon"}>
            <button
              className={`settings-theme-segment ${currentThemePreference === "system" ? "active" : ""}`}
              onClick={(event) => handleThemeModeToggle("system", event)}>
              <span className="segment-icon">
                <ThemeSystemIcon size={16} />
              </span>
              <span className="segment-label">{t("themeSystem")}</span>
            </button>
          </Tooltip>
        </div>
      )}

      {/* 语言切换 - 极简文字链 + 更多菜单 */}
      <div className="settings-lang-inline">
        {/* 左侧语言图标 */}
        <button
          ref={langIconRef}
          type="button"
          className="lang-icon"
          aria-label={t("moreLanguages")}
          aria-haspopup="menu"
          aria-expanded={isMenuOpen}
          onClick={() => setIsMenuOpen((open) => !open)}>
          <EarthIcon size={16} />
        </button>

        {/* 中间语言切换 */}
        <div className="lang-links-container">
          {visibleSlots.map((lang, index) => (
            <React.Fragment key={lang}>
              <button
                className={`lang-link ${effectiveLang === lang ? "active" : ""}`}
                onClick={() => handleLanguageChange(lang)}>
                {SHORT_LANG_MAP[lang] || lang}
              </button>
              {index < visibleSlots.length - 1 && <span className="lang-divider">/</span>}
            </React.Fragment>
          ))}
        </div>

        {/* 右侧更多语言 */}
        <Tooltip content={t("moreLanguages")} placement="top" disabled={isMenuOpen}>
          <button
            ref={moreBtnRef}
            type="button"
            className={`lang-more-btn ${isMenuOpen ? "active" : ""}`}
            aria-label={t("moreLanguages")}
            aria-haspopup="menu"
            aria-expanded={isMenuOpen}
            onClick={() => setIsMenuOpen((open) => !open)}>
            <TranslateIcon size={18} />
          </button>
        </Tooltip>

        {isMenuOpen && (
          <LanguageMenu
            currentLang={effectiveLang}
            onSelect={(lang) => {
              handleLanguageChange(lang)
              setIsMenuOpen(false)
              moreBtnRef.current?.focus({ preventScroll: true })
            }}
            onClose={closeLanguageMenu}
            restoreFocusRef={moreBtnRef}
            triggerRefs={languageMenuTriggerRefs}
          />
        )}
      </div>
    </div>
  )
}
