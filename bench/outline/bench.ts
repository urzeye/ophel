/**
 * 大纲提取性能基准（真实浏览器环境）
 *
 * 测量对象：ChatGPTAdapter.extractOutline —— 大纲刷新的核心开销，
 * 生产环境中由 MutationObserver 防抖后触发（长对话流式生成时反复执行）。
 *
 * 场景矩阵：
 * - wc-off（默认配置，showWordCount=false）
 * - wc-on 内容未变（命中 outlineWordCountCache，模拟无变化的定时刷新）
 * - wc-on 内容变化（全新适配器实例 = 缓存全冷；流式期间容器文本变化会使
 *   缓存签名失效，效果等同于全量重算）
 * - 规模曲线：50 / 100 / 200 轮，验证复杂度增长
 *
 * 运行模式：
 * - 默认：全部场景按序执行（场景间留出空闲让 GC 落在线计时段之外）
 * - ?scenario=N：只跑第 N 个场景。跨场景堆污染会显著扭曲数字
 *   （同一页面先跑大 fixture 再跑小 fixture，小 fixture 会被动承担前者的 GC），
 *   正式记录基线时请用隔离模式逐场景跑。
 *
 * 结果写入 window.__BENCH_RESULTS__，并渲染为页面表格。
 */

import { ChatGPTAdapter } from "~/adapters/chatgpt"

import { buildChatGPTConversationFixture } from "./fixture"

const WARMUP_ITERATIONS = 3
const TIMED_ITERATIONS = 15
/** 场景之间的空闲间隔（ms），让上一场景的垃圾回收落在计时段外 */
const SCENARIO_SETTLE_MS = 400

interface Scenario {
  name: string
  turns: number
  wordCount: boolean
  freshAdapterPerRun: boolean
  /** 每次计时前向最后一条助手回复追加一段文本，模拟流式生成（配合持久适配器验证增量缓存路径） */
  streamAppendPerRun?: boolean
}

interface ScenarioResult {
  name: string
  turns: number
  wordCount: boolean
  freshAdapterPerRun: boolean
  streamAppendPerRun?: boolean
  outlineItems: number
  totalWordCount: number
  /** 本页 extractOutline 实际调用次数（预热 + 计时 + 流式校验的参考调用），供剖析器对照 */
  extractOutlineCalls: number
  runsMs: number[]
  minMs: number
  p25Ms: number
  medianMs: number
  p75Ms: number
  maxMs: number
  meanMs: number
}

const SCENARIOS: Scenario[] = [
  { name: "wc-off(默认) 100轮", turns: 100, wordCount: false, freshAdapterPerRun: false },
  { name: "wc-on 未变 100轮", turns: 100, wordCount: true, freshAdapterPerRun: false },
  { name: "wc-on 变化 100轮", turns: 100, wordCount: true, freshAdapterPerRun: true },
  { name: "wc-off 50轮", turns: 50, wordCount: false, freshAdapterPerRun: false },
  { name: "wc-on 变化 50轮", turns: 50, wordCount: true, freshAdapterPerRun: true },
  { name: "wc-off 200轮", turns: 200, wordCount: false, freshAdapterPerRun: false },
  { name: "wc-on 变化 200轮", turns: 200, wordCount: true, freshAdapterPerRun: true },
  {
    name: "wc-on 流式追加 100轮",
    turns: 100,
    wordCount: true,
    freshAdapterPerRun: false,
    streamAppendPerRun: true,
  },
  {
    name: "wc-on 流式追加 200轮",
    turns: 200,
    wordCount: true,
    freshAdapterPerRun: false,
    streamAppendPerRun: true,
  },
]

/** 向最后一条助手回复追加一段确定性文本，模拟流式生成期间的内容增长 */
function appendStreamingParagraph(fixture: HTMLElement, runIndex: number): void {
  const assistants = fixture.querySelectorAll('[data-message-author-role="assistant"]')
  const markdown = assistants[assistants.length - 1]?.querySelector(".markdown")
  if (!markdown) throw new Error("fixture 缺少助手回复的 markdown 容器")
  const p = document.createElement("p")
  p.textContent = `流式追加 ${runIndex}：${"增量文本块".repeat(10 + runIndex)}。`
  markdown.appendChild(p)
}

/**
 * 在标准 fixture 上叠加两类边界结构（只用于流式场景，不影响既有场景的基线对照）：
 * - 第一条提问后紧跟两条助手回复（一条提问对应多条回复）
 * - 末尾追加一条没有助手回复的用户提问（空桶）
 * 配合持久/全新适配器结果一致性校验，覆盖分桶逻辑的边界语义。
 */
function decorateBoundaryStructures(fixture: HTMLElement): void {
  const firstAssistant = fixture.querySelector('[data-message-author-role="assistant"]')
  if (!firstAssistant) throw new Error("fixture 缺少助手回复")
  const clone = firstAssistant.cloneNode(true)
  firstAssistant.parentNode?.insertBefore(clone, firstAssistant.nextSibling)

  const trailingQuery = document.createElement("article")
  trailingQuery.setAttribute("data-testid", "conversation-turn-trailing")
  trailingQuery.innerHTML = `
    <div data-message-author-role="user" data-message-id="u-trailing">
      <span class="sr-only">你说：</span>
      <div class="whitespace-pre-wrap">这条提问还没有收到回复</div>
    </div>`
  fixture.appendChild(trailingQuery)
}

function percentile(sorted: number[], p: number): number {
  const idx = (sorted.length - 1) * p
  const lo = Math.floor(idx)
  const hi = Math.ceil(idx)
  if (lo === hi) return sorted[lo]
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo)
}

