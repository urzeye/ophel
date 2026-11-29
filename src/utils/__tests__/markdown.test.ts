import hljs from "highlight.js/lib/core"
import { afterEach, describe, expect, it, vi } from "vitest"

import { renderMarkdown } from "~utils/markdown"

describe("markdown lazy initialization & highlight behavior", () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it("highlights fenced code blocks with an explicit language", () => {
    const html = renderMarkdown("```ts\nconst answer: number = 42\n```")
    expect(html).toContain("hljs")
    expect(html).toContain("const")
    expect(html).toContain("42")
  })

  it("never calls blocking hljs.highlightAuto for unlabeled code fences", () => {
    const highlightAutoSpy = vi.spyOn(hljs, "highlightAuto")
    const html = renderMarkdown("```\nplain text <script>alert(1)</script>\n```")

    expect(highlightAutoSpy).not.toHaveBeenCalled()
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;")
  })

  it("trims trailing CJK text from autolinked URLs", () => {
    const html = renderMarkdown("请访问 https://example.com/docs测试说明")
    expect(html).toContain('href="https://example.com/docs"')
    expect(html).toContain("</a>测试说明")
  })
})
