/**
 * 大纲提取性能剖析器：在基准页面上采集三类数据，把基线耗时归因到具体函数。
 *
 * 用法：node scripts/bench-outline-profile.mjs
 * 产物：bench/outline/results/profile.json + stdout 汇总表。
 *
 * 每个场景最多跑三个独立页面加载（互不污染）：
 * 1. cpu：干净环境下的 V8 CPU Profile（100µs 采样），
 *    按 samples/timeDeltas 聚合 self time，并按 extractOutline 子树归因占比；
 * 2. counters：addScriptToEvaluateOnNewDocument 注入 DOM API 计数器
 *    （compareDocumentPosition / Range.toString / textContent / querySelector*），
 *    拿精确调用次数与文本物化量；此 pass 计时有插桩开销，只取计数；
 * 3. heap：HeapProfiler 分配采样，定位大字符串/对象分配来源。
 */

import { spawn, spawnSync } from "node:child_process"
import fs from "node:fs"
import http from "node:http"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")

/**
 * 解析 Chrome/Chromium 可执行文件路径：
 * CHROME_PATH 环境变量优先，其次各平台常见安装位置，最后在 PATH 中查找。
 * 与 bench-outline-run.mjs 同款。
 */
function resolveChromePath() {
  if (process.env.CHROME_PATH && fs.existsSync(process.env.CHROME_PATH)) {
    return process.env.CHROME_PATH
  }

  const candidates = []
  if (process.platform === "darwin") {
    candidates.push("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome")
  } else if (process.platform === "win32") {
    const roots = [
      process.env.PROGRAMFILES,
      process.env["PROGRAMFILES(X86)"],
      process.env.LOCALAPPDATA,
    ]
    for (const root of roots) {
      if (root) candidates.push(path.join(root, "Google/Chrome/Application/chrome.exe"))
    }
  } else {
    candidates.push(
      "/usr/bin/google-chrome",
      "/usr/bin/google-chrome-stable",
      "/usr/bin/chromium",
      "/usr/bin/chromium-browser",
      "/snap/bin/chromium",
    )
  }

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate
  }

  // 包管理器安装位置不固定，最后在 PATH 里找
  const names =
    process.platform === "win32"
      ? ["chrome.exe"]
      : ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser"]
  for (const name of names) {
    for (const dir of (process.env.PATH ?? "").split(path.delimiter)) {
      const candidate = path.join(dir, name)
      if (fs.existsSync(candidate)) return candidate
    }
  }

  throw new Error("未找到 Chrome/Chromium：请安装，或设置 CHROME_PATH 环境变量指向可执行文件")
}

const SAMPLING_INTERVAL_US = 100
/** 堆分配采样间隔（字节），越小越精确、开销越大 */
const HEAP_SAMPLING_INTERVAL_BYTES = 16384

/** 跑 CPU + counters 的场景（bench.ts 场景表下标） */
const CPU_SCENARIOS = [0, 1, 2, 4, 6]
/** 额外跑堆分配采样的场景 */
const HEAP_SCENARIOS = [1, 6]

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json",
}

function serveRepoRoot() {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost")
    let filePath = path.join(repoRoot, decodeURIComponent(url.pathname))
    if (!filePath.startsWith(repoRoot)) {
      res.writeHead(403).end()
      return
    }
    fs.stat(filePath, (err, stat) => {
      if (err) {
        res.writeHead(404).end("not found")
        return
      }
      if (stat.isDirectory()) filePath = path.join(filePath, "index.html")
      fs.readFile(filePath, (readErr, data) => {
        if (readErr) {
          res.writeHead(404).end("not found")
          return
        }
        res.writeHead(200, {
          "content-type": MIME[path.extname(filePath)] ?? "application/octet-stream",
        })
        res.end(data)
      })
    })
  })
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve({ server, port: server.address().port }))
  })
}

async function waitForDevToolsPort(profileDir, timeoutMs = 15000) {
  const portFile = path.join(profileDir, "DevToolsActivePort")
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const content = fs.readFileSync(portFile, "utf8").trim().split("\n")
      if (content[0]) return Number(content[0])
    } catch {
      // 文件尚未出现
    }
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  throw new Error("等待 Chrome DevToolsActivePort 超时")
}

