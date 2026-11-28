/**
 * 用户提问 Markdown 渲染器
 *
 * 将用户提问区域的文本还原并渲染为 Markdown 格式
 * 站点差异逻辑由适配器处理，核心类只负责调度
 */

import type { SiteAdapter } from "~adapters/base"
import { SITE_IDS } from "~constants"
import { INLINE_USER_QUERY_MARKDOWN_STYLES } from "../styles/user-query-markdown-inline"
import { DOMToolkit } from "~utils/dom-toolkit"
import { initCopyButtons, showCopySuccess } from "~utils/icons"
import { getMathStyles } from "~utils/katex-styles"
import { getHighlightStyles, renderMarkdown } from "~utils/markdown"

// Markdown 语法检测规则
const BLOCK_MARKDOWN_PATTERNS = [
  /^\s*#{1,6}\s+\S/m, // 标题：# Title
  /^\s*```/m, // 代码块：```
  /^\s*(?:>|&gt;)\s+\S/m, // 引用：> quote
  /^\s*[-*]\s+\S/m, // 无序列表：- item 或 * item
  /^\s*\d+\.\s+\S/m, // 有序列表：1. item
]

const INLINE_MARKDOWN_PATTERNS = [
  /\*\*[^*]+\*\*/, // 加粗：**bold**
  /`[^`]+`/, // 行内代码：`code`
  /\[.+\]\(.+\)/, // 链接：[text](url)
]

const BLOCK_MATH_PATTERNS = [
  /(^|[^\\])\$\$[\s\S]+?\$\$/m, // 块公式：$$...$$
  /\\\[[\s\S]+?\\\]/m, // 块公式：\[...\]
]

const INLINE_MATH_PATTERNS = [
  /(^|[^\\$])\$[^\s$](?:[^$\n]*[^\s$])?\$(?!\$)/, // 行内公式：$...$
  /\\\([^\n]+?\\\)/, // 行内公式：\(...\)
]

// 配置
const RESCAN_INTERVAL = 2000 // Shadow DOM 站点重扫描间隔
const INITIAL_DELAY = 1000 // 首次扫描延迟
const STYLE_ID = "gh-user-query-markdown-style"

function isUserscriptPlatform(): boolean {
  return typeof __PLATFORM__ !== "undefined" && __PLATFORM__ === "userscript"
}

function getUserscriptUserQueryMarkdownStyles(): string {
  if (typeof window === "undefined" || !isUserscriptPlatform()) return ""
  return window.__OPHEL_USER_QUERY_MARKDOWN_STYLES__ || ""
}

function getInlineUserQueryMarkdownStyles(): string {
  return INLINE_USER_QUERY_MARKDOWN_STYLES
}

function getUserQueryMarkdownStyles(): string {
  if (isUserscriptPlatform()) {
    return getUserscriptUserQueryMarkdownStyles()
  }

  return getInlineUserQueryMarkdownStyles()
}

/**
 * 检测文本是否看起来像 Markdown
 * 单行块级语法（如引用、标题、列表）和单行行内语法（如加粗、行内代码、链接）也允许渲染
 */
function looksLikeMarkdown(text: string): boolean {
  const normalized = text.trim()
  if (!normalized) return false

  return (
    BLOCK_MARKDOWN_PATTERNS.some((pattern) => pattern.test(normalized)) ||
    INLINE_MARKDOWN_PATTERNS.some((pattern) => pattern.test(normalized)) ||
    containsLikelyMath(normalized)
  )
}

function stripCodeContent(text: string): string {
  return text.replace(/```[\s\S]*?```/g, "").replace(/`[^`\n]*`/g, "")
}

function containsLikelyMath(text: string): boolean {
  const normalized = stripCodeContent(text)

  return (
    BLOCK_MATH_PATTERNS.some((pattern) => pattern.test(normalized)) ||
    INLINE_MATH_PATTERNS.some((pattern) => pattern.test(normalized))
  )
}

