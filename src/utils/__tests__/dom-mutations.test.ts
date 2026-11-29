import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { collectChangedElements } from "~utils/dom-mutations"
import { createMockDomEnv, type MockDomEnv } from "../../test-utils/mocks"

describe("dom-mutations collectChangedElements (M5)", () => {
  let domEnv: MockDomEnv
  let restoreDom: () => void

  beforeEach(() => {
    domEnv = createMockDomEnv({ withBody: true })
    restoreDom = domEnv.install()
  })

  afterEach(() => {
    restoreDom?.()
  })

  it("collects matching light DOM elements while filtering ignoreSelector", () => {
    const queryEl = domEnv.document.createElement("div")
    queryEl.className = "user-query"
    const textNode = domEnv.document.createTextNode("hello")
    queryEl.appendChild(textNode)

    const chipRow = domEnv.document.createElement("div")
    chipRow.className = "gh-quick-quote-chip-row"
    const chipText = domEnv.document.createTextNode("chip")
    chipRow.appendChild(chipText)
    queryEl.appendChild(chipRow)
    domEnv.document.body!.appendChild(queryEl)

    const result = collectChangedElements(
      [
        {
          type: "characterData",
          target: chipText as unknown as Node,
          addedNodes: [] as unknown as NodeList,
          removedNodes: [] as unknown as NodeList,
        } as MutationRecord,
      ],
      ".user-query",
      ".gh-quick-quote-chip-row",
    )
    expect(result.size).toBe(0)

    const hit = collectChangedElements(
      [
        {
          type: "characterData",
          target: textNode as unknown as Node,
          addedNodes: [] as unknown as NodeList,
          removedNodes: [] as unknown as NodeList,
        } as MutationRecord,
      ],
      ".user-query",
      ".gh-quick-quote-chip-row",
    )
    expect(hit.has(queryEl as unknown as Element)).toBe(true)
  })

  it("crosses ShadowRoot host boundaries and scans nested shadowRoots when shadow: true", () => {
    // 模拟 Gemini Enterprise：ucs-conversation.shadowRoot -> .question-block -> ucs-fast-markdown.shadowRoot -> text
    const convHost = domEnv.document.createElement("ucs-conversation")
    domEnv.document.body!.appendChild(convHost)
    const convShadow = convHost.attachShadow({ mode: "open" })

    const questionBlock = domEnv.document.createElement("div")
    questionBlock.className = "question-block"
    convShadow.appendChild(questionBlock)

    const mdHost = domEnv.document.createElement("ucs-fast-markdown")
    questionBlock.appendChild(mdHost)
    const mdShadow = mdHost.attachShadow({ mode: "open" })

    const innerP = domEnv.document.createElement("p")
    const innerText = domEnv.document.createTextNode("nested shadow query")
    innerP.appendChild(innerText)
    mdShadow.appendChild(innerP)

    // 默认 shadow: false 无法穿越 ShadowRoot.host 找到外层 .question-block
    const lightOnly = collectChangedElements(
      [
        {
          type: "characterData",
          target: innerText as unknown as Node,
          addedNodes: [] as unknown as NodeList,
          removedNodes: [] as unknown as NodeList,
        } as MutationRecord,
      ],
      ".question-block",
      ".gh-quick-quote-chip-row",
    )
    expect(lightOnly.size).toBe(0)

    // shadow: true 可顺 ShadowRoot.host 向上命中外层 .question-block
    const acrossHost = collectChangedElements(
      [
        {
          type: "characterData",
          target: innerText as unknown as Node,
          addedNodes: [] as unknown as NodeList,
          removedNodes: [] as unknown as NodeList,
        } as MutationRecord,
      ],
      ".question-block",
      ".gh-quick-quote-chip-row",
      { shadow: true },
    )
    expect(acrossHost.has(questionBlock as unknown as Element)).toBe(true)

    // 新增外层宿主节点时，shadow: true 可递归穿透新 ShadowRoot 收集内部的 .question-block
    const newWrapper = domEnv.document.createElement("div")
    const newConv = domEnv.document.createElement("ucs-conversation")
    const newShadow = newConv.attachShadow({ mode: "open" })
    const newQuestion = domEnv.document.createElement("div")
    newQuestion.className = "question-block"
    newShadow.appendChild(newQuestion)
    newWrapper.appendChild(newConv)

    const addedInShadow = collectChangedElements(
      [
        {
          type: "childList",
          target: domEnv.document.body as unknown as Node,
          addedNodes: [newWrapper as unknown as Node] as unknown as NodeList,
          removedNodes: [] as unknown as NodeList,
        } as MutationRecord,
      ],
      ".question-block",
      ".gh-quick-quote-chip-row",
      { shadow: true },
    )
    expect(addedInShadow.has(newQuestion as unknown as Element)).toBe(true)
  })
})
