/**
 * 主题过渡窗口协同工具
 *
 * 用于在 Ophel View Transition 窗口（html[data-gh-vt-root]）期间协调：
 * 1. 各模块判断当前是否正在播放主题切换动画（避免 Mermaid / Layout 避让中途插队）
 * 2. 同步 DOM 换肤站点将非视觉后续通知（如 StorageEvent / 框架事件）延后至过渡结束后统一派发，
 *    避免宿主页框架在 380ms 动画播放期内触发整页重渲染
 */

/**
 * 根节点（<html>）View Transition 标记属性。
 * 必须与 Shadow Host（data-gh-vt）使用不同属性名：Blink 会将 ShadowRoot 内的
 * `:host([data-gh-vt]) *` 按属性名汇总到文档级 RuleFeatureSet，若 <html> 复用同名属性，
 * 在 <html> 上读写该属性会触发整页 WholeSubtreeInvalid 全树样式重算。
 */
export const THEME_ROOT_TRANSITION_ATTR = "data-gh-vt-root"
/** Shadow Host（plasmo-csui / #ophel-userscript-root）冻结标记属性 */
export const THEME_TRANSITION_ATTR = "data-gh-vt"
export const THEME_TRANSITION_END_EVENT = "ophel:themeTransitionEnd"

interface DeferredTaskEntry {
  key?: string
  task: () => void
}

// 挂载到 window（与油猴 adapters-vendor 的 window.__OphelBuiltinAdapters 共享同一全局对象），
// 防止油猴主包与 adapters-vendor 各自打包一份模块局部变量导致延后任务队列割裂；
// 扩展端位于 isolated world，Symbol 键不可枚举，不污染宿主页。
const DEFERRED_TASKS_STORE_KEY = Symbol.for("ophel.themeTransitionDeferredTasks")

function getDeferredTasksStore(): DeferredTaskEntry[] {
  const scope = (typeof window !== "undefined" ? window : globalThis) as unknown as Record<
    PropertyKey,
    unknown
  >
  let store = scope[DEFERRED_TASKS_STORE_KEY] as DeferredTaskEntry[] | undefined
  if (!Array.isArray(store)) {
    store = []
    scope[DEFERRED_TASKS_STORE_KEY] = store
  }
  return store
}

/**
 * 当前主文档是否正处于 Ophel 主题过渡窗口内
 */
export function isThemeTransitionActive(): boolean {
  return (
    typeof document !== "undefined" &&
    Boolean(document.documentElement?.hasAttribute(THEME_ROOT_TRANSITION_ATTR))
  )
}

/**
 * 若当前正处于 Ophel 主题 View Transition 窗口内，将非视觉后续通知延后至过渡结束后派发；
 * 否则立即同步执行，保证初始化校准、无动画路径和直接调用完全等价。
 *
 * @param task 需要执行的后置通知回调
 * @param dedupeKey 可选去重键；同一过渡窗口内重复入队相同 key 时仅保留最新回调，
 *                  避免快速连点时向宿主页派发陈旧中间态事件
 */
export function runAfterThemeTransition(task: () => void, dedupeKey?: string): void {
  if (!isThemeTransitionActive()) {
    task()
    return
  }

  const deferredTasks = getDeferredTasksStore()
  if (dedupeKey) {
    const existingIndex = deferredTasks.findIndex((entry) => entry.key === dedupeKey)
    if (existingIndex !== -1) {
      deferredTasks.splice(existingIndex, 1)
    }
  }

  deferredTasks.push({ key: dedupeKey, task })
}

/**
 * 冲刷并执行所有延后到过渡结束后的通知任务（由 ThemeManager 在移除 data-gh-vt-root 后调用）。
 */
export function flushDeferredThemeTransitionTasks(): void {
  const deferredTasks = getDeferredTasksStore()
  if (deferredTasks.length === 0) return

  const tasks = deferredTasks.splice(0, deferredTasks.length)
  for (const entry of tasks) {
    try {
      entry.task()
    } catch {
      // 单个后置通知异常不影响其余收尾逻辑
    }
  }
}

/**
 * 清空未冲刷的延后任务（用于测试或异常重置）
 */
export function clearDeferredThemeTransitionTasks(): void {
  getDeferredTasksStore().length = 0
}
