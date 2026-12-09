/**
 * 变量输入弹窗组件
 *
 * 用于提示词中的变量占位符填写
 * 支持三种语法：
 * - {{变量}}        基础变量（文本输入）
 * - {{变量:默认值}}  带默认值（文本输入，预填默认值）
 * - {{变量:选项1|选项2}}  下拉选择
 */

import React, { useEffect, useRef, useState } from "react"

import { ClearIcon } from "~components/icons"
import { DialogOverlay } from "~components/ui"
import { t } from "~utils/i18n"
export {
  buildPromptVariableValueMap,
  extractVariables,
  formatMarkdownQuote,
  parseVariable,
  replaceVariables,
  type ParsedVariable,
} from "~utils/prompt-variables"
import type { ParsedVariable } from "~utils/prompt-variables"

// ==================== 类型定义 ====================

interface Variable {
  name: string
  value: string
}

interface VariableInputDialogProps {
  variables: ParsedVariable[] // 解析后的变量列表
  /** 显示在标题下方的来源名称（如提示词标题），连续填写多个提示词时用来区分 */
  subtitle?: string
  onConfirm: (values: Record<string, string>) => void
  onCancel: () => void
}

// textarea 自适应高度的上限，超过后出现滚动条
const MAX_TEXTAREA_HEIGHT = 200

// 变量输入框的细滚动条样式（内联 <style> 注入到 Shadow DOM 内生效）
const VARIABLE_TEXTAREA_STYLES = `
.gh-var-textarea {
  scrollbar-width: thin;
  scrollbar-color: var(--gh-border, #d1d5db) transparent;
}
.gh-var-textarea::-webkit-scrollbar {
  width: 8px;
}
.gh-var-textarea::-webkit-scrollbar-track {
  background: transparent;
}
.gh-var-textarea::-webkit-scrollbar-thumb {
  background: var(--gh-border, #d1d5db);
  border-radius: 4px;
  border: 2px solid transparent;
  background-clip: padding-box;
}
.gh-var-textarea::-webkit-scrollbar-thumb:hover {
  background: var(--gh-text-secondary, #9ca3af);
  background-clip: padding-box;
}
`

