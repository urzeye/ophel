import React from "react"
import { createPortal } from "react-dom"

export const OPHEL_PORTAL_ATTR = "data-ophel-portal"
export const OPHEL_PORTAL_SELECTOR = `[${OPHEL_PORTAL_ATTR}]`

/** 为宿主页直接挂载的非 React 浮层节点打上统一主题变量作用域标记。 */
export function markOphelPortalElement<T extends Element>(element: T): T {
  element.setAttribute(OPHEL_PORTAL_ATTR, "true")
  return element
}

/**
 * 统一的 React Portal 入口：自动在根节点注入 data-ophel-portal="true"，
 * 确保挂到 document.body 的弹窗与浮层始终命中 ThemeManager 的 #gh-portal-theme-vars，
 * 避免新增 Portal 漏标导致主题变量断链。
 */
export function createOphelPortal(
  children: React.ReactNode,
  container: Element | DocumentFragment = document.body,
): React.ReactPortal {
  const marked =
    React.isValidElement(children) && typeof children.type === "string"
      ? React.cloneElement(children as React.ReactElement<Record<string, unknown>>, {
          [OPHEL_PORTAL_ATTR]: "true",
        })
      : React.createElement(
          "div",
          { [OPHEL_PORTAL_ATTR]: "true", style: { display: "contents" } },
          children,
        )
  return createPortal(marked, container)
}
