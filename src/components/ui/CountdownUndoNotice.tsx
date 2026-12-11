import React, { useEffect, useId, useRef, useState } from "react"

import { Tooltip } from "./Tooltip"

export const DEFAULT_UNDO_DURATION_MS = 5000

export interface CountdownUndoNoticeProps {
  message: string
  actionLabel: string
  hint: string
  onUndo: () => void
  onExpire: () => void
  durationMs?: number
  disabled?: boolean
  paused?: boolean
  className?: string
}

export function CountdownUndoNotice({
  message,
  actionLabel,
  hint,
  onUndo,
  onExpire,
  durationMs = DEFAULT_UNDO_DURATION_MS,
  disabled = false,
  paused = false,
  className,
}: CountdownUndoNoticeProps) {
  const [remainingMs, setRemainingMs] = useState(durationMs)
  const remainingRef = useRef(durationMs)
  const onExpireRef = useRef(onExpire)
  const noticeRef = useRef<HTMLDivElement>(null)
  const [hovered, setHovered] = useState(false)
  const [focused, setFocused] = useState(false)
  const [pageHidden, setPageHidden] = useState(() => document.hidden)
  const [reducedMotion, setReducedMotion] = useState(
    () => window.matchMedia("(prefers-reduced-motion: reduce)").matches,
  )
  const hintId = useId()
  const isPaused = hovered || focused || pageHidden || disabled || paused

  useEffect(() => {
    onExpireRef.current = onExpire
  }, [onExpire])

  useEffect(() => {
    const notice = noticeRef.current
    if (!notice) return
    // React 的 enter/leave 合成事件在 Shadow DOM portal 中会丢失；在元素上直接监听。
    // 用 pointermove 代替 pointerenter 且不在挂载时读取 :hover：底部锚定浮层删除条目后，
    // 撤销条可能出现在静止光标下方，Chromium 会派发合成 pointerenter 导致倒计时刚出现就卡在 5s。
    const onPointerMove = (event: PointerEvent) => {
      if (event.pointerType !== "touch") setHovered(true)
    }
    const onPointerLeave = () => setHovered(false)
    const onFocusIn = () => setFocused(true)
    const onFocusOut = (event: FocusEvent) => {
      setFocused(event.relatedTarget instanceof Node && notice.contains(event.relatedTarget))
    }
    const root = notice.getRootNode() as Document | ShadowRoot
    setFocused(notice.contains(root.activeElement))
    const onVisibilityChange = () => setPageHidden(document.hidden)
    const media = window.matchMedia("(prefers-reduced-motion: reduce)")
    const onMotionChange = () => setReducedMotion(media.matches)
    document.addEventListener("visibilitychange", onVisibilityChange)
    media.addEventListener("change", onMotionChange)
    notice.addEventListener("pointermove", onPointerMove)
    notice.addEventListener("pointerleave", onPointerLeave)
    notice.addEventListener("focusin", onFocusIn)
    notice.addEventListener("focusout", onFocusOut)
    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange)
      media.removeEventListener("change", onMotionChange)
      notice.removeEventListener("pointermove", onPointerMove)
      notice.removeEventListener("pointerleave", onPointerLeave)
      notice.removeEventListener("focusin", onFocusIn)
      notice.removeEventListener("focusout", onFocusOut)
    }
  }, [])

  useEffect(() => {
    if (isPaused) return
    let previousTime = performance.now()
    let frameId: number
    const tick = (now: number) => {
      remainingRef.current = Math.max(0, remainingRef.current - (now - previousTime))
      previousTime = now
      // 弧与数字共用一个时钟；减少动态效果时仅每秒更新一次。
      setRemainingMs(
        reducedMotion ? Math.ceil(remainingRef.current / 1000) * 1000 : remainingRef.current,
      )
      if (remainingRef.current === 0) {
        onExpireRef.current()
        return
      }
      frameId = requestAnimationFrame(tick)
    }
    frameId = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frameId)
  }, [isPaused, reducedMotion])

  return (
    <div
      ref={noticeRef}
      className={className ? `gh-undo-notice ${className}` : "gh-undo-notice"}
      role="status">
      <Tooltip
        content={message}
        showOnlyWhenTruncated
        triggerStyle={{ flex: 1, minWidth: 0, display: "block" }}>
        <span className="gh-undo-notice-message">{message}</span>
      </Tooltip>
      <Tooltip content={hint} disabled={disabled} triggerStyle={{ flexShrink: 0 }}>
        <button
          type="button"
          className="gh-undo-notice-action"
          disabled={disabled}
          aria-describedby={hintId}
          onClick={onUndo}>
          <span className="gh-undo-countdown" aria-hidden="true">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none">
              <circle className="gh-undo-countdown-track" cx="12" cy="12" r="10" />
              <circle
                className="gh-undo-countdown-progress"
                cx="12"
                cy="12"
                r="10"
                pathLength="1"
                strokeDasharray="1"
                strokeDashoffset={1 - remainingMs / durationMs}
                transform="rotate(-90 12 12)"
              />
            </svg>
            <span className="gh-undo-countdown-seconds">{Math.ceil(remainingMs / 1000)}</span>
          </span>
          <span>{actionLabel}</span>
        </button>
      </Tooltip>
      <span className="gh-undo-notice-hint" id={hintId}>
        {hint}
      </span>
    </div>
  )
}