export const VariableInputDialog: React.FC<VariableInputDialogProps> = ({
  variables,
  subtitle,
  onConfirm,
  onCancel,
}) => {
  const [values, setValues] = useState<Variable[]>(
    variables.map((v) => ({
      name: v.raw,
      value: v.options ? v.options[0] : v.defaultValue ?? "",
    })),
  )
  const firstInputRef = useRef<HTMLTextAreaElement>(null)

  // 自动聚焦第一个输入框
  useEffect(() => {
    setTimeout(() => {
      firstInputRef.current?.focus()
    }, 100)
  }, [])

  // 自适应高度：短内容保持单行观感，多行/长文本自动增高到上限后滚动
  const autoResize = (el: HTMLTextAreaElement | null) => {
    if (!el) return
    el.style.height = "auto"
    el.style.height = `${Math.min(el.scrollHeight, MAX_TEXTAREA_HEIGHT)}px`
  }

  const handleSubmit = () => {
    const result: Record<string, string> = {}
    values.forEach((v) => {
      result[v.name] = v.value
    })
    onConfirm(result)
  }

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return
    if (e.key === "Enter" && !e.shiftKey && !(e.target instanceof HTMLSelectElement)) {
      e.preventDefault()
      handleSubmit()
    }
    if (e.key === "Escape") {
      e.preventDefault()
      e.stopPropagation()
      onCancel()
    }
  }

  const updateValue = (index: number, value: string) => {
    setValues((prev) => {
      const next = [...prev]
      next[index] = { ...next[index], value }
      return next
    })
  }

  return (
    <DialogOverlay
      onClose={onCancel}
      closeOnOverlayClick={false}
      dialogClassName="prompt-modal-content"
      dialogStyle={{
        width: "520px",
        maxWidth: "90%",
        maxHeight: "80vh",
        display: "flex",
        flexDirection: "column",
        boxShadow: "0 4px 20px rgba(0,0,0,0.2)",
        animation: "slideUp 0.2s ease-out",
        padding: 0,
      }}>
      <div
        onKeyDown={handleKeyDown}
        style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }}>
        <style>{VARIABLE_TEXTAREA_STYLES}</style>
        {/* 标题 */}
        <div
          style={{
            padding: "16px",
            borderBottom: "1px solid var(--gh-border, #e5e7eb)",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
          }}>
          <div style={{ minWidth: 0 }}>
            <h3
              style={{
                margin: 0,
                fontSize: "16px",
                fontWeight: 600,
                color: "var(--gh-text, #374151)",
              }}>
              {t("promptVariableTitle")}
            </h3>
            {subtitle && (
              <div
                style={{
                  marginTop: "2px",
                  fontSize: "12px",
                  color: "var(--gh-text-secondary, #6b7280)",
                  wordBreak: "break-all",
                }}>
                {subtitle}
              </div>
            )}
          </div>
          <button
            onClick={onCancel}
            style={{
              background: "none",
              border: "none",
              cursor: "pointer",
              fontSize: "18px",
              color: "var(--gh-text-secondary, #9ca3af)",
            }}>
            <ClearIcon size={18} />
          </button>
        </div>

        {/* 变量输入区域 */}
        <div style={{ padding: "16px", overflowY: "auto", flex: 1 }}>
          {variables.map((parsedVar, index) => (
            <div
              key={parsedVar.raw}
              style={{
                marginBottom: "16px",
                display: "flex",
                flexDirection: "column",
                gap: "6px",
              }}>
              <label
                style={{
                  fontSize: "14px",
                  fontWeight: 500,
                  color: "var(--gh-text, #374151)",
                  wordBreak: "break-all",
                }}>
                {parsedVar.name}
              </label>
              {parsedVar.options ? (
                /* 下拉选择 */
                <select
                  value={values[index]?.value ?? ""}
                  onChange={(e) => updateValue(index, e.target.value)}
                  style={{
                    width: "100%",
                    padding: "8px 12px",
                    borderRadius: "6px",
                    border: "1px solid var(--gh-input-border, #d1d5db)",
                    fontSize: "14px",
                    outline: "none",
                    background: "var(--gh-input-bg, white)",
                    color: "var(--gh-text, #374151)",
                    boxSizing: "border-box",
                    cursor: "pointer",
                    transition: "border-color 0.2s, box-shadow 0.2s",
                  }}
                  onFocus={(e) => {
                    e.target.style.borderColor = "var(--gh-primary, #4285f4)"
                    e.target.style.boxShadow = "0 0 0 2px rgba(66, 133, 244, 0.1)"
                  }}
                  onBlur={(e) => {
                    e.target.style.borderColor = "var(--gh-input-border, #d1d5db)"
                    e.target.style.boxShadow = "none"
                  }}>
                  {parsedVar.options.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </select>
              ) : (
                /* 普通文本输入（自适应高度：短内容保持单行观感，多行/长文本自动增高后滚动） */
                <textarea
                  className="gh-var-textarea"
                  ref={(el) => {
                    if (index === 0) firstInputRef.current = el
                    autoResize(el)
                  }}
                  value={values[index]?.value ?? ""}
                  onChange={(e) => {
                    updateValue(index, e.target.value)
                    autoResize(e.target)
                  }}
                  rows={1}
                  placeholder={
                    parsedVar.defaultValue
                      ? `${t("promptVariablePlaceholder")} (${t("default")}: ${parsedVar.defaultValue})`
                      : t("promptVariablePlaceholder")
                  }
                  style={{
                    width: "100%",
                    padding: "8px 12px",
                    borderRadius: "6px",
                    border: "1px solid var(--gh-input-border, #d1d5db)",
                    fontSize: "14px",
                    lineHeight: 1.5,
                    outline: "none",
                    background: "var(--gh-input-bg, white)",
                    color: "var(--gh-text, #374151)",
                    boxSizing: "border-box",
                    resize: "none",
                    maxHeight: `${MAX_TEXTAREA_HEIGHT}px`,
                    overflowY: "auto",
                    fontFamily: "inherit",
                    transition: "border-color 0.2s, box-shadow 0.2s",
                  }}
                  onFocus={(e) => {
                    e.target.style.borderColor = "var(--gh-primary, #4285f4)"
                    e.target.style.boxShadow = "0 0 0 2px rgba(66, 133, 244, 0.1)"
                  }}
                  onBlur={(e) => {
                    e.target.style.borderColor = "var(--gh-input-border, #d1d5db)"
                    e.target.style.boxShadow = "none"
                  }}
                />
              )}
            </div>
          ))}
        </div>

        {/* 底部按钮 */}
        <div
          style={{
            padding: "12px 16px",
            borderTop: "1px solid var(--gh-border, #e5e7eb)",
            display: "flex",
            justifyContent: "flex-end",
            gap: "8px",
          }}>
          <button
            onClick={onCancel}
            style={{
              padding: "8px 16px",
              borderRadius: "6px",
              border: "1px solid var(--gh-border, #d1d5db)",
              background: "var(--gh-bg, white)",
              color: "var(--gh-text, #374151)",
              fontSize: "14px",
              cursor: "pointer",
            }}>
            {t("cancel")}
          </button>
          <button
            onClick={handleSubmit}
            style={{
              padding: "8px 16px",
              borderRadius: "6px",
              border: "none",
              background: "var(--gh-primary, #4285f4)",
              color: "var(--gh-text-on-primary, #ffffff)",
              fontSize: "14px",
              cursor: "pointer",
              fontWeight: 500,
            }}>
            {t("confirm")}
          </button>
        </div>
      </div>
    </DialogOverlay>
  )
}
