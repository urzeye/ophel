import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { createMockDomEnv } from "../../../test-utils/mocks"

describe("layout/selector-utils (H9)", () => {
  const cleanups: Array<() => void> = []

  beforeEach(() => {
    vi.resetModules()
  })

  afterEach(async () => {
    try {
      const { clearSelectorCompileCacheForTest } = await import("~core/layout/selector-utils")
      clearSelectorCompileCacheForTest()
    } catch {
      // ignore
    }
    vi.restoreAllMocks()
    while (cleanups.length > 0) {
      cleanups.pop()?.()
    }
  })

  it("splits top-level selectors while preserving nested parentheses, quotes, escapes, and unmatched brackets", async () => {
    const domEnv = createMockDomEnv()
    cleanups.push(domEnv.install())
    const { splitTopLevelSelectors } = await import("~core/layout/selector-utils")

    const complex = String.raw`.a\:b, :is(.foo, .bar), :has(> [data-x="1,2"], .baz), .unmatched)), .tail`

    expect(splitTopLevelSelectors(complex)).toEqual([
      String.raw`.a\:b`,
      ":is(.foo, .bar)",
      ':has(> [data-x="1,2"], .baz)',
      ".unmatched))",
      ".tail",
    ])
  })

  it("compiles supported branches only, filters unsupported shadow/pseudo syntax, and isolates cache per Document", async () => {
    const envDoc1 = createMockDomEnv({
      unsupportedSelectorMatcher: (sel) => sel.includes(":has("),
    })
    const uninstall1 = envDoc1.install()
    const { compileSupportedSelector } = await import("~core/layout/selector-utils")

    const probeA = {
      matches: vi.fn((sel: string) => {
        if (sel.includes(":has(")) {
          const err = new Error("unsupported :has")
          err.name = "SyntaxError"
          throw err
        }
        return false
      }),
    }

    const compiledA = compileSupportedSelector(
      ".valid-a, .broken:has(.x), .valid-b, ::part(foo), .deep >>> .inner, .old::shadow",
      probeA,
    )
    expect(compiledA).toBe(".valid-a, .valid-b")

    // Document 实例隔离缓存验证：不同 Document 实例不得串用编译结果
    const doc1Result = compileSupportedSelector(".keep, .drop:has(.x)")
    expect(doc1Result).toBe(".keep")
    uninstall1()

    const envDoc2 = createMockDomEnv() // 支持全部选择器
    const uninstall2 = envDoc2.install()
    const doc2Result = compileSupportedSelector(".keep, .drop:has(.x)")
    expect(doc2Result).toBe(".keep, .drop:has(.x)")
    uninstall2()
  })

  it("safely runs matches, closest, querySelector, and querySelectorAll (including shadow: true) even with broken branches", async () => {
    const domEnv = createMockDomEnv({
      unsupportedSelectorMatcher: (sel) => sel.includes(":has("),
    })
    cleanups.push(domEnv.install())

    const { safeClosest, safeMatches, safeQuerySelector, safeQuerySelectorAll } = await import(
      "~core/layout/selector-utils"
    )

    const outer = domEnv.document.createElement("div")
    outer.className = "outer-scope"
    const inner = domEnv.document.createElement("div")
    inner.className = "inner-target"
    outer.appendChild(inner)
    domEnv.document.body!.appendChild(outer)

    // 额外在 ShadowRoot 中放入一个节点验证 shadow: true 穿透不被坏分支连坐失败
    const shadowHost = domEnv.document.createElement("div")
    shadowHost.className = "third-party-host"
    const shadowRoot = shadowHost.attachShadow({ mode: "open" })
    const shadowTarget = domEnv.document.createElement("section")
    shadowTarget.className = "shadow-target"
    shadowRoot.appendChild(shadowTarget)
    domEnv.document.body!.appendChild(shadowHost)

    const mixedSelector = ".broken:has(.missing), .inner-target, ::part(ghost)"
    expect(safeMatches(inner as unknown as Element, mixedSelector)).toBe(true)
    expect(safeClosest(inner as unknown as Element, ".broken:has(.x), .outer-scope")).toBe(outer)
    expect(safeQuerySelector(domEnv.document as unknown as Document, mixedSelector)).toBe(inner)
    expect(safeQuerySelectorAll(domEnv.document as unknown as Document, mixedSelector)).toEqual([
      inner,
    ])

    // shadow: true 时必须先预编译剔除坏分支再走 DOMToolkit.query，否则整串会在 DOMToolkit 中 catch 返回空
    const mixedShadowSelector = ".broken:has(.missing), .shadow-target, .x >>> .y"
    expect(
      safeQuerySelector(domEnv.document as unknown as Document, mixedShadowSelector, {
        shadow: true,
      }),
    ).toBe(shadowTarget)
    expect(
      safeQuerySelectorAll(domEnv.document as unknown as Document, mixedShadowSelector, {
        shadow: true,
      }),
    ).toEqual([shadowTarget])

    // 全坏选择器安全返回 false / null / []
    expect(safeMatches(inner as unknown as Element, ".broken:has(.a), ::part(b)")).toBe(false)
    expect(safeClosest(inner as unknown as Element, ".broken:has(.a)")).toBeNull()
    expect(safeQuerySelector(domEnv.document as unknown as Document, ".broken:has(.a)")).toBeNull()
    expect(
      safeQuerySelectorAll(domEnv.document as unknown as Document, ".broken:has(.a)", {
        shadow: true,
      }),
    ).toEqual([])
  })

  it("isolates compile cache and probe per Document when safeQuerySelector/safeMatches receive a non-global Document root", async () => {
    const globalEnv = createMockDomEnv() // 全局 document 支持 :has()
    cleanups.push(globalEnv.install())

    const { safeQuerySelector, safeMatches } = await import("~core/layout/selector-utils")

    const globalEl = globalEnv.document.createElement("div")
    globalEl.className = "keep"
    globalEnv.document.body!.appendChild(globalEl)

    // 先在全局 document 上预热缓存：.keep, .drop:has(.x) 全部保留
    expect(
      safeQuerySelector(globalEnv.document as unknown as Document, ".keep, .drop:has(.x)"),
    ).toBe(globalEl)

    // 构造一个不支持 :has() 的独立 Document（未安装到 globalThis）
    const otherEnv = createMockDomEnv({
      unsupportedSelectorMatcher: (sel) => sel.includes(":has("),
    })
    const otherEl = otherEnv.document.createElement("div")
    otherEl.className = "keep"
    otherEnv.document.body!.appendChild(otherEl)

    // 传入 otherDoc 作为 root，必须使用 otherDoc 独立探针与缓存过滤掉 .drop:has(.x)
    expect(
      safeQuerySelector(otherEnv.document as unknown as Document, ".keep, .drop:has(.x)"),
    ).toBe(otherEl)
    expect(safeMatches(otherEl as unknown as Element, ".keep, .drop:has(.x)")).toBe(true)
  })
})
