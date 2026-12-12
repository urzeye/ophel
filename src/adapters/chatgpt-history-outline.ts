/**
 * ChatGPT conversations 分页接口（backend-api/conversations/{id}）大纲数据解析。
 *
 * 与导出共用 parseChatGPTHistoryPages 分页完整性校验与轮次合并口径：
 * - 为每条可见 user / assistant 消息分配连续 visibleSlot（0..N-1）及字符高度权重，
 *   替代裸 branchMessageIds 下标（剥离 system / hidden / tool 噪声消息）；
 * - 冻结用户提问与助手标题的展示文本与稳定 ID 口径，滚动换窗时只更新 DOM element
 *   引用，避免 outlineKey 抖动触发整树重建。
 */

import type { ApiOutlineSourceData } from "~utils/outline-api-source"
import { createCommonmarkParser } from "~utils/markdown"
import {
  hashOutlineText,
  markdownPlainLength,
  type MarkdownHeadingSection,
} from "~utils/outline-heading-cache"

import {
  parseChatGPTHistoryPages,
  type ChatGPTHistoryAttachment,
  type ChatGPTHistoryNormalizedMessage,
} from "./chatgpt-history-export"

const USER_QUERY_MAX_DISPLAY_LENGTH = 200
const USER_BASE_WEIGHT = 120
const USER_MAX_WEIGHT = 2400
const ASSISTANT_BASE_WEIGHT = 240
const ASSISTANT_HEADING_BONUS = 90
const ASSISTANT_CODE_BLOCK_BONUS = 260

const API_USER_NAV_PREFIX = "chatgpt:api-u:"
const API_HEADING_NAV_PREFIX = "chatgpt:api-h:"

/** 接口解析出的单条助手标题（完整层级存储，提取大纲时按 maxLevel 过滤） */
export interface ChatGPTHistoryOutlineHeading {
  level: number
  text: string
  wordCount: number
  /** 同消息内同级同文本的 0-based 出现序号（与 DOM generateHeaderId 保持同口径） */
  occurrence: number
  /** 稳定大纲 ID：`${messageId}::h${level}-${text}::${occurrence}` */
  id: string
  /** 稳定导航 ID：`chatgpt:api-h:${messageId}:${level}:${orderInMessage}:${hash}` */
  navigationId: string
  /** 标题在所属消息所有有效 Markdown 标题中的 0-based 序号 */
  orderInMessage: number
}

export interface ChatGPTHistoryOutlineUserQuery {
  messageId: string
  /** 新版 DOM 中整轮容器的 data-turn-key（即该轮 user message UUID） */
  turnKey: string
  /** 1-based 全局用户提问序号（含无展示文本的提问，保持绝对序） */
  queryIndex: number
  /** 规范化完整提问文本 */
  fullText: string
  /** 冻结后的展示文本（超 200 字符截断，与 DOM 口径一致） */
  displayText: string
  isTruncated: boolean
  visibleSlot: number
  navigationId: string
  /** 所属轮次关联的全部可见 assistant messageId（按时间顺序） */
  assistantMessageIds: string[]
  /** 所属轮次全部助手回复的合并纯文本估算字数 */
  replyWordCount: number
}

export interface ChatGPTHistoryOutlineAssistantMessage {
  messageId: string
  /** 所属轮次的 user messageId（首轮无提问时为空字符串） */
  turnUserMessageId: string
  queryIndex: number
  visibleSlot: number
  plainLength: number
  /** 原始 HTML 块可能含 Markdown 解析器未列出的标题，交给挂载后的 DOM 补齐。 */
  hasHtmlHeadings: boolean
  headings: ChatGPTHistoryOutlineHeading[]
}

export interface ChatGPTHistoryOutlineData extends ApiOutlineSourceData {
  /** 变更检测签名（含 currentNode、可见消息数与内容哈希） */
  signature: string
  /** 接口全量分页已收录的全部消息 UUID（含纯生图空正文/tool/hidden/system，防过期检测误判无限重拉） */
  allKnownMessageIds: ReadonlySet<string>
  /** 可见消息 UUID 序列（时间升序），下标即 visibleSlot */
  visibleMessageIds: string[]
  /** messageId -> visibleSlot */
  slotByMessageId: Map<string, number>
  /** messageId -> 所属轮次的 user messageId（无提问时为空字符串） */
  turnUserMessageIdByMessageId: Map<string, string>
  /** turnUserMessageId -> 该轮全部可见 assistant messageId（时间升序） */
  assistantMessageIdsByTurnUserId: Map<string, string[]>
  /** 每条可见消息的估算视觉高度权重（下标 = visibleSlot） */
  slotWeights: number[]
  /** 权重前缀和（长度 = visibleMessageIds.length + 1，cumulativeWeights[0] = 0） */
  cumulativeWeights: number[]
  totalWeight: number
  userQueries: ChatGPTHistoryOutlineUserQuery[]
  userQueryByMessageId: Map<string, ChatGPTHistoryOutlineUserQuery>
  assistantByMessageId: Map<string, ChatGPTHistoryOutlineAssistantMessage>
  /** 激活分支上的用户提问总数（含纯附件无名称提问） */
  queryCount: number
}

