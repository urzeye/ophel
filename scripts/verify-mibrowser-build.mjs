import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")

/** 小米浏览器扩展体积与清单规范限制 */
export const MIBROWSER_MAX_ZIP_BYTES = 20 * 1024 * 1024 // 20 MB
export const MIBROWSER_MAX_UNPACKED_BYTES = 50 * 1024 * 1024 // 50 MB
const REQUIRED_ICON_SIZES = ["16", "48", "128"]
const ALLOWED_PERMISSIONS = new Set(["storage", "scripting", "alarms"])
const ALLOWED_OPTIONAL_PERMISSIONS = new Set(["cookies"])

const collectFiles = (directory) =>
  fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const entryPath = path.join(directory, entry.name)
    return entry.isDirectory() ? collectFiles(entryPath) : [entryPath]
  })

/** 验证小米浏览器 MV3 产物的权限白名单、图标、脚本注册与体积边界；不代替真机运行验收。 */
export function verifyMiBrowserBuild(
  buildDirectory,
  scaffoldPath = path.join(projectRoot, ".plasmo/static/background/main-world-scripts.ts"),
) {
  assert(buildDirectory, "Usage: node scripts/verify-mibrowser-build.mjs <build-dir>")
  const root = path.resolve(buildDirectory)
  const manifest = JSON.parse(fs.readFileSync(path.join(root, "manifest.json"), "utf8"))

  assert.equal(manifest.manifest_version, 3, "Mi Browser requires Manifest V3")
  assert(!Object.hasOwn(manifest, "key"), "Chrome key must be removed")
  assert(
    !Object.hasOwn(manifest, "browser_specific_settings"),
    "browser_specific_settings must be absent",
  )
  assert(!Object.hasOwn(manifest, "commands"), "commands must be absent in Mi Browser manifest")

  assert(Array.isArray(manifest.permissions), "Missing required permissions")
  for (const permission of ALLOWED_PERMISSIONS) {
    assert(manifest.permissions.includes(permission), `Missing permission: ${permission}`)
  }
  for (const permission of manifest.permissions) {
    assert(ALLOWED_PERMISSIONS.has(permission), `Disallowed permission: ${permission}`)
  }

  const optionalPermissions = manifest.optional_permissions ?? []
  for (const permission of ALLOWED_OPTIONAL_PERMISSIONS) {
    assert(optionalPermissions.includes(permission), `Missing optional permission: ${permission}`)
  }
  for (const permission of optionalPermissions) {
    assert(
      ALLOWED_OPTIONAL_PERMISSIONS.has(permission),
      `Disallowed optional permission: ${permission}`,
    )
  }
  assert(
    manifest.optional_host_permissions?.includes("<all_urls>"),
    "SitePack/WebDAV optional host authorization is missing",
  )

  const requireFile = (reference) => {
    assert(typeof reference === "string" && reference.length > 0, "Missing resource reference")
    const resolved = path.resolve(root, reference)
    const relative = path.relative(root, resolved)
    assert(
      !relative.startsWith("..") && !path.isAbsolute(relative),
      `Resource outside build: ${reference}`,
    )
    assert(fs.statSync(resolved).isFile(), `Missing file: ${reference}`)
    return resolved
  }

  for (const size of REQUIRED_ICON_SIZES) {
    assert(requireFile(manifest.icons?.[size]).toLowerCase().endsWith(".png"))
    assert(requireFile(manifest.action?.default_icon?.[size]).toLowerCase().endsWith(".png"))
  }

  const background = fs.readFileSync(requireFile(manifest.background?.service_worker), "utf8")
  assert(!background.includes("PLASMO_BROWSER"), "Unreplaced PLASMO_BROWSER in background bundle")
  requireFile(manifest.action?.default_popup)
  requireFile("tabs/options.html")
  requireFile("tabs/perm-request.html")

  const hostPermissions = new Set(manifest.host_permissions ?? [])
  assert(manifest.content_scripts?.length > 0, "Content scripts are missing")
  for (const script of manifest.content_scripts) {
    assert(script.matches?.length > 0, "Content script match patterns are missing")
    for (const pattern of script.matches) {
      assert(hostPermissions.has(pattern), `Missing host_permission for match: ${pattern}`)
    }
    for (const reference of [...(script.js ?? []), ...(script.css ?? [])]) requireFile(reference)
  }

  const scaffold = fs.readFileSync(scaffoldPath, "utf8")
  const entries = [...scaffold.matchAll(/^import (\w+) from "url:([^"\r\n]+)"/gm)]
  assert(entries.length > 0, "MAIN world entry scaffold is empty")
  assert(background.includes("registerContentScripts"), "MAIN world registration is missing")

  const files = collectFiles(root)
  for (const [, id, source] of entries) {
    const stem = path.basename(source)
    assert(background.includes(id), `Missing MAIN world registration: ${id}`)
    assert(
      files.some((file) => {
        const name = path.basename(file)
        return name.startsWith(`${stem}.`) && name.endsWith(".js") && background.includes(name)
      }),
      `Missing MAIN world bundle reference: ${stem}`,
    )
  }

  for (const match of scaffold.matchAll(/"matches":\[([^\]]+)\]/g)) {
    for (const pattern of JSON.parse(`[${match[1]}]`)) {
      assert(hostPermissions.has(pattern), `Missing host_permission for MAIN world: ${pattern}`)
    }
  }

  const unpackedBytes = files.reduce((sum, file) => sum + fs.statSync(file).size, 0)
  assert(
    unpackedBytes <= MIBROWSER_MAX_UNPACKED_BYTES,
    `Unpacked size ${unpackedBytes} exceeds limit ${MIBROWSER_MAX_UNPACKED_BYTES}`,
  )

  return {
    version: manifest.version,
    mainWorldEntries: entries.length,
    fileCount: files.length,
    unpackedBytes,
    permissions: manifest.permissions,
    optionalPermissions,
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = verifyMiBrowserBuild(process.argv[2])
  const unpackedMb = (result.unpackedBytes / 1024 / 1024).toFixed(2)
  console.log(
    `[verify-mibrowser-build] OK: v${result.version}, ${result.mainWorldEntries} MAIN world entries, ${result.fileCount} files, ${unpackedMb} MB unpacked`,
  )
}
