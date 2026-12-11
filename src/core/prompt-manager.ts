/**
 * Prompt Manager
 *
 * 提供 DOM 相关操作（插入提示词到输入框）
 * 数据存储已迁移到 prompts-store.ts
 */

import type { SiteAdapter } from "~adapters/base"
import { VIRTUAL_CATEGORY } from "~constants"
import { SITE_IDS } from "~constants/defaults"
import { rememberQuickQuoteReferencesFromContent } from "~core/quick-quote-marker"
import { DOMToolkit, isHiddenByAncestorStyle, isInsideOphelUi } from "~utils/dom-toolkit"
import { getEditorText } from "~utils/editor-text"
import {
  filterPrompts,
  getCategories,
  getPromptsStore,
  usePromptsStore,
} from "~stores/prompts-store"
import type { Prompt } from "~utils/storage"
import { isLikelyMobileDevice } from "~utils/device"

export const AI_STUDIO_SHORTCUT_SYNC_EVENT = "ophel:aistudio-submit-shortcut-synced"

export class PromptManager {
  private adapter: SiteAdapter
  private insertionRequestId = 0

  constructor(adapter: SiteAdapter) {
    this.adapter = adapter
  }

  /**
   * 初始化 - 等待 Zustand hydration 完成
   */
  async init() {
    // 等待 hydration 完成
    if (!usePromptsStore.getState()._hasHydrated) {
      await new Promise<void>((resolve) => {
        // 超时兜底：存储异常时 _hasHydrated 可能永不置真，
        // 不能让初始化链路永久挂起（与 ReadingHistoryManager 同一模式）
        const timeoutId = window.setTimeout(() => {
          console.warn("[PromptManager] hydration 等待超时，使用当前状态继续初始化")
          unsubscribe()
          resolve()
        }, 3000)

        const unsubscribe = usePromptsStore.subscribe((state) => {
          if (state._hasHydrated) {
            window.clearTimeout(timeoutId)
            unsubscribe()
            resolve()
          }
        })
      })
    }
  }

  // ==================== 数据访问（委托给 store）====================

  getPrompts(): Prompt[] {
    return getPromptsStore().prompts
  }

  addPrompt(data: Omit<Prompt, "id">): Prompt {
    return getPromptsStore().addPrompt(data)
  }

  updatePrompt(id: string, data: Partial<Omit<Prompt, "id">>) {
    getPromptsStore().updatePrompt(id, data)
  }

  deletePrompt(id: string) {
    getPromptsStore().deletePrompt(id)
  }

  getCategories(): string[] {
    return getCategories()
  }

  renameCategory(oldName: string, newName: string) {
    getPromptsStore().renameCategory(oldName, newName)
  }

  // 空串表示未分类，由展示层本地化渲染，避免把中文写进用户数据
  deleteCategory(name: string, defaultCategoryName: string = "") {
    getPromptsStore().deleteCategory(name, defaultCategoryName)
  }

  updateOrder(newOrderIds: string[]) {
    getPromptsStore().updateOrder(newOrderIds)
  }

  filterPrompts(filter: string = "", category: string = VIRTUAL_CATEGORY.ALL): Prompt[] {
    return filterPrompts(filter, category)
  }

  // 切换置顶状态
  togglePin(id: string) {
    getPromptsStore().togglePin(id)
  }

  // 更新最近使用时间
  updateLastUsed(id: string) {
    getPromptsStore().updateLastUsed(id)
  }

  // 批量设置提示词（用于导入）
  setPrompts(prompts: Prompt[]) {
    getPromptsStore().setPrompts(prompts)
  }

  /**
   * 插入提示词到输入框
   */
  async insertPrompt(content: string): Promise<boolean> {
    const requestId = ++this.insertionRequestId
    const isCurrentRequest = () => requestId === this.insertionRequestId
    const retryDelays = [0, 80, 120, 180, 240]

    for (let index = 0; index < retryDelays.length; index++) {
      if (index > 0) {
        await new Promise((resolve) => setTimeout(resolve, retryDelays[index]))
      }
      if (!isCurrentRequest()) return false

      // 首次优先复用已缓存的输入框（getTextareaElement 仅校验单个缓存节点仍连接可见，
      // 避免全量重查 DOM/Shadow DOM）；重试时再强制调用 findTextarea() 兜底恢复
      if (index === 0) {
        this.adapter.getTextareaElement()
      } else {
        this.adapter.findTextarea()
      }

      const result = await this.adapter.insertPrompt(content)
      if (!isCurrentRequest()) return false
      if (result) {
        rememberQuickQuoteReferencesFromContent(content)
        return true
      }
    }

    return false
  }

