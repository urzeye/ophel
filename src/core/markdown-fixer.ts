/**
 * Markdown 加粗渲染修复器 (使用 Trusted Types + innerHTML)
 *
 * 使用 innerHTML 批量替换实现，比 markdown-fixer.ts 更简洁
 * 需要在 world: "MAIN" 环境下运行以支持 Trusted Types 策略
 */

import { DOMToolkit } from "~utils/dom-toolkit"
import { hashTextForCache } from "~utils/text-hash"
import { setSafeHTML } from "~utils/trusted-types"

const INITIAL_NEW_NODE_DELAY_MS = 100
const SKIP_RETRY_DELAY_MS = 500
const STREAM_SETTLE_DELAY_MS = 180

// 预编译正则
const REGEX_CODE_BLOCK = /<code(?=[\s/>])(?:"[^"]*"|'[^']*'|[^'">])*>[\s\S]*?<\/code\s*>/gi
const REGEX_NON_BOLD_TAG =
  /<!--[\s\S]*?-->|<\/?(?!(?:strong|b)(?:[\s/>]))[a-zA-Z][\w:-]*(?:"[^"]*"|'[^']*'|[^'">])*>/gi
const REGEX_BOLD_TAG_SHELL = /<\/?(?:strong|b)(?=[\s/>])(?:"[^"]*"|'[^']*'|[^'">])*>/gi
const REGEX_BOLD_TAG = /<b(?=[\s/>])(?:"[^"]*"|'[^']*'|[^'">])*>([\s\S]*?)<\/b\s*>/gi
const REGEX_STRONG_TAG = /<strong(?=[\s/>])(?:"[^"]*"|'[^']*'|[^'">])*>([\s\S]*?)<\/strong\s*>/gi
const REGEX_MD_BOLD = /\*\*([^*]+(?:\*(?!\*)[^*]*)*)\*\*/g

function countBareDoubleAsterisks(htmlWithOnlyBoldTags: string): number {
  return htmlWithOnlyBoldTags.replace(REGEX_BOLD_TAG_SHELL, "").split("**").length - 1
}

/**
 * MarkdownFixer 配置
 */
export interface MarkdownFixerConfig {
  /** 查找段落的选择器，如 "message-content p" 或 "ms-cmark-node span" */
  selector: string
  /** 是否修复 <span> 内部的内容（AI Studio 需要） */
  fixSpanContent?: boolean
  /** 判断是否应永久忽略当前元素（例如包含站点原生交互控件时） */
  shouldIgnore?: (element: HTMLElement) => boolean
  /** 判断是否应跳过当前元素的修复（例如正在流式生成时） */
  shouldSkip?: (element: HTMLElement) => boolean
}

export class MarkdownFixer {
  private stopObserver: (() => void) | null = null
  /** 待处理段落映射：null 表示仍在等待生成结束，string 表示进入收尾稳定复核时的 HTML 快照 */
  private pendingSettle = new Map<HTMLElement, string | null>()
  private batchTimer: ReturnType<typeof setTimeout> | null = null
  private enabled = false
  private config: MarkdownFixerConfig

  constructor(config: MarkdownFixerConfig) {
    this.config = config
  }

  /**
   * 启动修复器
   */
  start() {
    if (this.enabled) return
    this.enabled = true

    this.stopObserver = DOMToolkit.each(this.config.selector, (p, isNew) => {
      const element = p as HTMLElement
      if (isNew) {
        this.pendingSettle.set(element, null)
        this.scheduleBatch(INITIAL_NEW_NODE_DELAY_MS)
      } else {
        this.fixParagraph(element)
      }
    })
  }

  /**
   * 停止修复器
   */
  stop() {
    if (!this.enabled) return
    this.enabled = false
    if (this.stopObserver) {
      this.stopObserver()
      this.stopObserver = null
    }
    if (this.batchTimer !== null) {
      clearTimeout(this.batchTimer)
      this.batchTimer = null
    }
    this.pendingSettle.clear()
  }

  private scheduleBatch(delayMs: number) {
    if (!this.enabled || this.batchTimer !== null || this.pendingSettle.size === 0) return
    this.batchTimer = setTimeout(() => {
      this.batchTimer = null
      this.flushPending()
    }, delayMs)
  }

