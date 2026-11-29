import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import {
  CHATGPT_CM_BATCH_MOUNT_TOGGLE_MESSAGE,
  installChatGptCmBatchMount,
  type ChatGptCmBatchMountWindow,
} from "~core/chatgpt-cm-batch-mount"
import { createMockDomEnv, type MockDomEnv } from "../../test-utils/mocks"

describe("chatgpt-cm-batch-mount (B1)", () => {
  let domEnv: MockDomEnv
  let restoreDom: () => void

  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    restoreDom?.()
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  const createEditorStub = (doc: MockDomEnv["document"], initialized = false) => {
    const editor = doc.createElement("div")
    if (initialized) {
      editor.className = "cm-editor"
    }
    const announced = doc.createElement("div")
    announced.className = "cm-announced"
    const scroller = doc.createElement("div")
    scroller.className = "cm-scroller"
    editor.appendChild(announced)
    editor.appendChild(scroller)
    return editor
  }

  it("observes documentElement with subtree: false when body is not ready yet", () => {
    domEnv = createMockDomEnv({ withBody: false })
    restoreDom = domEnv.install()

    installChatGptCmBatchMount(domEnv.window as unknown as ChatGptCmBatchMountWindow)

    const bootObserver = domEnv.observers.find(
      (entry) => entry.target === domEnv.document.documentElement,
    )
    expect(bootObserver).toBeDefined()
    expect(bootObserver?.options).toEqual({ childList: true, subtree: false })
    expect(bootObserver?.disconnected).toBe(false)

    // 挂载 body 后 bootObserver 应断开并转为启动 body 的 leakObserver
    const body = domEnv.document.createElement("body")
    domEnv.document.body = body
    domEnv.document.documentElement.appendChild(body)
    domEnv.emitMutations(domEnv.document.documentElement, [
      { addedNodes: [body as unknown as Node] as unknown as NodeList },
    ])

    expect(bootObserver?.disconnected).toBe(true)
    const leakObserver = domEnv.observers.find((entry) => entry.target === body)
    expect(leakObserver).toBeDefined()
    expect(leakObserver?.disconnected).toBe(false)
  })

  it("restarts leak watch when toggled off and re-enabled before any interception or stale state", () => {
    domEnv = createMockDomEnv({ withBody: true })
    restoreDom = domEnv.install()

    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {})
    const pageWindow = domEnv.window as unknown as ChatGptCmBatchMountWindow

    installChatGptCmBatchMount(pageWindow)

    const initialLeakObserver = domEnv.observers.find(
      (entry) => entry.target === domEnv.document.body,
    )
    expect(initialLeakObserver).toBeDefined()
    expect(initialLeakObserver?.disconnected).toBe(false)

    // 关闭开关应断开 leakObserver
    domEnv.window.postMessage({
      type: CHATGPT_CM_BATCH_MOUNT_TOGGLE_MESSAGE,
      enabled: false,
    })
    expect(initialLeakObserver?.disconnected).toBe(true)
    expect(pageWindow.__ophelChatGptCmBatchMount?.state().enabled).toBe(false)

    // 重新开启开关应重新建立 leakObserver 并可继续检测 leaked
    domEnv.window.postMessage({
      type: CHATGPT_CM_BATCH_MOUNT_TOGGLE_MESSAGE,
      enabled: true,
    })
    expect(pageWindow.__ophelChatGptCmBatchMount?.state().enabled).toBe(true)

    const restartedLeakObserver = domEnv.observers.find(
      (entry) => entry.target === domEnv.document.body && !entry.disconnected,
    )
    expect(restartedLeakObserver).toBeDefined()
    expect(restartedLeakObserver).not.toBe(initialLeakObserver)

    // 注入 5 个未经过 appendChild 拦截的 .cm-editor，验证重启后的自检正常工作
    const leakedEditors = Array.from({ length: 5 }, () => {
      const editor = createEditorStub(domEnv.document, true)
      domEnv.document.body!.appendChild(editor)
      return editor
    })
    domEnv.emitMutations(domEnv.document.body, [
      { addedNodes: leakedEditors as unknown as NodeList },
    ])

    const state = pageWindow.__ophelChatGptCmBatchMount?.state()
    expect(state?.leaked).toBe(5)
    expect(state?.stale).toBe(true)
    expect(warnSpy).toHaveBeenCalledTimes(1)
  })

  it("intercepts uninitialized CodeMirror roots and batch-mounts them on next macrotask", () => {
    domEnv = createMockDomEnv({ withBody: true })
    restoreDom = domEnv.install()

    const pageWindow = domEnv.window as unknown as ChatGptCmBatchMountWindow
    installChatGptCmBatchMount(pageWindow)

    const container = domEnv.document.createElement("div")
    domEnv.document.body!.appendChild(container)

    const editor1 = createEditorStub(domEnv.document, false)
    const editor2 = createEditorStub(domEnv.document, false)

    // 通过被补丁的 Node.prototype.appendChild 挂载
    const protoAppend = domEnv.window.Node.prototype.appendChild
    protoAppend.call(container, editor1)
    protoAppend.call(container, editor2)

    // 同步阶段暂扣为游离节点，未进入 container.childNodes
    expect(container.childNodes).toHaveLength(0)
    expect(pageWindow.__ophelChatGptCmBatchMount?.state().queued).toBe(2)

    // 到下一个宏任务统一挂回
    vi.runAllTimers()

    expect(container.childNodes).toEqual([editor1, editor2])
    const state = pageWindow.__ophelChatGptCmBatchMount?.state()
    expect(state?.intercepted).toBe(2)
    expect(state?.mounted).toBe(2)
    expect(state?.batches).toBe(1)
    expect(state?.queued).toBe(0)
  })

  it("exits safely without throwing when document.body and document.documentElement are null", () => {
    domEnv = createMockDomEnv({ withBody: false })
    Object.defineProperty(domEnv.document, "documentElement", {
      value: null,
      configurable: true,
    })
    restoreDom = domEnv.install()

    const pageWindow = domEnv.window as unknown as ChatGptCmBatchMountWindow
    expect(() => installChatGptCmBatchMount(pageWindow)).not.toThrow()
    expect(domEnv.observers).toHaveLength(0)
  })

  it("does not restart leak watch on toggle re-enable when intercepted > 0 or stale === true", () => {
    // 场景 A：intercepted > 0 时关闭再开启不应重启 leakObserver
    domEnv = createMockDomEnv({ withBody: true })
    restoreDom = domEnv.install()

    const pageWindow = domEnv.window as unknown as ChatGptCmBatchMountWindow
    installChatGptCmBatchMount(pageWindow)

    const initialObserver = domEnv.observers.find((entry) => entry.target === domEnv.document.body)
    expect(initialObserver).toBeDefined()

    const container = domEnv.document.createElement("div")
    domEnv.document.body!.appendChild(container)
    const uninitializedEditor = createEditorStub(domEnv.document, false)
    domEnv.window.Node.prototype.appendChild.call(container, uninitializedEditor)
    vi.runAllTimers()
    expect(pageWindow.__ophelChatGptCmBatchMount?.state().intercepted).toBe(1)

    domEnv.window.postMessage({
      type: CHATGPT_CM_BATCH_MOUNT_TOGGLE_MESSAGE,
      enabled: false,
    })
    expect(initialObserver?.disconnected).toBe(true)

    const observersBeforeReenable = domEnv.observers.length
    domEnv.window.postMessage({
      type: CHATGPT_CM_BATCH_MOUNT_TOGGLE_MESSAGE,
      enabled: true,
    })
    expect(domEnv.observers.length).toBe(observersBeforeReenable)
    expect(
      domEnv.observers.some(
        (entry) => entry.target === domEnv.document.body && !entry.disconnected,
      ),
    ).toBe(false)

    restoreDom()

    // 场景 B：stale === true 时关闭再开启同样不应重启 leakObserver
    domEnv = createMockDomEnv({ withBody: true })
    restoreDom = domEnv.install()
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {})
    const staleWindow = domEnv.window as unknown as ChatGptCmBatchMountWindow
    installChatGptCmBatchMount(staleWindow)

    const leakedEditors = Array.from({ length: 5 }, () => {
      const editor = createEditorStub(domEnv.document, true)
      domEnv.document.body!.appendChild(editor)
      return editor
    })
    domEnv.emitMutations(domEnv.document.body, [
      { addedNodes: leakedEditors as unknown as NodeList },
    ])
    expect(staleWindow.__ophelChatGptCmBatchMount?.state().stale).toBe(true)
    expect(warnSpy).toHaveBeenCalledTimes(1)

    staleWindow.postMessage({
      type: CHATGPT_CM_BATCH_MOUNT_TOGGLE_MESSAGE,
      enabled: false,
    })
    const staleObserversCount = domEnv.observers.length
    staleWindow.postMessage({
      type: CHATGPT_CM_BATCH_MOUNT_TOGGLE_MESSAGE,
      enabled: true,
    })
    expect(domEnv.observers.length).toBe(staleObserversCount)
  })
})
