/**
 * Markdown 渲染工具
 *
 * 基于 markdown-it + highlight.js 实现
 * 支持代码高亮和变量占位符高亮
 */

import hljs from "highlight.js/lib/core"
// 按需加载语言
import bash from "highlight.js/lib/languages/bash"
import css from "highlight.js/lib/languages/css"
import diff from "highlight.js/lib/languages/diff"
import dockerfile from "highlight.js/lib/languages/dockerfile"
import go from "highlight.js/lib/languages/go"
import java from "highlight.js/lib/languages/java"
import javascript from "highlight.js/lib/languages/javascript"
import json from "highlight.js/lib/languages/json"
import python from "highlight.js/lib/languages/python"
import rust from "highlight.js/lib/languages/rust"
import sql from "highlight.js/lib/languages/sql"
import typescript from "highlight.js/lib/languages/typescript"
import xml from "highlight.js/lib/languages/xml"
import yaml from "highlight.js/lib/languages/yaml"
import { tex } from "@mdit/plugin-tex"
import MarkdownIt from "markdown-it"
import anchor from "markdown-it-anchor"
import container from "markdown-it-container"
import { full as emoji } from "markdown-it-emoji"
import mark from "markdown-it-mark"
import taskLists from "markdown-it-task-lists"

import { platform } from "~platform"
import { INLINE_HIGHLIGHT_STYLES } from "../styles/markdown-preview-inline"

// 注册语言
hljs.registerLanguage("javascript", javascript)
hljs.registerLanguage("js", javascript)
hljs.registerLanguage("typescript", typescript)
hljs.registerLanguage("ts", typescript)
hljs.registerLanguage("python", python)
hljs.registerLanguage("css", css)
hljs.registerLanguage("html", xml)
hljs.registerLanguage("xml", xml)
hljs.registerLanguage("vue", xml)
hljs.registerLanguage("json", json)
hljs.registerLanguage("java", java)
hljs.registerLanguage("go", go)
hljs.registerLanguage("rust", rust)
hljs.registerLanguage("bash", bash)
hljs.registerLanguage("shell", bash)
hljs.registerLanguage("sh", bash)
hljs.registerLanguage("sql", sql)
hljs.registerLanguage("yaml", yaml)
hljs.registerLanguage("yml", yaml)
hljs.registerLanguage("diff", diff)
hljs.registerLanguage("git", diff)
hljs.registerLanguage("dockerfile", dockerfile)
hljs.registerLanguage("docker", dockerfile)

type RenderMarkdownOptions = {
  enableMath?: boolean
  linkGithubReferences?: boolean
}

type MarkdownItInlineRule = Parameters<MarkdownIt["inline"]["ruler"]["before"]>[2]
type MarkdownItInlineState = Parameters<MarkdownItInlineRule>[0]

type GithubReferenceStateInline = MarkdownItInlineState & {
  linkLevel?: number
}

const GITHUB_REPOSITORY_URL = "https://github.com/urzeye/ophel"
const GITHUB_USERNAME_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?/

// linkify-it 的 path 字符集允许非 ASCII，识别裸域名/URL 时会把紧随其后的
// CJK 正文与全角标点一并吞进链接；在第一个不可能属于 URL 的字符处截断
const LINKIFY_CJK_TAIL_PATTERN =
  /[\u3000-\u303F\u2E80-\u9FFF\uF900-\uFAFF\uFE30-\uFE4F\uFF00-\uFFEF]/u

type MarkdownItCoreRule = NonNullable<Parameters<MarkdownIt["core"]["ruler"]["after"]>[2]>

