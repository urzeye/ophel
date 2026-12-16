import React, { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react"
import { createOphelPortal } from "~utils/portal"
import type { ReactNode } from "react"

import {
  DEFAULT_TOOLTIP_DELAY_MS,
  DEFAULT_TOOLTIP_MAX_WIDTH,
  FOCUSABLE_SELECTOR,
  addAriaDescribedBy,
  addScrollListeners,
  calculateTooltipPosition,
  claimActiveTooltip,
  clearSkipTooltipDelay,
  ensureGlobalTooltipStyles,
  getUserCancelSeq,
  hasTriggerMoved,
  hasTruncatedText,
  isFocusFromWindowRestoration,
  isScrollAffectingTrigger,
  markTooltipHidden,
  measureTooltipSize,
  releaseActiveTooltip,
  removeAriaDescribedBy,
  resolveTooltipPortalContainer,
  shouldSkipTooltipDelay,
  type TooltipCoordinates,
  type TooltipPlacement,
  type TriggerOrigin,
} from "~utils/dom-tooltip"

export {
  GLOBAL_TOOLTIP_STYLE_TEXT,
  bindDomTooltip,
  resolveTooltipPortalContainer,
} from "~utils/dom-tooltip"
export type {
  DomTooltipBinding,
  DomTooltipOptions,
  ResolvedTooltipPlacement,
  TooltipCoordinates,
  TooltipPlacement,
  TooltipPositionOptions,
} from "~utils/dom-tooltip"

export interface TooltipProps {
  content: string | ReactNode
  children: ReactNode
  placement?: TooltipPlacement
  maxWidth?: number | string
  delay?: number
  /** 仅当触发器内文本被截断（ellipsis/line-clamp）时才显示，用于列表项全文预览 */
  showOnlyWhenTruncated?: boolean
  className?: string
  triggerClassName?: string
  triggerStyle?: React.CSSProperties
  disabled?: boolean
}

export const Tooltip: React.FC<TooltipProps> = ({
  content,
  children,
  placement = "auto",
  maxWidth = DEFAULT_TOOLTIP_MAX_WIDTH,
  delay = DEFAULT_TOOLTIP_DELAY_MS,
  showOnlyWhenTruncated = false,
  className = "",
  triggerClassName = "",
  triggerStyle = {},
  disabled = false,
}) => {
  const [isVisible, setIsVisible] = useState(false)
  const [position, setPosition] = useState<TooltipCoordinates | null>(null)
  const [hasPendingTimer, setHasPendingTimer] = useState(false)
  const [portalContainer, setPortalContainer] = useState<Element | DocumentFragment | null>(null)

  const triggerRef = useRef<HTMLDivElement>(null)
  const tooltipRef = useRef<HTMLDivElement>(null)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const isHoveringRef = useRef(false)
  const hoverCancelSeqRef = useRef(0)
  const isVisibleRef = useRef(false)
  const openedInstantlyRef = useRef(false)
  const triggerOriginRef = useRef<TriggerOrigin | null>(null)
  const scrollCleanupRef = useRef<(() => void) | null>(null)
  const tooltipId = useId()

  const hasContent =
    content !== null &&
    content !== undefined &&
    content !== false &&
    (typeof content !== "string" || content.length > 0)

  const dismissActiveRef = useRef<() => void>(() => {})
  // 稳定的单活协调令牌：即使 showOnlyWhenTruncated 变化导致 dismissImmediately 重建，
  // 卸载时的 releaseActiveTooltip 仍能精确释放自己持有的槽位。
  const activeTokenRef = useRef<() => void>(() => {
    dismissActiveRef.current()
  })

  const detachScrollListeners = useCallback(() => {
    scrollCleanupRef.current?.()
    scrollCleanupRef.current = null
  }, [])

  const dismissTooltip = useCallback(
    (recordHiddenAt: boolean, clearHover = true) => {
      if (clearHover) {
        isHoveringRef.current = false
      }
      // 只在 tooltip 真实显示过且属于非截断门控控件的移开/失焦切出时记录关闭时间，
      // 截断文本预览（showOnlyWhenTruncated）不触发也不消费免延迟窗口，避免跨列表或大纲行闪弹
      if (isVisibleRef.current) {
        isVisibleRef.current = false
        if (recordHiddenAt && !showOnlyWhenTruncated) {
          markTooltipHidden()
        }
      }
      if (timerRef.current) {
        clearTimeout(timerRef.current)
        timerRef.current = null
      }
      detachScrollListeners()
      triggerOriginRef.current = null
      openedInstantlyRef.current = false
      releaseActiveTooltip(activeTokenRef.current)
      setIsVisible(false)
      setPosition(null)
      setHasPendingTimer(false)
    },
    [detachScrollListeners, showOnlyWhenTruncated],
  )

  const dismissImmediately = useCallback(() => {
    dismissTooltip(false)
  }, [dismissTooltip])

  // 主动点击、按下、Escape、窗口失焦或切后台属于明确的操作/取消，
  // 需清空连续悬停免延迟窗口，防止紧接着划向下一个控件时以 0ms 误闪弹
  const dismissAndClearSkipDelay = useCallback(() => {
    clearSkipTooltipDelay()
    dismissTooltip(false)
  }, [dismissTooltip])

  const hideWithSweepWindow = useCallback(() => {
    dismissTooltip(true)
  }, [dismissTooltip])

  const hideTooltipFromPointerLeave = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (event.pointerType === "touch") return
      dismissTooltip(true)
    },
    [dismissTooltip],
  )

  dismissActiveRef.current = dismissImmediately

  const scheduleShow = useCallback(() => {
    const trigger = triggerRef.current
    if (!trigger) return

    const rect = trigger.getBoundingClientRect()
    if (rect.width === 0 && rect.height === 0) return

    const instant = !showOnlyWhenTruncated && shouldSkipTooltipDelay()
    const effectiveDelay = instant ? 0 : delay
    if (timerRef.current) {
      clearTimeout(timerRef.current)
    }
    triggerOriginRef.current = { top: rect.top, left: rect.left }
    openedInstantlyRef.current = instant
    // 同步挂上滚动监听（含 ShadowRoot 链），避免等 React 异步 effect 期间被同帧滚入鼠标下的新行抢先弹出
    detachScrollListeners()
    scrollCleanupRef.current = addScrollListeners(trigger, (event) => {
      const currentTrigger = triggerRef.current
      const origin = triggerOriginRef.current
      const cancelPendingInstant = !isVisibleRef.current && openedInstantlyRef.current
      if (
        !currentTrigger ||
        !origin ||
        isScrollAffectingTrigger(event, currentTrigger, origin, cancelPendingInstant)
      ) {
        dismissAndClearSkipDelay()
      }
    })
    setHasPendingTimer(true)
    timerRef.current = setTimeout(() => {
      timerRef.current = null
      setHasPendingTimer(false)
      const currentTrigger = triggerRef.current
      // 二次检查：timer 到期时确认页面仍在前台、触发器仍在文档内且仍在 hover/focus 状态
      if (!document.hidden && isHoveringRef.current && currentTrigger?.isConnected) {
        const currentRect = currentTrigger.getBoundingClientRect()
        if (currentRect.width === 0 && currentRect.height === 0) {
          detachScrollListeners()
          triggerOriginRef.current = null
          return
        }
        const container = resolveTooltipPortalContainer(currentTrigger)
        if (container) {
          ensureGlobalTooltipStyles(container)
          setPortalContainer((prev) => (prev === container ? prev : container))
        }
        claimActiveTooltip(activeTokenRef.current)
        isVisibleRef.current = true
        setPosition(null)
        setIsVisible(true)
      } else {
        detachScrollListeners()
        triggerOriginRef.current = null
      }
    }, effectiveDelay)
  }, [delay, detachScrollListeners, dismissAndClearSkipDelay, showOnlyWhenTruncated])

  // 截断门控：文本完整可见时 tooltip 没有增量信息，不显示
  const passesTruncationGate = useCallback((): boolean => {
    if (!showOnlyWhenTruncated) return true
    const trigger = triggerRef.current
    return trigger !== null && hasTruncatedText(trigger)
  }, [showOnlyWhenTruncated])

  const showTooltip = useCallback(() => {
    isHoveringRef.current = true
    hoverCancelSeqRef.current = getUserCancelSeq()
    if (disabled || !hasContent) return
    // 已显示或已在排队计时时不重置，避免 hover + focus 叠加触发闪隐或重播入场动画
    if (isVisibleRef.current || timerRef.current) return
    if (!passesTruncationGate()) return
    scheduleShow()
  }, [disabled, hasContent, passesTruncationGate, scheduleShow])

  const showTooltipFromPointer = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      // 触屏点按会派发 pointerType="touch"，不显示悬停提示以免点按后常驻遮挡
      if (event.pointerType === "touch") return
      showTooltip()
    },
    [showTooltip],
  )

  // 针对切标签页/窗口回来时浏览器自动恢复焦点的场景，
  // 屏蔽由页面恢复焦点触发的 showTooltip（非用户主动键盘导航）
  const showTooltipFromFocus = useCallback(
    (event: React.FocusEvent<HTMLDivElement>) => {
      if (isFocusFromWindowRestoration()) return
      // 嵌套 Tooltip 场景（如大纲行内含收藏/复制按钮）：焦点落在内层触发器时外层不抢弹
      const closestTrigger = (event.target as Element | null)?.closest?.(".ophel-tooltip-trigger")
      if (closestTrigger && closestTrigger !== triggerRef.current) return
      // 弹窗关闭后程序化恢复焦点（如设置弹窗把焦点还给设置按钮）不匹配
      // :focus-visible；仅键盘导航聚焦时才通过 focus 显示 tooltip，
      // 避免鼠标操作链路下 tooltip 凭空出现
      if (!event.target.matches(":focus-visible")) return
      showTooltip()
    },
    [showTooltip],
  )

  const updatePosition = useCallback(() => {
    const trigger = triggerRef.current
    const tooltip = tooltipRef.current
    if (!trigger || !tooltip) return

    if (!trigger.isConnected) {
      dismissImmediately()
      return
    }

    const triggerRect = trigger.getBoundingClientRect()
    if (triggerRect.width === 0 && triggerRect.height === 0) {
      dismissImmediately()
      return
    }

    // 先移回 (0, 0) 再测量，避免旧坐标贴近右边缘时气泡被提前挤压换行
    tooltip.style.top = "0px"
    tooltip.style.left = "0px"
    const tooltipRect = measureTooltipSize(tooltip)
    const next = calculateTooltipPosition(triggerRect, tooltipRect, {
      preferredPlacement: placement,
    })
    tooltip.style.top = `${next.top}px`
    tooltip.style.left = `${next.left}px`

    triggerOriginRef.current = { top: triggerRect.top, left: triggerRect.left }
    setPosition((prev) =>
      prev && prev.top === next.top && prev.left === next.left && prev.placement === next.placement
        ? prev
        : next,
    )
  }, [dismissImmediately, placement])

  // 延迟到首次真正展示时才解析 Portal 容器并注入样式，消除每个 Tooltip 挂载时的二次渲染
  useLayoutEffect(() => {
    if (!isVisible || !hasContent || portalContainer || !triggerRef.current) return
    const container = resolveTooltipPortalContainer(triggerRef.current)
    if (container) {
      ensureGlobalTooltipStyles(container)
      setPortalContainer(container)
    }
  }, [hasContent, isVisible, portalContainer])

  const isTooltipRendered = isVisible && hasContent && Boolean(portalContainer)

  // 在浏览器首帧绘制前同步测量并落位，消除 (0, 0) 闪现与缩放入场造成的测量偏差
  useLayoutEffect(() => {
    if (!isTooltipRendered) return
    updatePosition()
  }, [content, isTooltipRendered, updatePosition])

  useEffect(() => {
    if (!hasPendingTimer && !isTooltipRendered) return

    const handleResize = () => {
      if (isTooltipRendered) {
        updatePosition()
      } else {
        const trigger = triggerRef.current
        const origin = triggerOriginRef.current
        if (!trigger || !origin || hasTriggerMoved(trigger, origin)) {
          dismissImmediately()
        }
      }
    }

    const handleVisibilityChange = () => {
      if (document.hidden) {
        dismissAndClearSkipDelay()
      }
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        dismissAndClearSkipDelay()
      }
    }

    window.addEventListener("resize", handleResize)
    window.addEventListener("blur", dismissAndClearSkipDelay)
    window.addEventListener("keydown", handleKeyDown, true)
    document.addEventListener("visibilitychange", handleVisibilityChange)

    return () => {
      window.removeEventListener("resize", handleResize)
      window.removeEventListener("blur", dismissAndClearSkipDelay)
      window.removeEventListener("keydown", handleKeyDown, true)
      document.removeEventListener("visibilitychange", handleVisibilityChange)
    }
  }, [
    dismissAndClearSkipDelay,
    dismissImmediately,
    hasPendingTimer,
    isTooltipRendered,
    updatePosition,
  ])

  useEffect(() => {
    const activeToken = activeTokenRef.current
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current)
      detachScrollListeners()
      releaseActiveTooltip(activeToken)
    }
  }, [detachScrollListeners])

  // 与 DOM tooltip 路径对齐：可见时把浮层 id 附加到实际可聚焦元素的 aria-describedby，
  // 保留原有引用不覆盖；若原引用已包含相同文本则跳过，避免读屏器重复播报
  useEffect(() => {
    const trigger = triggerRef.current
    if (!trigger || !isTooltipRendered) return

    const focusable = trigger.matches(FOCUSABLE_SELECTOR)
      ? trigger
      : trigger.querySelector<HTMLElement>(FOCUSABLE_SELECTOR)
    const target = focusable ?? trigger

    if (typeof content === "string") {
      const existingIds = (target.getAttribute("aria-describedby") ?? "")
        .split(/\s+/)
        .filter(Boolean)
      if (existingIds.length > 0) {
        const rootNode = target.getRootNode?.()
        const lookupRoot =
          rootNode instanceof Document || rootNode instanceof ShadowRoot ? rootNode : document
        const normalized = content.trim()
        const alreadyDescribed = existingIds.some(
          (id) =>
            id !== tooltipId && lookupRoot.getElementById(id)?.textContent?.trim() === normalized,
        )
        if (alreadyDescribed) return
      }
    }

    addAriaDescribedBy(target, tooltipId)

    return () => {
      removeAriaDescribedBy(target, tooltipId)
    }
  }, [content, isTooltipRendered, tooltipId])

  useEffect(() => {
    if (disabled || !hasContent) {
      dismissTooltip(false, false)
    } else if (
      isHoveringRef.current &&
      !isVisibleRef.current &&
      !timerRef.current &&
      passesTruncationGate()
    ) {
      // 禁用期间若发生过 Escape / 窗口失焦 / 切后台（如 Escape 关菜单），不再自发补弹
      if (hoverCancelSeqRef.current !== getUserCancelSeq()) {
        isHoveringRef.current = false
        return
      }
      scheduleShow()
    }
  }, [disabled, dismissTooltip, hasContent, passesTruncationGate, scheduleShow])

  return (
    <div
      ref={triggerRef}
      className={`ophel-tooltip-trigger ${className} ${triggerClassName}`}
      onPointerEnter={showTooltipFromPointer}
      onPointerLeave={hideTooltipFromPointerLeave}
      onFocus={showTooltipFromFocus}
      onBlur={hideWithSweepWindow}
      onClickCapture={dismissAndClearSkipDelay}
      onPointerDownCapture={dismissAndClearSkipDelay}
      style={{ display: "inline-flex", ...triggerStyle }}>
      {children}
      {isTooltipRendered &&
        portalContainer &&
        createOphelPortal(
          <div
            ref={tooltipRef}
            id={tooltipId}
            role="tooltip"
            className="ophel-tooltip"
            data-placement={position?.placement}
            data-visible={position ? "true" : undefined}
            data-instant={openedInstantlyRef.current ? "true" : undefined}
            style={{
              position: "fixed",
              top: position?.top ?? 0,
              left: position?.left ?? 0,
              maxWidth: maxWidth,
            }}>
            {content}
          </div>,
          portalContainer,
        )}
    </div>
  )
}