/** 极简 CDP 客户端（浏览器级 WebSocket + flatten session），与 bench-outline-run.mjs 同款 */
async function connectCdp(debugPort) {
  const version = await (await fetch(`http://127.0.0.1:${debugPort}/json/version`)).json()
  const ws = new WebSocket(version.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => {
    ws.onopen = resolve
    ws.onerror = reject
  })
  let nextId = 1
  const pending = new Map()
  ws.onmessage = (event) => {
    const msg = JSON.parse(event.data)
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id)
      pending.delete(msg.id)
      if (msg.error) reject(new Error(`${msg.error.message} (${msg.error.code})`))
      else resolve(msg.result)
    }
  }
  return {
    send(method, params = {}, sessionId) {
      const id = nextId++
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject })
        ws.send(JSON.stringify({ id, method, params, sessionId }))
      })
    },
    close() {
      ws.close()
    },
  }
}

/** 注入页面的 DOM API 计数器（在页面任何脚本之前执行） */
function installDomCounters() {
  const counters = {
    compareDocumentPositionCalls: 0,
    createRangeCalls: 0,
    rangeToStringCalls: 0,
    rangeToStringChars: 0,
    textContentReads: 0,
    textContentChars: 0,
    querySelectorCalls: 0,
    querySelectorAllCalls: 0,
  }
  window.__PROFILE_COUNTERS__ = counters
  const wrap = (obj, key, before) => {
    const orig = obj[key]
    if (typeof orig !== "function") return
    obj[key] = function wrapped(...args) {
      before()
      return orig.apply(this, args)
    }
  }
  wrap(Node.prototype, "compareDocumentPosition", () => {
    counters.compareDocumentPositionCalls += 1
  })
  wrap(Document.prototype, "createRange", () => {
    counters.createRangeCalls += 1
  })
  const origRangeToString = Range.prototype.toString
  Range.prototype.toString = function wrappedRangeToString() {
    const text = origRangeToString.call(this)
    counters.rangeToStringCalls += 1
    counters.rangeToStringChars += text.length
    return text
  }
  const textContentDesc = Object.getOwnPropertyDescriptor(Node.prototype, "textContent")
  if (textContentDesc?.get) {
    Object.defineProperty(Node.prototype, "textContent", {
      ...textContentDesc,
      get() {
        const value = textContentDesc.get.call(this)
        counters.textContentReads += 1
        counters.textContentChars += value ? value.length : 0
        return value
      },
    })
  }
  for (const proto of [Element.prototype, Document.prototype]) {
    wrap(proto, "querySelector", () => {
      counters.querySelectorCalls += 1
    })
    wrap(proto, "querySelectorAll", () => {
      counters.querySelectorAllCalls += 1
    })
  }
}

async function openScenarioTarget(cdp) {
  const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank" })
  const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true })
  await cdp.send("Page.enable", {}, sessionId)
  return { targetId, sessionId }
}

async function waitForBenchResults(cdp, sessionId, timeoutMs = 120000) {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    await new Promise((resolve) => setTimeout(resolve, 500))
    const ready = await cdp.send(
      "Runtime.evaluate",
      { expression: "Boolean(window.__BENCH_RESULTS__)", returnByValue: true },
      sessionId,
    )
    if (ready.result?.value === true) return
    if (Date.now() > deadline) throw new Error("场景页面超时未完成")
  }
}

async function evaluateJson(cdp, sessionId, expression) {
  const result = await cdp.send("Runtime.evaluate", { expression, returnByValue: true }, sessionId)
  return result.result?.value ?? null
}

async function profileCpuPass(cdp, pageUrl) {
  const { targetId, sessionId } = await openScenarioTarget(cdp)
  try {
    await cdp.send("Profiler.enable", {}, sessionId)
    await cdp.send("Profiler.setSamplingInterval", { interval: SAMPLING_INTERVAL_US }, sessionId)
    await cdp.send("Profiler.start", {}, sessionId)
    await cdp.send("Page.navigate", { url: pageUrl }, sessionId)
    await waitForBenchResults(cdp, sessionId)
    const { profile } = await cdp.send("Profiler.stop", {}, sessionId)
    const bench = await evaluateJson(cdp, sessionId, "window.__BENCH_RESULTS__")
    return { profile, bench }
  } finally {
    await cdp.send("Target.closeTarget", { targetId }).catch(() => {})
  }
}