export class UserQueryMarkdownRenderer {
  private adapter: SiteAdapter
  private enabled: boolean
  private processedElements = new WeakMap<Element, string>()
  // 缓存最近一次检查时的轻量文本快照（包含已判定为非 Markdown 的普通提问），
  // 避免定时重扫对未变化的历史提问重复执行 cloneNode/htmlToMarkdown 和正则匹配
  private checkedTextSnapshots = new WeakMap<Element, string>()
  private stopWatch: (() => void) | null = null
  private initialRescanTimer: number | null = null
  private rescanTimer: number | null = null
  private destroyed = false
  private injectedShadowRoots = new WeakMap<
    ShadowRoot,
    { math: boolean; listenerAttached: boolean }
  >()
  private globalStyleHasMath = false
  private mathStylesText: string | null = null
  private mathStylesPromise: Promise<string | null> | null = null
  private codeCopyHandler: ((e: MouseEvent) => void) | null = null

  constructor(adapter: SiteAdapter, enabled: boolean) {
    this.adapter = adapter
    this.enabled = enabled
    if (enabled) {
      this.init()
    }
  }

  private init() {
    const selector = this.adapter.getUserQuerySelector()
    if (!selector) {
      console.debug("[UserQueryMarkdownRenderer] No user query selector found for this site")
      return
    }

    const usesShadowDOM = this.adapter.usesShadowDOM()

    if (usesShadowDOM) {
      // Shadow DOM 站点：使用定时扫描
      // 样式和事件通过 injectStyleToShadowRoot 按需注入到各 Shadow DOM 中
      this.startRescanTimer()
    } else {
      // 普通站点：样式与代码复制事件延迟到首次真正命中 Markdown 提问时按需注入
      // 使用 DOMToolkit.each() 监听
      this.stopWatch = DOMToolkit.each(selector, (el) => {
        this.processQueryElement(el)
      })

      // 兜底重扫：豆包 / Qwen Studio / 通义千问 可能先插入空节点，再异步填充文本
      // 仅靠 each() 的“新增节点回调一次”可能错过最终内容
      const siteId = this.adapter.getSiteId()
      if (siteId === SITE_IDS.DOUBAO || siteId === SITE_IDS.QWENAI || siteId === SITE_IDS.QIANWEN) {
        this.startRescanTimer()
      }
    }
  }

  /**
   * 同步基础样式（含 .gh-markdown-preview 通用排版、代码高亮与用户提问容器样式，~3KB），
   * 始终与首次 Markdown 渲染同步注入，避免无代码块提问丢失基础排版样式。
   */
  private getBaseStyleText(): string {
    return [getHighlightStyles(), getUserQueryMarkdownStyles()].filter(Boolean).join("\n")
  }

  private buildStyleText(mathCss: string | null): string {
    return [this.getBaseStyleText(), mathCss || ""].filter(Boolean).join("\n")
  }

  /**
   * 仅将重型异步 KaTeX CSS（getMathStyles）设为按需单 Promise 加载：
   * 成功缓存复用；失败释放 Promise 允许下次重试，且绝不覆写已注入的基础样式或已有公式样式。
   */
  private loadMathStyles(): Promise<string | null> {
    if (this.mathStylesText !== null) {
      return Promise.resolve(this.mathStylesText)
    }
    if (!this.mathStylesPromise) {
      this.mathStylesPromise = getMathStyles()
        .then((css) => {
          this.mathStylesText = css
          return css
        })
        .catch((error) => {
          console.warn("[UserQueryMarkdownRenderer] Failed to load math styles:", error)
          this.mathStylesPromise = null
          return null
        })
    }
    return this.mathStylesPromise
  }

  /**
   * 按需注入样式到 document.head（首次命中 Markdown 同步注入基础样式，仅命中公式时异步追加 KaTeX CSS）
   */
  private ensureGlobalStyles(includeMath: boolean) {
    let style = document.getElementById(STYLE_ID)
    if (!style) {
      style = document.createElement("style")
      style.id = STYLE_ID
      style.textContent = this.buildStyleText(includeMath ? this.mathStylesText : null)
      document.head.appendChild(style)
      this.globalStyleHasMath = Boolean(includeMath && this.mathStylesText)
    }

    if (!includeMath || this.globalStyleHasMath) {
      return
    }

    if (this.mathStylesText !== null) {
      const nextText = this.buildStyleText(this.mathStylesText)
      if (style.textContent !== nextText) {
        style.textContent = nextText
      }
      this.globalStyleHasMath = true
      return
    }

    void this.loadMathStyles().then((mathCss) => {
      if (this.destroyed || !this.enabled || !mathCss) return
      let targetStyle = document.getElementById(STYLE_ID)
      if (!targetStyle) {
        targetStyle = document.createElement("style")
        targetStyle.id = STYLE_ID
        document.head.appendChild(targetStyle)
      }
      const nextText = this.buildStyleText(mathCss)
      if (targetStyle.textContent !== nextText) {
        targetStyle.textContent = nextText
      }
      this.globalStyleHasMath = true
    })
  }

