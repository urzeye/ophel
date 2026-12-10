/**
 * 独立单文件 HTML 导出引擎
 *
 * 产出自包含的离线阅读文档（"The Archival Folio"）：
 * - 零外部依赖（无字体/图标/CDN），file:// 直接打开即可阅读
 * - 首屏零闪烁（Zero-FOUC）亮 / 暗 / 跟随系统三态主题
 * - 构建期静态生成 Ophel 风格 Q + H1~H6 层级目录大纲与确定性唯一锚点
 * - 与图片导出管线（export-document.ts）严格隔离：所有阅读器外框均位于 .gh-shell 之外
 */

import { platform } from "~platform"
import { EXPORT_HTML_CSS, getExportHtmlCss } from "~styles/export-html-inline"
import { getCurrentLang, t } from "~utils/i18n"
import { createMarkdownIt } from "~utils/markdown"
import { cleanOutlineTitle } from "~utils/outline-text"

import {
  consolidateThoughtBlocks,
  normalizeExportMessages,
  type ExportMessage,
  type ExportMetadata,
} from "./exporter"

export { EXPORT_HTML_CSS, getExportHtmlCss }

export const HTML_FILE_EXT = "html"

const OPHEL_BRAND_NAME = "Ophel Atlas"
const OPHEL_WEBSITE_HOST = "ophel.app"
const OPHEL_WEBSITE_URL_EN = "https://ophel.app"
const OPHEL_WEBSITE_URL_ZH = "https://ophel.app/zh/"

function getOphelBrandUrl(lang: string): string {
  return lang.trim().toLowerCase().startsWith("zh") ? OPHEL_WEBSITE_URL_ZH : OPHEL_WEBSITE_URL_EN
}

