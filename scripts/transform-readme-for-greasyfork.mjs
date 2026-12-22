/**
 * transform-readme-for-greasyfork.mjs
 *
 * 将构建目录（build/userscript）中待推送到 release 分支的 README 文件转换为
 * Greasy Fork 兼容版本（同时保留 align="center" 以兼容 ScriptCat 等平台）：
 * 1. 为 align="center" 的 div / p / table / td / th 补齐 <center> 标签
 * 2. 将 GitHub 专属 GFM Alerts（> [!IMPORTANT] / > [!TIP] 等）转为多语言加粗引用块
 * 3. 将文档相对链接（./README*.md、./LICENSE 等）转为 GitHub main 分支 blob URL
 *    （保留相对图片 src，release 分支已包含对应静态资源，Greasy Fork 会自动绝对化）
 *
 * 用法：node scripts/transform-readme-for-greasyfork.mjs [targetDir]
 */

import fs from "node:fs"
import path from "node:path"
import process from "node:process"
import { fileURLToPath } from "node:url"

const DEFAULT_REPO = "urzeye/ophel"
const DEFAULT_BRANCH = "main"
const GREASYFORK_ADDITIONAL_INFO_MAX_CHARS = 50000

const ALERT_ICONS = {
  NOTE: "ℹ️",
  TIP: "💡",
  IMPORTANT: "❗",
  WARNING: "⚠️",
  CAUTION: "🚨",
}

const ALERT_LABELS_BY_LOCALE = {
  en: {
    NOTE: "Note",
    TIP: "Tip",
    IMPORTANT: "Important",
    WARNING: "Warning",
    CAUTION: "Caution",
  },
  "zh-CN": {
    NOTE: "说明",
    TIP: "提示",
    IMPORTANT: "重要",
    WARNING: "警告",
    CAUTION: "注意",
  },
  "zh-TW": {
    NOTE: "說明",
    TIP: "提示",
    IMPORTANT: "重要",
    WARNING: "警告",
    CAUTION: "注意",
  },
  ja: {
    NOTE: "注記",
    TIP: "ヒント",
    IMPORTANT: "重要",
    WARNING: "警告",
    CAUTION: "注意",
  },
  ko: {
    NOTE: "참고",
    TIP: "팁",
    IMPORTANT: "중요",
    WARNING: "경고",
    CAUTION: "주의",
  },
  de: {
    NOTE: "Hinweis",
    TIP: "Tipp",
    IMPORTANT: "Wichtig",
    WARNING: "Warnung",
    CAUTION: "Achtung",
  },
  fr: {
    NOTE: "Note",
    TIP: "Astuce",
    IMPORTANT: "Important",
    WARNING: "Avertissement",
    CAUTION: "Attention",
  },
  es: {
    NOTE: "Nota",
    TIP: "Consejo",
    IMPORTANT: "Importante",
    WARNING: "Advertencia",
    CAUTION: "Precaución",
  },
  it: {
    NOTE: "Nota",
    TIP: "Suggerimento",
    IMPORTANT: "Importante",
    WARNING: "Avviso",
    CAUTION: "Attenzione",
  },
  "pt-BR": {
    NOTE: "Nota",
    TIP: "Dica",
    IMPORTANT: "Importante",
    WARNING: "Aviso",
    CAUTION: "Cuidado",
  },
  ru: {
    NOTE: "Примечание",
    TIP: "Совет",
    IMPORTANT: "Важно",
    WARNING: "Предупреждение",
    CAUTION: "Осторожно",
  },
}

