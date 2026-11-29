const YUANBAO_HOSTNAME = "yuanbao.tencent.com"
const YUANBAO_CANVAS_SELECTOR = "#yuanbao-canvas-container, #yb-canvas-container"
// 显式展开两个容器的后代选择器，避免 CSS 逗号优先级低于后代组合符导致漏匹配 #yuanbao-canvas-container .monaco-editor
const YUANBAO_MONACO_EDITOR_SELECTOR =
  "#yuanbao-canvas-container .monaco-editor, #yb-canvas-container .monaco-editor"

interface MonacoEditorWrapOptions {
  wordWrap: "on"
  scrollBeyondLastColumn: number
  wrappingIndent: "same"
  scrollbar: {
    horizontal: "hidden"
  }
}

interface MonacoEditorLike {
  getDomNode?: () => HTMLElement | null
  updateOptions?: (options: MonacoEditorWrapOptions) => void
  layout?: () => void
  onDidDispose?: (listener: () => void) => { dispose?: () => void }
}

type MonacoCreate = (...args: unknown[]) => MonacoEditorLike

interface PatchedMonacoCreate extends MonacoCreate {
  __ophelYuanbaoMonacoWrapPatched?: boolean
}

interface MonacoEditorNamespaceLike {
  create?: MonacoCreate
  getEditors?: () => MonacoEditorLike[]
}

export interface YuanbaoMonacoWrapWindow extends Window {
  __ophelYuanbaoMonacoWrapInitialized?: boolean
  HTMLElement: typeof HTMLElement
  MutationObserver: typeof MutationObserver
  ResizeObserver?: typeof ResizeObserver
  monaco?: {
    editor?: MonacoEditorNamespaceLike
  }
}

