/**
 * ChatGPT conversations 接口（backend-api/conversations/{id}）导出解析。
 *
 * 新版 DOM 是服务端懒加载 + 虚拟窗口，纯 DOM 滚动收集需要逐屏挂载历史；
 * 接口直出 markdown 源文本（公式/代码零损耗），沿 page_info.start_cursor
 * 向前翻页即可拿全量，无需滚动。
 */

export interface ChatGPTHistoryExportMessage {
  role: "user" | "assistant"
  /** user 提问原文 / assistant 回复 markdown 源文本 */
  text: string
  /** 用户上传的附件（metadata.attachments），图片也在其中（mimeType 区分） */
  attachments: ChatGPTHistoryAttachment[]
  /** 非文本 parts 中的图片指针（file-service:// / sediment://） */
  imageAssetPointers: ChatGPTHistoryImagePointer[]
}

export interface ChatGPTHistoryAttachment {
  id: string
  name: string
  mimeType: string
}

export interface ChatGPTHistoryImagePointer {
  /** asset_pointer 原文（sediment://file_... / file-service://file-...） */
  pointer: string
  mimeType: string
  /** 生成图的标题（tool 消息 metadata.image_gen_title），作图片 alt */
  alt: string
}

export interface ChatGPTHistoryExportData {
  sessionId: string
  messages: ChatGPTHistoryExportMessage[]
}

export interface ChatGPTHistoryNormalizedMessage {
  id: string
  role: string
  contentType: string
  /** content.parts 中字符串元素拼接（非字符串元素不提取） */
  text: string
  turnExchangeId: string
  /** 不属于对话正文：界面隐藏消息（如用户上下文注入）或发给工具的调用载荷 */
  hidden: boolean
  attachments: ChatGPTHistoryAttachment[]
  imageAssetPointers: ChatGPTHistoryImagePointer[]
  /** 生成图标题（tool 消息的 metadata.image_gen_title） */
  imageGenTitle: string
}

export interface ChatGPTHistoryPage {
  sessionId: string
  currentNode: string | null
  pageInfo: {
    startCursor: string
    endCursor: string
    hasPreviousPage: boolean
    hasNextPage: boolean
  }
  messages: ChatGPTHistoryNormalizedMessage[]
}

export interface ChatGPTHistoryTurnGroup {
  userMessage: ChatGPTHistoryNormalizedMessage | null
  assistantMessages: ChatGPTHistoryNormalizedMessage[]
  /** 生成图挂在 tool 消息上（图像生成工具结果），assistant 正文可能完全为空 */
  generatedImages: ChatGPTHistoryImagePointer[]
}

export interface ChatGPTHistoryParsedPages {
  sessionId: string
  currentNode: string
  /** 全部规范化消息（时间升序，含 system / hidden / tool） */
  allMessages: ChatGPTHistoryNormalizedMessage[]
  /** 剔除 system 与隐藏消息后的可见消息序列（时间升序） */
  visibleMessages: ChatGPTHistoryNormalizedMessage[]
  /** 按 turn_exchange_id 或 user 边界分组、并将无 user 续答并入上一轮后的轮次列表 */
  mergedTurns: ChatGPTHistoryTurnGroup[]
}

const asRecord = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === "object" ? (value as Record<string, unknown>) : null

const joinTextParts = (content: Record<string, unknown> | null): string => {
  const parts = content?.parts
  if (!Array.isArray(parts)) return ""
  return parts.filter((part): part is string => typeof part === "string").join("\n\n")
}

/** 提取非文本 parts 中的图片指针（multimodal_text 的 image_asset_pointer）。 */
const collectImageAssetPointers = (
  content: Record<string, unknown> | null,
): ChatGPTHistoryImagePointer[] => {
  const parts = content?.parts
  if (!Array.isArray(parts)) return []
  const pointers: ChatGPTHistoryImagePointer[] = []
  for (const part of parts) {
    const record = asRecord(part)
    if (!record) continue
    if (record.content_type !== "image_asset_pointer") continue
    const pointer = record.asset_pointer
    if (typeof pointer !== "string" || !pointer) continue
    pointers.push({
      pointer,
      mimeType: typeof record.mime_type === "string" ? record.mime_type : "",
      alt: "",
    })
  }
  return pointers
}

/** 提取 metadata.attachments（用户上传的文件/图片）。 */
const collectAttachments = (
  metadata: Record<string, unknown> | null,
): ChatGPTHistoryAttachment[] => {
  const raw = metadata?.attachments
  if (!Array.isArray(raw)) return []
  const attachments: ChatGPTHistoryAttachment[] = []
  for (const item of raw) {
    const record = asRecord(item)
    if (!record) continue
    const id = typeof record.id === "string" ? record.id : ""
    if (!id) continue
    attachments.push({
      id,
      name: typeof record.name === "string" ? record.name : "",
      mimeType: typeof record.mime_type === "string" ? record.mime_type : "",
    })
  }
  return attachments
}

