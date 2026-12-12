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

import { parseChatGPTHistoryPages } from "./chatgpt-history-export"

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
  /** DOM turn 标识别名 -> 规范 turnId（exchange id）。新外壳的 data-turn-key 随版本
   *  可能是 exchange id 或该轮首条 user 消息 id，无 user 的续答轮又可能是其他消息
   *  id，因此该轮全部消息 id 都登记归一；老结构 data-turn-id 是展示元数据（可能被
   *  虚拟渲染省略），不作身份依据 */
  turnIdAliases: Map<string, string>
  /** assistant messageId -> 标题列表（text 已清洗，wordCount 为估算值） */
  headingsByMessageId: Map<string, ChatGPTHistoryOutlineHeading[]>
  /** assistant messageId -> 回复正文纯文本长度（未挂载提问条目的字数统计用） */
  replyWordCountByMessageId: Map<string, number>
  /** 1-based 提问序号 -> 该轮全部 assistant 正文纯文本长度之和
   * （与 DOM 口径一致：累计到下一提问之前的所有回复，续答轮不只计末条） */
  replyWordCountByQueryIndex: Map<number, number>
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
 * 纯 DOM 扫描）。完整性门槛与导出解析共用 parseChatGPTHistoryPages。
 */
export function parseChatGPTHistoryOutline(
  pages: unknown[],
  maxLevel = 6,
): ChatGPTHistoryOutlineData | null {
  const parsedPages = parseChatGPTHistoryPages(pages)
  if (!parsedPages) return null

  const sessionId = parsedPages[0].sessionId

  const allMessages = parsedPages
    .slice()
    .reverse()
    .flatMap((page) => page.messages)

  const branchMessageIds: string[] = []
  const turnIdByMessageId = new Map<string, string>()
  const turnIdAliases = new Map<string, string>()
  const headingsByMessageId = new Map<string, ChatGPTHistoryOutlineHeading[]>()
  const replyWordCountByMessageId = new Map<string, number>()
  const replyWordCountByQueryIndex = new Map<number, number>()
  const userQueries: ChatGPTHistoryOutlineQuery[] = []
  let queryCount = 0

  for (const message of allMessages) {
    // system 消息（系统提示）不参与大纲，也不占分支序号
    if (message.role === "system") continue

    branchMessageIds.push(message.id)
    const turnId = message.turnExchangeId || message.id
    turnIdByMessageId.set(message.id, turnId)
    // 该轮全部消息 id 都登记为别名：data-turn-key 的具体形态随版本与轮次类型
    // （有无 user 消息）变化，消息 id 全局唯一，宽收不会误归一
    turnIdAliases.set(turnId, turnId)
    turnIdAliases.set(message.id, turnId)

    // 隐藏消息（界面不可见的上下文注入、工具调用载荷）只占分支位置，不产出大纲
    // 内容：隐藏 user 不计提问数，避免挤掉真实提问的序号与展示位
    if (message.hidden) continue

    if (message.role === "user") {
      queryCount += 1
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

    const plainLength = markdownPlainLength(markdown)
    replyWordCountByMessageId.set(message.id, plainLength)
    replyWordCountByQueryIndex.set(
      queryCount,
      (replyWordCountByQueryIndex.get(queryCount) ?? 0) + plainLength,
    )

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
    turnIdAliases,
    headingsByMessageId,
    replyWordCountByMessageId,
    replyWordCountByQueryIndex,
    queryCount,
    userQueries,
  }
}
