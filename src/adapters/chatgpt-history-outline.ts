/**
 * ChatGPT conversations 接口（backend-api/conversations/{id}）的大纲解析。
 *
 * 新版 DOM 是虚拟滚动：离屏轮次整体从 DOM 卸载，纯 DOM 扫描只能拿到当前挂载
 * 窗口，大纲因此随滚动变化。接口直出 markdown 源文本，沿 page_info.start_cursor
 * 向前翻页即可拿全量，这里把全量消息解析成大纲数据（提问 + 回复标题）。
 */

import {
  markdownPlainLength,
  parseMarkdownHeadingSections,
  stripMarkdownInline,
} from "~utils/outline-heading-cache"
import type { ApiOutlineSourceData } from "~utils/outline-api-source"

import { parseChatGPTHistoryPage } from "./chatgpt-history-export"

export interface ChatGPTHistoryOutlineHeading {
  level: number
  text: string
  /** 章节正文长度估算（标题到下一个同级/更高级标题之间） */
  wordCount: number
}

export interface ChatGPTHistoryOutlineQuery {
  messageId: string
  /** 所属轮次（metadata.turn_exchange_id，缺失时回退消息自身 id） */
  turnId: string
  /** 1-based 序号，按分支上全部 user 消息计数（含无文本的纯附件提问） */
  queryIndex: number
  /** 展示文本（已清洗；纯附件提问回退首个附件名） */
  text: string
}

export interface ChatGPTHistoryOutlineData extends ApiOutlineSourceData {
  sessionId: string
  branchMessageIds: string[]
  /** 分支最后一条消息 id（UUID 站点无法比较大小，仅用于贴底时的存在性判定） */
  maxMessageId: string
  /** messageId -> 所属轮次 id */
  turnIdByMessageId: Map<string, string>
  /** assistant messageId -> 标题列表（text 已清洗，wordCount 为估算值） */
  headingsByMessageId: Map<string, ChatGPTHistoryOutlineHeading[]>
  /** assistant messageId -> 回复正文纯文本长度（未挂载提问条目的字数统计用） */
  replyWordCountByMessageId: Map<string, number>
  /** user messageId -> 1-based 提问序号 */
  queryIndexByMessageId: Map<string, number>
  /** 1-based 提问序号 -> 该轮最后一条 assistant messageId */
  assistantIdByQueryIndex: Map<number, string>
  /** 分支上的用户提问总数 */
  queryCount: number
  /** 带展示文本的用户提问（按顺序） */
  userQueries: ChatGPTHistoryOutlineQuery[]
}

const firstAttachmentName = (attachments: { name: string }[]): string => {
  for (const attachment of attachments) {
    if (attachment.name?.trim()) return attachment.name.trim()
  }
  return ""
}

/**
 * 解析 conversations 全部分页为大纲数据；结构不符预期返回 null（调用方退化为
 * 纯 DOM 扫描）。完整性门槛与导出解析一致：每页通过结构硬校验、sessionId 一致、
 * 末页 has_previous_page === false、分页间消息 id 无重叠。
 */
export function parseChatGPTHistoryOutline(
  pages: unknown[],
  maxLevel = 6,
): ChatGPTHistoryOutlineData | null {
  if (!Array.isArray(pages) || pages.length === 0) return null

  const parsedPages = []
  for (const payload of pages) {
    const page = parseChatGPTHistoryPage(payload)
    if (!page) return null
    parsedPages.push(page)
  }

  const sessionId = parsedPages[0].sessionId
  if (parsedPages.some((page) => page.sessionId !== sessionId)) return null
  if (parsedPages[parsedPages.length - 1].pageInfo.hasPreviousPage !== false) return null

  const seenIds = new Set<string>()
  const allMessages = parsedPages
    .slice()
    .reverse()
    .flatMap((page) => page.messages)
  for (const message of allMessages) {
    if (seenIds.has(message.id)) return null
    seenIds.add(message.id)
  }

  const branchMessageIds: string[] = []
  const turnIdByMessageId = new Map<string, string>()
  const headingsByMessageId = new Map<string, ChatGPTHistoryOutlineHeading[]>()
  const replyWordCountByMessageId = new Map<string, number>()
  const queryIndexByMessageId = new Map<string, number>()
  const assistantIdByQueryIndex = new Map<number, string>()
  const userQueries: ChatGPTHistoryOutlineQuery[] = []
  let queryCount = 0

  for (const message of allMessages) {
    // system 消息（系统提示）不参与大纲，也不占分支序号
    if (message.role === "system") continue

    branchMessageIds.push(message.id)
    const turnId = message.turnExchangeId || message.id
    turnIdByMessageId.set(message.id, turnId)

    if (message.role === "user") {
      queryCount += 1
      queryIndexByMessageId.set(message.id, queryCount)
      // 纯附件提问没有文本：回退首个附件名，与页面展示口径一致
      const text =
        stripMarkdownInline(message.text.trim()) || firstAttachmentName(message.attachments)
      if (text) {
        userQueries.push({ messageId: message.id, turnId, queryIndex: queryCount, text })
      }
      continue
    }

    if (message.role !== "assistant") continue
    if (message.contentType !== "text" && message.contentType !== "multimodal_text") continue

    const markdown = message.text.trim()
    if (!markdown) continue

    queryIndexByMessageId.set(message.id, queryCount)
    assistantIdByQueryIndex.set(queryCount, message.id)
    replyWordCountByMessageId.set(message.id, markdownPlainLength(markdown))

    const headings = parseMarkdownHeadingSections(markdown)
      .filter((section) => section.level <= maxLevel)
      .map((section) => ({
        level: section.level,
        text: stripMarkdownInline(section.text),
        wordCount: markdownPlainLength(section.body),
      }))
      .filter((heading) => heading.text.length > 0)
    if (headings.length > 0) {
      headingsByMessageId.set(message.id, headings)
    }
  }

  if (branchMessageIds.length === 0) return null

  return {
    sessionId,
    branchMessageIds,
    maxMessageId: branchMessageIds[branchMessageIds.length - 1],
    turnIdByMessageId,
    headingsByMessageId,
    replyWordCountByMessageId,
    queryIndexByMessageId,
    assistantIdByQueryIndex,
    queryCount,
    userQueries,
  }
}
