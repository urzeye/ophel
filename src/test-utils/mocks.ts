/**
 * Vitest Node 环境共享测试桩工具（供包 1 与包 2 单测复用）
 *
 * 注意：禁止被任何非测试业务源码导入，避免进入扩展/油猴生产构建产物。
 */

export interface MockChromeStorageArea {
  get: (
    keys?: string | string[] | Record<string, unknown> | null,
    callback?: (items: Record<string, unknown>) => void,
  ) => Promise<Record<string, unknown>>
  set: (items: Record<string, unknown>, callback?: () => void) => Promise<void>
  remove: (keys: string | string[], callback?: () => void) => Promise<void>
  clear: (callback?: () => void) => Promise<void>
}

export type ChromeStorageChangeListener = (
  changes: Record<string, { oldValue?: unknown; newValue?: unknown }>,
  areaName: string,
) => void

export type ChromeRuntimeMessageListener = (
  message: unknown,
  sender: Record<string, unknown>,
  sendResponse: (response?: unknown) => void,
) => boolean | void

export interface MockChromeEnv {
  chrome: {
    storage: {
      local: MockChromeStorageArea
      sync: MockChromeStorageArea
      onChanged: {
        addListener: (listener: ChromeStorageChangeListener) => void
        removeListener: (listener: ChromeStorageChangeListener) => void
        hasListener: (listener: ChromeStorageChangeListener) => boolean
      }
    }
    runtime: {
      id: string
      lastError?: { message: string }
      onMessage: {
        addListener: (listener: ChromeRuntimeMessageListener) => void
        removeListener: (listener: ChromeRuntimeMessageListener) => void
        hasListener: (listener: ChromeRuntimeMessageListener) => boolean
      }
      sendMessage: (message: unknown, callback?: (response?: unknown) => void) => Promise<unknown>
      getManifest: () => { version: string; name: string }
      getURL: (path: string) => string
    }
  }
  localData: Map<string, unknown>
  syncData: Map<string, unknown>
  setLastError: (message?: string) => void
  emitStorageChange: (
    changes: Record<string, { oldValue?: unknown; newValue?: unknown }>,
    areaName?: string,
  ) => void
  emitRuntimeMessage: (message: unknown, sender?: Record<string, unknown>) => Promise<unknown[]>
  install: () => () => void
}

export function createMockChromeEnv(
  initialLocal: Record<string, unknown> = {},
  initialSync: Record<string, unknown> = {},
): MockChromeEnv {
  const localData = new Map<string, unknown>(Object.entries(initialLocal))
  const syncData = new Map<string, unknown>(Object.entries(initialSync))
  const storageListeners = new Set<ChromeStorageChangeListener>()
  const messageListeners = new Set<ChromeRuntimeMessageListener>()
  let lastError: { message: string } | undefined

  const createArea = (store: Map<string, unknown>, areaName: string): MockChromeStorageArea => ({
    get: async (keys, callback) => {
      const result: Record<string, unknown> = {}
      if (!lastError) {
        if (keys === undefined || keys === null) {
          store.forEach((value, key) => {
            result[key] = value
          })
        } else if (typeof keys === "string") {
          if (store.has(keys)) {
            result[keys] = store.get(keys)
          }
        } else if (Array.isArray(keys)) {
          keys.forEach((key) => {
            if (store.has(key)) {
              result[key] = store.get(key)
            }
          })
        } else {
          Object.entries(keys).forEach(([key, defaultValue]) => {
            result[key] = store.has(key) ? store.get(key) : defaultValue
          })
        }
      }
      callback?.(result)
      return result
    },
    set: async (items, callback) => {
      if (!lastError) {
        const changes: Record<string, { oldValue?: unknown; newValue?: unknown }> = {}
        Object.entries(items).forEach(([key, newValue]) => {
          const oldValue = store.get(key)
          store.set(key, newValue)
          changes[key] = { oldValue, newValue }
        })
        if (Object.keys(changes).length > 0) {
          storageListeners.forEach((listener) => listener(changes, areaName))
        }
      }
      callback?.()
    },
    remove: async (keys, callback) => {
      if (!lastError) {
        const keyList = Array.isArray(keys) ? keys : [keys]
        const changes: Record<string, { oldValue?: unknown; newValue?: unknown }> = {}
        keyList.forEach((key) => {
          if (store.has(key)) {
            const oldValue = store.get(key)
            store.delete(key)
            changes[key] = { oldValue, newValue: undefined }
          }
        })
        if (Object.keys(changes).length > 0) {
          storageListeners.forEach((listener) => listener(changes, areaName))
        }
      }
      callback?.()
    },
    clear: async (callback) => {
      if (!lastError) {
        const changes: Record<string, { oldValue?: unknown; newValue?: unknown }> = {}
        store.forEach((oldValue, key) => {
          changes[key] = { oldValue, newValue: undefined }
        })
        store.clear()
        if (Object.keys(changes).length > 0) {
          storageListeners.forEach((listener) => listener(changes, areaName))
        }
      }
      callback?.()
    },
  })

  const runtime = {
    id: "mock-extension-id",
    get lastError() {
      return lastError
    },
    set lastError(value: { message: string } | undefined) {
      lastError = value
    },
    onMessage: {
      addListener: (listener: ChromeRuntimeMessageListener) => {
        messageListeners.add(listener)
      },
      removeListener: (listener: ChromeRuntimeMessageListener) => {
        messageListeners.delete(listener)
      },
      hasListener: (listener: ChromeRuntimeMessageListener) => messageListeners.has(listener),
    },
    sendMessage: async (message: unknown, callback?: (response?: unknown) => void) => {
      const responses = await emitRuntimeMessage(message)
      const first = responses[0]
      callback?.(first)
      return first
    },
    getManifest: () => ({
      version: "1.3.7",
      name: "Ophel Atlas",
    }),
    getURL: (path: string) => `chrome-extension://mock-extension-id/${path.replace(/^\/+/, "")}`,
  }

  const emitRuntimeMessage = async (
    message: unknown,
    sender: Record<string, unknown> = {},
  ): Promise<unknown[]> => {
    const responses: unknown[] = []
    for (const listener of Array.from(messageListeners)) {
      let resolved = false
      const maybeAsync = new Promise<unknown>((resolve) => {
        const sendResponse = (resp?: unknown) => {
          if (resolved) return
          resolved = true
          responses.push(resp)
          resolve(resp)
        }
        const ret = listener(message, sender, sendResponse)
        if (ret !== true && !resolved) {
          resolved = true
          resolve(undefined)
        }
      })
      await maybeAsync
    }
    return responses
  }

  const chrome = {
    storage: {
      local: createArea(localData, "local"),
      sync: createArea(syncData, "sync"),
      onChanged: {
        addListener: (listener: ChromeStorageChangeListener) => {
          storageListeners.add(listener)
        },
        removeListener: (listener: ChromeStorageChangeListener) => {
          storageListeners.delete(listener)
        },
        hasListener: (listener: ChromeStorageChangeListener) => storageListeners.has(listener),
      },
    },
    runtime,
  }

  return {
    chrome,
    localData,
    syncData,
    setLastError: (message?: string) => {
      lastError = message ? { message } : undefined
    },
    emitStorageChange: (changes, areaName = "local") => {
      storageListeners.forEach((listener) => listener(changes, areaName))
    },
    emitRuntimeMessage,
    install: () => {
      const g = globalThis as Record<string, unknown>
      const hadChrome = "chrome" in g
      const prevChrome = g.chrome
      g.chrome = chrome
      return () => {
        if (hadChrome) {
          g.chrome = prevChrome
        } else {
          delete g.chrome
        }
      }
    },
  }
}

