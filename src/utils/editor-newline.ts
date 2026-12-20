const SHIFT_ENTER_EVENT_INIT: KeyboardEventInit = {
  key: "Enter",
  code: "Enter",
  keyCode: 13,
  which: 13,
  bubbles: true,
  cancelable: true,
  composed: true,
  shiftKey: true,
}

const dispatchShiftEnterSequence = (editor: HTMLElement): void => {
  editor.dispatchEvent(new KeyboardEvent("keydown", SHIFT_ENTER_EVENT_INIT))
  editor.dispatchEvent(new KeyboardEvent("keypress", SHIFT_ENTER_EVENT_INIT))
  editor.dispatchEvent(new KeyboardEvent("keyup", SHIFT_ENTER_EVENT_INIT))
}

/**
 * 在 Ctrl+Enter 发送模式下，将普通 Enter 转为输入框内的换行操作。
 *
 * Lexical（如新版 Gemini、Kimi）是异步微任务提交的模型驱动编辑器：
 * 1. `execCommand("insertLineBreak")` 会直接改写受控文本节点并移动选区，与 Lexical reconciler 冲突导致原文本被覆写清空；
 * 2. Lexical 的 `KEY_ENTER_COMMAND` 在 Firefox/Safari 上会跳过 `keydown` 等待 `beforeinput`，
 *    因此对 `[data-lexical-editor]` 优先派发跨浏览器统一的 `beforeinput(insertLineBreak)`，
 *    未消费时仅回退合成 `Shift+Enter`，绝不执行 `execCommand`。
 */
export const insertEditorNewLine = (editor: HTMLElement): void => {
  if (editor instanceof HTMLTextAreaElement) {
    const start = editor.selectionStart ?? editor.value.length
    const end = editor.selectionEnd ?? editor.value.length
    editor.setRangeText("\n", start, end, "end")
    editor.dispatchEvent(new Event("input", { bubbles: true }))
    return
  }

  if (editor.getAttribute("contenteditable") !== "true") return

  const doc = editor.ownerDocument
  if (doc.activeElement !== editor && !editor.contains(doc.activeElement)) {
    editor.focus()
  }

  if (editor.matches("[data-lexical-editor]")) {
    const beforeInputEvent = new InputEvent("beforeinput", {
      bubbles: true,
      cancelable: true,
      composed: true,
      inputType: "insertLineBreak",
    })
    editor.dispatchEvent(beforeInputEvent)

    if (!beforeInputEvent.defaultPrevented) {
      dispatchShiftEnterSequence(editor)
    }
    return
  }

  const beforeHTML = editor.innerHTML
  dispatchShiftEnterSequence(editor)

  // Fallback for editors that ignore synthetic keyboard events.
  if (editor.innerHTML === beforeHTML) {
    if (!doc.execCommand("insertLineBreak")) {
      doc.execCommand("insertParagraph")
    }
    editor.dispatchEvent(new Event("input", { bubbles: true }))
  }
}
