import { DOMToolkit } from "~utils/dom-toolkit"

/** Ophel 自身 UI 的宿主节点（Shadow Host 与挂在 body 的扩展元素） */
export const OPHEL_UI_HOST_SELECTOR =
  "plasmo-csui, #ophel-userscript-root, #ophel-binding-issue-notice, #ophel-extension-update-fallback, #gh-zen-mode-exit-host"

/** Ophel 面板所在 Shadow Host（精确查找，避免遍历整页 Shadow DOM） */
export const OPHEL_PANEL_SHADOW_HOST_SELECTOR = "plasmo-csui, #ophel-userscript-root"

/** Ophel 注入到宿主页内容区的辅助节点（不会改变页面主布局安全区） */
export const OPHEL_INJECTED_CONTENT_SELECTOR =
  ".gh-inline-bookmark, .gh-table-copy-btn, .gh-user-query-markdown, .gh-quick-quote-chip-row, .gh-assistant-mermaid"

export interface SafeQueryOptions {
  shadow?: boolean
}

type SelectorProbe = Pick<Element, "matches">

// 按 Document 实例隔离预编译缓存，避免测试或多文档切换时跨文档串缓存
let documentCompileCache = new WeakMap<Document, Map<string, string>>()

/**
 * 仅按顶层逗号拆分选择器，保留括号（如 :is() / :has()）、方括号与引号内部逗号及转义字符。
 * 对括号失配做下限保护（depth = Math.max(0, depth - 1)），避免负深度吞掉后续合法逗号。
 */
export function splitTopLevelSelectors(selector: string): string[] {
  if (!selector) return []

  const branches: string[] = []
  let start = 0
  let depth = 0
  let quote = ""
  let escaped = false

  for (let index = 0; index < selector.length; index++) {
    const char = selector[index]
    if (escaped) {
      escaped = false
      continue
    }
    if (char === "\\") {
      escaped = true
      continue
    }
    if (quote) {
      if (char === quote) quote = ""
      continue
    }
    if (char === '"' || char === "'") {
      quote = char
      continue
    }
    if (char === "(" || char === "[") {
      depth++
    } else if (char === ")" || char === "]") {
      depth = Math.max(0, depth - 1)
    } else if (char === "," && depth === 0) {
      const branch = selector.slice(start, index).trim()
      if (branch) branches.push(branch)
      start = index + 1
    }
  }

  const tail = selector.slice(start).trim()
  if (tail) branches.push(tail)
  return branches
}

/**
 * 拦截在引号之外出现的跨 Shadow DOM 废弃组合器/伪元素（如 >>>、/deep/、::shadow、::part()），
 * 防止在 Mock 环境或部分实现下透传后导致整串选择器失效或行为异常。
 */