export type GmValueChangeCallback = (
  key: string,
  oldValue: unknown,
  newValue: unknown,
  remote: boolean,
) => void

export interface MockGmEnv {
  data: Map<string, unknown>
  GM_getValue: <T>(key: string, defaultValue?: T) => T
  GM_setValue: (key: string, value: unknown) => void
  GM_deleteValue: (key: string) => void
  GM_listValues: () => string[]
  GM_addValueChangeListener: (key: string, callback: GmValueChangeCallback) => string
  GM_removeValueChangeListener: (listenerId: string) => void
  emitRemoteValueChange: (key: string, oldValue: unknown, newValue: unknown) => void
  install: () => () => void
}

export function createMockGmEnv(initialData: Record<string, unknown> = {}): MockGmEnv {
  const data = new Map<string, unknown>(Object.entries(initialData))
  const listeners = new Map<string, { key: string; callback: GmValueChangeCallback }>()
  let nextListenerId = 1

  const GM_getValue = <T>(key: string, defaultValue?: T): T => {
    if (!data.has(key)) return defaultValue as T
    return data.get(key) as T
  }

  const GM_setValue = (key: string, value: unknown): void => {
    const oldValue = data.get(key)
    data.set(key, value)
    listeners.forEach((entry) => {
      if (entry.key === key) {
        entry.callback(key, oldValue, value, false)
      }
    })
  }

  const GM_deleteValue = (key: string): void => {
    const hadKey = data.has(key)
    const oldValue = data.get(key)
    data.delete(key)
    if (hadKey) {
      listeners.forEach((entry) => {
        if (entry.key === key) {
          entry.callback(key, oldValue, undefined, false)
        }
      })
    }
  }

  const GM_listValues = (): string[] => Array.from(data.keys())

  const GM_addValueChangeListener = (key: string, callback: GmValueChangeCallback): string => {
    const id = `gm-listener-${nextListenerId++}`
    listeners.set(id, { key, callback })
    return id
  }

  const GM_removeValueChangeListener = (listenerId: string): void => {
    listeners.delete(listenerId)
  }

  const emitRemoteValueChange = (key: string, oldValue: unknown, newValue: unknown): void => {
    if (newValue === undefined) {
      data.delete(key)
    } else {
      data.set(key, newValue)
    }
    listeners.forEach((entry) => {
      if (entry.key === key) {
        entry.callback(key, oldValue, newValue, true)
      }
    })
  }

  return {
    data,
    GM_getValue,
    GM_setValue,
    GM_deleteValue,
    GM_listValues,
    GM_addValueChangeListener,
    GM_removeValueChangeListener,
    emitRemoteValueChange,
    install: () => {
      const g = globalThis as Record<string, unknown>
      const keys = [
        "GM_getValue",
        "GM_setValue",
        "GM_deleteValue",
        "GM_listValues",
        "GM_addValueChangeListener",
        "GM_removeValueChangeListener",
      ] as const
      const backups = new Map<string, { had: boolean; value: unknown }>()
      keys.forEach((key) => {
        backups.set(key, { had: key in g, value: g[key] })
      })

      g.GM_getValue = GM_getValue
      g.GM_setValue = GM_setValue
      g.GM_deleteValue = GM_deleteValue
      g.GM_listValues = GM_listValues
      g.GM_addValueChangeListener = GM_addValueChangeListener
      g.GM_removeValueChangeListener = GM_removeValueChangeListener

      return () => {
        keys.forEach((key) => {
          const backup = backups.get(key)
          if (backup?.had) {
            g[key] = backup.value
          } else {
            delete g[key]
          }
        })
      }
    },
  }
}

// ============================================================================
// 轻量 DOM / Window / MutationObserver / 定时器桩
// ============================================================================

const matchesSimpleSelector = (element: MockElement, simple: string): boolean => {
  const trimmed = simple.trim()
  if (!trimmed) return false
  if (trimmed === "*") return true

  let rest = trimmed
  // tag
  const tagMatch = rest.match(/^[a-zA-Z0-9_-]+/)
  if (tagMatch) {
    if (element.tagName.toLowerCase() !== tagMatch[0].toLowerCase()) {
      return false
    }
    rest = rest.slice(tagMatch[0].length)
  }

  while (rest.length > 0) {
    if (rest[0] === "#") {
      const idMatch = rest.slice(1).match(/^[a-zA-Z0-9_-]+/)
      if (!idMatch || element.id !== idMatch[0]) return false
      rest = rest.slice(1 + idMatch[0].length)
    } else if (rest[0] === ".") {
      const classMatch = rest.slice(1).match(/^[a-zA-Z0-9_-]+/)
      if (!classMatch || !element.classList.contains(classMatch[0])) return false
      rest = rest.slice(1 + classMatch[0].length)
    } else if (rest[0] === "[") {
      const closeIndex = rest.indexOf("]")
      if (closeIndex < 0) return false
      const expr = rest.slice(1, closeIndex).trim()
      rest = rest.slice(closeIndex + 1)

      const opMatch = expr.match(
        /^([a-zA-Z0-9_-]+)\s*(\*=|\^=|\$=|=)?\s*(?:"([^"]*)"|'([^']*)'|([^\s"']+))?$/,
      )
      if (!opMatch) return false
      const [, attrName, op, dqVal, sqVal, bareVal] = opMatch
      const expected = dqVal ?? sqVal ?? bareVal ?? ""
      const actual = element.getAttribute(attrName)
      if (!op) {
        if (actual === null) return false
      } else if (actual === null) {
        return false
      } else if (op === "=" && actual !== expected) {
        return false
      } else if (op === "*=" && !actual.includes(expected)) {
        return false
      } else if (op === "^=" && !actual.startsWith(expected)) {
        return false
      } else if (op === "$=" && !actual.endsWith(expected)) {
        return false
      }
    } else {
      return false
    }
  }

  return true
}

