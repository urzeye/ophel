import type { WebDAVAction, WebDAVConfig, WebDAVTransport, SyncResult } from "~types/webdav"
/**
 * Platform Abstraction Layer - Type Definitions
 *
 * 定义平台能力接口，用于同时支持浏览器扩展和油猴脚本
 */

import type { RemoteConfigCheckResult, RemoteConfigState } from "~core/remote-config-types"
import type {
  SitePackOriginBindingIssue,
  SitePackOriginReferenceEntry,
} from "~core/site-pack-origin-references"
import type { SitePackOriginBinding } from "~core/site-pack-origin-bindings"
import type { AIStudioModelsResponse } from "~utils/messaging"

/**
 * 存储接口
 */
export interface PlatformStorage {
  /**
   * 获取存储值
   */
  get<T>(key: string): Promise<T | undefined>

  /**
   * 设置存储值
   */
  set<T>(key: string, value: T): Promise<void>

  /**
   * 删除存储值
   */
  remove(key: string): Promise<void>

  /**
   * 监听存储值变化
   * @returns 取消监听的函数
   */
  watch<T>(
    key: string,
    callback: (newValue: T | undefined, oldValue: T | undefined) => void,
  ): () => void
}

/**
 * 网络请求选项
 */
export interface FetchOptions {
  method?: string
  headers?: Record<string, string>
  body?: string
  credentials?: "include" | "omit" | "same-origin"
}

/**
 * 网络请求响应
 */
export interface FetchResponse {
  ok: boolean
  status: number
  statusText: string
  /** 响应 Content-Type（导出附件类型识别用；平台不支持时缺省） */
  contentType?: string
  /** 响应 Content-Disposition（导出附件真实文件名用；平台不支持时缺省） */
  contentDisposition?: string
  text(): Promise<string>
  json<T>(): Promise<T>
  blob(): Promise<Blob>
}

/**
 * 通知选项
 */
export interface NotifyOptions {
  title: string
  message: string
  timeout?: number
  silent?: boolean
}

/**
 * Claude Session Key 获取结果
 */
export interface ClaudeKeyResult {
  success: boolean
  sessionKey?: string
  error?: string
}

/**
 * Claude Session Key 测试结果
 */
export interface ClaudeTestResult {
  success: boolean
  isValid: boolean
  accountType?: string
  error?: string
}

/**
 * 适配配置远程更新接口
 */
export interface CheckRemoteConfigRequestOptions {
  sources?: readonly string[]
  /** 为 true 时表示页面切入/后台自动静默检查，失败仅更新 lastError，不打告警日志 */
  silent?: boolean
}

export interface PlatformRemoteConfig {
  getState(): Promise<RemoteConfigState>
  checkForUpdates(options?: CheckRemoteConfigRequestOptions): Promise<RemoteConfigCheckResult>
  resetSite(siteId: string, patchVersion?: number): Promise<boolean>
  installLocalPatch(patch: unknown, fileName?: string): Promise<boolean>
  removeLocalPatch(siteId: string): Promise<boolean>
  /** Drop cached registry snapshot; preserves localPatches. */
  clearCache(): Promise<boolean>
}

export type SitePackOriginPermissionResult = "ready" | "denied" | "unsupported"

export interface SitePackRuntimeStatus {
  activeOrigins: string[]
  missingPermissionOrigins: string[]
  originReferences: SitePackOriginReferenceEntry[]
  bindingIssues: SitePackOriginBindingIssue[]
}

export interface PlatformSitePacks {
  ensureOrigins(packId: string): Promise<SitePackOriginPermissionResult>
  ensureBindingOrigin(
    origin: string,
    binding: SitePackOriginBinding,
    requestName: string,
  ): Promise<SitePackOriginPermissionResult>
  reconcile(): Promise<SitePackRuntimeStatus>
}

/**
 * 数学公式渲染能力
 */
