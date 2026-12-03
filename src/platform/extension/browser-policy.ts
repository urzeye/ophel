import type { PlatformCapability } from "../types"

// Plasmo 在所有扩展入口（包括 MAIN world）中注入，不依赖页面 UA 或后台 API。
// typeof 保护：共享代码 import 本模块时会进入油猴 Vite 构建，那里没有注入该变量
export const isSafariBuild =
  typeof process !== "undefined" && process.env.PLASMO_BROWSER === "safari"

// Plasmo 类型定义仅列举了内置浏览器名称，自定义目标 mibrowser 需放宽为 string 比较；
// 保持直接访问 process.env.PLASMO_BROWSER，确保 Parcel 构建期正常执行常量替换。
export const isMiBrowserBuild =
  typeof process !== "undefined" &&
  (process.env.PLASMO_BROWSER as string | undefined) === "mibrowser"

export const extensionCapabilities: Readonly<Record<PlatformCapability, boolean>> = {
  cookies: true,
  permissions: true,
  browserManagedHostPermissions: isSafariBuild,
  tabs: true,
  popupWindows: !isMiBrowserBuild,
  commands: !isMiBrowserBuild,
  declarativeNetRequest: !isSafariBuild && !isMiBrowserBuild,
  watermarkRemoval: !isSafariBuild && !isMiBrowserBuild,
  notifications: !isSafariBuild && !isMiBrowserBuild,
  windowFocus: !isSafariBuild && !isMiBrowserBuild,
  uninstallSurvey: !isSafariBuild && !isMiBrowserBuild,
}
