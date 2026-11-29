import { afterEach, describe, expect, it, vi } from "vitest"

describe("scroll-lock-main disabled fast path (zero forced reflow)", () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.resetModules()
  })

  it("passes scrollTop/scrollTo/scrollIntoView straight through without reading layout metrics when disabled", async () => {
    let rawScrollTop = 0
    const origScrollIntoView = vi.fn()
    const origElementScrollTo = vi.fn()
    const origElementScroll = vi.fn()
    const origWindowScrollTo = vi.fn()
    const layoutReadSpy = vi.fn()

    class FakeElement {
      parentElement: FakeElement | null = null
      get scrollWidth() {
        layoutReadSpy("scrollWidth")
        return 100
      }
      get clientWidth() {
        layoutReadSpy("clientWidth")
        return 100
      }
      get scrollHeight() {
        layoutReadSpy("scrollHeight")
        return 1000
      }
      get clientHeight() {
        layoutReadSpy("clientHeight")
        return 500
      }
      get scrollTop() {
        return rawScrollTop
      }
      set scrollTop(value: number) {
        rawScrollTop = value
      }
      scrollIntoView(options?: unknown) {
        origScrollIntoView(options)
      }
      scrollTo(...args: unknown[]) {
        origElementScrollTo(...args)
      }
      scroll(...args: unknown[]) {
        origElementScroll(...args)
      }
    }

    const fakeWindow: Record<string, unknown> = {
      scrollY: 0,
      scrollTo: origWindowScrollTo,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }

    vi.stubGlobal("Element", FakeElement)
    vi.stubGlobal("HTMLElement", FakeElement)
    vi.stubGlobal("window", fakeWindow)
    vi.stubGlobal("document", {
      documentElement: { dataset: {} as Record<string, string | undefined> },
    })

    await import("~contents/scroll-lock-main")

    const el = new FakeElement()
    // 关闭态：设置 scrollTop / 调用 scrollTo / scrollIntoView 必须零重排读取且直接放行
    el.scrollTop = 300
    el.scrollTo({ top: 500 })
    el.scrollIntoView({ behavior: "smooth" })

    expect(rawScrollTop).toBe(300)
    expect(origElementScrollTo).toHaveBeenCalledTimes(1)
    expect(origScrollIntoView).toHaveBeenCalledTimes(1)
    expect(layoutReadSpy).not.toHaveBeenCalled()

    // 开启态：向下大幅滚动被拦截，向上滚动放行
    fakeWindow.__ophelScrollLockEnabled = true
    el.scrollTop = 600
    expect(rawScrollTop).toBe(300)
    el.scrollTop = 100
    expect(rawScrollTop).toBe(100)
  })
})
