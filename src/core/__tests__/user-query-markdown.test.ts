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

function createDeferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

describe("UserQueryMarkdownRenderer ShadowRoot cleanup, KaTeX style split, snapshot & enhance hook (H6, H7, M7, H8)", () => {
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
    vi.stubGlobal("__PLATFORM__", "extension")
    vi.resetModules()
  })

  afterEach(() => {
    restoreGm?.()
    restoreChrome?.()
    restoreDom?.()
    vi.unstubAllGlobals()
    vi.useRealTimers()
    vi.doUnmock("~utils/katex-styles")
    vi.restoreAllMocks()
  })

  it("removes both base & math <style> and unbinds named click listener from ShadowRoots on destroy (H6)", async () => {
    vi.doMock("~utils/katex-styles", () => ({
      getMathStyles: () => Promise.resolve(".katex { color: red; }"),
    }))
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal("navigator", { language: "en-US", clipboard: { writeText } })

    await import("~platform/katex-render")
    const { UserQueryMarkdownRenderer } = await import("~core/user-query-markdown")

    // 构建带 ShadowRoot 的用户提问
    const host = domEnv.document.createElement("ucs-fast-markdown")
    const shadow = host.attachShadow({ mode: "open" })
    const queryEl = domEnv.document.createElement("div")
    queryEl.className = "user-query"
    queryEl.appendChild(host)
    domEnv.document.body!.appendChild(queryEl)

    const adapter = {
      getSiteId: () => "gemini-enterprise",
      getUserQuerySelector: () => ".user-query",
      usesShadowDOM: () => true,
      extractUserQueryMarkdown: () => "```js\nconsole.log(1)\n```\n\n$x^2$",
      replaceUserQueryContent: (_el: Element, html: string) => {
        const container = domEnv.document.createElement("div")
        container.className = "gh-user-query-markdown gh-markdown-preview"
        container.innerHTML = html
        shadow.appendChild(container)
        return true
      },
    } as unknown as SiteAdapter

    const renderer = new UserQueryMarkdownRenderer(adapter, true)
    // 触发 INITIAL_DELAY 首次 rescan
    await vi.advanceTimersByTimeAsync(1100)
    await Promise.resolve()
    await Promise.resolve()

    expect(shadow.querySelector("#gh-user-query-markdown-style")).not.toBeNull()
    expect(shadow.querySelector("#gh-user-query-markdown-math-style")).not.toBeNull()

    // 验证具名 ShadowRoot click 监听生效
    const copyBtn = shadow.querySelector(".gh-code-copy-btn")
    expect(copyBtn).not.toBeNull()
    copyBtn!.dispatchEvent({ type: "click" })
    await Promise.resolve()
    expect(writeText).toHaveBeenCalledTimes(1)

    // destroy() 后必须彻底移除两个 <style> 与 click 监听器
    renderer.destroy()
    expect(shadow.querySelector("#gh-user-query-markdown-style")).toBeNull()
    expect(shadow.querySelector("#gh-user-query-markdown-math-style")).toBeNull()

    copyBtn!.dispatchEvent({ type: "click" })
    await Promise.resolve()
    expect(writeText).toHaveBeenCalledTimes(1)
  })

  it("recovers KaTeX <style> after stop() interrupts pending loadMathStyles without checkedTextSnapshots deadlock (H7)", async () => {
    const mathDeferred = createDeferred<string>()
    const getMathStylesSpy = vi.fn(() => mathDeferred.promise)
    vi.doMock("~utils/katex-styles", () => ({
      getMathStyles: getMathStylesSpy,
    }))

    await import("~platform/katex-render")
    const { UserQueryMarkdownRenderer } = await import("~core/user-query-markdown")

    const queryEl = domEnv.document.createElement("div")
    queryEl.className = "user-query"
    const p = domEnv.document.createElement("p")
    p.textContent = "Calculate $E=mc^2$"
    queryEl.appendChild(p)
    domEnv.document.body!.appendChild(queryEl)

    const adapter = {
      getSiteId: () => "doubao",
      getUserQuerySelector: () => ".user-query",
      usesShadowDOM: () => false,
      extractUserQueryMarkdown: () => "Calculate $E=mc^2$",
      replaceUserQueryContent: (el: Element, html: string) => {
        const rendered = domEnv.document.createElement("div")
        rendered.className = "gh-user-query-markdown gh-markdown-preview"
        rendered.innerHTML = html
        el.replaceChildren(rendered as unknown as Node)
        return true
      },
    } as unknown as SiteAdapter

    const renderer = new UserQueryMarkdownRenderer(adapter, true)
    // 基础样式立即注入，但 KaTeX 仍在等待
    expect(domEnv.document.getElementById("gh-user-query-markdown-style")).not.toBeNull()
    expect(domEnv.document.getElementById("gh-user-query-markdown-math-style")).toBeNull()

    // 在 KaTeX 加载完成前停用（stop() 应清空 checkedTextSnapshots 但保留 processedElements）
    renderer.updateSettings(false)
    mathDeferred.resolve(".katex { font-size: 1.2em; }")
    await Promise.resolve()
    await Promise.resolve()
    expect(domEnv.document.getElementById("gh-user-query-markdown-math-style")).toBeNull()

    // 重新启用（updateSettings(true)）后，命中同文本但不被 checkedTextSnapshots 锁死，成功补全 KaTeX <style>
    const extractSpy = vi.spyOn(adapter, "extractUserQueryMarkdown")
    const replaceSpy = vi.spyOn(adapter, "replaceUserQueryContent")
    renderer.updateSettings(true)
    await Promise.resolve()
    await Promise.resolve()

    expect(extractSpy).toHaveBeenCalledTimes(1)
    expect(replaceSpy).toHaveBeenCalledTimes(0) // processedElements 命中跳过重复 renderMarkdown
    expect(domEnv.document.getElementById("gh-user-query-markdown-math-style")).not.toBeNull()
    expect(
      domEnv.document.getElementById("gh-user-query-markdown-math-style")?.textContent,
    ).toContain(".katex")

    renderer.destroy()
  })

  it("detects structural changes inside single wrapper and multiple Shadow DOM nodes in getQuickTextSnapshot (M7)", async () => {
    vi.doMock("~utils/katex-styles", () => ({
      getMathStyles: () => Promise.resolve(""),
    }))
    const { UserQueryMarkdownRenderer } = await import("~core/user-query-markdown")

    // 1. Light DOM 单层 wrapper 内语义结构升级但 textContent 不变
    const lightAdapter = {
      getSiteId: () => "chatgpt",
      getUserQuerySelector: () => ".user-query",
      usesShadowDOM: () => false,
      extractUserQueryMarkdown: () => "plain",
      replaceUserQueryContent: () => false,
    } as unknown as SiteAdapter

    const lightRenderer = new UserQueryMarkdownRenderer(lightAdapter, false)
    const getSnapshot = (
      lightRenderer as unknown as {
        getQuickTextSnapshot: (el: Element, sr: ShadowRoot | null) => string | null
      }
    ).getQuickTextSnapshot.bind(lightRenderer)

    const outer = domEnv.document.createElement("div")
    const wrapper = domEnv.document.createElement("div")
    const p1 = domEnv.document.createElement("p")
    p1.textContent = "abc"
    wrapper.appendChild(p1)
    outer.appendChild(wrapper)

    const snap1 = getSnapshot(outer as unknown as Element, null)

    // 拆分为 <p>a</p><p>bc</p>，外层 childElementCount 仍为 1 且 textContent 同为 "abc"
    const p2a = domEnv.document.createElement("p")
    p2a.textContent = "a"
    const p2b = domEnv.document.createElement("p")
    p2b.textContent = "bc"
    wrapper.replaceChildren(p2a, p2b)
    const snap2 = getSnapshot(outer as unknown as Element, null)
    expect(snap2).not.toBe(snap1)

    // 2. Shadow DOM 多 .markdown-document 节点均被纳入指纹
    const shadowAdapter = {
      getSiteId: () => "gemini-enterprise",
      getUserQuerySelector: () => ".user-query",
      usesShadowDOM: () => true,
      extractUserQueryMarkdown: () => "",
      replaceUserQueryContent: () => false,
    } as unknown as SiteAdapter
    const shadowRenderer = new UserQueryMarkdownRenderer(shadowAdapter, false)
    const getShadowSnapshot = (
      shadowRenderer as unknown as {
        getQuickTextSnapshot: (el: Element, sr: ShadowRoot | null) => string | null
      }
    ).getQuickTextSnapshot.bind(shadowRenderer)

    const host = domEnv.document.createElement("ucs-fast-markdown")
    const sr = host.attachShadow({ mode: "open" })
    const doc1 = domEnv.document.createElement("div")
    doc1.className = "markdown-document"
    doc1.textContent = "first"
    const doc2 = domEnv.document.createElement("div")
    doc2.className = "markdown-document"
    doc2.textContent = "second"
    sr.appendChild(doc1)
    sr.appendChild(doc2)

    const sSnap1 = getShadowSnapshot(host as unknown as Element, sr as unknown as ShadowRoot)
    doc2.textContent = "second-updated"
    const sSnap2 = getShadowSnapshot(host as unknown as Element, sr as unknown as ShadowRoot)
    expect(sSnap2).not.toBe(sSnap1)
    expect(sSnap2).toContain("second-updated")

    lightRenderer.destroy()
    shadowRenderer.destroy()
  })

  it("prefers adapter.enhanceUserQueryElement and skips extractUserQueryMarkdown (H8)", async () => {
    vi.doMock("~utils/katex-styles", () => ({
      getMathStyles: () => Promise.resolve(".katex { display: inline; }"),
    }))
    const { UserQueryMarkdownRenderer } = await import("~core/user-query-markdown")

    const queryEl = domEnv.document.createElement("div")
    queryEl.className = "user-query"
    const p = domEnv.document.createElement("p")
    p.textContent = "# Title"
    queryEl.appendChild(p)
    domEnv.document.body!.appendChild(queryEl)

    const extractSpy = vi.fn(() => "should not be called")
    const enhanceSpy = vi.fn((el: Element) => {
      const rendered = domEnv.document.createElement("div")
      rendered.className = "gh-claude-enhanced gh-user-query-markdown gh-markdown-preview"
      rendered.innerHTML = "<h1>Title</h1>"
      el.replaceChildren(rendered as unknown as Node)
      return { enhanced: true, needsMath: false, needsCodeCopy: false }
    })

    const adapter = {
      getSiteId: () => "claude",
      getUserQuerySelector: () => ".user-query",
      usesShadowDOM: () => false,
      enhanceUserQueryElement: enhanceSpy,
      extractUserQueryMarkdown: extractSpy,
      replaceUserQueryContent: () => false,
    } as unknown as SiteAdapter

    const renderer = new UserQueryMarkdownRenderer(adapter, true)
    expect(enhanceSpy).toHaveBeenCalledTimes(1)
    expect(extractSpy).toHaveBeenCalledTimes(0)
    expect(domEnv.document.getElementById("gh-user-query-markdown-style")).not.toBeNull()

    renderer.destroy()
  })

  it("self-heals externally removed ShadowRoot base/math <style> on rescan() without stop() and still cleans up on destroy() (H6, H7)", async () => {
    vi.doMock("~utils/katex-styles", () => ({
      getMathStyles: () => Promise.resolve(".katex { color: red; }"),
    }))
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal("navigator", { language: "en-US", clipboard: { writeText } })

    await import("~platform/katex-render")
    const { UserQueryMarkdownRenderer } = await import("~core/user-query-markdown")

    const host = domEnv.document.createElement("ucs-fast-markdown")
    const shadow = host.attachShadow({ mode: "open" })
    const queryEl = domEnv.document.createElement("div")
    queryEl.className = "user-query"
    queryEl.appendChild(host)
    domEnv.document.body!.appendChild(queryEl)

    const adapter = {
      getSiteId: () => "gemini-enterprise",
      getUserQuerySelector: () => ".user-query",
      usesShadowDOM: () => true,
      extractUserQueryMarkdown: () => "```js\nconsole.log(1)\n```\n\n$x^2$",
      replaceUserQueryContent: (_el: Element, html: string) => {
        const container = domEnv.document.createElement("div")
        container.className = "gh-user-query-markdown gh-markdown-preview"
        container.innerHTML = html
        shadow.appendChild(container)
        return true
      },
    } as unknown as SiteAdapter

    const renderer = new UserQueryMarkdownRenderer(adapter, true)
    await vi.advanceTimersByTimeAsync(1100)
    await Promise.resolve()
    await Promise.resolve()

    expect(shadow.querySelector("#gh-user-query-markdown-style")).not.toBeNull()
    expect(shadow.querySelector("#gh-user-query-markdown-math-style")).not.toBeNull()

    // 外部移除 KaTeX 样式节点（不改提问文本、不调用 stop()）
    shadow.querySelector("#gh-user-query-markdown-math-style")!.remove()
    expect(shadow.querySelector("#gh-user-query-markdown-math-style")).toBeNull()

    // 推进触发下一次周期 rescan()：应绕过 checkedTextSnapshots 短路并自愈补回 KaTeX <style>
    await vi.advanceTimersByTimeAsync(2100)
    await Promise.resolve()
    const healedMathStyle = shadow.querySelector("#gh-user-query-markdown-math-style")
    expect(healedMathStyle).not.toBeNull()
    expect(healedMathStyle?.textContent).toContain(".katex")

    // 同理验证外部移除基础样式节点也能在 rescan() 中自愈
    shadow.querySelector("#gh-user-query-markdown-style")!.remove()
    expect(shadow.querySelector("#gh-user-query-markdown-style")).toBeNull()
    await vi.advanceTimersByTimeAsync(2100)
    await Promise.resolve()
    expect(shadow.querySelector("#gh-user-query-markdown-style")).not.toBeNull()

    // 自愈后代码复制监听与 destroy() 清理仍完整有效
    const copyBtn = shadow.querySelector(".gh-code-copy-btn")
    expect(copyBtn).not.toBeNull()
    copyBtn!.dispatchEvent({ type: "click" })
    await Promise.resolve()
    expect(writeText).toHaveBeenCalledTimes(1)

    renderer.destroy()
    expect(shadow.querySelector("#gh-user-query-markdown-style")).toBeNull()
    expect(shadow.querySelector("#gh-user-query-markdown-math-style")).toBeNull()

    copyBtn!.dispatchEvent({ type: "click" })
    await Promise.resolve()
    expect(writeText).toHaveBeenCalledTimes(1)
  })
})