const matchesSingleSelector = (element: MockElement, selector: string): boolean => {
  const parts = selector.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return false
  if (!matchesSimpleSelector(element, parts[parts.length - 1])) return false
  let current: MockNode | null = element.parentNode
  for (let i = parts.length - 2; i >= 0; i -= 1) {
    while (
      current &&
      !(current instanceof MockElement && matchesSimpleSelector(current, parts[i]))
    ) {
      current = current.parentNode
    }
    if (!current) return false
    current = current.parentNode
  }
  return true
}

const assertSupportedSelector = (ownerDoc: MockDocument | null, selector: string): void => {
  const matcher = ownerDoc?.unsupportedSelectorMatcher
  if (!matcher) return
  if (matcher(selector)) {
    const err = new Error(
      `Failed to execute selector '${selector}': The string did not match the expected pattern.`,
    )
    err.name = "SyntaxError"
    throw err
  }
}

const matchesSelectorList = (element: MockElement, selectorList: string): boolean => {
  assertSupportedSelector(element.ownerDocument, selectorList)
  return selectorList
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .some((single) => matchesSingleSelector(element, single))
}

export class MockClassList {
  private set = new Set<string>()
  private onChange?: (value: string) => void

  constructor(initial = "", onChange?: (value: string) => void) {
    this.onChange = onChange
    initial
      .split(/\s+/)
      .filter(Boolean)
      .forEach((cls) => this.set.add(cls))
  }

  contains(token: string): boolean {
    return this.set.has(token)
  }

  add(...tokens: string[]): void {
    tokens.forEach((token) => {
      if (token) this.set.add(token)
    })
    this.onChange?.(this.toString())
  }

  remove(...tokens: string[]): void {
    tokens.forEach((token) => this.set.delete(token))
    this.onChange?.(this.toString())
  }

  toggle(token: string, force?: boolean): boolean {
    const shouldAdd = force ?? !this.set.has(token)
    if (shouldAdd) {
      this.set.add(token)
    } else {
      this.set.delete(token)
    }
    this.onChange?.(this.toString())
    return shouldAdd
  }

  syncFromString(value: string): void {
    this.set.clear()
    value
      .split(/\s+/)
      .filter(Boolean)
      .forEach((cls) => this.set.add(cls))
  }

  toString(): string {
    return Array.from(this.set).join(" ")
  }
}

const VOID_HTML_TAGS = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr",
])

const decodeHtmlEntities = (text: string): string =>
  text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")

const parseHtmlIntoNode = (container: MockNode, html: string, ownerDoc: MockDocument | null) => {
  const stack: MockNode[] = [container]
  const tokenRegex = /<!--[\s\S]*?-->|<\/([a-zA-Z0-9_-]+)\s*>|<([a-zA-Z0-9_-]+)([^>]*)>|([^<]+)/g
  let match: RegExpExecArray | null

  while ((match = tokenRegex.exec(html)) !== null) {
    const [full, closeTag, openTag, rawAttrs, text] = match
    if (full.startsWith("<!--")) {
      continue
    }
    if (closeTag) {
      const target = closeTag.toUpperCase()
      for (let i = stack.length - 1; i >= 1; i--) {
        const node = stack[i]
        if (node instanceof MockElement && node.tagName === target) {
          stack.length = i
          break
        }
      }
      continue
    }
    if (openTag) {
      const el = new MockElement(openTag, ownerDoc)
      const selfClosing =
        rawAttrs.trimEnd().endsWith("/") || VOID_HTML_TAGS.has(openTag.toLowerCase())
      const attrRegex = /([a-zA-Z0-9_:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g
      let attrMatch: RegExpExecArray | null
      const attrSource = rawAttrs.replace(/\/\s*$/, "")
      while ((attrMatch = attrRegex.exec(attrSource)) !== null) {
        const [, attrName, dq, sq, bare] = attrMatch
        if (!attrName) continue
        const attrVal = dq ?? sq ?? bare ?? ""
        el.setAttribute(attrName, decodeHtmlEntities(attrVal))
      }
      stack[stack.length - 1].appendChild(el)
      if (!selfClosing) {
        stack.push(el)
      }
      continue
    }
    if (text) {
      stack[stack.length - 1].appendChild(new MockText(decodeHtmlEntities(text), ownerDoc))
    }
  }
}

const camelToKebab = (str: string): string =>
  str.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)

const kebabToCamel = (str: string): string =>
  str.replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase())

export class MockNode {
  static readonly ELEMENT_NODE = 1
  static readonly TEXT_NODE = 3
  static readonly DOCUMENT_NODE = 9
  static readonly DOCUMENT_FRAGMENT_NODE = 11

  readonly nodeType: number
  parentNode: MockNode | null = null
  ownerDocument: MockDocument | null = null
  childNodes: MockNode[] = []

  constructor(nodeType: number, ownerDocument: MockDocument | null = null) {
    this.nodeType = nodeType
    this.ownerDocument = ownerDocument
  }

  get isConnected(): boolean {
    let cursor: MockNode | null = this
    while (cursor) {
      if (cursor.nodeType === MockNode.DOCUMENT_NODE) {
        return true
      }
      if (cursor instanceof MockShadowRoot) {
        cursor = cursor.host
        continue
      }
      cursor = cursor.parentNode
    }
    return false
  }

  get parentElement(): MockElement | null {
    return this.parentNode instanceof MockElement ? this.parentNode : null
  }

  get previousSibling(): MockNode | null {
    if (!this.parentNode) return null
    const idx = this.parentNode.childNodes.indexOf(this)
    return idx > 0 ? this.parentNode.childNodes[idx - 1] : null
  }

  get previousElementSibling(): MockElement | null {
    let cursor = this.previousSibling
    while (cursor) {
      if (cursor instanceof MockElement) return cursor
      cursor = cursor.previousSibling
    }
    return null
  }

  get nextSibling(): MockNode | null {
    if (!this.parentNode) return null
    const idx = this.parentNode.childNodes.indexOf(this)
    return idx >= 0 && idx < this.parentNode.childNodes.length - 1
      ? this.parentNode.childNodes[idx + 1]
      : null
  }