async function profileCountersPass(cdp, pageUrl) {
  const { targetId, sessionId } = await openScenarioTarget(cdp)
  try {
    await cdp.send(
      "Page.addScriptToEvaluateOnNewDocument",
      { source: `(${installDomCounters.toString()})()` },
      sessionId,
    )
    await cdp.send("Page.navigate", { url: pageUrl }, sessionId)
    await waitForBenchResults(cdp, sessionId)
    const counters = await evaluateJson(cdp, sessionId, "window.__PROFILE_COUNTERS__")
    const bench = await evaluateJson(cdp, sessionId, "window.__BENCH_RESULTS__")
    return { counters, bench }
  } finally {
    await cdp.send("Target.closeTarget", { targetId }).catch(() => {})
  }
}

async function profileHeapPass(cdp, pageUrl) {
  const { targetId, sessionId } = await openScenarioTarget(cdp)
  try {
    await cdp.send("HeapProfiler.enable", {}, sessionId)
    await cdp.send(
      "HeapProfiler.startSampling",
      { samplingInterval: HEAP_SAMPLING_INTERVAL_BYTES },
      sessionId,
    )
    await cdp.send("Page.navigate", { url: pageUrl }, sessionId)
    await waitForBenchResults(cdp, sessionId)
    const { profile } = await cdp.send("HeapProfiler.stopSampling", {}, sessionId)
    return { profile }
  } finally {
    await cdp.send("Target.closeTarget", { targetId }).catch(() => {})
  }
}

// ---------- 分析 ----------

function frameKey(callFrame) {
  const name = callFrame.functionName || "(anonymous)"
  return `${name} @L${callFrame.lineNumber + 1}`
}

/**
 * CPU profile 聚合：
 * - 每个节点的 self time = 其样本的 timeDeltas 之和（µs）
 * - V8 会把同一调用点的重复调用合并成一个 profile 节点，因此 extractOutline
 *   子树根的数量不等于真实调用次数；真实次数由 bench 页统计（extractOutlineCalls）
 * - 子树内按函数聚合 self / total：total 为 inclusive time，把每个节点的 self
 *   计入其路径上的每个不同函数（递归路径去重，避免递归调用重复计）
 */
function analyzeCpuProfile(profile) {
  const nodes = new Map(profile.nodes.map((n) => [n.id, n]))
  const selfUsByNode = new Map()
  const samples = profile.samples ?? []
  const deltas = profile.timeDeltas ?? []
  for (let i = 0; i < samples.length; i += 1) {
    selfUsByNode.set(samples[i], (selfUsByNode.get(samples[i]) ?? 0) + (deltas[i] ?? 0))
  }

  const selfUsByFn = new Map()
  const totalUsByFn = new Map()
  let outlineTotalUs = 0
  let outlineGcUs = 0
  let outlineSubtreeRoots = 0

  const walk = (nodeId, activeKeys) => {
    const node = nodes.get(nodeId)
    if (!node) return
    const selfUs = selfUsByNode.get(nodeId) ?? 0
    outlineTotalUs += selfUs
    const key = frameKey(node.callFrame)
    if (node.callFrame.functionName === "(garbage collector)") outlineGcUs += selfUs
    selfUsByFn.set(key, (selfUsByFn.get(key) ?? 0) + selfUs)
    // inclusive time：本节点 self 计入路径上所有祖先函数（递归帧只计一次）
    for (const activeKey of activeKeys) {
      totalUsByFn.set(activeKey, (totalUsByFn.get(activeKey) ?? 0) + selfUs)
    }
    const alreadyActive = activeKeys.has(key)
    if (!alreadyActive) {
      totalUsByFn.set(key, (totalUsByFn.get(key) ?? 0) + selfUs)
      activeKeys.add(key)
    }
    for (const child of node.children ?? []) walk(child, activeKeys)
    if (!alreadyActive) activeKeys.delete(key)
  }

  for (const node of profile.nodes) {
    if (node.callFrame.functionName === "extractOutline") {
      outlineSubtreeRoots += 1
      walk(node.id, new Set())
    }
  }

  // 全 profile 范围（含 fixture 构建、GC、idle）的 top self，供对照
  const globalSelfUsByFn = new Map()
  let profileTotalUs = 0
  for (const node of profile.nodes) {
    const selfUs = selfUsByNode.get(node.id) ?? 0
    profileTotalUs += selfUs
    const key = frameKey(node.callFrame)
    globalSelfUsByFn.set(key, (globalSelfUsByFn.get(key) ?? 0) + selfUs)
  }

  const toRows = (map, base) =>
    [...map.entries()]
      .map(([fn, us]) => ({
        fn,
        selfMs: Math.round((us / 1000) * 100) / 100,
        pctOfOutline: base > 0 ? Math.round((us / base) * 1000) / 10 : 0,
      }))
      .sort((a, b) => b.selfMs - a.selfMs)

  return {
    outlineSubtreeRoots,
    outlineTotalMs: Math.round((outlineTotalUs / 1000) * 100) / 100,
    outlineGcMs: Math.round((outlineGcUs / 1000) * 100) / 100,
    profileTotalMs: Math.round((profileTotalUs / 1000) * 100) / 100,
    bySelfInOutline: toRows(selfUsByFn, outlineTotalUs).slice(0, 20),
    byTotalInOutline: toRows(totalUsByFn, outlineTotalUs).slice(0, 20),
    globalTopSelf: toRows(globalSelfUsByFn, profileTotalUs).slice(0, 15),
  }
}

