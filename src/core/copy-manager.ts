import type { FormulaCopySource, SiteAdapter } from "~adapters/base"
import { platform } from "~platform"
import { DOMToolkit } from "~utils/dom-toolkit"
import { t } from "~utils/i18n"
import { createCopyIcon, showCopySuccess } from "~utils/icons"
import type { Settings } from "~utils/storage"
import { showToast } from "~utils/toast"

// 表格扫描间隔（毫秒）
const TABLE_RESCAN_INTERVAL = 1000
const TABLE_COPY_PROCESSED_ATTR = "ghTableCopy"
const TABLE_COPY_EDITABLE_HOST_CLASSES = [
  ".ProseMirror",
  ".ql-editor",
  ".cm-editor",
  ".monaco-editor",
]
const TABLE_COPY_EXTENSION_PREVIEW_SELECTOR = ".gh-user-query-markdown, .gh-markdown-preview"

type FormulaCopyPayload = {
  latex?: string
  mathml?: string
  isBlock: boolean
}

/**
 * 复制功能管理器
 * 负责公式双击复制和表格 Markdown 复制
 */
export class CopyManager {
  private settings: Settings["content"]
  private siteAdapter: SiteAdapter | null = null
  private formulaCopyInitialized = false
  private tableCopyInitialized = false
  private formulaDblClickHandler: ((e: MouseEvent) => void) | null = null
  private stopTableWatch: (() => void) | null = null
  private rescanTimer: ReturnType<typeof setInterval> | null = null

  private static readonly FORMULA_HOST_SELECTOR = [
    ".math-block",
    ".math-inline",
    ".katex",
    ".katex-display",
    "math",
    "[data-math]",
    "[data-math-source]",
    "[data-custom-copy-text]",
    'annotation[encoding="application/x-tex"]',
  ].join(", ")

  constructor(settings: Settings["content"], siteAdapter?: SiteAdapter) {
    this.settings = settings
    this.siteAdapter = siteAdapter || null
  }

  updateSettings(settings: Settings["content"]) {
    // 动态启用/禁用公式复制
    if (settings.formulaCopy !== this.settings.formulaCopy) {
      if (settings.formulaCopy) {
        // 先临时赋值以便 init 读取
        this.settings = settings
        this.initFormulaCopy()
      } else {
        this.destroyFormulaCopy()
      }
    }

    // 动态启用/禁用表格复制
    if (settings.tableCopy !== this.settings.tableCopy) {
      if (settings.tableCopy) {
        // 先临时赋值以便 init 读取
        this.settings = settings
        this.initTableCopy()
      } else {
        this.destroyTableCopy()
      }
    }

    // 更新设置
    this.settings = settings
  }

  // ==================== Formula Copy ====================