  /** 清空时终止旧插入的重试，避免清空完成后旧提示词再次入框。 */
  async clearEditor(): Promise<boolean> {
    this.insertionRequestId++
    // 既有内置适配器同步返回 void；异步适配器显式报告校验失败。
    return (await this.adapter.clearTextarea()) !== false
  }

  getCurrentEditorContent(): string {
    const editor = this.adapter.getTextareaElement() || this.adapter.findTextarea()
    return getEditorText(editor)
  }

  hasEditorContent(): boolean {
    return (
      this.getCurrentEditorContent()
        .replace(/[\u200B\u200C\u200D\uFEFF]/g, "")
        .trim().length > 0
    )
  }

  hasEnabledSubmitButton(): boolean {
    if (!this.adapter.supportsPromptSubmit()) return false
    const submitSelectors = this.adapter.getSubmitButtonSelectors()
    const editor = this.adapter.getTextareaElement() || this.adapter.findTextarea()
    const submitButton = this.findBestSubmitButton(submitSelectors, editor)
    return Boolean(submitButton && !this.isElementDisabled(submitButton))
  }

  private isElementDisabled(element: HTMLElement | null): boolean {
    if (!element) return true
    return this.adapter.isSubmitButtonDisabled(element)
  }

  private isElementVisible(element: HTMLElement | null): boolean {
    if (!element || !element.isConnected) return false
    if (isInsideOphelUi(element)) return false
    if (isHiddenByAncestorStyle(element)) return false

    const rect = element.getBoundingClientRect()
    return rect.width > 0 && rect.height > 0
  }

  private collectSubmitButtons(submitSelectors: string[]): HTMLElement[] {
    const result: HTMLElement[] = []
    const seen = new Set<HTMLElement>()

    for (const selector of submitSelectors) {
      const matched = DOMToolkit.query(selector, {
        all: true,
        shadow: this.adapter.usesShadowDOM(),
      }) as Element[] | null
      if (!matched || !Array.isArray(matched)) continue

      for (const element of matched) {
        if (element instanceof HTMLElement && !seen.has(element)) {
          seen.add(element)
          result.push(element)
        }
      }
    }

    return result
  }

  private getRectDistance(a: DOMRect, b: DOMRect): number {
    const dx = Math.max(a.left - b.right, b.left - a.right, 0)
    const dy = Math.max(a.top - b.bottom, b.top - a.bottom, 0)
    return Math.sqrt(dx * dx + dy * dy)
  }

  private findBestSubmitButton(
    submitSelectors: string[],
    editor: HTMLElement | null,
  ): HTMLElement | null {
    const adapterButton = this.adapter.findSubmitButton(editor)
    if (adapterButton !== undefined) {
      return adapterButton && this.isElementVisible(adapterButton) ? adapterButton : null
    }

    const candidates = this.collectSubmitButtons(submitSelectors).filter((button) =>
      this.isElementVisible(button),
    )

    if (candidates.length === 0) return null
    if (!editor || !editor.isConnected) return candidates[0]

    const editorForm = editor.closest("form")
    if (editorForm) {
      const sameFormCandidates = candidates.filter(
        (button) => button.closest("form") === editorForm,
      )
      if (sameFormCandidates.length > 0) {
        const enabledSameForm = sameFormCandidates.find((button) => !this.isElementDisabled(button))
        return enabledSameForm || sameFormCandidates[0]
      }
    }

    // 非 <form> 场景以距输入框最近为准，不因最近按钮暂 disabled 就跨距离抢选远处其他按钮；
    // 仅在与最小距离基本一致（<= 1px，同槽位候选）时优先已启用按钮，其余交由 waitForEnabledSubmitButton 等待。
    const editorRect = editor.getBoundingClientRect()
    const scored = candidates.map((button) => ({
      button,
      distance: this.getRectDistance(editorRect, button.getBoundingClientRect()),
      disabled: this.isElementDisabled(button),
    }))
    let minDistance = Number.POSITIVE_INFINITY
    for (const entry of scored) {
      if (entry.distance < minDistance) {
        minDistance = entry.distance
      }
    }
    const nearest = scored.filter((entry) => entry.distance <= minDistance + 1)
    const enabledNearest = nearest.find((entry) => !entry.disabled)
    return (enabledNearest ?? nearest[0]).button
  }

  private async waitForEnabledSubmitButton(
    submitSelectors: string[],
    editor: HTMLElement | null,
    timeoutMs: number = 500,
  ): Promise<HTMLElement | null> {
    const deadline = Date.now() + timeoutMs

    while (Date.now() < deadline) {
      const submitButton = this.findBestSubmitButton(submitSelectors, editor)
      if (submitButton && !this.isElementDisabled(submitButton)) {
        return submitButton
      }
      await new Promise((resolve) => setTimeout(resolve, 50))
    }

    return null
  }

