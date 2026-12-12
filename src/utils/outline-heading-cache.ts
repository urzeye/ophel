/**
 * 虚拟滚动站点的大纲缓存共享工具：
 * - parseMarkdownHeadingSections：从接口返回的 markdown 正文解析标题及章节正文
 *   （完整层级，跳过围栏代码块）；
 * - hashOutlineText：大纲条目 id 的短哈希；
 * - stripMarkdownInline / markdownPlainLength：回填条目的文本清洗与字数估算。
 */

export interface MarkdownHeadingSection {
  level: number
  text: string
  /** 该标题到下一个同级或更高级标题之间的正文（子标题行只保留文本，不含 # 标记） */
  body: string
}

/**
 * 提取 markdown 中的 ATX 与 Setext 标题及其章节正文（完整层级，不按 maxLevel 过滤）。
 * 章节边界 = 下一个同级或更高级标题；围栏代码块与文档开头 YAML frontmatter 内的行不算标题。
 */
export function parseMarkdownHeadingSections(markdown: string): MarkdownHeadingSection[] {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n")
  const headings: {
    level: number
    text: string
    lineIndex: number
    contentStartLine: number
  }[] = []
  const underlineLines = new Set<number>()
  let inFence = false
  let fenceChar = ""
  let inFrontmatter = false
  let prevTextLineIndex: number | null = null

  const isInvalidSetextTitleLine = (rawLine: string): boolean => {
    const trimmed = rawLine.trim()
    if (!trimmed) return true
    if (/^(?: {4}|\t)/.test(rawLine)) return true
    if (/^\s*#{1,6}(?:\s|$)/.test(rawLine)) return true
    if (/^\s*>/.test(rawLine)) return true
    if (/^\s*(?:[-*+]|\d+[.)])\s/.test(rawLine)) return true
    if (/^\s*(?:=+|-+)\s*$/.test(rawLine)) return true
    return false
  }

  lines.forEach((line, lineIndex) => {
    // 跳过文档开头 YAML frontmatter（以第 0 行 --- 起始，至下一条 --- 或 ... 结束）
    if (lineIndex === 0 && /^\s*---\s*$/.test(line)) {
      inFrontmatter = true
      prevTextLineIndex = null
      return
    }
    if (inFrontmatter) {
      if (/^\s*(?:---|\.\.\.)\s*$/.test(line)) {
        inFrontmatter = false
      }
      prevTextLineIndex = null
      return
    }

    const fenceMatch = line.match(/^\s*(`{3,}|~{3,})/)
    if (fenceMatch) {
      const marker = fenceMatch[1][0]
      if (!inFence) {
        inFence = true
        fenceChar = marker
      } else if (marker === fenceChar) {
        inFence = false
        fenceChar = ""
      }
      prevTextLineIndex = null
      return
    }
    if (inFence) {
      prevTextLineIndex = null
      return
    }

    const headingMatch = line.match(/^\s{0,3}(#{1,6})\s+(.+?)\s*$/)
    if (headingMatch) {
      // 去掉可选的闭合 # 序列
      const text = headingMatch[2].replace(/\s+#+$/, "").trim()
      if (text) {
        headings.push({
          level: headingMatch[1].length,
          text,
          lineIndex,
          contentStartLine: lineIndex + 1,
        })
      }
      prevTextLineIndex = null
      return
    }

    // CommonMark Setext 标题：紧跟在普通文本行后的 === (h1) 或 --- (h2)
    const setextMatch = line.match(/^\s{0,3}(=+|-+)\s*$/)
    if (setextMatch && prevTextLineIndex === lineIndex - 1) {
      const text = lines[prevTextLineIndex].trim()
      if (text) {
        headings.push({
          level: setextMatch[1][0] === "=" ? 1 : 2,
          text,
          lineIndex: prevTextLineIndex,
          contentStartLine: lineIndex + 1,
        })
        underlineLines.add(lineIndex)
      }
      prevTextLineIndex = null
      return
    }

    prevTextLineIndex = isInvalidSetextTitleLine(line) ? null : lineIndex
  })

  return headings.map((heading, index) => {
    let endLine = lines.length
    for (let i = index + 1; i < headings.length; i += 1) {
      if (headings[i].level <= heading.level) {
        endLine = headings[i].lineIndex
        break
      }
    }
    // 子标题行去掉 # 标记只留文本，Setext 下划线行不计入正文字数，与 DOM range 统计口径对齐
    const bodyLines: string[] = []
    for (let i = heading.contentStartLine; i < endLine; i += 1) {
      if (underlineLines.has(i)) continue
      bodyLines.push(lines[i].replace(/^\s{0,3}#{1,6}\s+/, ""))
    }
    return { level: heading.level, text: heading.text, body: bodyLines.join("\n") }
  })
}

/** djb2 短哈希，用于大纲条目 id 的文本区分段。 */
export function hashOutlineText(value: string): string {
  let hash = 5381
  for (let i = 0; i < value.length; i += 1) {
    hash = ((hash << 5) + hash + value.charCodeAt(i)) >>> 0
  }
  return hash.toString(16)
}

/**
 * 去掉 markdown 行内格式，返回接近页面渲染效果的纯文本。
 * 供接口回填条目的显示文本清洗与字数估算共用（DeepSeek 方案 C §8.1）。
 * 只处理 * 系强调：CommonMark 中 _ 在词内不构成强调，snake_case 标识符
 * （vt9_pro_max、__init__ 等）必须原样保留，否则显示文本与 DOM 对不上。
 */
export function stripMarkdownInline(text: string): string {
  const stripped = text
    // DeepSeek 引用标记渲染后形态不同或不可见
    .replace(/\[reference:\d+\]/gi, "")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]*)\]\[[^\]]*\]/g, "$1")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/\*\*(.*?)\*\*/g, "$1")
    .replace(/\*(.*?)\*/g, "$1")
    .replace(/~~(.*?)~~/g, "$1")
    .replace(/<[^>]*>/g, "")
  return stripped.replace(/\s+/g, " ").trim()
}

/** 估算 markdown 正文的纯文本长度：剔除围栏代码块标记行后按行内规则清洗。近似值。 */
export function markdownPlainLength(markdown: string): number {
  const withoutFenceMarkers = markdown
    .split("\n")
    .filter((line) => !/^\s*(`{3,}|~{3,})/.test(line))
    .join("\n")
  return stripMarkdownInline(withoutFenceMarkers).length
}