  get textContent(): string {
    return this.childNodes.map((child) => child.textContent).join("")
  }

  set textContent(value: string) {
    this.childNodes.forEach((child) => {
      child.parentNode = null
    })
    this.childNodes = []
    if (value) {
      this.appendChild(new MockText(value, this.ownerDocument))
    }
  }

  getRootNode(): MockNode {
    let cursor: MockNode = this
    while (cursor.parentNode) {
      cursor = cursor.parentNode
    }
    return cursor
  }

  contains(other: MockNode | null): boolean {
    let cursor: MockNode | null = other
    while (cursor) {
      if (cursor === this) return true
      cursor = cursor.parentNode
    }
    return false
  }

  appendChild<T extends MockNode>(child: T): T {
    if (child.nodeType === MockNode.DOCUMENT_FRAGMENT_NODE && !(child instanceof MockShadowRoot)) {
      const children = [...child.childNodes]
      for (const fragChild of children) {
        this.appendChild(fragChild)
      }
      return child
    }
    if (child.parentNode) {
      child.parentNode.removeChild(child)
    }
    child.parentNode = this
    if (this.ownerDocument) {
      child.ownerDocument = this.ownerDocument
    }
    this.childNodes.push(child)
    return child
  }

  insertBefore<T extends MockNode>(newNode: T, refNode: MockNode | null): T {
    if (refNode === null) {
      return this.appendChild(newNode)
    }
    if (
      newNode.nodeType === MockNode.DOCUMENT_FRAGMENT_NODE &&
      !(newNode instanceof MockShadowRoot)
    ) {
      const children = [...newNode.childNodes]
      for (const fragChild of children) {
        this.insertBefore(fragChild, refNode)
      }
      return newNode
    }
    if (newNode.parentNode) {
      newNode.parentNode.removeChild(newNode)
    }
    const refIndex = this.childNodes.indexOf(refNode)
    newNode.parentNode = this
    if (this.ownerDocument) {
      newNode.ownerDocument = this.ownerDocument
    }
    if (refIndex < 0) {
      this.childNodes.push(newNode)
    } else {
      this.childNodes.splice(refIndex, 0, newNode)
    }
    return newNode
  }

  removeChild<T extends MockNode>(child: T): T {
    const index = this.childNodes.indexOf(child)
    if (index >= 0) {
      this.childNodes.splice(index, 1)
      child.parentNode = null
    }
    return child
  }

  replaceChildren(...nodes: Array<MockNode | string>): void {
    this.childNodes.forEach((child) => {
      child.parentNode = null
    })
    this.childNodes = []
    this.append(...nodes)
  }

  append(...nodes: Array<MockNode | string>): void {
    for (const node of nodes) {
      if (typeof node === "string") {
        this.appendChild(new MockText(node, this.ownerDocument))
      } else {
        this.appendChild(node)
      }
    }
  }

  prepend(...nodes: Array<MockNode | string>): void {
    const first = this.childNodes[0] ?? null
    for (const node of nodes) {
      const child = typeof node === "string" ? new MockText(node, this.ownerDocument) : node
      this.insertBefore(child, first)
    }
  }

  before(...nodes: Array<MockNode | string>): void {
    if (!this.parentNode) return
    for (const node of nodes) {
      const child = typeof node === "string" ? new MockText(node, this.ownerDocument) : node
      this.parentNode.insertBefore(child, this)
    }
  }

  after(...nodes: Array<MockNode | string>): void {
    if (!this.parentNode) return
    const next = this.nextSibling
    for (const node of nodes) {
      const child = typeof node === "string" ? new MockText(node, this.ownerDocument) : node
      this.parentNode.insertBefore(child, next)
    }
  }

  replaceWith(...nodes: Array<MockNode | string>): void {
    if (!this.parentNode) return
    const parent = this.parentNode
    const ref = this.nextSibling
    parent.removeChild(this)
    for (const node of nodes) {
      const child = typeof node === "string" ? new MockText(node, this.ownerDocument) : node
      parent.insertBefore(child, ref)
    }
  }

  cloneNode(deep = false): MockNode {
    const clone = new MockNode(this.nodeType, this.ownerDocument)
    if (deep) {
      for (const child of this.childNodes) {
        clone.appendChild(child.cloneNode(true))
      }
    }
    return clone
  }

  remove(): void {
    this.parentNode?.removeChild(this)
  }
}

export class MockText extends MockNode {
  data: string

  constructor(data: string, ownerDocument: MockDocument | null = null) {
    super(MockNode.TEXT_NODE, ownerDocument)
    this.data = data
  }

  override get textContent(): string {
    return this.data
  }

  override set textContent(value: string) {
    this.data = value
  }

  override cloneNode(): MockText {
    return new MockText(this.data, this.ownerDocument)
  }
}

export class MockShadowRoot extends MockNode {
  readonly host: MockElement
  private eventListeners = new Map<string, Set<(event: unknown) => void>>()

  constructor(host: MockElement, ownerDocument: MockDocument | null = null) {
    super(MockNode.DOCUMENT_FRAGMENT_NODE, ownerDocument ?? host.ownerDocument)
    this.host = host
  }

  get children(): MockElement[] {
    return this.childNodes.filter((child): child is MockElement => child instanceof MockElement)
  }

  addEventListener(type: string, listener: (event: unknown) => void): void {
    let set = this.eventListeners.get(type)
    if (!set) {
      set = new Set()
      this.eventListeners.set(type, set)
    }
    set.add(listener)
  }

  removeEventListener(type: string, listener: (event: unknown) => void): void {
    this.eventListeners.get(type)?.delete(listener)
  }

  dispatchEvent(event: {
    type: string
    target?: unknown
    currentTarget?: unknown
    propagationStopped?: boolean
    [key: string]: unknown
  }): void {
    if (event.propagationStopped) return
    event.currentTarget = this
    this.eventListeners.get(event.type)?.forEach((listener) => {
      if (!event.propagationStopped) {
        listener(event)
      }
    })
  }

  getElementById(id: string): MockElement | null {
    return this.querySelector(`#${id}`)
  }

  querySelectorAll<T extends MockElement = MockElement>(selector: string): T[] {
    assertSupportedSelector(this.ownerDocument, selector)
    const results: T[] = []
    const walk = (node: MockNode) => {
      for (const child of node.childNodes) {
        if (child instanceof MockElement) {
          if (child.matches(selector)) {
            results.push(child as T)
          }
          walk(child)
        }
      }
    }
    walk(this)
    return results
  }