/**
 * 解析 conversations 分页响应为规范化消息序列；结构不符预期返回 null
 * （调用方回退滚动收集）。硬校验（均为实测事实）：
 * - page_info.start_cursor = 首条消息 id、end_cursor = 末条消息 id；
 * - 每条消息都有 id；metadata.turn_exchange_id 仅新版响应携带（turn 分组依据），
 *   老版响应缺失时由导出解析改按 user 消息边界分组。
 * thoughts / reasoning_recap / tool 消息原样保留，由导出解析按 role/contentType 过滤。
 */
export function parseChatGPTHistoryPage(payload: unknown): ChatGPTHistoryPage | null {
  const root = asRecord(payload)
  if (!root) return null
  const sessionId = typeof root.conversation_id === "string" ? root.conversation_id : ""
  if (!sessionId) return null

  const pageInfoRaw = asRecord(root.page_info)
  const startCursor = pageInfoRaw?.start_cursor
  const endCursor = pageInfoRaw?.end_cursor
  const hasPreviousPage = pageInfoRaw?.has_previous_page
  const hasNextPage = pageInfoRaw?.has_next_page
  if (
    typeof startCursor !== "string" ||
    !startCursor ||
    typeof endCursor !== "string" ||
    !endCursor ||
    typeof hasPreviousPage !== "boolean" ||
    typeof hasNextPage !== "boolean"
  ) {
    return null
  }

  const rawMessages = Array.isArray(root.messages) ? root.messages : []
  if (rawMessages.length === 0) return null

  const messages: ChatGPTHistoryNormalizedMessage[] = []
  for (const raw of rawMessages) {
    const record = asRecord(raw)
    if (!record) return null
    const id = typeof record.id === "string" ? record.id : ""
    const role = (() => {
      const author = asRecord(record.author)
      return typeof author?.role === "string" ? author.role : ""
    })()
    const content = asRecord(record.content)
    const contentType = typeof content?.content_type === "string" ? content.content_type : ""
    const metadata = asRecord(record.metadata)
    const turnExchangeId =
      typeof metadata?.turn_exchange_id === "string" ? metadata.turn_exchange_id : ""
    // recipient 非 "all" 的 assistant 消息是工具调用载荷（-> dalle/browser 的 JSON
    // 参数），content_type 仍是 text，不过滤会混进导出正文；tool 消息始终
    // 保留（生成图只挂在 tool 消息上，其文本本就不导出），其余角色按界面可见性过滤
    const recipient = typeof record.recipient === "string" ? record.recipient : ""
    const hidden =
      (role === "assistant" && recipient !== "" && recipient !== "all") ||
      (role !== "tool" && metadata?.is_visually_hidden_from_conversation === true)
    if (!id) return null
    messages.push({
      id,
      role,
      contentType,
      text: joinTextParts(content),
      turnExchangeId,
      hidden,
      attachments: collectAttachments(metadata),
      imageAssetPointers: collectImageAssetPointers(content),
      imageGenTitle: typeof metadata?.image_gen_title === "string" ? metadata.image_gen_title : "",
    })
  }

  if (messages[0].id !== startCursor || messages[messages.length - 1].id !== endCursor) {
    return null
  }

  const currentNode =
    typeof root.current_node === "string" && root.current_node ? root.current_node : null

  return {
    sessionId,
    currentNode,
    pageInfo: { startCursor, endCursor, hasPreviousPage, hasNextPage },
    messages,
  }
}

/**
 * 解析 conversations 全部分页为规范化消息与轮次序列（导出与大纲共用）。
 * 完整性门槛，任一不满足返回 null（调用方回退 DOM 路径）：
 * - 每页都通过结构硬校验且 sessionId 一致；
 * - 首页 current_node 存在；
 * - 末页 has_previous_page === false（已到达历史起点）；
 * - 分页间消息 id 无重叠（翻页游标失效会拉回重复页，据此识别游标链断裂）。
 * 续答按时间顺序并入上一轮，首轮允许仅有回复。
 */
