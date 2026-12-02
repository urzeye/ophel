/**
 * 大纲提取基准运行器：构建 → 本地静态服务 → 无头 Chrome（CDP）逐场景隔离运行 → 汇总。
 *
 * 用法：node scripts/bench-outline-run.mjs
 *
 * 设计要点：
 * - 每个场景在独立的浏览器 target（新文档、新堆）中运行，避免跨场景 GC 污染；
 * - 每个场景独立加载 PASSES 次页面，检验跨进程加载的稳定性；
 * - 结果写入 bench/outline/results/baseline.json，并在 stdout 输出 Markdown 表格。
 *
 * 依赖：Node.js ≥ 22（仅用内置 fetch / WebSocket，无额外依赖）与本机 Chrome/Chromium；
 * 非标准安装路径用 CHROME_PATH 环境变量指定浏览器可执行文件。
 */

import { spawn, spawnSync } from "node:child_process"
import fs from "node:fs"
import http from "node:http"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")

/** 每个场景重复加载页面的次数 */
const PASSES = 3

/**
 * 解析 Chrome/Chromium 可执行文件路径：
 * CHROME_PATH 环境变量优先，其次各平台常见安装位置，最后在 PATH 中查找。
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

/** 极简 CDP 客户端（浏览器级 WebSocket + flatten session） */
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

async function runScenarioPass(cdp, pageUrl, timeoutMs = 90000) {
  const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank" })
  try {
    const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true })
    await cdp.send("Page.enable", {}, sessionId)
    await cdp.send("Page.navigate", { url: pageUrl }, sessionId)

    const deadline = Date.now() + timeoutMs
    for (;;) {
      await new Promise((resolve) => setTimeout(resolve, 500))
      const ready = await cdp.send(
        "Runtime.evaluate",
        { expression: "Boolean(window.__BENCH_RESULTS__)", returnByValue: true },
        sessionId,
      )
      if (ready.result?.value === true) break
      if (Date.now() > deadline) {
        const state = await cdp.send(
          "Runtime.evaluate",
          {
            expression: "document.body ? document.body.innerText.slice(0, 500) : 'no body'",
            returnByValue: true,
          },
          sessionId,
        )
        throw new Error(`场景页面超时未完成：${pageUrl}\n页面状态：${state.result?.value}`)
      }
    }
    const result = await cdp.send(
      "Runtime.evaluate",
      { expression: "JSON.stringify(window.__BENCH_RESULTS__)", returnByValue: true },
      sessionId,
    )
    return JSON.parse(result.result.value)
  } finally {
    await cdp.send("Target.closeTarget", { targetId }).catch(() => {})
  }
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid]
}

async function main() {
  // 内置 WebSocket 自 Node.js 22 起默认可用，低版本尽早给出可读错误
  if (typeof WebSocket !== "function") {
    throw new Error(`基准运行器需要 Node.js ≥ 22（内置 WebSocket），当前版本 ${process.version}`)
  }
  const chromePath = resolveChromePath()

  console.log("== 构建基准 bundle ==")
  const build = spawnSync(process.execPath, [path.join(repoRoot, "scripts/bench-outline.mjs")], {
    cwd: repoRoot,
    stdio: "inherit",
  })
  if (build.status !== 0) process.exit(build.status ?? 1)

  const { server, port } = await serveRepoRoot()
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), "ophel-bench-chrome-"))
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

    // 直接按 bench.ts 的场景表跑（0..8）；名字从各次结果中取
    const SCENARIO_INDEXES = [0, 1, 2, 3, 4, 5, 6, 7, 8]
    const collected = new Map() // name -> { passes: ScenarioResult[] , meta }
    let meta = null

    for (const index of SCENARIO_INDEXES) {
      for (let pass = 0; pass < PASSES; pass += 1) {
        const url = `http://127.0.0.1:${port}/bench/outline/index.html?scenario=${index}`
        const payload = await runScenarioPass(cdp, url)
        meta = meta ?? payload.meta
        for (const result of payload.results) {
          if (!collected.has(result.name)) collected.set(result.name, [])
          collected.get(result.name).push(result)
        }
        const r = payload.results[0]
        console.log(
          `scenario=${index} pass=${pass + 1}/${PASSES}  ${r.name}: median=${r.medianMs}ms`,
        )
      }
    }

    cdp.close()

    const gitHead = spawnSync("git", ["rev-parse", "--short", "HEAD"], { cwd: repoRoot })
      .stdout.toString()
      .trim()

    const summary = {
      meta: {
        ...meta,
        passes: PASSES,
        chromeVersion: spawnSync(chromePath, ["--version"]).stdout.toString().trim(),
        cpu: os.cpus()[0]?.model ?? "unknown",
        cores: os.cpus().length,
        memoryGB: Math.round(os.totalmem() / 1024 ** 3),
        os: `${os.type()} ${os.release()} (${os.arch()})`,
        node: process.version,
        gitHead,
      },
      scenarios: [...collected.entries()].map(([name, passes]) => {
        const allRuns = passes.flatMap((p) => p.runsMs)
        const passMedians = passes.map((p) => p.medianMs)
        return {
          name,
          turns: passes[0].turns,
          wordCount: passes[0].wordCount,
          freshAdapterPerRun: passes[0].freshAdapterPerRun,
          outlineItems: passes[0].outlineItems,
          totalWordCount: passes[0].totalWordCount,
          passMediansMs: passMedians,
          medianMs: Math.round(median(allRuns) * 100) / 100,
          minMs: Math.min(...allRuns),
          maxMs: Math.max(...allRuns),
          runCount: allRuns.length,
        }
      }),
    }

    const outDir = path.join(repoRoot, "bench/outline/results")
    fs.mkdirSync(outDir, { recursive: true })
    const outFile = path.join(outDir, "baseline.json")
    fs.writeFileSync(outFile, JSON.stringify(summary, null, 2))

    console.log("\n== 基线结果 ==")
    console.log("| 场景 | 大纲条目 | 总字数 | median ms | min | max | 各轮中位数 |")
    console.log("| --- | ---: | ---: | ---: | ---: | ---: | --- |")
    for (const s of summary.scenarios) {
      console.log(
        `| ${s.name} | ${s.outlineItems} | ${s.totalWordCount} | ${s.medianMs} | ${s.minMs} | ${s.maxMs} | ${s.passMediansMs.join(", ")} |`,
      )
    }
    console.log(`\n结果已写入 ${path.relative(repoRoot, outFile)}`)
  } finally {
    chrome.kill()
    server.close()
    // 等 Chrome 进程真正退出再删 profile 目录，避免 ENOTEMPTY
    await Promise.race([
      new Promise((resolve) => chrome.once("exit", resolve)),
      new Promise((resolve) => setTimeout(resolve, 5000)),
    ])
    fs.rmSync(profileDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 })
  }
}

await main()
