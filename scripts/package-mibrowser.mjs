import assert from "node:assert/strict"
import { existsSync, rmSync, statSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

import {
  MIBROWSER_MAX_UNPACKED_BYTES,
  MIBROWSER_MAX_ZIP_BYTES,
  verifyMiBrowserBuild,
} from "./verify-mibrowser-build.mjs"
import { zipDirectory } from "./zip-directory.mjs"

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")

/** 校验并打包小米浏览器 MV3 扩展 ZIP。 */
export function packageMiBrowserBuild(
  sourceDir = path.join(projectRoot, "build", "mibrowser-mv3-prod"),
  outputZip = path.join(projectRoot, "build", "mibrowser-mv3-prod.zip"),
) {
  const resolvedSource = path.resolve(sourceDir)
  const resolvedOutput = path.resolve(outputZip)

  assert(
    existsSync(resolvedSource) && statSync(resolvedSource).isDirectory(),
    `Mi Browser build output not found: ${resolvedSource}. Run \`pnpm build:mibrowser\` first.`,
  )

  const verification = verifyMiBrowserBuild(resolvedSource)
  rmSync(resolvedOutput, { force: true })
  zipDirectory(resolvedSource, resolvedOutput)

  assert(existsSync(resolvedOutput), `Failed to create zip: ${resolvedOutput}`)
  const zipBytes = statSync(resolvedOutput).size
  assert(zipBytes > 0, `Created zip is empty: ${resolvedOutput}`)
  assert(
    zipBytes <= MIBROWSER_MAX_ZIP_BYTES,
    `Created zip (${zipBytes} bytes) exceeds limit (${MIBROWSER_MAX_ZIP_BYTES} bytes)`,
  )

  return { outputZip: resolvedOutput, zipBytes, verification }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = packageMiBrowserBuild(process.argv[2], process.argv[3])
  const zipMb = (result.zipBytes / 1024 / 1024).toFixed(2)
  const unpackedMb = (result.verification.unpackedBytes / 1024 / 1024).toFixed(2)
  const maxZipMb = (MIBROWSER_MAX_ZIP_BYTES / 1024 / 1024).toFixed(0)
  const maxUnpackedMb = (MIBROWSER_MAX_UNPACKED_BYTES / 1024 / 1024).toFixed(0)

  console.log(`[package-mibrowser] OK: ${path.relative(projectRoot, result.outputZip)}`)
  console.log(
    `  - Version: v${result.verification.version} (MV3, no key/commands, ${result.verification.fileCount} files, ${result.verification.mainWorldEntries} MAIN world entries)`,
  )
  console.log(`  - Permissions: ${result.verification.permissions.join(", ")}`)
  console.log(
    `  - Optional Permissions: ${result.verification.optionalPermissions.join(", ") || "(none)"}`,
  )
  console.log(`  - ZIP Size: ${zipMb} MB / ${maxZipMb} MB (${result.zipBytes} bytes)`)
  console.log(
    `  - Unpacked Size: ${unpackedMb} MB / ${maxUnpackedMb} MB (${result.verification.unpackedBytes} bytes)`,
  )
}