  /**
   * 注入样式到 Shadow DOM（用于 Gemini Enterprise 等 Shadow DOM 站点）
   */
  private ensureShadowRootStyles(shadowRoot: ShadowRoot, includeMath: boolean) {
    let state = this.injectedShadowRoots.get(shadowRoot)
    let style = shadowRoot.querySelector(`#${STYLE_ID}`) as HTMLStyleElement | null

    if (!style) {
      style = document.createElement("style")
      style.id = STYLE_ID
      style.textContent = this.buildStyleText(includeMath ? this.mathStylesText : null)
      shadowRoot.prepend(style)
      state = {
        math: Boolean(includeMath && this.mathStylesText),
        listenerAttached: Boolean(state?.listenerAttached),
      }
    }

    // Shadow DOM 内的事件监听（因为 document 级别的事件无法穿透 Shadow DOM）
    if (!state?.listenerAttached) {
      shadowRoot.addEventListener("click", (e: Event) => this.handleCodeCopy(e))
      state = {
        math: Boolean(state?.math),
        listenerAttached: true,
      }
    }
    this.injectedShadowRoots.set(shadowRoot, state)

    if (!includeMath || state.math) {
      return
    }

    if (this.mathStylesText !== null) {
      const nextText = this.buildStyleText(this.mathStylesText)
      if (style.textContent !== nextText) {
        style.textContent = nextText
      }
      this.injectedShadowRoots.set(shadowRoot, { ...state, math: true })
      return
    }

    void this.loadMathStyles().then((mathCss) => {
      if (this.destroyed || !this.enabled || !mathCss) return
      let targetStyle = shadowRoot.querySelector(`#${STYLE_ID}`) as HTMLStyleElement | null
      if (!targetStyle) {
        targetStyle = document.createElement("style")
        targetStyle.id = STYLE_ID
        shadowRoot.prepend(targetStyle)
      }
      const nextText = this.buildStyleText(mathCss)
      if (targetStyle.textContent !== nextText) {
        targetStyle.textContent = nextText
      }
      const latestState = this.injectedShadowRoots.get(shadowRoot)
      this.injectedShadowRoots.set(shadowRoot, {
        math: true,
        listenerAttached: Boolean(latestState?.listenerAttached),
      })
    })
  }

  private normalizeRenderedContainer(container: Element) {
    if (!(container instanceof HTMLElement)) return
    container.style.setProperty("white-space", "normal", "important")
  }

  /**
   * 处理代码复制按钮点击
   */
  private handleCodeCopy(e: Event) {
    const target = e.target as HTMLElement
    // 支持点击 SVG 内部元素
    const btn = target.closest(".gh-code-copy-btn") as HTMLElement
    if (btn && btn.closest(".gh-user-query-markdown")) {
      e.preventDefault()
      e.stopPropagation()

      const code = btn.nextElementSibling?.textContent || ""
      navigator.clipboard
        .writeText(code)
        .then(() => {
          showCopySuccess(btn, { size: 14 })
        })
        .catch((err) => {
          console.error("[UserQueryMarkdownRenderer] Copy failed:", err)
        })
    }
  }

  /**
   * 初始化代码复制事件处理（全局事件委托）
   */
  private initCodeCopyHandler() {
    if (this.codeCopyHandler) return

    this.codeCopyHandler = (e: MouseEvent) => this.handleCodeCopy(e)
    document.addEventListener("click", this.codeCopyHandler, true)
  }

