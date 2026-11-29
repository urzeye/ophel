import type { WidthSelectorConfig } from "~adapters/base"

export const LAYOUT_STYLE_IDS = {
  PAGE_WIDTH: "gh-page-width-styles",
  PAGE_WIDTH_SHADOW: "gh-page-width-shadow",
  USER_QUERY_WIDTH: "gh-user-query-width-styles",
  USER_QUERY_WIDTH_SHADOW: "gh-user-query-width-shadow",
  ZEN_MODE: "gh-zen-mode-styles",
  ZEN_MODE_SHADOW: "gh-zen-mode-shadow",
  CLEAN_MODE: "gh-clean-mode-styles",
  CLEAN_MODE_SHADOW: "gh-clean-mode-shadow",
  PANEL_AVOIDANCE: "gh-panel-avoidance-styles",
  PANEL_AVOIDANCE_SHADOW: "gh-panel-avoidance-shadow",
  AUTO_HIDE_INPUT: "gh-auto-hide-input-styles",
} as const

/** 唯一优先级序：PAGE_WIDTH < USER_QUERY_WIDTH < ZEN_MODE < CLEAN_MODE < PANEL_AVOIDANCE < AUTO_HIDE_INPUT */
export const LIGHT_STYLE_PRIORITY_ORDER = [
  LAYOUT_STYLE_IDS.PAGE_WIDTH,
  LAYOUT_STYLE_IDS.USER_QUERY_WIDTH,
  LAYOUT_STYLE_IDS.ZEN_MODE,
  LAYOUT_STYLE_IDS.CLEAN_MODE,
  LAYOUT_STYLE_IDS.PANEL_AVOIDANCE,
  LAYOUT_STYLE_IDS.AUTO_HIDE_INPUT,
] as const

export const SHADOW_STYLE_PRIORITY_ORDER = [
  LAYOUT_STYLE_IDS.PAGE_WIDTH_SHADOW,
  LAYOUT_STYLE_IDS.USER_QUERY_WIDTH_SHADOW,
  LAYOUT_STYLE_IDS.ZEN_MODE_SHADOW,
  LAYOUT_STYLE_IDS.CLEAN_MODE_SHADOW,
  LAYOUT_STYLE_IDS.PANEL_AVOIDANCE_SHADOW,
] as const

function isDocumentRoot(root: Document | ShadowRoot): root is Document {
  if (typeof Document !== "undefined" && root instanceof Document) {
    return true
  }
  return "head" in root && !("host" in root)
}

function getStyleContainer(root: Document | ShadowRoot): HTMLElement | ShadowRoot | null {
  return isDocumentRoot(root) ? root.head : root
}

function getOwnerDocument(root: Document | ShadowRoot): Document | null {
  if (isDocumentRoot(root)) return root
  if (root.ownerDocument) return root.ownerDocument
  return typeof document !== "undefined" ? document : null
}

/**
 * 向 Document（<head>）或 ShadowRoot 按 priorityOrder 原位插入或更新样式节点。
 * - 使用 container.childNodes 索引比对相对顺序（不依赖 compareDocumentPosition）
 * - 内容未变且相对顺序已正确时零 DOM 插入/移动操作
 * - document.head 为 null 时安全返回 null
 */
export function upsertOrderedStyle(
  root: Document | ShadowRoot | null | undefined,
  id: string,
  css: string,
  priorityOrder: readonly string[],
): HTMLStyleElement | null {
  if (!root) return null

  const container = getStyleContainer(root)
  if (!container) return null

  const doc = getOwnerDocument(root)
  if (!doc) return null

  let style = root.getElementById(id) as HTMLStyleElement | null
  if (!style) {
    style = doc.createElement("style")
    style.id = id
  }

  if (style.textContent !== css) {
    style.textContent = css
  }

  const targetRank = priorityOrder.indexOf(id)
  const children = container.childNodes

  let currentIndex = -1
  let higherAnchor: Node | null = null
  let higherAnchorIndex = -1
  let lowerMaxIndex = -1

  for (let i = 0; i < children.length; i++) {
    const child = children[i]
    if (child === style) {
      currentIndex = i
      continue
    }
    if (child.nodeType !== 1) continue
    const childId = (child as Element).id
    if (!childId) continue
    const rank = priorityOrder.indexOf(childId)
    if (rank === -1) continue

    if (targetRank !== -1) {
      if (rank > targetRank && higherAnchor === null) {
        higherAnchor = child
        higherAnchorIndex = i
      } else if (rank < targetRank) {
        lowerMaxIndex = i
      }
    }
  }

  if (currentIndex === -1) {
    if (higherAnchor !== null) {
      container.insertBefore(style, higherAnchor)
    } else if (lowerMaxIndex !== -1) {
      const refNode = children[lowerMaxIndex]?.nextSibling ?? null
      container.insertBefore(style, refNode)
    } else {
      container.appendChild(style)
    }
    return style
  }

  if (higherAnchor !== null && currentIndex > higherAnchorIndex) {
    container.insertBefore(style, higherAnchor)
  } else if (
    lowerMaxIndex > currentIndex &&
    (higherAnchor === null || higherAnchorIndex > lowerMaxIndex)
  ) {
    const refNode = children[lowerMaxIndex]?.nextSibling ?? null
    container.insertBefore(style, refNode)
  }

  return style
}

export function removeOrderedStyle(
  root: Document | ShadowRoot | null | undefined,
  id: string,
): void {
  if (!root) return
  root.getElementById(id)?.remove()
}

export function buildWidthCSSFromSelectors(
  selectors: WidthSelectorConfig[],
  globalWidth: string,
  useGlobalSelector: boolean,
): string {
  return selectors
    .map((config) => {
      const { selector, globalSelector, property, value, transformValue, extraCss, noCenter } =
        config
      const rawWidth = value || globalWidth
      const finalWidth = transformValue ? transformValue(rawWidth) : rawWidth
      const targetSelector = useGlobalSelector ? globalSelector || selector : selector
      const centerCss = noCenter
        ? ""
        : "margin-left: auto !important; margin-right: auto !important;"
      const extra = extraCss || ""
      return `${targetSelector} { ${property}: ${finalWidth} !important; ${centerCss} ${extra} }`
    })
    .join("\n")
}

export function buildStyleRulesCSS(
  rules: Array<{
    selector: string
    property: string
    value: string
    globalSelector?: string
    extraCss?: string
  }>,
): string {
  return rules
    .map((rule) => {
      const targetSelector = rule.globalSelector || rule.selector
      const extra = rule.extraCss || ""
      return `${targetSelector} { ${rule.property}: ${rule.value} !important; ${extra} }`
    })
    .join("\n")
}