  querySelector<T extends MockElement = MockElement>(selector: string): T | null {
    return this.querySelectorAll<T>(selector)[0] || null
  }
}

export class MockElement extends MockNode {
  readonly tagName: string
  private attrs = new Map<string, string>()
  private styleProps = new Map<string, string>()
  private eventListeners = new Map<string, Set<(event: unknown) => void>>()
  readonly classList: MockClassList
  readonly dataset: Record<string, string>
  shadowRoot: MockShadowRoot | null = null
  private _boundingRect: Partial<DOMRect> | null = null
  hidden = false
  offsetTop = 0
  scrollTop = 0
  scrollHeight = 0
  clientHeight = 0
  readonly style: {
    colorScheme: string
    setProperty: (name: string, value: string, priority?: string) => void
    removeProperty: (name: string) => void
    getPropertyValue: (name: string) => string
  }

  constructor(tagName: string, ownerDocument: MockDocument | null = null) {
    super(MockNode.ELEMENT_NODE, ownerDocument)
    this.tagName = tagName.toUpperCase()
    this.style = {
      colorScheme: "",
      setProperty: (name: string, value: string) => {
        this.styleProps.set(name, value)
      },
      removeProperty: (name: string) => {
        this.styleProps.delete(name)
      },
      getPropertyValue: (name: string) => this.styleProps.get(name) || "",
    }
    this.classList = new MockClassList("", (cls) => {
      if (cls) {
        this.attrs.set("class", cls)
      } else {
        this.attrs.delete("class")
      }
    })
    const datasetTarget: Record<string, string> = {}
    this.dataset = new Proxy(datasetTarget, {
      get: (_t, prop) => {
        if (typeof prop !== "string") return undefined
        return this.attrs.get(`data-${camelToKebab(prop)}`)
      },
      set: (_t, prop, value) => {
        if (typeof prop !== "string") return false
        this.attrs.set(`data-${camelToKebab(prop)}`, String(value))
        return true
      },
      deleteProperty: (_t, prop) => {
        if (typeof prop !== "string") return false
        this.attrs.delete(`data-${camelToKebab(prop)}`)
        return true
      },
      has: (_t, prop) => {
        if (typeof prop !== "string") return false
        return this.attrs.has(`data-${camelToKebab(prop)}`)
      },
      ownKeys: () =>
        Array.from(this.attrs.keys())
          .filter((k) => k.startsWith("data-"))
          .map((k) => kebabToCamel(k.slice(5))),
      getOwnPropertyDescriptor: (_t, prop) => {
        if (typeof prop !== "string") return undefined
        const key = `data-${camelToKebab(prop)}`
        if (!this.attrs.has(key)) return undefined
        return {
          enumerable: true,
          configurable: true,
          value: this.attrs.get(key),
        }
      },
    })
  }

  attachShadow(_init?: { mode: "open" | "closed" }): MockShadowRoot {
    if (!this.shadowRoot) {
      this.shadowRoot = new MockShadowRoot(this, this.ownerDocument)
    }
    return this.shadowRoot
  }

  get innerHTML(): string {
    const serialize = (node: MockNode): string => {
      if (node instanceof MockText) return node.data
      if (node instanceof MockElement) {
        const tag = node.tagName.toLowerCase()
        const attrs = Array.from(node.attrs.entries())
          .map(([k, v]) => ` ${k}="${v}"`)
          .join("")
        const childrenHtml = node.childNodes.map(serialize).join("")
        if (VOID_HTML_TAGS.has(tag)) {
          return `<${tag}${attrs}>`
        }
        return `<${tag}${attrs}>${childrenHtml}</${tag}>`
      }
      return node.childNodes.map(serialize).join("")
    }
    return this.childNodes.map(serialize).join("")
  }

  set innerHTML(html: string) {
    this.childNodes.forEach((child) => {
      child.parentNode = null
    })
    this.childNodes = []
    if (html) {
      parseHtmlIntoNode(this, String(html), this.ownerDocument)
    }
  }

  addEventListener(type: string, listener: (event: unknown) => void): void {
    let set = this.eventListeners.get(type)
    if (!set) {
      set = new Set()
      this.eventListeners.set(type, set)
    }
    set.add(listener)
  }

  removeEventListener(type: string, listener: (event: unknown) => void): void {
    this.eventListeners.get(type)?.delete(listener)
  }

  dispatchEvent(event: {
    type: string
    target?: unknown
    currentTarget?: unknown
    propagationStopped?: boolean
    preventDefault?: () => void
    stopPropagation?: () => void
    [key: string]: unknown
  }): boolean {
    if (!event.target) event.target = this
    if (!event.preventDefault) event.preventDefault = () => {}
    if (!event.stopPropagation) {
      event.stopPropagation = () => {
        event.propagationStopped = true
      }
    }

    const path: MockNode[] = []
    let cursor: MockNode | null = this
    while (cursor) {
      path.push(cursor)
      cursor = cursor.parentNode
    }

    // 捕获阶段（先触发 document 捕获监听）
    const root = path[path.length - 1]
    if (root instanceof MockDocument) {
      root.dispatchCaptureEvent(event)
    }

    for (const node of path) {
      if (event.propagationStopped) break
      if (node instanceof MockElement) {
        event.currentTarget = node
        node.eventListeners.get(event.type)?.forEach((listener) => {
          if (!event.propagationStopped) {
            listener(event)
          }
        })
      } else if (node instanceof MockShadowRoot) {
        node.dispatchEvent(event)
      } else if (node instanceof MockDocument) {
        node.dispatchEvent(event)
      }
    }

    return true
  }

  scrollTo(options?: { top?: number } | number): void {
    if (typeof options === "number") {
      this.scrollTop = options
    } else if (options && typeof options.top === "number") {
      this.scrollTop = options.top
    }
  }

  setBoundingClientRect(rect: Partial<DOMRect>): void {
    this._boundingRect = { ...(this._boundingRect || {}), ...rect }
  }

  getBoundingClientRect(): DOMRect {
    if (this._boundingRect) {
      const top = this._boundingRect.top ?? this._boundingRect.y ?? this.offsetTop
      const left = this._boundingRect.left ?? this._boundingRect.x ?? 0
      const width =
        this._boundingRect.width ??
        (this._boundingRect.right !== undefined ? this._boundingRect.right - left : 100)
      const height =
        this._boundingRect.height ??
        (this._boundingRect.bottom !== undefined ? this._boundingRect.bottom - top : 20)
      const right = this._boundingRect.right ?? left + width
      const bottom = this._boundingRect.bottom ?? top + height
      return {
        top,
        left,
        right,
        bottom,
        width,
        height,
        x: this._boundingRect.x ?? left,
        y: this._boundingRect.y ?? top,
        toJSON: () => ({}),
      } as DOMRect
    }

    return {
      top: this.offsetTop,
      left: 0,
      right: 100,
      bottom: this.offsetTop + 20,
      width: 100,
      height: 20,
      x: 0,
      y: this.offsetTop,
      toJSON: () => ({}),
    } as DOMRect
  }