  /**
   * 启动定时重扫描（用于 Shadow DOM 站点）
   */
  private startRescanTimer() {
    if (this.rescanTimer) return

    // 初始延迟后执行首次扫描（保存句柄以便 stop/destroy 时清理）
    this.initialRescanTimer = window.setTimeout(() => {
      this.initialRescanTimer = null
      if (!this.destroyed && this.enabled) this.rescan()
    }, INITIAL_DELAY)

    // 定时重扫描
    this.rescanTimer = window.setInterval(() => {
      if (this.destroyed || !this.enabled) return
      this.rescan()
    }, RESCAN_INTERVAL)
  }

  /**
   * 重新扫描页面上的用户提问元素
   */
  private rescan() {
    // 销毁、停用或页面不可见/失焦时暂停扫描
    if (this.destroyed || !this.enabled || document.hidden || !document.hasFocus()) return

    const selector = this.adapter.getUserQuerySelector()
    if (!selector) return

    const elements = DOMToolkit.query(selector, {
      all: true,
      shadow: this.adapter.usesShadowDOM(),
    }) as Element[]
    for (const el of elements) {
      this.processQueryElement(el)
    }
  }

  private findMarkdownShadowRoot(element: Element): ShadowRoot | null {
    const fastMarkdownShadow = element.querySelector("ucs-fast-markdown")?.shadowRoot
    if (fastMarkdownShadow) return fastMarkdownShadow
    if (element.shadowRoot) return element.shadowRoot
    // 兼容未来远程配置或社区 Shadow DOM SitePack 的其他自定义宿主元素
    for (const child of element.querySelectorAll("*")) {
      if (child.shadowRoot) return child.shadowRoot
    }
    return null
  }

  private findRenderedContainers(element: Element, shadowRoot: ShadowRoot | null): Element[] {
    const lightContainers = Array.from(element.querySelectorAll(".gh-user-query-markdown"))
    if (lightContainers.length > 0) return lightContainers
    if (shadowRoot) {
      return Array.from(shadowRoot.querySelectorAll(".gh-user-query-markdown"))
    }
    return []
  }

  private getQuickTextSnapshot(element: Element, shadowRoot: ShadowRoot | null): string | null {
    if (this.adapter.usesShadowDOM()) {
      if (!shadowRoot) return null
      // 仅读取内容容器文本，避免把 prepend 进 ShadowRoot 的 <style>（数十 KB CSS）混入快照；
      // 优先读原始源节点 .markdown-document，渲染前后快照天然稳定且宿主复用 Shadow DOM 更新原文时可直接感知
      const contentRoot =
        shadowRoot.querySelector(".markdown-document") ||
        shadowRoot.querySelector(".gh-user-query-markdown")
      return contentRoot ? contentRoot.textContent || "" : null
    }
    const text = element.textContent || ""
    // 附带直接子元素数，O(1) 感知纯文本原地升级为包裹标签（如 <code>/<pre>）且文本内容不变的场景
    return text.trim() ? `${element.childElementCount}:${text}` : ""
  }

