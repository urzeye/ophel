import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { afterEach, describe, expect, it, vi } from "vitest"

import { AISTUDIO_CONFIG } from "~adapters/aistudio-config"
import { CHATGLM_CONFIG } from "~adapters/chatglm-config"
import { CHATGPT_CONFIG } from "~adapters/chatgpt-config"
import { CLAUDE_CONFIG } from "~adapters/claude-config"
import { DEEPSEEK_CONFIG } from "~adapters/deepseek-config"
import { DOUBAO_CONFIG } from "~adapters/doubao-config"
import { GEMINI_CONFIG } from "~adapters/gemini-config"
import { GEMINI_ENTERPRISE_CONFIG } from "~adapters/gemini-enterprise-config"
import { GROK_CONFIG } from "~adapters/grok-config"
import { IMA_CONFIG } from "~adapters/ima-config"
import { KIMI_CONFIG } from "~adapters/kimi-config"
import { NOTEBOOK_CONFIG } from "~adapters/notebook-config"
import { QIANWEN_CONFIG } from "~adapters/qianwen-config"
import { QWEN_STUDIO_CONFIG } from "~adapters/qwen-studio-config"
import { YUANBAO_CONFIG } from "~adapters/yuanbao-config"
import { ZAI_CONFIG, ZAI_EXPORT_ROLE_ATTR } from "~adapters/zai-config"
import type { BuiltinSiteConfig, SitePackManifest } from "~adapters/declarative/types"
import { validateBuiltinSiteConfig, validateSitePackManifest } from "~adapters/declarative/validate"
import { collectChangedElements, isIgnoredMutation } from "~utils/dom-mutations"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(__dirname, "../../..")
const REGISTRY_SITES_DIR = path.join(REPO_ROOT, "registry/sites")

const BUILTIN_CONFIGS: Array<[string, BuiltinSiteConfig]> = [
  ["gemini-enterprise", GEMINI_ENTERPRISE_CONFIG],
  ["gemini", GEMINI_CONFIG],
  ["notebook", NOTEBOOK_CONFIG as BuiltinSiteConfig],
  ["chatgpt", CHATGPT_CONFIG],
  ["grok", GROK_CONFIG],
  ["aistudio", AISTUDIO_CONFIG],
  ["claude", CLAUDE_CONFIG],
  ["deepseek", DEEPSEEK_CONFIG],
  ["doubao", DOUBAO_CONFIG],
  ["ima", IMA_CONFIG],
  ["chatglm", CHATGLM_CONFIG],
  ["kimi", KIMI_CONFIG],
  ["qwen-studio", QWEN_STUDIO_CONFIG],
  ["qianwen", QIANWEN_CONFIG],
  ["yuanbao", YUANBAO_CONFIG],
  ["zai", ZAI_CONFIG],
]

const EXPORT_ONLY_MARKER_PATTERNS = [
  /data-gh-export-role/i,
  /data-ophel-export/i,
  /data-gh-export-/i,
]

/**
 * 严格校验 CSS 选择器列表语法：
 * - 校验引号、圆括号、方括号成对闭合；
 * - 禁止空分支、尾随组合符、顶层非法前导组合符、花括号/分号/控制字符；
 * - 兼容 CSS Selectors Level 4 相对选择器（如 :has(> div)）与属性转义。
 */