const SAFE_HTTP_URL_PATTERN = /^https?:\/\/[^\s"'<>]+$/i

function getSafeExternalUrl(value: string | undefined): string {
  if (!value) return ""
  const trimmed = value.trim()
  return SAFE_HTTP_URL_PATTERN.test(trimmed) ? trimmed : ""
}

const escapeHtml = (value: string): string =>
  value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")

/**
 * 序列化嵌入内联 <script> 的配置对象，防止 </script> 或行分隔符破坏脚本边界
 */
const safeJsonForScript = (value: unknown): string =>
  JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029")

/**
 * 将 LaTeX 渲染为 MathML（现代浏览器原生支持，无需内嵌字体）
 * 渲染失败时回退为等宽文本显示 LaTeX 源码
 */
export const renderMathToMathML = (content: string, displayMode: boolean): string =>
  platform.math.renderKatexToMathML(content, { displayMode })

// ==================== 图标 SVG（纯手绘路径，统一 1.7–1.8 笔触家族，离线零依赖） ====================

const COPY_ICON_SVG =
  '<svg class="gh-icon-copy" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg>'

const CHECK_ICON_SVG =
  '<svg class="gh-icon-check" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"></polyline></svg>'

const CHEVRON_RIGHT_SVG =
  '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="9 18 15 12 9 6"></polyline></svg>'

const TOC_CHEVRON_SVG =
  '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="9 18 15 12 9 6"></polyline></svg>'

const OUTLINE_ICON_SVG =
  '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="4" y1="6" x2="20" y2="6"></line><line x1="4" y1="12" x2="15" y2="12"></line><line x1="4" y1="18" x2="18" y2="18"></line></svg>'

const CLOSE_ICON_SVG =
  '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>'

const FOLD_COLLAPSE_ICON_SVG =
  '<svg class="gh-icon-collapse" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="4"></rect><path d="M8 12h8"></path></svg>'

const FOLD_EXPAND_ICON_SVG =
  '<svg class="gh-icon-expand" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="4"></rect><path d="M12 8v8M8 12h8"></path></svg>'

const renderThoughtsIconSvg = (size: number): string =>
  `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 18h6"></path><path d="M10 22h4"></path><path d="M12 2a7 7 0 0 0-4 12.7c.7.6 1 1.3 1 2.3h6c0-1 .3-1.7 1-2.3A7 7 0 0 0 12 2z"></path></svg>`

const WIDTH_EXPAND_ICON_SVG =
  '<svg class="gh-icon-width-expand" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="7 8 3 12 7 16"></polyline><polyline points="17 8 21 12 17 16"></polyline><line x1="3" y1="12" x2="21" y2="12"></line></svg>'

const WIDTH_COMPRESS_ICON_SVG =
  '<svg class="gh-icon-width-compress" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="4 12 9 12"></polyline><polyline points="6 9 9 12 6 15"></polyline><polyline points="20 12 15 12"></polyline><polyline points="18 9 15 12 18 15"></polyline><line x1="12" y1="5" x2="12" y2="19"></line></svg>'

const renderExternalLinkIconSvg = (className: string): string =>
  `<svg class="${className}" viewBox="0 0 16 16" width="10" height="10" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 3.5h6.5V10"></path><path d="M12.5 3.5L5.5 10.5"></path></svg>`

const EXTERNAL_LINK_ICON_SVG = renderExternalLinkIconSvg("gh-source-ext-icon")
const BRAND_EXTERNAL_LINK_ICON_SVG = renderExternalLinkIconSvg("gh-brand-ext-icon")

// 忠实源自 docs/media/badges/logos/ophel.svg：利用 4/8 重旋转对称与两段三次贝塞尔无损压缩，
// 每次渲染使用独立渐变 ID 前缀，避免同文档多处复用与隐藏容器产生 SVG ID 冲突。
const OPHEL_LOGO_SG0_PATH =
  "M31.89 42.5C33.29 39.22 33.24 35.66 33.58 32.19C34.11 24.66 35.85 17.18 38.99 10.3"
const OPHEL_LOGO_SG1_PATH =
  "M42.5 31.89C46.09 30.41 48.83 27.63 51.83 25.27C57.22 20.84 63.32 17.24 69.89 14.84"
const OPHEL_LOGO_PG0_PATH =
  "M32.38 41.41C34.83 36.43 36.27 31.03 38.81 26.09C42.58 18.45 48.37 11.87 55.29 6.92"
const OPHEL_LOGO_GLINT_PATHS: ReadonlyArray<{ angle: number; key: string; d: string }> = [
  { angle: 0, key: "g0", d: "M45.48 15.94C48.27 12.63 51.5 9.69 55 7.13" },
  { angle: 90, key: "g2", d: "M78.28 41.26C82.1 43.65 85.58 46.56 88.64 49.86" },
  { angle: 180, key: "g4", d: "M60.24 75.73C58.04 79.71 55.33 83.41 52.15 86.67" },
]

function renderOphelLogoSvg(idPrefix: string, size: number): string {
  const p = idPrefix
  const secondaryPaths = [0, 90, 180, 270]
    .map(
      (deg) =>
        `<path d="${OPHEL_LOGO_SG0_PATH}" stroke="url(#${p}s0)" stroke-width="2.85"${deg ? ` transform="rotate(${deg} 50 50)"` : ""}/>`,
    )
    .concat(
      [0, 90, 180, 270].map(
        (deg) =>
          `<path d="${OPHEL_LOGO_SG1_PATH}" stroke="url(#${p}s1)" stroke-width="2.85"${deg ? ` transform="rotate(${deg} 50 50)"` : ""}/>`,
      ),
    )
    .join("")

  const primaryPaths = [0, 45, 90, 135, 180, 225, 270, 315]
    .map((deg) => {
      const base = `<path d="${OPHEL_LOGO_PG0_PATH}" stroke="url(#${p}p0)" stroke-width="3.05"${deg ? ` transform="rotate(${deg} 50 50)"` : ""}/>`
      const glint = OPHEL_LOGO_GLINT_PATHS.find((item) => item.angle === deg)
      return glint
        ? `${base}<path d="${glint.d}" stroke="url(#${p}${glint.key})" stroke-width="2.93"/>`
        : base
    })
    .join("")

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="${size}" height="${size}" aria-hidden="true"><defs><linearGradient id="${p}d" x1=".82" y1=".1" x2=".18" y2=".9"><stop offset="0" stop-color="#D392F9"/><stop offset=".34" stop-color="#9C60F2"/><stop offset=".7" stop-color="#6D37E0"/><stop offset="1" stop-color="#5321C7"/></linearGradient><radialGradient id="${p}h" cx=".72" cy=".22" r=".52"><stop offset="0" stop-color="#F0B5FF" stop-opacity=".42"/><stop offset=".55" stop-color="#C882FA" stop-opacity=".12"/><stop offset="1" stop-color="#9C60F2" stop-opacity="0"/></radialGradient><radialGradient id="${p}e" cx=".5" cy=".5" r=".5"><stop offset=".76" stop-color="#3B1494" stop-opacity=".34"/><stop offset=".92" stop-color="#3B1494" stop-opacity=".1"/><stop offset="1" stop-color="#3B1494" stop-opacity="0"/></radialGradient><linearGradient id="${p}i" x1=".22" y1=".18" x2=".78" y2=".86"><stop offset="0" stop-color="#A667FA"/><stop offset=".52" stop-color="#854AF2"/><stop offset="1" stop-color="#6B37DF"/></linearGradient><radialGradient id="${p}u" cx=".42" cy=".38" r=".68"><stop offset="0" stop-color="#7742D8"/><stop offset=".72" stop-color="#6533D1"/><stop offset="1" stop-color="#5828C8"/></radialGradient><linearGradient id="${p}s0" gradientUnits="userSpaceOnUse" x1="31.89" y1="42.5" x2="38.99" y2="10.3"><stop offset="0" stop-color="#DFC7FF" stop-opacity=".22"/><stop offset=".55" stop-color="#EAD9FF" stop-opacity=".44"/><stop offset="1" stop-color="#F0E4FF" stop-opacity=".5"/></linearGradient><linearGradient id="${p}s1" gradientUnits="userSpaceOnUse" x1="42.5" y1="31.89" x2="69.89" y2="14.84"><stop offset="0" stop-color="#DFC7FF" stop-opacity=".22"/><stop offset=".55" stop-color="#EAD9FF" stop-opacity=".44"/><stop offset="1" stop-color="#F0E4FF" stop-opacity=".5"/></linearGradient><linearGradient id="${p}p0" gradientUnits="userSpaceOnUse" x1="32.38" y1="41.41" x2="55.29" y2="6.92"><stop offset="0" stop-color="#E7D1FF" stop-opacity=".48"/><stop offset=".42" stop-color="#F1E4FF" stop-opacity=".82"/><stop offset="1" stop-color="#F8F1FF" stop-opacity=".9"/></linearGradient><linearGradient id="${p}g0" gradientUnits="userSpaceOnUse" x1="45.48" y1="15.94" x2="55" y2="7.13"><stop offset="0" stop-color="#FFF" stop-opacity="0"/><stop offset=".32" stop-color="#FFF" stop-opacity=".96"/><stop offset=".72" stop-color="#FFF" stop-opacity=".96"/><stop offset="1" stop-color="#FFF" stop-opacity=".92"/></linearGradient><linearGradient id="${p}g2" gradientUnits="userSpaceOnUse" x1="78.28" y1="41.26" x2="88.64" y2="49.86"><stop offset="0" stop-color="#FFF" stop-opacity="0"/><stop offset=".32" stop-color="#FFF" stop-opacity=".96"/><stop offset=".72" stop-color="#FFF" stop-opacity=".96"/><stop offset="1" stop-color="#FFF" stop-opacity="0"/></linearGradient><linearGradient id="${p}g4" gradientUnits="userSpaceOnUse" x1="60.24" y1="75.73" x2="52.15" y2="86.67"><stop offset="0" stop-color="#FFF" stop-opacity="0"/><stop offset=".32" stop-color="#FFF" stop-opacity=".96"/><stop offset=".72" stop-color="#FFF" stop-opacity=".96"/><stop offset="1" stop-color="#FFF" stop-opacity="0"/></linearGradient><clipPath id="${p}c"><circle cx="50" cy="50" r="48"/></clipPath></defs><circle cx="50" cy="50" r="48" fill="url(#${p}d)"/><circle cx="50" cy="50" r="48" fill="url(#${p}h)"/><g clip-path="url(#${p}c)" fill="none" stroke-linecap="round" stroke-linejoin="round">${secondaryPaths}${primaryPaths}</g><circle cx="50" cy="50" r="24.5" fill="url(#${p}e)"/><circle cx="50" cy="50" r="20.5" fill="#FFF"/><circle cx="50" cy="50" r="15.2" fill="url(#${p}i)"/><circle cx="50" cy="50" r="9.2" fill="url(#${p}u)"/><circle cx="58.1" cy="41.9" r="5.65" fill="#FFF"/></svg>`
}

const OPHEL_FAVICON_DATA_URI = `data:image/svg+xml,${renderOphelLogoSvg("op-f-", 64)
  .replace(/%/g, "%25")
  .replace(/#/g, "%23")
  .replace(/"/g, "'")
  .replace(/</g, "%3C")
  .replace(/>/g, "%3E")}`

const OPHEL_HEADER_LOGO_SVG = renderOphelLogoSvg("op-hd-", 16)
const OPHEL_FOOTER_LOGO_SVG = renderOphelLogoSvg("op-ft-", 18)

const renderSunIconSvg = (size: number): string =>
  `<svg class="gh-icon-sun" viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"></circle><path d="M12 2v2m0 16v2M4.9 4.9l1.4 1.4m11.4 11.4l1.4 1.4M2 12h2m16 0h2M4.9 19.1l1.4-1.4m11.4-11.4l1.4-1.4"></path></svg>`

const renderMoonIconSvg = (size: number): string =>
  `<svg class="gh-icon-moon" viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"></path></svg>`

const renderSystemIconSvg = (size: number): string =>
  `<svg class="gh-icon-auto" viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="13" rx="2"></rect><path d="M8 21h8m-4-4v4"></path></svg>`

const USER_ICON_SVG =
  '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="8" cy="5.25" r="2.6"></circle><path d="M3.25 13.25c.65-2.15 2.45-3.4 4.75-3.4s4.1 1.25 4.75 3.4"></path></svg>'

const ASSISTANT_ICON_SVG =
  '<svg viewBox="0 0 16 16" width="13" height="13" fill="currentColor" aria-hidden="true"><path d="M7.6 1.75c.46 3.05 1.35 3.94 4.4 4.4-3.05.46-3.94 1.35-4.4 4.4-.46-3.05-1.35-3.94-4.4-4.4 3.05-.46 3.94-1.35 4.4-4.4Z"></path><circle cx="12.5" cy="12.1" r="1.15" opacity="0.62"></circle></svg>'

// ==================== Markdown 渲染管线 ====================

function wrapCodeBlockHtml(preHtml: string, lang: string): string {
  const hasLang = lang.length > 0
  const copyLabel = escapeHtml(t("copy"))
  return `<div class="gh-code-wrapper" data-has-lang="${hasLang ? "true" : "false"}"><div class="gh-code-header"><span class="gh-code-lang">${escapeHtml(lang)}</span><button class="gh-code-copy-btn" data-copy-code="true" type="button" aria-label="${copyLabel}" title="${copyLabel}">${COPY_ICON_SVG}${CHECK_ICON_SVG}</button></div>${preHtml.trimEnd()}</div>\n`
}

const renderExportMath = (content: string, displayMode: boolean): string => {
  const rendered = renderMathToMathML(content, displayMode)
  if (!displayMode) return rendered
  const copyMathLabel = escapeHtml(t("exportHtmlCopyMath"))
  return `<div class="gh-math-wrapper"><button class="gh-code-copy-btn gh-block-copy-btn" data-copy-math="true" type="button" aria-label="${copyMathLabel}" title="${copyMathLabel}">${COPY_ICON_SVG}${CHECK_ICON_SVG}</button>${rendered}</div>`
}

let htmlExportMarkdownIt: ReturnType<typeof createMarkdownIt> | null = null

const getHtmlExportMarkdownIt = (): ReturnType<typeof createMarkdownIt> => {
  if (!htmlExportMarkdownIt) {
    const md = createMarkdownIt(true, false, renderExportMath)
    if (md.renderer?.rules) {
      const defaultTableOpen = md.renderer.rules.table_open
      md.renderer.rules.table_open = (tokens, idx, options, env, self) => {
        const rendered = defaultTableOpen
          ? defaultTableOpen(tokens, idx, options, env, self)
          : self.renderToken(tokens, idx, options)
        const copyTableLabel = escapeHtml(t("exportHtmlCopyTable"))
        return `<div class="gh-table-box"><button class="gh-code-copy-btn gh-block-copy-btn" data-copy-table="true" type="button" aria-label="${copyTableLabel}" title="${copyTableLabel}">${COPY_ICON_SVG}${CHECK_ICON_SVG}</button><div class="gh-table-wrap">${rendered}`
      }

      const defaultTableClose = md.renderer.rules.table_close
      md.renderer.rules.table_close = (tokens, idx, options, env, self) => {
        const rendered = defaultTableClose
          ? defaultTableClose(tokens, idx, options, env, self)
          : self.renderToken(tokens, idx, options)
        return `${rendered}</div></div>\n`
      }

      const defaultFence = md.renderer.rules.fence
      md.renderer.rules.fence = (tokens, idx, options, env, self) => {
        const rendered = defaultFence
          ? defaultFence(tokens, idx, options, env, self)
          : self.renderToken(tokens, idx, options)
        const rawInfo = tokens[idx].info || ""
        const unescapedInfo = md.utils?.unescapeAll ? md.utils.unescapeAll(rawInfo) : rawInfo
        const trimmedInfo = unescapedInfo.trim()
        const lang = trimmedInfo ? trimmedInfo.split(/\s+/)[0] : ""
        return wrapCodeBlockHtml(rendered, lang)
      }

      const defaultCodeBlock = md.renderer.rules.code_block
      md.renderer.rules.code_block = (tokens, idx, options, env, self) => {
        const rendered = defaultCodeBlock
          ? defaultCodeBlock(tokens, idx, options, env, self)
          : self.renderToken(tokens, idx, options)
        return wrapCodeBlockHtml(rendered, "")
      }
    }
    htmlExportMarkdownIt = md
  }
  return htmlExportMarkdownIt
}

const VARIABLE_PLACEHOLDER_PATTERN = /\{\{([^\s{}]+)\}\}/g
const SKIP_VARIABLE_TAG_NAMES = new Set(["pre", "code", "math", "svg", "script", "style"])

/**
 * 仅在普通文本节点中高亮 {{varName}}，严格跳过 HTML 标签属性及 pre/code/math/svg/script/style 内部
 */
function highlightVariablesOutsideCode(html: string): string {
  if (!html.includes("{{")) return html

  const parts: string[] = []
  const skipDepth: Record<string, number> = {}
  let totalSkipDepth = 0
  let cursor = 0

  while (cursor < html.length) {
    const tagStart = html.indexOf("<", cursor)
    if (tagStart === -1) {
      const text = html.slice(cursor)
      parts.push(
        totalSkipDepth === 0
          ? text.replace(
              VARIABLE_PLACEHOLDER_PATTERN,
              '<span class="gh-variable-highlight">{{$1}}</span>',
            )
          : text,
      )
      break
    }

    if (tagStart > cursor) {
      const text = html.slice(cursor, tagStart)
      parts.push(
        totalSkipDepth === 0
          ? text.replace(
              VARIABLE_PLACEHOLDER_PATTERN,
              '<span class="gh-variable-highlight">{{$1}}</span>',
            )
          : text,
      )
    }

    const tagEnd = html.indexOf(">", tagStart + 1)
    if (tagEnd === -1) {
      parts.push(html.slice(tagStart))
      break
    }

    const tag = html.slice(tagStart, tagEnd + 1)
    parts.push(tag)

    const tagMatch = /^<(\/)?([a-zA-Z][a-zA-Z0-9-]*)\b[^>]*?(\/)?>$/.exec(tag)
    if (tagMatch) {
      const isClosing = Boolean(tagMatch[1])
      const tagName = tagMatch[2].toLowerCase()
      const isSelfClosing = Boolean(tagMatch[3])
      if (SKIP_VARIABLE_TAG_NAMES.has(tagName) && !isSelfClosing) {
        if (isClosing) {
          if ((skipDepth[tagName] || 0) > 0) {
            skipDepth[tagName] -= 1
            totalSkipDepth -= 1
          }
        } else {
          skipDepth[tagName] = (skipDepth[tagName] || 0) + 1
          totalSkipDepth += 1
        }
      }
    }

    cursor = tagEnd + 1
  }

  return parts.join("")
}

type TopLevelBlockquote = {
  index: number
  end: number
  block: string
}

/**
 * 提取渲染后 HTML 中的顶层 blockquote（按标签深度配对，正确处理嵌套）。
 */
const findTopLevelBlockquotes = (html: string): TopLevelBlockquote[] => {
  const blocks: TopLevelBlockquote[] = []
  let depth = 0
  let startIndex = -1
  let cursor = 0

  while (cursor < html.length) {
    const openIndex = html.indexOf("<blockquote", cursor)
    const closeIndex = html.indexOf("</blockquote>", cursor)

    if (openIndex === -1 && closeIndex === -1) break

    if (closeIndex === -1 || (openIndex !== -1 && openIndex < closeIndex)) {
      if (depth === 0) startIndex = openIndex
      depth += 1
      cursor = openIndex + "<blockquote".length
      continue
    }

    depth -= 1
    cursor = closeIndex + "</blockquote>".length
    if (depth === 0 && startIndex !== -1) {
      blocks.push({ index: startIndex, end: cursor, block: html.slice(startIndex, cursor) })
      startIndex = -1
    }
  }

  return blocks
}

// 只匹配 blockquote 开头第一个段落里的思维链标记，
// 避免把正文中偶然出现的 “[Thoughts]” 或嵌套内容误判为思维链标题。
const leadingThoughtMarkerPattern =
  /^(<blockquote>\s*<p>\s*)(?:(?:<strong>\s*)?\[(?:Thoughts?|思维链|思考过程)\](?:\s*<\/strong>)?|(?:<strong>\s*)?💭\s*思考过程(?:\s*<\/strong>)?)\s*(?:<br\s*\/?>\s*)?/i

const isThoughtMarker = (block: string): boolean => leadingThoughtMarkerPattern.test(block)

const renderThoughtGroup = (blocks: string[]): string => {
  const thoughtBody = blocks
    .map((block) =>
      block
        .replace(leadingThoughtMarkerPattern, "$1")
        .replace(/^<blockquote>\s*<p>\s*<\/p>\s*/i, "<blockquote>"),
    )
    .join("\n")

  return `<details class="gh-thought">
  <summary class="gh-thought-summary"><span class="gh-thought-chevron" aria-hidden="true">${CHEVRON_RIGHT_SVG}</span><span>${escapeHtml(t("exportThoughtCollapsedLabel"))}</span></summary>
  <div class="gh-thought-body">${thoughtBody}</div>
</details>`
}

/**
 * 渲染单条导出的 Markdown 内容
 * 复用面板同源的 markdown-it + highlight.js 管线，并在导出实例上处理表格、代码块与变量高亮
 */
function renderExportMarkdown(content: string): string {
  let html = getHtmlExportMarkdownIt().render(consolidateThoughtBlocks(content))

  // 高亮变量占位符 {{varName}}（跳过 code/pre/math/svg 及 HTML 标签属性）
  html = highlightVariablesOutsideCode(html)

  // 连续的思维链 blockquote 合并为一个折叠块，避免模型分段输出造成多个思维链卡片。
  // 按标签深度扫描顶层 blockquote，而不是用非贪婪正则匹配：
  // markdown-it 已转义代码块里的 HTML，因此 indexOf 不会误伤代码内容；
  // 深度计数能正确处理嵌套 blockquote。
  const blocks = findTopLevelBlockquotes(html)
  let renderedThoughts = ""
  let lastIndex = 0
  let pendingThoughts: string[] = []

  for (const { index, end, block } of blocks) {
    const before = html.slice(lastIndex, index)
    const isAdjacentThought = pendingThoughts.length > 0 && /^\s*$/.test(before)

    if (isThoughtMarker(block) || isAdjacentThought) {
      if (pendingThoughts.length === 0) renderedThoughts += before
      pendingThoughts.push(block)
    } else {
      if (pendingThoughts.length > 0) {
        renderedThoughts += renderThoughtGroup(pendingThoughts)
        pendingThoughts = []
      }
      renderedThoughts += before + block
    }

    lastIndex = end
  }

  if (pendingThoughts.length > 0) {
    renderedThoughts += renderThoughtGroup(pendingThoughts)
  }
  renderedThoughts += html.slice(lastIndex)

  return renderedThoughts
}

// ==================== 构建期大纲提取与确定性锚点 ====================

interface OutlineHeading {
  id: string
  level: number
  text: string
}

interface OutlineTurnGroup {
  turnNumber: number
  id: string
  label: string
  headings: OutlineHeading[]
}

const INVISIBLE_OUTLINE_CHARS = /[\u200B-\u200D\u2062\u2063\uFEFF]/g
const EMPTY_ALT_IMAGE_PATTERN = /!\[\s*\]\([^)]+\)/g
const MAX_OUTLINE_LABEL_LENGTH = 160

function truncateOutlineLabel(text: string): string {
  if (text.length <= MAX_OUTLINE_LABEL_LENGTH) return text
  return `${text.slice(0, MAX_OUTLINE_LABEL_LENGTH - 1).trimEnd()}…`
}

function decodeHtmlEntities(value: string): string {
  return value
    .replace(/&#x([0-9a-fA-F]+);/g, (_match, hex: string) => {
      const codePoint = Number.parseInt(hex, 16)
      return Number.isFinite(codePoint) && codePoint > 0 && codePoint <= 0x10ffff
        ? String.fromCodePoint(codePoint)
        : ""
    })
    .replace(/&#(\d+);/g, (_match, dec: string) => {
      const codePoint = Number.parseInt(dec, 10)
      return Number.isFinite(codePoint) && codePoint > 0 && codePoint <= 0x10ffff
        ? String.fromCodePoint(codePoint)
        : ""
    })
    .replace(/&nbsp;/gi, " ")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&amp;/gi, "&")
}

