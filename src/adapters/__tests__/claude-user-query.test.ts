import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { DEFAULT_SETTINGS } from "~constants/default-settings"
import {
  createMockChromeEnv,
  createMockDomEnv,
  createMockGmEnv,
  type MockChromeEnv,
  type MockDomEnv,
  type MockGmEnv,
} from "../../test-utils/mocks"

describe("ClaudeAdapter enhanceUserQueryElement & UsageCounterManager stats (H8)", () => {
  let domEnv: MockDomEnv
  let chromeEnv: MockChromeEnv
  let gmEnv: MockGmEnv
  let restoreDom: () => void
  let restoreChrome: () => void
  let restoreGm: () => void

  beforeEach(() => {
    domEnv = createMockDomEnv({ withBody: true, url: "https://claude.ai/chat/test-123" })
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
    vi.resetModules()
    vi.restoreAllMocks()
  })

  it("extracts real markdown instead of # CLAUDE_INCREMENTAL placeholder and supports incremental enhancement of added paragraphs", async () => {
    await import("~platform/katex-render")
    const { ClaudeAdapter } = await import("~adapters/claude")
    const adapter = new ClaudeAdapter()

    const userMsg = domEnv.document.createElement("div")
    userMsg.setAttribute("data-testid", "user-message")

    const p1 = domEnv.document.createElement("p")
    p1.className = "whitespace-pre-wrap"
    p1.textContent = "# First Heading with **bold**"
    const quote = domEnv.document.createElement("blockquote")
    quote.textContent = "Native quoted line"
    userMsg.appendChild(p1)
    userMsg.appendChild(quote)
    domEnv.document.body!.appendChild(userMsg)

    // 1. extractUserQueryMarkdown 必须返回真实 Markdown，绝不返回哑占位符
    const extractedBefore = adapter.extractUserQueryMarkdown(userMsg as unknown as Element)
    expect(extractedBefore).not.toContain("CLAUDE_INCREMENTAL")
    expect(extractedBefore).toContain("# First Heading with **bold**")
    expect(extractedBefore).toContain("Native quoted line")

    // 2. 首次增量增强：替换 p1，保留 blockquote
    const firstResult = adapter.enhanceUserQueryElement(userMsg as unknown as Element)
    expect(firstResult.enhanced).toBe(true)
    expect(userMsg.querySelectorAll(".gh-claude-enhanced")).toHaveLength(1)
    expect(userMsg.querySelector("blockquote")).not.toBeNull()

    // 3. 容器内已含 .gh-claude-enhanced 时追加第 2 个未增强段落（含数学公式），必须继续增强而不被拦截
    const p2 = domEnv.document.createElement("p")
    p2.className = "whitespace-pre-wrap"
    p2.textContent = "Formula $a^2 + b^2 = c^2$"
    userMsg.appendChild(p2)

    const secondResult = adapter.enhanceUserQueryElement(userMsg as unknown as Element)
    expect(secondResult.enhanced).toBe(true)
    expect(secondResult.needsMath).toBe(true)
    expect(userMsg.querySelectorAll(".gh-claude-enhanced")).toHaveLength(2)

    // 增强后 extractUserQueryMarkdown 仍提取真实文本
    const extractedAfter = adapter.extractUserQueryMarkdown(userMsg as unknown as Element)
    expect(extractedAfter).not.toContain("CLAUDE_INCREMENTAL")
    expect(extractedAfter).toContain("First Heading")
  })

  it("UsageCounterManager counts real Claude user query length and tokens instead of 30-char placeholder", async () => {
    const { ClaudeAdapter } = await import("~adapters/claude")
    const { UsageCounterManager } = await import("~core/usage-counter-manager")
    const adapter = new ClaudeAdapter()

    const userMsg = domEnv.document.createElement("div")
    userMsg.setAttribute("data-testid", "user-message")
    const p = domEnv.document.createElement("p")
    p.className = "whitespace-pre-wrap"
    const longPrompt =
      "# Architecture Design Overview\n\nPlease analyze **distributed consensus** and Raft leader election invariants across partitioned network topologies in great detail."
    p.textContent = longPrompt
    userMsg.appendChild(p)
    domEnv.document.body!.appendChild(userMsg)

    const manager = new UsageCounterManager(
      adapter,
      DEFAULT_SETTINGS.usageMonitor,
      adapter.getSiteId(),
    )
    const stats = (
      manager as unknown as {
        getLoadedConversationStats: () => {
          conversationText: string
          conversationChars: number
          conversationTokens: number
        }
      }
    ).getLoadedConversationStats()

    expect(stats.conversationText).not.toContain("CLAUDE_INCREMENTAL")
    expect(stats.conversationChars).toBeGreaterThan(100)
    expect(stats.conversationTokens).toBeGreaterThan(20)
  })
})