const trimLinkifyCjkTailRule: MarkdownItCoreRule = (state) => {
  for (const blockToken of state.tokens) {
    if (blockToken.type !== "inline" || !blockToken.children) continue

    const children = blockToken.children
    for (let i = 0; i < children.length; i++) {
      const openToken = children[i]
      if (openToken.type !== "link_open" || openToken.markup !== "linkify") continue

      const textToken = children[i + 1]
      const closeToken = children[i + 2]
      if (textToken?.type !== "text" || closeToken?.type !== "link_close") continue

      const trimIndex = textToken.content.search(LINKIFY_CJK_TAIL_PATTERN)
      if (trimIndex === -1) continue

      const keptText = textToken.content.slice(0, trimIndex)
      const restText = textToken.content.slice(trimIndex)

      const hrefAttr = openToken.attrs?.find(([name]) => name === "href")
      if (hrefAttr) {
        // 与 core linkify 规则一致：裸域名匹配要补回 http:// 前缀再规范化
        hrefAttr[1] = state.md.normalizeLink(
          keptText.includes("://") || /^mailto:/i.test(keptText) ? keptText : `http://${keptText}`,
        )
      }

      textToken.content = keptText

      const restToken = new state.Token("text", "", 0)
      restToken.content = restText
      restToken.level = closeToken.level
      children.splice(i + 3, 0, restToken)
    }
  }
}

const isGithubReferenceBoundary = (value: string | undefined): boolean =>
  !value || !/[A-Za-z0-9_/-]/.test(value)

const pushGithubReferenceLink = (
  state: MarkdownItInlineState,
  href: string,
  label: string,
  className: string,
) => {
  const openToken = state.push("link_open", "a", 1)
  openToken.attrs = [
    ["href", href],
    ["class", className],
    ["target", "_blank"],
    ["rel", "noopener noreferrer"],
  ]

  const textToken = state.push("text", "", 0)
  textToken.content = label

  state.push("link_close", "a", -1)
}

const githubReferenceRule: MarkdownItInlineRule = (state, silent) => {
  const inlineState = state as GithubReferenceStateInline
  const marker = state.src[state.pos]

  if (inlineState.linkLevel && inlineState.linkLevel > 0) return false
  if (marker !== "#" && marker !== "@") return false
  if (!isGithubReferenceBoundary(state.pos > 0 ? state.src[state.pos - 1] : undefined)) {
    return false
  }

  if (marker === "#") {
    const match = state.src.slice(state.pos + 1).match(/^\d+/)
    if (!match || !isGithubReferenceBoundary(state.src[state.pos + 1 + match[0].length])) {
      return false
    }

    if (!silent) {
      const label = `#${match[0]}`
      pushGithubReferenceLink(
        state,
        `${GITHUB_REPOSITORY_URL}/issues/${match[0]}`,
        label,
        "gh-release-notes-reference gh-release-notes-reference-issue",
      )
    }

    state.pos += match[0].length + 1
    return true
  }

  const match = state.src.slice(state.pos + 1).match(GITHUB_USERNAME_PATTERN)
  if (!match || !isGithubReferenceBoundary(state.src[state.pos + 1 + match[0].length])) {
    return false
  }

  if (!silent) {
    const label = `@${match[0]}`
    pushGithubReferenceLink(
      state,
      `https://github.com/${match[0]}`,
      label,
      "gh-release-notes-reference gh-release-notes-reference-user",
    )
  }

  state.pos += match[0].length + 1
  return true
}

export type MarkdownMathRenderer = (content: string, displayMode: boolean) => string

export const createCommonmarkParser = (): MarkdownIt => new MarkdownIt("commonmark")

