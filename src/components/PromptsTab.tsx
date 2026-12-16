import React, { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { createOphelPortal } from "~utils/portal"

import type { SiteAdapter } from "~adapters/base"
import {
  AddToQueueIcon,
  ArrowDownIcon,
  ArrowUpIcon,
  CheckIcon,
  ClearIcon,
  CopyIcon,
  DeleteIcon,
  EditIcon,
  ExportIcon,
  EyeClosedIcon,
  EyeIcon,
  GlobeIcon,
  ImportIcon,
  MoreHorizontalIcon,
  PinIcon,
  SearchIcon,
  SplitLinesToQueueIcon,
  SettingsIcon,
  TimeIcon,
  VariableIcon,
} from "~components/icons"
import { ContextMenu, MenuButton } from "~components/ConversationMenus"
import {
  Button,
  ConfirmDialog,
  DialogOverlay,
  InputDialog,
  SafeSvgMarkup,
  SelectDropdown,
  Tooltip,
} from "~components/ui"
import {
  extractVariables,
  type ParsedVariable,
  replaceVariables,
  VariableInputDialog,
} from "~components/VariableInputDialog"
import { ChainIconPicker } from "~components/ChainIconPicker"
import { PlatformIcon } from "~components/PlatformIcon"
import { ImportDialog } from "~components/prompts/ImportDialog"
import { PromptEditorDialog } from "~components/prompts/PromptEditorDialog"
import { PromptPlatformSummary } from "~components/prompts/PromptPlatformSummary"
import { PromptPreviewModal } from "~components/prompts/PromptPreviewModal"
import { usePromptDragSort } from "~components/prompts/usePromptDragSort"
import { VIRTUAL_CATEGORY } from "~constants"
import { CHAIN_ICON_PRESETS } from "~constants/chain-icons"
import type { SupportedAiPlatform } from "~constants/defaults"
import type { PromptChain, PromptChainStep } from "~core/prompt-action-types"
import { enqueuePrompt, sendOrQueuePrompt } from "~core/prompt-actions"
import type { PromptManager } from "~core/prompt-manager"
import { useSupportedAiPlatforms } from "~hooks/useSupportedAiPlatforms"
import { usePromptChainsStore } from "~stores/prompt-chains-store"
import { matchesPromptPlatform, usePromptsStore } from "~stores/prompts-store"
import { useSettingsStore } from "~stores/settings-store"
import { APP_NAME } from "~utils/config"
import { t } from "~utils/i18n"
import { initCopyButtons } from "~utils/icons"
import { renderMarkdown } from "~utils/markdown"
import { isEventFromEscapeLayer, OPHEL_HOVER_WIDTH_RETAIN_LAYER_PROPS } from "~utils/dom-toolkit"
import type { Prompt } from "~utils/storage"
import { showToast } from "~utils/toast"
import { createSafeHTML } from "~utils/trusted-types"

interface PromptsTabProps {
  manager: PromptManager
  adapter?: SiteAdapter | null
  currentPlatform: SupportedAiPlatform | null
  selectedPlatforms: string[]
  setSelectedPlatforms: React.Dispatch<React.SetStateAction<string[]>>
  onPromptSelect?: (prompt: Prompt | null) => void
  // 提示词已写入输入框（插入或发送）后调用；触屏抽屉据此收起，让用户看到输入框
  onPromptUsed?: () => void
  selectedPromptId?: string | null
}

// 确认对话框状态类型
interface ConfirmState {
  show: boolean
  title: string
  message: string
  onConfirm: () => void
}

// 输入对话框状态类型
interface PromptInputState {
  show: boolean
  title: string
  defaultValue: string
  onConfirm: (value: string) => void
}

type PromptLibraryView = "prompts" | "chains"

type ChainDraft = Omit<PromptChain, "id" | "createdAt" | "updatedAt"> & {
  id?: string
}

const CHAIN_EDITOR_PORTAL_STYLES = `
/* 弹窗骨架（头部 / 内容 / 页脚、背景、圆角、阴影）来自共享的 .gh-dialog-frame，这里只放编辑器自己的部分 */
.gh-chain-editor {
  color: var(--gh-text, #1f2937);
  font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  animation: slideUp 0.25s ease-out;
}

.gh-chain-section-subtitle,
.gh-chain-field-help {
  color: var(--gh-text-secondary, #6b7280);
  font-size: 12px;
  font-weight: 400;
  line-height: 1.45;
}

/* 内容区的滚动条样式（滚动与内边距来自共享的 .gh-dialog-frame-body） */
.gh-chain-editor-scroll {
  scrollbar-gutter: stable;
  scrollbar-width: thin;
  scrollbar-color: color-mix(in srgb, var(--gh-text-tertiary, #8d94a1) 64%, transparent)
    transparent;
}

.gh-chain-editor-scroll::-webkit-scrollbar {
  width: 10px;
}

.gh-chain-editor-scroll::-webkit-scrollbar-track {
  background: transparent;
}

.gh-chain-editor-scroll::-webkit-scrollbar-thumb {
  min-height: 42px;
  border: 3px solid transparent;
  border-radius: 999px;
  background: color-mix(in srgb, var(--gh-text-tertiary, #8d94a1) 56%, transparent);
  background-clip: content-box;
}

.gh-chain-editor-scroll::-webkit-scrollbar-thumb:hover {
  background: color-mix(in srgb, var(--gh-text-secondary, #6b7280) 72%, transparent);
  background-clip: content-box;
}

.gh-chain-form-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 12px;
}

.gh-chain-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-bottom: 14px;
  color: var(--gh-text, #374151);
  font-size: 13px;
  font-weight: 600;
}

.gh-chain-field input,
.gh-chain-field textarea {
  width: 100%;
  box-sizing: border-box;
  border: 1px solid var(--gh-input-border, #d1d5db);
  border-radius: 6px;
  background: var(--gh-input-bg, var(--gh-bg, #ffffff));
  color: var(--gh-text, #1f2937);
  font: inherit;
  font-size: 13px;
  outline: none;
}

.gh-chain-field input {
  height: 34px;
  padding: 0 10px;
}

.gh-chain-field textarea {
  min-height: 74px;
  padding: 8px 10px;
  resize: vertical;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12px;
  line-height: 1.45;
}

.gh-chain-field input:focus,
.gh-chain-field textarea:focus {
  border-color: var(--gh-primary, #4285f4);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--gh-primary, #4285f4) 12%, transparent);
}

.gh-chain-visibility-toggle {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  max-width: 100%;
  padding: 5px 8px 5px 6px;
  border: 1px solid var(--gh-border, #e5e7eb);
  border-radius: 999px;
  background: var(--gh-bg-secondary, #f9fafb);
  color: var(--gh-text, #374151);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
}

.gh-chain-visibility-toggle input {
  position: absolute;
  opacity: 0;
  pointer-events: none;
}

.gh-chain-visibility-switch {
  position: relative;
  width: 28px;
  height: 16px;
  flex: 0 0 28px;
  border-radius: 999px;
  background: var(--gh-border, #d1d5db);
  transition: background 0.16s;
}

.gh-chain-visibility-switch::after {
  content: "";
  position: absolute;
  top: 2px;
  left: 2px;
  width: 12px;
  height: 12px;
  border-radius: 50%;
  background: #ffffff;
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.18);
  transition: transform 0.16s;
}

.gh-chain-visibility-toggle input:checked + .gh-chain-visibility-switch {
  background: var(--gh-primary, #4285f4);
}

.gh-chain-visibility-toggle input:focus-visible + .gh-chain-visibility-switch {
  outline: 2px solid color-mix(in srgb, var(--gh-primary, #4285f4) 55%, transparent);
  outline-offset: 2px;
}

.gh-chain-visibility-toggle input:checked + .gh-chain-visibility-switch::after {
  transform: translateX(12px);
}

.gh-chain-visibility-toggle-text {
  min-width: 0;
  line-height: 1.25;
}

.gh-chain-icon-control-row {
  display: flex;
  align-items: center;
  gap: 10px;
}

.gh-chain-icon-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px 20px;
}

/* 放不下时（窄弹窗、长文案）整块换到图标控件下面，而不是把图标控件挤变形 */
.gh-chain-visibility {
  display: flex;
  flex: 1 1 260px;
  flex-direction: column;
  align-items: flex-start;
  gap: 6px;
  min-width: 0;
}

.gh-chain-icon-preview {
  min-width: 0;
  flex: 1;
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 44px;
  padding: 10px 14px;
  box-sizing: border-box;
  border: 1px solid var(--gh-border, #e5e7eb);
  border-radius: 8px;
  background: var(--gh-bg-secondary, #f9fafb);
  color: var(--gh-text-secondary, #6b7280);
  font-size: 14px;
  font-weight: 500;
}

.gh-chain-icon-preview.empty {
  color: var(--gh-text-secondary, #6b7280);
  font-weight: 400;
}

/* 已选图标只需一个方块预览，不再铺满整行 */
.gh-chain-icon-preview:not(.empty) {
  flex: 0 0 44px;
  width: 44px;
  padding: 0;
  justify-content: center;
}

.gh-chain-icon-preview-svg {
  width: 22px;
  height: 22px;
  flex: 0 0 22px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.gh-chain-icon-preview-svg svg {
  width: 22px;
  height: 22px;
}

.gh-chain-icon-select-btn {
  min-height: 44px;
  padding: 0 18px;
  border: 1px solid var(--gh-border, #e5e7eb);
  border-radius: 8px;
  background: var(--gh-bg, #ffffff);
  color: var(--gh-primary, #3b82f6);
  cursor: pointer;
  font-size: 14px;
  font-weight: 500;
  white-space: nowrap;
  transition:
    background 0.16s,
    border-color 0.16s;
}

.gh-chain-icon-select-btn:hover {
  border-color: var(--gh-primary, #3b82f6);
  background: color-mix(in srgb, var(--gh-primary, #3b82f6) 8%, var(--gh-bg, #ffffff));
}

.gh-chain-editor-section {
  margin-top: 14px;
  padding-top: 14px;
  border-top: 1px solid var(--gh-border, #e5e7eb);
}

.gh-chain-queue-gate {
  display: flex;
  align-items: stretch;
  flex-direction: column;
  justify-content: flex-start;
  gap: 10px;
  margin: 0 0 12px;
  padding: 12px;
  border: 1px solid color-mix(in srgb, var(--gh-primary, #4285f4) 22%, var(--gh-border, #e5e7eb));
  border-radius: 8px;
  background: color-mix(in srgb, var(--gh-primary, #4285f4) 7%, var(--gh-bg, #ffffff));
}

.gh-chain-queue-gate.editor {
  margin-bottom: 14px;
}

.gh-chain-queue-gate-copy {
  min-width: 0;
  width: 100%;
}

.gh-chain-queue-gate-title {
  color: var(--gh-text, #111827);
  font-size: 13px;
  font-weight: 700;
  line-height: 1.3;
}

.gh-chain-queue-gate-description {
  margin-top: 3px;
  color: var(--gh-text-secondary, #6b7280);
  font-size: 12px;
  line-height: 1.4;
}

.gh-chain-queue-gate-actions {
  display: inline-flex;
  align-items: center;
  justify-content: flex-start;
  gap: 8px;
  flex-wrap: wrap;
}

.gh-chain-section-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 10px;
}

.gh-chain-section-title {
  color: var(--gh-text, #1f2937);
  font-size: 13px;
  font-weight: 650;
}

.gh-chain-step-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

/* 添加步骤：放在步骤列表末尾的一整行（原来是标题栏右上角的文字按钮，不容易发现）；
   与面板底部的添加按钮同一形态：实线描边、主色文字，悬停出淡底 */
.gh-chain-add-step-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  width: 100%;
  margin-top: 10px;
  padding: 8px 12px;
  border: 1px solid var(--gh-border, #e5e7eb);
  border-radius: 10px;
  background: transparent;
  color: var(--gh-primary-text, var(--gh-primary, #4285f4));
  font: inherit;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  transition:
    background-color 0.15s ease,
    border-color 0.15s ease;
}

.gh-chain-add-step-btn:hover {
  background: color-mix(in srgb, var(--gh-primary, #4285f4) 8%, transparent);
  border-color: color-mix(in srgb, var(--gh-primary, #4285f4) 40%, var(--gh-border, #e5e7eb));
}

.gh-chain-add-step-btn:focus-visible {
  outline: 2px solid color-mix(in srgb, var(--gh-primary, #4285f4) 40%, transparent);
  outline-offset: 2px;
}

.gh-chain-step-row {
  display: flex;
  flex-direction: column;
  gap: 0;
  padding: 14px;
  border: 1px solid var(--gh-border, #e5e7eb);
  border-radius: 10px;
  background: var(--gh-bg, #ffffff);
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.04);
  transition: all 0.2s ease;
}

.gh-chain-step-row:hover {
  border-color: var(--gh-border-hover, #d1d5db);
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.06);
}

.gh-chain-step-row.dragging {
  opacity: 0.5;
  cursor: grabbing;
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.1);
}

.gh-chain-step-header-row {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 12px;
}

.gh-chain-step-drag-handle {
  width: 16px;
  height: 20px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--gh-text-tertiary, #c5c8cc);
  cursor: grab;
  flex-shrink: 0;
  transition: color 0.15s;
}

.gh-chain-step-drag-handle:hover {
  color: var(--gh-text-secondary, #6b7280);
}

.gh-chain-step-row.dragging .gh-chain-step-drag-handle {
  cursor: grabbing;
}

.gh-chain-step-index {
  width: 22px;
  height: 22px;
  border-radius: 6px;
  background: var(--gh-primary, #4285f4);
  color: var(--gh-text-on-primary, #ffffff);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 11px;
  font-weight: 700;
  flex-shrink: 0;
}

.gh-chain-step-mode-switch {
  display: flex;
  padding: 2px;
  border-radius: 8px;
  background: var(--gh-bg-secondary, #f3f4f6);
  border: 1px solid var(--gh-border, #e5e7eb);
  gap: 0;
  flex: 0 0 auto;
}

.gh-chain-step-mode-btn {
  padding: 4px 10px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--gh-text-secondary, #6b7280);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  transition: all 0.15s ease;
  white-space: nowrap;
  line-height: 1.4;
}

.gh-chain-step-mode-btn:hover {
  color: var(--gh-text, #1f2937);
}

.gh-chain-step-mode-btn.active {
  background: var(--gh-bg, #ffffff);
  color: var(--gh-text, #1f2937);
  font-weight: 600;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.08);
}

.gh-chain-step-delete-btn {
  width: 32px;
  height: 32px;
  margin-left: auto;
  flex-shrink: 0;
  border-radius: 8px;
  border: none;
  background: transparent;
  color: var(--gh-text-secondary, #6b7280);
  transition: all 0.2s cubic-bezier(0.4, 0, 0.2, 1);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  position: relative;
}

.gh-chain-step-delete-btn:hover {
  background: var(
    --gh-bg-danger,
    color-mix(in srgb, var(--gh-danger, #ef4444) 10%, transparent)
  );
  color: var(--gh-text-danger, #ef4444);
  transform: scale(1.05);
}

.gh-chain-step-delete-btn:active {
  transform: scale(0.95);
  background: var(
    --gh-bg-danger-hover,
    color-mix(in srgb, var(--gh-danger, #ef4444) 18%, transparent)
  );
}

.gh-chain-step-delete-btn svg {
  width: 16px;
  height: 16px;
  stroke-width: 2.5;
}

.gh-chain-step-input-row {
  width: 100%;
}

.gh-chain-step-inline-input {
  width: 100%;
  box-sizing: border-box;
  min-height: 80px;
  padding: 10px 12px;
  border: 1px solid var(--gh-border, #e5e7eb);
  border-radius: 8px;
  background: var(--gh-bg-secondary, #f9fafb);
  color: var(--gh-text, #1f2937);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12px;
  line-height: 1.55;
  resize: vertical;
  outline: none;
  transition: all 0.15s;
}

.gh-chain-step-inline-input:focus {
  border-color: var(--gh-primary, #4285f4);
  background: var(--gh-bg, #ffffff);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--gh-primary, #4285f4) 8%, transparent);
}

.gh-chain-step-inline-input::placeholder {
  color: var(--gh-text-secondary, #6b7280);
}

/* 步骤里选择提示词的可搜索下拉（共享 SelectDropdown 的按钮） */
.gh-chain-step-prompt-select {
  width: 100%;
  height: 36px;
  padding: 0 10px;
  border: 1px solid var(--gh-border, #e5e7eb);
  border-radius: 8px;
  background: var(--gh-bg-secondary, #f9fafb);
  color: var(--gh-text, #1f2937);
  font-family: inherit;
  font-size: 13px;
  outline: none;
  transition: all 0.15s;
  cursor: pointer;
}

.gh-chain-step-prompt-select:focus {
  border-color: var(--gh-primary, #4285f4);
  background: var(--gh-bg, #ffffff);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--gh-primary, #4285f4) 8%, transparent);
}

.gh-chain-step-actions {
  display: flex;
  gap: 2px;
}

.gh-chain-step-empty {
  padding: 20px;
  border: 1px solid var(--gh-border, #e5e7eb);
  border-radius: 10px;
  color: var(--gh-text-secondary, #6b7280);
  font-size: 13px;
  text-align: center;
}

.gh-chain-variable-preview {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 8px;
}

.gh-chain-variable-group {
  margin-top: 10px;
}

.gh-chain-variable-group .gh-chain-variable-preview {
  margin-top: 6px;
}

.gh-chain-variable-label {
  display: block;
  color: var(--gh-text-secondary, #6b7280);
  font-size: 12px;
}

.gh-chain-variable-chip,
.gh-chain-variable-muted {
  padding: 4px 7px;
  border-radius: 999px;
  font-size: 12px;
  line-height: 1.25;
}

.gh-chain-variable-chip {
  border: 1px solid color-mix(in srgb, var(--gh-primary, #4285f4) 25%, transparent);
  background: color-mix(in srgb, var(--gh-primary, #4285f4) 8%, transparent);
  color: var(--gh-primary-text, var(--gh-primary, #4285f4));
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
}

.gh-chain-variable-chip.custom {
  border-color: var(--gh-border, #e5e7eb);
  background: var(--gh-bg-secondary, #f9fafb);
  color: var(--gh-text-secondary, #6b7280);
}

/* 内置变量是可点击的按钮：点击把它插入到"直接输入"步骤的光标处 */
button.gh-chain-variable-chip {
  cursor: pointer;
  transition: background 0.15s;
}

button.gh-chain-variable-chip:hover {
  background: color-mix(in srgb, var(--gh-primary, #4285f4) 16%, transparent);
}

button.gh-chain-variable-chip:focus-visible {
  outline: 2px solid color-mix(in srgb, var(--gh-primary, #4285f4) 55%, transparent);
  outline-offset: 2px;
}

.gh-chain-variable-muted {
  color: var(--gh-text-secondary, #6b7280);
}

.gh-chain-preview-section {
  position: relative;
}

.gh-chain-preview-toggle {
  padding: 5px 12px;
  border: 1px solid var(--gh-border, #e5e7eb);
  border-radius: 6px;
  background: var(--gh-bg, #ffffff);
  color: var(--gh-text-secondary, #6b7280);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  transition: all 0.15s;
}

.gh-chain-preview-toggle:hover {
  background: var(--gh-hover, #f3f4f6);
  color: var(--gh-text, #1f2937);
}

.gh-chain-preview-nav-float {
  position: sticky;
  top: 0;
  z-index: 10;
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 8px 12px;
  margin: 12px 0 0;
  border-radius: 8px;
  background: var(--gh-bg, rgba(255, 255, 255, 0.92));
  backdrop-filter: blur(8px);
  border: 1px solid var(--gh-border, #e5e7eb);
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.06);
  flex-wrap: wrap;
}

.gh-chain-preview-nav-label {
  color: var(--gh-text-secondary, #6b7280);
  font-size: 12px;
  font-weight: 600;
  margin-right: 4px;
  flex-shrink: 0;
}

.gh-chain-preview-nav-btn {
  min-width: 28px;
  height: 26px;
  padding: 0 8px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--gh-text-secondary, #6b7280);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  transition: all 0.15s;
  gap: 4px;
  max-width: 140px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.gh-chain-preview-nav-btn:hover {
  background: color-mix(in srgb, var(--gh-primary, #4285f4) 8%, transparent);
  color: var(--gh-primary-text, var(--gh-primary, #4285f4));
}

.gh-chain-preview-nav-btn .nav-btn-num {
  flex-shrink: 0;
  width: 18px;
  height: 18px;
  border-radius: 4px;
  background: var(--gh-bg-secondary, #f3f4f6);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 10px;
  font-weight: 700;
}

.gh-chain-preview-nav-btn .nav-btn-title {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 500;
}

.gh-chain-preview-nav-btn:hover .nav-btn-num {
  background: color-mix(in srgb, var(--gh-primary, #4285f4) 15%, transparent);
  color: var(--gh-primary-text, var(--gh-primary, #4285f4));
}

.gh-chain-preview-content {
  display: flex;
  flex-direction: column;
  gap: 12px;
  margin-top: 8px;
  padding-bottom: 4px;
}

.gh-chain-preview-step {
  border: 1px solid var(--gh-border, #e5e7eb);
  border-radius: 10px;
  overflow: hidden;
  background: var(--gh-bg, #ffffff);
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.04);
  transition: box-shadow 0.15s;
}

.gh-chain-preview-step:hover {
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.06);
}

.gh-chain-preview-step-header {
  padding: 10px 14px;
  background: var(--gh-bg-secondary, #f9fafb);
  border-bottom: 1px solid var(--gh-border, #e5e7eb);
  display: flex;
  align-items: center;
  gap: 10px;
}

.gh-chain-preview-step-number {
  width: 22px;
  height: 22px;
  border-radius: 6px;
  background: var(--gh-primary, #4285f4);
  color: var(--gh-text-on-primary, #ffffff);
  font-size: 11px;
  font-weight: 700;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.gh-chain-preview-step-title {
  color: var(--gh-text, #1f2937);
  font-size: 13px;
  font-weight: 600;
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.gh-chain-preview-step-body {
  padding: 14px;
  color: var(--gh-text, #1f2937);
  font-size: 13px;
  line-height: 1.6;
  word-break: break-word;
  max-height: 360px;
  overflow-y: auto;
}

.gh-chain-preview-step-body p {
  margin: 0 0 0.75em;
}

.gh-chain-preview-step-body p:last-child {
  margin-bottom: 0;
}

.gh-chain-preview-step-body code {
  padding: 2px 5px;
  border-radius: 4px;
  background: var(--gh-bg-secondary, #f3f4f6);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 0.88em;
}

.gh-chain-preview-step-body pre {
  margin: 0.75em 0;
  padding: 12px;
  border-radius: 8px;
  background: var(--gh-bg-secondary, #f3f4f6);
  overflow-x: auto;
}

.gh-chain-preview-step-body pre code {
  padding: 0;
  background: none;
}

.gh-chain-preview-step-body blockquote {
  margin: 0.75em 0;
  padding: 8px 14px;
  border-left: 3px solid var(--gh-primary, #4285f4);
  background: color-mix(in srgb, var(--gh-primary, #4285f4) 4%, transparent);
  border-radius: 0 6px 6px 0;
  color: var(--gh-text-secondary, #6b7280);
}

.gh-chain-preview-empty {
  color: var(--gh-text-secondary, #6b7280);
  font-style: italic;
}

.prompt-action-btn:disabled {
  opacity: 0.35;
  cursor: not-allowed;
}

@media (max-width: 520px) {
  .gh-chain-form-grid {
    grid-template-columns: 1fr;
  }

  .gh-chain-icon-control-row {
    align-items: stretch;
    flex-direction: column;
  }

  .gh-chain-visibility-toggle,
  .gh-chain-icon-select-btn {
    width: 100%;
    justify-content: center;
  }

  .gh-chain-step-header-row {
    flex-wrap: wrap;
  }

  .gh-chain-step-mode-switch {
    order: 10;
    width: 100%;
    margin-top: 4px;
  }

  .gh-chain-preview-nav-float {
    position: static;
    backdrop-filter: none;
  }
}

/* 编辑器渲染在页面 body 上，面板 style.css 里的减弱动效规则够不到，这里单独声明 */
@media (prefers-reduced-motion: reduce) {
  .gh-chain-editor,
  .gh-chain-step-row,
  .gh-chain-step-delete-btn,
  .gh-chain-step-inline-input,
  .gh-chain-step-prompt-select,
  .gh-chain-step-mode-btn,
  .gh-chain-preview-toggle,
  .gh-chain-preview-nav-btn,
  .gh-chain-add-step-btn {
    transition: none !important;
  }
}
`

// 分类管理弹窗同样渲染在页面 body 上，行内图标按钮的悬停态随弹窗一起注入；只用 html 上的预置主题变量
const CATEGORY_MODAL_PORTAL_STYLES = `
.gh-prompt-category-manage-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 6px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--gh-text-tertiary, #8d94a1);
  cursor: pointer;
  transition: background-color 0.15s, color 0.15s;
}
.gh-prompt-category-manage-btn:hover {
  background: var(--gh-hover, #f3f4f6);
  color: var(--gh-text, #1f2937);
}
.gh-prompt-category-manage-btn.danger:hover {
  background: var(
    --gh-bg-danger,
    color-mix(in srgb, var(--gh-danger, #ef4444) 10%, transparent)
  );
  color: var(--gh-text-danger, #ef4444);
}
.gh-prompt-category-manage-btn:focus-visible {
  outline: 2px solid color-mix(in srgb, var(--gh-primary, #4285f4) 40%, transparent);
  outline-offset: 1px;
}
`

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null

const isPromptLike = (value: unknown): value is Prompt => {
  if (!isRecord(value)) return false

  return (
    typeof value.id === "string" &&
    typeof value.title === "string" &&
    typeof value.content === "string" &&
    typeof value.category === "string" &&
    (value.pinned === undefined || typeof value.pinned === "boolean") &&
    (value.lastUsedAt === undefined || typeof value.lastUsedAt === "number") &&
    (value.platforms === undefined ||
      (Array.isArray(value.platforms) && value.platforms.every((id) => typeof id === "string")))
  )
}

const parseImportedPrompts = (value: unknown): Prompt[] | null => {
  const promptList = (() => {
    if (Array.isArray(value)) return value

    if (!isRecord(value)) return null

    if (Array.isArray(value.prompts)) return value.prompts

    if (isRecord(value.data) && Array.isArray(value.data.prompts)) {
      return value.data.prompts
    }

    if (isRecord(value.state) && Array.isArray(value.state.prompts)) {
      return value.state.prompts
    }

    return null
  })()

  if (!promptList || !promptList.every(isPromptLike)) return null

  return promptList
}

export const PromptsTab: React.FC<PromptsTabProps> = ({
  manager,
  adapter,
  currentPlatform,
  selectedPlatforms,
  setSelectedPlatforms,
  onPromptSelect,
  onPromptUsed,
  selectedPromptId,
}) => {
  const DOUBLE_CLICK_DELAY_MS = 340
  const supportedPlatforms = useSupportedAiPlatforms()
  const supportsPromptSubmit = adapter?.supportsPromptSubmit() ?? true

  const doubleClickToSend = useSettingsStore(
    (state) =>
      supportsPromptSubmit && (state.settings.features?.prompts?.doubleClickToSend ?? false),
  )
  const submitShortcut = useSettingsStore(
    (state) => state.settings.features?.prompts?.submitShortcut ?? "enter",
  )
  const promptQueueEnabled = useSettingsStore(
    (state) => supportsPromptSubmit && (state.settings.features?.prompts?.promptQueue ?? false),
  )
  const quickQuoteEnabled = useSettingsStore(
    (state) => state.settings.features?.prompts?.quickQuoteEnabled ?? true,
  )
  const updatePromptQueueSetting = useSettingsStore((state) => state.updateDeepSetting)

  // 直接订阅提示词 store 作为单一真相源，确保 updateLastUsed 等更新立即驱动「最近使用」重排
  const prompts = usePromptsStore((state) => state.prompts)
  const [categories, setCategories] = useState<string[]>([])
  const [selectedCategory, setSelectedCategory] = useState<string>(VIRTUAL_CATEGORY.ALL)
  const [searchQuery, setSearchQuery] = useState("")
  const [platformFilterOpen, setPlatformFilterOpen] = useState(false)
  const platformFilterButtonRef = useRef<HTMLButtonElement>(null)
  const platformFilterAnchorRef = useRef<HTMLDivElement>(null)
  const [activeLibraryView, setActiveLibraryView] = useState<PromptLibraryView>("prompts")
  useEffect(() => {
    if (!supportsPromptSubmit) setActiveLibraryView("prompts")
  }, [supportsPromptSubmit])
  const chains = usePromptChainsStore((state) => state.chains)
  const addChain = usePromptChainsStore((state) => state.addChain)
  const updateChain = usePromptChainsStore((state) => state.updateChain)
  const deleteChain = usePromptChainsStore((state) => state.deleteChain)
  const duplicateChain = usePromptChainsStore((state) => state.duplicateChain)
  const updateChainOrder = usePromptChainsStore((state) => state.updateOrder)

  // 模态弹窗状态
  const [isModalOpen, setIsModalOpen] = useState(false)
  const [editingPrompt, setEditingPrompt] = useState<Partial<Prompt> | null>(null)
  const [chainEditorState, setChainEditorState] = useState<{
    show: boolean
    draft: ChainDraft | null
    showExecutionPreview: boolean
    draggedStepId: string | null
  }>({ show: false, draft: null, showExecutionPreview: false, draggedStepId: null })

  // 图标选择器弹窗状态
  const [showChainIconPicker, setShowChainIconPicker] = useState(false)

  // 点击内置变量时插入到"直接输入"步骤的光标处：记住各步骤的文本框和最近聚焦的步骤
  const inlineInputRefs = useRef<Map<string, HTMLTextAreaElement>>(new Map())
  const lastInlineStepIdRef = useRef<string | null>(null)

  // 分类管理弹窗状态
  const [isCategoryModalOpen, setIsCategoryModalOpen] = useState(false)

  // 确认对话框状态
  const [confirmState, setConfirmState] = useState<ConfirmState>({
    show: false,
    title: "",
    message: "",
    onConfirm: () => {},
  })

  // 输入对话框状态
  const [promptInputState, setPromptInputState] = useState<PromptInputState>({
    show: false,
    title: "",
    defaultValue: "",
    onConfirm: () => {},
  })
  // 变量输入弹窗状态
  const [variableDialogState, setVariableDialogState] = useState<{
    show: boolean
    prompt: Prompt | null
    variables: ParsedVariable[]
    submitAfterInsert: boolean
    enqueueAfterResolve: boolean
    enqueueSplitByLine: boolean
  }>({
    show: false,
    prompt: null,
    variables: [],
    submitAfterInsert: false,
    enqueueAfterResolve: false,
    enqueueSplitByLine: false,
  })

  // 导入确认弹窗状态
  const [importDialogState, setImportDialogState] = useState<{
    show: boolean
    prompts: Prompt[]
  }>({ show: false, prompts: [] })

  // 导入导出菜单状态
  const [importExportMenuOpen, setImportExportMenuOpen] = useState(false)
  const importExportButtonRef = useRef<HTMLButtonElement>(null)
  const importExportAnchorRef = useRef<HTMLDivElement>(null)

  // Markdown 预览开关
  const [showPreview, setShowPreview] = useState(false)

  // 快捷预览弹窗状态
  const [previewModal, setPreviewModal] = useState<{
    show: boolean
    prompt: Prompt | null
  }>({ show: false, prompt: null })

  const clickTimerRef = useRef<number | null>(null)
  const locateHighlightTimerRef = useRef<number | null>(null)
  const locatedScrolledIdRef = useRef<string | null>(null)
  const promptListRef = useRef<HTMLDivElement | null>(null)
  const [locatedPromptId, setLocatedPromptId] = useState<string | null>(null)
  const promptCardHeightsRef = useRef<Map<string, number>>(new Map())
  const [promptHeightVersion, setPromptHeightVersion] = useState(0)
  const [promptListScrollTop, setPromptListScrollTop] = useState(0)
  const [promptListViewportHeight, setPromptListViewportHeight] = useState(0)
  const promptScrollRafRef = useRef<number | null>(null)
  const [promptActionMenu, setPromptActionMenu] = useState<{
    prompt: Prompt
    anchorEl: HTMLElement
  } | null>(null)

  // 预览容器 refs（用于初始化 SVG 图标）
  const editPreviewRef = useRef<HTMLDivElement>(null)
  const modalPreviewRef = useRef<HTMLDivElement>(null)

  const loadData = useCallback(() => {
    const allPrompts = manager.getPrompts()
    const allCategories = manager.getCategories()
    setCategories(allCategories)

    // 分类有效性检查：如果当前选中的分类不再存在或变空，回退到「全部」（虚拟分类始终有效）
    setSelectedCategory((prev) => {
      if (prev === VIRTUAL_CATEGORY.ALL || prev === VIRTUAL_CATEGORY.RECENT) return prev
      // 检查分类是否还存在
      if (!allCategories.includes(prev)) return VIRTUAL_CATEGORY.ALL
      // 检查分类下是否还有提示词
      const hasPrompts = allPrompts.some((p) => p.category === prev)
      if (!hasPrompts) return VIRTUAL_CATEGORY.ALL
      return prev
    })
  }, [manager])

  const {
    draggedId,
    draggedChainId,
    handleDragStart,
    handleDragOver,
    handleDragEnd,
    handleDrop,
    handleChainDragStart,
    handleChainDragOver,
    handleChainDragEnd,
    handleChainDrop,
  } = usePromptDragSort({
    manager,
    loadData,
    chains,
    updateChainOrder,
    onOrderUpdated: () => showToast(t("orderUpdated")),
  })

  const openVariableDialogByPromptId = useCallback(
    (promptId: string, submitAfterInsert = false) => {
      const targetPrompt = manager.getPrompts().find((prompt) => prompt.id === promptId)
      if (!targetPrompt) {
        return false
      }

      const variables = extractVariables(targetPrompt.content)
      if (variables.length === 0) {
        return false
      }

      setVariableDialogState({
        show: true,
        prompt: targetPrompt,
        variables,
        submitAfterInsert,
        enqueueAfterResolve: false,
        enqueueSplitByLine: false,
      })
      return true
    },
    [manager],
  )

  const locatePromptById = useCallback(
    (promptId: string) => {
      const targetPrompt = manager.getPrompts().find((prompt) => prompt.id === promptId)
      if (!targetPrompt) {
        return false
      }

      setActiveLibraryView("prompts")
      setSelectedCategory(VIRTUAL_CATEGORY.ALL)
      setSelectedPlatforms([])
      setSearchQuery("")
      onPromptSelect?.(null)
      locatedScrolledIdRef.current = null
      setLocatedPromptId(targetPrompt.id)
      return true
    },
    [manager, onPromptSelect, setSelectedPlatforms],
  )

  useEffect(() => {
    const handleOpenPromptVariableDialog = (event: Event) => {
      const detail = (event as CustomEvent<OphelPendingPromptVariableDialogDetail>).detail
      const promptId = detail?.promptId
      if (!promptId) {
        return
      }

      const opened = openVariableDialogByPromptId(promptId, Boolean(detail?.submitAfterInsert))
      if (opened) {
        onPromptSelect?.(null)
        window.__ophelPendingPromptVariableDialog = null
      }
    }

    window.addEventListener("ophel:openPromptVariableDialog", handleOpenPromptVariableDialog)

    const pending = window.__ophelPendingPromptVariableDialog
    if (pending?.promptId) {
      const opened = openVariableDialogByPromptId(
        pending.promptId,
        Boolean(pending.submitAfterInsert),
      )
      if (opened) {
        onPromptSelect?.(null)
        window.__ophelPendingPromptVariableDialog = null
      }
    }

    return () => {
      window.removeEventListener("ophel:openPromptVariableDialog", handleOpenPromptVariableDialog)
    }
  }, [onPromptSelect, openVariableDialogByPromptId])

  useEffect(() => {
    const handleLocatePrompt = (event: Event) => {
      const detail = (event as CustomEvent<OphelPendingLocatePromptDetail>).detail
      const promptId = detail?.promptId
      if (!promptId) {
        return
      }

      const located = locatePromptById(promptId)
      if (located) {
        window.__ophelPendingLocatePrompt = null
      }
    }

    window.addEventListener("ophel:locatePrompt", handleLocatePrompt)

    const pending = window.__ophelPendingLocatePrompt
    if (pending?.promptId) {
      const located = locatePromptById(pending.promptId)
      if (located) {
        window.__ophelPendingLocatePrompt = null
      }
    }

    return () => {
      window.removeEventListener("ophel:locatePrompt", handleLocatePrompt)
    }
  }, [locatePromptById])

  useEffect(() => {
    loadData()
  }, [loadData])

  // 兼容 .gh-main-panel 含 contain: layout style / transform 时的外部点击关闭：
  // 捕获阶段通过 composedPath() 判断点击是否落在面板菜单锚点之外，同时支持 Escape 归还焦点
  useEffect(() => {
    if (!platformFilterOpen && !importExportMenuOpen) return

    const handleOutsidePointerDown = (event: PointerEvent) => {
      const path = typeof event.composedPath === "function" ? event.composedPath() : []
      if (
        importExportMenuOpen &&
        importExportAnchorRef.current &&
        !path.includes(importExportAnchorRef.current)
      ) {
        setImportExportMenuOpen(false)
      }
      if (
        platformFilterOpen &&
        platformFilterAnchorRef.current &&
        !path.includes(platformFilterAnchorRef.current)
      ) {
        setPlatformFilterOpen(false)
      }
    }

    const handleMenuEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return

      event.preventDefault()
      event.stopPropagation()
      if (platformFilterOpen) {
        setPlatformFilterOpen(false)
        platformFilterButtonRef.current?.focus()
      }
      if (importExportMenuOpen) {
        setImportExportMenuOpen(false)
        importExportButtonRef.current?.focus()
      }
    }

    document.addEventListener("pointerdown", handleOutsidePointerDown, true)
    document.addEventListener("keydown", handleMenuEscape, true)
    return () => {
      document.removeEventListener("pointerdown", handleOutsidePointerDown, true)
      document.removeEventListener("keydown", handleMenuEscape, true)
    }
  }, [importExportMenuOpen, platformFilterOpen])

  useEffect(() => {
    return () => {
      if (clickTimerRef.current !== null) {
        window.clearTimeout(clickTimerRef.current)
      }
      if (locateHighlightTimerRef.current !== null) {
        window.clearTimeout(locateHighlightTimerRef.current)
      }
    }
  }, [])

  // 编辑模态框预览渲染后初始化复制按钮
  useEffect(() => {
    if (showPreview && editPreviewRef.current) {
      initCopyButtons(editPreviewRef.current, { size: 14, color: "#6b7280" })
    }
  }, [showPreview, editingPrompt?.content])

  // 快捷预览模态框渲染后初始化复制按钮
  useEffect(() => {
    if (previewModal.show && modalPreviewRef.current) {
      initCopyButtons(modalPreviewRef.current, { size: 14, color: "#6b7280" })
    }
  }, [previewModal.show, previewModal.prompt])

  const filtered = useMemo(() => {
    let result: Prompt[]

    // 最近使用筛选：显示有 lastUsedAt 的，按时间倒序
    if (selectedCategory === VIRTUAL_CATEGORY.RECENT) {
      result = prompts
        .filter((p) => p.lastUsedAt)
        .sort((a, b) => (b.lastUsedAt || 0) - (a.lastUsedAt || 0))

      // 搜索过滤
      if (searchQuery) {
        const lower = searchQuery.toLowerCase()
        result = result.filter(
          (p) => p.title.toLowerCase().includes(lower) || p.content.toLowerCase().includes(lower),
        )
      }
    } else {
      result = manager.filterPrompts(searchQuery, selectedCategory)
    }

    // 平台筛选：叠加在分类/搜索之上的正交维度
    if (selectedPlatforms.length > 0) {
      result = result.filter((p) => matchesPromptPlatform(p, selectedPlatforms))
    }

    if (selectedCategory === VIRTUAL_CATEGORY.RECENT) {
      result = result.slice(0, 10)
    }

    // 置顶的提示词优先显示（最近使用模式下不重排；复制数组避免原地 sort 污染 store 快照）
    if (selectedCategory !== VIRTUAL_CATEGORY.RECENT) {
      result = [...result].sort((a, b) => {
        if (a.pinned && !b.pinned) return -1
        if (!a.pinned && b.pinned) return 1
        return 0
      })
    }

    return result
  }, [manager, prompts, searchQuery, selectedCategory, selectedPlatforms])

  // 显示确认对话框
  const showConfirm = (title: string, message: string, onConfirm: () => void) => {
    setConfirmState({ show: true, title, message, onConfirm })
  }

  // 显示输入对话框
  const showPromptInput = (
    title: string,
    defaultValue: string,
    onConfirm: (value: string) => void,
  ) => {
    setPromptInputState({ show: true, title, defaultValue, onConfirm })
  }

  // 一个提示词都没有时，新步骤直接用"直接输入"，不要求先去建提示词
  const createDefaultChainStep = (): PromptChainStep => ({
    id: `step_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    mode: prompts.length > 0 ? "prompt" : "inline",
    promptId: prompts[0]?.id || "",
    inlineContent: "",
    runMode: "enqueue",
    splitMode: "none",
  })

  const createDefaultChainDraft = (): ChainDraft => ({
    title: "",
    description: "",
    iconSvg: CHAIN_ICON_PRESETS[0]?.svg || "",
    showInSelectionPopover: true,
    steps: [createDefaultChainStep()],
    lastUsedAt: undefined,
  })

  const openChainEditor = (chain?: PromptChain) => {
    setChainEditorState({
      show: true,
      draft: chain
        ? { ...chain, steps: chain.steps.map((step) => ({ ...step })) }
        : createDefaultChainDraft(),
      showExecutionPreview: false,
      draggedStepId: null,
    })
  }

  const closeChainEditor = useCallback(() => {
    setChainEditorState({
      show: false,
      draft: null,
      showExecutionPreview: false,
      draggedStepId: null,
    })
  }, [])

  const updateChainDraft = (updates: Partial<ChainDraft>) => {
    setChainEditorState((state) =>
      state.draft ? { ...state, draft: { ...state.draft, ...updates } } : state,
    )
  }

  const enablePromptQueue = useCallback(() => {
    updatePromptQueueSetting("features", "prompts", "promptQueue", true)
    showToast(t("chainQueueEnabledToast"), 1800)
  }, [updatePromptQueueSetting])

  const enableQuickQuote = useCallback(() => {
    updatePromptQueueSetting("features", "prompts", "quickQuoteEnabled", true)
    showToast(t("chainQuickQuoteEnabledToast"), 1800)
  }, [updatePromptQueueSetting])

  const openPromptQueueSettings = useCallback(() => {
    window.dispatchEvent(
      new CustomEvent("ophel:navigateSettingsPage", {
        detail: { settingId: "prompt-queue" },
      }),
    )
  }, [])

  const openQuickQuoteSettings = useCallback(() => {
    window.dispatchEvent(
      new CustomEvent("ophel:navigateSettingsPage", {
        detail: { settingId: "prompt-quick-quote-enabled" },
      }),
    )
  }, [])

  const enablePromptQueueAndCreateChain = () => {
    updatePromptQueueSetting("features", "prompts", "promptQueue", true)
    showToast(t("chainQueueEnabledToast"), 1800)
    openChainEditor()
  }

  const updateChainStep = (stepId: string, updates: Partial<PromptChainStep>) => {
    setChainEditorState((state) => {
      if (!state.draft) return state
      return {
        ...state,
        draft: {
          ...state.draft,
          steps: state.draft.steps.map((step) =>
            step.id === stepId ? { ...step, ...updates } : step,
          ),
        },
      }
    })
  }

  const insertChainVariable = (token: string) => {
    const inlineSteps = (chainEditorState.draft?.steps ?? []).filter(
      (step) => step.mode === "inline",
    )
    const target =
      inlineSteps.find((step) => step.id === lastInlineStepIdRef.current) ??
      inlineSteps[inlineSteps.length - 1]
    if (!target) {
      showToast(t("chainInsertVariableNoTarget"), 2200)
      return
    }

    const textarea = inlineInputRefs.current.get(target.id)
    const content = target.inlineContent ?? ""
    const start = textarea?.selectionStart ?? content.length
    const end = textarea?.selectionEnd ?? content.length
    updateChainStep(target.id, {
      inlineContent: content.slice(0, start) + token + content.slice(end),
    })
    // 内容更新后把光标放到插入的变量之后
    window.requestAnimationFrame(() => {
      textarea?.focus()
      textarea?.setSelectionRange(start + token.length, start + token.length)
    })
  }

  const addChainStep = () => {
    setChainEditorState((state) => {
      if (!state.draft) return state
      return {
        ...state,
        draft: {
          ...state.draft,
          steps: [...state.draft.steps, createDefaultChainStep()],
        },
      }
    })
  }

  const removeChainStep = (stepId: string) => {
    setChainEditorState((state) => {
      if (!state.draft) return state
      return {
        ...state,
        draft: {
          ...state.draft,
          steps: state.draft.steps.filter((step) => step.id !== stepId),
        },
      }
    })
  }

  const handleStepDragStart = (stepId: string) => {
    setChainEditorState((state) => ({ ...state, draggedStepId: stepId }))
  }

  const handleStepDragOver = (e: React.DragEvent, targetStepId: string) => {
    e.preventDefault()
    const draggedId = chainEditorState.draggedStepId
    if (!draggedId || draggedId === targetStepId) return

    setChainEditorState((state) => {
      if (!state.draft) return state
      const steps = [...state.draft.steps]
      const draggedIndex = steps.findIndex((s) => s.id === draggedId)
      const targetIndex = steps.findIndex((s) => s.id === targetStepId)
      if (draggedIndex === -1 || targetIndex === -1) return state

      const [draggedStep] = steps.splice(draggedIndex, 1)
      steps.splice(targetIndex, 0, draggedStep)
      return { ...state, draft: { ...state.draft, steps } }
    })
  }

  const handleStepDragEnd = () => {
    setChainEditorState((state) => ({ ...state, draggedStepId: null }))
  }

  const saveChainDraft = () => {
    const draft = chainEditorState.draft
    if (!draft) return

    const title = draft.title.trim()
    // 验证步骤：prompt 模式需要 promptId，inline 模式需要 inlineContent
    const steps = draft.steps
      .map((step): PromptChainStep | null => {
        if (step.mode === "inline") {
          return step.inlineContent?.trim()
            ? {
                ...step,
                promptId: "",
                inlineContent: step.inlineContent,
              }
            : null
        }

        return step.promptId
          ? {
              ...step,
              mode: "prompt",
              inlineContent: "",
            }
          : null
      })
      .filter((step): step is PromptChainStep => step !== null)
    if (!title) {
      showToast(t("chainTitleRequired"), 2200)
      return
    }
    if (steps.length === 0) {
      showToast(t("chainStepRequired"), 2200)
      return
    }

    const payload = {
      title,
      description: draft.description?.trim() || "",
      iconSvg: draft.iconSvg?.trim() || "",
      showInSelectionPopover: draft.showInSelectionPopover !== false,
      steps,
      lastUsedAt: draft.lastUsedAt,
    }

    if (draft.id) {
      updateChain(draft.id, payload)
      showToast(t("chainUpdated"), 1800)
    } else {
      addChain(payload)
      showToast(t("chainAdded"), 1800)
    }
    closeChainEditor()
  }

  const getPromptTitle = (promptId: string) =>
    prompts.find((prompt) => prompt.id === promptId)?.title || t("chainMissingPrompt")

  const getChainStepSearchText = (step: PromptChainStep) => {
    if (step.mode === "inline") return step.inlineContent || ""
    return getPromptTitle(step.promptId)
  }

  const filteredChains = chains.filter((chain) => {
    const query = searchQuery.trim().toLowerCase()
    if (!query) return true
    const stepText = chain.steps.map(getChainStepSearchText).join(" ")
    return `${chain.title} ${chain.description || ""} ${stepText}`.toLowerCase().includes(query)
  })

  // 选中提示词并插入
  const handleSelect = async (prompt: Prompt, submitAfterInsert = false) => {
    // Extract variables from the selected prompt
    const variables = extractVariables(prompt.content)

    if (variables.length > 0) {
      // Prompt includes variables; open the variable dialog first
      setVariableDialogState({
        show: true,
        prompt,
        variables,
        submitAfterInsert,
        enqueueAfterResolve: false,
        enqueueSplitByLine: false,
      })
    } else {
      // No variables; insert or send directly.
      if (submitAfterInsert) {
        await doSend(prompt, prompt.content)
        return
      }

      await doInsert(prompt, prompt.content)
    }
  }

  const doInsert = async (prompt: Prompt, content: string) => {
    const success = await manager.insertPrompt(content)
    if (success) {
      manager.updateLastUsed(prompt.id)
      onPromptSelect?.(prompt)
      onPromptUsed?.()
      showToast(`${t("inserted")}: ${prompt.title}`)
    } else {
      showToast(t("insertFailed"))
    }
  }

  const doSend = async (prompt: Prompt, content: string) => {
    if (!supportsPromptSubmit) {
      await doInsert(prompt, content)
      return
    }
    const result = await sendOrQueuePrompt({
      adapter,
      manager,
      content,
      submitShortcut,
      context: {
        source: "prompt-library",
        prompt,
      },
    })

    if (result.status === "insert-failed") {
      showToast(t("insertFailed"))
      return
    }

    manager.updateLastUsed(prompt.id)
    // 内容已进入输入框或发送队列，发送失败时同样留在输入框里待用户处理
    onPromptUsed?.()

    if (result.status === "send-failed") {
      showToast(t("promptSendFailed"))
      onPromptSelect?.(prompt)
      return
    }

    onPromptSelect?.(null)

    if (result.status === "queued") {
      showToast(t("promptQueued", { count: String(result.count) }), 2500)
      return
    }

    showToast(`${t("promptSent")}: ${prompt.title}`)
  }

  const enqueueResolvedPrompt = (prompt: Prompt, content: string, splitByLine = false) => {
    const result = enqueuePrompt({
      content,
      splitByLine,
      context: {
        source: "prompt-library",
        prompt,
      },
    })

    if (result.status === "disabled") {
      showToast(t("promptQueueEnableHint"), 3000)
      return
    }

    if (result.status === "empty") {
      showToast(t("promptEnqueueEmpty"), 2500)
      return
    }

    manager.updateLastUsed(prompt.id)
    showToast(t("promptQueued", { count: String(result.count) }), 2500)
  }

  const doEnqueuePrompt = (prompt: Prompt, splitByLine = false) => {
    if (!promptQueueEnabled) {
      showToast(t("promptQueueEnableHint"), 3000)
      return
    }

    const variables = extractVariables(prompt.content)
    if (variables.length > 0) {
      setVariableDialogState({
        show: true,
        prompt,
        variables,
        submitAfterInsert: false,
        enqueueAfterResolve: true,
        enqueueSplitByLine: splitByLine,
      })
      return
    }

    enqueueResolvedPrompt(prompt, prompt.content, splitByLine)
  }

  const handleVariableConfirm = async (values: Record<string, string>) => {
    const { prompt, submitAfterInsert, enqueueAfterResolve, enqueueSplitByLine } =
      variableDialogState
    if (!prompt) return

    const replacedContent = replaceVariables(prompt.content, values)
    setVariableDialogState({
      show: false,
      prompt: null,
      variables: [],
      submitAfterInsert: false,
      enqueueAfterResolve: false,
      enqueueSplitByLine: false,
    })

    await new Promise<void>((resolve) => {
      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => resolve())
      })
    })

    if (submitAfterInsert) {
      await doSend(prompt, replacedContent)
      return
    }

    if (enqueueAfterResolve) {
      enqueueResolvedPrompt(prompt, replacedContent, enqueueSplitByLine)
      return
    }

    await doInsert(prompt, replacedContent)
  }

  const handlePromptClick = (prompt: Prompt) => {
    setLocatedPromptId(null)

    if (!doubleClickToSend) {
      void handleSelect(prompt)
      return
    }

    if (clickTimerRef.current !== null) {
      window.clearTimeout(clickTimerRef.current)
      clickTimerRef.current = null
    }

    clickTimerRef.current = window.setTimeout(() => {
      clickTimerRef.current = null
      void handleSelect(prompt)
    }, DOUBLE_CLICK_DELAY_MS)
  }

  const handlePromptDoubleClick = (prompt: Prompt) => {
    if (clickTimerRef.current !== null) {
      window.clearTimeout(clickTimerRef.current)
      clickTimerRef.current = null
    }

    if (doubleClickToSend) {
      void handleSelect(prompt, true)
    }
  }

  // Toggle pin state
  const handleTogglePin = (id: string, e: React.MouseEvent) => {
    e.stopPropagation()
    e.preventDefault()
    manager.togglePin(id)
    loadData()
  }

  const movePromptRelativeToVisibleNeighbor = (
    promptId: string,
    neighborId: string,
    placement: "before" | "after",
  ) => {
    const allPrompts = manager.getPrompts()
    const fromIndex = allPrompts.findIndex((prompt) => prompt.id === promptId)
    const neighborIndex = allPrompts.findIndex((prompt) => prompt.id === neighborId)

    if (fromIndex === -1 || neighborIndex === -1) {
      return
    }

    const nextOrder = [...allPrompts]
    const [movedPrompt] = nextOrder.splice(fromIndex, 1)
    let insertIndex = nextOrder.findIndex((prompt) => prompt.id === neighborId)

    if (insertIndex === -1) {
      return
    }

    if (placement === "after") {
      insertIndex += 1
    }

    nextOrder.splice(insertIndex, 0, movedPrompt)
    manager.updateOrder(nextOrder.map((prompt) => prompt.id))
    showToast(t("orderUpdated"))
    loadData()
  }

  // 导出提示词为 JSON 文件
  const handleExport = () => {
    const allPrompts = manager.getPrompts()
    const json = JSON.stringify(allPrompts, null, 2)
    const blob = new Blob([json], { type: "application/json" })
    const url = URL.createObjectURL(blob)
    const a = document.createElement("a")
    a.href = url
    a.download = `${APP_NAME}-prompts-${new Date().toISOString().split("T")[0]}.json`
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    URL.revokeObjectURL(url)
    showToast(t("promptExportSuccess"))
  }

  // 导入提示词
  const handleImport = () => {
    const input = document.createElement("input")
    input.type = "file"
    input.accept = ".json"
    input.onchange = async (e) => {
      const file = (e.target as HTMLInputElement).files?.[0]
      if (!file) return

      try {
        const text = await file.text()
        const imported = parseImportedPrompts(JSON.parse(text))

        if (!imported) {
          console.error("[Ophel] prompt import failed: unsupported prompt file format")
          showToast(t("promptImportFailed"))
          return
        }

        // 显示导入确认弹窗（支持覆盖/合并/取消）
        setImportDialogState({ show: true, prompts: imported })
      } catch (error) {
        console.error("[Ophel] prompt import failed:", error)
        showToast(t("promptImportFailed"))
      }
    }
    input.click()
  }

  // 处理覆盖导入
  const handleImportOverwrite = () => {
    const imported = importDialogState.prompts
    manager.setPrompts(imported)
    loadData()
    setImportDialogState({ show: false, prompts: [] })
    showToast(t("promptImportSuccess").replace("{count}", imported.length.toString()))
  }

  // 处理合并导入（按 ID 合并）
  const handleImportMerge = () => {
    const imported = importDialogState.prompts
    const existing = manager.getPrompts()
    const existingIds = new Set(existing.map((p) => p.id))

    // 分离：已存在的（更新）和 新的（追加）
    const toUpdate = imported.filter((p) => existingIds.has(p.id))
    const toAdd = imported.filter((p) => !existingIds.has(p.id))

    // 更新已存在的
    toUpdate.forEach((p) => {
      manager.updatePrompt(p.id, {
        title: p.title,
        content: p.content,
        category: p.category,
        pinned: p.pinned,
        platforms: p.platforms,
      })
    })

    // 追加新的
    toAdd.forEach((p) => {
      manager.addPrompt({
        title: p.title,
        content: p.content,
        category: p.category,
        pinned: p.pinned,
        platforms: p.platforms,
      })
    })

    loadData()
    setImportDialogState({ show: false, prompts: [] })
    showToast(
      t("promptMergeSuccess", {
        updated: toUpdate.length.toString(),
        added: toAdd.length.toString(),
      }),
    )
  }

  // 保存提示词（新增/编辑）
  const handleSave = async () => {
    if (!editingPrompt?.title || !editingPrompt?.content) {
      showToast(t("fillTitleContent"))
      return
    }

    // 未选择分类时保持空串（未分类），展示层按当前语言渲染，避免把本地化文案写进数据
    const newCategory = editingPrompt.category || ""
    let shouldSwitchToNewCategory = false

    if (editingPrompt.id) {
      // 编辑时检查是否需要切换分类
      const oldPrompt = prompts.find((p) => p.id === editingPrompt.id)
      const oldCategory = oldPrompt?.category

      // 如果分类发生变更，且当前选中的就是原分类
      if (oldCategory && oldCategory !== newCategory && selectedCategory === oldCategory) {
        // 检查编辑后原分类是否会变空
        const otherPromptsInOldCategory = prompts.filter(
          (p) => p.category === oldCategory && p.id !== editingPrompt.id,
        )
        if (otherPromptsInOldCategory.length === 0) {
          shouldSwitchToNewCategory = true
        }
      }

      const editedPromptId = editingPrompt.id
      await manager.updatePrompt(editedPromptId, {
        title: editingPrompt.title,
        content: editingPrompt.content,
        category: newCategory,
        platforms: editingPrompt.platforms?.length ? editingPrompt.platforms : undefined,
      })
      if (promptCardHeightsRef.current.has(editedPromptId)) {
        promptCardHeightsRef.current.delete(editedPromptId)
        window.requestAnimationFrame(() => {
          const container = promptListRef.current
          if (container) {
            const cards = container.querySelectorAll<HTMLDivElement>(".prompt-item[data-prompt-id]")
            for (const card of Array.from(cards)) {
              if (card.dataset.promptId !== editedPromptId || card.dataset.offWindowDragged === "1")
                continue
              const measured = card.offsetHeight + 8
              if (measured > 0) {
                promptCardHeightsRef.current.set(editedPromptId, measured)
              }
              break
            }
          }
          setPromptHeightVersion((v) => v + 1)
        })
      }
      showToast(t("promptUpdated"))

      // 切换到新分类
      if (shouldSwitchToNewCategory) {
        setSelectedCategory(newCategory)
      }
    } else {
      await manager.addPrompt({
        title: editingPrompt.title!,
        content: editingPrompt.content!,
        category: newCategory,
        platforms: editingPrompt.platforms?.length ? editingPrompt.platforms : undefined,
      })
      showToast(t("promptAdded"))
    }
    closeEditModal()
    loadData()
  }

  const closeEditModal = useCallback(() => {
    setIsModalOpen(false)
    setEditingPrompt(null)
  }, [])

  const closeCategoryModal = useCallback(() => {
    setIsCategoryModalOpen(false)
  }, [])

  const closeConfirmDialog = useCallback(() => {
    setConfirmState((prev) => ({ ...prev, show: false }))
  }, [])

  const closePromptInputDialog = useCallback(() => {
    setPromptInputState((prev) => ({ ...prev, show: false }))
  }, [])

  const closePreviewModal = useCallback(() => {
    setPreviewModal({ show: false, prompt: null })
  }, [])

  const closeImportDialog = useCallback(() => {
    setImportDialogState({ show: false, prompts: [] })
  }, [])

  const closeVariableDialog = useCallback(() => {
    setVariableDialogState({
      show: false,
      prompt: null,
      variables: [],
      submitAfterInsert: false,
      enqueueAfterResolve: false,
      enqueueSplitByLine: false,
    })
  }, [])

  const closePromptActionMenu = useCallback(() => {
    setPromptActionMenu(null)
  }, [])

  // 删除提示词
  const handleDelete = (id: string, e: React.MouseEvent) => {
    e.stopPropagation()
    e.preventDefault()
    showConfirm(t("confirmDelete"), t("promptDeleteConfirm"), async () => {
      await manager.deletePrompt(id)
      showToast(t("deleted"))
      loadData()
    })
  }

  // 复制提示词内容
  const handleCopy = async (content: string, e: React.MouseEvent) => {
    e.stopPropagation()
    e.preventDefault()
    try {
      await navigator.clipboard.writeText(content)
      showToast(t("copied"))
    } catch {
      const textarea = document.createElement("textarea")
      textarea.value = content
      document.body.appendChild(textarea)
      textarea.select()
      document.execCommand("copy")
      document.body.removeChild(textarea)
      showToast(t("copied"))
    }
  }

  // 打开编辑/新增弹窗
  const openEditModal = (prompt?: Prompt) => {
    if (prompt) {
      setEditingPrompt({ ...prompt })
    } else {
      // 新建时：如果当前选中了真实分类，使用该分类；否则使用第一个真实分类或留空（未分类）
      const isVirtualCategory =
        selectedCategory === VIRTUAL_CATEGORY.ALL || selectedCategory === VIRTUAL_CATEGORY.RECENT
      const defaultCategory = isVirtualCategory ? categories[0] || "" : selectedCategory
      setEditingPrompt({ title: "", content: "", category: defaultCategory })
    }
    setIsModalOpen(true)
  }

  // === 分类管理 ===
  const handleRenameCategory = (oldName: string, e: React.MouseEvent) => {
    e.stopPropagation()
    e.preventDefault()
    showPromptInput(t("newCategoryName"), oldName, async (newName: string) => {
      if (newName && newName.trim() && newName !== oldName) {
        await manager.renameCategory(oldName, newName.trim())
        showToast(t("categoryRenamedTo").replace("{name}", newName.trim()))
        // 如果当前选中的分类被重命名，同步更新选中状态
        if (selectedCategory === oldName) {
          setSelectedCategory(newName.trim())
        }
        loadData()
      }
    })
  }

  const handleDeleteCategory = (name: string, e: React.MouseEvent) => {
    e.stopPropagation()
    e.preventDefault()
    showConfirm(
      t("confirmDeleteCategory"),
      t("confirmDeleteCategoryMsg").replace("{name}", name),
      async () => {
        await manager.deleteCategory(name)
        showToast(t("categoryDeletedMsg").replace("{name}", name))
        if (selectedCategory === name) {
          setSelectedCategory(VIRTUAL_CATEGORY.ALL)
        }
        loadData()
      },
    )
  }

  const PROMPT_VIRTUAL_THRESHOLD = 30
  const PROMPT_ESTIMATED_CARD_HEIGHT = 96
  const PROMPT_VIRTUAL_OVERSCAN = 6
  const shouldVirtualizePrompts =
    activeLibraryView === "prompts" && filtered.length >= PROMPT_VIRTUAL_THRESHOLD

  useEffect(() => {
    if (!shouldVirtualizePrompts) return
    const container = promptListRef.current
    if (!container) return

    const syncViewport = () => {
      setPromptListScrollTop(container.scrollTop)
      setPromptListViewportHeight(container.clientHeight)
    }

    const handleScroll = () => {
      if (promptScrollRafRef.current !== null) return
      promptScrollRafRef.current = window.requestAnimationFrame(() => {
        promptScrollRafRef.current = null
        setPromptListScrollTop(container.scrollTop)
      })
    }

    syncViewport()
    container.addEventListener("scroll", handleScroll, { passive: true })

    let lastWidth = container.clientWidth
    let resizeObserver: ResizeObserver | null = null
    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(() => {
        setPromptListViewportHeight(container.clientHeight)
        const nextWidth = container.clientWidth
        if (nextWidth > 0 && nextWidth !== lastWidth) {
          lastWidth = nextWidth
          // 面板宽度变化（拖拽改宽或悬停展宽）可能改变 1↔2 行换行数：
          // 清空离屏旧缓存并同步重测当前可见窗口内的已挂载卡片，避免给每卡单独建 ResizeObserver。
          promptCardHeightsRef.current.clear()
          const cards = container.querySelectorAll<HTMLDivElement>(".prompt-item[data-prompt-id]")
          for (const card of Array.from(cards)) {
            if (card.dataset.offWindowDragged === "1") continue
            const id = card.dataset.promptId
            const measured = card.offsetHeight + 8
            if (id && measured > 0) {
              promptCardHeightsRef.current.set(id, measured)
            }
          }
          setPromptHeightVersion((v) => v + 1)
        }
      })
      resizeObserver.observe(container)
    }

    return () => {
      container.removeEventListener("scroll", handleScroll)
      resizeObserver?.disconnect()
      if (promptScrollRafRef.current !== null) {
        window.cancelAnimationFrame(promptScrollRafRef.current)
        promptScrollRafRef.current = null
      }
    }
  }, [shouldVirtualizePrompts])

  const promptVirtualOffsets = useMemo(() => {
    void promptHeightVersion
    const count = filtered.length
    if (!shouldVirtualizePrompts || count === 0) {
      return null as number[] | null
    }

    const heightsMap = promptCardHeightsRef.current
    const offsets = new Array<number>(count + 1)
    offsets[0] = 0
    for (let i = 0; i < count; i += 1) {
      const h = heightsMap.get(filtered[i].id) ?? PROMPT_ESTIMATED_CARD_HEIGHT
      offsets[i + 1] = offsets[i] + h
    }
    return offsets
  }, [filtered, shouldVirtualizePrompts, promptHeightVersion])

  const promptVirtualWindow = useMemo(() => {
    const count = filtered.length
    const offsets = promptVirtualOffsets
    if (!shouldVirtualizePrompts || count === 0 || !offsets) {
      return {
        startIndex: 0,
        endIndex: count,
        topSpacerHeight: 0,
        bottomSpacerHeight: 0,
        offsets: null as number[] | null,
      }
    }

    const totalHeight = offsets[count]
    const viewportHeight = promptListViewportHeight > 0 ? promptListViewportHeight : 560
    const visibleTop = Math.max(0, promptListScrollTop)
    const visibleBottom = visibleTop + viewportHeight

    let lo = 0
    let hi = count - 1
    let firstVisible = 0
    while (lo <= hi) {
      const mid = (lo + hi) >> 1
      if (offsets[mid + 1] > visibleTop) {
        firstVisible = mid
        hi = mid - 1
      } else {
        lo = mid + 1
      }
    }

    let lastVisible = firstVisible
    while (lastVisible + 1 < count && offsets[lastVisible + 1] < visibleBottom) {
      lastVisible += 1
    }

    const startIndex = Math.max(0, firstVisible - PROMPT_VIRTUAL_OVERSCAN)
    const endIndex = Math.min(count, lastVisible + 1 + PROMPT_VIRTUAL_OVERSCAN)

    return {
      startIndex,
      endIndex,
      topSpacerHeight: offsets[startIndex],
      bottomSpacerHeight: Math.max(0, totalHeight - offsets[endIndex]),
      offsets,
    }
  }, [
    filtered.length,
    promptListScrollTop,
    promptListViewportHeight,
    promptVirtualOffsets,
    shouldVirtualizePrompts,
  ])

  // 虚拟化滚动期间若正在拖拽某张卡片且滚出了可见窗口，仍在同一 keyed 列表中以脱流方式保留其 DOM 节点，
  // 防止原生 HTML5 拖拽源卸载导致 dragend 丢失或拖拽会话中断。
  const { renderedPrompts, offWindowDraggedId } = useMemo(() => {
    if (!shouldVirtualizePrompts) {
      return { renderedPrompts: filtered, offWindowDraggedId: null as string | null }
    }
    const slice = filtered.slice(promptVirtualWindow.startIndex, promptVirtualWindow.endIndex)
    if (!draggedId) {
      return { renderedPrompts: slice, offWindowDraggedId: null as string | null }
    }
    const draggedIndex = filtered.findIndex((p) => p.id === draggedId)
    if (draggedIndex < 0) {
      return { renderedPrompts: slice, offWindowDraggedId: null as string | null }
    }
    if (draggedIndex < promptVirtualWindow.startIndex) {
      return {
        renderedPrompts: [filtered[draggedIndex], ...slice],
        offWindowDraggedId: draggedId,
      }
    }
    if (draggedIndex >= promptVirtualWindow.endIndex) {
      return {
        renderedPrompts: [...slice, filtered[draggedIndex]],
        offWindowDraggedId: draggedId,
      }
    }
    return { renderedPrompts: slice, offWindowDraggedId: null as string | null }
  }, [
    draggedId,
    filtered,
    promptVirtualWindow.endIndex,
    promptVirtualWindow.startIndex,
    shouldVirtualizePrompts,
  ])

  const promptCardMeasureRef = useCallback((el: HTMLDivElement | null) => {
    if (!el || el.dataset.offWindowDragged === "1") return
    const id = el.dataset.promptId
    if (!id) return
    const measured = el.offsetHeight + 8
    if (measured > 0 && promptCardHeightsRef.current.get(id) !== measured) {
      promptCardHeightsRef.current.set(id, measured)
      setPromptHeightVersion((v) => v + 1)
    }
  }, [])
  const isCurrentPlatformFilter =
    currentPlatform !== null &&
    selectedPlatforms.length === 1 &&
    selectedPlatforms[0] === currentPlatform.id
  // 提示词顺序是全局手动数组，平台筛选只是隐藏部分行，
  // 拖放落点按目标项 id 映射回全局数组即可，与筛选哪个站点无关；
  // 仅"最近使用"（按时间排序）和搜索中（防误触）禁用拖动
  const isPromptReorderingEnabled =
    selectedCategory !== VIRTUAL_CATEGORY.RECENT && !searchQuery.trim()
  const isCustomPlatformFilter = selectedPlatforms.length > 0 && !isCurrentPlatformFilter
  const selectedPlatform =
    selectedPlatforms.length === 1
      ? supportedPlatforms.find((platform) => platform.id === selectedPlatforms[0]) ?? null
      : null
  const selectedPlatformNames = supportedPlatforms
    .filter((platform) => selectedPlatforms.includes(platform.id))
    .map((platform) => platform.name)
  const platformFilterSummary =
    isCurrentPlatformFilter && currentPlatform
      ? `${t("promptPlatformCurrent")} · ${currentPlatform.name}`
      : selectedPlatforms.length === 0
        ? t("promptPlatformAll")
        : selectedPlatformNames.join(", ")
  const platformFilterAccessibleLabel = `${t("promptPlatformFilter")}: ${platformFilterSummary}`

  const getPromptMoveTargets = (promptId: string) => {
    if (activeLibraryView !== "prompts" || !isPromptReorderingEnabled) {
      return { previous: null, next: null }
    }

    const currentIndex = filtered.findIndex((prompt) => prompt.id === promptId)
    const currentPrompt = currentIndex >= 0 ? filtered[currentIndex] : null

    if (!currentPrompt) {
      return { previous: null, next: null }
    }

    const previous = filtered[currentIndex - 1]
    const next = filtered[currentIndex + 1]

    return {
      previous: previous?.pinned === currentPrompt.pinned ? previous : null,
      next: next?.pinned === currentPrompt.pinned ? next : null,
    }
  }

  const promptMoveTargets = promptActionMenu
    ? getPromptMoveTargets(promptActionMenu.prompt.id)
    : { previous: null, next: null }

  useEffect(() => {
    const hasPromptDialogs =
      promptInputState.show ||
      confirmState.show ||
      isCategoryModalOpen ||
      isModalOpen ||
      chainEditorState.show ||
      previewModal.show ||
      importDialogState.show ||
      variableDialogState.show

    if (!hasPromptDialogs) {
      return
    }

    const handleEscapeForPromptDialogs = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.isComposing || e.keyCode === 229) {
        return
      }

      // 弹窗里展开的下拉（如 Chain 步骤的提示词选择器）自己处理 Esc，不要连带关掉整个弹窗
      if (isEventFromEscapeLayer(e)) {
        return
      }

      e.preventDefault()
      e.stopPropagation()
      e.stopImmediatePropagation?.()

      if (promptInputState.show) {
        closePromptInputDialog()
        return
      }

      if (confirmState.show) {
        closeConfirmDialog()
        return
      }

      if (variableDialogState.show) {
        closeVariableDialog()
        return
      }

      if (isCategoryModalOpen) {
        closeCategoryModal()
        return
      }

      if (isModalOpen) {
        closeEditModal()
        return
      }

      if (chainEditorState.show) {
        closeChainEditor()
        return
      }

      if (previewModal.show) {
        closePreviewModal()
        return
      }

      if (importDialogState.show) {
        closeImportDialog()
      }
    }

    document.addEventListener("keydown", handleEscapeForPromptDialogs, true)
    return () => {
      document.removeEventListener("keydown", handleEscapeForPromptDialogs, true)
    }
  }, [
    closeCategoryModal,
    closeConfirmDialog,
    closeChainEditor,
    closeEditModal,
    closeImportDialog,
    closePreviewModal,
    closePromptInputDialog,
    closeVariableDialog,
    chainEditorState.show,
    confirmState.show,
    importDialogState.show,
    isCategoryModalOpen,
    isModalOpen,
    previewModal.show,
    promptInputState.show,
    variableDialogState.show,
  ])

  useEffect(() => {
    if (!locatedPromptId) {
      locatedScrolledIdRef.current = null
      return
    }
    // 同一 locatedPromptId 已经定位并启动高亮倒计时后，不再随用户手动滚动或列表重渲染拉回视图
    if (locatedScrolledIdRef.current === locatedPromptId) {
      return
    }

    const container = promptListRef.current
    if (!container) {
      return
    }

    const escapedPromptId =
      typeof CSS !== "undefined" && typeof CSS.escape === "function"
        ? CSS.escape(locatedPromptId)
        : locatedPromptId.replace(/["\\]/g, "\\$&")

    const target = container.querySelector<HTMLElement>(
      `.prompt-item[data-prompt-id="${escapedPromptId}"]`,
    )
    if (!target) {
      if (shouldVirtualizePrompts && promptVirtualWindow.offsets) {
        const locatedIndex = filtered.findIndex((prompt) => prompt.id === locatedPromptId)
        if (locatedIndex >= 0) {
          const estimatedTop = promptVirtualWindow.offsets[locatedIndex] ?? 0
          const targetTop = Math.max(
            0,
            estimatedTop - Math.max(0, container.clientHeight - PROMPT_ESTIMATED_CARD_HEIGHT) / 2,
          )
          container.scrollTop = targetTop
          setPromptListScrollTop(targetTop)
        }
      }
      return
    }

    locatedScrolledIdRef.current = locatedPromptId
    target.scrollIntoView({ behavior: "smooth", block: "center" })

    if (locateHighlightTimerRef.current !== null) {
      window.clearTimeout(locateHighlightTimerRef.current)
    }

    locateHighlightTimerRef.current = window.setTimeout(() => {
      locatedScrolledIdRef.current = null
      setLocatedPromptId((current) => (current === locatedPromptId ? null : current))
      locateHighlightTimerRef.current = null
    }, 2200)
  }, [
    activeLibraryView,
    filtered,
    locatedPromptId,
    promptListScrollTop,
    promptVirtualWindow.offsets,
    shouldVirtualizePrompts,
  ])

  const renderChainIcon = (iconSvg?: string) => {
    return (
      <SafeSvgMarkup
        className="gh-chain-icon-svg"
        svg={iconSvg}
        fallback={<span className="gh-chain-icon-fallback">C</span>}
      />
    )
  }

  const getChainVariables = (draft: ChainDraft | PromptChain): ParsedVariable[] => {
    const seen = new Set<string>()
    const variables: ParsedVariable[] = []

    draft.steps.forEach((step) => {
      let content = ""

      if (step.mode === "inline" && step.inlineContent) {
        // 内联模式：从 inlineContent 提取变量
        content = step.inlineContent
      } else {
        // Prompt 模式：从已有 prompt 提取变量
        const prompt = prompts.find((item) => item.id === step.promptId)
        if (!prompt) return
        content = prompt.content
      }

      extractVariables(content).forEach((variable) => {
        if (variable.raw === "selection" || variable.raw === "quote" || seen.has(variable.raw)) {
          return
        }
        seen.add(variable.raw)
        variables.push(variable)
      })
    })

    return variables
  }

  const getChainStepTitles = (chain: PromptChain | ChainDraft): string[] =>
    chain.steps.map((step) => {
      if (step.mode === "inline" && step.inlineContent) {
        // 内联模式：截取前 30 个字符作为标题；截断点落在 {{变量}} 中间时丢掉残缺的变量，避免出现 "{{qu..."
        const text = step.inlineContent.trim().replace(/\s+/g, " ")
        if (text.length <= 30) return text
        return `${text
          .slice(0, 30)
          .replace(/\{\{[^}]*$/, "")
          .trimEnd()}...`
      }
      return getPromptTitle(step.promptId)
    })

  const getChainExecutionPreview = (draft: ChainDraft | PromptChain): string[] => {
    const exampleSelection = t("chainPreviewSampleSelection")
    const exampleQuote = `> ${exampleSelection}`
    const exampleValues: Record<string, string> = {
      selection: exampleSelection,
      quote: exampleQuote,
    }

    // 添加自定义变量的示例值
    const variables = getChainVariables(draft)
    variables.forEach((variable) => {
      exampleValues[variable.raw] = `{{${variable.raw}}}`
    })

    return draft.steps.map((step) => {
      let template = ""

      if (step.mode === "inline" && step.inlineContent) {
        template = step.inlineContent
      } else {
        const prompt = prompts.find((item) => item.id === step.promptId)
        template = prompt?.content || ""
      }

      if (!template) return ""

      // 替换变量
      return replaceVariables(template, exampleValues).trim()
    })
  }

  const renderChainQueueGate = (
    placement: "list" | "editor",
    primaryAction: "enable" | "enableAndCreate" = "enable",
  ) => {
    if (promptQueueEnabled) return null

    const shouldCreateAfterEnable = primaryAction === "enableAndCreate"

    return (
      <div className={`gh-chain-queue-gate ${placement}`}>
        <div className="gh-chain-queue-gate-copy">
          <div className="gh-chain-queue-gate-title">{t("chainQueueRequiredTitle")}</div>
          <div className="gh-chain-queue-gate-description">
            {t("chainQueueRequiredDescription")}
          </div>
        </div>
        <div className="gh-chain-queue-gate-actions">
          <Button
            variant="primary"
            size="sm"
            onClick={shouldCreateAfterEnable ? enablePromptQueueAndCreateChain : enablePromptQueue}>
            {shouldCreateAfterEnable ? t("chainQueueEnableAndCreate") : t("chainQueueEnable")}
          </Button>
          <Button variant="ghost" size="sm" onClick={openPromptQueueSettings}>
            {t("chainQueueViewSettings")}
          </Button>
        </div>
      </div>
    )
  }

  const renderChainQuickQuoteGate = (placement: "list" | "editor") => {
    if (quickQuoteEnabled) return null

    return (
      <div className={`gh-chain-queue-gate ${placement}`}>
        <div className="gh-chain-queue-gate-copy">
          <div className="gh-chain-queue-gate-title">{t("chainQuickQuoteRequiredTitle")}</div>
          <div className="gh-chain-queue-gate-description">
            {t("chainQuickQuoteRequiredDescription")}
          </div>
        </div>
        <div className="gh-chain-queue-gate-actions">
          <Button variant="primary" size="sm" onClick={enableQuickQuote}>
            {t("chainQuickQuoteEnable")}
          </Button>
          <Button variant="ghost" size="sm" onClick={openQuickQuoteSettings}>
            {t("chainQuickQuoteViewSettings")}
          </Button>
        </div>
      </div>
    )
  }

  const renderChainsView = () => {
    if (filteredChains.length === 0) {
      return (
        <>
          {renderChainQueueGate("list", chains.length === 0 ? "enableAndCreate" : "enable")}
          <div className="gh-chain-empty">
            <div className="gh-chain-empty-title">{t("chainEmpty")}</div>
            <div className="gh-chain-empty-description">{t("chainEmptyDescription")}</div>
            <div className="gh-chain-empty-description">{t("chainPopoverUsageHint")}</div>
            <Button
              variant="primary"
              size="sm"
              onClick={() => openChainEditor()}
              style={{ marginTop: "14px" }}>
              + {t("chainAdd")}
            </Button>
          </div>
        </>
      )
    }

    return (
      <>
        {renderChainQueueGate("list")}
        {renderChainQuickQuoteGate("list")}
        {filteredChains.map((chain) => {
          const showInSelectionPopover = chain.showInSelectionPopover !== false
          const stepTitles = getChainStepTitles(chain)
          const flowText = stepTitles.length > 0 ? stepTitles.join(" → ") : t("chainNoSteps")
          // 有描述时优先展示描述，没有再展示步骤摘要
          const summaryText = chain.description?.trim() || flowText
          const popoverToggleLabel = showInSelectionPopover
            ? t("chainHideFromPopover")
            : t("chainShowInPopover")

          return (
            <div
              key={chain.id}
              className={`gh-chain-card${draggedChainId === chain.id ? " dragging" : ""}`}
              onClick={() => openChainEditor(chain)}
              draggable
              onDragStart={(e) =>
                handleChainDragStart(e, chain.id, e.currentTarget as HTMLDivElement)
              }
              onDragOver={(e) => handleChainDragOver(e, chain.id)}
              onDragEnd={handleChainDragEnd}
              onDrop={(e) => handleChainDrop(e, chain.id)}>
              <div className="gh-chain-card-main">
                <div className="gh-chain-icon" data-enabled={showInSelectionPopover}>
                  {renderChainIcon(chain.iconSvg)}
                </div>
                <div className="gh-chain-body">
                  <div className="gh-chain-title-row">
                    <span className="gh-chain-title">{chain.title}</span>
                    {!showInSelectionPopover && (
                      <span className="gh-chain-hidden-badge">{t("chainHiddenBadge")}</span>
                    )}
                  </div>
                  <Tooltip
                    content={summaryText}
                    showOnlyWhenTruncated
                    triggerStyle={{ display: "block", minWidth: 0 }}>
                    <div className="gh-chain-flow">
                      <span className="gh-chain-meta-badge">
                        {t("chainStepCount", { count: String(chain.steps.length) })}
                      </span>
                      <span className="gh-chain-flow-text">{summaryText}</span>
                    </div>
                  </Tooltip>
                </div>
              </div>

              <div className="gh-chain-card-actions">
                <Tooltip content={popoverToggleLabel}>
                  <button
                    className={`prompt-action-btn${showInSelectionPopover ? " active" : ""}`}
                    aria-label={popoverToggleLabel}
                    onClick={(e) => {
                      e.stopPropagation()
                      updateChain(chain.id, {
                        showInSelectionPopover: !showInSelectionPopover,
                      })
                    }}>
                    {showInSelectionPopover ? <EyeIcon size={15} /> : <EyeClosedIcon size={15} />}
                  </button>
                </Tooltip>
                <Tooltip content={t("chainDuplicate")}>
                  <button
                    className="prompt-action-btn"
                    aria-label={t("chainDuplicate")}
                    onClick={(e) => {
                      e.stopPropagation()
                      const copy = duplicateChain(chain.id)
                      if (copy) showToast(t("chainDuplicated"), 1800)
                    }}>
                    <CopyIcon size={15} />
                  </button>
                </Tooltip>
                <Tooltip content={t("delete")}>
                  <button
                    className="prompt-action-btn danger"
                    aria-label={t("delete")}
                    onClick={(e) => {
                      e.stopPropagation()
                      showConfirm(t("confirmDelete"), t("chainDeleteConfirm"), () => {
                        deleteChain(chain.id)
                        showToast(t("deleted"), 1800)
                      })
                    }}>
                    <DeleteIcon size={15} />
                  </button>
                </Tooltip>
              </div>
            </div>
          )
        })}
      </>
    )
  }

  const renderChainEditorModal = () => {
    if (!chainEditorState.show || !chainEditorState.draft) return null

    const draft = chainEditorState.draft
    const variables = getChainVariables(draft)
    const promptPickerOptions = prompts.map((prompt) => ({
      value: prompt.id,
      label: prompt.title,
      description: prompt.category || undefined,
      searchText: `${prompt.title} ${prompt.category ?? ""}`,
    }))

    // 弹窗外壳用共享的 DialogOverlay + .gh-dialog-frame，与「批量加入队列」同一套骨架；
    // Esc 由本组件顶部的统一处理按弹窗层级依次关闭，这里不重复监听；
    // 编辑器此前没有输入框按键守卫，步骤里的可搜索下拉靠 onKeyDown 处理方向键 / 回车 / Esc，保持原行为
    return (
      <DialogOverlay
        onClose={closeChainEditor}
        closeOnOverlayClick={false}
        closeOnEscape={false}
        editableKeyboardGuard={false}
        dialogClassName="gh-dialog-frame gh-chain-editor"
        dialogStyle={{ width: "min(680px, 92vw)", maxWidth: 680 }}
        ariaLabel={draft.id ? t("chainEditorEditTitle") : t("chainEditorNewTitle")}>
        <style>{CHAIN_EDITOR_PORTAL_STYLES}</style>
        <div className="gh-dialog-frame-header">
          <div>
            <div className="gh-dialog-frame-title">
              {draft.id ? t("chainEditorEditTitle") : t("chainEditorNewTitle")}
            </div>
            <div className="gh-dialog-frame-subtitle">{t("chainEditorSubtitle")}</div>
          </div>
          <button
            className="gh-dialog-frame-close"
            aria-label={t("close")}
            onClick={closeChainEditor}>
            <ClearIcon size={18} />
          </button>
        </div>

        <div className="gh-dialog-frame-body gh-chain-editor-scroll">
          {renderChainQueueGate("editor")}
          {renderChainQuickQuoteGate("editor")}

          <div className="gh-chain-form-grid">
            <label className="gh-chain-field">
              <span>{t("chainName")}</span>
              <input
                type="text"
                value={draft.title}
                onChange={(e) => updateChainDraft({ title: e.target.value })}
                placeholder={t("chainNamePlaceholder")}
              />
            </label>

            <label className="gh-chain-field">
              <span>{t("chainDescription")}</span>
              <input
                type="text"
                value={draft.description || ""}
                onChange={(e) => updateChainDraft({ description: e.target.value })}
                placeholder={t("chainDescriptionPlaceholder")}
              />
            </label>
          </div>

          <div className="gh-chain-field">
            <span>{t("chainIconSvg")}</span>
            <div className="gh-chain-icon-row">
              <div className="gh-chain-icon-control-row">
                {/* 当前选中的图标预览 */}
                {draft.iconSvg ? (
                  <div className="gh-chain-icon-preview">
                    <SafeSvgMarkup className="gh-chain-icon-preview-svg" svg={draft.iconSvg} />
                  </div>
                ) : (
                  <div className="gh-chain-icon-preview empty">{t("chainIconNotSelected")}</div>
                )}
                <button
                  type="button"
                  onClick={() => setShowChainIconPicker(true)}
                  className="gh-chain-icon-select-btn">
                  {t("chainIconSelect")}
                </button>
              </div>

              {/* 图标就是它在选区工具栏里的样子：开关与用法说明放在图标控件右侧，不单独占行 */}
              <div className="gh-chain-visibility">
                <label className="gh-chain-visibility-toggle">
                  <input
                    type="checkbox"
                    checked={draft.showInSelectionPopover !== false}
                    onChange={(e) => updateChainDraft({ showInSelectionPopover: e.target.checked })}
                  />
                  <span className="gh-chain-visibility-switch" aria-hidden="true" />
                  <span className="gh-chain-visibility-toggle-text">{t("chainShowInPopover")}</span>
                </label>
                <div className="gh-chain-field-help">{t("chainPopoverUsageHint")}</div>
              </div>
            </div>
          </div>

          <div className="gh-chain-editor-section">
            <div className="gh-chain-section-header">
              <div>
                <div className="gh-chain-section-title">{t("chainSteps")}</div>
                <div className="gh-chain-section-subtitle">{t("chainStepsHelp")}</div>
              </div>
            </div>

            <div className="gh-chain-step-list">
              {draft.steps.length === 0 ? (
                <div className="gh-chain-step-empty">{t("chainNoSteps")}</div>
              ) : (
                draft.steps.map((step, index) => (
                  <div
                    key={step.id}
                    className={`gh-chain-step-row${chainEditorState.draggedStepId === step.id ? " dragging" : ""}`}
                    draggable
                    onDragStart={() => handleStepDragStart(step.id)}
                    onDragOver={(e) => handleStepDragOver(e, step.id)}
                    onDragEnd={handleStepDragEnd}>
                    <div className="gh-chain-step-header-row">
                      <Tooltip content={t("drag")}>
                        <div className="gh-chain-step-drag-handle">
                          <svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor">
                            <circle cx="6" cy="4" r="1.2" />
                            <circle cx="10" cy="4" r="1.2" />
                            <circle cx="6" cy="8" r="1.2" />
                            <circle cx="10" cy="8" r="1.2" />
                            <circle cx="6" cy="12" r="1.2" />
                            <circle cx="10" cy="12" r="1.2" />
                          </svg>
                        </div>
                      </Tooltip>
                      <div className="gh-chain-step-index">{index + 1}</div>
                      <div className="gh-chain-step-mode-switch">
                        <button
                          type="button"
                          className={`gh-chain-step-mode-btn${step.mode !== "inline" ? " active" : ""}`}
                          aria-pressed={step.mode !== "inline"}
                          onClick={() =>
                            updateChainStep(step.id, { mode: "prompt", inlineContent: "" })
                          }>
                          {t("chainStepModePrompt")}
                        </button>
                        <button
                          type="button"
                          className={`gh-chain-step-mode-btn${step.mode === "inline" ? " active" : ""}`}
                          aria-pressed={step.mode === "inline"}
                          onClick={() =>
                            updateChainStep(step.id, { mode: "inline", promptId: "" })
                          }>
                          {t("chainStepModeInline")}
                        </button>
                      </div>
                      <Tooltip content={t("delete")}>
                        <button
                          className="gh-chain-step-delete-btn"
                          aria-label={t("delete")}
                          onClick={(e) => {
                            e.stopPropagation()
                            removeChainStep(step.id)
                          }}>
                          <DeleteIcon size={14} />
                        </button>
                      </Tooltip>
                    </div>
                    <div className="gh-chain-step-input-row">
                      {step.mode === "inline" ? (
                        <textarea
                          ref={(element) => {
                            if (element) inlineInputRefs.current.set(step.id, element)
                            else inlineInputRefs.current.delete(step.id)
                          }}
                          className="gh-chain-step-inline-input"
                          value={step.inlineContent || ""}
                          onFocus={() => {
                            lastInlineStepIdRef.current = step.id
                          }}
                          onChange={(e) =>
                            updateChainStep(step.id, { inlineContent: e.target.value })
                          }
                          placeholder={t("chainStepInlinePlaceholder")}
                          rows={4}
                        />
                      ) : (
                        <SelectDropdown
                          buttonClassName="gh-chain-step-prompt-select"
                          value={step.promptId}
                          options={promptPickerOptions}
                          placeholder={t("chainSelectPrompt")}
                          ariaLabel={t("chainSelectPrompt")}
                          searchable
                          searchPlaceholder={t("queueBatchLibrarySearchPlaceholder")}
                          onChange={(promptId) => updateChainStep(step.id, { promptId })}
                        />
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>

            <button type="button" className="gh-chain-add-step-btn" onClick={addChainStep}>
              <span aria-hidden="true">+</span>
              {t("chainAddStep")}
            </button>
          </div>

          <div className="gh-chain-editor-section">
            <div className="gh-chain-section-title">{t("chainVariablesPreview")}</div>
            <div className="gh-chain-variable-group">
              <span className="gh-chain-variable-label">{t("chainVariablesBuiltin")}</span>
              <div className="gh-chain-variable-preview">
                {/* mousedown 里阻止默认行为，点击插入时文本框不会失焦，光标位置才能保留 */}
                {["{{selection}}", "{{quote}}"].map((token) => (
                  <button
                    key={token}
                    type="button"
                    className="gh-chain-variable-chip"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => insertChainVariable(token)}>
                    {token}
                  </button>
                ))}
              </div>
            </div>
            <div className="gh-chain-variable-group">
              <span className="gh-chain-variable-label">{t("chainVariablesManual")}</span>
              <div className="gh-chain-variable-preview">
                {variables.length === 0 ? (
                  <span className="gh-chain-variable-muted">{t("chainVariablesNone")}</span>
                ) : (
                  variables.map((variable) => (
                    <span key={variable.raw} className="gh-chain-variable-chip custom">
                      {`{{${variable.raw}}}`}
                    </span>
                  ))
                )}
              </div>
            </div>
          </div>

          {draft.steps.length > 0 && (
            <div className="gh-chain-editor-section gh-chain-preview-section">
              <div className="gh-chain-section-header" style={{ marginBottom: 0 }}>
                <div className="gh-chain-section-title">{t("chainExecutionPreview")}</div>
                <button
                  type="button"
                  className="gh-chain-preview-toggle"
                  onClick={() =>
                    setChainEditorState((state) => ({
                      ...state,
                      showExecutionPreview: !state.showExecutionPreview,
                    }))
                  }>
                  {chainEditorState.showExecutionPreview ? t("collapse") : t("expand")}
                </button>
              </div>
              {chainEditorState.showExecutionPreview && (
                <>
                  {/* 只有一步时，导航与下方步骤卡的标题完全重复，不显示 */}
                  {draft.steps.length > 1 && (
                    <div className="gh-chain-preview-nav-float">
                      <span className="gh-chain-preview-nav-label">{t("chainSteps")}</span>
                      {draft.steps.map((step, idx) => {
                        const title =
                          getChainStepTitles(draft)[idx] || `${t("chainStep")} ${idx + 1}`
                        return (
                          <Tooltip key={step.id} content={title}>
                            <button
                              type="button"
                              className="gh-chain-preview-nav-btn"
                              onClick={() => {
                                document
                                  .getElementById(`chain-preview-step-${idx}`)
                                  ?.scrollIntoView({ behavior: "smooth", block: "nearest" })
                              }}>
                              <span className="nav-btn-num">{idx + 1}</span>
                              <span className="nav-btn-title">{title}</span>
                            </button>
                          </Tooltip>
                        )
                      })}
                    </div>
                  )}
                  <div className="gh-chain-preview-content">
                    {getChainExecutionPreview(draft).map((content, index) => (
                      <div
                        key={index}
                        id={`chain-preview-step-${index}`}
                        className="gh-chain-preview-step">
                        <div className="gh-chain-preview-step-header">
                          <span className="gh-chain-preview-step-number">{index + 1}</span>
                          <span className="gh-chain-preview-step-title">
                            {draft.steps[index]?.mode === "inline"
                              ? t("chainStepModeInline")
                              : getChainStepTitles(draft)[index] || t("chainStep")}
                          </span>
                        </div>
                        <div
                          className="gh-chain-preview-step-body"
                          dangerouslySetInnerHTML={{
                            __html: content
                              ? createSafeHTML(renderMarkdown(content))
                              : createSafeHTML(
                                  `<span class="gh-chain-preview-empty">${t("chainStepContentEmpty")}</span>`,
                                ),
                          }}
                        />
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>
          )}
        </div>

        <div className="gh-dialog-frame-footer">
          <Button variant="secondary" onClick={closeChainEditor}>
            {t("cancel")}
          </Button>
          <Button variant="primary" onClick={saveChainDraft}>
            {draft.id ? t("save") : t("add")}
          </Button>
        </div>
      </DialogOverlay>
    )
  }

  // 编辑/新增弹窗
  const renderEditModal = () => (
    <PromptEditorDialog
      isOpen={isModalOpen}
      editingPrompt={editingPrompt}
      setEditingPrompt={setEditingPrompt}
      categories={categories}
      showPreview={showPreview}
      setShowPreview={setShowPreview}
      editPreviewRef={editPreviewRef}
      onClose={closeEditModal}
      onSave={handleSave}
    />
  )

  // 分类管理弹窗
  const renderCategoryModal = () => {
    if (!isCategoryModalOpen) return null

    return createOphelPortal(
      <>
        <style>{CATEGORY_MODAL_PORTAL_STYLES}</style>
        <div
          className="prompt-modal gh-interactive"
          {...OPHEL_HOVER_WIDTH_RETAIN_LAYER_PROPS}
          style={{
            position: "fixed",
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            background: "var(--gh-overlay-bg)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 2147483646,
            animation: "fadeIn 0.2s",
          }}>
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              background: "var(--gh-bg, white)",
              borderRadius: "12px",
              width: "90%",
              maxWidth: "400px",
              padding: "24px",
              animation: "slideUp 0.3s",
              boxShadow: "var(--gh-shadow-lg, 0 20px 50px rgba(0,0,0,0.3))",
            }}>
            <div
              style={{
                fontSize: "15px",
                fontWeight: 600,
                marginBottom: "16px",
                color: "var(--gh-text, #1f2937)",
              }}>
              {t("categoryManage")}
            </div>

            <div style={{ maxHeight: "300px", overflowY: "auto" }}>
              {categories.length === 0 ? (
                <div
                  style={{
                    textAlign: "center",
                    color: "var(--gh-text-tertiary, #8d94a1)",
                    padding: "20px",
                  }}>
                  {t("categoryEmpty")}
                </div>
              ) : (
                categories.map((cat) => {
                  const count = prompts.filter((p) => p.category === cat).length
                  return (
                    <div
                      key={cat}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        padding: "10px 0",
                        borderBottom: "1px solid var(--gh-border, #e5e7eb)",
                      }}>
                      <div>
                        <div style={{ fontWeight: 500, color: "var(--gh-text, #374151)" }}>
                          {cat}
                        </div>
                        <div
                          style={{ fontSize: "12px", color: "var(--gh-text-tertiary, #8d94a1)" }}>
                          {count} {t("promptCountSuffix")}
                        </div>
                      </div>
                      <div style={{ display: "flex", gap: "2px" }}>
                        <Tooltip content={t("rename")}>
                          <button
                            type="button"
                            className="gh-prompt-category-manage-btn"
                            aria-label={t("rename")}
                            onClick={(e) => handleRenameCategory(cat, e)}>
                            <EditIcon size={14} />
                          </button>
                        </Tooltip>
                        <Tooltip content={t("delete")}>
                          <button
                            type="button"
                            className="gh-prompt-category-manage-btn danger"
                            aria-label={t("delete")}
                            onClick={(e) => handleDeleteCategory(cat, e)}>
                            <ClearIcon size={18} />
                          </button>
                        </Tooltip>
                      </div>
                    </div>
                  )
                })
              )}
            </div>

            <div style={{ marginTop: "20px", display: "flex", justifyContent: "flex-end" }}>
              <Button
                variant="ghost"
                onClick={closeCategoryModal}
                style={{ background: "var(--gh-hover, #f3f4f6)" }}>
                {t("close")}
              </Button>
            </div>
          </div>
        </div>
      </>,
      document.body,
    )
  }

  // 预览弹窗渲染
  const renderPreviewModal = () => (
    <PromptPreviewModal
      isOpen={previewModal.show}
      prompt={previewModal.prompt}
      previewRef={modalPreviewRef}
      onClose={closePreviewModal}
      onCopy={(previewPrompt, e) => handleCopy(previewPrompt.content, e)}
      onEdit={(previewPrompt) => {
        closePreviewModal()
        openEditModal(previewPrompt)
      }}
      currentPlatformId={currentPlatform?.id}
    />
  )

  // 导入确认弹窗渲染
  const renderImportDialog = () => (
    <ImportDialog
      isOpen={importDialogState.show}
      promptCount={importDialogState.prompts.length}
      onClose={closeImportDialog}
      onMerge={handleImportMerge}
      onOverwrite={handleImportOverwrite}
    />
  )

  return (
    <div
      className="gh-prompts-tab"
      style={{ display: "flex", flexDirection: "column", height: "100%" }}>
      {/* 搜索栏 + 操作按钮 */}
      {/* has-category-bar：提示词视图下有 chips 行自带底线，搜索行的分隔线可去掉；Chains 视图保留底线 */}
      <div
        className={`gh-panel-tool-stack gh-prompts-tool-stack ${
          activeLibraryView === "prompts" ? "has-category-bar" : ""
        }`}>
        <div className="gh-panel-toolbar">
          <div className="gh-prompt-library-switch" role="tablist">
            <button
              type="button"
              role="tab"
              className="gh-prompt-library-switch-btn"
              data-active={activeLibraryView === "prompts"}
              aria-selected={activeLibraryView === "prompts"}
              onClick={() => setActiveLibraryView("prompts")}>
              {t("promptsViewPrompts")}
            </button>
            {supportsPromptSubmit && (
              <button
                type="button"
                role="tab"
                className="gh-prompt-library-switch-btn"
                data-active={activeLibraryView === "chains"}
                aria-selected={activeLibraryView === "chains"}
                onClick={() => setActiveLibraryView("chains")}>
                {t("promptsViewChains")}
              </button>
            )}
          </div>
          <div className="gh-panel-search">
            <span className="gh-panel-search-icon" aria-hidden="true">
              <SearchIcon size={15} />
            </span>
            <input
              type="text"
              className="prompt-search-input gh-panel-search-input"
              placeholder={
                activeLibraryView === "chains"
                  ? t("chainSearchPlaceholder")
                  : t("searchPlaceholder")
              }
              aria-label={
                activeLibraryView === "chains"
                  ? t("chainSearchPlaceholder")
                  : t("searchPlaceholder")
              }
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
            {searchQuery && (
              <button
                type="button"
                className="gh-panel-search-action"
                onClick={() => setSearchQuery("")}
                aria-label={t("clear")}>
                <ClearIcon size={13} />
              </button>
            )}
          </div>
          {activeLibraryView === "prompts" && (
            <div ref={importExportAnchorRef} className="gh-panel-menu-anchor">
              <Tooltip
                content={t("promptImport") + " / " + t("promptExport")}
                disabled={importExportMenuOpen}>
                <button
                  type="button"
                  ref={importExportButtonRef}
                  onClick={() => setImportExportMenuOpen(!importExportMenuOpen)}
                  className="gh-panel-icon-btn"
                  aria-label={t("promptImport") + " / " + t("promptExport")}>
                  <ImportIcon size={16} />
                </button>
              </Tooltip>
              {importExportMenuOpen && (
                <>
                  <div
                    className="gh-panel-menu-backdrop"
                    onClick={() => setImportExportMenuOpen(false)}
                  />
                  <div className="gh-panel-menu">
                    <button
                      type="button"
                      className="gh-panel-menu-item"
                      onClick={() => {
                        setImportExportMenuOpen(false)
                        handleImport()
                      }}>
                      <ImportIcon size={14} />
                      {t("promptImport")}
                    </button>
                    <button
                      type="button"
                      className="gh-panel-menu-item"
                      onClick={() => {
                        setImportExportMenuOpen(false)
                        handleExport()
                      }}>
                      <ExportIcon size={14} />
                      {t("promptExport")}
                    </button>
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </div>

      {/* 分类标签栏：左侧可滚动 + 右侧固定 */}
      {activeLibraryView === "prompts" && (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            background: "var(--gh-bg, white)",
            borderBottom: "1px solid var(--gh-border, #e5e7eb)",
            userSelect: "none",
          }}>
          {/* 左侧可滚动分类列表 */}
          <div
            className="prompt-category-bar"
            style={{
              flex: 1,
              minWidth: 0,
              padding: "6px 0 6px 10px",
              display: "flex",
              gap: "5px",
              flexWrap: "nowrap",
              overflowX: "auto",
              scrollbarWidth: "none",
            }}
            onWheel={(e) => {
              // 将竖向滚轮转为横向滚动（Shadow DOM 内 wheel 事件不自动横滚）
              if (e.deltaY !== 0) {
                e.currentTarget.scrollLeft += e.deltaY
              }
            }}>
            <button
              type="button"
              className={`gh-prompt-category-chip ${selectedCategory === VIRTUAL_CATEGORY.ALL ? "is-active" : ""}`}
              aria-pressed={selectedCategory === VIRTUAL_CATEGORY.ALL}
              onClick={() => setSelectedCategory(VIRTUAL_CATEGORY.ALL)}>
              {t("allCategory")}
            </button>

            {categories.map((cat) => (
              <Tooltip key={cat} content={cat} showOnlyWhenTruncated>
                <button
                  type="button"
                  className={`gh-prompt-category-chip ${selectedCategory === cat ? "is-active" : ""}`}
                  aria-pressed={selectedCategory === cat}
                  onClick={() => setSelectedCategory(cat)}>
                  {cat}
                </button>
              </Tooltip>
            ))}
          </div>

          {/* 右侧固定：最近使用 + 管理（仅图标） */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: "2px",
              padding: "4px 6px",
              flexShrink: 0,
              borderLeft: "1px solid var(--gh-border, #e5e7eb)",
            }}>
            {/* 平台筛选（当前平台默认；自定义筛选显示角标计数） */}
            <div
              ref={platformFilterAnchorRef}
              style={{ position: "relative", display: "inline-flex" }}>
              <Tooltip content={platformFilterAccessibleLabel} disabled={platformFilterOpen}>
                <button
                  type="button"
                  ref={platformFilterButtonRef}
                  onClick={() => setPlatformFilterOpen((open) => !open)}
                  aria-label={platformFilterAccessibleLabel}
                  aria-haspopup="dialog"
                  aria-expanded={platformFilterOpen}
                  className="gh-panel-icon-btn gh-prompt-platform-filter-btn">
                  {selectedPlatform ? (
                    <PlatformIcon platform={selectedPlatform} size={16} />
                  ) : (
                    <GlobeIcon size={16} />
                  )}
                </button>
              </Tooltip>
              {isCustomPlatformFilter && (
                <span
                  aria-hidden="true"
                  style={{
                    position: "absolute",
                    top: "-4px",
                    right: "-4px",
                    minWidth: "14px",
                    height: "14px",
                    padding: "0 3px",
                    boxSizing: "border-box",
                    display: "inline-flex",
                    alignItems: "center",
                    justifyContent: "center",
                    borderRadius: "999px",
                    // 自定义筛选只是提示数量，不是错误状态，用主色而非危险红
                    background: "var(--gh-primary, #4285f4)",
                    color: "var(--gh-text-on-primary, #ffffff)",
                    fontSize: "9px",
                    fontWeight: 700,
                    lineHeight: 1,
                    pointerEvents: "none",
                  }}>
                  {selectedPlatforms.length}
                </span>
              )}
              {platformFilterOpen && (
                <>
                  <div
                    style={{
                      position: "fixed",
                      inset: 0,
                      zIndex: 20,
                    }}
                    onClick={() => setPlatformFilterOpen(false)}
                  />
                  <div
                    role="dialog"
                    aria-label={t("promptPlatformFilter")}
                    className="gh-prompt-platform-filter-menu"
                    style={{
                      position: "absolute",
                      top: "calc(100% + 6px)",
                      right: 0,
                      zIndex: 21,
                      maxHeight: "320px",
                      overflowY: "auto",
                      padding: "6px",
                      background: "var(--gh-bg, #ffffff)",
                      border: "1px solid var(--gh-border, #e5e7eb)",
                      borderRadius: "10px",
                      boxShadow: "var(--gh-shadow, 0 8px 24px rgba(0,0,0,0.15))",
                      scrollbarWidth: "thin",
                    }}>
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: "8px",
                        padding: "4px 8px 6px",
                        borderBottom: "1px solid var(--gh-border, #e5e7eb)",
                        marginBottom: "4px",
                      }}>
                      <span
                        style={{
                          fontSize: "12px",
                          fontWeight: 600,
                          color: "var(--gh-text-secondary, #6b7280)",
                        }}>
                        {t("promptPlatformFilter")}
                      </span>
                    </div>
                    {currentPlatform && (
                      <button
                        type="button"
                        aria-pressed={isCurrentPlatformFilter}
                        onClick={() => setSelectedPlatforms([currentPlatform.id])}
                        className="gh-prompt-platform-filter-option"
                        style={{
                          background: isCurrentPlatformFilter
                            ? "var(--gh-hover, #f3f4f6)"
                            : "transparent",
                        }}>
                        <PlatformIcon platform={currentPlatform} size={18} />
                        <span
                          style={{
                            flex: 1,
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            whiteSpace: "nowrap",
                          }}>
                          {t("promptPlatformCurrent")} · {currentPlatform.name}
                        </span>
                        {isCurrentPlatformFilter && (
                          <CheckIcon size={14} color="var(--gh-primary, #4285f4)" />
                        )}
                      </button>
                    )}
                    <button
                      type="button"
                      aria-pressed={selectedPlatforms.length === 0}
                      onClick={() => setSelectedPlatforms([])}
                      className="gh-prompt-platform-filter-option"
                      style={{
                        background:
                          selectedPlatforms.length === 0
                            ? "var(--gh-hover, #f3f4f6)"
                            : "transparent",
                      }}>
                      <GlobeIcon size={18} />
                      <span
                        style={{
                          flex: 1,
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}>
                        {t("promptPlatformAll")}
                      </span>
                      {selectedPlatforms.length === 0 && (
                        <CheckIcon size={14} color="var(--gh-primary, #4285f4)" />
                      )}
                    </button>
                    <div
                      role="separator"
                      style={{
                        height: "1px",
                        margin: "4px 8px",
                        background: "var(--gh-border, #e5e7eb)",
                      }}
                    />
                    {supportedPlatforms.map((platform) => {
                      const checked = selectedPlatforms.includes(platform.id)
                      return (
                        <button
                          type="button"
                          aria-pressed={checked}
                          key={platform.id}
                          onClick={() =>
                            setSelectedPlatforms((prev) =>
                              prev.includes(platform.id)
                                ? prev.filter((id) => id !== platform.id)
                                : [...prev, platform.id],
                            )
                          }
                          className="gh-prompt-platform-filter-option"
                          style={{
                            background: checked ? "var(--gh-hover, #f3f4f6)" : "transparent",
                          }}>
                          <PlatformIcon platform={platform} size={18} />
                          <span
                            style={{
                              flex: 1,
                              overflow: "hidden",
                              textOverflow: "ellipsis",
                              whiteSpace: "nowrap",
                            }}>
                            {platform.name}
                          </span>
                          {checked && <CheckIcon size={14} color="var(--gh-primary, #4285f4)" />}
                        </button>
                      )
                    })}
                  </div>
                </>
              )}
            </div>
            {/* ⭐ 最近使用（仅图标） */}
            <Tooltip content={t("promptRecentUsed")}>
              <button
                type="button"
                className={`gh-panel-icon-btn ${selectedCategory === VIRTUAL_CATEGORY.RECENT ? "active-subtle" : ""}`}
                aria-label={t("promptRecentUsed")}
                aria-pressed={selectedCategory === VIRTUAL_CATEGORY.RECENT}
                onClick={() => setSelectedCategory(VIRTUAL_CATEGORY.RECENT)}>
                <TimeIcon size={16} />
              </button>
            </Tooltip>
            {categories.length > 0 && (
              <Tooltip content={t("manageCategory")}>
                <button
                  type="button"
                  className="gh-panel-icon-btn"
                  aria-label={t("manageCategory")}
                  onClick={() => setIsCategoryModalOpen(true)}>
                  <SettingsIcon size={16} />
                </button>
              </Tooltip>
            )}
          </div>
        </div>
      )}

      {/* 提示词列表 */}
      <div
        ref={promptListRef}
        style={{ flex: 1, overflowY: "auto", padding: "8px", scrollbarWidth: "none" }}>
        {activeLibraryView === "chains" ? (
          renderChainsView()
        ) : filtered.length === 0 ? (
          <div
            style={{
              textAlign: "center",
              padding: "40px 20px",
              color: "var(--gh-text-tertiary, #8d94a1)",
              fontSize: "14px",
            }}>
            {t("promptsEmpty")}
          </div>
        ) : (
          <>
            {shouldVirtualizePrompts && (
              <div style={{ height: `${promptVirtualWindow.topSpacerHeight}px` }} aria-hidden />
            )}
            {renderedPrompts.map((p) => {
              const isSelected = selectedPromptId === p.id
              const isLocated = locatedPromptId === p.id
              const isHighlighted = isSelected || isLocated
              const isOffWindowDragged = offWindowDraggedId === p.id
              const cardVariables = extractVariables(p.content)

              return (
                <div
                  key={p.id}
                  ref={shouldVirtualizePrompts ? promptCardMeasureRef : undefined}
                  data-prompt-id={p.id}
                  data-off-window-dragged={isOffWindowDragged ? "1" : undefined}
                  className={`prompt-item ${isHighlighted ? "selected" : ""} ${isLocated ? "located" : ""} ${draggedId === p.id ? "dragging" : ""}`}
                  onClick={() => handlePromptClick(p)}
                  onDoubleClick={() => handlePromptDoubleClick(p)}
                  draggable={isPromptReorderingEnabled}
                  onDragStart={(e) => handleDragStart(e, p.id, e.currentTarget as HTMLDivElement)}
                  onDragOver={(e) => handleDragOver(e, p.id)}
                  onDragEnd={handleDragEnd}
                  onDrop={(e) => handleDrop(e, p.id)}
                  style={
                    isOffWindowDragged
                      ? {
                          position: "fixed",
                          left: "-99999px",
                          top: 0,
                          width: "1px",
                          height: "1px",
                          overflow: "hidden",
                          opacity: 0,
                          pointerEvents: "none",
                          margin: 0,
                          padding: 0,
                          border: 0,
                        }
                      : {
                          background: isHighlighted
                            ? "color-mix(in srgb, var(--gh-primary, #4285f4) 10%, var(--gh-card-bg, var(--gh-bg, #ffffff)))"
                            : "var(--gh-card-bg, var(--gh-bg, #ffffff))",
                          border: isHighlighted
                            ? "1px solid var(--gh-primary, #4285f4)"
                            : "1px solid var(--gh-border, #e5e7eb)",
                          borderRadius: "8px",
                          padding: "12px",
                          marginBottom: "8px",
                          cursor: "pointer",
                          transition: "background-color 0.15s ease, border-color 0.15s ease",
                          position: "relative",
                          userSelect: "none",
                        }
                  }>
                  {/* 头部 */}
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "flex-start",
                      marginBottom: "8px",
                    }}>
                    <div
                      style={{
                        flex: 1,
                        display: "flex",
                        alignItems: "center",
                        minWidth: 0,
                        overflow: "hidden",
                        paddingRight: "8px",
                      }}>
                      <span
                        style={{
                          fontWeight: 600,
                          fontSize: "14px",
                          color: "var(--gh-text, #1f2937)",
                          minWidth: 0,
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}>
                        {p.title}
                      </span>
                      {cardVariables.length > 0 && (
                        <Tooltip
                          content={cardVariables.map((v) => `{{${v.raw}}}`).join(", ")}
                          triggerStyle={{ flexShrink: 0, marginLeft: "6px" }}>
                          <span className="gh-prompt-variable-badge">
                            <VariableIcon size={11} />
                            {cardVariables.length}
                          </span>
                        </Tooltip>
                      )}
                    </div>
                    <div
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: "6px",
                        flexShrink: 0,
                      }}>
                      <PromptPlatformSummary
                        platforms={p.platforms}
                        maxVisible={3}
                        iconSize={14}
                        currentPlatformId={currentPlatform?.id}
                      />
                      <span
                        style={{
                          fontSize: "12px",
                          padding: "2px 7px",
                          background: "var(--gh-bg-secondary, #f3f4f6)",
                          borderRadius: "4px",
                          color: "var(--gh-text-secondary, #6b7280)",
                          flexShrink: 0,
                        }}>
                        {p.category || t("uncategorized")}
                      </span>
                    </div>
                  </div>

                  {/* 内容预览 */}
                  <div
                    style={{
                      fontSize: "13px",
                      color: "var(--gh-text-secondary, #6b7280)",
                      lineHeight: 1.55,
                      display: "-webkit-box",
                      WebkitLineClamp: 2,
                      WebkitBoxOrient: "vertical",
                      overflow: "hidden",
                    }}>
                    {p.content}
                  </div>

                  {/* 悬浮操作按钮 */}
                  {(() => {
                    const isPromptMenuOpen = promptActionMenu?.prompt.id === p.id
                    return (
                      <div
                        className="prompt-item-actions"
                        style={{ position: "absolute", top: "8px", right: "8px", gap: "2px" }}>
                        {/* ⭐ 置顶按钮 */}
                        <Tooltip
                          content={p.pinned ? t("promptUnpin") : t("promptPin")}
                          disabled={isPromptMenuOpen}>
                          <button
                            onClick={(e) => handleTogglePin(p.id, e)}
                            className={`prompt-action-btn${p.pinned ? " active" : ""}`}>
                            <PinIcon size={16} filled={p.pinned} />
                          </button>
                        </Tooltip>
                        {/* ⭐ 预览按钮 */}
                        <Tooltip content={t("promptMarkdownPreview")} disabled={isPromptMenuOpen}>
                          <button
                            onClick={(e) => {
                              e.stopPropagation()
                              e.preventDefault()
                              setPreviewModal({ show: true, prompt: p })
                            }}
                            className="prompt-action-btn">
                            <EyeIcon size={16} />
                          </button>
                        </Tooltip>
                        <Tooltip content={t("copy")} disabled={isPromptMenuOpen}>
                          <button
                            onClick={(e) => handleCopy(p.content, e)}
                            className="prompt-action-btn">
                            <CopyIcon size={16} />
                          </button>
                        </Tooltip>
                        <Tooltip content={t("more")} disabled={isPromptMenuOpen}>
                          <button
                            onClick={(e) => {
                              e.stopPropagation()
                              e.preventDefault()
                              setPromptActionMenu({ prompt: p, anchorEl: e.currentTarget })
                            }}
                            className="prompt-action-btn"
                            aria-label={t("more")}>
                            <MoreHorizontalIcon size={16} />
                          </button>
                        </Tooltip>
                        <Tooltip content={t("edit")} disabled={isPromptMenuOpen}>
                          <button
                            onClick={(e) => {
                              e.stopPropagation()
                              e.preventDefault()
                              openEditModal(p)
                            }}
                            className="prompt-action-btn">
                            <EditIcon size={16} />
                          </button>
                        </Tooltip>
                        <Tooltip content={t("delete")} disabled={isPromptMenuOpen}>
                          <button
                            onClick={(e) => handleDelete(p.id, e)}
                            className="prompt-action-btn danger">
                            <DeleteIcon size={16} />
                          </button>
                        </Tooltip>
                      </div>
                    )
                  })()}
                </div>
              )
            })}
            {shouldVirtualizePrompts && (
              <div style={{ height: `${promptVirtualWindow.bottomSpacerHeight}px` }} aria-hidden />
            )}
          </>
        )}
      </div>

      {/* 添加按钮 */}
      <div className="gh-prompt-add-container">
        <button
          type="button"
          className="gh-prompt-add-btn"
          onClick={() => {
            if (activeLibraryView === "chains") {
              openChainEditor()
              return
            }
            openEditModal()
          }}>
          <span className="gh-prompt-add-icon" aria-hidden="true">
            +
          </span>
          <span>{activeLibraryView === "chains" ? t("chainAdd") : t("addPrompt")}</span>
        </button>
      </div>

      {/* 弹窗 */}
      {renderEditModal()}
      {renderCategoryModal()}
      {renderPreviewModal()}
      {renderImportDialog()}
      {renderChainEditorModal()}

      {/* 公共对话框组件 */}
      {confirmState.show && (
        <ConfirmDialog
          title={confirmState.title}
          message={confirmState.message}
          confirmText={t("delete")}
          danger
          closeOnOverlayClick={false}
          onConfirm={() => {
            closeConfirmDialog()
            confirmState.onConfirm()
          }}
          onCancel={closeConfirmDialog}
        />
      )}
      {promptInputState.show && (
        <InputDialog
          title={promptInputState.title}
          defaultValue={promptInputState.defaultValue}
          closeOnOverlayClick={false}
          onConfirm={(value) => {
            closePromptInputDialog()
            promptInputState.onConfirm(value)
          }}
          onCancel={closePromptInputDialog}
        />
      )}

      {/* ⭐ 变量输入弹窗 */}
      {variableDialogState.show && (
        <VariableInputDialog
          variables={variableDialogState.variables}
          onConfirm={handleVariableConfirm}
          onCancel={closeVariableDialog}
        />
      )}
      {promptActionMenu && (
        <ContextMenu anchorEl={promptActionMenu.anchorEl} onClose={closePromptActionMenu}>
          {supportsPromptSubmit && (
            <MenuButton
              onClick={() => {
                doEnqueuePrompt(promptActionMenu.prompt)
                closePromptActionMenu()
              }}>
              <span style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                <AddToQueueIcon size={14} />
                <span>{t("promptAddToQueue")}</span>
              </span>
            </MenuButton>
          )}
          {supportsPromptSubmit && (
            <MenuButton
              onClick={() => {
                doEnqueuePrompt(promptActionMenu.prompt, true)
                closePromptActionMenu()
              }}>
              <span style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                <SplitLinesToQueueIcon size={14} />
                <span>{t("promptSplitLinesToQueue")}</span>
              </span>
            </MenuButton>
          )}
          {promptMoveTargets.previous && (
            <MenuButton
              onClick={() => {
                movePromptRelativeToVisibleNeighbor(
                  promptActionMenu.prompt.id,
                  promptMoveTargets.previous.id,
                  "before",
                )
                closePromptActionMenu()
              }}>
              <span style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                <ArrowUpIcon size={14} />
                <span>{t("promptMoveUp")}</span>
              </span>
            </MenuButton>
          )}
          {promptMoveTargets.next && (
            <MenuButton
              onClick={() => {
                movePromptRelativeToVisibleNeighbor(
                  promptActionMenu.prompt.id,
                  promptMoveTargets.next.id,
                  "after",
                )
                closePromptActionMenu()
              }}>
              <span style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                <ArrowDownIcon size={14} />
                <span>{t("promptMoveDown")}</span>
              </span>
            </MenuButton>
          )}
        </ContextMenu>
      )}

      {/* 图标选择器弹窗 */}
      {showChainIconPicker &&
        chainEditorState.draft &&
        createOphelPortal(
          <div
            className="prompt-modal gh-interactive"
            {...OPHEL_HOVER_WIDTH_RETAIN_LAYER_PROPS}
            style={{
              position: "fixed",
              top: 0,
              left: 0,
              right: 0,
              bottom: 0,
              background: "rgba(0, 0, 0, 0.5)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              zIndex: 2147483647,
            }}
            onClick={() => setShowChainIconPicker(false)}>
            <div onClick={(e) => e.stopPropagation()}>
              <ChainIconPicker
                value={chainEditorState.draft.iconSvg}
                onChange={(_iconId, svg) => {
                  updateChainDraft({ iconSvg: svg })
                  setShowChainIconPicker(false)
                }}
                onClose={() => setShowChainIconPicker(false)}
              />
            </div>
          </div>,
          document.body,
        )}

      <style>{`
        @keyframes fadeIn { from { opacity: 0; } to { opacity: 1; } }
        @keyframes slideUp { from { transform: translateY(20px); opacity: 0; } to { transform: translateY(0); opacity: 1; } }
      `}</style>
    </div>
  )
}