  private getEffectiveSubmitShortcut(
    submitShortcut?: "enter" | "ctrlEnter",
  ): "enter" | "ctrlEnter" | undefined {
    if (this.adapter.getSiteId() === SITE_IDS.AISTUDIO && isLikelyMobileDevice()) {
      return "ctrlEnter"
    }
    return submitShortcut
  }

  syncAiStudioSubmitShortcut(submitShortcut: "enter" | "ctrlEnter" = "enter"): boolean {
    if (this.adapter.getSiteId() !== SITE_IDS.AISTUDIO) return false

    const effectiveShortcut = this.getEffectiveSubmitShortcut(submitShortcut) ?? submitShortcut
    const forcedByMobile = effectiveShortcut !== submitShortcut
    const expectedBehavior = effectiveShortcut === "ctrlEnter" ? 2 : 1
    let pref: Record<string, unknown> = {}

    const prefRaw = localStorage.getItem("aiStudioUserPreference")
    if (prefRaw) {
      try {
        const parsed = JSON.parse(prefRaw)
        if (parsed && typeof parsed === "object") {
          pref = parsed as Record<string, unknown>
        }
      } catch {
        // ignore malformed localStorage data
      }
    }

    if (pref["enterKeyBehavior"] === expectedBehavior) return false

    try {
      localStorage.setItem(
        "aiStudioUserPreference",
        JSON.stringify({ ...pref, enterKeyBehavior: expectedBehavior }),
      )
    } catch {
      return false
    }

    window.dispatchEvent(
      new CustomEvent(AI_STUDIO_SHORTCUT_SYNC_EVENT, {
        detail: {
          submitShortcut: effectiveShortcut,
          forcedByMobile,
        },
      }),
    )

    return true
  }

  private async waitForSubmitConfirmation(
    initialContent: string,
    submitSelectors: string[],
    buttonState: { button: HTMLElement | null; clicked: boolean; wasDisabled: boolean },
  ): Promise<boolean> {
    const deadline = Date.now() + 1500
    const hadContent = initialContent.trim().length > 0

    while (Date.now() < deadline) {
      const currentEditor = this.adapter.getTextareaElement() || this.adapter.findTextarea()
      const currentContent = getEditorText(currentEditor)

      if (hadContent && currentContent.trim().length === 0) {
        return true
      }

      // 初始内容不再存在于编辑器中（可能被占位文字替换，如 Gemini Enterprise 的"接着提问"）
      if (hadContent && !currentContent.includes(initialContent.trim())) {
        return true
      }

      if (buttonState.clicked && submitSelectors.length > 0) {
        const currentButton = this.findBestSubmitButton(submitSelectors, currentEditor)

        if (!currentButton && buttonState.button && !buttonState.button.isConnected) {
          return true
        }

        if (currentButton && !buttonState.wasDisabled && this.isElementDisabled(currentButton)) {
          return true
        }
      }

      await new Promise((resolve) => setTimeout(resolve, 60))
    }

    return false
  }

  private resolveSubmitKeyConfig(submitShortcut?: "enter" | "ctrlEnter"): {
    key: "Enter" | "Ctrl+Enter"
  } {
    const effectiveShortcut = this.getEffectiveSubmitShortcut(submitShortcut)

    return effectiveShortcut === "ctrlEnter"
      ? { key: "Ctrl+Enter" as const }
      : effectiveShortcut === "enter"
        ? { key: "Enter" as const }
        : this.adapter.getSubmitKeyConfig()
  }

  private dispatchSubmitByKeyboard(
    editor: HTMLElement,
    submitShortcut?: "enter" | "ctrlEnter",
  ): boolean {
    editor.focus()
    const keyConfig = this.resolveSubmitKeyConfig(submitShortcut)
    const needModifier = keyConfig.key === "Ctrl+Enter"
    const eventInit: KeyboardEventInit = {
      key: "Enter",
      code: "Enter",
      keyCode: 13,
      which: 13,
      bubbles: true,
      cancelable: true,
      composed: true,
      ctrlKey: needModifier,
      metaKey: false,
      shiftKey: false,
    }

    editor.dispatchEvent(new KeyboardEvent("keydown", eventInit))
    editor.dispatchEvent(new KeyboardEvent("keypress", eventInit))
    editor.dispatchEvent(new KeyboardEvent("keyup", eventInit))
    return true
  }

  private dispatchNativeSubmitByKeyboard(editor: HTMLElement): boolean {
    return this.dispatchSubmitByKeyboard(editor)
  }

