/**
 * Patch Edge Add-ons Store locales
 *
 * Replaces extensionName in all _locales/<lang>/messages.json with shorter,
 * Edge-store-compliant titles (≤ 45 chars). Does NOT modify source files.
 *
 * Usage: node scripts/patch-edge-locales.mjs [build-dir]
 * Default build-dir: build/chrome-mv3-edge
 */

import fs from "fs"
import path from "path"

/**
 * Per-locale short titles for the Edge Add-ons Store.
 * Keys must match the _locales directory names produced by Plasmo.
 */
const EDGE_NAME_MAX = 45

const EDGE_NAMES = {
  en: "Ophel Atlas: AI Chat Outline & Folders",
  zh_CN: "Ophel Atlas：AI 对话大纲导航与文件夹整理",
  zh_TW: "Ophel Atlas：AI 對話大綱導航與資料夾整理",
  de: "Ophel Atlas: KI-Chat-Ordner & Gliederung",
  es: "Ophel Atlas: Carpetas y Esquemas de Chat IA",
  fr: "Ophel Atlas: Dossiers et Plan de Chat IA",
  it: "Ophel Atlas: Cartelle e Outline Chat IA",
  ja: "Ophel Atlas：AIチャット目次・フォルダ整理",
  ko: "Ophel Atlas: AI 대화 목차·폴더 정리",
  pt_BR: "Ophel Atlas: Pastas e Esquemas de Chat IA",
  ru: "Ophel Atlas: Папки и оглавление ИИ-чатов",
  vi: "Ophel Atlas: Mục lục & Thư mục Chat AI",
}

for (const [locale, name] of Object.entries(EDGE_NAMES)) {
  if (name.length > EDGE_NAME_MAX) {
    console.error(
      `[patch-edge-locales] Edge name for locale "${locale}" exceeds ${EDGE_NAME_MAX} chars (${name.length}): ${name}`,
    )
    process.exit(1)
  }
}

const buildDir = process.argv[2] ?? "build/chrome-mv3-edge"
const localesDir = path.join(buildDir, "_locales")

if (!fs.existsSync(localesDir)) {
  console.error(`[patch-edge-locales] _locales not found in: ${buildDir}`)
  process.exit(1)
}

const langs = fs.readdirSync(localesDir)
let patched = 0
let skipped = 0

for (const lang of langs) {
  const msgPath = path.join(localesDir, lang, "messages.json")
  if (!fs.existsSync(msgPath)) continue

  const pkg = JSON.parse(fs.readFileSync(msgPath, "utf8"))
  if (!pkg.extensionName) continue

  const edgeName = EDGE_NAMES[lang]
  if (!edgeName) {
    console.warn(`[patch-edge-locales] No Edge name for locale "${lang}", keeping original`)
    skipped++
    continue
  }

  pkg.extensionName.message = edgeName
  fs.writeFileSync(msgPath, JSON.stringify(pkg, null, 2) + "\n")
  patched++
}

console.log(`[patch-edge-locales] Patched ${patched} locale(s), skipped ${skipped} (no mapping).`)