const ID_ATTRIBUTE_PATTERN = /\s+id=(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i
const STRIP_ID_ATTRIBUTE_PATTERN = /\s+id=(?:"[^"]*"|'[^']*'|[^\s>]+)/gi
const ANCHOR_TAG_PATTERN = /<a(?=\s)(?:"[^"]*"|'[^']*'|[^>"'])*>/gi
const HREF_FRAGMENT_ATTR_PATTERN = /(\s+href=)(?:"(#[^"]*)"|'(#[^']*)'|(#[^\s>]+))/i

function safeDecodeURIComponent(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

function extractIdAttribute(attrs: string): string {
  const match = ID_ATTRIBUTE_PATTERN.exec(attrs)
  if (!match) return ""
  const raw = match[1] ?? match[2] ?? match[3] ?? ""
  return decodeHtmlEntities(raw)
}

function stripIdAttribute(attrs: string): string {
  return attrs.replace(STRIP_ID_ATTRIBUTE_PATTERN, "")
}

function registerAnchorRedirect(map: Map<string, string>, oldId: string, newId: string): void {
  if (!oldId) return
  if (!map.has(oldId)) map.set(oldId, newId)
  const decoded = safeDecodeURIComponent(oldId)
  if (decoded && decoded !== oldId && !map.has(decoded)) {
    map.set(decoded, newId)
  }
}

function isReferencedFragment(oldId: string, referencedFragments: Set<string>): boolean {
  if (!oldId || referencedFragments.size === 0) return false
  if (referencedFragments.has(oldId)) return true
  const decoded = safeDecodeURIComponent(oldId)
  return decoded !== oldId && referencedFragments.has(decoded)
}

function collectReferencedFragments(htmlList: string[]): Set<string> {
  const fragments = new Set<string>()
  for (const html of htmlList) {
    if (!html.includes("#")) continue
    ANCHOR_TAG_PATTERN.lastIndex = 0
    let tagMatch: RegExpExecArray | null
    while ((tagMatch = ANCHOR_TAG_PATTERN.exec(html)) !== null) {
      const hrefMatch = HREF_FRAGMENT_ATTR_PATTERN.exec(tagMatch[0])
      if (!hrefMatch) continue
      const rawHash = hrefMatch[2] ?? hrefMatch[3] ?? hrefMatch[4] ?? ""
      const fragment = decodeHtmlEntities(rawHash.slice(1))
      if (!fragment) continue
      fragments.add(fragment)
      const decoded = safeDecodeURIComponent(fragment)
      if (decoded && decoded !== fragment) {
        fragments.add(decoded)
      }
    }
  }
  return fragments
}

function resolveAnchorTarget(
  fragment: string,
  localMap: Map<string, string>,
  fallbackMap: Map<string, string>,
): string | undefined {
  const localExact = localMap.get(fragment)
  if (localExact) return localExact
  const decoded = safeDecodeURIComponent(fragment)
  if (decoded !== fragment) {
    const localDecoded = localMap.get(decoded)
    if (localDecoded) return localDecoded
  }
  const globalExact = fallbackMap.get(fragment)
  if (globalExact) return globalExact
  if (decoded !== fragment) {
    return fallbackMap.get(decoded)
  }
  return undefined
}

/**
 * 将正文内部片段链接（<a href="#old-id">）按旧 ID -> 新 ID 映射同步重写；
 * 优先匹配同条消息内的标题，未命中时回退至整篇对话的首次同名标题，外链与未改写锚点保持原样。
 */
function rewriteFragmentLinks(
  html: string,
  localMap: Map<string, string>,
  fallbackMap: Map<string, string>,
): string {
  if (!html.includes("#") || (localMap.size === 0 && fallbackMap.size === 0)) {
    return html
  }

  return html.replace(ANCHOR_TAG_PATTERN, (tag) =>
    tag.replace(
      HREF_FRAGMENT_ATTR_PATTERN,
      (
        fullMatch,
        prefix: string,
        dq: string | undefined,
        sq: string | undefined,
        uq: string | undefined,
      ) => {
        const rawHash = dq ?? sq ?? uq ?? ""
        const fragment = decodeHtmlEntities(rawHash.slice(1))
        if (!fragment) return fullMatch
        const targetId = resolveAnchorTarget(fragment, localMap, fallbackMap)
        if (!targetId) return fullMatch
        return `${prefix}"#${targetId}"`
      },
    ),
  )
}

/**
 * 处理用户消息中的标题 id：
 * - 未被正文锚点引用的标题直接去除 markdown-it-anchor 自动生成的 id，避免跨轮次重复
 * - 被正文内部锚点引用的标题分配唯一 id="gh-a-{seq}" 并记录映射
 */
function rewriteUserHeadings(
  html: string,
  referencedFragments: Set<string>,
  nextFallbackAnchorId: () => string,
): { html: string; idMap: Map<string, string> } {
  const idMap = new Map<string, string>()
  const rewritten = html.replace(
    /<h([1-6])(\s[^>]*)?>/gi,
    (_match, level: string, attrs: string | undefined) => {
      const rawAttrs = attrs || ""
      const oldId = extractIdAttribute(rawAttrs)
      const cleanAttrs = stripIdAttribute(rawAttrs)
      if (oldId && isReferencedFragment(oldId, referencedFragments)) {
        const anchorId = nextFallbackAnchorId()
        registerAnchorRedirect(idMap, oldId, anchorId)
        return `<h${level}${cleanAttrs} id="${anchorId}">`
      }
      return `<h${level}${cleanAttrs}>`
    },
  )
  return { html: rewritten, idMap }
}

function extractHeadingOutlineText(innerHtml: string): string {
  // 移除 MathML 内的 <annotation>（原始 LaTeX 备份），避免与可视公式文本重复
  const withoutAnnotations = innerHtml.replace(/<annotation\b[^>]*>[\s\S]*?<\/annotation>/gi, "")
  const plainText = decodeHtmlEntities(withoutAnnotations.replace(/<[^>]+>/g, ""))
  const visible = plainText.replace(INVISIBLE_OUTLINE_CHARS, "").trim()
  if (!visible) return ""
  const cleaned = cleanOutlineTitle(visible).replace(INVISIBLE_OUTLINE_CHARS, "").trim()
  return cleaned ? truncateOutlineLabel(cleaned) : ""
}

/**
 * 扫描助手回复的渲染 HTML：
 * - 跟踪 <details> 与 <blockquote> 嵌套深度，只索引顶层 <h1>~<h6>
 * - 为每个顶层标题注入确定性唯一 id="gh-h-{turnNumber}-{seq}"，并记录旧 id 映射
 * - 非索引标题（思维链、引用块或空文案标题）仅在被正文锚点引用时分配唯一 id="gh-a-{seq}"，否则清理冲突 id
 */
function indexAssistantHeadings(
  html: string,
  turnNumber: number,
  nextSeq: () => number,
  referencedFragments: Set<string>,
  nextFallbackAnchorId: () => string,
): { html: string; headings: OutlineHeading[]; idMap: Map<string, string> } {
  const headings: OutlineHeading[] = []
  const idMap = new Map<string, string>()
  const tagPattern = /<(\/)?(details|blockquote|h([1-6]))(\s[^>]*)?>/gi
  let detailsDepth = 0
  let blockquoteDepth = 0
  let cursor = 0
  let output = ""
  let match: RegExpExecArray | null

  while ((match = tagPattern.exec(html)) !== null) {
    const isClosing = Boolean(match[1])
    const tagName = match[2].toLowerCase()
    const headingLevelStr = match[3]
    const attrs = match[4] || ""

    if (tagName === "details") {
      if (isClosing) {
        detailsDepth = Math.max(0, detailsDepth - 1)
      } else if (!/\/\s*$/.test(attrs)) {
        detailsDepth += 1
      }
      continue
    }

    if (tagName === "blockquote") {
      if (isClosing) {
        blockquoteDepth = Math.max(0, blockquoteDepth - 1)
      } else if (!/\/\s*$/.test(attrs)) {
        blockquoteDepth += 1
      }
      continue
    }

    if (!headingLevelStr || isClosing) continue

    const level = Number(headingLevelStr)
    const openStart = match.index
    const openEnd = tagPattern.lastIndex
    const closeTag = `</h${level}>`
    const closeIndex = html.indexOf(closeTag, openEnd)
    if (closeIndex === -1) continue

    const innerHtml = html.slice(openEnd, closeIndex)
    const closeEnd = closeIndex + closeTag.length
    const oldId = extractIdAttribute(attrs)
    const cleanAttrs = stripIdAttribute(attrs)

    output += html.slice(cursor, openStart)

    if (detailsDepth === 0 && blockquoteDepth === 0) {
      const text = extractHeadingOutlineText(innerHtml)
      if (text) {
        const id = `gh-h-${turnNumber}-${nextSeq()}`
        headings.push({ id, level, text })
        registerAnchorRedirect(idMap, oldId, id)
        output += `<h${level}${cleanAttrs} id="${id}">${innerHtml}${closeTag}`
      } else if (oldId && isReferencedFragment(oldId, referencedFragments)) {
        const anchorId = nextFallbackAnchorId()
        registerAnchorRedirect(idMap, oldId, anchorId)
        output += `<h${level}${cleanAttrs} id="${anchorId}">${innerHtml}${closeTag}`
      } else {
        output += `<h${level}${cleanAttrs}>${innerHtml}${closeTag}`
      }
    } else if (oldId && isReferencedFragment(oldId, referencedFragments)) {
      const anchorId = nextFallbackAnchorId()
      registerAnchorRedirect(idMap, oldId, anchorId)
      output += `<h${level}${cleanAttrs} id="${anchorId}">${innerHtml}${closeTag}`
    } else {
      output += `<h${level}${cleanAttrs}>${innerHtml}${closeTag}`
    }

    cursor = closeEnd
    tagPattern.lastIndex = closeEnd
  }

  output += html.slice(cursor)
  return { html: output, headings, idMap }
}

function stripFencedCodeBlocks(markdown: string): string {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n")
  const kept: string[] = []
  let fenceChar = ""
  let fenceLength = 0

  for (const line of lines) {
    const match = /^\s*(`{3,}|~{3,})/.exec(line)
    if (match) {
      const marker = match[1]
      if (fenceLength === 0) {
        fenceChar = marker[0]
        fenceLength = marker.length
        continue
      }
      if (marker[0] === fenceChar && marker.length >= fenceLength) {
        fenceChar = ""
        fenceLength = 0
        continue
      }
    }
    if (fenceLength === 0) {
      kept.push(line)
    }
  }

  return kept.join("\n")
}

function extractUserQueryOutlineLabel(content: string, turnNumber: number): string {
  const fallback = `Q${turnNumber}`
  if (!content) return fallback

  const pickFromText = (raw: string): string => {
    const cleanedLines: string[] = []
    for (const rawLine of raw.replace(/\r\n?/g, "\n").split("\n")) {
      const withoutEmptyImages = rawLine
        .replace(EMPTY_ALT_IMAGE_PATTERN, " ")
        .replace(INVISIBLE_OUTLINE_CHARS, "")
      const trimmed = withoutEmptyImages.trim()
      if (!trimmed) continue
      if (/^([-*_]\s*){3,}$/.test(trimmed)) continue
      if (/^(`{3,}|~{3,})/.test(trimmed)) continue

      const cleaned = cleanOutlineTitle(trimmed).replace(INVISIBLE_OUTLINE_CHARS, "").trim()
      if (cleaned) {
        cleanedLines.push(cleaned)
        if (cleanedLines.join(" ").length >= MAX_OUTLINE_LABEL_LENGTH) break
      }
    }

    if (cleanedLines.length === 0) return ""
    return truncateOutlineLabel(cleanedLines.join(" "))
  }

  // 优先提取代码围栏外的自然语言问题；若整条提问仅为代码块则回退到内容首行
  const proseLabel = pickFromText(stripFencedCodeBlocks(content))
  if (proseLabel) return proseLabel

  const fallbackCodeLabel = pickFromText(content)
  return fallbackCodeLabel || fallback
}

