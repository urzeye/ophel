import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { requestMermaidRender } from "~utils/mermaid-runtime"
import { createMockDomEnv, type MockDomEnv } from "../../test-utils/mocks"

const STARTED_EVENT = "OPHEL_ASSISTANT_MERMAID_RENDER_STARTED"
const RESPONSE_EVENT = "OPHEL_ASSISTANT_MERMAID_RENDER_RESPONSE"

describe("mermaid-runtime two-phase timeout & real assistant-mermaid-runner.js protocol (M10)", () => {
  let domEnv: MockDomEnv
  let restoreDom: () => void

  beforeEach(() => {
    vi.useFakeTimers()
    domEnv = createMockDomEnv({ withBody: true })
    restoreDom = domEnv.install()
  })

  afterEach(() => {
    restoreDom?.()
    vi.unstubAllGlobals()
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it("counts TIMEOUT_MS from STARTED_EVENT rather than enqueue time when queue heartbeats arrive (M10)", async () => {
    const renderPromise = requestMermaidRender({
      requestId: "req-queued",
      previewId: "preview-queued",
      source: "graph TD\nA-->B",
      theme: "default",
    })

    // 排队期间每 10s 收到一次前置任务心跳，累计推进 30s（远超 15s）不应提前超时
    for (let i = 0; i < 3; i++) {
      vi.advanceTimersByTime(10000)
      domEnv.window.postMessage({
        type: i % 2 === 0 ? STARTED_EVENT : RESPONSE_EVENT,
        requestId: `other-${i}`,
        success: true,
      })
    }

    // 第 30s 时本请求正式出队开始渲染，之后再过 5s 返回响应 -> 应正常 resolve
    domEnv.window.postMessage({
      type: STARTED_EVENT,
      requestId: "req-queued",
    })
    vi.advanceTimersByTime(5000)
    domEnv.window.postMessage({
      type: RESPONSE_EVENT,
      requestId: "req-queued",
      success: true,
    })

    await expect(renderPromise).resolves.toBeUndefined()
  })

  it("times out after 15s of rendering once STARTED_EVENT arrives, or after 15s of queue silence (M10)", async () => {
    // 1. 排队静默 15s（runner 挂死无任何心跳）-> 超时 reject
    const silentPromise = requestMermaidRender({
      requestId: "req-silent",
      previewId: "p1",
      source: "graph TD\nA-->B",
      theme: "default",
    })
    const silentExpect = expect(silentPromise).rejects.toThrow("Assistant Mermaid render timed out")
    await vi.advanceTimersByTimeAsync(15000)
    await silentExpect

    // 2. 收到 STARTED_EVENT 后超过 15s 未返回 RESPONSE_EVENT -> 超时 reject
    const stuckRenderPromise = requestMermaidRender({
      requestId: "req-stuck",
      previewId: "p2",
      source: "graph TD\nA-->B",
      theme: "default",
    })
    const stuckExpect = expect(stuckRenderPromise).rejects.toThrow(
      "Assistant Mermaid render timed out",
    )
    vi.advanceTimersByTime(5000)
    domEnv.window.postMessage({ type: STARTED_EVENT, requestId: "req-stuck" })
    await vi.advanceTimersByTimeAsync(15000)
    await stuckExpect

    // 3. AbortSignal 在排队期取消 -> 立即 reject AbortError
    const controller = new AbortController()
    const abortedPromise = requestMermaidRender(
      {
        requestId: "req-abort",
        previewId: "p3",
        source: "graph TD\nA-->B",
        theme: "default",
      },
      controller.signal,
    )
    controller.abort(new Error("user cancelled"))
    await expect(abortedPromise).rejects.toThrow("user cancelled")
  })

  it("real assistant-mermaid-runner.js emits STARTED_EVENT before rendering and uses MessageChannel batch yielding when document.hidden is true (M10)", async () => {
    // 切换回真实微任务/Promise，让真实的 MessageChannel 和 runner 队列自然调度
    vi.useRealTimers()

    const runnerPath = path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      "../../../assets/assistant-mermaid-runner.js",
    )
    const runnerCode = fs.readFileSync(runnerPath, "utf8")

    domEnv.document.hidden = true

    const events: Array<{ type: string; requestId?: string; success?: boolean }> = []
    domEnv.window.addEventListener("message", (ev) => {
      const payload = (ev as { data?: { type?: string; requestId?: string; success?: boolean } })
        .data
      if (payload?.type === STARTED_EVENT || payload?.type === RESPONSE_EVENT) {
        events.push({
          type: payload.type,
          requestId: payload.requestId,
          success: payload.success,
        })
      }
    })

    // 为 8 个图准备 preview 容器
    for (let i = 1; i <= 8; i++) {
      const preview = domEnv.document.createElement("div")
      preview.setAttribute("data-ophel-assistant-mermaid-preview-id", `preview-${i}`)
      preview.setAttribute("data-ophel-assistant-mermaid-render-token", `req-${i}`)
      domEnv.document.body!.appendChild(preview)
    }

    // 追踪后台 setTimeout(..., 0) 调用与 MessageChannel 构造次数
    const runnerSetTimeoutSpy = vi.fn(domEnv.window.setTimeout)
    let messageChannelCount = 0
    class SpyMessageChannel {
      port1: { onmessage: ((ev: unknown) => void) | null; close: () => void }
      port2: { postMessage: (msg: unknown) => void; close: () => void }
      constructor() {
        messageChannelCount += 1
        const inner = new MessageChannel()
        this.port1 = inner.port1 as unknown as {
          onmessage: ((ev: unknown) => void) | null
          close: () => void
        }
        this.port2 = inner.port2 as unknown as {
          postMessage: (msg: unknown) => void
          close: () => void
        }
      }
    }

    const runnerWindow = Object.assign(domEnv.window, {
      setTimeout: runnerSetTimeoutSpy,
      mermaid: {
        initialize: vi.fn(),
        parse: vi.fn().mockResolvedValue(true),
        render: vi.fn(async (id: string) => ({
          svg: `<svg data-render-id="${id}"><g></g></svg>`,
        })),
      },
    })

    class MockDOMParser {
      parseFromString(markup: string) {
        const container = domEnv.document.createElement("div")
        container.innerHTML = markup
        const svg = container.querySelector("svg")
        return {
          documentElement: svg,
          querySelector: (sel: string) =>
            sel === "parsererror" ? null : container.querySelector(sel),
        }
      }
    }

    const importNodeOrig = (node: Node) =>
      (node as { cloneNode: (deep: boolean) => Node }).cloneNode(true)
    Object.assign(domEnv.document, { importNode: importNodeOrig })

    // 在隔离作用域执行真实 assets/assistant-mermaid-runner.js
    const runRunner = new Function(
      "window",
      "document",
      "Element",
      "DOMParser",
      "MessageChannel",
      runnerCode,
    )
    runRunner(runnerWindow, domEnv.document, globalThis.Element, MockDOMParser, SpyMessageChannel)

    // 连续投递 8 个后台渲染请求
    const requests = Array.from({ length: 8 }, (_, idx) =>
      requestMermaidRender({
        requestId: `req-${idx + 1}`,
        previewId: `preview-${idx + 1}`,
        source: "graph TD\nA-->B",
        theme: "default",
        allowShadowLookup: false,
      }),
    )

    await Promise.all(requests)

    // 验证每个请求都先发 STARTED_EVENT 再发 RESPONSE_EVENT
    for (let i = 1; i <= 8; i++) {
      const startIdx = events.findIndex(
        (e) => e.type === STARTED_EVENT && e.requestId === `req-${i}`,
      )
      const respIdx = events.findIndex(
        (e) => e.type === RESPONSE_EVENT && e.requestId === `req-${i}` && e.success === true,
      )
      expect(startIdx).toBeGreaterThanOrEqual(0)
      expect(respIdx).toBeGreaterThan(startIdx)
    }

    // 验证 document.hidden = true 下通过 MessageChannel 让帧且零调用 setTimeout(..., 0)
    expect(messageChannelCount).toBeGreaterThanOrEqual(1)
    expect(runnerSetTimeoutSpy).not.toHaveBeenCalled()
  })
})