  private flushPending() {
    if (!this.enabled) return
    let hasSettling = false

    for (const [p, settledHtml] of Array.from(this.pendingSettle.entries())) {
      if (!p.isConnected || p.isContentEditable) {
        this.pendingSettle.delete(p)
        continue
      }

      if (this.config.shouldSkip?.(p)) {
        this.pendingSettle.set(p, null)
        continue
      }

      const currentHtml = p.innerHTML
      if (settledHtml !== currentHtml) {
        this.pendingSettle.set(p, currentHtml)
        hasSettling = true
        continue
      }

      this.pendingSettle.delete(p)
      this.applyFix(p, currentHtml)
    }

    if (this.pendingSettle.size > 0) {
      this.scheduleBatch(hasSettling ? STREAM_SETTLE_DELAY_MS : SKIP_RETRY_DELAY_MS)
    }
  }

  /**
   * 修复单个段落
   */
  fixParagraph(p: HTMLElement) {
    if (!p.isConnected || p.isContentEditable) {
      this.pendingSettle.delete(p)
      return
    }

    if (this.config.shouldSkip?.(p)) {
      if (this.enabled) {
        this.pendingSettle.set(p, null)
        this.scheduleBatch(SKIP_RETRY_DELAY_MS)
      }
      return
    }

    this.pendingSettle.delete(p)
    this.applyFix(p, p.innerHTML)
  }

  private applyFix(p: HTMLElement, currentHtml: string) {
    const currentHash = hashTextForCache(currentHtml)
    if (p.dataset.mdFixerHash === currentHash) return

    // 若不存在任何 **，说明原生加粗已正常渲染，绝不重写 DOM 以保留框架节点引用与事件绑定
    if (!currentHtml.includes("**")) {
      p.dataset.mdFixerHash = currentHash
      return
    }

    if (this.config.shouldIgnore?.(p)) {
      delete p.dataset.mdFixerHash
      return
    }

    let tokenPrefix = "\uE000OPHEL_"
    while (currentHtml.includes(tokenPrefix)) {
      tokenPrefix += "_"
    }
    const protectedTokens: string[] = []
    const storeToken = (raw: string): string => {
      protectedTokens.push(raw)
      return `${tokenPrefix}${protectedTokens.length - 1}\uE001`
    }

    // 步骤 1: 保护 <code>...</code> 及非 b/strong 的 HTML 标签属性（防止 href/title/data-math 中的 ** 误匹配）
    let workingHtml = currentHtml.replace(REGEX_CODE_BLOCK, storeToken)
    if (!workingHtml.includes("**")) {
      p.dataset.mdFixerHash = currentHash
      return
    }
    workingHtml = workingHtml.replace(REGEX_NON_BOLD_TAG, storeToken)

    const beforeBareCount = countBareDoubleAsterisks(workingHtml)
    if (beforeBareCount === 0) {
      p.dataset.mdFixerHash = currentHash
      return
    }

    // 步骤 2: 将 <strong> 和 <b> 统一转为 **（修复裸 ** 与已渲染加粗错位配对的情况）
    let processedHtml = workingHtml.replace(REGEX_STRONG_TAG, "**$1**")
    processedHtml = processedHtml.replace(REGEX_BOLD_TAG, "**$1**")

    // 步骤 3: 将 ** 转为 <strong>
    let hasChanges = false
    processedHtml = processedHtml.replace(REGEX_MD_BOLD, (_match, content) => {
      hasChanges = true
      return `<strong data-original-markdown="**">${content}</strong>`
    })

    if (hasChanges && countBareDoubleAsterisks(processedHtml) < beforeBareCount) {
      const tokenRegex = new RegExp(`${tokenPrefix}(\\d+)\\uE001`, "g")
      const finalHtml = processedHtml.replace(
        tokenRegex,
        (_m, index) => protectedTokens[parseInt(index, 10)],
      )
      if (currentHtml !== finalHtml) {
        setSafeHTML(p, finalHtml)
      }
    }

    p.dataset.mdFixerHash = hashTextForCache(p.innerHTML)
  }
}
