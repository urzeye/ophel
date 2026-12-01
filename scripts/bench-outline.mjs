/**
 * 构建大纲提取基准（bench/outline）。
 *
 * esbuild 是 vite/tsx 的传递依赖，pnpm 不会提升到根 node_modules，
 * 这里通过 vite 的模块解析路径拿到 esbuild。
 *
 * 用法：node scripts/bench-outline.mjs
 * 产物：bench/outline/dist/bench.iife.js（随 bench/outline/index.html 在浏览器打开即可）
 */

import fs from "node:fs"
import { createRequire } from "node:module"
import path from "node:path"
import { fileURLToPath } from "node:url"

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const srcRoot = path.join(repoRoot, "src")

const requireHere = createRequire(import.meta.url)
const requireFromVite = createRequire(requireHere.resolve("vite"))
const esbuild = requireFromVite("esbuild")

/** `~/foo` -> `src/foo`，自行尝试扩展名（插件返回路径不走 resolveExtensions） */
const tildeAliasPlugin = {
  name: "tilde-alias",
  setup(build) {
    build.onResolve({ filter: /^~/ }, (args) => {
      const base = path.join(srcRoot, args.path.replace(/^~\/?/, ""))
      const candidates = [
        base,
        `${base}.ts`,
        `${base}.tsx`,
        `${base}.d.ts`,
        path.join(base, "index.ts"),
      ]
      for (const candidate of candidates) {
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
          return { path: candidate }
        }
      }
      return { path: base }
    })
  },
}

/** Plasmo 专用的 raw:/url: 资源前缀，基准不需要资源内容，统一 stub */
const plasmoAssetStubPlugin = {
  name: "plasmo-asset-stub",
  setup(build) {
    build.onResolve({ filter: /^(raw:|url:)/ }, (args) => ({
      path: args.path,
      namespace: "plasmo-asset-stub",
    }))
    build.onLoad({ filter: /.*/, namespace: "plasmo-asset-stub" }, () => ({
      contents: 'export default ""',
      loader: "js",
    }))
  },
}

const result = await esbuild.build({
  entryPoints: [path.join(repoRoot, "bench/outline/bench.ts")],
  outfile: path.join(repoRoot, "bench/outline/dist/bench.iife.js"),
  bundle: true,
  format: "iife",
  platform: "browser",
  target: "chrome120",
  charset: "utf8",
  logLevel: "info",
  define: {
    __PLATFORM__: '"extension"',
    "process.env.NODE_ENV": '"production"',
  },
  loader: {
    ".css": "empty",
    ".woff2": "empty",
    ".png": "empty",
  },
  plugins: [tildeAliasPlugin, plasmoAssetStubPlugin],
})

if (result.errors.length > 0) {
  process.exitCode = 1
}