  getClientRects(): DOMRect[] {
    return [this.getBoundingClientRect()]
  }

  override cloneNode(deep = false): MockElement {
    const clone = new MockElement(this.tagName.toLowerCase(), this.ownerDocument)
    this.attrs.forEach((value, key) => {
      clone.setAttribute(key, value)
    })
    if (deep) {
      for (const child of this.childNodes) {
        clone.appendChild(child.cloneNode(true))
      }
    }
    return clone
  }

  get id(): string {
    return this.attrs.get("id") || ""
  }

  set id(value: string) {
    this.setAttribute("id", value)
  }

  get className(): string {
    return this.attrs.get("class") || ""
  }

  set className(value: string) {
    this.setAttribute("class", value)
  }

  get title(): string {
    return this.attrs.get("title") || ""
  }

  set title(value: string) {
    this.setAttribute("title", value)
  }

  get href(): string {
    return this.attrs.get("href") || ""
  }

  set href(value: string) {
    this.setAttribute("href", value)
  }

  get rel(): string {
    return this.attrs.get("rel") || ""
  }

  set rel(value: string) {
    this.setAttribute("rel", value)
  }

  get children(): MockElement[] {
    return this.childNodes.filter((child): child is MockElement => child instanceof MockElement)
  }

  get childElementCount(): number {
    return this.children.length
  }

  get firstElementChild(): MockElement | null {
    return this.children[0] || null
  }

  get nextElementSibling(): MockElement | null {
    let cursor = this.nextSibling
    while (cursor) {
      if (cursor instanceof MockElement) return cursor
      cursor = cursor.nextSibling
    }
    return null
  }

  getAttribute(name: string): string | null {
    return this.attrs.has(name) ? this.attrs.get(name) ?? null : null
  }

  setAttribute(name: string, value: string): void {
    this.attrs.set(name, String(value))
    if (name === "class") {
      this.classList.syncFromString(String(value))
    }
  }

  hasAttribute(name: string): boolean {
    return this.attrs.has(name)
  }

  getAttributeNames(): string[] {
    return Array.from(this.attrs.keys())
  }

  removeAttribute(name: string): void {
    this.attrs.delete(name)
    if (name === "class") {
      this.classList.syncFromString("")
    }
  }

  matches(selector: string): boolean {
    return matchesSelectorList(this, selector)
  }

  closest(selector: string): MockElement | null {
    let cursor: MockNode | null = this
    while (cursor) {
      if (cursor instanceof MockElement && cursor.matches(selector)) {
        return cursor
      }
      cursor = cursor.parentNode
    }
    return null
  }

  querySelectorAll<T extends MockElement = MockElement>(selector: string): T[] {
    assertSupportedSelector(this.ownerDocument, selector)
    const results: T[] = []
    const walk = (node: MockNode) => {
      for (const child of node.childNodes) {
        if (child instanceof MockElement) {
          if (child.matches(selector)) {
            results.push(child as T)
          }
          walk(child)
        }
      }
    }
    walk(this)
    return results
  }

  querySelector<T extends MockElement = MockElement>(selector: string): T | null {
    return this.querySelectorAll<T>(selector)[0] || null
  }
}

export interface RecordedObserverEntry {
  target: unknown
  options?: MutationObserverInit
  callback: MutationCallback
  disconnected: boolean
}

export interface RecordedResizeObserverEntry {
  targets: Set<unknown>
  callback: ResizeObserverCallback
  disconnected: boolean
}

export interface MockDomEnv {
  window: MockWindow
  document: MockDocument
  observers: RecordedObserverEntry[]
  resizeObservers: RecordedResizeObserverEntry[]
  emitMutations: (target: unknown, records: Array<Partial<MutationRecord>>) => void
  emitResize: (
    target: MockElement,
    options?: {
      contentRect?: Partial<DOMRectReadOnly>
      borderBoxSize?: Array<{ inlineSize: number; blockSize: number }>
    },
  ) => void
  install: () => () => void
}

export class MockDocument extends MockNode {
  documentElement: MockElement
  head: MockElement
  body: MockElement | null
  defaultView: MockWindow | null = null
  visibilityState: DocumentVisibilityState = "visible"
  unsupportedSelectorMatcher?: (selector: string) => boolean
  private _hiddenOverride: boolean | null = null
  private eventListeners = new Map<string, Set<(event: unknown) => void>>()
  private captureListeners = new Map<string, Set<(event: unknown) => void>>()
  hasFocus = (): boolean => true

  constructor(withBody = true) {
    super(MockNode.DOCUMENT_NODE, null)
    this.ownerDocument = this
    this.documentElement = new MockElement("html", this)
    this.appendChild(this.documentElement)
    this.head = new MockElement("head", this)
    this.documentElement.appendChild(this.head)
    if (withBody) {
      this.body = new MockElement("body", this)
      this.documentElement.appendChild(this.body)
    } else {
      this.body = null
    }
  }

  get hidden(): boolean {
    if (this._hiddenOverride !== null) return this._hiddenOverride
    return this.visibilityState === "hidden"
  }

  set hidden(value: boolean) {
    this._hiddenOverride = value
    this.visibilityState = value ? "hidden" : "visible"
  }

  addEventListener(
    type: string,
    listener: (event: unknown) => void,
    options?: boolean | AddEventListenerOptions,
  ): void {
    const capture = typeof options === "boolean" ? options : Boolean(options?.capture)
    const map = capture ? this.captureListeners : this.eventListeners
    let set = map.get(type)
    if (!set) {
      set = new Set()
      map.set(type, set)
    }
    set.add(listener)
  }

  removeEventListener(
    type: string,
    listener: (event: unknown) => void,
    options?: boolean | EventListenerOptions,
  ): void {
    const capture = typeof options === "boolean" ? options : Boolean(options?.capture)
    const map = capture ? this.captureListeners : this.eventListeners
    map.get(type)?.delete(listener)
  }

  dispatchCaptureEvent(event: {
    type: string
    propagationStopped?: boolean
    [key: string]: unknown
  }): void {
    this.captureListeners.get(event.type)?.forEach((listener) => {
      if (!event.propagationStopped) {
        listener(event)
      }
    })
  }