function analyzeHeapProfile(profile) {
  const bytesByFn = new Map()
  let totalBytes = 0
  const walk = (node) => {
    const selfSize = node.selfSize ?? 0
    totalBytes += selfSize
    const key = frameKey(node.callFrame)
    bytesByFn.set(key, (bytesByFn.get(key) ?? 0) + selfSize)
    for (const child of node.children ?? []) walk(child)
  }
  walk(profile.head)
  const top = [...bytesByFn.entries()]
    .map(([fn, bytes]) => ({
      fn,
      kb: Math.round(bytes / 1024),
      pct: totalBytes > 0 ? Math.round((bytes / totalBytes) * 1000) / 10 : 0,
    }))
    .sort((a, b) => b.kb - a.kb)
    .slice(0, 15)
  return { totalKb: Math.round(totalBytes / 1024), top }
}

/** 把 bundle 行号还原成该行源码片段，让匿名函数可辨认 */
function makeFrameDescriber() {
  const bundlePath = path.join(repoRoot, "bench/outline/dist/bench.iife.js")
  const lines = fs.readFileSync(bundlePath, "utf8").split("\n")
  return (fn) => {
    const match = / @L(\d+)$/.exec(fn)
    if (!match) return fn
    const line = lines[Number(match[1]) - 1]
    if (!line) return fn
    const snippet = line.trim().replace(/\s+/g, " ").slice(0, 80)
    return `${fn}  ${snippet}`
  }
}