const HTML_TOKEN_REGEX =
  /<!--[\s\S]*?-->|<(\/)?([a-zA-Z][a-zA-Z0-9-]*)((?:\s+[^>"']*(?:"[^"]*"|'[^']*'))*\s*\/?)>/g
const ALIGN_CENTER_REGEX = /\balign\s*=\s*(?:"center"|'center'|center(?:\s|$))/i

/**
 * 隔离围栏代码块，避免误改示例代码中的 HTML、Alert 或相对路径
 */
function protectFencedCodeBlocks(markdown) {
  const blocks = []
  const lines = markdown.split("\n")
  const output = []
  let activeFence = null
  let currentBlock = []

  for (const line of lines) {
    if (!activeFence) {
      const openMatch = line.match(/^ {0,3}(`{3,}|~{3,})/)
      if (openMatch) {
        activeFence = {
          char: openMatch[1][0],
          length: openMatch[1].length,
        }
        currentBlock = [line]
        continue
      }
      output.push(line)
      continue
    }

    currentBlock.push(line)
    const closeMatch = line.match(
      new RegExp(`^ {0,3}${activeFence.char}{${activeFence.length},}[ \\t]*$`),
    )
    if (closeMatch) {
      const token = `__OPHEL_FENCED_CODE_BLOCK_${blocks.length}__`
      blocks.push(currentBlock.join("\n"))
      output.push(token)
      activeFence = null
      currentBlock = []
    }
  }

  // 兜底：若存在未闭合围栏，原样保留避免丢失文本
  if (activeFence && currentBlock.length > 0) {
    output.push(...currentBlock)
  }

  return {
    text: output.join("\n"),
    restore(value) {
      let restored = value
      for (let i = 0; i < blocks.length; i++) {
        restored = restored.replace(`__OPHEL_FENCED_CODE_BLOCK_${i}__`, () => blocks[i])
      }
      return restored
    },
  }
}

function detectLocaleFromFilename(relativeFilePath) {
  const baseName = path.posix.basename(relativeFilePath)
  const match = baseName.match(/^README_([A-Za-z0-9-]+)\.md$/)
  if (!match) return "en"
  return ALERT_LABELS_BY_LOCALE[match[1]] ? match[1] : "en"
}

function toGitHubBlobUrl(rawHref, relativeFilePath, { repo, branch }) {
  const splitIndex = rawHref.search(/[?#]/)
  const pathPart = splitIndex === -1 ? rawHref : rawHref.slice(0, splitIndex)
  const suffix = splitIndex === -1 ? "" : rawHref.slice(splitIndex)

  const baseDir = path.posix.dirname(relativeFilePath)
  const resolved = path.posix.normalize(path.posix.join(baseDir, pathPart)).replace(/^\.\//, "")

  if (!resolved || resolved === "." || resolved.startsWith("../")) {
    throw new Error(
      `[greasyfork-readme] Relative link "${rawHref}" in "${relativeFilePath}" escapes repository root`,
    )
  }

  return `https://github.com/${repo}/blob/${branch}/${resolved}${suffix}`
}

/**
 * 将文档相对链接（<a href="./..."> 与 Markdown [text](./...)）改写为 GitHub blob 链接
 * 不改写 <img src> 与 ![alt](...)，保留 release 分支内的图片资源引用
 */
function rewriteRelativeDocumentLinks(markdown, relativeFilePath, repoConfig, stats) {
  const withHtmlLinks = markdown.replace(
    /<a\b((?:[^>"']|"[^"]*"|'[^']*')*)>/gi,
    (fullTag, attrs) => {
      const updatedAttrs = attrs.replace(
        /(\bhref\s*=\s*)(["'])(\.\.?\/[^"']+)\2/gi,
        (_attrMatch, prefix, quote, href) => {
          stats.linksRewritten += 1
          const absoluteUrl = toGitHubBlobUrl(href, relativeFilePath, repoConfig)
          return `${prefix}${quote}${absoluteUrl}${quote}`
        },
      )
      return `<a${updatedAttrs}>`
    },
  )

  return withHtmlLinks.replace(/(?<!!)\[([^\]]+)\]\((\.\.?\/[^)\s]+)\)/g, (_match, label, href) => {
    stats.linksRewritten += 1
    const absoluteUrl = toGitHubBlobUrl(href, relativeFilePath, repoConfig)
    return `[${label}](${absoluteUrl})`
  })
}

/**
 * 将 GitHub 专属 GFM Alerts（> [!IMPORTANT] 等）转换为 Redcarpet 可正常渲染的加粗引用块
 */
function transformGfmAlerts(markdown, locale, stats) {
  const labels = ALERT_LABELS_BY_LOCALE[locale] || ALERT_LABELS_BY_LOCALE.en
  const lines = markdown.split("\n")
  const output = []

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const match = line.match(/^([ \t]*>)[ \t]*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][ \t]*$/i)
    if (!match) {
      output.push(line)
      continue
    }

    const quotePrefix = match[1]
    const type = match[2].toUpperCase()
    const icon = ALERT_ICONS[type]
    const label = labels[type]

    output.push(`${quotePrefix} **${icon} ${label}**`)
    stats.alertsConverted += 1

    // 若下一行紧接正文（没有空引用行 `>` 分隔），补一行空引用行避免 Redcarpet 合并到同一段
    const nextLine = lines[i + 1]
    if (nextLine !== undefined && /^[ \t]*>[ \t]*\S/.test(nextLine)) {
      output.push(quotePrefix)
    }
  }

  return output.join("\n")
}

/**
 * 扫描 HTML 标签配对区间（忽略 HTML 注释与自闭合标签），并对不配对的容器标签显式报错
 */
function collectMatchedTagRanges(text, targetTags, relativeFilePath) {
  const stacks = new Map()
  const matched = []
  HTML_TOKEN_REGEX.lastIndex = 0

  const lineOf = (index) => text.slice(0, index).split("\n").length

  let token
  while ((token = HTML_TOKEN_REGEX.exec(text)) !== null) {
    const [fullMatch, isClosing, rawTagName, rawAttrs = ""] = token
    if (!rawTagName) {
      // HTML 注释，跳过
      continue
    }

    const tagName = rawTagName.toLowerCase()
    if (!targetTags.has(tagName)) continue

    const start = token.index
    const end = start + fullMatch.length

    if (isClosing) {
      const stack = stacks.get(tagName)
      if (!stack || stack.length === 0) {
        throw new Error(
          `[greasyfork-readme] Stray closing </${tagName}> at ${relativeFilePath}:${lineOf(start)}`,
        )
      }
      const openToken = stack.pop()
      matched.push({
        tagName,
        attrs: openToken.attrs,
        openStart: openToken.start,
        openEnd: openToken.end,
        closeStart: start,
        closeEnd: end,
      })
      continue
    }

    if (rawAttrs.trimEnd().endsWith("/")) {
      // 自闭合标签
      continue
    }

    if (!stacks.has(tagName)) {
      stacks.set(tagName, [])
    }
    stacks.get(tagName).push({ start, end, attrs: rawAttrs })
  }

  for (const [tagName, stack] of stacks) {
    if (stack.length > 0) {
      const unclosed = stack[stack.length - 1]
      throw new Error(
        `[greasyfork-readme] Unclosed <${tagName}> at ${relativeFilePath}:${lineOf(unclosed.start)}`,
      )
    }
  }

  return matched
}

function applyEditsDescending(text, edits) {
  const sorted = [...edits].sort((a, b) => b.start - a.start)
  let result = text
  for (const edit of sorted) {
    result = result.slice(0, edit.start) + edit.replacement + result.slice(edit.end)
  }
  return result
}

function isRangeInsideAny(range, containers) {
  return containers.some(
    (container) => container.openStart < range.openStart && range.closeEnd < container.closeEnd,
  )
}

function getLineIndentAt(text, index) {
  const lineStart = text.lastIndexOf("\n", index - 1) + 1
  const before = text.slice(lineStart, index)
  return /^[ \t]*$/.test(before) ? before : ""
}

/**
 * 为 align="center" 的元素补充 <center>（同时保留 align="center" 以双端兼容）
 * - Pass 1：为 <td align="center"> / <th align="center"> 内部内容包 <center>
 *   （浏览器标准模式下 <table> 会重置外层继承的 text-align，必须单独包单元格内容）
 * - Pass 2：为顶层 <div/p/table align="center"> 外层包 <center>
 *   （<center> 放在 <p> 外侧，避免触发 HTML 解析器提前闭合 <p>）
 */
function transformCenterAlignment(markdown, relativeFilePath, stats) {
  // Pass 1: <td align="center"> / <th align="center"> 内部包 <center>
  const cellRanges = collectMatchedTagRanges(
    markdown,
    new Set(["td", "th"]),
    relativeFilePath,
  ).filter((range) => ALIGN_CENTER_REGEX.test(range.attrs))

  const cellEdits = []
  for (const range of cellRanges) {
    const inner = markdown.slice(range.openEnd, range.closeStart)
    const trimmed = inner.trim()
    if (!trimmed || /^<center>[\s\S]*<\/center>$/i.test(trimmed)) {
      continue
    }

    let replacement
    if (!inner.includes("\n")) {
      replacement = `<center>${inner}</center>`
    } else {
      const firstLineMatch = inner.match(/\n([ \t]*)\S/)
      const innerIndent = firstLineMatch ? firstLineMatch[1] : ""
      const trailingMatch = inner.match(/(\n[ \t]*)$/)
      const trailingWs = trailingMatch ? trailingMatch[1] : "\n"
      const body = trailingMatch ? inner.slice(0, -trailingWs.length) : inner
      replacement = `\n${innerIndent}<center>${body}\n${innerIndent}</center>${trailingWs}`
    }

    cellEdits.push({
      start: range.openEnd,
      end: range.closeStart,
      replacement,
    })
    stats.cellCentersAdded += 1
  }

  const afterCells = applyEditsDescending(markdown, cellEdits)

  // Pass 2: <div align="center"> / <p align="center"> / <table align="center"> 外层包 <center>
  const allBlockRanges = collectMatchedTagRanges(
    afterCells,
    new Set(["div", "p", "table", "center"]),
    relativeFilePath,
  )
  const existingCenterRanges = allBlockRanges.filter((range) => range.tagName === "center")
  const centeredBlockCandidates = allBlockRanges
    .filter((range) => range.tagName !== "center" && ALIGN_CENTER_REGEX.test(range.attrs))
    .sort((a, b) => a.openStart - b.openStart || b.closeEnd - a.closeEnd)

  const selectedBlocks = []
  for (const range of centeredBlockCandidates) {
    if (isRangeInsideAny(range, existingCenterRanges)) continue
    if (isRangeInsideAny(range, selectedBlocks)) continue
    selectedBlocks.push(range)
  }

  const blockEdits = []
  for (const range of selectedBlocks) {
    const block = afterCells.slice(range.openStart, range.closeEnd)
    let replacement
    if (!block.includes("\n")) {
      replacement = `<center>${block}</center>`
    } else {
      const lineIndent = getLineIndentAt(afterCells, range.openStart)
      replacement = `<center>\n${lineIndent}${block}\n${lineIndent}</center>`
    }

    blockEdits.push({
      start: range.openStart,
      end: range.closeEnd,
      replacement,
    })
    stats.blockCentersAdded += 1
  }

  return applyEditsDescending(afterCells, blockEdits)
}

export function transformReadmeForGreasyFork(content, options) {
  const { relativeFilePath, repo = DEFAULT_REPO, branch = DEFAULT_BRANCH } = options
  const usesCrlf = content.includes("\r\n")
  const normalized = usesCrlf ? content.replace(/\r\n/g, "\n") : content
  const locale = detectLocaleFromFilename(relativeFilePath)

  const stats = {
    blockCentersAdded: 0,
    cellCentersAdded: 0,
    alertsConverted: 0,
    linksRewritten: 0,
  }

  const { text: withoutCode, restore } = protectFencedCodeBlocks(normalized)
  const afterLinks = rewriteRelativeDocumentLinks(
    withoutCode,
    relativeFilePath,
    { repo, branch },
    stats,
  )
  const afterAlerts = transformGfmAlerts(afterLinks, locale, stats)
  const afterCenter = transformCenterAlignment(afterAlerts, relativeFilePath, stats)
  const restored = restore(afterCenter)
  const output = usesCrlf ? restored.replace(/\n/g, "\r\n") : restored

  return { content: output, stats, locale }
}

function collectTargetReadmeFiles(targetDir) {
  const files = []

  for (const entry of fs.readdirSync(targetDir, { withFileTypes: true })) {
    if (entry.isFile() && /^README.*\.md$/.test(entry.name)) {
      files.push({
        fullPath: path.join(targetDir, entry.name),
        relativeFilePath: entry.name,
      })
    }
  }

  const localizedDir = path.join(targetDir, "docs", "readmes")
  if (fs.existsSync(localizedDir)) {
    for (const entry of fs.readdirSync(localizedDir, { withFileTypes: true })) {
      if (entry.isFile() && /^README.*\.md$/.test(entry.name)) {
        files.push({
          fullPath: path.join(localizedDir, entry.name),
          relativeFilePath: path.posix.join("docs/readmes", entry.name),
        })
      }
    }
  }

  return files.sort((a, b) => a.relativeFilePath.localeCompare(b.relativeFilePath))
}

function parseCliArgs(argv) {
  let targetDir = "build/userscript"
  let repo = DEFAULT_REPO
  let branch = DEFAULT_BRANCH

  for (const arg of argv) {
    if (arg.startsWith("--repo=")) {
      repo = arg.slice("--repo=".length)
    } else if (arg.startsWith("--branch=")) {
      branch = arg.slice("--branch=".length)
    } else if (!arg.startsWith("-")) {
      targetDir = arg
    }
  }

  return { targetDir: path.resolve(process.cwd(), targetDir), repo, branch }
}

function main() {
  const { targetDir, repo, branch } = parseCliArgs(process.argv.slice(2))

  if (!fs.existsSync(targetDir)) {
    throw new Error(`[greasyfork-readme] Target directory does not exist: ${targetDir}`)
  }

  const files = collectTargetReadmeFiles(targetDir)
  if (files.length === 0) {
    throw new Error(`[greasyfork-readme] No README*.md files found in: ${targetDir}`)
  }

  const oversized = []

  for (const { fullPath, relativeFilePath } of files) {
    const original = fs.readFileSync(fullPath, "utf-8")
    const { content: transformed, stats } = transformReadmeForGreasyFork(original, {
      relativeFilePath,
      repo,
      branch,
    })

    fs.writeFileSync(fullPath, transformed, "utf-8")

    const charCount = transformed.length
    if (charCount > GREASYFORK_ADDITIONAL_INFO_MAX_CHARS) {
      oversized.push(`${relativeFilePath} (${charCount} chars)`)
    }

    console.log(
      `[greasyfork-readme] ${relativeFilePath}: ${charCount} chars ` +
        `(blocks: +${stats.blockCentersAdded}, cells: +${stats.cellCentersAdded}, ` +
        `alerts: ${stats.alertsConverted}, links: ${stats.linksRewritten})`,
    )
  }

  if (oversized.length > 0) {
    throw new Error(
      `[greasyfork-readme] Exceeded Greasy Fork ${GREASYFORK_ADDITIONAL_INFO_MAX_CHARS}-char limit: ${oversized.join(", ")}`,
    )
  }

  console.log(`[greasyfork-readme] Transformed ${files.length} README files in ${targetDir}`)
}

const isEntrypoint =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isEntrypoint) {
  main()
}
