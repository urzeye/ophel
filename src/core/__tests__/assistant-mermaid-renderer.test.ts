import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { SiteAdapter } from "~adapters/base"
import {
  createMockChromeEnv,
  createMockDomEnv,
  createMockGmEnv,
  type MockChromeEnv,
  type MockDomEnv,
  type MockGmEnv,
} from "../../test-utils/mocks"

describe("AssistantMermaidRenderer generation deferral scope (H12)", () => {
  let domEnv: MockDomEnv
  let chromeEnv: MockChromeEnv
  let gmEnv: MockGmEnv
  let restoreDom: () => void
  let restoreChrome: () => void
  let restoreGm: () => void

  beforeEach(() => {
    vi.useFakeTimers()
    domEnv = createMockDomEnv({ withBody: true })
    chromeEnv = createMockChromeEnv()
    gmEnv = createMockGmEnv()
    restoreDom = domEnv.install()
    restoreChrome = chromeEnv.install()
    restoreGm = gmEnv.install()
    vi.stubGlobal("__PLATFORM__", "userscript")
    vi.resetModules()
  })

  afterEach(() => {
    restoreGm?.()
    restoreChrome?.()
    restoreDom?.()
    vi.unstubAllGlobals()
    vi.useRealTimers()
    vi.resetModules()
    vi.restoreAllMocks()
  })

  function createMermaidAdapter(options: {
    isGeneratingRef: { current: boolean }
    blocksByResponse: WeakMap<Element, Array<{ element: HTMLElement; source: string }>>
  }): SiteAdapter {
    const stub = {
      getSiteId: () => "chatgpt",
      usesShadowDOM: () => false,
      getAssistantMermaidSupportMode: () => "fallback" as const,
      getResponseContainerSelector: () => ".chat-container",
      getChatContentSelectors: () => [".assistant-response"],
      getObserveTarget: () => domEnv.document.body,
      isGenerating: () => options.isGeneratingRef.current,
      getAssistantMermaidBlocks: (root: ParentNode) =>
        options.blocksByResponse.get(root as unknown as Element) ?? [],
    }
    return stub as unknown as SiteAdapter
  }

  it("does not defer plain non-ShadowDOM responses without mermaid blocks during generation, and defers only uncached mermaid blocks (H12)", async () => {
    const mermaidRuntime = await import("~utils/mermaid-runtime")
    const { AssistantMermaidRenderer } = await import("~core/assistant-mermaid-renderer")
    vi.spyOn(mermaidRuntime, "ensureMermaidRuntime").mockResolvedValue(undefined)
    const requestSpy = vi
      .spyOn(mermaidRuntime, "requestMermaidRender")
      .mockImplementation(async (req) => {
        const preview = domEnv.document.querySelector(
          `[data-ophel-assistant-mermaid-preview-id="${req.previewId}"]`,
        )
        if (preview) {
          const svg = domEnv.document.createElement("svg")
          preview.appendChild(svg)
        }
      })

    const isGeneratingRef = { current: true }
    const blocksByResponse = new WeakMap<Element, Array<{ element: HTMLElement; source: string }>>()
    const adapter = createMermaidAdapter({ isGeneratingRef, blocksByResponse })

    const plainResponse = domEnv.document.createElement("div")
    plainResponse.className = "assistant-response"
    plainResponse.textContent = "Plain text reply without mermaid"
    domEnv.document.body!.appendChild(plainResponse)

    const mermaidResponse = domEnv.document.createElement("div")
    mermaidResponse.className = "assistant-response"
    const codeBlock = domEnv.document.createElement("pre")
    codeBlock.textContent = "graph TD\n  A --> B"
    mermaidResponse.appendChild(codeBlock)
    domEnv.document.body!.appendChild(mermaidResponse)

    blocksByResponse.set(plainResponse as unknown as Element, [])
    blocksByResponse.set(mermaidResponse as unknown as Element, [
      { element: codeBlock as unknown as HTMLElement, source: "graph TD\n  A --> B" },
    ])

    const renderer = new AssistantMermaidRenderer(adapter, false)
    const deferSpy = vi.spyOn(
      renderer as unknown as { deferResponseUntilGenerationSettled: (el: Element) => void },
      "deferResponseUntilGenerationSettled",
    )
    const internals = renderer as unknown as {
      enabled: boolean
      processResponseElement: (el: Element) => void
      processedBlocks: WeakMap<Element, string>
    }
    internals.enabled = true

    // 1. 生成期内扫描无图历史回复：不再误拦截或挂 2000ms generationDeferralTimers
    internals.processResponseElement(plainResponse as unknown as Element)
    expect(deferSpy).not.toHaveBeenCalled()

    // 2. 生成期内扫描已缓存 Mermaid 块（theme 未变）：命中缓存短路，同样不挂 deferral timer
    internals.processedBlocks.set(codeBlock as unknown as Element, "default::graph TD\n  A --> B")
    internals.processResponseElement(mermaidResponse as unknown as Element)
    expect(deferSpy).not.toHaveBeenCalled()

    // 3. 生成期内扫描未缓存新 Mermaid 块：在 processMermaidBlock 内延后至生成结束
    internals.processedBlocks.delete(codeBlock as unknown as Element)
    internals.processResponseElement(mermaidResponse as unknown as Element)
    expect(deferSpy).toHaveBeenCalledTimes(1)
    expect(deferSpy).toHaveBeenCalledWith(mermaidResponse)
    expect(requestSpy).toHaveBeenCalledTimes(0)

    // 生成结束后，推进 deferral (2000ms) + queue update (200ms) -> 正常渲染 Mermaid
    isGeneratingRef.current = false
    await vi.advanceTimersByTimeAsync(2300)
    await Promise.resolve()
    expect(requestSpy).toHaveBeenCalledTimes(1)

    renderer.stop()
  })

  it("immediately re-renders already-rendered historical diagrams on theme switch during generation without deferring, while still deferring unrendered blocks (H12)", async () => {
    const mermaidRuntime = await import("~utils/mermaid-runtime")
    const { AssistantMermaidRenderer } = await import("~core/assistant-mermaid-renderer")
    vi.spyOn(mermaidRuntime, "ensureMermaidRuntime").mockResolvedValue(undefined)
    const requestSpy = vi
      .spyOn(mermaidRuntime, "requestMermaidRender")
      .mockImplementation(async (req) => {
        const preview = domEnv.document.querySelector(
          `[data-ophel-assistant-mermaid-preview-id="${req.previewId}"]`,
        )
        if (preview) {
          const svg = domEnv.document.createElement("svg")
          svg.setAttribute("data-theme", req.theme)
          preview.replaceChildren(svg)
        }
      })

    const isGeneratingRef = { current: false }
    const blocksByResponse = new WeakMap<Element, Array<{ element: HTMLElement; source: string }>>()
    const adapter = createMermaidAdapter({ isGeneratingRef, blocksByResponse })

    const historyResponse = domEnv.document.createElement("div")
    historyResponse.className = "assistant-response"
    const historyBlock = domEnv.document.createElement("pre")
    historyBlock.textContent = "graph TD\n  C --> D"
    historyResponse.appendChild(historyBlock)
    domEnv.document.body!.appendChild(historyResponse)
    blocksByResponse.set(historyResponse as unknown as Element, [
      { element: historyBlock as unknown as HTMLElement, source: "graph TD\n  C --> D" },
    ])

    const renderer = new AssistantMermaidRenderer(adapter, false)
    const deferSpy = vi.spyOn(
      renderer as unknown as { deferResponseUntilGenerationSettled: (el: Element) => void },
      "deferResponseUntilGenerationSettled",
    )
    const internals = renderer as unknown as {
      enabled: boolean
      processResponseElement: (el: Element) => void
    }
    internals.enabled = true

    // 先在非生成态完成历史图的首次真实渲染（写入 processedBlocks、processedSources 与已连接 panel）
    internals.processResponseElement(historyResponse as unknown as Element)
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()
    expect(requestSpy).toHaveBeenCalledTimes(1)
    expect(requestSpy.mock.calls[0][0].theme).toBe("default")

    // 进入生成期并切换为 dark 主题，同时存在一个尚未渲染的新 Mermaid 块
    requestSpy.mockClear()
    deferSpy.mockClear()
    isGeneratingRef.current = true
    domEnv.document.documentElement.classList.add("dark")

    const newResponse = domEnv.document.createElement("div")
    newResponse.className = "assistant-response"
    const newBlock = domEnv.document.createElement("pre")
    newBlock.textContent = "graph TD\n  X --> Y"
    newResponse.appendChild(newBlock)
    domEnv.document.body!.appendChild(newResponse)
    blocksByResponse.set(newResponse as unknown as Element, [
      { element: newBlock as unknown as HTMLElement, source: "graph TD\n  X --> Y" },
    ])

    // 处理历史图：应跳过生成期 deferral 立即以 dark 重绘
    internals.processResponseElement(historyResponse as unknown as Element)
    // 同批处理未渲染新块：应正常进入 deferral
    internals.processResponseElement(newResponse as unknown as Element)

    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()

    expect(requestSpy).toHaveBeenCalledTimes(1)
    expect(requestSpy.mock.calls[0][0].theme).toBe("dark")
    expect(requestSpy.mock.calls[0][0].source).toBe("graph TD\n  C --> D")
    expect(deferSpy).toHaveBeenCalledTimes(1)
    expect(deferSpy).toHaveBeenCalledWith(newResponse)

    renderer.stop()
  })
})
