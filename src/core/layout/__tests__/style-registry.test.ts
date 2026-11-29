import { afterEach, describe, expect, it, vi } from "vitest"

import {
  LAYOUT_STYLE_IDS,
  LIGHT_STYLE_PRIORITY_ORDER,
  SHADOW_STYLE_PRIORITY_ORDER,
  removeOrderedStyle,
  upsertOrderedStyle,
} from "~core/layout/style-registry"
import { createMockDomEnv, type MockElement } from "../../../test-utils/mocks"

describe("layout/style-registry (H10, M9)", () => {
  const cleanups: Array<() => void> = []

  afterEach(() => {
    vi.restoreAllMocks()
    while (cleanups.length > 0) {
      cleanups.pop()?.()
    }
  })

  it("maintains strict priority order in Light DOM <head> even when lower-priority styles are inserted later", () => {
    const domEnv = createMockDomEnv()
    cleanups.push(domEnv.install())
    const doc = domEnv.document as unknown as Document

    // 逆序插入：先插 PANEL_AVOIDANCE，再插 CLEAN_MODE、USER_QUERY_WIDTH、PAGE_WIDTH、AUTO_HIDE_INPUT
    upsertOrderedStyle(
      doc,
      LAYOUT_STYLE_IDS.PANEL_AVOIDANCE,
      "body { --avoid: 1; }",
      LIGHT_STYLE_PRIORITY_ORDER,
    )
    upsertOrderedStyle(
      doc,
      LAYOUT_STYLE_IDS.CLEAN_MODE,
      "body { --clean: 1; }",
      LIGHT_STYLE_PRIORITY_ORDER,
    )
    upsertOrderedStyle(
      doc,
      LAYOUT_STYLE_IDS.USER_QUERY_WIDTH,
      "body { --uq: 1; }",
      LIGHT_STYLE_PRIORITY_ORDER,
    )
    upsertOrderedStyle(
      doc,
      LAYOUT_STYLE_IDS.PAGE_WIDTH,
      "body { --pw: 1; }",
      LIGHT_STYLE_PRIORITY_ORDER,
    )
    upsertOrderedStyle(
      doc,
      LAYOUT_STYLE_IDS.AUTO_HIDE_INPUT,
      "body { --ahi: 1; }",
      LIGHT_STYLE_PRIORITY_ORDER,
    )
    upsertOrderedStyle(
      doc,
      LAYOUT_STYLE_IDS.ZEN_MODE,
      "body { --zen: 1; }",
      LIGHT_STYLE_PRIORITY_ORDER,
    )

    const ids = domEnv.document.head.children.map((el) => el.id)
    expect(ids).toEqual([...LIGHT_STYLE_PRIORITY_ORDER])
  })

  it("maintains strict cascade order inside third-party ShadowRoot when width is enabled after avoidance (H10)", () => {
    const domEnv = createMockDomEnv()
    cleanups.push(domEnv.install())

    const host = domEnv.document.createElement("div")
    const shadowRoot = host.attachShadow({ mode: "open" })
    domEnv.document.body!.appendChild(host)
    const sr = shadowRoot as unknown as ShadowRoot

    // 先启用避让
    upsertOrderedStyle(
      sr,
      LAYOUT_STYLE_IDS.PANEL_AVOIDANCE_SHADOW,
      ".main { max-width: 600px; }",
      SHADOW_STYLE_PRIORITY_ORDER,
    )
    // 后启用页面宽度与用户提问宽度
    upsertOrderedStyle(
      sr,
      LAYOUT_STYLE_IDS.PAGE_WIDTH_SHADOW,
      ".main { max-width: 1100px; }",
      SHADOW_STYLE_PRIORITY_ORDER,
    )
    upsertOrderedStyle(
      sr,
      LAYOUT_STYLE_IDS.USER_QUERY_WIDTH_SHADOW,
      ".uq { max-width: 900px; }",
      SHADOW_STYLE_PRIORITY_ORDER,
    )

    const ids = shadowRoot.children.map((el) => el.id)
    expect(ids).toEqual([
      LAYOUT_STYLE_IDS.PAGE_WIDTH_SHADOW,
      LAYOUT_STYLE_IDS.USER_QUERY_WIDTH_SHADOW,
      LAYOUT_STYLE_IDS.PANEL_AVOIDANCE_SHADOW,
    ])
  })

  it("performs zero DOM insertions or moves when content and relative order are unchanged", () => {
    const domEnv = createMockDomEnv()
    cleanups.push(domEnv.install())
    const doc = domEnv.document as unknown as Document

    upsertOrderedStyle(doc, LAYOUT_STYLE_IDS.PAGE_WIDTH, "a{}", LIGHT_STYLE_PRIORITY_ORDER)
    upsertOrderedStyle(doc, LAYOUT_STYLE_IDS.PANEL_AVOIDANCE, "b{}", LIGHT_STYLE_PRIORITY_ORDER)

    const appendSpy = vi.spyOn(domEnv.document.head, "appendChild")
    const insertBeforeSpy = vi.spyOn(domEnv.document.head, "insertBefore")

    upsertOrderedStyle(doc, LAYOUT_STYLE_IDS.PAGE_WIDTH, "a{}", LIGHT_STYLE_PRIORITY_ORDER)
    upsertOrderedStyle(doc, LAYOUT_STYLE_IDS.PANEL_AVOIDANCE, "b{}", LIGHT_STYLE_PRIORITY_ORDER)

    expect(appendSpy).not.toHaveBeenCalled()
    expect(insertBeforeSpy).not.toHaveBeenCalled()

    // 若内容改变但顺序已正确，仅更新 textContent 仍不重插 DOM
    upsertOrderedStyle(doc, LAYOUT_STYLE_IDS.PAGE_WIDTH, "a{width:80%}", LIGHT_STYLE_PRIORITY_ORDER)
    expect(appendSpy).not.toHaveBeenCalled()
    expect(insertBeforeSpy).not.toHaveBeenCalled()
    expect(domEnv.document.getElementById(LAYOUT_STYLE_IDS.PAGE_WIDTH)?.textContent).toBe(
      "a{width:80%}",
    )
  })

  it("safely returns null when document.head is null and removes Light/Shadow styles cleanly", () => {
    const domEnv = createMockDomEnv()
    cleanups.push(domEnv.install())
    const doc = domEnv.document as unknown as Document

    const host = domEnv.document.createElement("div")
    const shadowRoot = host.attachShadow({ mode: "open" })
    domEnv.document.body!.appendChild(host)
    const sr = shadowRoot as unknown as ShadowRoot

    upsertOrderedStyle(doc, LAYOUT_STYLE_IDS.PAGE_WIDTH, "a{}", LIGHT_STYLE_PRIORITY_ORDER)
    upsertOrderedStyle(sr, LAYOUT_STYLE_IDS.PAGE_WIDTH_SHADOW, "b{}", SHADOW_STYLE_PRIORITY_ORDER)

    removeOrderedStyle(doc, LAYOUT_STYLE_IDS.PAGE_WIDTH)
    removeOrderedStyle(sr, LAYOUT_STYLE_IDS.PAGE_WIDTH_SHADOW)
    expect(domEnv.document.getElementById(LAYOUT_STYLE_IDS.PAGE_WIDTH)).toBeNull()
    expect(shadowRoot.getElementById(LAYOUT_STYLE_IDS.PAGE_WIDTH_SHADOW)).toBeNull()
    ;(domEnv.document as unknown as { head: MockElement | null }).head = null
    expect(
      upsertOrderedStyle(doc, LAYOUT_STYLE_IDS.PAGE_WIDTH, "a{}", LIGHT_STYLE_PRIORITY_ORDER),
    ).toBeNull()
  })

  it("prioritizes higher-priority upper bound when inserting or updating in an already out-of-order container", () => {
    const domEnv = createMockDomEnv()
    cleanups.push(domEnv.install())

    const host = domEnv.document.createElement("div")
    const shadowRoot = host.attachShadow({ mode: "open" })
    domEnv.document.body!.appendChild(host)
    const sr = shadowRoot as unknown as ShadowRoot

    // 1. 构造历史逆序冲突态：[PANEL_AVOIDANCE_SHADOW, PAGE_WIDTH_SHADOW]
    const avoid = domEnv.document.createElement("style")
    avoid.id = LAYOUT_STYLE_IDS.PANEL_AVOIDANCE_SHADOW
    const pw = domEnv.document.createElement("style")
    pw.id = LAYOUT_STYLE_IDS.PAGE_WIDTH_SHADOW
    shadowRoot.appendChild(avoid)
    shadowRoot.appendChild(pw)

    upsertOrderedStyle(
      sr,
      LAYOUT_STYLE_IDS.USER_QUERY_WIDTH_SHADOW,
      ".uq{}",
      SHADOW_STYLE_PRIORITY_ORDER,
    )

    let ids = shadowRoot.children.map((el) => el.id)
    expect(ids.indexOf(LAYOUT_STYLE_IDS.USER_QUERY_WIDTH_SHADOW)).toBeLessThan(
      ids.indexOf(LAYOUT_STYLE_IDS.PANEL_AVOIDANCE_SHADOW),
    )

    // 2. 已存在且同样处于 higherAnchor 之后的节点 [PANEL_AVOIDANCE_SHADOW, USER_QUERY_WIDTH_SHADOW, PAGE_WIDTH_SHADOW] 更新时也必须回正到 higherAnchor 之前
    shadowRoot.appendChild(avoid)
    const uq = shadowRoot.getElementById(LAYOUT_STYLE_IDS.USER_QUERY_WIDTH_SHADOW)!
    shadowRoot.appendChild(uq)
    shadowRoot.appendChild(pw)

    upsertOrderedStyle(
      sr,
      LAYOUT_STYLE_IDS.USER_QUERY_WIDTH_SHADOW,
      ".uq{max-width:700px;}",
      SHADOW_STYLE_PRIORITY_ORDER,
    )
    ids = shadowRoot.children.map((el) => el.id)
    expect(ids.indexOf(LAYOUT_STYLE_IDS.USER_QUERY_WIDTH_SHADOW)).toBeLessThan(
      ids.indexOf(LAYOUT_STYLE_IDS.PANEL_AVOIDANCE_SHADOW),
    )

    // 3. 当已位于 higherAnchor 之前时（[USER_QUERY_WIDTH_SHADOW, PANEL_AVOIDANCE_SHADOW, PAGE_WIDTH_SHADOW]），更新不得越过 higherAnchor 且零多余 DOM 移动
    const appendSpy = vi.spyOn(shadowRoot, "appendChild")
    const insertBeforeSpy = vi.spyOn(shadowRoot, "insertBefore")
    upsertOrderedStyle(
      sr,
      LAYOUT_STYLE_IDS.USER_QUERY_WIDTH_SHADOW,
      ".uq{max-width:720px;}",
      SHADOW_STYLE_PRIORITY_ORDER,
    )
    expect(appendSpy).not.toHaveBeenCalled()
    expect(insertBeforeSpy).not.toHaveBeenCalled()
    ids = shadowRoot.children.map((el) => el.id)
    expect(ids.indexOf(LAYOUT_STYLE_IDS.USER_QUERY_WIDTH_SHADOW)).toBeLessThan(
      ids.indexOf(LAYOUT_STYLE_IDS.PANEL_AVOIDANCE_SHADOW),
    )
  })
})