  /**
   * 初始化公式双击复制功能
   * 禁用公式文字选择，双击复制 LaTeX 源码
   * 支持 Gemini (.math-block/.math-inline) 和 ChatGPT (.katex)
   */
  initFormulaCopy() {
    if (this.formulaCopyInitialized) return
    this.formulaCopyInitialized = true
    const formulaCopySupported = this.siteAdapter?.supportsFormulaCopy() !== false

    // 注入 CSS（同时支持 Gemini 和 ChatGPT 的公式选择器）
    const styleId = "gh-formula-copy-style"
    if (formulaCopySupported && !document.getElementById(styleId)) {
      const style = document.createElement("style")
      style.id = styleId
      style.textContent = `
        .math-block, .math-inline, .katex {
            user-select: none !important;
            cursor: pointer !important;
        }
        .math-block:hover, .math-inline:hover, .katex:hover {
            outline: none !important;
            box-shadow: inset 0 0 0 2px #4285f4;
            border-radius: 4px;
        }
        .math-block:hover .katex,
        .math-inline:hover .katex {
            outline: none !important;
            box-shadow: none !important;
        }
      `
      document.head.appendChild(style)
    }

    // 双击事件委托处理
    this.formulaDblClickHandler = (e: MouseEvent) => {
      const target =
        e.target instanceof Element
          ? e.target
          : e.target instanceof Node
            ? e.target.parentElement
            : null
      if (!target) return

      try {
        const formulaHost = target.closest(CopyManager.FORMULA_HOST_SELECTOR)
        if (!formulaHost) return

        if (!formulaCopySupported) {
          showToast(t("formulaFormatUnsupported"))
          e.preventDefault()
          e.stopPropagation()
          return
        }

        const payload = this.extractFormulaCopyPayload(target, formulaHost)
        if (payload?.latex || payload?.mathml) {
          this.copyFormula(payload)
          e.preventDefault()
          e.stopPropagation()
          return
        }

        // 命中了公式节点，但页面本身没有提供可提取或可转换的公式源码
        showToast(t("formulaSourceUnavailable"))
        e.preventDefault()
        e.stopPropagation()
      } catch (err) {
        console.error("[FormulaCopy] Unexpected error:", err)
        showToast(t("copyFailed"))
      }
    }

    document.addEventListener("dblclick", this.formulaDblClickHandler, true)
  }

  private extractFormulaCopyPayload(
    target: Element,
    formulaHost: Element,
  ): FormulaCopyPayload | null {
    const adapterSource = this.siteAdapter?.extractFormulaCopySource(target, formulaHost)
    const normalizedAdapterSource = this.normalizeFormulaCopySource(adapterSource)
    if (normalizedAdapterSource) return normalizedAdapterSource

    // 优先匹配 Gemini/Doubao/Ophel 渲染预览这类直接携带源码的节点
    const structuredMathEl = formulaHost.closest(
      ".math-block, .math-inline, [data-math], [data-math-source], [data-custom-copy-text]",
    ) as HTMLElement | null
    if (structuredMathEl) {
      // ChatGPT 新版公式：<span role="math" data-math-source="E = mc^2" data-client-katex-layout>
      // KaTeX 0.16 不再输出 <math>/<annotation>，源码直接从 data-math-source 读取。
      const latex = this.unwrapMathDelimiters(
        structuredMathEl.getAttribute("data-math") ||
          structuredMathEl.getAttribute("data-math-source") ||
          structuredMathEl.getAttribute("data-custom-copy-text") ||
          structuredMathEl.getAttribute("copy-text") ||
          "",
      )
      const mathml = this.serializeMathElement(structuredMathEl.querySelector("math"))

      if (latex || mathml) {
        return {
          latex,
          mathml,
          isBlock:
            structuredMathEl.classList.contains("math-block") ||
            structuredMathEl.matches(".math-block") ||
            this.isBlockMathElement(structuredMathEl) ||
            Boolean(structuredMathEl.querySelector(".katex-display")),
        }
      }
    }

    // 匹配 KaTeX / MathML 格式，兼容 annotation 本身被双击命中的情况
    const katexEl =
      formulaHost.closest(".katex, .katex-display") || target.closest(".katex, .katex-display")
    const mathEl =
      formulaHost.closest("math") ||
      target.closest("math") ||
      katexEl?.querySelector("math") ||
      null
    const annotation = formulaHost.matches('annotation[encoding="application/x-tex"]')
      ? formulaHost
      : katexEl?.querySelector('annotation[encoding="application/x-tex"]') ||
        mathEl?.querySelector('annotation[encoding="application/x-tex"]') ||
        null

    const latex = this.unwrapMathDelimiters(annotation?.textContent || "")
    const mathml = this.serializeMathElement(mathEl)

    if (!latex && !mathml) return null

    return {
      latex,
      mathml,
      isBlock: !!katexEl?.closest(".katex-display") || this.isBlockMathElement(mathEl),
    }
  }