function validateCssSelectorSyntax(selector: string): string | null {
  const trimmed = selector.trim()
  if (!trimmed) return "selector is empty"
  if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(trimmed)) {
    return "selector contains control characters"
  }

  let quote: "" | "'" | '"' = ""
  let escaped = false
  const stack: Array<"(" | "["> = []
  const topLevelBranches: string[] = []
  let branchStart = 0

  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i]
    if (escaped) {
      escaped = false
      continue
    }
    if (ch === "\\") {
      escaped = true
      continue
    }
    if (quote) {
      if (ch === quote) quote = ""
      continue
    }
    if (ch === "'" || ch === '"') {
      quote = ch
      continue
    }
    if (ch === "{" || ch === "}" || ch === ";") {
      return `selector contains unexpected token "${ch}"`
    }
    if (ch === "(" || ch === "[") {
      stack.push(ch)
      continue
    }
    if (ch === ")") {
      if (stack.pop() !== "(") return 'unmatched ")"'
      continue
    }
    if (ch === "]") {
      if (stack.pop() !== "[") return 'unmatched "]"'
      continue
    }
    if (ch === "," && stack.length === 0) {
      topLevelBranches.push(trimmed.slice(branchStart, i))
      branchStart = i + 1
    }
  }

  if (escaped) return "dangling escape backslash"
  if (quote) return `unclosed string quote ${quote}`
  if (stack.length > 0) return `unclosed delimiter "${stack[stack.length - 1]}"`

  topLevelBranches.push(trimmed.slice(branchStart))

  for (const rawBranch of topLevelBranches) {
    const branch = rawBranch.trim()
    if (!branch) return "empty selector branch around comma"
    if (/^[>+~]/.test(branch)) return `top-level selector starts with combinator: "${branch}"`
    if (/[>+~]$/.test(branch)) return `selector ends with combinator: "${branch}"`
    if (/[.#:]$/.test(branch)) return `selector ends with incomplete token: "${branch}"`
    // 检查顶层（不在括号/方括号/引号内）是否出现连续组合符/空块/重复前缀，以及方括号属性选择器完整性
    let q: "" | "'" | '"' = ""
    let esc = false
    const delims: Array<{ type: "(" | "["; start: number }> = []
    let prevCombinator = false
    for (let i = 0; i < branch.length; i++) {
      const c = branch[i]
      if (esc) {
        esc = false
        prevCombinator = false
        continue
      }
      if (c === "\\") {
        esc = true
        continue
      }
      if (q) {
        if (c === q) q = ""
        continue
      }
      if (c === "'" || c === '"') {
        q = c
        prevCombinator = false
        continue
      }
      if (c === "(" || c === "[") {
        delims.push({ type: c, start: i })
        prevCombinator = false
        continue
      }
      if (c === ")" || c === "]") {
        const opened = delims.pop()
        if (opened) {
          const inner = branch.slice(opened.start + 1, i).trim()
          if (!inner) return `empty "${opened.type}${c}" in "${branch}"`
          if (opened.type === "[" && /[=~|^$*]$/.test(inner)) {
            return `attribute selector missing value in "${branch}"`
          }
        }
        prevCombinator = false
        continue
      }
      if (delims.length > 0) continue
      if ((c === "." || c === "#") && (branch[i + 1] === "." || branch[i + 1] === "#")) {
        return `consecutive "${c}${branch[i + 1]}" token in "${branch}"`
      }
      if (/\s/.test(c)) continue
      if (c === ">" || c === "+" || c === "~") {
        if (prevCombinator) return `consecutive combinators in "${branch}"`
        prevCombinator = true
      } else {
        prevCombinator = false
      }
    }
  }

  return null
}

function splitTopLevelSelectorBranches(selector: string): string[] {
  const branches: string[] = []
  let start = 0
  let quote: "" | "'" | '"' = ""
  let escaped = false
  let depth = 0
  for (let i = 0; i < selector.length; i++) {
    const ch = selector[i]
    if (escaped) {
      escaped = false
      continue
    }
    if (ch === "\\") {
      escaped = true
      continue
    }
    if (quote) {
      if (ch === quote) quote = ""
      continue
    }
    if (ch === "'" || ch === '"') {
      quote = ch
      continue
    }
    if (ch === "(" || ch === "[") depth++
    else if (ch === ")" || ch === "]") depth--
    else if (ch === "," && depth === 0) {
      const part = selector.slice(start, i).trim().replace(/\s+/g, " ")
      if (part) branches.push(part)
      start = i + 1
    }
  }
  const tail = selector.slice(start).trim().replace(/\s+/g, " ")
  if (tail) branches.push(tail)
  return branches
}

function assertDisjointSelectorBranches(
  siteLabel: string,
  fieldA: string,
  selectorA: string | undefined | null,
  fieldB: string,
  selectorB: string | undefined | null,
): void {
  if (!selectorA?.trim() || !selectorB?.trim()) return
  const branchesA = new Set(splitTopLevelSelectorBranches(selectorA))
  const overlaps = splitTopLevelSelectorBranches(selectorB).filter((branch) =>
    branchesA.has(branch),
  )
  expect(
    overlaps,
    `${siteLabel}: ${fieldA} and ${fieldB} share identical top-level selector branch(es): ${overlaps.join(", ")}`,
  ).toEqual([])
}

function collectConfigSelectors(config: Record<string, unknown>): Array<[string, string]> {
  const entries: Array<[string, string]> = []
  const pushString = (keyPath: string, value: unknown) => {
    if (typeof value === "string" && value.trim()) {
      entries.push([keyPath, value])
    }
  }
  const pushStringList = (keyPath: string, value: unknown) => {
    if (Array.isArray(value)) {
      value.forEach((item, index) => pushString(`${keyPath}[${index}]`, item))
    }
  }

  const selectors = config.selectors as Record<string, unknown> | undefined
  if (selectors) {
    for (const [key, value] of Object.entries(selectors)) {
      if (typeof value === "string") pushString(`selectors.${key}`, value)
      else pushStringList(`selectors.${key}`, value)
    }
  }

  const exportConfig = config.export as Record<string, unknown> | undefined
  if (exportConfig) {
    pushString("export.userQuerySelector", exportConfig.userQuerySelector)
    pushString("export.assistantResponseSelector", exportConfig.assistantResponseSelector)
    pushString("export.turnSelector", exportConfig.turnSelector)
  }

  const widthSelectors = config.widthSelectors as Array<Record<string, unknown>> | undefined
  widthSelectors?.forEach((item, index) => {
    pushString(`widthSelectors[${index}].selector`, item.selector)
    pushString(`widthSelectors[${index}].globalSelector`, item.globalSelector)
  })

  const userQueryWidthSelectors = config.userQueryWidthSelectors as
    | Array<Record<string, unknown>>
    | undefined
  userQueryWidthSelectors?.forEach((item, index) => {
    pushString(`userQueryWidthSelectors[${index}].selector`, item.selector)
    pushString(`userQueryWidthSelectors[${index}].globalSelector`, item.globalSelector)
  })

  const panelAvoidance = config.panelAvoidance as Record<string, unknown> | undefined
  if (panelAvoidance) {
    pushString("panelAvoidance.scopeSelector", panelAvoidance.scopeSelector)
    pushStringList("panelAvoidance.obstacleSelectors", panelAvoidance.obstacleSelectors)
    ;(panelAvoidance.widthSelectors as Array<Record<string, unknown>> | undefined)?.forEach(
      (item, index) => {
        pushString(`panelAvoidance.widthSelectors[${index}].selector`, item.selector)
        pushString(`panelAvoidance.widthSelectors[${index}].globalSelector`, item.globalSelector)
      },
    )
    ;(panelAvoidance.insetSelectors as Array<Record<string, unknown>> | undefined)?.forEach(
      (item, index) => {
        pushString(`panelAvoidance.insetSelectors[${index}].selector`, item.selector)
        pushString(`panelAvoidance.insetSelectors[${index}].scopeSelector`, item.scopeSelector)
        pushStringList(
          `panelAvoidance.insetSelectors[${index}].obstacleSelectors`,
          item.obstacleSelectors,
        )
      },
    )
  }

  for (const modeKey of ["zenMode", "cleanMode"] as const) {
    const mode = config[modeKey] as Record<string, unknown> | undefined
    if (!mode) continue
    pushStringList(`${modeKey}.hide`, mode.hide)
    pushStringList(`${modeKey}.preserveFlow`, mode.preserveFlow)
    pushString(
      `${modeKey}.rootClass.selector`,
      (mode.rootClass as Record<string, unknown>)?.selector,
    )
    ;(mode.styles as Array<Record<string, unknown>> | undefined)?.forEach((item, index) => {
      pushString(`${modeKey}.styles[${index}].selector`, item.selector)
      pushString(`${modeKey}.styles[${index}].globalSelector`, item.globalSelector)
    })
  }

  const autoHideInput = config.autoHideInput as Record<string, unknown> | undefined
  if (autoHideInput) {
    pushString("autoHideInput.container", autoHideInput.container)
    pushString("autoHideInput.scrollContainer", autoHideInput.scrollContainer)
    ;(autoHideInput.styles as Array<Record<string, unknown>> | undefined)?.forEach(
      (item, index) => {
        pushString(`autoHideInput.styles[${index}].selector`, item.selector)
        pushString(`autoHideInput.styles[${index}].globalSelector`, item.globalSelector)
      },
    )
  }

  const conversation = config.conversation as Record<string, unknown> | undefined
  if (conversation) {
    pushString("conversation.itemSelector", conversation.itemSelector)
    pushString("conversation.titleSelector", conversation.titleSelector)
    pushString("conversation.activeMatch", conversation.activeMatch)
  }
  pushString("conversationTitleSelector", config.conversationTitleSelector)

  const generating = config.generating as Record<string, unknown> | undefined
  if (generating) {
    pushStringList("generating.existsSelectors", generating.existsSelectors)
  }

  const modelSwitcher = config.modelSwitcher as Record<string, unknown> | undefined
  if (modelSwitcher) {
    pushStringList("modelSwitcher.selectorButtonSelectors", modelSwitcher.selectorButtonSelectors)
    pushString("modelSwitcher.menuItemSelector", modelSwitcher.menuItemSelector)
    pushString("modelSwitcher.subMenuSelector", modelSwitcher.subMenuSelector)
  }

  const documentOutline = config.documentOutline as Record<string, unknown> | undefined
  if (documentOutline) {
    pushString("documentOutline.container", documentOutline.container)
    pushString("documentOutline.scrollContainer", documentOutline.scrollContainer)
    pushStringList("documentOutline.exclude", documentOutline.exclude)
  }

  const themeSync = config.themeSync as Record<string, unknown> | undefined
  ;(themeSync?.domSync as Array<Record<string, unknown>> | undefined)?.forEach((item, index) => {
    pushString(`themeSync.domSync[${index}].selector`, item.selector)
  })

  const privateSelectors = config.sitePrivateSelectors as Record<string, unknown> | undefined
  if (privateSelectors) {
    for (const [key, value] of Object.entries(privateSelectors)) {
      if (typeof value === "string") pushString(`sitePrivateSelectors.${key}`, value)
      else pushStringList(`sitePrivateSelectors.${key}`, value)
    }
  }

  return entries
}

function loadRegistryManifests(): Array<{ fileName: string; manifest: SitePackManifest }> {
  const files = fs
    .readdirSync(REGISTRY_SITES_DIR)
    .filter((file) => file.endsWith(".json"))
    .sort()
  return files.map((fileName) => {
    const raw = fs.readFileSync(path.join(REGISTRY_SITES_DIR, fileName), "utf8")
    return { fileName, manifest: JSON.parse(raw) as SitePackManifest }
  })
}

const installMinimalBrowserGlobals = () => {
  const createMinimalEl = () => ({
    matches: () => false,
    closest: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
    setAttribute: () => {},
    appendChild: () => {},
    outerHTML: "",
  })
  const fakeElement = createMinimalEl()
  const fakeDoc = {
    body: fakeElement,
    head: fakeElement,
    documentElement: fakeElement,
    createElement: createMinimalEl,
    createElementNS: createMinimalEl,
    querySelector: () => null,
    querySelectorAll: () => [],
    getElementById: () => null,
    addEventListener: () => {},
    removeEventListener: () => {},
  }
  const fakeWin = {
    location: {
      hostname: "example.com",
      pathname: "/",
      href: "https://example.com/",
      origin: "https://example.com",
      search: "",
      hash: "",
    },
    addEventListener: () => {},
    removeEventListener: () => {},
  }
  vi.stubGlobal("document", fakeDoc)
  vi.stubGlobal("window", fakeWin)
  vi.stubGlobal("location", fakeWin.location)
  vi.stubGlobal("localStorage", {
    getItem: () => null,
    setItem: () => {},
    removeItem: () => {},
  })
  vi.stubGlobal("GM_getValue", () => undefined)
  vi.stubGlobal("GM_setValue", () => {})
  vi.stubGlobal("GM_deleteValue", () => {})
  vi.stubGlobal("__PLATFORM__", "userscript")
}

describe("34-site selector & export contract tests (16 built-in + 18 registry)", () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    vi.resetModules()
  })

  it("validates all 16 built-in site configs and all 18 registry SitePack manifests (total 34)", async () => {
    installMinimalBrowserGlobals()
    const { builtinAdapters } = await import("~adapters/builtin")
    const { DeclarativeAdapter } = await import("~adapters/declarative/adapter")
    const registryEntries = loadRegistryManifests()

    expect(BUILTIN_CONFIGS).toHaveLength(16)
    expect(builtinAdapters).toHaveLength(16)
    expect(registryEntries).toHaveLength(18)
    expect(BUILTIN_CONFIGS.length + registryEntries.length).toBe(34)

    // 1. 校验 16 个内置站点配置结构与全部选择器语法
    for (const [siteId, config] of BUILTIN_CONFIGS) {
      const allowedPrivateSelectorKeys = Object.keys(config.sitePrivateSelectors ?? {})
      const result = validateBuiltinSiteConfig(config, {
        allowedPrivateSelectorKeys,
        requiredPrivateSelectorKeys: allowedPrivateSelectorKeys,
        requiredCapabilities: [...config.capabilities],
      })
      expect(
        result.valid,
        `built-in config ${siteId} invalid: ${JSON.stringify(result.errors)}`,
      ).toBe(true)

      const selectorEntries = collectConfigSelectors(config as unknown as Record<string, unknown>)
      for (const [selectorPath, selectorValue] of selectorEntries) {
        const syntaxError = validateCssSelectorSyntax(selectorValue)
        expect(
          syntaxError,
          `built-in ${siteId} -> ${selectorPath} invalid CSS selector "${selectorValue}": ${syntaxError}`,
        ).toBeNull()
      }
      assertDisjointSelectorBranches(
        `built-in ${siteId}`,
        "selectors.userQuery",
        config.selectors.userQuery,
        "selectors.assistantResponse",
        config.selectors.assistantResponse,
      )
    }

    // 2. 校验 16 个内置适配器实例运行时返回的选择器，且运行时选择器绝不含导出期虚拟标记
    for (const adapter of builtinAdapters) {
      const siteId = adapter.getSiteId()
      const runtimeSelectors: Array<[string, string | null | undefined]> = [
        ["getUserQuerySelector", adapter.getUserQuerySelector()],
        ["getResponseContainerSelector", adapter.getResponseContainerSelector()],
        ...adapter
          .getChatContentSelectors()
          .map((sel, idx): [string, string] => [`getChatContentSelectors[${idx}]`, sel]),
      ]
      for (const [methodName, selectorValue] of runtimeSelectors) {
        if (!selectorValue?.trim()) continue
        const syntaxError = validateCssSelectorSyntax(selectorValue)
        expect(
          syntaxError,
          `adapter ${siteId}.${methodName}() invalid selector "${selectorValue}": ${syntaxError}`,
        ).toBeNull()
        for (const markerPattern of EXPORT_ONLY_MARKER_PATTERNS) {
          expect(
            markerPattern.test(selectorValue),
            `adapter ${siteId}.${methodName}() must not use export-only marker selector "${selectorValue}"`,
          ).toBe(false)
        }
      }

      const exportConfig = adapter.getExportConfig()
      if (exportConfig) {
        for (const [field, selectorValue] of [
          ["export.userQuerySelector", exportConfig.userQuerySelector],
          ["export.assistantResponseSelector", exportConfig.assistantResponseSelector],
          ["export.turnSelector", exportConfig.turnSelector],
        ] as const) {
          if (!selectorValue?.trim()) continue
          const syntaxError = validateCssSelectorSyntax(selectorValue)
          expect(
            syntaxError,
            `adapter ${siteId}.${field} invalid selector "${selectorValue}": ${syntaxError}`,
          ).toBeNull()
        }
        // userQuerySelector 与 assistantResponseSelector 不可共享相同顶层分支
        assertDisjointSelectorBranches(
          `adapter ${siteId}`,
          "export.userQuerySelector",
          exportConfig.userQuerySelector,
          "export.assistantResponseSelector",
          exportConfig.assistantResponseSelector,
        )
      }
    }

    // 3. 校验全部 18 个 registry/sites/*.json manifest、选择器语法与 DeclarativeAdapter 实例化
    for (const { fileName, manifest } of registryEntries) {
      const result = validateSitePackManifest(manifest)
      expect(result.valid, `registry/${fileName} invalid: ${JSON.stringify(result.errors)}`).toBe(
        true,
      )

      const selectorEntries = collectConfigSelectors(manifest as unknown as Record<string, unknown>)
      for (const [selectorPath, selectorValue] of selectorEntries) {
        const syntaxError = validateCssSelectorSyntax(selectorValue)
        expect(
          syntaxError,
          `registry/${fileName} -> ${selectorPath} invalid CSS selector "${selectorValue}": ${syntaxError}`,
        ).toBeNull()
      }
      assertDisjointSelectorBranches(
        `registry/${fileName}`,
        "selectors.userQuery",
        manifest.selectors.userQuery,
        "selectors.assistantResponse",
        manifest.selectors.assistantResponse,
      )

      const adapter = new DeclarativeAdapter(manifest)
      const runtimeSelectors: Array<[string, string | null | undefined]> = [
        ["getUserQuerySelector", adapter.getUserQuerySelector()],
        ["getResponseContainerSelector", adapter.getResponseContainerSelector()],
        ...adapter
          .getChatContentSelectors()
          .map((sel, idx): [string, string] => [`getChatContentSelectors[${idx}]`, sel]),
      ]
      for (const [methodName, selectorValue] of runtimeSelectors) {
        if (!selectorValue?.trim()) continue
        const syntaxError = validateCssSelectorSyntax(selectorValue)
        expect(
          syntaxError,
          `registry/${fileName} ${methodName}() invalid selector "${selectorValue}": ${syntaxError}`,
        ).toBeNull()
        for (const markerPattern of EXPORT_ONLY_MARKER_PATTERNS) {
          expect(
            markerPattern.test(selectorValue),
            `registry/${fileName} ${methodName}() must not use export-only marker selector "${selectorValue}"`,
          ).toBe(false)
        }
      }
      const exportConfig = adapter.getExportConfig()
      assertDisjointSelectorBranches(
        `registry/${fileName}`,
        "export.userQuerySelector",
        exportConfig?.userQuerySelector,
        "export.assistantResponseSelector",
        exportConfig?.assistantResponseSelector,
      )
    }
  })

  it("Bug #2 & #3 contract: QuickQuote does not swallow notion-ai user queries or rely on zai export-only virtual selectors", async () => {
    installMinimalBrowserGlobals()
    const { invalidateQuickQuoteSnapshotsForMutations } = await import(
      "~components/QuickQuoteActions"
    )
    class ContractElement {
      tagName: string
      attrs = new Map<string, string>()
      classList = new Set<string>()
      parentElement: ContractElement | null = null
      children: ContractElement[] = []
      constructor(tagName: string, attrs: Record<string, string> = {}, classes: string[] = []) {
        this.tagName = tagName.toUpperCase()
        for (const [k, v] of Object.entries(attrs)) this.attrs.set(k, v)
        classes.forEach((c) => this.classList.add(c))
      }
      get childNodes() {
        return this.children
      }
      appendChild(child: ContractElement) {
        child.parentElement = this
        this.children.push(child)
        return child
      }
      matches(selector: string): boolean {
        const syntaxError = validateCssSelectorSyntax(selector)
        if (syntaxError) {
          throw new SyntaxError(`Failed to execute 'matches' on 'Element': ${syntaxError}`)
        }
        return selector.split(",").some((raw) => {
          const parts = raw.trim().split(/\s+/).filter(Boolean)
          if (parts.length === 0) return false
          if (!this.matchesCompound(parts[parts.length - 1])) return false
          let cursor = this.parentElement
          for (let i = parts.length - 2; i >= 0; i--) {
            while (cursor && !cursor.matchesCompound(parts[i])) {
              cursor = cursor.parentElement
            }
            if (!cursor) return false
            cursor = cursor.parentElement
          }
          return true
        })
      }
      private matchesCompound(token: string): boolean {
        const tagMatch = token.match(/^[a-zA-Z0-9-]+/)
        if (tagMatch && this.tagName.toLowerCase() !== tagMatch[0].toLowerCase()) return false
        for (const cls of token.matchAll(/\.([a-zA-Z0-9_-]+)/g)) {
          if (!this.classList.has(cls[1])) return false
        }
        for (const attr of token.matchAll(/\[([^\]=]+)(?:=['"]?([^\]'"]+)['"]?)?\]/g)) {
          const actual = this.attrs.get(attr[1])
          if (actual === undefined) return false
          if (attr[2] !== undefined && actual !== attr[2]) return false
        }
        return true
      }
      closest(selector: string): ContractElement | null {
        let cur: ContractElement | null = this
        while (cur) {
          if (cur.matches(selector)) return cur
          cur = cur.parentElement
        }
        return null
      }
      querySelectorAll(selector: string): ContractElement[] {
        const syntaxError = validateCssSelectorSyntax(selector)
        if (syntaxError) {
          throw new SyntaxError(`Failed to execute 'querySelectorAll' on 'Element': ${syntaxError}`)
        }
        const out: ContractElement[] = []
        const walk = (node: ContractElement) => {
          for (const child of node.children) {
            if (child.matches(selector)) out.push(child)
            walk(child)
          }
        }
        walk(this)
        return out
      }
    }

    vi.stubGlobal("Element", ContractElement)
    vi.stubGlobal("HTMLElement", ContractElement)

    // 1. notion-ai 真实 DOM 层级：assistantResponseSelector 祖先包裹着 userQuerySelector 后代
    const notionManifest = JSON.parse(
      fs.readFileSync(path.join(REGISTRY_SITES_DIR, "notion-ai.json"), "utf8"),
    ) as SitePackManifest
    const notionUserSelector = notionManifest.selectors.userQuery!
    const notionAssistantSelector = notionManifest.export!.assistantResponseSelector!

    const editableRoot = new ContractElement("div", { "data-content-editable-root": "true" })
    const userStep = new ContractElement("div", { "data-agent-chat-user-step-id": "step-1" })
    const userLeaf = new ContractElement("span", { "data-content-editable-leaf": "true" })
    editableRoot.appendChild(userStep)
    userStep.appendChild(userLeaf)

    // 证实祖先包含关系存在：若误把 assistantResponseSelector 拼入 ignoreSelector 会吞掉用户提问
    const snapshots = new WeakMap<HTMLElement, string>()
    snapshots.set(userLeaf as unknown as HTMLElement, "old")
    const userMutation = {
      type: "characterData",
      target: { parentElement: userLeaf },
      addedNodes: [],
      removedNodes: [],
    } as unknown as MutationRecord

    const buggyResult = invalidateQuickQuoteSnapshotsForMutations(
      [userMutation],
      notionUserSelector,
      snapshots,
      { ignoreSelector: `.gh-quick-quote-chip-row, ${notionAssistantSelector}` },
    )
    expect(buggyResult.size).toBe(0)
    expect(snapshots.has(userLeaf as unknown as HTMLElement)).toBe(true)

    // 使用修复后的默认 ignoreSelector（仅 .gh-quick-quote-chip-row）：用户提问必须正确命中并失效快照
    const fixedResult = invalidateQuickQuoteSnapshotsForMutations(
      [userMutation],
      notionUserSelector,
      snapshots,
    )
    expect(fixedResult.size).toBe(1)
    expect(snapshots.has(userLeaf as unknown as HTMLElement)).toBe(false)

    // 2. zai 导出配置明确使用导出期虚拟属性，常态 DOM 中不应存在该标记；
    //    验证常态 userQuery 变更可命中，而普通未打标 AI 回复不会触发用户提问失效
    expect(ZAI_CONFIG.export.assistantResponseSelector).toContain(ZAI_EXPORT_ROLE_ATTR)
    expect(ZAI_CONFIG.selectors.userQuery).not.toContain(ZAI_EXPORT_ROLE_ATTR)

    const zaiUserMsg = new ContractElement("div", {}, ["user-message"])
    const zaiAiMsg = new ContractElement("div", {}, ["assistant-message"])
    const zaiSnapshots = new WeakMap<HTMLElement, string>()
    zaiSnapshots.set(zaiUserMsg as unknown as HTMLElement, "hello")

    const aiMutation = {
      type: "characterData",
      target: { parentElement: zaiAiMsg },
      addedNodes: [],
      removedNodes: [],
    } as unknown as MutationRecord
    expect(
      invalidateQuickQuoteSnapshotsForMutations([aiMutation], ".user-message", zaiSnapshots).size,
    ).toBe(0)
    expect(zaiSnapshots.has(zaiUserMsg as unknown as HTMLElement)).toBe(true)

    const zaiUserMutation = {
      type: "characterData",
      target: { parentElement: zaiUserMsg },
      addedNodes: [],
      removedNodes: [],
    } as unknown as MutationRecord
    expect(
      invalidateQuickQuoteSnapshotsForMutations([zaiUserMutation], ".user-message", zaiSnapshots)
        .size,
    ).toBe(1)
    expect(zaiSnapshots.has(zaiUserMsg as unknown as HTMLElement)).toBe(false)

    // 3. dom-mutations 对非法选择器零崩溃保护
    expect(isIgnoredMutation(userMutation, "[unclosed")).toBe(false)
    expect(collectChangedElements([userMutation], "[unclosed", "div >").size).toBe(0)

    // 4. 验证 CSS 选择器语法检查器本身能拒绝常见坏选择器（避免空验证）
    expect(validateCssSelectorSyntax("")).not.toBeNull()
    expect(validateCssSelectorSyntax(".a, , .b")).not.toBeNull()
    expect(validateCssSelectorSyntax("div >")).not.toBeNull()
    expect(validateCssSelectorSyntax("[data-id='x'")).not.toBeNull()
    expect(validateCssSelectorSyntax("div..foo")).not.toBeNull()
    expect(validateCssSelectorSyntax("div##bar")).not.toBeNull()
    expect(validateCssSelectorSyntax("div[]")).not.toBeNull()
    expect(validateCssSelectorSyntax("[data-id=]")).not.toBeNull()
    expect(validateCssSelectorSyntax("div:has()")).not.toBeNull()
    expect(validateCssSelectorSyntax("div:has(> span)")).toBeNull()
    expect(validateCssSelectorSyntax(".a { color: red; }")).not.toBeNull()
  })
})