function summarize(
  scenario: Scenario,
  runsMs: number[],
  outlineItems: number,
  totalWordCount: number,
  extractOutlineCalls: number,
): ScenarioResult {
  const sorted = [...runsMs].sort((a, b) => a - b)
  const mean = runsMs.reduce((a, b) => a + b, 0) / runsMs.length
  return {
    ...scenario,
    outlineItems,
    totalWordCount,
    extractOutlineCalls,
    runsMs: runsMs.map((v) => Math.round(v * 100) / 100),
    minMs: Math.round(sorted[0] * 100) / 100,
    p25Ms: Math.round(percentile(sorted, 0.25) * 100) / 100,
    medianMs: Math.round(percentile(sorted, 0.5) * 100) / 100,
    p75Ms: Math.round(percentile(sorted, 0.75) * 100) / 100,
    maxMs: Math.round(sorted[sorted.length - 1] * 100) / 100,
    meanMs: Math.round(mean * 100) / 100,
  }
}

async function settle(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms))
}

async function runScenario(scenario: Scenario): Promise<ScenarioResult> {
  const fixture = buildChatGPTConversationFixture({ turns: scenario.turns })
  if (scenario.streamAppendPerRun) decorateBoundaryStructures(fixture)
  // 布局尺寸需 > 0 以走 isResponseContainerVisible 的可见路径；移出视口避免渲染噪音
  fixture.style.cssText = "position:absolute;left:-100000px;top:0;visibility:hidden;"
  document.body.appendChild(fixture)
  await settle(SCENARIO_SETTLE_MS)

  try {
    let extractOutlineCalls = 0
    let adapter = new ChatGPTAdapter()
    for (let i = 0; i < WARMUP_ITERATIONS; i += 1) {
      adapter.extractOutline(6, true, scenario.wordCount)
      extractOutlineCalls += 1
    }

    const runsMs: number[] = []
    let outlineItems = 0
    let totalWordCount = 0
    for (let i = 0; i < TIMED_ITERATIONS; i += 1) {
      if (scenario.freshAdapterPerRun) {
        adapter = new ChatGPTAdapter()
      }
      if (scenario.streamAppendPerRun && i > 0) {
        appendStreamingParagraph(fixture, i)
      }
      const start = performance.now()
      const outline = adapter.extractOutline(6, true, scenario.wordCount)
      extractOutlineCalls += 1
      runsMs.push(performance.now() - start)
      outlineItems = outline.length
      totalWordCount = outline.reduce((sum, item) => sum + (item.wordCount ?? 0), 0)
    }
    // 流式场景自检：增量缓存路径的最终结果必须与全量重算（全新适配器）完全一致，
    // 以此验证缓存签名既不过度失效（性能）也不失效不足（正确性）
    if (scenario.streamAppendPerRun) {
      const reference = new ChatGPTAdapter().extractOutline(6, true, scenario.wordCount)
      extractOutlineCalls += 1
      const referenceWordCount = reference.reduce((sum, item) => sum + (item.wordCount ?? 0), 0)
      if (reference.length !== outlineItems || referenceWordCount !== totalWordCount) {
        throw new Error(
          `${scenario.name} 结果不一致：增量缓存路径 ${outlineItems} 条/${totalWordCount} 字，` +
            `全量重算 ${reference.length} 条/${referenceWordCount} 字`,
        )
      }
    }
    return summarize(scenario, runsMs, outlineItems, totalWordCount, extractOutlineCalls)
  } finally {
    fixture.remove()
  }
}

function render(results: ScenarioResult[]): void {
  const app = document.getElementById("app")
  if (!app) return
  const rows = results
    .map(
      (r) => `<tr>
        <td>${r.name}</td>
        <td>${r.outlineItems}</td>
        <td>${r.totalWordCount}</td>
        <td>${r.minMs}</td>
        <td>${r.medianMs}</td>
        <td>${r.p75Ms}</td>
        <td>${r.maxMs}</td>
      </tr>`,
    )
    .join("")
  app.innerHTML = `
    <h1>ophel 大纲提取基准</h1>
    <p id="status">BENCHMARK COMPLETE</p>
    <table>
      <thead><tr><th>场景</th><th>大纲条目</th><th>总字数</th><th>min ms</th><th>median ms</th><th>p75 ms</th><th>max ms</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
    <h2>原始数据</h2>
    <pre id="json">${JSON.stringify((window as unknown as { __BENCH_RESULTS__: unknown }).__BENCH_RESULTS__, null, 2)}</pre>
  `
}

async function main(): Promise<void> {
  const params = new URLSearchParams(location.search)
  const only = params.has("scenario") ? Number(params.get("scenario")) : null
  const scenarios = only === null ? SCENARIOS : SCENARIOS.filter((_, index) => index === only)
  if (scenarios.length === 0) {
    throw new Error(`未知 scenario 序号：${only}（共 ${SCENARIOS.length} 个）`)
  }

  const results: ScenarioResult[] = []
  for (const scenario of scenarios) {
    // 逐个执行并在页面标注进度，便于观察与调试
    const status = document.getElementById("status")
    if (status) status.textContent = `running: ${scenario.name}`
    // 让出主线程，避免与渲染帧互相干扰
    await settle(0)
    results.push(await runScenario(scenario))
  }

  ;(window as unknown as { __BENCH_RESULTS__: unknown }).__BENCH_RESULTS__ = {
    meta: {
      userAgent: navigator.userAgent,
      hardwareConcurrency: navigator.hardwareConcurrency,
      deviceMemory: (navigator as { deviceMemory?: number }).deviceMemory ?? null,
      platform: navigator.platform,
      date: new Date().toISOString(),
      warmupIterations: WARMUP_ITERATIONS,
      timedIterations: TIMED_ITERATIONS,
      fixtureSeed: 20261202,
    },
    results,
  }
  render(results)
}

void main()