  private normalizeFormulaCopySource(source: FormulaCopySource | null): FormulaCopyPayload | null {
    if (!source) return null

    const latex = this.unwrapMathDelimiters(source.latex || "")
    const mathml = source.mathml?.trim() || ""
    if (!latex && !mathml) return null

    return {
      latex,
      mathml,
      isBlock: source.isBlock ?? this.isBlockMathml(mathml),
    }
  }

  private isBlockMathElement(element: Element | null): boolean {
    if (!element) return false
    return element.getAttribute("display") === "block"
  }

  private isBlockMathml(mathml: string): boolean {
    return /\sdisplay=(["'])block\1/i.test(mathml)
  }

  private serializeMathElement(element: Element | null): string {
    if (!element) return ""

    try {
      return new XMLSerializer().serializeToString(element).trim()
    } catch (err) {
      console.warn("[FormulaCopy] Failed to serialize MathML:", err)
      return element instanceof HTMLElement ? element.outerHTML.trim() : ""
    }
  }

  private unwrapMathDelimiters(latex: string): string {
    const trimmed = latex.trim()
    if (!trimmed) return ""

    const delimiterPairs: Array<[string, string]> = [
      ["$$", "$$"],
      ["\\(", "\\)"],
      ["\\[", "\\]"],
      ["$", "$"],
    ]

    for (const [open, close] of delimiterPairs) {
      if (
        trimmed.startsWith(open) &&
        trimmed.endsWith(close) &&
        trimmed.length > open.length + close.length
      ) {
        return trimmed.slice(open.length, trimmed.length - close.length).trim()
      }
    }

    return trimmed
  }

  /**
   * 复制 LaTeX 公式
   */
  private copyFormula(payload: FormulaCopyPayload) {
    const format = this.settings.formulaCopyFormat === "mathml" ? "mathml" : "latex"

    if (format === "latex") {
      if (!payload.latex) {
        showToast(t("formulaSourceUnavailable"))
        return
      }

      this.copyLatex(payload.latex, payload.isBlock)
      return
    }

    const mathml = payload.mathml || this.renderLatexToMathml(payload.latex || "", payload.isBlock)
    if (!mathml) {
      showToast(t("formulaFormatUnsupported"))
      return
    }

    this.copyText(mathml)
  }

  private copyLatex(latex: string, isBlock: boolean) {
    const normalizedLatex = latex.replace(/\r\n?/g, "\n").trim()
    let copyText = normalizedLatex
    if (this.settings.formulaDelimiter) {
      const shouldUseMultilineDelimiters =
        isBlock &&
        (normalizedLatex.includes("\n") || /(^|[^\\])\\\\($|[^\\])/.test(normalizedLatex))

      copyText = isBlock
        ? shouldUseMultilineDelimiters
          ? `$$\n${normalizedLatex}\n$$`
          : `$$${normalizedLatex}$$`
        : `$${normalizedLatex}$`
    }

    this.copyText(copyText)
  }

  private renderLatexToMathml(latex: string, isBlock: boolean): string {
    const normalizedLatex = latex.replace(/\r\n?/g, "\n").trim()
    if (!normalizedLatex) return ""

    try {
      const html = platform.math.renderKatexToString(normalizedLatex, { displayMode: isBlock })
      const template = document.createElement("template")
      template.innerHTML = html
      return this.serializeMathElement(template.content.querySelector("math"))
    } catch (err) {
      console.warn("[FormulaCopy] Failed to convert LaTeX to MathML:", err)
      return ""
    }
  }

  private copyText(text: string) {
    if (!navigator.clipboard?.writeText) {
      showToast(t("copyFailed"))
      return
    }

    navigator.clipboard
      .writeText(text)
      .then(() => showToast(t("formulaCopied")))
      .catch((err) => {
        console.error("[FormulaCopy] Copy failed:", err)
        showToast(t("copyFailed"))
      })
  }

  /**
   * 销毁公式双击复制功能
   */
  destroyFormulaCopy() {
    this.formulaCopyInitialized = false

    const style = document.getElementById("gh-formula-copy-style")
    if (style) style.remove()

    if (this.formulaDblClickHandler) {
      document.removeEventListener("dblclick", this.formulaDblClickHandler, true)
      this.formulaDblClickHandler = null
    }
  }

  // ==================== Table Copy ====================

  /**
   * 初始化表格 Markdown 复制功能
   */
  initTableCopy() {
    if (this.tableCopyInitialized) return
    this.tableCopyInitialized = true

    // 注入 CSS 到主文档
    const styleId = "gh-table-copy-style"
    const css = `
        .gh-table-copy-btn {
            position: absolute;
            top: 4px;
            right: 4px;
            width: 28px;
            height: 28px;
            border: none;
            border-radius: 6px;
            background: rgba(255,255,255,0.9);
            color: #374151;
            cursor: pointer;
            font-size: 14px;
            display: flex;
            align-items: center;
            justify-content: center;
            opacity: 0.7;
            transition: opacity 0.2s, background 0.2s;
            z-index: 10;
            box-shadow: 0 1px 3px rgba(0,0,0,0.1);
        }
        .gh-table-container:hover .gh-table-copy-btn,
        table-block:hover .gh-table-copy-btn,
        ucs-markdown-table:hover .gh-table-copy-btn {
            opacity: 1;
        }
        .gh-table-copy-btn:hover {
            background: #4285f4;
            color: white;
        }
    `
    if (!document.getElementById(styleId)) {
      const style = document.createElement("style")
      style.id = styleId
      style.textContent = css
      document.head.appendChild(style)
    }

    const usesShadowDOM = this.siteAdapter?.usesShadowDOM() ?? false

    if (usesShadowDOM) {
      // Shadow DOM 站点：使用定时扫描
      // 因为 DOMToolkit.each 的 MutationObserver 无法检测 Shadow DOM 内部的变化
      this.startRescanTimer()
    } else {
      // 普通站点：使用 DOMToolkit.each 持续监听
      this.stopTableWatch = DOMToolkit.each("table", (table) => {
        this.injectTableButton(table as HTMLTableElement)
      })
    }
  }

  /**
   * 启动定时扫描（用于 Shadow DOM 站点）
   */
  private startRescanTimer() {
    // 先做一次初始扫描
    this.rescanTables()

    // 启动定时器
    this.rescanTimer = setInterval(() => {
      this.rescanTables()
    }, TABLE_RESCAN_INTERVAL)
  }

  /**
   * 扫描页面上的表格元素
   */
  private rescanTables() {
    // 页面不可见时暂停扫描
    if (document.hidden) return

    const tables = DOMToolkit.query("table", { all: true, shadow: true }) as Element[]
    for (const table of tables) {
      this.injectTableButton(table as HTMLTableElement)
    }
  }

  private injectTableButton(table: HTMLTableElement) {
    if (table.dataset[TABLE_COPY_PROCESSED_ATTR]) return

    // 检查是否在用户提问或提示词预览区域
    const isInMarkdownPreview = !!table.closest(TABLE_COPY_EXTENSION_PREVIEW_SELECTOR)
    if (!isInMarkdownPreview && this.isTableInsideEditableHost(table)) return

    try {
      const target = isInMarkdownPreview ? null : this.siteAdapter?.getTableCopyTarget(table)
      // 仅对专用单表包装器（target / table-block / ucs-markdown-table）按容器判重并解析替换表，
      // 避免多张并列表格共用普通父容器时后续表格漏注按钮或复制错表。
      let container: HTMLElement
      let isDedicatedWrapper = false
      if (isInMarkdownPreview) {
        // Markdown 预览区域：直接用表格作为容器
        container = table
        table.style.position = "relative"
      } else if (target) {
        container = target.container
        isDedicatedWrapper = true
        if (container.querySelector(":scope > .gh-table-copy-btn")) {
          table.dataset[TABLE_COPY_PROCESSED_ATTR] = "true"
          return
        }
        container.classList.add("gh-table-container")
        container.style.position = "relative"
      } else {
        const dedicatedContainer = table.closest(
          "table-block, ucs-markdown-table",
        ) as HTMLElement | null
        if (dedicatedContainer) {
          container = dedicatedContainer
          isDedicatedWrapper = true
          if (container.querySelector(":scope > .gh-table-copy-btn")) {
            table.dataset[TABLE_COPY_PROCESSED_ATTR] = "true"
            return
          }
        } else {
          container = table.parentNode as HTMLElement
          if (!container) return
          container.classList.add("gh-table-container")
        }
        container.style.position = "relative"
      }

      const btn = document.createElement("button")
      btn.className = "gh-table-copy-btn"
      btn.appendChild(createCopyIcon({ size: 14, color: "#6b7280" }))
      btn.title = t("tableCopyLabel")

      // 检测是否在 Gemini Enterprise 容器中（有原生按钮），调整位置避免遮挡
      const tagName = container.tagName?.toLowerCase()
      const isGeminiEnterprise =
        tagName === "ucs-markdown-table" ||
        container.closest("ucs-markdown-table") ||
        container.classList.contains("gh-table-container")
      const rightOffset = isGeminiEnterprise ? "80px" : "4px"

      // 使用内联样式确保定位正确（CSS 可能无法穿透 Shadow DOM）
      Object.assign(btn.style, {
        position: "absolute",
        top: "4px",
        right: rightOffset,
        width: "28px",
        height: "28px",
        border: "none",
        borderRadius: "6px",
        background: "rgba(255,255,255,0.9)",
        color: "#374151",
        cursor: "pointer",
        fontSize: "14px",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        opacity: "0.6",
        transition: "opacity 0.2s, background 0.2s, transform 0.2s",
        zIndex: "10",
        boxShadow: "0 1px 3px rgba(0,0,0,0.1)",
        pointerEvents: "auto",
      })

      // hover 效果（因为 CSS :hover 无法穿透 Shadow DOM）
      btn.addEventListener("mouseenter", () => {
        btn.style.opacity = "1"
        btn.style.transform = "scale(1.1)"
      })
      btn.addEventListener("mouseleave", () => {
        btn.style.opacity = "0.6"
        btn.style.transform = "scale(1)"
      })

      btn.addEventListener("click", (e) => {
        e.preventDefault()
        e.stopPropagation()

        // 仅在专用单表包装器内流式替换 <table> 时解析当前已连接的最新表格，普通共享父容器保持绑定原表
        const activeTable =
          table.isConnected || !isDedicatedWrapper
            ? table
            : (container.querySelector("table") as HTMLTableElement | null) || table
        const activeTarget =
          activeTable === table
            ? target
            : isInMarkdownPreview
              ? null
              : this.siteAdapter?.getTableCopyTarget(activeTable)
        const markdown = this.tableToMarkdown(activeTable, activeTarget?.getRows())
        navigator.clipboard
          .writeText(markdown)
          .then(() => {
            showToast(t("tableCopied"))
            showCopySuccess(btn, { size: 14 })
          })
          .catch((err) => {
            console.error("[TableCopy] Copy failed:", err)
            showToast(t("copyFailed"))
          })
      })

      container.appendChild(btn)
      table.dataset[TABLE_COPY_PROCESSED_ATTR] = "true"
    } catch (err) {
      console.error("[TableCopy] Error injecting button:", err)
    }
  }

  private isTableInsideEditableHost(table: HTMLTableElement): boolean {
    let current: Node | null = table

    while (current) {
      if (current instanceof HTMLElement) {
        if (current.matches(TABLE_COPY_EXTENSION_PREVIEW_SELECTOR)) {
          return false
        }
        if (this.isEditableHost(current)) {
          return true
        }
      }

      current = DOMToolkit.getComposedParent(current)
    }

    return false
  }

  private isEditableHost(element: HTMLElement): boolean {
    if (element.isContentEditable) return true
    if (element.getAttribute("role") === "textbox") return true
    if (
      TABLE_COPY_EDITABLE_HOST_CLASSES.some((selector) => {
        try {
          return element.matches(selector)
        } catch {
          return false
        }
      })
    ) {
      return true
    }

    const contentEditable = element.getAttribute("contenteditable")
    return !!contentEditable && contentEditable.toLowerCase() !== "false"
  }

  /**
   * 表格转 Markdown
   */
  tableToMarkdown(
    table: HTMLTableElement,
    rows = Array.from(table.querySelectorAll("tr")),
  ): string {
    if (rows.length === 0) return ""

    const lines: string[] = []
    let headerProcessed = false

    const getCellContent = (cell: HTMLTableCellElement) => {
      // 如果启用了公式复制，尝试处理公式
      if (this.settings.formulaCopy) {
        const clone = cell.cloneNode(true) as HTMLElement
        const mathEls = clone.querySelectorAll(".math-block, .math-inline")
        mathEls.forEach((mathEl) => {
          const el = mathEl as HTMLElement
          const latex = el.getAttribute("data-math")
          if (latex) {
            const isBlock = el.classList.contains("math-block")
            let replacement
            if (this.settings.formulaDelimiter) {
              replacement = isBlock ? `$$${latex}$$` : `$${latex}$`
            } else {
              replacement = latex
            }
            el.replaceWith(document.createTextNode(replacement))
          }
        })
        return clone.innerText?.trim().replace(/\|/g, "\\|").replace(/\n/g, " ") || ""
      }
      return cell.innerText?.trim().replace(/\|/g, "\\|").replace(/\n/g, " ") || ""
    }

    rows.forEach((row, rowIndex) => {
      const cells = row.querySelectorAll("th, td")
      const cellTexts = Array.from(cells).map((cell) =>
        getCellContent(cell as HTMLTableCellElement),
      )
      lines.push("| " + cellTexts.join(" | ") + " |")

      if (!headerProcessed && (row.querySelector("th") || rowIndex === 0)) {
        const alignments = Array.from(cells).map((cell) => {
          if (cell.classList.contains("align-center")) return ":---:"
          if (cell.classList.contains("align-right")) return "---:"
          return "---"
        })
        lines.push("| " + alignments.join(" | ") + " |")
        headerProcessed = true
      }
    })

    return lines.join("\n")
  }

  /**
   * 销毁表格复制功能
   */
  destroyTableCopy() {
    this.tableCopyInitialized = false

    // 停止 DOMToolkit.each 监听
    if (this.stopTableWatch) {
      this.stopTableWatch()
      this.stopTableWatch = null
    }

    // 停止定时扫描
    if (this.rescanTimer) {
      clearInterval(this.rescanTimer)
      this.rescanTimer = null
    }

    const style = document.getElementById("gh-table-copy-style")
    if (style) style.remove()

    // 清理按钮和标记
    const shadow = this.siteAdapter?.usesShadowDOM() ?? false
    ;(
      DOMToolkit.query(".gh-table-copy-btn", {
        all: true,
        shadow,
      }) as Element[]
    )?.forEach((btn) => btn.remove())
    ;(
      DOMToolkit.query("[data-gh-table-copy]", {
        all: true,
        shadow,
      }) as Element[]
    )?.forEach((el) => {
      if (el instanceof HTMLElement) {
        el.removeAttribute("data-gh-table-copy")
      }
    })
    ;(
      DOMToolkit.query(".gh-table-container", {
        all: true,
        shadow,
      }) as Element[]
    )?.forEach((el) => {
      el.classList.remove("gh-table-container")
    })
  }

  /**
   * 停止所有功能
   */
  stop() {
    this.destroyFormulaCopy()
    this.destroyTableCopy()
  }
}