function hasUnsupportedShadowSyntax(branch: string): boolean {
  let quote = ""
  let escaped = false
  let depth = 0
  let unquoted = ""

  for (let i = 0; i < branch.length; i++) {
    const char = branch[i]
    if (escaped) {
      escaped = false
      continue
    }
    if (char === "\\") {
      escaped = true
      continue
    }
    if (quote) {
      if (char === quote) quote = ""
      continue
    }
    if (char === '"' || char === "'") {
      quote = char
      continue
    }
    if (char === "[") depth++
    else if (char === "]") depth = Math.max(0, depth - 1)
    if (depth === 0) {
      unquoted += char
    }
  }

  return />>>|\/deep\/|::shadow\b|::part\s*\(/i.test(unquoted)
}

function resolveTargetDocument(
  node: Document | ShadowRoot | Element | null | undefined,
): Document | null {
  if (!node) return null
  if (typeof Document !== "undefined" && node instanceof Document) {
    return node
  }
  if ("nodeType" in node && node.nodeType === 9 && "createElement" in node) {
    return node as Document
  }
  return node.ownerDocument ?? null
}

function getDefaultProbe(doc: Document | undefined): SelectorProbe | null {
  if (!doc || typeof doc.createElement !== "function") return null
  return doc.createElement("div")
}

function compileWithProbe(inputs: string[], probe: SelectorProbe | null): string {
  const valid = new Set<string>()

  for (const raw of inputs) {
    if (!raw?.trim()) continue
    for (const branch of splitTopLevelSelectors(raw)) {
      if (hasUnsupportedShadowSyntax(branch)) continue
      if (probe) {
        try {
          probe.matches(branch)
        } catch {
          continue
        }
      }
      valid.add(branch)
    }
  }

  return Array.from(valid).join(", ")
}

/**
 * 预编译并过滤选择器列表，剔除不被当前环境支持的单条分支，防止单分支语法错误连坐整句。
 */
export function compileSupportedSelector(
  selectors: string | Array<string | undefined | null>,
  probe?: SelectorProbe | null,
  targetDocument?: Document | null,
): string {
  const rawList = Array.isArray(selectors) ? selectors : [selectors]
  const inputs: string[] = []
  for (const item of rawList) {
    if (item && item.trim()) {
      inputs.push(item.trim())
    }
  }
  if (inputs.length === 0) return ""

  // 若显式传入自定义 probe（含 null），不走默认 Document 缓存，确保测试探针隔离
  if (probe !== undefined) {
    return compileWithProbe(inputs, probe)
  }

  const currentDoc = targetDocument ?? (typeof document !== "undefined" ? document : undefined)
  if (!currentDoc) {
    return compileWithProbe(inputs, null)
  }

  const cacheKey = inputs.join("\u0000")
  let docCache = documentCompileCache.get(currentDoc)
  if (!docCache) {
    docCache = new Map<string, string>()
    documentCompileCache.set(currentDoc, docCache)
  } else {
    const cached = docCache.get(cacheKey)
    if (cached !== undefined) return cached
  }

  const compiled = compileWithProbe(inputs, getDefaultProbe(currentDoc))
  docCache.set(cacheKey, compiled)
  return compiled
}

/**
 * 清空测试环境下的选择器编译缓存
 */
export function clearSelectorCompileCacheForTest(): void {
  documentCompileCache = new WeakMap<Document, Map<string, string>>()
}

export function safeMatches(element: Element | null | undefined, selector: string): boolean {
  if (!element || !selector?.trim() || typeof element.matches !== "function") return false
  const compiled = compileSupportedSelector(selector, undefined, resolveTargetDocument(element))
  if (!compiled) return false

  try {
    return element.matches(compiled)
  } catch {
    for (const branch of splitTopLevelSelectors(compiled)) {
      try {
        if (element.matches(branch)) return true
      } catch {
        // 忽略单分支异常
      }
    }
    return false
  }
}

export function safeClosest(element: Element | null | undefined, selector: string): Element | null {
  if (!element || !selector?.trim() || typeof element.closest !== "function") return null
  const compiled = compileSupportedSelector(selector, undefined, resolveTargetDocument(element))
  if (!compiled) return null

  try {
    return element.closest(compiled)
  } catch {
    for (const branch of splitTopLevelSelectors(compiled)) {
      try {
        const found = element.closest(branch)
        if (found) return found
      } catch {
        // 忽略单分支异常
      }
    }
    return null
  }
}

export function safeQuerySelector(
  root: Document | ShadowRoot | Element | null | undefined,
  selector: string,
  options?: SafeQueryOptions,
): HTMLElement | null {
  if (!root || !selector?.trim()) return null
  const compiled = compileSupportedSelector(selector, undefined, resolveTargetDocument(root))
  if (!compiled) return null

  if (options?.shadow) {
    try {
      const found = DOMToolkit.query(compiled, { parent: root, shadow: true })
      if (found instanceof HTMLElement) return found
      if (found) {
        const allFound = DOMToolkit.query(compiled, {
          parent: root,
          all: true,
          shadow: true,
        }) as Element[] | null
        const htmlEl = allFound?.find((el): el is HTMLElement => el instanceof HTMLElement)
        return htmlEl ?? null
      }
      return null
    } catch {
      return null
    }
  }

  try {
    const found = root.querySelector(compiled)
    return found instanceof HTMLElement ? found : null
  } catch {
    return null
  }
}

export function safeQuerySelectorAll(
  root: Document | ShadowRoot | Element | null | undefined,
  selector: string,
  options?: SafeQueryOptions,
): HTMLElement[] {
  if (!root || !selector?.trim()) return []
  const compiled = compileSupportedSelector(selector, undefined, resolveTargetDocument(root))
  if (!compiled) return []

  if (options?.shadow) {
    try {
      const results = DOMToolkit.query(compiled, {
        parent: root,
        all: true,
        shadow: true,
      }) as Element[] | null
      return (results || []).filter((el): el is HTMLElement => el instanceof HTMLElement)
    } catch {
      return []
    }
  }

  try {
    return Array.from(root.querySelectorAll(compiled)).filter(
      (el): el is HTMLElement => el instanceof HTMLElement,
    )
  } catch {
    return []
  }
}