// ==================== 静态阅读器外框与目录大纲 HTML ====================

function renderThemeSegmentedControl(): string {
  const groupLabel = escapeHtml(t("toggleTheme"))
  const autoLabel = escapeHtml(t("themeAuto"))
  const lightLabel = escapeHtml(t("themeLight"))
  const darkLabel = escapeHtml(t("themeDark"))

  return `<div class="gh-theme-seg" role="radiogroup" aria-label="${groupLabel}">
  <button class="gh-theme-seg-btn" type="button" role="radio" data-theme-option="auto" aria-checked="true" tabindex="0" aria-label="${autoLabel}" title="${autoLabel}">${renderSystemIconSvg(14)}</button>
  <button class="gh-theme-seg-btn" type="button" role="radio" data-theme-option="light" aria-checked="false" tabindex="-1" aria-label="${lightLabel}" title="${lightLabel}">${renderSunIconSvg(14)}</button>
  <button class="gh-theme-seg-btn" type="button" role="radio" data-theme-option="dark" aria-checked="false" tabindex="-1" aria-label="${darkLabel}" title="${darkLabel}">${renderMoonIconSvg(14)}</button>
</div>`
}

function renderThoughtsToggleButton(mobile: boolean): string {
  const label = escapeHtml(t("exportHtmlExpandThoughts"))
  const cls = mobile ? "gh-topbar-btn gh-thought-toggle-btn" : "gh-util-btn gh-thought-toggle-btn"
  return `<button class="${cls}" type="button" data-toggle-thoughts="true" data-thoughts-open="false" aria-pressed="false" aria-label="${label}" title="${label}">${renderThoughtsIconSvg(mobile ? 18 : 14)}</button>`
}

function renderWidthToggleButton(): string {
  const label = escapeHtml(t("exportHtmlWidthStandard"))
  return `<button class="gh-util-btn gh-width-btn" type="button" data-toggle-width="true" data-width-mode="standard" aria-label="${label}" title="${label}">${WIDTH_EXPAND_ICON_SVG}${WIDTH_COMPRESS_ICON_SVG}</button>`
}

function renderHeadingLinksHtml(headings: OutlineHeading[], orphan: boolean): string {
  if (headings.length === 0) return ""
  const minLevel = headings.reduce((min, h) => Math.min(min, h.level), 6)

  return headings
    .map((heading) => {
      const depth = Math.min(2, Math.max(0, heading.level - minLevel))
      const escapedText = escapeHtml(heading.text)
      const linkHtml = `<a class="gh-toc-link gh-toc-link--h" data-depth="${depth}" href="#${heading.id}" data-target="${heading.id}" title="${escapedText}"><span class="gh-toc-text">${escapedText}</span></a>`
      return orphan ? `<div class="gh-toc-item gh-toc-item--orphan">${linkHtml}</div>` : linkHtml
    })
    .join("\n")
}

function renderOutlineRailHtml(
  orphanHeadings: OutlineHeading[],
  turnGroups: OutlineTurnGroup[],
  totalOutlineNodes: number,
  userQueryCount: number,
  assistantHeadingCount: number,
  hasThoughts: boolean,
): string {
  const outlineLabel = escapeHtml(t("tabOutline"))
  const closeLabel = escapeHtml(t("close"))
  const expandLabel = escapeHtml(t("expand"))
  const collapseLabel = escapeHtml(t("collapse"))

  const collapsibleGroups = turnGroups.filter((group) => group.headings.length > 0)
  const hasCollapsibleGroups = collapsibleGroups.length > 0
  const autoCollapseSecondary = totalOutlineNodes > 40

  const collapsedStates = turnGroups.map((group, index) => ({
    group,
    collapsed: autoCollapseSecondary && index > 0 && group.headings.length > 0,
  }))
  const initialAllCollapsed =
    hasCollapsibleGroups &&
    collapsedStates
      .filter(({ group }) => group.headings.length > 0)
      .every(({ collapsed }) => collapsed)

  let controlsHtml = ""
  if (assistantHeadingCount > 0 && userQueryCount > 0) {
    const allLabel = escapeHtml(t("exportHtmlOutlineAll"))
    const queriesOnlyLabel = escapeHtml(t("exportHtmlOutlineQueriesOnly"))
    const foldAllLabel = escapeHtml(
      initialAllCollapsed ? t("outlineExpandAll") : t("outlineCollapseAll"),
    )
    const foldAllBtnHtml = hasCollapsibleGroups
      ? `<button class="gh-toc-fold-all" type="button" data-all-collapsed="${initialAllCollapsed ? "true" : "false"}" aria-label="${foldAllLabel}" title="${foldAllLabel}">${FOLD_COLLAPSE_ICON_SVG}${FOLD_EXPAND_ICON_SVG}</button>`
      : ""

    controlsHtml = `  <div class="gh-toc-controls">
    <div class="gh-toc-filter" role="group" aria-label="${outlineLabel}">
      <button class="gh-toc-filter-btn" type="button" data-toc-filter="all" aria-pressed="true">${allLabel}</button>
      <button class="gh-toc-filter-btn" type="button" data-toc-filter="questions" aria-pressed="false">${queriesOnlyLabel}</button>
    </div>
    ${foldAllBtnHtml}
  </div>`
  }

  const tocSections: string[] = []
  if (orphanHeadings.length > 0) {
    tocSections.push(renderHeadingLinksHtml(orphanHeadings, true))
  }

  for (const { group, collapsed } of collapsedStates) {
    const hasChildren = group.headings.length > 0
    const escapedLabel = escapeHtml(group.label)
    const toggleBtnHtml = hasChildren
      ? `<button class="gh-toc-toggle" type="button" aria-expanded="${collapsed ? "false" : "true"}" aria-label="${collapsed ? expandLabel : collapseLabel}" title="${collapsed ? expandLabel : collapseLabel}">${TOC_CHEVRON_SVG}</button>`
      : ""
    const childrenHtml = hasChildren
      ? `\n        <div class="gh-toc-children">\n${renderHeadingLinksHtml(group.headings, false)}\n        </div>`
      : ""

    tocSections.push(
      `      <div class="gh-toc-group" data-turn="${group.turnNumber}" data-has-children="${hasChildren ? "true" : "false"}"${collapsed ? ' data-collapsed="true"' : ""}>
        <div class="gh-toc-row">
          <a class="gh-toc-link gh-toc-link--q" href="#${group.id}" data-target="${group.id}" title="${escapedLabel}"><span class="gh-toc-index" aria-hidden="true">${group.turnNumber}</span><span class="gh-toc-text">${escapedLabel}</span></a>${toggleBtnHtml}
        </div>${childrenHtml}
      </div>`,
    )
  }

  const tocActionsHtml = `<div class="gh-toc-actions">${hasThoughts ? renderThoughtsToggleButton(false) : ""}${renderWidthToggleButton()}${renderThemeSegmentedControl()}</div>`

  return `  <aside id="gh-toc" class="gh-toc" data-filter="all" aria-label="${outlineLabel}">
    <div class="gh-toc-header">
      <span class="gh-toc-title">${outlineLabel}</span>
      <span class="gh-toc-count" data-count-all="${totalOutlineNodes}" data-count-questions="${userQueryCount}">${totalOutlineNodes}</span>
      ${tocActionsHtml}
      <button class="gh-toc-close" type="button" aria-label="${closeLabel}" title="${closeLabel}">${CLOSE_ICON_SVG}</button>
      <div class="gh-toc-progress" aria-hidden="true"><div class="gh-toc-progress-bar"></div></div>
    </div>
${controlsHtml}
    <nav class="gh-toc-scroll" aria-label="${outlineLabel}">
      <div class="gh-toc-list">
${tocSections.join("\n")}
      </div>
    </nav>
  </aside>`
}