  private processQueryElement(element: Element) {
    const usesShadowDOM = this.adapter.usesShadowDOM()
    const shadowRoot = usesShadowDOM ? this.findMarkdownShadowRoot(element) : null

    // 若之前已渲染过但宿主页重绘移除了 .gh-user-query-markdown，立即清除缓存允许重渲染
    if (
      this.processedElements.has(element) &&
      this.findRenderedContainers(element, shadowRoot).length === 0
    ) {
      this.processedElements.delete(element)
      this.checkedTextSnapshots.delete(element)
    }

    // 0. 轻量文本快照快检：已渲染过或已确认为纯文本的提问且内容未变时直接跳过；
    // Shadow DOM 站点若尚未匹配到已知内容节点（quickText === null）则不短路，继续交由适配器提取。
    const quickText = this.getQuickTextSnapshot(element, shadowRoot)
    if (quickText !== null) {
      if (!quickText.trim()) return
      if (this.checkedTextSnapshots.get(element) === quickText) return
    }

    // 1. 使用适配器提取原始 Markdown 文本
    const rawMarkdown = this.adapter.extractUserQueryMarkdown(element)
    if (!rawMarkdown) return

    // 2. 检测是否像 Markdown；普通文本同样记录快照，避免 2s 轮询反复重提与跑正则
    if (!looksLikeMarkdown(rawMarkdown)) {
      if (quickText !== null) {
        this.checkedTextSnapshots.set(element, quickText)
      }
      return
    }

    // 避免对相同文本重复渲染
    const processedMarkdown = this.processedElements.get(element)
    if (processedMarkdown === rawMarkdown) {
      if (quickText !== null) {
        this.checkedTextSnapshots.set(element, quickText)
      }
      return
    }

    // 3. 渲染成 HTML 并替换内容（Claude 等增量增强适配器在 replaceUserQueryContent 内部才真正渲染）
    const html = renderMarkdown(rawMarkdown, false, { enableMath: true })
    const replaced = this.adapter.replaceUserQueryContent(element, html)

    // 4. 基于实际渲染出的全部容器初始化样式、复制按钮与事件委托
    const activeShadowRoot = usesShadowDOM
      ? shadowRoot || this.findMarkdownShadowRoot(element)
      : null
    const containers = this.findRenderedContainers(element, activeShadowRoot)
    if (!replaced && containers.length === 0) return

    const needsMath =
      html.includes("katex") ||
      containers.some((container) => container.querySelector(".katex") !== null)
    const needsCodeCopy =
      html.includes("gh-code-wrapper") ||
      containers.some((container) => container.querySelector(".gh-code-copy-btn") !== null)

    if (usesShadowDOM) {
      const targetShadowRoots = new Set<ShadowRoot>()
      let hasLightDomContainer = false
      for (const container of containers) {
        const root = container.getRootNode()
        if (root instanceof ShadowRoot) {
          targetShadowRoots.add(root)
        } else {
          hasLightDomContainer = true
        }
      }
      if (targetShadowRoots.size === 0 && activeShadowRoot) {
        targetShadowRoots.add(activeShadowRoot)
      }
      for (const targetShadowRoot of targetShadowRoots) {
        this.ensureShadowRootStyles(targetShadowRoot, needsMath)
      }
      if (hasLightDomContainer || (targetShadowRoots.size === 0 && containers.length > 0)) {
        this.ensureGlobalStyles(needsMath)
        if (needsCodeCopy) {
          this.initCodeCopyHandler()
        }
      }
    } else {
      this.ensureGlobalStyles(needsMath)
      if (needsCodeCopy) {
        this.initCodeCopyHandler()
      }
    }

    for (const container of containers) {
      this.normalizeRenderedContainer(container)
      initCopyButtons(container, { size: 14, color: "#6b7280" })
    }

    this.processedElements.set(element, rawMarkdown)
    const nextSnapshot = this.getQuickTextSnapshot(element, activeShadowRoot)
    if (nextSnapshot !== null) {
      this.checkedTextSnapshots.set(element, nextSnapshot)
    }
  }

  /**
   * 更新设置
   */
  updateSettings(enabled: boolean) {
    if (this.destroyed || this.enabled === enabled) return

    this.enabled = enabled

    if (enabled) {
      this.init()
    } else {
      this.stop()
    }
  }

  /**
   * 停止监听
   */
  stop() {
    if (this.stopWatch) {
      this.stopWatch()
      this.stopWatch = null
    }
    if (this.initialRescanTimer) {
      clearTimeout(this.initialRescanTimer)
      this.initialRescanTimer = null
    }
    if (this.rescanTimer) {
      clearInterval(this.rescanTimer)
      this.rescanTimer = null
    }
  }

  /**
   * 销毁（移除注入的样式和事件监听）
   */
  destroy() {
    this.destroyed = true
    this.enabled = false
    this.stop()
    this.processedElements = new WeakMap()
    this.checkedTextSnapshots = new WeakMap()
    this.injectedShadowRoots = new WeakMap()
    this.globalStyleHasMath = false
    this.mathStylesPromise = null

    // 移除全局样式
    const style = document.getElementById(STYLE_ID)
    if (style) style.remove()

    // 移除代码复制事件监听
    if (this.codeCopyHandler) {
      document.removeEventListener("click", this.codeCopyHandler, true)
      this.codeCopyHandler = null
    }
  }
}
