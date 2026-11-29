import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { createMockDomEnv, MockElement, type MockDomEnv } from "../../test-utils/mocks"

describe("DOMToolkit SharedObserverManager (M13)", () => {
  let domEnv: MockDomEnv
  let restoreDom: () => void

  beforeEach(() => {
    domEnv = createMockDomEnv()
    restoreDom = domEnv.install()
    vi.resetModules()
  })

  afterEach(() => {
    restoreDom()
    vi.restoreAllMocks()
  })

  it("prunes disconnected transient addedNodes when rootNode is connected", async () => {
    const { DOMToolkit } = await import("~utils/dom-toolkit")
    const root = domEnv.document.body!
    const seen: string[] = []

    const stop = DOMToolkit.each(
      ".target-item",
      (el, isNew) => {
        seen.push(`${el.id}:${isNew}`)
      },
      { parent: root as unknown as Node },
    )

    const connectedItem = domEnv.document.createElement("div")
    connectedItem.className = "target-item"
    connectedItem.id = "connected"
    root.appendChild(connectedItem)

    // 模拟同帧已被移除的瞬态节点（未挂在 document 下，isConnected === false）
    const transientItem = domEnv.document.createElement("div")
    transientItem.className = "target-item"
    transientItem.id = "transient"

    domEnv.emitMutations(root, [
      {
        addedNodes: [
          transientItem as unknown as Node,
          connectedItem as unknown as Node,
        ] as unknown as NodeList,
      },
    ])

    expect(seen).toEqual(["connected:true"])
    stop()
    DOMToolkit.destroy()
  })

  it("delivers all addedNodes when rootNode is a disconnected container", async () => {
    const { DOMToolkit } = await import("~utils/dom-toolkit")
    const detachedRoot = domEnv.document.createElement("div")
    expect(detachedRoot.isConnected).toBe(false)

    const seen: string[] = []
    const stop = DOMToolkit.each(
      ".detached-item",
      (el) => {
        seen.push(el.id)
      },
      { parent: detachedRoot as unknown as Node },
    )

    const childA = domEnv.document.createElement("div")
    childA.className = "detached-item"
    childA.id = "a"
    detachedRoot.appendChild(childA)

    const childB = domEnv.document.createElement("div")
    childB.className = "detached-item"
    childB.id = "b"
    // 即使节点此时自身尚未连入 document（甚至尚未 append 到 detachedRoot），
    // 由于 rootNode 本身是游离容器，不应被 !isConnected 静默丢弃
    domEnv.emitMutations(detachedRoot, [
      {
        addedNodes: [childA as unknown as Node, childB as unknown as Node] as unknown as NodeList,
      },
    ])

    expect(seen).toEqual(["a", "b"])
    stop()
    DOMToolkit.destroy()
  })

  it("delivers addedNodes for test stubs lacking isConnected property", async () => {
    const { DOMToolkit } = await import("~utils/dom-toolkit")
    const stubRoot = {
      nodeType: 1,
      querySelectorAll: () => [],
    } as unknown as Node

    const stubAdded = new MockElement("div", null)
    stubAdded.className = "stub-item"
    stubAdded.id = "stub-1"
    Object.defineProperty(stubAdded, "isConnected", { value: undefined })

    const resolvedPromise = DOMToolkit.get(".stub-item", {
      parent: stubRoot,
      timeout: 500,
    })

    domEnv.emitMutations(stubRoot, [
      {
        addedNodes: [stubAdded as unknown as Node] as unknown as NodeList,
      },
    ])

    const resolved = await resolvedPromise
    expect((resolved as unknown as MockElement | null)?.id).toBe("stub-1")
    DOMToolkit.destroy()
  })

  it("deduplicates duplicate addedNodes within the same mutation batch via seenNodes", async () => {
    const { DOMToolkit } = await import("~utils/dom-toolkit")
    const root = domEnv.document.body!

    const sharedNode = domEnv.document.createElement("div")
    sharedNode.className = "dup-item"
    sharedNode.id = "dup"
    root.appendChild(sharedNode)

    // 先挂上第一个订阅以观察同一节点在同一批多条 MutationRecord 中只触发一次回调
    let invokeCount = 0
    const handle = DOMToolkit.get(".dup-item-never-matches", {
      parent: root as unknown as Node,
      timeout: 0,
    })
    void handle

    const received: string[] = []
    const stop = DOMToolkit.each(
      ".dup-item",
      (el) => {
        invokeCount += 1
        received.push(el.id)
      },
      { parent: root as unknown as Node },
    )

    // 初始 existing 已命中一次，重置计数以验证同一批 mutation 内去重
    received.length = 0
    invokeCount = 0

    // 创建另一个尚未 processed 的节点，在同批两条 mutation record 中重复出现
    const batchNode = domEnv.document.createElement("div")
    batchNode.className = "dup-item"
    batchNode.id = "batch-dup"
    root.appendChild(batchNode)

    domEnv.emitMutations(root, [
      { addedNodes: [batchNode as unknown as Node] as unknown as NodeList },
      { addedNodes: [batchNode as unknown as Node] as unknown as NodeList },
    ])

    expect(invokeCount).toBe(1)
    expect(received).toEqual(["batch-dup"])
    stop()
    DOMToolkit.destroy()
  })

  it("stops early without TDZ ReferenceError when each() callback returns false on initial existing element", async () => {
    const { DOMToolkit } = await import("~utils/dom-toolkit")
    const root = domEnv.document.body!

    const first = domEnv.document.createElement("div")
    first.className = "early-stop-item"
    first.id = "first"
    const second = domEnv.document.createElement("div")
    second.className = "early-stop-item"
    second.id = "second"
    root.appendChild(first)
    root.appendChild(second)

    const seen: string[] = []
    expect(() => {
      const stop = DOMToolkit.each(
        ".early-stop-item",
        (el) => {
          seen.push(el.id)
          return false
        },
        { parent: root as unknown as Node },
      )
      stop()
    }).not.toThrow()

    expect(seen).toEqual(["first"])

    // 后续再新增元素不应再触发已早停的回调
    const third = domEnv.document.createElement("div")
    third.className = "early-stop-item"
    third.id = "third"
    root.appendChild(third)
    domEnv.emitMutations(root, [{ addedNodes: [third as unknown as Node] as unknown as NodeList }])
    expect(seen).toEqual(["first"])

    DOMToolkit.destroy()
  })

  it("skips disconnected addedNode for subsequent shared callbacks when an earlier callback removes it", async () => {
    const { DOMToolkit } = await import("~utils/dom-toolkit")
    const root = domEnv.document.body!

    const firstSeen: string[] = []
    const secondSeen: string[] = []

    const stopFirst = DOMToolkit.each(
      ".shared-prune-item",
      (el) => {
        firstSeen.push(el.id)
        el.remove()
      },
      { parent: root as unknown as Node },
    )

    const stopSecond = DOMToolkit.each(
      ".shared-prune-item",
      (el) => {
        secondSeen.push(el.id)
      },
      { parent: root as unknown as Node },
    )

    const target = domEnv.document.createElement("div")
    target.className = "shared-prune-item"
    target.id = "will-be-removed"
    root.appendChild(target)

    domEnv.emitMutations(root, [{ addedNodes: [target as unknown as Node] as unknown as NodeList }])

    expect(firstSeen).toEqual(["will-be-removed"])
    expect(secondSeen).toEqual([])

    stopFirst()
    stopSecond()
    DOMToolkit.destroy()
  })
})
