/**
 * 合成 ChatGPT 长会话 DOM fixture
 *
 * 结构与选择器对齐 src/adapters/chatgpt-config.ts：
 * - 用户消息：[data-message-author-role="user"]，正文在 .whitespace-pre-wrap
 * - 助手消息：[data-message-author-role="assistant"]，正文在 .markdown.prose
 * - 消息单元带 data-message-id / data-testid="conversation-turn-N"
 * - 每条助手消息含 .sr-only 发言人标签
 *
 * 内容用 mulberry32 种子随机数生成，同一种子产出的 DOM 完全一致，
 * 保证基准测试可重复、可跨版本对比。
 */

export interface FixtureOptions {
  /** 会话轮数（一轮 = 1 条用户提问 + 1 条助手回复） */
  turns: number
  seed?: number
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const SENTENCES_ZH = [
  "大纲视图需要在小标题层级变化时保持稳定",
  "流式生成期间 DOM 会持续追加新的文本节点",
  "长对话场景下每次刷新都不能阻塞主线程",
  "字数统计要跳过代码块里的注释内容",
  "折叠状态在自动更新后应当保持",
  "虚拟滚动只渲染视口附近的大纲节点",
  "缓存签名要覆盖容器文本的整体变化",
  "用户提问和助手回复按文档顺序交错排列",
]

const SENTENCES_EN = [
  "the outline panel refreshes while the answer is streaming",
  "each refresh walks every heading inside the conversation",
  "range based word counting extracts text between boundaries",
  "mutation observers debounce before triggering a rebuild",
  "bookmark merging keeps ghost entries out of the tree",
  "the adapter normalizes text across different site layouts",
]

const CODE_LINES = [
  "const items = container.querySelectorAll('h2, h3')",
  "for (const item of items) { count += item.textContent.length }",
  "range.setStartAfter(heading)",
  "observer.observe(document.body, { childList: true, subtree: true })",
  "const signature = hashTextForCache(element.textContent)",
  "return Array.from(nodes).filter(isVisible)",
  "debounce(refresh, 300)",
  "export function buildTree(flat: OutlineItem[]): OutlineNode[] {",
]

function pick(rand: () => number, list: string[]): string {
  return list[Math.floor(rand() * list.length)]
}

function buildParagraph(rand: () => number): string {
  const sentenceCount = 2 + Math.floor(rand() * 3)
  const sentences: string[] = []
  for (let i = 0; i < sentenceCount; i += 1) {
    const pool = rand() > 0.5 ? SENTENCES_ZH : SENTENCES_EN
    sentences.push(pick(rand, pool))
  }
  return sentences.join(rand() > 0.5 ? "，" : ". ") + "。"
}

function buildCodeBlock(rand: () => number): string {
  const lineCount = 5 + Math.floor(rand() * 8)
  const lines: string[] = []
  for (let i = 0; i < lineCount; i += 1) {
    lines.push(pick(rand, CODE_LINES))
  }
  return lines.join("\n")
}

function buildAssistantMarkdown(rand: () => number, turnIndex: number): string {
  const parts: string[] = []
  const h2Count = 1 + Math.floor(rand() * 2)
  for (let s = 0; s < h2Count; s += 1) {
    parts.push(`<h2>第 ${turnIndex + 1} 轮 · 要点 ${s + 1}</h2>`)
    parts.push(`<p>${buildParagraph(rand)}</p>`)
    const h3Count = 1 + Math.floor(rand() * 2)
    for (let t = 0; t < h3Count; t += 1) {
      parts.push(`<h3>实现细节 ${s + 1}.${t + 1}</h3>`)
      parts.push(`<p>${buildParagraph(rand)}</p>`)
      parts.push(`<p>${buildParagraph(rand)}</p>`)
      if (rand() > 0.6) {
        parts.push(`<pre><code class="language-typescript">${buildCodeBlock(rand)}</code></pre>`)
      }
    }
  }
  parts.push(
    `<ul><li>${buildParagraph(rand)}</li><li>${buildParagraph(rand)}</li><li>${buildParagraph(rand)}</li></ul>`,
  )
  return parts.join("\n")
}

/**
 * 构建一轮对话对应的容器（<main id="main">），调用方负责插入 document。
 */
export function buildChatGPTConversationFixture(options: FixtureOptions): HTMLElement {
  const { turns, seed = 20261202 } = options
  const rand = mulberry32(seed)

  const main = document.createElement("main")
  main.id = "main"

  for (let i = 0; i < turns; i += 1) {
    const userArticle = document.createElement("article")
    userArticle.setAttribute("data-testid", `conversation-turn-${i * 2 + 1}`)
    userArticle.innerHTML = `
      <div data-message-author-role="user" data-message-id="u-${i}">
        <span class="sr-only">你说：</span>
        <div class="whitespace-pre-wrap">请帮我分析第 ${i + 1} 个性能问题：${buildParagraph(rand)}</div>
      </div>`
    main.appendChild(userArticle)

    const assistantArticle = document.createElement("article")
    assistantArticle.setAttribute("data-testid", `conversation-turn-${i * 2 + 2}`)
    assistantArticle.innerHTML = `
      <div data-message-author-role="assistant" data-message-id="a-${i}">
        <span class="sr-only">ChatGPT 说：</span>
        <div class="markdown prose">${buildAssistantMarkdown(rand, i)}</div>
      </div>`
    main.appendChild(assistantArticle)
  }

  return main
}
