function getElement(node: Node): Element | null {
  return node instanceof Element ? node : node.parentElement
}

function closestAcrossShadow(node: Node, selector: string, shadow: boolean): Element | null {
  let current: Element | null = getElement(node)
  while (current) {
    const matched = current.closest(selector)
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
  const isIgnored = (el: Element) =>
    Boolean(ignoreSelector && closestAcrossShadow(el, ignoreSelector, shadow))

  if (isIgnored(rootElement)) return
  if (rootElement.matches(selector)) {
    elements.add(rootElement)
  }
  for (const element of rootElement.querySelectorAll(selector)) {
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
  for (const descendant of rootElement.querySelectorAll("*")) {
    if (descendant.shadowRoot) {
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
  const shadow = options?.shadow ?? false
  const isIgnored = (node: Node) => Boolean(closestAcrossShadow(node, selector, shadow))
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

  for (const mutation of mutations) {
    if (ignoreSelector && isIgnoredMutation(mutation, ignoreSelector, { shadow })) continue

    const target = closestAcrossShadow(mutation.target, selector, shadow)
    if (target && (!ignoreSelector || !closestAcrossShadow(target, ignoreSelector, shadow))) {
      elements.add(target)
    }

    for (const node of mutation.addedNodes) {
      if (!(node instanceof Element)) continue
      collectMatchingElementsFromSubtree(node, selector, ignoreSelector, shadow, elements)
    }
  }

  return elements
}
