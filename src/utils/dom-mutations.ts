function safeClosest(element: Element, selector: string): Element | null {
  if (!selector.trim()) return null
  try {
    return element.closest(selector)
  } catch {
    return null
  }
}

function safeMatches(element: Element, selector: string): boolean {
  if (!selector.trim()) return false
  try {
    return element.matches(selector)
  } catch {
    return false
  }
}

function safeQuerySelectorAll(element: Element, selector: string): Element[] {
  if (!selector.trim()) return []
  try {
    return Array.from(element.querySelectorAll(selector))
  } catch {
    return []
  }
}

function getElement(node: Node, shadow: boolean): Element | null {
  if (node instanceof Element) return node
  if (node.parentElement) return node.parentElement
  if (!shadow || typeof ShadowRoot === "undefined") return null

  if (node instanceof ShadowRoot && node.host instanceof Element) {
    return node.host
  }
  if (node.parentNode instanceof ShadowRoot && node.parentNode.host instanceof Element) {
    return node.parentNode.host
  }
  return null
}

function closestAcrossShadow(node: Node, selector: string, shadow: boolean): Element | null {
  if (!selector) return null
  let current: Element | null = getElement(node, shadow)
  while (current) {
    const matched = safeClosest(current, selector)
    if (matched) return matched
    if (!shadow) return null

    const root = current.getRootNode?.()
    if (
      typeof ShadowRoot !== "undefined" &&
      root instanceof ShadowRoot &&
      root.host instanceof Element
    ) {
      current = root.host
    } else {
      return null
    }
  }
  return null
}

function collectMatchingElementsFromSubtree(
  rootElement: Element,
  selector: string,
  ignoreSelector: string | undefined,
  shadow: boolean,
  elements: Set<Element>,
): void {
  if (!selector) return
  const isIgnored = (el: Element) =>
    Boolean(ignoreSelector && closestAcrossShadow(el, ignoreSelector, shadow))

  if (isIgnored(rootElement)) return
  if (safeMatches(rootElement, selector)) {
    elements.add(rootElement)
  }
  for (const element of safeQuerySelectorAll(rootElement, selector)) {
    if (!isIgnored(element)) {
      elements.add(element)
    }
  }

  if (!shadow) return

  const collectFromShadowRoot = (shadowRoot: ShadowRoot) => {
    for (const child of Array.from(shadowRoot.childNodes)) {
      if (child instanceof Element) {
        collectMatchingElementsFromSubtree(child, selector, ignoreSelector, true, elements)
      }
    }
  }

  if (rootElement.shadowRoot) {
    collectFromShadowRoot(rootElement.shadowRoot)
  }
  for (const descendant of safeQuerySelectorAll(rootElement, "*")) {
    if (descendant.shadowRoot && !isIgnored(descendant)) {
      collectFromShadowRoot(descendant.shadowRoot)
    }
  }
}

/** Ignore our own insertions/removals as well as changes inside their detached subtrees. */
export function isIgnoredMutation(
  mutation: MutationRecord,
  selector: string,
  options?: { shadow?: boolean },
): boolean {
  const normalizedSelector = selector.trim()
  if (!normalizedSelector) return false
  const shadow = options?.shadow ?? false
  const isIgnored = (node: Node) => Boolean(closestAcrossShadow(node, normalizedSelector, shadow))
  if (isIgnored(mutation.target)) return true
  if (mutation.type !== "childList") return false

  const changedNodes = [...mutation.addedNodes, ...mutation.removedNodes]
  return changedNodes.length > 0 && changedNodes.every(isIgnored)
}

/** Collect only affected matching containers, never rescan an unchanged document. */
export function collectChangedElements(
  mutations: MutationRecord[],
  selector: string,
  ignoreSelector?: string,
  options?: { shadow?: boolean },
): Set<Element> {
  const shadow = options?.shadow ?? false
  const elements = new Set<Element>()
  const normalizedSelector = selector.trim()
  if (!normalizedSelector) return elements
  const normalizedIgnoreSelector = ignoreSelector?.trim() || undefined

  for (const mutation of mutations) {
    if (
      normalizedIgnoreSelector &&
      isIgnoredMutation(mutation, normalizedIgnoreSelector, { shadow })
    ) {
      continue
    }

    const target = closestAcrossShadow(mutation.target, normalizedSelector, shadow)
    if (
      target &&
      (!normalizedIgnoreSelector || !closestAcrossShadow(target, normalizedIgnoreSelector, shadow))
    ) {
      elements.add(target)
    }

    for (const node of mutation.addedNodes) {
      if (!(node instanceof Element)) continue
      collectMatchingElementsFromSubtree(
        node,
        normalizedSelector,
        normalizedIgnoreSelector,
        shadow,
        elements,
      )
    }
  }

  return elements
}