export interface PlatformMath {
  /**
   * 将 LaTeX 渲染为 HTML + MathML（面板内展示）
   */
  renderKatexToString(content: string, options: { displayMode: boolean }): string

  /**
   * 将 LaTeX 渲染为纯 MathML（自包含导出文档）
   */
  renderKatexToMathML(content: string, options: { displayMode: boolean }): string

  /**
   * 获取 KaTeX CSS 样式文本。
   * 扩展端依赖 raw:/url: 构建资源，因此通过动态导入按需加载，
   * 避免让 Vitest 等非扩展构建在模块加载阶段解析这些协议。
   */
  getKatexStylesText(): Promise<string>
}

/**
 * 平台能力接口
 */
export interface Platform {
  /**
   * 平台类型标识
   */
  readonly type: "extension" | "userscript"

  /**
   * WebDAV 请求与备份/恢复执行
   */
  readonly webdav: {
    request: WebDAVTransport
    runAction(
      action: WebDAVAction,
      config: WebDAVConfig,
      fileName?: string,
      options?: { onBeforeRestore?: () => Promise<void> | void },
    ): Promise<SyncResult>
  }

  /**
   * 存储接口
   */
  readonly storage: PlatformStorage

  /**
   * 数学公式渲染
   */
  readonly math: PlatformMath

  /**
   * 适配配置远程更新
   */
  readonly remoteConfig: PlatformRemoteConfig

  /**
   * SitePack 域名授权与动态脚本注册
   */
  readonly sitePacks: PlatformSitePacks

  /**
   * 发起网络请求（绕过 CORS）
   */
  fetch(url: string, options?: FetchOptions): Promise<FetchResponse>

  /**
   * 发送桌面通知
   */
  notify(options: NotifyOptions): void

  /**
   * 获取通知音资源地址
   */
  getNotificationSoundUrl(presetId: string): string | undefined

  /**
   * 聚焦当前标签页/窗口
   */
  focusWindow(): Promise<void>

  /**
   * 打开新标签页
   */
  openTab(url: string): void

  /**
   * 检查是否有某个可选能力
   */
  hasCapability(cap: PlatformCapability): boolean

  /**
   * 获取 Claude Session Key（从浏览器 Cookie）
   */
  getClaudeSessionKey(): Promise<ClaudeKeyResult>

  /**
   * 测试 Claude Session Key 有效性
   */
  testClaudeSessionKey(sessionKey: string): Promise<ClaudeTestResult>

  /**
   * 设置 Claude Session Key（写入 Cookie 并刷新页面）
   */
  setClaudeSessionKey(sessionKey: string): Promise<{ success: boolean; error?: string }>

  /**
   * 切换到下一个 Claude Session Key
   * 在已保存的 Keys 列表中循环切换（Pro 优先）
   */
  switchNextClaudeKey(): Promise<{ success: boolean; keyName?: string; error?: string }>

  /**
   * 获取 AI Studio 可用模型列表（模型锁定设置用）。
   * 扩展经 background 转发到已打开的 AI Studio 标签页；
   * 油猴在当前页面（需为 aistudio.google.com）内直接读取适配器。
   */
  getAIStudioModels(): Promise<AIStudioModelsResponse>
}

/**
 * 平台可选能力
 */
export type PlatformCapability =
  | "windowFocus" // 生成完成后自动将窗口带回前台
  | "watermarkRemoval" // 图片去水印
  | "notifications" // 系统通知（不包含页面提示音和标题状态）
  | "cookies" // 读写 cookies
  | "permissions" // 动态权限
  | "browserManagedHostPermissions" // 网站授权需在浏览器设置中管理
  | "tabs" // 跨标签页操作
  | "declarativeNetRequest" // 网络请求规则
  | "commands" // 浏览器命令（全局快捷键）
  | "uninstallSurvey" // 卸载后自动打开问卷页（Safari 上 API 存在但不生效）