export interface ChatGPTApiHeadingNavRef {
  messageId: string
  level: number
  orderInMessage: number
  hash: string
}

export function buildChatGPTApiUserNavId(messageId: string): string {
  return `${API_USER_NAV_PREFIX}${messageId}`
}

export function buildChatGPTApiHeadingNavId(
  messageId: string,
  level: number,
  orderInMessage: number,
  text: string,
): string {
  return `${API_HEADING_NAV_PREFIX}${messageId}:${level}:${orderInMessage}:${hashOutlineText(text)}`
}

export function parseChatGPTApiUserNavId(ref?: string): string | null {
  if (!ref || !ref.startsWith(API_USER_NAV_PREFIX)) return null
  const messageId = ref.slice(API_USER_NAV_PREFIX.length).trim()
  return messageId || null
}

export function parseChatGPTApiHeadingNavId(ref?: string): ChatGPTApiHeadingNavRef | null {
  if (!ref || !ref.startsWith(API_HEADING_NAV_PREFIX)) return null
  const rest = ref.slice(API_HEADING_NAV_PREFIX.length)
  // messageId 本身不含冒号（UUID / 字母数字横杠），后三段为 level:orderInMessage:hash
  const match = /^([^:]+):([1-6]):(\d+):([0-9a-f]+)$/.exec(rest)
  if (!match) return null
  return {
    messageId: match[1],
    level: Number(match[2]),
    orderInMessage: Number(match[3]),
    hash: match[4],
  }
}

/**
 * 从大纲条目的 navigationId / id 提取精确 messageId。
 * 支持：
 * - `chatgpt:api-u:<msgId>`
 * - `chatgpt:api-h:<msgId>:<level>:<order>:<hash>`
 * - `<msgId>::h<level>-<text>::<occurrence>`（DOM/API 统一标题 ID）
 * - `<msgId>`（DOM/API 统一用户提问 ID，排除带冒号的 unit-key）
 */
export function extractChatGPTMessageIdFromRef(ref?: string): string | null {
  if (!ref) return null
  const apiUser = parseChatGPTApiUserNavId(ref)
  if (apiUser) return apiUser
  const apiHeading = parseChatGPTApiHeadingNavId(ref)
  if (apiHeading) return apiHeading.messageId
  const headingSep = ref.indexOf("::h")
  if (headingSep > 0) {
    const candidate = ref.slice(0, headingSep).trim()
    return candidate && !candidate.includes(":") ? candidate : null
  }
  return !ref.includes(":") ? ref.trim() || null : null
}

/**
 * 规范化用户提问文本（与 ChatGPT DOM .whitespace-pre-wrap 提取口径对齐）。
 * 注意 ChatGPT 不渲染用户提问中的 Markdown，因此保留原文符号，不做 stripMarkdownInline。
 */
