#!/usr/bin/env node

/**
 * 下载 GitHub 最新正式 Release（或指定 tag）中的发布文件：
 * Chrome Web Store 上传包、Edge Add-ons 上传包、Firefox 包、Safari 包与油猴脚本。
 *
 * 用法：pnpm download:release [cws edge firefox safari userscript] [--tag <tag>] [--out-dir <目录>]
 * 默认下载全部 5 个文件到仓库根目录 downloads/release/<tag>/；重复执行覆盖同名文件。
 */

import { randomUUID } from "node:crypto"
import { mkdir, rename, rm, writeFile } from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { parseArgs } from "node:util"

const projectRoot = fileURLToPath(new URL("../", import.meta.url))
const repo = "urzeye/ophel"

const targets = {
  cws: {
    suffix: "-cws-upload.zip",
    format: "zip",
  },
  edge: {
    suffix: "-edge-addons-upload.zip",
    format: "zip",
  },
  firefox: {
    suffix: "-firefox.zip",
    format: "zip",
  },
  safari: {
    suffix: "-safari.zip",
    format: "zip",
  },
  userscript: {
    suffix: ".user.js",
    format: "userscript",
  },
}

const usage = `Usage: pnpm download:release [targets...] [options]

Targets: cws edge firefox safari userscript (default: all)

Options:
  -t, --tag <tag>            Download a specific release tag (default: latest)
  -o, --out-dir <directory>  Output directory (default: <repo>/downloads/release/<tag>)
  -h, --help                 Show help

Examples:
  pnpm download:release
  pnpm download:release cws edge firefox
  pnpm download:release --tag v1.3.9
  pnpm download:release --out-dir ./downloads/custom

Existing files are replaced only after a successful download and format check.`

async function request(url, extraHeaders = {}) {
  const response = await fetch(url, {
    headers: {
      "User-Agent": "ophel-download-release",
      ...extraHeaders,
    },
    signal: AbortSignal.timeout(120_000),
  })
  if (!response.ok) {
    throw new Error(`HTTP ${response.status} ${response.statusText}: ${url}`)
  }
  return response
}

async function fetchRelease(tag) {
  const endpoint = tag
    ? `https://api.github.com/repos/${repo}/releases/tags/${encodeURIComponent(tag)}`
    : `https://api.github.com/repos/${repo}/releases/latest`
  const headers = { Accept: "application/vnd.github+json" }
  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN
  if (token) {
    headers.Authorization = `Bearer ${token}`
  }

  const response = await request(endpoint, headers)
  const release = await response.json()
  if (!release?.tag_name || !Array.isArray(release.assets)) {
    throw new Error(`Invalid GitHub release payload from ${endpoint}`)
  }
  return release
}

function assertSafeName(name, label) {
  if (!name || name === "." || name === ".." || path.basename(name) !== name) {
    throw new Error(`Unsafe ${label}: ${name}`)
  }
}

function findAsset(release, targetName) {
  const { suffix } = targets[targetName]
  const matches = release.assets.filter(
    (asset) => typeof asset?.name === "string" && asset.name.endsWith(suffix),
  )
  if (matches.length !== 1 || !matches[0].browser_download_url) {
    throw new Error(
      `Expected exactly one *${suffix} asset in release ${release.tag_name} (found ${matches.length})`,
    )
  }
  assertSafeName(matches[0].name, "asset filename")
  return matches[0]
}

function checkFormat(format, data) {
  if (data.length === 0) throw new Error("Downloaded file is empty")

  if (format === "zip") {
    if (data.length < 4 || data.readUInt32LE(0) !== 0x04034b50) {
      throw new Error("Expected a ZIP package")
    }
    return
  }

  const metadata = data.subarray(0, 64 * 1024).toString("utf8")
  if (
    !/^\/\/ ==UserScript==\r?$/m.test(metadata) ||
    !/^\/\/ ==\/UserScript==\r?$/m.test(metadata)
  ) {
    throw new Error("Expected a userscript with a complete metadata block")
  }
}

async function downloadAsset(targetName, asset, outputDir) {
  const { format } = targets[targetName]
  console.log(`[${targetName}] Downloading ${asset.name}...`)
  const response = await request(asset.browser_download_url)
  const data = Buffer.from(await response.arrayBuffer())
  checkFormat(format, data)

  const destination = path.join(outputDir, asset.name)
  const temporaryPath = `${destination}.${randomUUID()}.part`
  try {
    await writeFile(temporaryPath, data, { flag: "wx" })
    await rename(temporaryPath, destination)
  } finally {
    await rm(temporaryPath, { force: true })
  }
  console.log(`[${targetName}] Saved ${destination} (${(data.length / 1024 / 1024).toFixed(2)} MB)`)
}

async function main() {
  const { values, positionals } = parseArgs({
    options: {
      tag: { type: "string", short: "t" },
      "out-dir": { type: "string", short: "o" },
      help: { type: "boolean", short: "h" },
    },
    allowPositionals: true,
  })
  if (values.help) {
    console.log(usage)
    return
  }

  const selected = [...new Set(positionals.length ? positionals : Object.keys(targets))]
  for (const name of selected) {
    if (!Object.hasOwn(targets, name)) {
      throw new Error(`Unknown target: ${name}. Choose from: ${Object.keys(targets).join(", ")}`)
    }
  }
  if (values.tag !== undefined && !values.tag.trim()) {
    throw new Error("--tag must not be empty")
  }
  if (values["out-dir"] !== undefined && !values["out-dir"].trim()) {
    throw new Error("--out-dir must not be empty")
  }

  const release = await fetchRelease(values.tag?.trim())
  assertSafeName(release.tag_name, "release tag")
  console.log(`Release: ${release.tag_name}`)

  const outputDir = path.resolve(
    values["out-dir"] ?? path.join(projectRoot, "downloads", "release", release.tag_name),
  )
  await mkdir(outputDir, { recursive: true })
  console.log(`Output: ${outputDir}`)

  const failed = []
  for (const name of selected) {
    try {
      const asset = findAsset(release, name)
      await downloadAsset(name, asset, outputDir)
    } catch (error) {
      failed.push(name)
      console.error(`[${name}] Failed: ${error.message}`)
      if (error.cause) console.error(`  ${error.cause.message}`)
    }
  }

  console.log(`\nDownloaded ${selected.length - failed.length}/${selected.length} files.`)
  if (failed.length > 0) {
    throw new Error(`Failed targets: ${failed.join(", ")}`)
  }
}

main().catch((error) => {
  console.error(`download-release: ${error.message}`)
  process.exitCode = 1
})