export const createMarkdownIt = (
  enableMath = false,
  linkGithubReferences = false,
  mathRenderer: MarkdownMathRenderer = (content, displayMode) =>
    platform.math.renderKatexToString(content, { displayMode }),
): MarkdownIt => {
  const instance = new MarkdownIt({
    html: false, // 禁用 HTML 标签（安全）
    breaks: true, // 换行转 <br>
    linkify: true, // 自动识别链接
    highlight: (str: string, lang: string) => {
      if (lang && hljs.getLanguage(lang)) {
        try {
          return hljs.highlight(str, { language: lang }).value
        } catch {
          // 忽略错误，回退到默认转义
        }
      }
      // 不调用 hljs.highlightAuto：对无语言标注代码块全量试解析 15+ 种语言会同步阻塞主线程
      return ""
    },
  })

  // 使用任务列表插件（关闭 label 选项避免重复渲染）
  instance.use(taskLists, { enabled: true, label: false })
  // 使用 emoji 插件
  instance.use(emoji)
  // 使用高亮插件 ==text==
  instance.use(mark)
  // 使用标题锚点插件
  instance.use(anchor, { permalink: false })
  // 使用容器插件 :::info, :::warning, :::danger
  instance.use(container, "info", {
    render: (tokens: { nesting: number }[], idx: number) =>
      tokens[idx].nesting === 1 ? '<div class="gh-container gh-container-info">' : "</div>\n",
  })
  instance.use(container, "warning", {
    render: (tokens: { nesting: number }[], idx: number) =>
      tokens[idx].nesting === 1 ? '<div class="gh-container gh-container-warning">' : "</div>\n",
  })
  instance.use(container, "danger", {
    render: (tokens: { nesting: number }[], idx: number) =>
      tokens[idx].nesting === 1 ? '<div class="gh-container gh-container-danger">' : "</div>\n",
  })

  instance.core.ruler.after("linkify", "linkify_cjk_tail_trim", trimLinkifyCjkTailRule)

  if (linkGithubReferences) {
    instance.inline.ruler.before("text", "github_reference", githubReferenceRule)
  }

  if (enableMath) {
    instance.use(tex, {
      delimiters: "all",
      allowInlineWithSpace: false,
      render: (content, displayMode) => mathRenderer(content, displayMode),
    })
  }

  return instance
}

let mdInstance: MarkdownIt | null = null
let mdWithMathInstance: MarkdownIt | null = null
let mdWithGithubReferencesInstance: MarkdownIt | null = null
let mdWithMathAndGithubReferencesInstance: MarkdownIt | null = null

const getMarkdownIt = (enableMath: boolean, linkGithubReferences: boolean): MarkdownIt => {
  if (linkGithubReferences) {
    if (enableMath) {
      mdWithMathAndGithubReferencesInstance ??= createMarkdownIt(true, true)
      return mdWithMathAndGithubReferencesInstance
    }
    mdWithGithubReferencesInstance ??= createMarkdownIt(false, true)
    return mdWithGithubReferencesInstance
  }
  if (enableMath) {
    mdWithMathInstance ??= createMarkdownIt(true, false)
    return mdWithMathInstance
  }
  mdInstance ??= createMarkdownIt(false, false)
  return mdInstance
}

/**
 * 渲染 Markdown 内容
 * @param content 原始内容
 * @param highlightVariables 是否高亮变量占位符
 * @returns 渲染后的 HTML
 */
export const renderMarkdown = (
  content: string,
  highlightVariables = true,
  options: RenderMarkdownOptions = {},
): string => {
  if (!content) return ""

  const markdownIt = getMarkdownIt(
    Boolean(options.enableMath),
    Boolean(options.linkGithubReferences),
  )
  let html = markdownIt.render(content)

  // 高亮变量占位符 {{varName}}
  if (highlightVariables) {
    html = html.replace(/\{\{([^\s{}]+)\}\}/g, '<span class="gh-variable-highlight">{{$1}}</span>')
  }

  // 在代码块中添加复制按钮（使用 data 属性标记，SVG 图标由组件初始化）
  // 用 .gh-code-wrapper 包裹，使按钮作为 pre 的兄弟节点，脱离滚动容器，滚动时始终可见
  html = html.replace(
    /<pre><code/g,
    '<div class="gh-code-wrapper"><button class="gh-code-copy-btn" data-copy-code="true"></button><pre><code',
  )
  html = html.replace(/<\/pre>/g, "</pre></div>")

  return html
}

export { enhanceReleaseNotesHtml } from "./release-notes-enhancer"

function isUserscriptPlatform(): boolean {
  return typeof __PLATFORM__ !== "undefined" && __PLATFORM__ === "userscript"
}

function getUserscriptMarkdownPreviewStyles(): string {
  if (typeof window === "undefined" || !isUserscriptPlatform()) return ""
  return window.__OPHEL_MARKDOWN_PREVIEW_STYLES__ || ""
}

function getInlineHighlightStyles(): string {
  return INLINE_HIGHLIGHT_STYLES
}

/**
 * 获取 highlight.js 主题样式
 * 返回 GitHub Dark 风格的样式
 */
export const getHighlightStyles = (): string => {
  if (isUserscriptPlatform()) {
    return getUserscriptMarkdownPreviewStyles()
  }

  return getInlineHighlightStyles()
}