// ==================== 首屏零闪烁主题与宽度引导 + 离线交互运行时 ====================

/**
 * 同步执行于 <head> 内 <style> 之后、<body> 解析之前，消除深色模式与阅读宽度首屏闪烁（FOUC）
 */
const THEME_BOOTSTRAP_JS =
  '(function(){var d=document.documentElement,m="auto",w="standard";try{var s=localStorage.getItem("gh-export-theme");if(s==="light"||s==="dark"||s==="auto")m=s;var sw=localStorage.getItem("gh-export-width");if(sw==="standard"||sw==="wide"||sw==="full")w=sw;}catch(e){}var t=m==="auto"?(window.matchMedia&&window.matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light"):m;d.setAttribute("data-theme",t);d.setAttribute("data-theme-mode",m);d.setAttribute("data-width",w);})();'

function getExportHtmlJs(): string {
  const runtimeConfig = safeJsonForScript({
    themeLabels: {
      auto: t("themeAuto"),
      light: t("themeLight"),
      dark: t("themeDark"),
    },
    widthLabels: {
      standard: t("exportHtmlWidthStandard"),
      wide: t("exportHtmlWidthWide"),
      full: t("exportHtmlWidthFull"),
    },
    expandThoughts: t("exportHtmlExpandThoughts"),
    collapseThoughts: t("exportHtmlCollapseThoughts"),
    copiedText: t("exportHtmlCopied"),
    expandAll: t("outlineExpandAll"),
    collapseAll: t("outlineCollapseAll"),
    expand: t("expand"),
    collapse: t("collapse"),
  })

  return `(function () {
  "use strict";
  var KEY = "gh-export-theme";
  var WIDTH_KEY = "gh-export-width";
  var DESKTOP_BP = 1180;
  var CFG = ${runtimeConfig};
  var MODES = ["auto", "light", "dark"];
  var WIDTH_MODES = ["standard", "wide", "full"];

  var docEl = document.documentElement;
  var liveRegion = document.getElementById("gh-live-region");
  var liveTimer = 0;

  function announce(text) {
    if (!liveRegion || !text) return;
    if (liveTimer) clearTimeout(liveTimer);
    liveRegion.textContent = "";
    liveTimer = setTimeout(function () {
      liveRegion.textContent = text;
    }, 20);
  }

  // ---------- 1. 主题同步（三态分段 + 移动循环按钮 + 系统实时监听） ----------
  var segButtons = Array.prototype.slice.call(document.querySelectorAll(".gh-theme-seg-btn"));
  var cycleBtn = document.getElementById("gh-theme-cycle");

  function normalizeMode(mode) {
    return mode === "light" || mode === "dark" || mode === "auto" ? mode : "auto";
  }

  function resolveTheme(mode) {
    if (mode === "light" || mode === "dark") return mode;
    if (window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches) {
      return "dark";
    }
    return "light";
  }

  function applyTheme(mode, persist) {
    mode = normalizeMode(mode);
    docEl.setAttribute("data-theme", resolveTheme(mode));
    docEl.setAttribute("data-theme-mode", mode);

    for (var i = 0; i < segButtons.length; i++) {
      var btn = segButtons[i];
      var selected = btn.getAttribute("data-theme-option") === mode;
      btn.setAttribute("aria-checked", selected ? "true" : "false");
      btn.setAttribute("tabindex", selected ? "0" : "-1");
    }

    if (cycleBtn) {
      var label = (CFG.themeLabels && CFG.themeLabels[mode]) || CFG.themeLabels.auto;
      cycleBtn.setAttribute("data-theme-mode", mode);
      cycleBtn.setAttribute("aria-label", label);
      cycleBtn.setAttribute("title", label);
    }

    if (persist) {
      try {
        localStorage.setItem(KEY, mode);
      } catch (err) {
        /* 隐私或 file:// 限制下仅保持当前页面状态 */
      }
    }
  }

  var initialMode = docEl.getAttribute("data-theme-mode");
  if (!initialMode) {
    try {
      initialMode = localStorage.getItem(KEY);
    } catch (err) {
      initialMode = "auto";
    }
  }
  applyTheme(initialMode || "auto", false);

  for (var s = 0; s < segButtons.length; s++) {
    (function (btn) {
      btn.addEventListener("click", function () {
        applyTheme(btn.getAttribute("data-theme-option"), true);
      });
    })(segButtons[s]);
  }

  var segGroups = Array.prototype.slice.call(document.querySelectorAll(".gh-theme-seg"));
  for (var g = 0; g < segGroups.length; g++) {
    (function (group) {
      group.addEventListener("keydown", function (event) {
        var key = event.key;
        if (key !== "ArrowRight" && key !== "ArrowDown" && key !== "ArrowLeft" && key !== "ArrowUp") {
          return;
        }
        event.preventDefault();
        var current = normalizeMode(docEl.getAttribute("data-theme-mode"));
        var idx = MODES.indexOf(current);
        var delta = key === "ArrowRight" || key === "ArrowDown" ? 1 : -1;
        var nextMode = MODES[(idx + delta + MODES.length) % MODES.length];
        applyTheme(nextMode, true);
        var targetBtn = group.querySelector('[data-theme-option="' + nextMode + '"]');
        if (targetBtn) targetBtn.focus();
      });
    })(segGroups[g]);
  }

  if (cycleBtn) {
    cycleBtn.addEventListener("click", function () {
      var current = normalizeMode(docEl.getAttribute("data-theme-mode"));
      var next = current === "light" ? "dark" : current === "dark" ? "auto" : "light";
      applyTheme(next, true);
    });
  }

  if (window.matchMedia) {
    var darkMedia = window.matchMedia("(prefers-color-scheme: dark)");
    var onSchemeChange = function () {
      if (docEl.getAttribute("data-theme-mode") === "auto") {
        applyTheme("auto", false);
      }
    };
    if (darkMedia.addEventListener) darkMedia.addEventListener("change", onSchemeChange);
    else if (darkMedia.addListener) darkMedia.addListener(onSchemeChange);
  }

  // ---------- 2. 代码块 / Markdown 表格 / 块级 LaTeX 公式复制 ----------
  var copyTimers = typeof WeakMap === "function" ? new WeakMap() : null;

  function fallbackCopy(text, onSuccess) {
    var textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.left = "-9999px";
    textarea.style.top = "0";
    textarea.style.opacity = "0";
    document.body.appendChild(textarea);
    textarea.select();
    try {
      if (document.execCommand("copy")) onSuccess();
    } catch (err) {
      /* 复制失败时不伪造成功状态 */
    }
    document.body.removeChild(textarea);
  }

  function copyWithFeedback(btn, text) {
    if (!btn || !text) return;

    function markCopied() {
      btn.setAttribute("data-copied", "true");
      announce(CFG.copiedText);
      if (copyTimers) {
        var prev = copyTimers.get(btn);
        if (prev) clearTimeout(prev);
        copyTimers.set(
          btn,
          setTimeout(function () {
            btn.removeAttribute("data-copied");
            copyTimers["delete"](btn);
          }, 1600),
        );
      } else {
        setTimeout(function () {
          btn.removeAttribute("data-copied");
        }, 1600);
      }
    }

    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard
        .writeText(text)
        .then(markCopied)
        ["catch"](function () {
          fallbackCopy(text, markCopied);
        });
    } else {
      fallbackCopy(text, markCopied);
    }
  }

  function formatMarkdownLinkTarget(url) {
    if (!url) return "";
    if (/[\\s()]/.test(url)) {
      return "<" + url.replace(/[<>]/g, encodeURIComponent) + ">";
    }
    return url;
  }

  function escapeMarkdownBrackets(text) {
    return text.replace(/([\\[\\]])/g, "\\\\$1");
  }

  function extractTableCellMarkdown(node) {
    if (!node) return "";
    if (node.nodeType === 3) return node.nodeValue || "";
    if (node.nodeType !== 1) return "";
    var tag = node.tagName ? node.tagName.toLowerCase() : "";
    if (tag === "br") return "<br>";
    if (node.hasAttribute && node.hasAttribute("data-math")) {
      var latex = (node.getAttribute("data-math") || "").trim();
      if (!latex) return "";
      return node.classList && node.classList.contains("math-block")
        ? "$$" + latex + "$$"
        : "$" + latex + "$";
    }
    if (tag === "code") {
      return "\`" + (node.textContent || "") + "\`";
    }
    if (tag === "img") {
      var src = (node.getAttribute("src") || "").trim();
      var alt = (node.getAttribute("alt") || "").trim();
      if (!src) return alt;
      return "![" + escapeMarkdownBrackets(alt) + "](" + formatMarkdownLinkTarget(src) + ")";
    }
    if (tag === "a") {
      var href = (node.getAttribute("href") || "").trim();
      var linkText = "";
      for (var aIdx = 0; aIdx < node.childNodes.length; aIdx++) {
        linkText += extractTableCellMarkdown(node.childNodes[aIdx]);
      }
      var cleanLabel = linkText.trim();
      if (!href) return linkText;
      return "[" + (cleanLabel || href) + "](" + formatMarkdownLinkTarget(href) + ")";
    }
    var out = "";
    for (var i = 0; i < node.childNodes.length; i++) {
      out += extractTableCellMarkdown(node.childNodes[i]);
    }
    return out;
  }

  function serializeTableToMarkdown(table) {
    if (!table) return "";
    var allRows = Array.prototype.slice.call(table.querySelectorAll("tr"));
    if (allRows.length === 0) return "";

    var rows = [];
    var alignments = [];
    var colCount = 0;

    for (var r = 0; r < allRows.length; r++) {
      var cells = Array.prototype.slice.call(allRows[r].children).filter(function (el) {
        var tname = el.tagName ? el.tagName.toLowerCase() : "";
        return tname === "th" || tname === "td";
      });
      if (cells.length === 0) continue;
      if (cells.length > colCount) colCount = cells.length;
      var rowValues = [];
      for (var c = 0; c < cells.length; c++) {
        var raw = extractTableCellMarkdown(cells[c])
          .replace(/\\r?\\n+/g, " ")
          .replace(/\\s+/g, " ")
          .trim()
          .replace(/\\|/g, "\\\\|");
        rowValues.push(raw);
        if (rows.length === 0) {
          var align = (cells[c].style && cells[c].style.textAlign) || cells[c].getAttribute("align") || "";
          align = align.toLowerCase();
          alignments.push(align === "center" ? ":---:" : align === "right" ? "---:" : "---");
        }
      }
      rows.push(rowValues);
    }
    if (rows.length === 0 || colCount === 0) return "";

    function formatRow(values) {
      var padded = [];
      for (var i = 0; i < colCount; i++) {
        padded.push(i < values.length ? values[i] : "");
      }
      return "| " + padded.join(" | ") + " |";
    }

    var sep = [];
    for (var sIdx = 0; sIdx < colCount; sIdx++) {
      sep.push(alignments[sIdx] || "---");
    }

    var lines = [formatRow(rows[0]), "| " + sep.join(" | ") + " |"];
    for (var b = 1; b < rows.length; b++) {
      lines.push(formatRow(rows[b]));
    }
    return lines.join("\\n");
  }

  document.addEventListener("click", function (event) {
    var target = event.target;
    if (!target || !target.closest) return;

    var codeBtn = target.closest("[data-copy-code]");
    if (codeBtn) {
      var codeWrapper = codeBtn.closest(".gh-code-wrapper");
      if (!codeWrapper) return;
      var codeEl = codeWrapper.querySelector("pre code") || codeWrapper.querySelector("pre");
      if (!codeEl) return;
      copyWithFeedback(codeBtn, codeEl.textContent || "");
      return;
    }

    var tableBtn = target.closest("[data-copy-table]");
    if (tableBtn) {
      var tableBox = tableBtn.closest(".gh-table-box");
      var tableEl = tableBox ? tableBox.querySelector("table") : null;
      if (!tableEl) return;
      copyWithFeedback(tableBtn, serializeTableToMarkdown(tableEl));
      return;
    }

    var mathBtn = target.closest("[data-copy-math]");
    if (mathBtn) {
      var mathWrap = mathBtn.closest(".gh-math-wrapper");
      var mathBlock = mathWrap ? mathWrap.querySelector(".math-block") : null;
      if (!mathBlock) return;
      var latex = (mathBlock.getAttribute("data-math") || "").trim();
      if (!latex) {
        var ann = mathBlock.querySelector('annotation[encoding="application/x-tex"]');
        latex = ann && ann.textContent ? ann.textContent.trim() : (mathBlock.textContent || "").trim();
      }
      copyWithFeedback(mathBtn, latex);
    }
  });

  // ---------- 3. 顶栏标题显隐、阅读进度与目录大纲交互 ----------
  var topbar = document.querySelector(".gh-topbar");
  var docHeading = document.querySelector(".gh-doc-header h1");
  var toc = document.getElementById("gh-toc");
  var tocScroll = toc ? toc.querySelector(".gh-toc-scroll") : null;
  var tocCount = toc ? toc.querySelector(".gh-toc-count") : null;
  var progressBar = toc ? toc.querySelector(".gh-toc-progress-bar") : null;
  var foldAllBtn = toc ? toc.querySelector(".gh-toc-fold-all") : null;
  var filterButtons = toc
    ? Array.prototype.slice.call(toc.querySelectorAll("[data-toc-filter]"))
    : [];
  var collapsibleGroups = toc
    ? Array.prototype.slice.call(toc.querySelectorAll('.gh-toc-group[data-has-children="true"]'))
    : [];
  var tocOpenBtn = document.getElementById("gh-toc-open");
  var tocCloseBtn = toc ? toc.querySelector(".gh-toc-close") : null;
  var tocBackdrop = document.getElementById("gh-toc-backdrop");

  var tocEntries = [];
  if (toc) {
    var tocLinks = Array.prototype.slice.call(toc.querySelectorAll("a.gh-toc-link[data-target]"));
    for (var k = 0; k < tocLinks.length; k++) {
      var link = tocLinks[k];
      var targetId = link.getAttribute("data-target");
      var targetEl = targetId ? document.getElementById(targetId) : null;
      if (!targetEl) continue;
      tocEntries.push({
        link: link,
        targetId: targetId,
        targetEl: targetEl,
        rowEl: link.closest(".gh-toc-row"),
        groupEl: link.closest(".gh-toc-group"),
        isQuestion: link.classList.contains("gh-toc-link--q"),
      });
    }
  }

  var filterMode = "all";
  var lastVisibleActiveLink = null;
  var activeFlashTarget = null;
  var activeFlashTimer = 0;
  var scrollLockEntry = null;
  var scrollLockTimer = 0;

  function prefersReducedMotion() {
    return Boolean(
      window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches,
    );
  }

  function clearScrollLock() {
    scrollLockEntry = null;
    if (scrollLockTimer) {
      clearTimeout(scrollLockTimer);
      scrollLockTimer = 0;
    }
  }

  function lockScrollToEntry(entry) {
    clearScrollLock();
    if (!entry) return;
    scrollLockEntry = entry;
    scrollLockTimer = setTimeout(function () {
      scrollLockEntry = null;
      scrollLockTimer = 0;
    }, 900);
  }

  function syncTocScrollFade() {
    if (!tocScroll) return;
    var maxTop = tocScroll.scrollHeight - tocScroll.clientHeight;
    if (maxTop <= 2) {
      tocScroll.removeAttribute("data-fade-top");
      tocScroll.removeAttribute("data-fade-bottom");
      return;
    }
    if (tocScroll.scrollTop > 4) tocScroll.setAttribute("data-fade-top", "true");
    else tocScroll.removeAttribute("data-fade-top");
    if (tocScroll.scrollTop < maxTop - 4) tocScroll.setAttribute("data-fade-bottom", "true");
    else tocScroll.removeAttribute("data-fade-bottom");
  }

  function setGroupCollapsed(group, collapsed) {
    if (collapsed) group.setAttribute("data-collapsed", "true");
    else group.removeAttribute("data-collapsed");
    var toggle = group.querySelector(".gh-toc-toggle");
    if (toggle) {
      var label = collapsed ? CFG.expand : CFG.collapse;
      toggle.setAttribute("aria-expanded", collapsed ? "false" : "true");
      toggle.setAttribute("aria-label", label);
      toggle.setAttribute("title", label);
    }
  }

  function syncFoldAllButton() {
    if (!foldAllBtn || collapsibleGroups.length === 0) return;
    var allCollapsed = true;
    for (var i = 0; i < collapsibleGroups.length; i++) {
      if (collapsibleGroups[i].getAttribute("data-collapsed") !== "true") {
        allCollapsed = false;
        break;
      }
    }
    var label = allCollapsed ? CFG.expandAll : CFG.collapseAll;
    foldAllBtn.setAttribute("data-all-collapsed", allCollapsed ? "true" : "false");
    foldAllBtn.setAttribute("aria-label", label);
    foldAllBtn.setAttribute("title", label);
  }

  function clearActiveStates() {
    for (var i = 0; i < tocEntries.length; i++) {
      var item = tocEntries[i];
      item.link.classList.remove("is-active", "is-active-ancestor");
      item.link.removeAttribute("aria-current");
      if (item.rowEl) item.rowEl.classList.remove("is-active", "is-active-ancestor");
      if (item.groupEl) item.groupEl.classList.remove("is-active-ancestor");
    }
  }

  function ensureTocLinkVisible(link) {
    if (!tocScroll || !link) return;
    if (tocScroll.scrollHeight <= tocScroll.clientHeight) return;
    var containerRect = tocScroll.getBoundingClientRect();
    var linkRect = link.getBoundingClientRect();
    var pad = 20;
    if (linkRect.top < containerRect.top + pad) {
      tocScroll.scrollTop += linkRect.top - containerRect.top - pad;
    } else if (linkRect.bottom > containerRect.bottom - pad) {
      tocScroll.scrollTop += linkRect.bottom - containerRect.bottom + pad;
    }
  }

  function applyActiveEntry(entry) {
    clearActiveStates();
    if (!entry) {
      lastVisibleActiveLink = null;
      return;
    }

    var visibleLink = null;
    if (filterMode === "questions") {
      if (entry.isQuestion) {
        entry.link.classList.add("is-active");
        entry.link.setAttribute("aria-current", "location");
        if (entry.rowEl) entry.rowEl.classList.add("is-active");
        visibleLink = entry.link;
      } else if (entry.groupEl) {
        var parentQ = entry.groupEl.querySelector(".gh-toc-link--q");
        var parentRow = entry.groupEl.querySelector(".gh-toc-row");
        if (parentQ) {
          parentQ.classList.add("is-active");
          parentQ.setAttribute("aria-current", "location");
          visibleLink = parentQ;
        }
        if (parentRow) parentRow.classList.add("is-active");
      }
    } else if (
      !entry.isQuestion &&
      entry.groupEl &&
      entry.groupEl.getAttribute("data-collapsed") === "true"
    ) {
      entry.groupEl.classList.add("is-active-ancestor");
      var collapsedParentRow = entry.groupEl.querySelector(".gh-toc-row");
      if (collapsedParentRow) collapsedParentRow.classList.add("is-active-ancestor");
      var collapsedParentQ = entry.groupEl.querySelector(".gh-toc-link--q");
      if (collapsedParentQ) {
        collapsedParentQ.classList.add("is-active-ancestor");
        collapsedParentQ.setAttribute("aria-current", "location");
        visibleLink = collapsedParentQ;
      }
    } else {
      entry.link.classList.add("is-active");
      entry.link.setAttribute("aria-current", "location");
      if (entry.rowEl) entry.rowEl.classList.add("is-active");
      visibleLink = entry.link;
    }

    if (visibleLink && visibleLink !== lastVisibleActiveLink) {
      lastVisibleActiveLink = visibleLink;
      ensureTocLinkVisible(visibleLink);
    }
  }

  function updateScrollState() {
    if (topbar && docHeading) {
      var headingBottom = docHeading.getBoundingClientRect().bottom;
      topbar.classList.toggle("is-scrolled", headingBottom <= 56);
    }

    if (progressBar) {
      var maxScroll = Math.max(0, docEl.scrollHeight - window.innerHeight);
      var ratio = maxScroll > 0 ? Math.min(1, Math.max(0, window.scrollY / maxScroll)) : 1;
      progressBar.style.transform = "scaleX(" + ratio.toFixed(4) + ")";
    }

    if (tocEntries.length === 0) return;

    if (scrollLockEntry) {
      applyActiveEntry(scrollLockEntry);
      syncTocScrollFade();
      return;
    }

    var activeOffset = window.innerWidth < DESKTOP_BP ? 96 : 64;
    var atBottom =
      window.scrollY > 0 && window.innerHeight + window.scrollY >= docEl.scrollHeight - 24;

    var activeEntry = null;
    if (atBottom) {
      activeEntry = tocEntries[tocEntries.length - 1];
    } else {
      for (var i = 0; i < tocEntries.length; i++) {
        var top = tocEntries[i].targetEl.getBoundingClientRect().top;
        if (top <= activeOffset) {
          activeEntry = tocEntries[i];
        } else {
          break;
        }
      }
      if (!activeEntry) activeEntry = tocEntries[0];
    }

    applyActiveEntry(activeEntry);
    syncTocScrollFade();
  }

  var scrollRaf = 0;
  function scheduleScrollUpdate() {
    if (scrollRaf) return;
    scrollRaf = window.requestAnimationFrame(function () {
      scrollRaf = 0;
      updateScrollState();
    });
  }

  var tocFadeRaf = 0;
  function scheduleTocFadeSync() {
    if (tocFadeRaf) return;
    tocFadeRaf = window.requestAnimationFrame(function () {
      tocFadeRaf = 0;
      syncTocScrollFade();
    });
  }

  window.addEventListener("scroll", scheduleScrollUpdate, { passive: true });
  window.addEventListener("resize", scheduleScrollUpdate, { passive: true });
  window.addEventListener("wheel", clearScrollLock, { passive: true });
  window.addEventListener("touchstart", clearScrollLock, { passive: true });
  window.addEventListener("keydown", function (event) {
    if (
      scrollLockEntry &&
      (event.key === "ArrowDown" ||
        event.key === "ArrowUp" ||
        event.key === "PageDown" ||
        event.key === "PageUp" ||
        event.key === "Home" ||
        event.key === "End" ||
        event.key === " ")
    ) {
      clearScrollLock();
    }
  });
  if (tocScroll) {
    tocScroll.addEventListener("scroll", scheduleTocFadeSync, { passive: true });
  }

  // ---------- 4. 移动端目录抽屉（焦点陷阱 + Esc + 滚动锁 + 宽屏复位） ----------
  var drawerOpen = false;

  function getDrawerFocusable() {
    if (!toc) return [];
    var candidates = Array.prototype.slice.call(
      toc.querySelectorAll('button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])'),
    );
    var visible = [];
    for (var i = 0; i < candidates.length; i++) {
      var el = candidates[i];
      if (el.getClientRects().length > 0 && window.getComputedStyle(el).visibility !== "hidden") {
        visible.push(el);
      }
    }
    return visible;
  }

  function openDrawer() {
    if (!toc || window.innerWidth >= DESKTOP_BP) return;
    drawerOpen = true;
    toc.classList.add("is-open");
    toc.setAttribute("role", "dialog");
    toc.setAttribute("aria-modal", "true");
    if (tocBackdrop) tocBackdrop.hidden = false;
    if (tocOpenBtn) tocOpenBtn.setAttribute("aria-expanded", "true");
    docEl.classList.add("is-toc-open");
    document.body.classList.add("is-toc-open");
    syncTocScrollFade();
    var focusTarget = tocCloseBtn || getDrawerFocusable()[0];
    if (focusTarget) focusTarget.focus();
  }

  function closeDrawer(restoreFocus) {
    if (!drawerOpen || !toc) return;
    drawerOpen = false;
    toc.classList.remove("is-open");
    toc.removeAttribute("role");
    toc.removeAttribute("aria-modal");
    if (tocBackdrop) tocBackdrop.hidden = true;
    if (tocOpenBtn) tocOpenBtn.setAttribute("aria-expanded", "false");
    docEl.classList.remove("is-toc-open");
    document.body.classList.remove("is-toc-open");
    if (restoreFocus && tocOpenBtn) tocOpenBtn.focus();
  }

  if (tocOpenBtn) {
    tocOpenBtn.addEventListener("click", function () {
      if (drawerOpen) closeDrawer(true);
      else openDrawer();
    });
  }
  if (tocCloseBtn) {
    tocCloseBtn.addEventListener("click", function () {
      closeDrawer(true);
    });
  }
  if (tocBackdrop) {
    tocBackdrop.addEventListener("click", function () {
      closeDrawer(true);
    });
  }

  document.addEventListener("keydown", function (event) {
    if (!drawerOpen) return;
    if (event.key === "Escape") {
      event.preventDefault();
      closeDrawer(true);
      return;
    }
    if (event.key === "Tab") {
      var focusables = getDrawerFocusable();
      if (focusables.length === 0) return;
      var first = focusables[0];
      var last = focusables[focusables.length - 1];
      var active = document.activeElement;
      if (event.shiftKey) {
        if (active === first || !toc.contains(active)) {
          event.preventDefault();
          last.focus();
        }
      } else if (active === last || !toc.contains(active)) {
        event.preventDefault();
        first.focus();
      }
    }
  });

  if (window.matchMedia) {
    var desktopMedia = window.matchMedia("(min-width: " + DESKTOP_BP + "px)");
    var onBreakpointChange = function (e) {
      if (e.matches && drawerOpen) closeDrawer(false);
    };
    if (desktopMedia.addEventListener) desktopMedia.addEventListener("change", onBreakpointChange);
    else if (desktopMedia.addListener) desktopMedia.addListener(onBreakpointChange);
  }

  // ---------- 5. 目录筛选、分组折叠、一键展开/折叠与平滑跳转 ----------
  if (toc) {
    for (var f = 0; f < filterButtons.length; f++) {
      (function (btn) {
        btn.addEventListener("click", function () {
          var nextFilter = btn.getAttribute("data-toc-filter") === "questions" ? "questions" : "all";
          if (nextFilter === filterMode) return;
          filterMode = nextFilter;
          toc.setAttribute("data-filter", filterMode);
          for (var j = 0; j < filterButtons.length; j++) {
            var pressed = filterButtons[j].getAttribute("data-toc-filter") === filterMode;
            filterButtons[j].setAttribute("aria-pressed", pressed ? "true" : "false");
          }
          if (tocCount) {
            var countVal =
              filterMode === "questions"
                ? tocCount.getAttribute("data-count-questions")
                : tocCount.getAttribute("data-count-all");
            if (countVal !== null) tocCount.textContent = countVal;
          }
          clearScrollLock();
          updateScrollState();
        });
      })(filterButtons[f]);
    }

    if (foldAllBtn) {
      foldAllBtn.addEventListener("click", function () {
        var allCollapsed = foldAllBtn.getAttribute("data-all-collapsed") === "true";
        var nextCollapsed = !allCollapsed;
        for (var i = 0; i < collapsibleGroups.length; i++) {
          setGroupCollapsed(collapsibleGroups[i], nextCollapsed);
        }
        syncFoldAllButton();
        clearScrollLock();
        updateScrollState();
      });
    }

    toc.addEventListener("click", function (event) {
      var target = event.target;
      var toggle = target && target.closest ? target.closest(".gh-toc-toggle") : null;
      if (toggle) {
        var group = toggle.closest(".gh-toc-group");
        if (group) {
          var isCollapsed = group.getAttribute("data-collapsed") === "true";
          setGroupCollapsed(group, !isCollapsed);
          syncFoldAllButton();
          clearScrollLock();
          updateScrollState();
        }
        return;
      }

      var link = target && target.closest ? target.closest("a.gh-toc-link[data-target]") : null;
      if (!link) return;
      var targetId = link.getAttribute("data-target");
      var dest = targetId ? document.getElementById(targetId) : null;
      if (!dest) return;

      event.preventDefault();
      if (drawerOpen) closeDrawer(false);

      var clickedEntry = null;
      for (var i = 0; i < tocEntries.length; i++) {
        if (tocEntries[i].link === link) {
          clickedEntry = tocEntries[i];
          break;
        }
      }
      if (clickedEntry) {
        lockScrollToEntry(clickedEntry);
        applyActiveEntry(clickedEntry);
      }

      var reduced = prefersReducedMotion();
      dest.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "start" });

      if (!reduced) {
        if (activeFlashTarget) activeFlashTarget.classList.remove("gh-target-flash");
        if (activeFlashTimer) clearTimeout(activeFlashTimer);
        void dest.offsetWidth;
        dest.classList.add("gh-target-flash");
        activeFlashTarget = dest;
        activeFlashTimer = setTimeout(function () {
          dest.classList.remove("gh-target-flash");
          if (activeFlashTarget === dest) activeFlashTarget = null;
          activeFlashTimer = 0;
        }, 1100);
      }

      try {
        history.replaceState(null, "", "#" + targetId);
      } catch (err) {
        /* file:// 等受限环境下忽略历史 API 异常 */
      }
    });

    syncFoldAllButton();
  }

  function syncTocHashTarget(decodedId) {
    if (!toc || !decodedId) return;
    for (var i = 0; i < tocEntries.length; i++) {
      var entry = tocEntries[i];
      if (entry.targetId !== decodedId) continue;
      if (entry.groupEl && entry.groupEl.getAttribute("data-collapsed") === "true") {
        setGroupCollapsed(entry.groupEl, false);
        syncFoldAllButton();
      }
      lockScrollToEntry(entry);
      applyActiveEntry(entry);
      syncTocScrollFade();
      break;
    }
  }

  // ---------- 6. 阅读宽度切换与全部思考过程一键展折 ----------
  var widthButtons = Array.prototype.slice.call(document.querySelectorAll("[data-toggle-width]"));

  function normalizeWidthMode(mode) {
    return mode === "wide" || mode === "full" || mode === "standard" ? mode : "standard";
  }

  function applyWidthMode(mode, persist) {
    mode = normalizeWidthMode(mode);
    docEl.setAttribute("data-width", mode);
    var label = (CFG.widthLabels && CFG.widthLabels[mode]) || CFG.widthLabels.standard;
    for (var i = 0; i < widthButtons.length; i++) {
      var btn = widthButtons[i];
      btn.setAttribute("data-width-mode", mode);
      btn.setAttribute("aria-label", label);
      btn.setAttribute("title", label);
    }
    if (persist) {
      try {
        localStorage.setItem(WIDTH_KEY, mode);
      } catch (err) {
        /* 存储不可用时仅保持当前页面状态 */
      }
    }
    updateScrollState();
    syncTocScrollFade();
  }

  if (widthButtons.length > 0) {
    var initialWidth = docEl.getAttribute("data-width");
    if (!initialWidth) {
      try {
        initialWidth = localStorage.getItem(WIDTH_KEY);
      } catch (err) {
        initialWidth = "standard";
      }
    }
    applyWidthMode(initialWidth || "standard", false);
    for (var wIdx = 0; wIdx < widthButtons.length; wIdx++) {
      widthButtons[wIdx].addEventListener("click", function () {
        var current = normalizeWidthMode(docEl.getAttribute("data-width"));
        var nextIdx = (WIDTH_MODES.indexOf(current) + 1) % WIDTH_MODES.length;
        applyWidthMode(WIDTH_MODES[nextIdx], true);
      });
    }
  }

  var thoughtBlocks = Array.prototype.slice.call(document.querySelectorAll("details.gh-thought"));
  var thoughtToggleButtons = Array.prototype.slice.call(
    document.querySelectorAll("[data-toggle-thoughts]"),
  );

  function syncThoughtsButtons() {
    if (thoughtToggleButtons.length === 0 || thoughtBlocks.length === 0) return;
    var allOpen = true;
    for (var i = 0; i < thoughtBlocks.length; i++) {
      if (!thoughtBlocks[i].open) {
        allOpen = false;
        break;
      }
    }
    var label = allOpen ? CFG.collapseThoughts : CFG.expandThoughts;
    for (var b = 0; b < thoughtToggleButtons.length; b++) {
      var btn = thoughtToggleButtons[b];
      btn.setAttribute("data-thoughts-open", allOpen ? "true" : "false");
      btn.setAttribute("aria-pressed", allOpen ? "true" : "false");
      btn.setAttribute("aria-label", label);
      btn.setAttribute("title", label);
    }
  }

  if (thoughtBlocks.length > 0 && thoughtToggleButtons.length > 0) {
    for (var tb = 0; tb < thoughtToggleButtons.length; tb++) {
      thoughtToggleButtons[tb].addEventListener("click", function () {
        var allOpen = thoughtToggleButtons[0].getAttribute("data-thoughts-open") === "true";
        var nextOpen = !allOpen;
        for (var i = 0; i < thoughtBlocks.length; i++) {
          thoughtBlocks[i].open = nextOpen;
        }
        syncThoughtsButtons();
        clearScrollLock();
        updateScrollState();
        syncTocScrollFade();
      });
    }
    for (var dIdx = 0; dIdx < thoughtBlocks.length; dIdx++) {
      thoughtBlocks[dIdx].addEventListener("toggle", function () {
        syncThoughtsButtons();
        scheduleScrollUpdate();
      });
    }
    syncThoughtsButtons();
  }

  function decodeHashFragment(rawHash) {
    if (!rawHash) return "";
    try {
      return decodeURIComponent(rawHash);
    } catch (err) {
      return rawHash;
    }
  }

  function revealDetailsAncestors(dest) {
    if (!dest) return false;
    var openedDetails = false;
    var openedThought = false;
    var parent = dest.parentElement;
    while (parent) {
      if (parent.tagName === "DETAILS" && !parent.open) {
        parent.open = true;
        openedDetails = true;
        if (parent.classList && parent.classList.contains("gh-thought")) {
          openedThought = true;
        }
      }
      parent = parent.parentElement;
    }
    if (openedThought) syncThoughtsButtons();
    return openedDetails;
  }

  function syncHashTarget() {
    var rawHash = window.location.hash ? window.location.hash.slice(1) : "";
    if (!rawHash) return;
    var decodedId = decodeHashFragment(rawHash);
    var dest = document.getElementById(decodedId);
    if (dest && revealDetailsAncestors(dest)) {
      dest.scrollIntoView({ behavior: "auto", block: "start" });
    }
    syncTocHashTarget(decodedId);
  }

  var conversationEl = document.querySelector(".gh-conversation");
  if (conversationEl) {
    conversationEl.addEventListener("click", function (event) {
      var target = event.target;
      var link = target && target.closest ? target.closest('a[href^="#"]') : null;
      if (!link) return;
      var href = link.getAttribute("href") || "";
      if (href.length <= 1) return;
      var decodedId = decodeHashFragment(href.slice(1));
      var dest = document.getElementById(decodedId);
      if (dest) revealDetailsAncestors(dest);
      syncTocHashTarget(decodedId);
    });
  }

  window.addEventListener("hashchange", syncHashTarget);
  syncHashTarget();

  updateScrollState();
  syncTocScrollFade();
  window.requestAnimationFrame(function () {
    docEl.classList.add("gh-ready");
  });
})();`
}