async function main() {
  // 内置 WebSocket 自 Node.js 22 起默认可用，低版本尽早给出可读错误
  if (typeof WebSocket !== "function") {
    throw new Error(`剖析器需要 Node.js ≥ 22（内置 WebSocket），当前版本 ${process.version}`)
  }
  const chromePath = resolveChromePath()

  console.log("== 构建基准 bundle ==")
  const build = spawnSync(process.execPath, [path.join(repoRoot, "scripts/bench-outline.mjs")], {
    cwd: repoRoot,
    stdio: "inherit",
  })
  if (build.status !== 0) process.exit(build.status ?? 1)

  const describe = makeFrameDescriber()
  const { server, port } = await serveRepoRoot()
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), "ophel-profile-chrome-"))
  const chrome = spawn(
    chromePath,
    [
      "--headless",
      "--remote-debugging-port=0",
      `--user-data-dir=${profileDir}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-extensions",
      "--disable-background-timer-throttling",
      "--disable-backgrounding-occluded-windows",
      "--disable-renderer-backgrounding",
      "--mute-audio",
      "about:blank",
    ],
    { stdio: "ignore" },
  )

  try {
    const debugPort = await waitForDevToolsPort(profileDir)
    const cdp = await connectCdp(debugPort)
    const scenarioReports = []

    for (const index of CPU_SCENARIOS) {
      const url = `http://127.0.0.1:${port}/bench/outline/index.html?scenario=${index}`

      const cpu = await profileCpuPass(cdp, url)
      const cpuAnalysis = analyzeCpuProfile(cpu.profile)
      const scenarioName = cpu.bench?.results?.[0]?.name ?? `scenario ${index}`
      const medianMs = cpu.bench?.results?.[0]?.medianMs ?? null
      // 真实调用次数由 bench 页统计；profile 节点数因 V8 合并同位调用不等于调用次数
      const outlineCallCount = cpu.bench?.results?.[0]?.extractOutlineCalls ?? null
      console.log(
        `scenario=${index} cpu  ${scenarioName}: extractOutline 采样 ${cpuAnalysis.outlineTotalMs}ms / ${outlineCallCount ?? "?"} 次调用（bench median ${medianMs}ms）`,
      )

      const countersPass = await profileCountersPass(cdp, url)
      const counters = countersPass.counters
      console.log(
        `scenario=${index} counters  compareDocumentPosition=${counters.compareDocumentPositionCalls}  rangeToString=${counters.rangeToStringCalls}(${Math.round(counters.rangeToStringChars / 1024)}KB)  textContent=${counters.textContentReads}(${Math.round(counters.textContentChars / 1024)}KB)`,
      )

      let heap = null
      if (HEAP_SCENARIOS.includes(index)) {
        const heapPass = await profileHeapPass(cdp, url)
        heap = analyzeHeapProfile(heapPass.profile)
        console.log(`scenario=${index} heap  采样分配共 ${heap.totalKb}KB`)
      }

      scenarioReports.push({
        index,
        name: scenarioName,
        medianMs,
        outlineCallCount,
        cpu: cpuAnalysis,
        counters,
        heap,
      })
    }

    cdp.close()

    const gitHead = spawnSync("git", ["rev-parse", "--short", "HEAD"], { cwd: repoRoot })
      .stdout.toString()
      .trim()

    const summary = {
      meta: {
        date: new Date().toISOString(),
        samplingIntervalUs: SAMPLING_INTERVAL_US,
        heapSamplingIntervalBytes: HEAP_SAMPLING_INTERVAL_BYTES,
        chromeVersion: spawnSync(chromePath, ["--version"]).stdout.toString().trim(),
        cpu: os.cpus()[0]?.model ?? "unknown",
        node: process.version,
        gitHead,
      },
      scenarios: scenarioReports,
    }

    const outDir = path.join(repoRoot, "bench/outline/results")
    fs.mkdirSync(outDir, { recursive: true })
    const outFile = path.join(outDir, "profile.json")
    fs.writeFileSync(outFile, JSON.stringify(summary, null, 2))

    console.log("\n== extractOutline 子树函数耗时（self） ==")
    for (const report of scenarioReports) {
      console.log(`\n### ${report.name}（median ${report.medianMs}ms）`)
      console.log("| 函数 | self ms | 占 extractOutline |")
      console.log("| --- | ---: | ---: |")
      for (const row of report.cpu.bySelfInOutline.slice(0, 10)) {
        console.log(`| ${describe(row.fn)} | ${row.selfMs} | ${row.pctOfOutline}% |`)
      }
      if (report.heap) {
        console.log("\n堆分配 top：")
        console.log("| 函数 | 分配 KB | 占比 |")
        console.log("| --- | ---: | ---: |")
        for (const row of report.heap.top.slice(0, 8)) {
          console.log(`| ${describe(row.fn)} | ${row.kb} | ${row.pct}% |`)
        }
      }
    }
    console.log(`\n结果已写入 ${path.relative(repoRoot, outFile)}`)
  } finally {
    chrome.kill()
    server.close()
    await Promise.race([
      new Promise((resolve) => chrome.once("exit", resolve)),
      new Promise((resolve) => setTimeout(resolve, 5000)),
    ])
    fs.rmSync(profileDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 })
  }
}

await main()