  dispatchEvent(event: {
    type: string
    propagationStopped?: boolean
    [key: string]: unknown
  }): void {
    this.eventListeners.get(event.type)?.forEach((listener) => {
      if (!event.propagationStopped) {
        listener(event)
      }
    })
  }

  getElementById(id: string): MockElement | null {
    return this.querySelector(`#${id}`)
  }

  createElement(tagName: string): MockElement {
    return new MockElement(tagName, this)
  }

  createElementNS(_namespaceURI: string, qualifiedName: string): MockElement {
    return new MockElement(qualifiedName, this)
  }

  createDocumentFragment(): MockNode {
    return new MockNode(MockNode.DOCUMENT_FRAGMENT_NODE, this)
  }

  createTextNode(text: string): MockText {
    return new MockText(text, this)
  }

  createTreeWalker(
    root: MockNode,
    _whatToShow?: number,
    filter?: { acceptNode?: (node: MockNode) => number } | null,
  ): { nextNode: () => MockNode | null } {
    const accepted: MockNode[] = []
    const walk = (node: MockNode) => {
      for (const child of node.childNodes) {
        if (child instanceof MockText) {
          const decision = filter?.acceptNode ? filter.acceptNode(child) : 1
          if (decision === 1) {
            accepted.push(child)
          }
        }
        walk(child)
      }
    }
    walk(root)
    let index = 0
    return {
      nextNode: () => {
        if (index >= accepted.length) return null
        return accepted[index++]
      },
    }
  }

  querySelector(selector: string): MockElement | null {
    return this.documentElement.querySelector(selector)
  }

  querySelectorAll(selector: string): MockElement[] {
    return this.documentElement.querySelectorAll(selector)
  }
}

export interface MockWindow {
  document: MockDocument
  Node: typeof MockNode
  Element: typeof MockElement
  Text: typeof MockText
  MutationObserver: typeof MutationObserver
  location: {
    href: string
    origin: string
    pathname: string
    reload: () => void
  }
  addEventListener: (type: string, listener: (event: unknown) => void) => void
  removeEventListener: (type: string, listener: (event: unknown) => void) => void
  dispatchEvent: (event: { type: string; [key: string]: unknown }) => void
  postMessage: (data: unknown) => void
  setTimeout: typeof globalThis.setTimeout
  clearTimeout: typeof globalThis.clearTimeout
  setInterval: typeof globalThis.setInterval
  clearInterval: typeof globalThis.clearInterval
  requestAnimationFrame: (callback: FrameRequestCallback) => number
  cancelAnimationFrame: (handle: number) => void
  innerWidth: number
  innerHeight: number
  visualViewport: {
    width: number
    height: number
    addEventListener: (type: string, listener: (event: unknown) => void) => void
    removeEventListener: (type: string, listener: (event: unknown) => void) => void
  }
  getComputedStyle: (element: MockElement) => {
    display: string
    visibility: string
    opacity: string
    backgroundColor: string
    getPropertyValue: (prop: string) => string
  }
  matchMedia: (query: string) => MediaQueryList
  scrollY: number
  [key: string]: unknown
}

