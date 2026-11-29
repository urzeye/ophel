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
const MATH_STYLE_ID = "gh-user-query-markdown-math-style"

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
  private trackedShadowRoots = new Set<ShadowRoot>()
  private shadowRootStates = new WeakMap<
    ShadowRoot,
    { mathApplied: boolean; listenerAttached: boolean }
  >()
  private readonly boundShadowCodeCopyHandler = (e: Event) => this.handleCodeCopy(e)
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
   * 按需注入样式到 document.head（基础排版样式与 KaTeX 公式样式拆分为正交 <style> 节点）
   */
  private ensureGlobalStyles(includeMath: boolean) {
    let baseStyle = document.getElementById(STYLE_ID)
    if (!baseStyle) {
      baseStyle = document.createElement("style")
      baseStyle.id = STYLE_ID
      baseStyle.textContent = this.getBaseStyleText()
      document.head.appendChild(baseStyle)
    }

    if (!includeMath) return

    const existingMathStyle = document.getElementById(MATH_STYLE_ID)
    if (this.globalStyleHasMath && existingMathStyle) {
      return
    }

    if (this.mathStylesText !== null) {
      const mathStyle = existingMathStyle || document.createElement("style")
      if (!existingMathStyle) {
        mathStyle.id = MATH_STYLE_ID
        document.head.appendChild(mathStyle)
      }
      if (mathStyle.textContent !== this.mathStylesText) {
        mathStyle.textContent = this.mathStylesText
      }
      this.globalStyleHasMath = true
      return
    }

    void this.loadMathStyles().then((mathCss) => {
      if (this.destroyed || !this.enabled || !mathCss) return
      let mathStyle = document.getElementById(MATH_STYLE_ID)
      if (!mathStyle) {
        mathStyle = document.createElement("style")
        mathStyle.id = MATH_STYLE_ID
        document.head.appendChild(mathStyle)
      }
      if (mathStyle.textContent !== mathCss) {
        mathStyle.textContent = mathCss
      }
      this.globalStyleHasMath = true
    })
  }

  /**
   * 注入样式到 Shadow DOM（用于 Gemini Enterprise 等 Shadow DOM 站点）
   */
  private ensureShadowRootStyles(shadowRoot: ShadowRoot, includeMath: boolean) {
    this.trackedShadowRoots.add(shadowRoot)
    let state = this.shadowRootStates.get(shadowRoot) || {
      mathApplied: false,
      listenerAttached: false,
    }

    let baseStyle = shadowRoot.querySelector(`#${STYLE_ID}`) as HTMLStyleElement | null
    if (!baseStyle) {
      baseStyle = document.createElement("style")
      baseStyle.id = STYLE_ID
      baseStyle.textContent = this.getBaseStyleText()
      shadowRoot.prepend(baseStyle)
    }

    // Shadow DOM 内的事件监听（使用具名引用以便 destroy() 精确解绑）
    if (!state.listenerAttached) {
      shadowRoot.addEventListener("click", this.boundShadowCodeCopyHandler)
      state = {
        ...state,
        listenerAttached: true,
      }
    }

    if (!includeMath) {
      this.shadowRootStates.set(shadowRoot, state)
      return
    }

    const existingMathStyle = shadowRoot.querySelector(
      `#${MATH_STYLE_ID}`,
    ) as HTMLStyleElement | null
    if (state.mathApplied && existingMathStyle) {
      this.shadowRootStates.set(shadowRoot, state)
      return
    }

    if (this.mathStylesText !== null) {
      const mathStyle = existingMathStyle || document.createElement("style")
      if (!existingMathStyle) {
        mathStyle.id = MATH_STYLE_ID
        if (baseStyle.parentNode === shadowRoot) {
          baseStyle.after(mathStyle)
        } else {
          shadowRoot.prepend(mathStyle)
        }
      }
      if (mathStyle.textContent !== this.mathStylesText) {
        mathStyle.textContent = this.mathStylesText
      }
      this.shadowRootStates.set(shadowRoot, { ...state, mathApplied: true })
      return
    }

    this.shadowRootStates.set(shadowRoot, { ...state, mathApplied: false })

    void this.loadMathStyles().then((mathCss) => {
      if (this.destroyed || !this.enabled || !mathCss) return
      if (shadowRoot.host && shadowRoot.host.isConnected === false) return

      let latestBaseStyle = shadowRoot.querySelector(`#${STYLE_ID}`) as HTMLStyleElement | null
      if (!latestBaseStyle) {
        latestBaseStyle = document.createElement("style")
        latestBaseStyle.id = STYLE_ID
        latestBaseStyle.textContent = this.getBaseStyleText()
        shadowRoot.prepend(latestBaseStyle)
      }

      let mathStyle = shadowRoot.querySelector(`#${MATH_STYLE_ID}`) as HTMLStyleElement | null
      if (!mathStyle) {
        mathStyle = document.createElement("style")
        mathStyle.id = MATH_STYLE_ID
        if (latestBaseStyle.parentNode === shadowRoot) {
          latestBaseStyle.after(mathStyle)
        } else {
          shadowRoot.prepend(mathStyle)
        }
      }
      if (mathStyle.textContent !== mathCss) {
        mathStyle.textContent = mathCss
      }
      const latestState = this.shadowRootStates.get(shadowRoot)
      this.shadowRootStates.set(shadowRoot, {
        mathApplied: true,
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

    // 清理已从页面断连的宿主 ShadowRoot，避免 SPA 长对话积累过期引用
    for (const shadowRoot of this.trackedShadowRoots) {
      if (!shadowRoot.host || shadowRoot.host.isConnected === false) {
        shadowRoot.removeEventListener("click", this.boundShadowCodeCopyHandler)
        this.trackedShadowRoots.delete(shadowRoot)
        this.shadowRootStates.delete(shadowRoot)
      }
    }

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
    // 兼容 contentRoot === element 回退路径：部分适配器通过 contentRoot.after(rendered)
    // 将 .gh-user-query-markdown 插为紧邻兄弟节点而非子孙节点
    const nextSibling = element.nextElementSibling
    if (
      nextSibling?.classList?.contains("gh-user-query-markdown") &&
      !lightContainers.includes(nextSibling)
    ) {
      lightContainers.push(nextSibling)
    }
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
      // 拼接全部内容节点数量、子元素数与文本，感知多节点与段落拆合变化
      const contentNodes = shadowRoot.querySelectorAll(
        ".markdown-document, .gh-user-query-markdown",
      )
      if (contentNodes.length === 0) return null
      const parts: string[] = [String(contentNodes.length)]
      for (const node of contentNodes) {
        parts.push(`${node.childElementCount}:${node.textContent || ""}`)
      }
      return parts.join("|")
    }
    const text = element.textContent || ""
    if (!text.trim()) return ""
    // 附带首子元素与语义结构节点数，穿透单层 wrapper 感知 <p>/<code>/<pre> 原地升级且文本不变的场景
    const firstChild = element.firstElementChild
    const structuralCount = element.querySelectorAll(
      "p, pre, code, blockquote, ul, ol, h1, h2, h3, h4, h5, h6, .gh-user-query-markdown",
    ).length
    return `${element.childElementCount}:${firstChild?.tagName ?? ""}:${firstChild?.childElementCount ?? 0}:${structuralCount}:${text}`
  }

  private applyRenderedEnhancements(
    containers: Element[],
    activeShadowRoot: ShadowRoot | null,
    usesShadowDOM: boolean,
    needsMath: boolean,
    needsCodeCopy: boolean,
  ) {
    if (usesShadowDOM) {
      const targetShadowRoots = new Set<ShadowRoot>()
      let hasLightDomContainer = false
      for (const container of containers) {
        const root = container.getRootNode()
        if (typeof ShadowRoot !== "undefined" && root instanceof ShadowRoot) {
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
  }

  private hasMissingRenderedStyles(containers: Element[], usesShadowDOM: boolean): boolean {
    for (const container of containers) {
      const needsMath = container.querySelector(".katex") !== null
      const root = container.getRootNode()

      if (usesShadowDOM && typeof ShadowRoot !== "undefined" && root instanceof ShadowRoot) {
        if (!root.querySelector(`#${STYLE_ID}`)) {
          return true
        }
        if (needsMath) {
          const state = this.shadowRootStates.get(root)
          if (!state?.mathApplied || !root.querySelector(`#${MATH_STYLE_ID}`)) {
            return true
          }
        }
        continue
      }

      if (!document.getElementById(STYLE_ID)) {
        return true
      }
      if (needsMath && (!this.globalStyleHasMath || !document.getElementById(MATH_STYLE_ID))) {
        return true
      }
    }
    return false
  }

  private processQueryElement(element: Element) {
    // 防止紧邻兄弟渲染容器（继承原始 className）被宽泛 userQuerySelector 再次命中造成套娃渲染
    if (
      element.classList?.contains("gh-user-query-markdown") ||
      element.closest?.(".gh-user-query-markdown")
    ) {
      return
    }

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
    // 若已渲染容器所需的 <style>（基础或 KaTeX）被外部删除，不得短路，直接自愈补回；
    // Shadow DOM 站点若尚未匹配到已知内容节点（quickText === null）则不短路，继续交由适配器提取。
    const quickText = this.getQuickTextSnapshot(element, shadowRoot)
    if (quickText !== null) {
      if (!quickText.trim()) return
      if (this.checkedTextSnapshots.get(element) === quickText) {
        const renderedContainers = this.findRenderedContainers(element, shadowRoot)
        if (
          renderedContainers.length > 0 &&
          this.hasMissingRenderedStyles(renderedContainers, usesShadowDOM)
        ) {
          const needsMath = renderedContainers.some(
            (container) => container.querySelector(".katex") !== null,
          )
          const needsCodeCopy = renderedContainers.some(
            (container) => container.querySelector(".gh-code-copy-btn") !== null,
          )
          this.applyRenderedEnhancements(
            renderedContainers,
            shadowRoot,
            usesShadowDOM,
            needsMath,
            needsCodeCopy,
          )
        }
        return
      }
    }

    // 1. 优先尝试增量原地增强扩展点（如 Claude 保留已渲染结构、仅升级新增/未增强 <p>）
    const enhanceResult = this.adapter.enhanceUserQueryElement?.(element) ?? null
    if (enhanceResult !== null) {
      const activeShadowRoot = usesShadowDOM
        ? shadowRoot || this.findMarkdownShadowRoot(element)
        : null
      const containers = this.findRenderedContainers(element, activeShadowRoot)
      if (!enhanceResult.enhanced && containers.length === 0) {
        if (quickText !== null) {
          this.checkedTextSnapshots.set(element, quickText)
        }
        return
      }

      const needsMath =
        Boolean(enhanceResult.needsMath) ||
        containers.some((container) => container.querySelector(".katex") !== null)
      const needsCodeCopy =
        Boolean(enhanceResult.needsCodeCopy) ||
        containers.some((container) => container.querySelector(".gh-code-copy-btn") !== null)

      this.applyRenderedEnhancements(
        containers,
        activeShadowRoot,
        usesShadowDOM,
        needsMath,
        needsCodeCopy,
      )
      const nextSnapshot = this.getQuickTextSnapshot(element, activeShadowRoot)
      if (nextSnapshot !== null) {
        this.checkedTextSnapshots.set(element, nextSnapshot)
      }
      return
    }

    // 2. 标准管线：使用适配器提取原始 Markdown 文本
    const rawMarkdown = this.adapter.extractUserQueryMarkdown(element)
    if (!rawMarkdown) return

    // 检测是否像 Markdown；普通文本同样记录快照，避免 2s 轮询反复重提与跑正则
    if (!looksLikeMarkdown(rawMarkdown)) {
      if (quickText !== null) {
        this.checkedTextSnapshots.set(element, quickText)
      }
      return
    }

    // 避免对相同文本重复渲染；但若之前因 stop() 中断了异步 KaTeX 样式加载，补检一次样式完备性
    const processedMarkdown = this.processedElements.get(element)
    if (processedMarkdown === rawMarkdown) {
      const activeShadowRoot = usesShadowDOM
        ? shadowRoot || this.findMarkdownShadowRoot(element)
        : null
      const containers = this.findRenderedContainers(element, activeShadowRoot)
      if (containers.length > 0) {
        const needsMath = containers.some((container) => container.querySelector(".katex") !== null)
        const needsCodeCopy = containers.some(
          (container) => container.querySelector(".gh-code-copy-btn") !== null,
        )
        this.applyRenderedEnhancements(
          containers,
          activeShadowRoot,
          usesShadowDOM,
          needsMath,
          needsCodeCopy,
        )
      }
      if (quickText !== null) {
        this.checkedTextSnapshots.set(element, quickText)
      }
      return
    }

    // 3. 渲染成 HTML 并替换内容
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

    this.applyRenderedEnhancements(
      containers,
      activeShadowRoot,
      usesShadowDOM,
      needsMath,
      needsCodeCopy,
    )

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
    // 清理快照缓存（保留 processedElements）：重开后可跳过重复 renderMarkdown，但会重新核查样式与 KaTeX 完备性
    this.checkedTextSnapshots = new WeakMap()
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
    this.globalStyleHasMath = false
    this.mathStylesPromise = null

    // 移除全局样式（基础样式 + KaTeX 公式样式）
    document.getElementById(STYLE_ID)?.remove()
    document.getElementById(MATH_STYLE_ID)?.remove()

    // 彻底移除各 ShadowRoot 中注入的基础/KaTeX <style> 与具名点击监听器
    for (const shadowRoot of this.trackedShadowRoots) {
      shadowRoot.querySelector(`#${STYLE_ID}`)?.remove()
      shadowRoot.querySelector(`#${MATH_STYLE_ID}`)?.remove()
      shadowRoot.removeEventListener("click", this.boundShadowCodeCopyHandler)
    }
    this.trackedShadowRoots.clear()
    this.shadowRootStates = new WeakMap()

    // 移除代码复制事件监听
    if (this.codeCopyHandler) {
      document.removeEventListener("click", this.codeCopyHandler, true)
      this.codeCopyHandler = null
    }
  }
}