  submitCurrentInputImmediately(
    submitShortcut?: "enter" | "ctrlEnter",
    targetEditor?: HTMLElement | null,
  ): boolean {
    if (!this.adapter.supportsPromptSubmit()) return false

    this.syncAiStudioSubmitShortcut(submitShortcut ?? "enter")

    const submitSelectors = this.adapter.getSubmitButtonSelectors()
    const editor =
      targetEditor && targetEditor.isConnected
        ? targetEditor
        : this.adapter.getTextareaElement() || this.adapter.findTextarea()
    const submitButton = this.findBestSubmitButton(submitSelectors, editor)

    if (submitButton && !this.isElementDisabled(submitButton)) {
      this.adapter.clickSubmitButton(submitButton)
      return true
    }

    const currentContent = getEditorText(editor)
      .replace(/[\u200B\u200C\u200D\uFEFF]/g, "")
      .trim()
    if (!editor || !currentContent) return false
    if (this.adapter.isGenerating?.()) return false

    return this.dispatchNativeSubmitByKeyboard(editor)
  }

  private shouldRetryWithKeyboard(initialContent: string): boolean {
    if (this.adapter.isGenerating?.()) {
      return false
    }

    const editor = this.adapter.getTextareaElement() || this.adapter.findTextarea()
    if (!editor) return false

    const currentContent = getEditorText(editor)
      .replace(/[\u200B\u200C\u200D\uFEFF]/g, "")
      .trim()
    const normalizedInitial = initialContent.replace(/[\u200B\u200C\u200D\uFEFF]/g, "").trim()

    if (!currentContent) return false
    if (!normalizedInitial) return false

    return (
      currentContent === normalizedInitial ||
      currentContent.includes(normalizedInitial) ||
      normalizedInitial.includes(currentContent)
    )
  }

  async submitPrompt(submitShortcut?: "enter" | "ctrlEnter"): Promise<boolean> {
    if (!this.adapter.supportsPromptSubmit()) return false

    this.syncAiStudioSubmitShortcut(submitShortcut ?? "enter")
    const submitSelectors = this.adapter.getSubmitButtonSelectors()
    const editor = this.adapter.getTextareaElement() || this.adapter.findTextarea()
    const initialContent = getEditorText(editor)

    // 安全检查：如果编辑器为空，后面只允许点击已启用的真实发送按钮。
    // 这保留纯空输入保护，同时放行图片/附件-only 发送。
    const trimmedContent = initialContent.replace(/[\u200B\u200C\u200D\uFEFF]/g, "").trim()

    let triggered = false
    let clickedButton: HTMLElement | null = null
    let initialButton: HTMLElement | null = null
    let initialButtonWasDisabled = true

    if (submitSelectors.length > 0) {
      initialButton = this.findBestSubmitButton(submitSelectors, editor)
      initialButtonWasDisabled = this.isElementDisabled(initialButton)

      let submitButton = initialButton
      if (initialButtonWasDisabled) {
        // 如果按钮完全不存在（null），使用更长超时等待 UI 切换（如语音→发送）；
        // 按钮已存在但暂不可用时，为长对话下框架异步启用发送按钮留出充足窗口
        const waitTimeout = initialButton === null ? 2000 : 1200
        const enabledButton = await this.waitForEnabledSubmitButton(
          submitSelectors,
          editor,
          waitTimeout,
        )
        if (enabledButton) {
          submitButton = enabledButton
          initialButton = enabledButton
          initialButtonWasDisabled = false
        }
      }

      if (submitButton && !this.isElementDisabled(submitButton)) {
        this.adapter.clickSubmitButton(submitButton)
        clickedButton = submitButton
        triggered = true
      }
    }

    if (!triggered) {
      if (!trimmedContent) return false
      if (this.adapter.isGenerating?.()) return false

      const activeEditor =
        editor || this.adapter.getTextareaElement() || this.adapter.findTextarea()
      if (!activeEditor) return false

      triggered = this.dispatchNativeSubmitByKeyboard(activeEditor)
    }

    if (!triggered) return false

    let confirmed = await this.waitForSubmitConfirmation(initialContent, submitSelectors, {
      button: clickedButton || initialButton,
      clicked: !!clickedButton,
      wasDisabled: initialButtonWasDisabled,
    })

    if (confirmed) {
      return true
    }

    if (!clickedButton || !this.shouldRetryWithKeyboard(initialContent)) {
      return false
    }

    const retryEditor = this.adapter.getTextareaElement() || this.adapter.findTextarea()
    if (!retryEditor) {
      return false
    }

    const keyboardTriggered = this.dispatchNativeSubmitByKeyboard(retryEditor)
    if (!keyboardTriggered) {
      return false
    }

    confirmed = await this.waitForSubmitConfirmation(initialContent, submitSelectors, {
      button: this.findBestSubmitButton(submitSelectors, retryEditor),
      clicked: false,
      wasDisabled: false,
    })

    return confirmed
  }
}