export function installYuanbaoMonacoWrap(pageWindow: YuanbaoMonacoWrapWindow): void {
  if (pageWindow.__ophelYuanbaoMonacoWrapInitialized) return
  if (pageWindow.location.hostname !== YUANBAO_HOSTNAME) return

  pageWindow.__ophelYuanbaoMonacoWrapInitialized = true
  pageWindow.document.documentElement.setAttribute("data-ophel-yuanbao-monaco-wrap", "1")

  const trackedEditors = new Set<MonacoEditorLike>()
  const appliedEditors = new WeakSet<MonacoEditorLike>()
  const resizeObservedElements = new WeakSet<Element>()
  const attrObservedElements = new WeakSet<Element>()
  let resizeObserver: ResizeObserver | null = null
  let canvasAttrObserver: MutationObserver | null = null
  let scheduled = false
  let monacoPatched = false
  let monacoPollId: number | null = null

  const isHTMLElement = (value: unknown): value is HTMLElement => {
    return value instanceof pageWindow.HTMLElement
  }

  const isEditorInYuanbaoCanvas = (editor: MonacoEditorLike): boolean => {
    const domNode = editor.getDomNode?.()
    return isHTMLElement(domNode) && domNode.closest(YUANBAO_CANVAS_SELECTOR) !== null
  }

  const applyEditor = (editor: MonacoEditorLike): void => {
    if (!isEditorInYuanbaoCanvas(editor)) return

    if (!appliedEditors.has(editor)) {
      editor.updateOptions?.({
        wordWrap: "on",
        scrollBeyondLastColumn: 0,
        wrappingIndent: "same",
        scrollbar: {
          horizontal: "hidden",
        },
      })
      appliedEditors.add(editor)
    }

    editor.layout?.()
  }

  const trackEditor = (editor: MonacoEditorLike): void => {
    if (trackedEditors.has(editor)) return

    trackedEditors.add(editor)
    editor.onDidDispose?.(() => {
      trackedEditors.delete(editor)
    })
  }

  const collectExistingEditors = (): void => {
    const editors = pageWindow.monaco?.editor?.getEditors?.()
    if (!Array.isArray(editors)) return

    editors.forEach(trackEditor)
  }

  const onCanvasActivity = (): void => {
    ensureMonacoPoll()
    scheduleRefresh()
  }

  const syncContainerObservers = (): void => {
    const targets = pageWindow.document.querySelectorAll(
      `${YUANBAO_CANVAS_SELECTOR}, ${YUANBAO_MONACO_EDITOR_SELECTOR}`,
    )
    if (targets.length === 0) return

    if (pageWindow.ResizeObserver) {
      resizeObserver ||= new pageWindow.ResizeObserver(onCanvasActivity)
    }
    canvasAttrObserver ||= new pageWindow.MutationObserver(onCanvasActivity)

    targets.forEach((element) => {
      if (resizeObserver && !resizeObservedElements.has(element)) {
        resizeObservedElements.add(element)
        resizeObserver.observe(element)
      }
      if (!attrObservedElements.has(element)) {
        attrObservedElements.add(element)
        canvasAttrObserver?.observe(element, {
          attributes: true,
          attributeFilter: ["class", "style", "hidden"],
          subtree: false,
        })
      }
    })
  }

  const refresh = (): void => {
    patchMonacoCreate()
    collectExistingEditors()
    trackedEditors.forEach(applyEditor)
    syncContainerObservers()
  }

  function scheduleRefresh(): void {
    if (scheduled) return

    scheduled = true
    pageWindow.setTimeout(() => {
      scheduled = false
      refresh()
    }, 80)
  }

  const MONACO_WATCH_MAX_ATTEMPTS = 30
  let monacoPollAttempts = 0

  const stopMonacoPoll = (): void => {
    if (monacoPollId !== null) {
      pageWindow.clearInterval(monacoPollId)
      monacoPollId = null
    }
    monacoPollAttempts = 0
  }

  const ensureMonacoPoll = (): void => {
    if (monacoPatched || monacoPollId !== null) return
    monacoPollAttempts = 0
    monacoPollId = pageWindow.setInterval(() => {
      monacoPollAttempts += 1
      patchMonacoCreate()
      if (monacoPatched) {
        refresh()
        return
      }
      if (monacoPollAttempts >= MONACO_WATCH_MAX_ATTEMPTS) {
        stopMonacoPoll()
      }
    }, 500)
  }

  const hasCanvasOrMonacoNode = (node: Node): boolean => {
    if (!isHTMLElement(node)) return false
    if (node.matches(`${YUANBAO_CANVAS_SELECTOR}, ${YUANBAO_MONACO_EDITOR_SELECTOR}`)) {
      return true
    }
    return (
      node.childElementCount > 0 &&
      node.querySelector(`${YUANBAO_CANVAS_SELECTOR}, ${YUANBAO_MONACO_EDITOR_SELECTOR}`) !== null
    )
  }

  function patchMonacoCreate(): void {
    const editorNamespace = pageWindow.monaco?.editor
    const currentCreate = editorNamespace?.create as PatchedMonacoCreate | undefined
    if (!editorNamespace || !currentCreate || currentCreate.__ophelYuanbaoMonacoWrapPatched) {
      return
    }

    const patchedCreate = function (this: unknown, ...args: unknown[]): MonacoEditorLike {
      const editor = currentCreate.apply(this, args)
      trackEditor(editor)
      scheduleRefresh()
      return editor
    } as PatchedMonacoCreate

    patchedCreate.__ophelYuanbaoMonacoWrapPatched = true
    editorNamespace.create = patchedCreate
    monacoPatched = true
    stopMonacoPoll()
  }

  const observer = new pageWindow.MutationObserver((mutations) => {
    // 仅观察主文档 childList 新增（避免全页 class/style 属性变更唤醒回调），
    // 已挂载 Canvas/Monaco 容器的原地显隐切换由仅盯住容器自身的 canvasAttrObserver + ResizeObserver 捕获。
    for (const mutation of mutations) {
      for (const node of mutation.addedNodes) {
        if (hasCanvasOrMonacoNode(node)) {
          onCanvasActivity()
          return
        }
      }
    }
  })
  observer.observe(pageWindow.document.documentElement, {
    childList: true,
    subtree: true,
  })

  if (
    pageWindow.monaco?.editor ||
    pageWindow.document.querySelector(
      `${YUANBAO_CANVAS_SELECTOR}, ${YUANBAO_MONACO_EDITOR_SELECTOR}`,
    )
  ) {
    refresh()
    ensureMonacoPoll()
  }
}