export function createMockDomEnv(
  options: {
    withBody?: boolean
    url?: string
    unsupportedSelectorMatcher?: (selector: string) => boolean
  } = {},
): MockDomEnv {
  const {
    withBody = true,
    url = "https://chatgpt.com/c/test-session",
    unsupportedSelectorMatcher,
  } = options
  const parsedUrl = new URL(url)
  const document = new MockDocument(withBody)
  document.unsupportedSelectorMatcher = unsupportedSelectorMatcher
  const observers: RecordedObserverEntry[] = []
  const resizeObservers: RecordedResizeObserverEntry[] = []
  const eventListeners = new Map<string, Set<(event: unknown) => void>>()
  const visualViewportListeners = new Map<string, Set<(event: unknown) => void>>()

  class MockMutationObserverImpl implements MutationObserver {
    private entry: RecordedObserverEntry

    constructor(callback: MutationCallback) {
      this.entry = {
        target: null,
        callback,
        disconnected: false,
      }
      observers.push(this.entry)
    }

    observe(target: Node, observeOptions?: MutationObserverInit): void {
      this.entry.target = target
      this.entry.options = observeOptions
      this.entry.disconnected = false
    }

    disconnect(): void {
      this.entry.disconnected = true
    }

    takeRecords(): MutationRecord[] {
      return []
    }
  }

  const windowObj: MockWindow = {
    document,
    Node: MockNode,
    Element: MockElement,
    Text: MockText,
    MutationObserver: MockMutationObserverImpl as unknown as typeof MutationObserver,
    location: {
      href: parsedUrl.href,
      origin: parsedUrl.origin,
      pathname: parsedUrl.pathname,
      reload: () => {},
    },
    addEventListener: (type: string, listener: (event: unknown) => void) => {
      let set = eventListeners.get(type)
      if (!set) {
        set = new Set()
        eventListeners.set(type, set)
      }
      set.add(listener)
    },
    removeEventListener: (type: string, listener: (event: unknown) => void) => {
      eventListeners.get(type)?.delete(listener)
    },
    dispatchEvent: (event: { type: string; [key: string]: unknown }) => {
      eventListeners.get(event.type)?.forEach((listener) => listener(event))
    },
    postMessage: (data: unknown) => {
      eventListeners.get("message")?.forEach((listener) => listener({ data, source: windowObj }))
    },
    setTimeout: ((...args: Parameters<typeof globalThis.setTimeout>) =>
      globalThis.setTimeout(...args)) as typeof globalThis.setTimeout,
    clearTimeout: ((...args: Parameters<typeof globalThis.clearTimeout>) =>
      globalThis.clearTimeout(...args)) as typeof globalThis.clearTimeout,
    setInterval: ((...args: Parameters<typeof globalThis.setInterval>) =>
      globalThis.setInterval(...args)) as typeof globalThis.setInterval,
    clearInterval: ((...args: Parameters<typeof globalThis.clearInterval>) =>
      globalThis.clearInterval(...args)) as typeof globalThis.clearInterval,
    requestAnimationFrame: (callback: FrameRequestCallback) =>
      globalThis.setTimeout(() => callback(Date.now()), 16) as unknown as number,
    cancelAnimationFrame: (handle: number) => {
      globalThis.clearTimeout(handle as unknown as ReturnType<typeof globalThis.setTimeout>)
    },
    innerWidth: 1440,
    innerHeight: 900,
    visualViewport: {
      width: 1440,
      height: 900,
      addEventListener: (type: string, listener: (event: unknown) => void) => {
        let set = visualViewportListeners.get(type)
        if (!set) {
          set = new Set()
          visualViewportListeners.set(type, set)
        }
        set.add(listener)
      },
      removeEventListener: (type: string, listener: (event: unknown) => void) => {
        visualViewportListeners.get(type)?.delete(listener)
      },
    },
    getComputedStyle: (element: MockElement) => ({
      display: element.style.getPropertyValue("display") || "block",
      visibility: element.style.getPropertyValue("visibility") || "visible",
      opacity: element.style.getPropertyValue("opacity") || "1",
      backgroundColor: element.style.getPropertyValue("background-color") || "rgba(0, 0, 0, 0)",
      getPropertyValue: (prop: string) => element.style.getPropertyValue(prop) || "",
    }),
    matchMedia: (query: string) =>
      ({
        matches: false,
        media: query,
        onchange: null,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
        dispatchEvent: () => false,
      }) as unknown as MediaQueryList,
    scrollY: 0,
  }

  document.defaultView = windowObj

  class MockResizeObserverImpl implements ResizeObserver {
    private entry: RecordedResizeObserverEntry

    constructor(callback: ResizeObserverCallback) {
      this.entry = {
        targets: new Set(),
        callback,
        disconnected: false,
      }
      resizeObservers.push(this.entry)
    }

    observe(target: Element): void {
      this.entry.disconnected = false
      this.entry.targets.add(target)
    }

    unobserve(target: Element): void {
      this.entry.targets.delete(target)
    }

    disconnect(): void {
      this.entry.disconnected = true
      this.entry.targets.clear()
    }
  }

  const emitResize = (
    target: MockElement,
    resizeOptions?: {
      contentRect?: Partial<DOMRectReadOnly>
      borderBoxSize?: Array<{ inlineSize: number; blockSize: number }>
    },
  ) => {
    const rect = target.getBoundingClientRect()
    const contentRect = {
      top: rect.top,
      left: rect.left,
      right: rect.right,
      bottom: rect.bottom,
      width: rect.width,
      height: rect.height,
      x: rect.x,
      y: rect.y,
      toJSON: () => ({}),
      ...(resizeOptions?.contentRect || {}),
    } as DOMRectReadOnly

    const borderBoxSize = resizeOptions?.borderBoxSize ?? [
      { inlineSize: rect.width, blockSize: rect.height },
    ]

    const resizeEntry = {
      target: target as unknown as Element,
      contentRect,
      borderBoxSize,
      contentBoxSize: [{ inlineSize: contentRect.width, blockSize: contentRect.height }],
      devicePixelContentBoxSize: [{ inlineSize: contentRect.width, blockSize: contentRect.height }],
    } as unknown as ResizeObserverEntry

    for (const entry of [...resizeObservers]) {
      if (entry.disconnected || !entry.targets.has(target)) continue
      entry.callback([resizeEntry], undefined as unknown as ResizeObserver)
    }
  }

  const isDescendantOrSelf = (node: unknown, ancestor: unknown): boolean => {
    if (node === ancestor) return true
    let cursor = (node as { parentNode?: unknown } | null)?.parentNode ?? null
    while (cursor) {
      if (cursor === ancestor) return true
      cursor = (cursor as { parentNode?: unknown }).parentNode ?? null
    }
    return false
  }

  const emitMutations = (target: unknown, records: Array<Partial<MutationRecord>>) => {
    const normalizedRecords = records.map((record) => ({
      type: record.type ?? "childList",
      target: (record.target ?? target) as Node,
      addedNodes: (record.addedNodes ?? []) as unknown as NodeList,
      removedNodes: (record.removedNodes ?? []) as unknown as NodeList,
      previousSibling: null,
      nextSibling: null,
      attributeName: record.attributeName ?? null,
      attributeNamespace: null,
      oldValue: record.oldValue ?? null,
    })) as MutationRecord[]

    for (const entry of [...observers]) {
      if (entry.disconnected) continue
      const matchesTarget =
        entry.target === target ||
        (Boolean(entry.options?.subtree) && isDescendantOrSelf(target, entry.target))
      if (matchesTarget) {
        entry.callback(normalizedRecords, undefined as unknown as MutationObserver)
      }
    }
  }

  return {
    window: windowObj,
    document,
    observers,
    resizeObservers,
    emitMutations,
    emitResize,
    install: () => {
      const g = globalThis as Record<string, unknown>
      class MockCustomEvent {
        type: string
        detail: unknown
        constructor(type: string, init?: { detail?: unknown }) {
          this.type = type
          this.detail = init?.detail
        }
      }
      class MockDOMRect {
        x: number
        y: number
        width: number
        height: number
        top: number
        right: number
        bottom: number
        left: number
        constructor(x = 0, y = 0, width = 0, height = 0) {
          this.x = x
          this.y = y
          this.left = x
          this.top = y
          this.width = width
          this.height = height
          this.right = x + width
          this.bottom = y + height
        }
        toJSON() {
          return {}
        }
      }
      const globals: Record<string, unknown> = {
        window: windowObj,
        document,
        Document: MockDocument,
        Node: MockNode,
        Element: MockElement,
        HTMLElement: MockElement,
        HTMLButtonElement: MockElement,
        HTMLDivElement: MockElement,
        HTMLStyleElement: MockElement,
        SVGElement: MockElement,
        ShadowRoot: MockShadowRoot,
        Text: MockText,
        CustomEvent: MockCustomEvent,
        MutationObserver: MockMutationObserverImpl,
        ResizeObserver: MockResizeObserverImpl,
        getComputedStyle: windowObj.getComputedStyle,
        requestAnimationFrame: windowObj.requestAnimationFrame,
        cancelAnimationFrame: windowObj.cancelAnimationFrame,
        ...(typeof g.DOMRect === "undefined" ? { DOMRect: MockDOMRect } : {}),
        NodeFilter: {
          SHOW_TEXT: 4,
          FILTER_ACCEPT: 1,
          FILTER_REJECT: 2,
          FILTER_SKIP: 3,
        },
      }
      const backups = new Map<string, { had: boolean; value: unknown }>()
      Object.keys(globals).forEach((key) => {
        backups.set(key, { had: key in g, value: g[key] })
        g[key] = globals[key]
      })

      return () => {
        Object.keys(globals).forEach((key) => {
          const backup = backups.get(key)
          if (backup?.had) {
            g[key] = backup.value
          } else {
            delete g[key]
          }
        })
      }
    },
  }
}