export function parseChatGPTHistoryPages(pages: unknown[]): ChatGPTHistoryParsedPages | null {
  if (!Array.isArray(pages) || pages.length === 0) return null

  const validPages: ChatGPTHistoryPage[] = []
  for (const payload of pages) {
    const page = parseChatGPTHistoryPage(payload)
    if (!page) return null
    validPages.push(page)
  }

  const sessionId = validPages[0].sessionId
  if (validPages.some((page) => page.sessionId !== sessionId)) return null
  const currentNode = validPages[0].currentNode
  if (!currentNode) return null
  if (validPages[validPages.length - 1].pageInfo.hasPreviousPage !== false) return null

  const seenIds = new Set<string>()
  for (const page of validPages) {
    for (const message of page.messages) {
      if (seenIds.has(message.id)) return null
      seenIds.add(message.id)
    }
  }

  // pages 按抓取顺序排列（首页 = 最新一页）；全局顺序 = 反向拼接分页、页内保持原序
  const allMessages = validPages
    .slice()
    .reverse()
    .flatMap((page) => page.messages)

  const createTurn = (
    userMessage: ChatGPTHistoryNormalizedMessage | null,
  ): ChatGPTHistoryTurnGroup => ({
    userMessage,
    assistantMessages: [],
    generatedImages: [],
  })

  const applyToTurn = (
    turn: ChatGPTHistoryTurnGroup,
    message: ChatGPTHistoryNormalizedMessage,
  ): void => {
    // 同 turn 可能有多条 assistant/text（工具调用后追答）：DOM 导出按顺序拼接 turn 内全部
    // 正文，接口路径必须同口径，只留末条会让长会话丢掉大部分回复。
    // multimodal_text 同样承载正文（生成图片场景）
    if (
      message.role === "assistant" &&
      (message.contentType === "text" || message.contentType === "multimodal_text")
    ) {
      turn.assistantMessages.push(message)
    }
    if (message.role === "tool" && message.imageAssetPointers.length > 0) {
      turn.generatedImages.push(
        ...message.imageAssetPointers.map((pointer) => ({
          ...pointer,
          alt: pointer.alt || message.imageGenTitle,
        })),
      )
    }
  }

  // system（系统提示）与隐藏消息（界面不可见 / 工具调用载荷）不参与正文与大纲：
  // 隐藏 user（如上下文注入）若混入分组会抢占 turn.userMessage 挤掉真实提问。
  // turn_exchange_id 是否存在只在参与分组的消息上判定，避免 system/隐藏消息
  // 缺字段把整批退化到老版分组。
  const visibleMessages = allMessages.filter(
    (message) => message.role !== "system" && !message.hidden,
  )
  // turn 分组：新版响应每条消息带 metadata.turn_exchange_id，按 id 首次出现
  // 顺序分组；老版响应没有该字段，改按消息序边界分组——user 消息开启新 turn，
  // assistant/tool 归入当前 turn。user 之前出现的 assistant/tool 归入一个无提问
  // 的前导 turn。
  const useExchangeIds = visibleMessages.every((message) => message.turnExchangeId)
  const turns: ChatGPTHistoryTurnGroup[] = []
  if (useExchangeIds) {
    const byExchangeId = new Map<string, ChatGPTHistoryTurnGroup>()
    for (const message of visibleMessages) {
      let turn = byExchangeId.get(message.turnExchangeId)
      if (!turn) {
        turn = createTurn(null)
        byExchangeId.set(message.turnExchangeId, turn)
        turns.push(turn)
      }
      if (message.role === "user" && !turn.userMessage) {
        turn.userMessage = message
      }
      applyToTurn(turn, message)
    }
  } else {
    let current: ChatGPTHistoryTurnGroup | null = null
    for (const message of visibleMessages) {
      if (message.role === "user") {
        current = createTurn(message)
        turns.push(current)
        continue
      }
      if (!current) {
        current = createTurn(null)
        turns.push(current)
      }
      applyToTurn(current, message)
    }
  }

  // 没有 user 的 exchange 分组是续答（工具驱动或连续生成），并入上一组。
  // 此前是整批返回 null 退回 DOM 采集，而 ChatGPT 虚拟滚动下 DOM 只能拿到当前
  // 挂载的一小段，等于把完整接口数据换成残缺结果。
  const mergedTurns: ChatGPTHistoryTurnGroup[] = []
  for (const turn of turns) {
    const previous = mergedTurns[mergedTurns.length - 1]
    if (!turn.userMessage && previous) {
      previous.assistantMessages.push(...turn.assistantMessages)
      previous.generatedImages.push(...turn.generatedImages)
      continue
    }
    mergedTurns.push(turn)
  }

  return {
    sessionId,
    currentNode,
    allMessages,
    visibleMessages,
    mergedTurns,
  }
}

/**
 * 解析 conversations 全部分页为导出消息序列（时间升序）。
 */
export function parseChatGPTHistoryExport(pages: unknown[]): ChatGPTHistoryExportData | null {
  const parsed = parseChatGPTHistoryPages(pages)
  if (!parsed) return null
  const { sessionId, mergedTurns } = parsed

  const messages: ChatGPTHistoryExportMessage[] = []
  for (const turn of mergedTurns) {
    const user = turn.userMessage
    if (user) {
      const userText = user.text.trim()
      // 纯附件提问（无文本）也要导出附件
      if (userText || user.attachments.length > 0 || user.imageAssetPointers.length > 0) {
        messages.push({
          role: "user",
          text: userText,
          attachments: user.attachments,
          imageAssetPointers: user.imageAssetPointers,
        })
      }
    }
    const assistantText = turn.assistantMessages
      .map((message) => message.text.trim())
      .filter(Boolean)
      .join("\n\n")
    const assistantImages = [
      ...turn.assistantMessages.flatMap((message) => message.imageAssetPointers),
      ...turn.generatedImages,
    ]
    const assistantAttachments = turn.assistantMessages.flatMap((message) => message.attachments)
    if (assistantText || assistantAttachments.length > 0 || assistantImages.length > 0) {
      messages.push({
        role: "assistant",
        text: assistantText,
        attachments: assistantAttachments,
        imageAssetPointers: assistantImages,
      })
    }
  }

  if (messages.length === 0) return null
  return { sessionId, messages }
}