export function normalizeChatGPTUserQueryText(raw: string): string {
  return raw
    .replace(/\r\n/g, "\n")
    .replace(/\u00a0/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
}

export function formatChatGPTUserQueryDisplay(fullText: string): {
  displayText: string
  isTruncated: boolean
} {
  if (fullText.length > USER_QUERY_MAX_DISPLAY_LENGTH) {
    return {
      displayText: fullText.substring(0, USER_QUERY_MAX_DISPLAY_LENGTH),
      isTruncated: true,
    }
  }
  return {
    displayText: fullText,
    isTruncated: false,
  }
}

const firstAttachmentName = (attachments: ChatGPTHistoryAttachment[]): string => {
  for (const attachment of attachments) {
    const name = attachment.name.trim()
    if (name) return name
  }
  return ""
}

const hasVisibleContent = (message: ChatGPTHistoryNormalizedMessage): boolean =>
  Boolean(
    message.text.trim() || message.attachments.length > 0 || message.imageAssetPointers.length > 0,
  )

const estimateUserSlotWeight = (fullText: string, attachmentCount: number): number => {
  const raw = USER_BASE_WEIGHT + fullText.length + attachmentCount * 160
  return Math.min(USER_MAX_WEIGHT, Math.max(USER_BASE_WEIGHT, raw))
}

const estimateAssistantSlotWeight = (
  markdown: string,
  plainLength: number,
  headingCount: number,
  imageCount: number,
): number => {
  const fenceMatches = markdown.match(/^\s*(`{3,}|~{3,})/gm)
  const codeBlockCount = fenceMatches ? Math.floor(fenceMatches.length / 2) : 0
  return Math.max(
    ASSISTANT_BASE_WEIGHT,
    ASSISTANT_BASE_WEIGHT +
      plainLength +
      headingCount * ASSISTANT_HEADING_BONUS +
      codeBlockCount * ASSISTANT_CODE_BLOCK_BONUS +
      imageCount * 420,
  )
}

let headingParser: ReturnType<typeof createCommonmarkParser> | undefined

/** 只跳过已闭合且包含键值对的开头元数据，普通分隔线不能吞掉下文。 */
function skipFrontmatter(lines: string[]): number {
  if (!/^---[ \t]*$/.test(lines[0])) return 0
  let hasKey = false
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i]
    if (/^(?:---|\.\.\.)[ \t]*$/.test(line)) return hasKey ? i + 1 : 0
    if (/^[\w.-]+:(?:[ \t]|$)/.test(line)) hasKey = true
    else if (!/^(?:[ \t]|$)/.test(line)) return 0
  }
  return 0
}

/** 正文只做块级解析，标题再解析行内标记，使实体和转义字符与 DOM 的 textContent 一致。 */
function parseChatGPTHeadingSections(markdown: string): {
  sections: MarkdownHeadingSection[]
  hasHtmlHeadings: boolean
} {
  if (!/[#=<-]/.test(markdown)) return { sections: [], hasHtmlHeadings: false }
  const normalized = markdown.replace(/\r\n?/g, "\n")
  const lines = normalized.split("\n")
  const start = skipFrontmatter(lines)
  const md = (headingParser ??= createCommonmarkParser().enable(["table", "strikethrough"]))
  const tokens: ReturnType<typeof md.parse> = []
  // 块级解析收集的引用链接定义只在当前回复内可用。
  const env = {}
  md.block.parse(start ? lines.slice(start).join("\n") : normalized, md, env, tokens)

  let hasHtmlHeadings = false
  const headings: { level: number; text: string; from: number; to: number }[] = []
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]
    if (token.type === "html_block" && /<h[1-6]\b/i.test(token.content)) hasHtmlHeadings = true
    if (token.type !== "heading_open" || !token.map) continue
    const inline = tokens[i + 1]
    if (inline?.type !== "inline") continue
    const children = md.parseInline(inline.content, env)[0]?.children ?? []
    const text = children
      .map((part) => {
        if (part.type === "softbreak" || part.type === "hardbreak") return " "
        if (part.type === "text" || part.type === "code_inline") return part.content
        return ""
      })
      .join("")
      .replace(/\s+/g, " ")
      .trim()
    const from = start + token.map[0]
    const to = start + token.map[1]
    headings.push({ level: Number(token.tag.slice(1)), text, from, to })
    // 父章节估算字数时只计入子标题文字，去掉 ATX 标记和 Setext 下划线。
    lines[from] = text
    lines.fill("", from + 1, to)
  }

  const sections = headings.map(({ level, text, to }, index) => {
    let end = index + 1
    while (end < headings.length && headings[end].level > level) end++
    return { level, text, body: lines.slice(to, headings[end]?.from).join("\n") }
  })
  return { sections, hasHtmlHeadings }
}

/**
 * 解析 conversations 全部分页响应为大纲数据模型。
 * 分页结构不完整或任一硬校验不通过时返回 null（调用方安全退回纯 DOM 扫描）。
 */
export function parseChatGPTHistoryOutline(pages: unknown[]): ChatGPTHistoryOutlineData | null {
  const parsed = parseChatGPTHistoryPages(pages)
  if (!parsed) return null

  const { sessionId, currentNode, allMessages, mergedTurns } = parsed
  const allKnownMessageIds = new Set<string>(allMessages.map((message) => message.id))
  const visibleMessageIds: string[] = []
  const slotByMessageId = new Map<string, number>()
  const turnUserMessageIdByMessageId = new Map<string, string>()
  const assistantMessageIdsByTurnUserId = new Map<string, string[]>()
  const slotWeights: number[] = []
  const userQueries: ChatGPTHistoryOutlineUserQuery[] = []
  const userQueryByMessageId = new Map<string, ChatGPTHistoryOutlineUserQuery>()
  const assistantByMessageId = new Map<string, ChatGPTHistoryOutlineAssistantMessage>()
  const signatureParts: string[] = [sessionId, currentNode]
  let queryCount = 0

  for (const turn of mergedTurns) {
    const user = turn.userMessage
    const turnUserId = user?.id ?? ""
    let currentUserQuery: ChatGPTHistoryOutlineUserQuery | null = null

    if (user && hasVisibleContent(user)) {
      queryCount += 1
      const slot = visibleMessageIds.length
      visibleMessageIds.push(user.id)
      slotByMessageId.set(user.id, slot)
      turnUserMessageIdByMessageId.set(user.id, user.id)

      const normalizedText = normalizeChatGPTUserQueryText(user.text)
      const fullText = normalizedText || firstAttachmentName(user.attachments)
      const weight = estimateUserSlotWeight(
        fullText,
        user.attachments.length + user.imageAssetPointers.length,
      )
      slotWeights.push(weight)
      signatureParts.push(`u:${user.id}:${fullText.length}`)

      if (fullText) {
        const { displayText, isTruncated } = formatChatGPTUserQueryDisplay(fullText)
        currentUserQuery = {
          messageId: user.id,
          turnKey: user.id,
          queryIndex: queryCount,
          fullText,
          displayText,
          isTruncated,
          visibleSlot: slot,
          navigationId: buildChatGPTApiUserNavId(user.id),
          assistantMessageIds: [],
          replyWordCount: 0,
        }
        userQueries.push(currentUserQuery)
        userQueryByMessageId.set(user.id, currentUserQuery)
      }
    }

    const turnAssistantIds: string[] = []
    let turnReplyWordCount = 0
    const visibleAssistants = turn.assistantMessages.filter((message) => hasVisibleContent(message))

    for (const assistantMsg of visibleAssistants) {
      const slot = visibleMessageIds.length
      visibleMessageIds.push(assistantMsg.id)
      slotByMessageId.set(assistantMsg.id, slot)
      turnUserMessageIdByMessageId.set(assistantMsg.id, turnUserId)
      turnAssistantIds.push(assistantMsg.id)

      const markdown = assistantMsg.text
      const plainLength = markdown.trim() ? markdownPlainLength(markdown) : 0
      turnReplyWordCount += plainLength

      const headerCounts: Record<string, number> = {}
      const headings: ChatGPTHistoryOutlineHeading[] = []
      const { sections, hasHtmlHeadings } = parseChatGPTHeadingSections(markdown)
      for (const section of sections) {
        const text = section.text
        if (!text) continue
        const orderInMessage = headings.length
        const countKey = `h${section.level}-${text}`
        const occurrence = headerCounts[countKey] || 0
        headerCounts[countKey] = occurrence + 1
        headings.push({
          level: section.level,
          text,
          wordCount: markdownPlainLength(section.body),
          occurrence,
          id: `${assistantMsg.id}::${countKey}::${occurrence}`,
          navigationId: buildChatGPTApiHeadingNavId(
            assistantMsg.id,
            section.level,
            orderInMessage,
            text,
          ),
          orderInMessage,
        })
      }

      const imageCount = assistantMsg.imageAssetPointers.length + assistantMsg.attachments.length
      slotWeights.push(
        estimateAssistantSlotWeight(markdown, plainLength, headings.length, imageCount),
      )

      assistantByMessageId.set(assistantMsg.id, {
        messageId: assistantMsg.id,
        turnUserMessageId: turnUserId,
        queryIndex: queryCount,
        visibleSlot: slot,
        plainLength,
        hasHtmlHeadings,
        headings,
      })

      signatureParts.push(
        `a:${assistantMsg.id}:${plainLength}:${hasHtmlHeadings}:${headings.map((h) => `${h.level}:${h.text}`).join(",")}`,
      )
    }

    if (turnUserId && turnAssistantIds.length > 0) {
      assistantMessageIdsByTurnUserId.set(turnUserId, turnAssistantIds)
    }
    if (currentUserQuery) {
      currentUserQuery.assistantMessageIds = turnAssistantIds
      currentUserQuery.replyWordCount = turnReplyWordCount
    }
  }

  if (visibleMessageIds.length === 0) return null

  const cumulativeWeights = new Array<number>(slotWeights.length + 1)
  cumulativeWeights[0] = 0
  for (let i = 0; i < slotWeights.length; i += 1) {
    cumulativeWeights[i + 1] = cumulativeWeights[i] + slotWeights[i]
  }
  const totalWeight = cumulativeWeights[slotWeights.length]

  const signature = `${sessionId}:${currentNode}:${visibleMessageIds.length}:${hashOutlineText(signatureParts.join("|"))}`

  return {
    sessionId,
    signature,
    allKnownMessageIds,
    branchMessageIds: visibleMessageIds,
    maxMessageId: visibleMessageIds[visibleMessageIds.length - 1],
    visibleMessageIds,
    slotByMessageId,
    turnUserMessageIdByMessageId,
    assistantMessageIdsByTurnUserId,
    slotWeights,
    cumulativeWeights,
    totalWeight,
    userQueries,
    userQueryByMessageId,
    assistantByMessageId,
    queryCount,
  }
}
