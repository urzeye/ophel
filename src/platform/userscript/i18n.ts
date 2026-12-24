import { getBundledOutlineSourceMessage } from "~locales/outline-sources"

import {
  USERSCRIPT_LOCALE_RESOURCE_DEFINITIONS,
  USERSCRIPT_SUPPORTED_LOCALES,
  type UserscriptLocale,
  isUserscriptLocale,
} from "./resource-manifest"

declare function GM_getResourceText(name: string): string
declare function GM_getValue<T>(key: string, defaultValue?: T): T

type LocaleMessages = Record<string, string>
type I18nChangeListener = () => void

const DEFAULT_LOCALE: UserscriptLocale = "en"
const localeCache: Partial<Record<UserscriptLocale, LocaleMessages>> = {}
const listeners = new Set<I18nChangeListener>()

const getBrowserLang = (): UserscriptLocale => {
  if (typeof navigator === "undefined") return DEFAULT_LOCALE

  const lang = navigator.language
  if (lang.startsWith("zh-TW") || lang.startsWith("zh-HK")) return "zh-TW"
  if (lang.startsWith("zh")) return "zh-CN"
  if (lang.startsWith("ja")) return "ja"
  if (lang.startsWith("ko")) return "ko"
  if (lang.startsWith("it")) return "it"
  if (lang.startsWith("fr")) return "fr"
  if (lang.startsWith("de")) return "de"
  if (lang.startsWith("ru")) return "ru"
  if (lang.startsWith("es")) return "es"
  if (lang.startsWith("pt")) return "pt"
  if (lang.startsWith("vi")) return "vi"
  return DEFAULT_LOCALE
}

let currentLang: UserscriptLocale = getBrowserLang()

function notifyI18nChange() {
  listeners.forEach((listener) => {
    try {
      listener()
    } catch (error) {
      console.warn("[Ophel] Userscript i18n listener failed:", error)
    }
  })
}

function resolveLocale(lang: string | undefined | null): UserscriptLocale {
  if (!lang || lang === "auto") {
    return getBrowserLang()
  }

  if (isUserscriptLocale(lang)) {
    return lang
  }

  if (lang.startsWith("zh-TW") || lang.startsWith("zh-HK")) return "zh-TW"
  if (lang.startsWith("zh")) return "zh-CN"
  if (lang.startsWith("ja")) return "ja"
  if (lang.startsWith("ko")) return "ko"
  if (lang.startsWith("it")) return "it"
  if (lang.startsWith("fr")) return "fr"
  if (lang.startsWith("de")) return "de"
  if (lang.startsWith("ru")) return "ru"
  if (lang.startsWith("es")) return "es"
  if (lang.startsWith("pt")) return "pt"
  if (lang.startsWith("vi")) return "vi"

  return DEFAULT_LOCALE
}

function loadLocaleMessages(locale: UserscriptLocale): LocaleMessages {
  const cached = localeCache[locale]
  if (cached) {
    return cached
  }

  const resourceName = USERSCRIPT_LOCALE_RESOURCE_DEFINITIONS[locale].metaName

  try {
    const text = GM_getResourceText(resourceName)
    if (!text) {
      localeCache[locale] = {}
      return localeCache[locale]
    }

    const parsed = JSON.parse(text) as LocaleMessages
    localeCache[locale] = parsed
    return parsed
  } catch (error) {
    console.warn(`[Ophel] Failed to load userscript locale resource: ${locale}`, error)
    localeCache[locale] = {}
    return localeCache[locale]
  }
}

function extractStoredLanguage(rawSettings: unknown): string | undefined {
  if (!rawSettings) {
    return undefined
  }

  try {
    const parsed = typeof rawSettings === "string" ? JSON.parse(rawSettings) : rawSettings
    const language =
      typeof parsed === "object" && parsed !== null
        ? (parsed as { state?: { settings?: { language?: unknown } } }).state?.settings?.language
        : undefined

    return typeof language === "string" ? language : undefined
  } catch (error) {
    console.warn("[Ophel] Failed to parse persisted settings language:", error)
    return undefined
  }
}

export function primeUserscriptLocales(lang?: string): UserscriptLocale {
  const resolvedLang = resolveLocale(lang)
  currentLang = resolvedLang

  loadLocaleMessages(DEFAULT_LOCALE)
  if (resolvedLang !== DEFAULT_LOCALE) {
    loadLocaleMessages(resolvedLang)
  }

  return resolvedLang
}

export function getInitialUserscriptLanguage(): string {
  return extractStoredLanguage(GM_getValue("settings")) || "auto"
}

export function subscribeI18nChanges(listener: I18nChangeListener): () => void {
  listeners.add(listener)

  return () => {
    listeners.delete(listener)
  }
}

export function setLanguage(lang: string) {
  const nextLang = resolveLocale(lang)
  const previousLang = currentLang

  currentLang = nextLang
  loadLocaleMessages(DEFAULT_LOCALE)
  loadLocaleMessages(nextLang)

  if (previousLang !== nextLang) {
    notifyI18nChange()
  }
}

export function getEffectiveLanguage(settingLang: string): string {
  return resolveLocale(settingLang)
}

export function t(key: string, params?: Record<string, string | number>): string {
  const langResources = loadLocaleMessages(currentLang)
  const fallbackResources =
    currentLang === DEFAULT_LOCALE ? langResources : loadLocaleMessages(DEFAULT_LOCALE)
  let text =
    langResources[key] ||
    getBundledOutlineSourceMessage(currentLang, key) ||
    fallbackResources[key] ||
    key

  if (params) {
    Object.keys(params).forEach((paramKey) => {
      text = text.replace(new RegExp(`{${paramKey}}`, "g"), String(params[paramKey]))
    })
  }

  return text
}

export function getAllLocalizedTexts(key: string): string[] {
  return Array.from(
    new Set(
      USERSCRIPT_SUPPORTED_LOCALES.map((locale) => loadLocaleMessages(locale)[key]).filter(
        (value): value is string => typeof value === "string" && value.trim().length > 0,
      ),
    ),
  )
}

export function getCurrentLang(): string {
  return currentLang
}

// 应用语言到 BCP 47 locale 的映射，用于日期时间等本地化格式化
const LOCALE_MAP: Record<UserscriptLocale, string> = {
  "zh-CN": "zh-CN",
  "zh-TW": "zh-TW",
  en: "en",
  ja: "ja",
  ko: "ko",
  it: "it",
  de: "de",
  es: "es",
  fr: "fr",
  pt: "pt",
  ru: "ru",
  vi: "vi",
}

export function getCurrentLocale(): string {
  return LOCALE_MAP[currentLang] ?? "en"
}

/**
 * 与扩展端 ~utils/i18n 的 initI18n 契约对齐。
 * 油猴实现经 GM_getResourceText 同步按需加载，无需异步初始化。
 */
export function initI18n(): Promise<void> {
  return Promise.resolve()
}
