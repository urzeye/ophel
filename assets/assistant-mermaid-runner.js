;(function () {
  "use strict"

  const REQUEST_EVENT = "OPHEL_ASSISTANT_MERMAID_RENDER_REQUEST"
  const STARTED_EVENT = "OPHEL_ASSISTANT_MERMAID_RENDER_STARTED"
  const RESPONSE_EVENT = "OPHEL_ASSISTANT_MERMAID_RENDER_RESPONSE"
  const YIELD_BATCH_SIZE = 4
  const YIELD_TIME_BUDGET_MS = 16
  const PREVIEW_ATTR = "data-ophel-assistant-mermaid-preview-id"
  const PREVIEW_TOKEN_ATTR = "data-ophel-assistant-mermaid-render-token"
  const ROOT_ATTR = "data-ophel-assistant-mermaid-runner"
  const SANDBOX_ATTR = "data-ophel-mermaid-sandbox"
  const READY_FLAG = "__ophelAssistantMermaidRunnerReady"
  const TRUSTED_TYPES_POLICY_KEY = "__ophelAssistantMermaidTrustedTypesPolicy"

  if (window[READY_FLAG]) {
    return
  }

  window[READY_FLAG] = true
  document.documentElement?.setAttribute(ROOT_ATTR, "1")

  let initializedTheme = null
  let batchRenderedCount = 0
  let batchStartTime = 0
  let renderSandbox = null

  function getOrCreateRenderSandbox() {
    if (renderSandbox && renderSandbox.isConnected) {
      return renderSandbox
    }

    const existing = document.querySelector(`[${SANDBOX_ATTR}="1"]`)
    if (existing instanceof HTMLElement && existing.isConnected) {
      renderSandbox = existing
      return renderSandbox
    }

    const sandbox = document.createElement("div")
    sandbox.setAttribute(SANDBOX_ATTR, "1")
    sandbox.setAttribute("aria-hidden", "true")
    // 禁用 contain: strict（会触发 size containment 导致离屏测量盒 0x0 塌缩），仅启用 layout/style 隔离
    sandbox.style.cssText =
      "position:fixed;left:-99999px;top:0;width:1200px;visibility:hidden;pointer-events:none;contain:layout style;"
    ;(document.body || document.documentElement).appendChild(sandbox)
    renderSandbox = sandbox
    return renderSandbox
  }

  function getTrustedTypesPolicy() {
    if (window[TRUSTED_TYPES_POLICY_KEY]) {
      return window[TRUSTED_TYPES_POLICY_KEY]
    }

    const tt = window.trustedTypes
    if (!tt || typeof tt.createPolicy !== "function") {
      return null
    }

    try {
      const policy = tt.createPolicy("ophel-assistant-mermaid", {
        createHTML(value) {
          return value
        },
        createScript(value) {
          return value
        },
        createScriptURL(value) {
          return value
        },
      })

      window[TRUSTED_TYPES_POLICY_KEY] = policy
      return policy
    } catch (error) {
      console.warn("[AssistantMermaidRunner] Failed to create Trusted Types policy:", error)
      return null
    }
  }

  function ensureTrustedTypesDefaultPolicy() {
    const tt = window.trustedTypes
    if (!tt || typeof tt.createPolicy !== "function") {
      return
    }

    try {
      tt.createPolicy("default", {
        createHTML(value) {
          return value
        },
        createScript(value) {
          return value
        },
        createScriptURL(value) {
          return value
        },
      })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (!/default/i.test(message) && !/already exists/i.test(message)) {
        console.warn(
          "[AssistantMermaidRunner] Failed to create default Trusted Types policy:",
          error,
        )
      }
    }
  }

  function withTrustedHtmlAssignments(task) {
    ensureTrustedTypesDefaultPolicy()

    const policy = getTrustedTypesPolicy()
    if (!policy) {
      return task()
    }

    const descriptor = Object.getOwnPropertyDescriptor(Element.prototype, "innerHTML")
    if (!descriptor || typeof descriptor.set !== "function" || descriptor.configurable !== true) {
      return task()
    }

    Object.defineProperty(Element.prototype, "innerHTML", {
      configurable: true,
      enumerable: descriptor.enumerable === true,
      get: descriptor.get,
      set(value) {
        const nextValue =
          typeof value === "string"
            ? policy.createHTML(value)
            : value

        descriptor.set.call(this, nextValue)
      },
    })

    return Promise.resolve()
      .then(() => task())
      .finally(() => {
        Object.defineProperty(Element.prototype, "innerHTML", descriptor)
      })
  }

  function getMermaid() {
    const mermaid = window.mermaid
    if (!mermaid || typeof mermaid.render !== "function") {
      throw new Error("Mermaid runtime is unavailable")
    }
    return mermaid
  }

  function escapeAttributeSelectorValue(value) {
    if (typeof CSS !== "undefined" && typeof CSS.escape === "function") {
      return CSS.escape(value)
    }
    return String(value).replace(/\\/g, "\\\\").replace(/"/g, '\\"')
  }

  function findPreviewElement(previewId, allowShadowLookup) {
    if (!previewId) return null

    const selector = `[${PREVIEW_ATTR}="${escapeAttributeSelectorValue(previewId)}"]`
    const directMatch = document.querySelector(selector)
    if (directMatch) {
      return directMatch
    }

    // 分享图片导出将离屏文档挂载在 [data-ophel-export-renderer="true"] 的 open ShadowRoot 中；
    // 优先通过该固定宿主 O(1) 查找，既保证含 Mermaid 的图片导出可用，又无需回退全页遍历。
    const exportHosts = document.querySelectorAll('[data-ophel-export-renderer="true"]')
    for (const exportHost of exportHosts) {
      const exportMatch = exportHost.shadowRoot?.querySelector(selector)
      if (exportMatch) {
        return exportMatch
      }
    }

    // 非 Shadow DOM 站点在主文档未命中（例如过期请求容器已被宿主移除）时直接返回，
    // 避免回退执行 document.querySelectorAll("*") 遍历全页数万节点。
    if (allowShadowLookup === false) {
      return null
    }

    const visitedRoots = new Set([document])
    const rootStack = []

    const collectChildShadowRoots = (root) => {
      const descendants = root.querySelectorAll ? root.querySelectorAll("*") : []
      for (const element of descendants) {
        if (element.shadowRoot && !visitedRoots.has(element.shadowRoot)) {
          rootStack.push(element.shadowRoot)
        }
      }
    }

    collectChildShadowRoots(document)

    while (rootStack.length > 0) {
      const root = rootStack.pop()
      if (!root || visitedRoots.has(root)) continue
      visitedRoots.add(root)

      const candidate = root.querySelector ? root.querySelector(selector) : null
      if (candidate) {
        return candidate
      }

      collectChildShadowRoots(root)
    }

    return null
  }

  function isLatestRequest(previewElement, requestId) {
    return previewElement?.getAttribute(PREVIEW_TOKEN_ATTR) === requestId
  }

  function postStarted(requestId) {
    if (!requestId) return
    window.postMessage(
      {
        type: STARTED_EVENT,
        requestId,
      },
      "*",
    )
  }

  function postResponse(requestId, success, error) {
    window.postMessage(
      {
        type: RESPONSE_EVENT,
        requestId,
        success,
        error,
      },
      "*",
    )
  }

  function tryParseRenderedSvgAsXml(svgMarkup) {
    const parser = new DOMParser()
    const parsedDocument = parser.parseFromString(svgMarkup, "image/svg+xml")
    const parseError = parsedDocument.querySelector("parsererror")
    const svgElement = parsedDocument.documentElement

    if (parseError || !svgElement || svgElement.tagName.toLowerCase() !== "svg") {
      return null
    }

    return svgElement
  }

  function tryParseRenderedSvgAsHtml(svgMarkup) {
    const parser = new DOMParser()
    const parsedDocument = parser.parseFromString(svgMarkup, "text/html")
    return parsedDocument.querySelector("svg")
  }

  function decodeBase64Utf8(value) {
    const normalizedValue = value.replace(/\s+/g, "")
    const binary = atob(normalizedValue)
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0))
    return new TextDecoder().decode(bytes)
  }

  function decodeDataUrlContent(dataUrl) {
    if (!dataUrl || !dataUrl.startsWith("data:")) {
      return null
    }

    const commaIndex = dataUrl.indexOf(",")
    if (commaIndex === -1) {
      return null
    }

    const metadata = dataUrl.slice(0, commaIndex)
    const payload = dataUrl.slice(commaIndex + 1)

    try {
      return /;base64/i.test(metadata) ? decodeBase64Utf8(payload) : decodeURIComponent(payload)
    } catch (error) {
      console.warn("[AssistantMermaidRunner] Failed to decode iframe data URL:", error)
      return null
    }
  }

  function tryParseRenderedSvgFromIframe(svgMarkup) {
    const parser = new DOMParser()
    const parsedDocument = parser.parseFromString(svgMarkup, "text/html")
    const iframe = parsedDocument.querySelector("iframe")
    if (!iframe) {
      return null
    }

    const embeddedDocumentMarkup =
      iframe.getAttribute("srcdoc") ||
      decodeDataUrlContent(iframe.getAttribute("src") || "") ||
      iframe.innerHTML.trim()

    if (!embeddedDocumentMarkup) {
      return null
    }

    return (
      tryParseRenderedSvgAsXml(embeddedDocumentMarkup) ||
      tryParseRenderedSvgAsHtml(embeddedDocumentMarkup)
    )
  }

  function extractRenderedSvgElement(svgMarkup) {
    const normalizedMarkup =
      typeof svgMarkup === "string" ? svgMarkup.trim() : String(svgMarkup || "").trim()

    if (!normalizedMarkup) {
      throw new Error("Rendered SVG markup is empty")
    }

    const svgElement =
      tryParseRenderedSvgAsXml(normalizedMarkup) ||
      tryParseRenderedSvgAsHtml(normalizedMarkup) ||
      tryParseRenderedSvgFromIframe(normalizedMarkup)

    if (!svgElement) {
      throw new Error("Failed to parse rendered SVG")
    }

    return svgElement
  }

  function applyRenderedSvg(previewElement, svgMarkup) {
    const svgElement = extractRenderedSvgElement(svgMarkup)
    const importedSvg = document.importNode(svgElement, true)
    previewElement.replaceChildren(importedSvg)
  }

  async function renderMermaid(payload) {
    const { requestId, previewId, source, theme, exportImage, allowShadowLookup } = payload || {}

    postStarted(requestId)

    try {
      const previewElement = findPreviewElement(previewId, allowShadowLookup)
      if (!previewElement) {
        // 容器已被宿主页面重绘移除时，视为过期请求而不是实际渲染失败。
        postResponse(requestId, true)
        return false
      }

      if (!isLatestRequest(previewElement, requestId)) {
        postResponse(requestId, true)
        return false
      }

      const mermaid = getMermaid()
      const configurationKey = `${theme}:${exportImage === true}`
      if (initializedTheme !== configurationKey) {
        mermaid.initialize({
          startOnLoad: false,
          securityLevel: "strict",
          theme: theme === "dark" ? "dark" : "default",
          ...(exportImage === true ? { flowchart: { htmlLabels: false } } : {}),
        })
        initializedTheme = configurationKey
      }

      await withTrustedHtmlAssignments(async () => {
        if (typeof mermaid.parse === "function") {
          const parsed = await mermaid.parse(source, { suppressErrors: true })
          if (parsed === false) {
            throw new Error("Mermaid parse rejected")
          }
        }

        const renderId = `ophel-assistant-mermaid-${requestId}`
        const sandbox = getOrCreateRenderSandbox()
        let result
        try {
          result = await mermaid.render(renderId, source, sandbox)
        } finally {
          sandbox.replaceChildren()
        }
        if (!isLatestRequest(previewElement, requestId)) {
          postResponse(requestId, true)
          return
        }

        applyRenderedSvg(previewElement, result.svg)
        if (
          typeof result.bindFunctions === "function" &&
          isLatestRequest(previewElement, requestId)
        ) {
          result.bindFunctions(previewElement)
        }
      })

      postResponse(requestId, true)
      return true
    } catch (error) {
      postResponse(requestId, false, error instanceof Error ? error.message : String(error))
      return true
    }
  }

  function yieldToNextFrame() {
    return new Promise((resolve) => {
      if (typeof window.requestAnimationFrame === "function" && !document.hidden) {
        let settled = false
        let rafId = null
        let fallbackTimerId = null
        const finish = () => {
          if (settled) return
          settled = true
          if (rafId !== null && typeof window.cancelAnimationFrame === "function") {
            window.cancelAnimationFrame(rafId)
          }
          if (fallbackTimerId !== null) {
            window.clearTimeout(fallbackTimerId)
          }
          resolve()
        }
        // 与 64ms 定时器竞速：若 rAF 派发前用户切后台/最小化窗口，自动释放串行 renderQueue 防死锁
        fallbackTimerId = window.setTimeout(finish, 64)
        rafId = window.requestAnimationFrame(() => {
          rafId = null
          window.setTimeout(finish, 0)
        })
        return
      }
      if (document.hidden && typeof MessageChannel === "function") {
        const channel = new MessageChannel()
        channel.port1.onmessage = () => {
          channel.port1.onmessage = null
          channel.port1.close?.()
          channel.port2.close?.()
          resolve()
        }
        channel.port2.postMessage(null)
        return
      }
      window.setTimeout(resolve, 0)
    })
  }

  function shouldYieldAfterTask(didRender) {
    if (!didRender) {
      if (batchRenderedCount === 0) {
        batchStartTime = 0
      }
      return false
    }
    batchRenderedCount += 1
    if (
      batchRenderedCount >= YIELD_BATCH_SIZE ||
      Date.now() - batchStartTime >= YIELD_TIME_BUDGET_MS
    ) {
      batchRenderedCount = 0
      batchStartTime = 0
      return true
    }
    return false
  }

  // 初始化主题与渲染必须串行，避免页面增强和导出使用不同主题时互相污染；
  // 仅当本次确实执行了 Mermaid 渲染且达到批预算时让出主线程，跳过已过期请求的无效等待。
  let renderQueue = Promise.resolve()
  window.addEventListener("message", (event) => {
    const payload = event.data

    // Userscript 沙箱下 event.source 可能与页面 window 不全等，
    // 这里优先按消息类型识别，避免合法请求被误丢弃。
    if (event.source !== window && payload?.type !== REQUEST_EVENT) return
    if (payload?.type !== REQUEST_EVENT) return

    renderQueue = renderQueue
      .then(() => {
        if (batchStartTime === 0) {
          batchStartTime = Date.now()
        }
        return renderMermaid(payload)
      })
      .then((didRender) => (shouldYieldAfterTask(didRender) ? yieldToNextFrame() : undefined))
      .catch(() => {})
  })
})()