// ==================== 消息与整页文档装配 ====================

function formatMessageHtml(
  msg: ExportMessage,
  metadata: ExportMetadata,
  renderedBodyHtml: string,
  turnNumber?: number,
  articleId?: string,
): string {
  const isUser = msg.role === "user"
  const isAssistant = msg.role === "assistant"
  let label = isUser
    ? metadata.customUserName || t("exportUserLabel")
    : isAssistant
      ? metadata.customModelName || metadata.source
      : msg.role

  if (metadata.showIndex && turnNumber) {
    label = `${turnNumber}. ${label}`
  }
  const icon = isUser ? USER_ICON_SVG : ASSISTANT_ICON_SVG
  const idAttr = articleId ? ` id="${articleId}"` : ""

  return `<article${idAttr} class="gh-message" data-role="${escapeHtml(msg.role)}">
  <div class="gh-msg-head">
    <span class="gh-avatar" aria-hidden="true">${icon}</span>
    <span class="gh-msg-name">${escapeHtml(label)}</span>
  </div>
  <div class="gh-markdown-preview">${renderedBodyHtml}</div>
</article>`
}

/**
 * 格式化为自包含的单文件 HTML
 */
export function formatToHTML(metadata: ExportMetadata, messages: ExportMessage[]): string {
  const rawLang = getCurrentLang() || "en"
  const lang = escapeHtml(rawLang)
  const brandUrl = getOphelBrandUrl(rawLang)
  const brandTitle = escapeHtml(`${OPHEL_BRAND_NAME} (${brandUrl})`)
  const title = escapeHtml(metadata.title)
  const rawTime = metadata.exportTime?.trim() || ""
  const rawSource = metadata.source?.trim() || ""
  const time = escapeHtml(rawTime)
  const source = escapeHtml(rawSource)
  const safeSourceUrl = getSafeExternalUrl(metadata.url)
  const hideMetaDot = !rawTime || !rawSource
  const hasLeadingMeta = Boolean(rawTime || rawSource)
  const sourceNodeHtml =
    rawSource && safeSourceUrl
      ? `<a class="gh-doc-source" href="${escapeHtml(safeSourceUrl)}" target="_blank" rel="noopener noreferrer"><span>${source}</span>${EXTERNAL_LINK_ICON_SVG}</a>`
      : `<span class="gh-doc-source">${source}</span>`
  const headerBrandHtml = `<a class="gh-doc-brand gh-doc-brand--header" href="${brandUrl}" target="_blank" rel="noopener noreferrer" title="${brandTitle}"${hasLeadingMeta ? "" : ' data-solo="true"'}><span class="gh-brand-logo" aria-hidden="true">${OPHEL_HEADER_LOGO_SVG}</span><span class="gh-doc-brand-name">${OPHEL_BRAND_NAME}</span>${BRAND_EXTERNAL_LINK_ICON_SVG}</a>`
  const footerBrandHtml = `<a class="gh-doc-brand gh-doc-brand--footer" href="${brandUrl}" target="_blank" rel="noopener noreferrer" title="${brandTitle}"><span class="gh-brand-logo" aria-hidden="true">${OPHEL_FOOTER_LOGO_SVG}</span><span class="gh-doc-brand-name">${OPHEL_BRAND_NAME}</span><span class="gh-doc-brand-sep" aria-hidden="true">·</span><span class="gh-doc-brand-host">${OPHEL_WEBSITE_HOST}</span>${BRAND_EXTERNAL_LINK_ICON_SVG}</a>`
  const normalizedMessages = normalizeExportMessages(messages)

  const orphanHeadings: OutlineHeading[] = []
  const turnGroups: OutlineTurnGroup[] = []
  const headingSeqByTurn = new Map<number, number>()
  const nextHeadingSeq = (turn: number): number => {
    const next = (headingSeqByTurn.get(turn) || 0) + 1
    headingSeqByTurn.set(turn, next)
    return next
  }

  const renderedMessages = normalizedMessages.map((msg) => ({
    msg,
    rendered: renderExportMarkdown(msg.content),
  }))
  const referencedFragments = collectReferencedFragments(
    renderedMessages.map((item) => item.rendered),
  )

  let fallbackAnchorSeq = 0
  const nextFallbackAnchorId = (): string => {
    fallbackAnchorSeq += 1
    return `gh-a-${fallbackAnchorSeq}`
  }

  const globalAnchorMap = new Map<string, string>()
  const mergeGlobalAnchors = (idMap: Map<string, string>): void => {
    for (const [oldId, newId] of idMap) {
      if (!globalAnchorMap.has(oldId)) {
        globalAnchorMap.set(oldId, newId)
      }
    }
  }

  let turnNumber = 0
  const preparedMessages = renderedMessages.map(({ msg, rendered }) => {
    if (msg.role === "user") {
      turnNumber += 1
      const turnId = `gh-turn-${turnNumber}`
      const queryLabel = extractUserQueryOutlineLabel(msg.content, turnNumber)
      turnGroups.push({
        turnNumber,
        id: turnId,
        label: queryLabel,
        headings: [],
      })
      const { html, idMap } = rewriteUserHeadings(
        rendered,
        referencedFragments,
        nextFallbackAnchorId,
      )
      mergeGlobalAnchors(idMap)
      return { msg, html, idMap, turnNumber, articleId: turnId }
    }

    const { html, headings, idMap } = indexAssistantHeadings(
      rendered,
      turnNumber,
      () => nextHeadingSeq(turnNumber),
      referencedFragments,
      nextFallbackAnchorId,
    )
    mergeGlobalAnchors(idMap)

    if (headings.length > 0) {
      if (turnGroups.length > 0) {
        turnGroups[turnGroups.length - 1].headings.push(...headings)
      } else {
        orphanHeadings.push(...headings)
      }
    }

    // 开场 assistant（turnNumber 仍为 0）不传序号，标题不编号
    return {
      msg,
      html,
      idMap,
      turnNumber: turnNumber > 0 ? turnNumber : undefined,
      articleId: undefined,
    }
  })

  const shouldRewriteFragments = referencedFragments.size > 0 && globalAnchorMap.size > 0
  const messagesHtml = preparedMessages
    .map(({ msg, html, idMap, turnNumber: msgTurn, articleId }) => {
      const finalBodyHtml = shouldRewriteFragments
        ? rewriteFragmentLinks(html, idMap, globalAnchorMap)
        : html
      return formatMessageHtml(msg, metadata, finalBodyHtml, msgTurn, articleId)
    })
    .join("\n")

  const userQueryCount = turnGroups.length
  const assistantHeadingCount =
    orphanHeadings.length + turnGroups.reduce((sum, group) => sum + group.headings.length, 0)
  const totalOutlineNodes = userQueryCount + assistantHeadingCount
  const hasOutline = userQueryCount >= 2 || totalOutlineNodes >= 3
  const hasThoughts = messagesHtml.includes('<details class="gh-thought">')

  const outlineLabel = escapeHtml(t("tabOutline"))
  const themeAutoLabel = escapeHtml(t("themeAuto"))

  const topbarOpenBtnHtml = hasOutline
    ? `\n  <button id="gh-toc-open" class="gh-topbar-btn" type="button" aria-label="${outlineLabel}" title="${outlineLabel}" aria-controls="gh-toc" aria-expanded="false">${OUTLINE_ICON_SVG}</button>`
    : ""
  const topbarThoughtsBtnHtml = hasThoughts ? `\n  ${renderThoughtsToggleButton(true)}` : ""

  const topbarHtml = `<header class="gh-topbar" data-has-outline="${hasOutline ? "true" : "false"}">${topbarOpenBtnHtml}
  <span class="gh-topbar-title" title="${title}">${title}</span>${topbarThoughtsBtnHtml}
  <button id="gh-theme-cycle" class="gh-topbar-btn" type="button" data-theme-mode="auto" aria-label="${themeAutoLabel}" title="${themeAutoLabel}">${renderSunIconSvg(18)}${renderMoonIconSvg(18)}${renderSystemIconSvg(18)}</button>
</header>`

  const readerToolsHtml = hasOutline
    ? ""
    : `<div class="gh-reader-tools">
  ${hasThoughts ? renderThoughtsToggleButton(false) : ""}${renderWidthToggleButton()}${renderThemeSegmentedControl()}
</div>`

  const tocHtml = hasOutline
    ? `\n${renderOutlineRailHtml(
        orphanHeadings,
        turnGroups,
        totalOutlineNodes,
        userQueryCount,
        assistantHeadingCount,
        hasThoughts,
      )}`
    : ""

  const tocBackdropHtml = hasOutline
    ? '\n<div id="gh-toc-backdrop" class="gh-toc-backdrop" hidden></div>'
    : ""

  return `<!DOCTYPE html>
<html lang="${lang}" data-theme="auto" data-theme-mode="auto" data-width="standard" data-reader="standalone">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<link rel="icon" type="image/svg+xml" href="${OPHEL_FAVICON_DATA_URI}">
<style>${getExportHtmlCss()}</style>
<script>${THEME_BOOTSTRAP_JS}</script>
</head>
<body>
${topbarHtml}${readerToolsHtml ? `\n${readerToolsHtml}` : ""}
<div class="gh-layout" data-has-outline="${hasOutline ? "true" : "false"}">
  <main class="gh-shell">
    <header class="gh-doc-header">
      <h1>${title}</h1>
      <div class="gh-doc-meta">
        <span class="gh-doc-time">${time}</span>
        <span class="gh-meta-dot" aria-hidden="true"${hideMetaDot ? ' data-empty="true"' : ""}>·</span>
        ${sourceNodeHtml}
        ${headerBrandHtml}
      </div>
    </header>
    <section class="gh-conversation">
${messagesHtml}
    </section>
    <footer class="gh-doc-footer">
      ${footerBrandHtml}${rawTime ? `\n      <span class="gh-doc-footer-time">${time}</span>` : ""}
    </footer>
  </main>${tocHtml}
</div>${tocBackdropHtml}
<div id="gh-live-region" class="gh-sr-only" role="status" aria-live="polite" aria-atomic="true"></div>
<script>${getExportHtmlJs()}</script>
</body>
</html>`
}
