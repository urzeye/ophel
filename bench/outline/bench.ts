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
}

interface ScenarioResult {
  name: string
  turns: number
  wordCount: boolean
  freshAdapterPerRun: boolean
  outlineItems: number
  totalWordCount: number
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
]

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
): ScenarioResult {
  const sorted = [...runsMs].sort((a, b) => a - b)
  const mean = runsMs.reduce((a, b) => a + b, 0) / runsMs.length
  return {
    ...scenario,
    outlineItems,
    totalWordCount,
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
  // 布局尺寸需 > 0 以走 isResponseContainerVisible 的可见路径；移出视口避免渲染噪音
  fixture.style.cssText = "position:absolute;left:-100000px;top:0;visibility:hidden;"
  document.body.appendChild(fixture)
  await settle(SCENARIO_SETTLE_MS)

  try {
    let adapter = new ChatGPTAdapter()
    for (let i = 0; i < WARMUP_ITERATIONS; i += 1) {
      adapter.extractOutline(6, true, scenario.wordCount)
    }

    const runsMs: number[] = []
    let outlineItems = 0
    let totalWordCount = 0
    for (let i = 0; i < TIMED_ITERATIONS; i += 1) {
      if (scenario.freshAdapterPerRun) {
        adapter = new ChatGPTAdapter()
      }
      const start = performance.now()
      const outline = adapter.extractOutline(6, true, scenario.wordCount)
      runsMs.push(performance.now() - start)
      outlineItems = outline.length
      totalWordCount = outline.reduce((sum, item) => sum + (item.wordCount ?? 0), 0)
    }
    return summarize(scenario, runsMs, outlineItems, totalWordCount)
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
