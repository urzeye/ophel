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

      const opMatch = expr.match(/^([a-zA-Z0-9_-]+)\s*(\*=|\^=|\$=|=)?\s*(?:"([^"]*)"|'([^']*)')?$/)
      if (!opMatch) return false
      const [, attrName, op, dqVal, sqVal] = opMatch
      const expected = dqVal ?? sqVal ?? ""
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

const matchesSelectorList = (element: MockElement, selectorList: string): boolean =>
  selectorList
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .some((single) => matchesSingleSelector(element, single))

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

  appendChild<T extends MockNode>(child: T): T {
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

  removeChild<T extends MockNode>(child: T): T {
    const index = this.childNodes.indexOf(child)
    if (index >= 0) {
      this.childNodes.splice(index, 1)
      child.parentNode = null
    }
    return child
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
}

export class MockElement extends MockNode {
  readonly tagName: string
  private attrs = new Map<string, string>()
  private styleProps = new Map<string, string>()
  readonly classList: MockClassList
  readonly dataset: Record<string, string> = {}
  readonly style: {
    colorScheme: string
    setProperty: (name: string, value: string) => void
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

  append(...nodes: MockNode[]): void {
    for (const node of nodes) {
      this.appendChild(node)
    }
  }
}

export interface RecordedObserverEntry {
  target: unknown
  options?: MutationObserverInit
  callback: MutationCallback
  disconnected: boolean
}

export interface MockDomEnv {
  window: MockWindow
  document: MockDocument
  observers: RecordedObserverEntry[]
  emitMutations: (target: unknown, records: Array<Partial<MutationRecord>>) => void
  install: () => () => void
}

export class MockDocument extends MockNode {
  documentElement: MockElement
  head: MockElement
  body: MockElement | null
  defaultView: MockWindow | null = null
  visibilityState: DocumentVisibilityState = "visible"
  private eventListeners = new Map<string, Set<(event: unknown) => void>>()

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

  dispatchEvent(event: { type: string; [key: string]: unknown }): void {
    this.eventListeners.get(event.type)?.forEach((listener) => listener(event))
  }

  getElementById(id: string): MockElement | null {
    return this.querySelector(`#${id}`)
  }

  createElement(tagName: string): MockElement {
    return new MockElement(tagName, this)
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
  scrollY: number
  [key: string]: unknown
}

export function createMockDomEnv(options: { withBody?: boolean; url?: string } = {}): MockDomEnv {
  const { withBody = true, url = "https://chatgpt.com/c/test-session" } = options
  const parsedUrl = new URL(url)
  const document = new MockDocument(withBody)
  const observers: RecordedObserverEntry[] = []
  const eventListeners = new Map<string, Set<(event: unknown) => void>>()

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
      eventListeners.get("message")?.forEach((listener) => listener({ data }))
    },
    setTimeout: ((...args: Parameters<typeof globalThis.setTimeout>) =>
      globalThis.setTimeout(...args)) as typeof globalThis.setTimeout,
    clearTimeout: ((...args: Parameters<typeof globalThis.clearTimeout>) =>
      globalThis.clearTimeout(...args)) as typeof globalThis.clearTimeout,
    setInterval: ((...args: Parameters<typeof globalThis.setInterval>) =>
      globalThis.setInterval(...args)) as typeof globalThis.setInterval,
    clearInterval: ((...args: Parameters<typeof globalThis.clearInterval>) =>
      globalThis.clearInterval(...args)) as typeof globalThis.clearInterval,
    scrollY: 0,
  }

  document.defaultView = windowObj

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
    emitMutations,
    install: () => {
      const g = globalThis as Record<string, unknown>
      const globals: Record<string, unknown> = {
        window: windowObj,
        document,
        Node: MockNode,
        Element: MockElement,
        Text: MockText,
        MutationObserver: MockMutationObserverImpl,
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
