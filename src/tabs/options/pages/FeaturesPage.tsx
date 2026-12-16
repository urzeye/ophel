/**
 * 功能模块页面
 * 包含：标签页、提醒、内容处理、大纲、对话、模型锁定、阅读历史
 * 使用顶部 Tab 切换
 */
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useState } from "react"
import { createPortal } from "react-dom"

import { FeaturesIcon } from "~components/icons"
import {
  Button,
  NumberInput,
  PlaceholderInput,
  SelectDropdown,
  Slider,
  Tooltip,
} from "~components/ui"
import {
  addScrollListeners,
  isScrollAffectingTrigger,
  resolveTooltipPortalContainer,
} from "~utils/dom-tooltip"
import { FEATURES_TAB_IDS, NAV_IDS, NOTIFICATION_SOUND_PRESETS } from "~constants"
import {
  DEFAULT_KEYBINDINGS,
  getShortcutParts,
  isMacOS,
  SHORTCUT_ACTIONS,
} from "~constants/shortcuts"
import { useSupportedAiPlatforms } from "~hooks/useSupportedAiPlatforms"
import { platform } from "~platform"
import { useSettingsStore } from "~stores/settings-store"
import { t } from "~utils/i18n"
import { MSG_CHECK_PERMISSIONS, MSG_REQUEST_PERMISSIONS, sendToBackground } from "~utils/messaging"
import {
  DEFAULT_SETTINGS,
  type ExportFormatSetting,
  type ExportPackaging,
  type ExportStyle,
  type FormulaCopyFormat,
} from "~utils/storage"
import {
  aggregateUsageEvents,
  getUsageEvents,
  getUsageMetricValue,
  watchUsageCounterState,
  type UsageHistoryBucket,
  type UsageHistoryGranularity,
  type UsageHistoryMetric,
} from "~utils/usage-monitor-storage"
import { showToast, showToastThrottled } from "~utils/toast"

import {
  PageTitle,
  SettingCard,
  SettingCardAdvanced,
  SettingRow,
  TabGroup,
  ToggleRow,
} from "../components"

interface FeaturesPageProps {
  siteId: string
  initialTab?: string
}

interface LazyInputProps {
  value: string
  onChange: (val: string) => void
  placeholder?: string
  className?: string
  style?: React.CSSProperties
}

const LazyInput: React.FC<LazyInputProps> = ({
  value,
  onChange,
  placeholder,
  className,
  style,
}) => {
  const [localValue, setLocalValue] = useState(value)

  // 当外部 value 变化时（如重置），同步到 localValue
  React.useEffect(() => {
    setLocalValue(value)
  }, [value])

  const handleBlur = () => {
    if (localValue !== value) {
      onChange(localValue)
    }
  }

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter") {
      handleBlur()
      ;(e.target as HTMLInputElement).blur()
    }
  }

  return (
    <input
      type="text"
      className={className}
      value={localValue}
      onChange={(e) => setLocalValue(e.target.value)}
      onBlur={handleBlur}
      onKeyDown={handleKeyDown}
      placeholder={placeholder}
      style={style}
    />
  )
}

const UsageHistoryChart: React.FC<{ siteId: string }> = ({ siteId }) => {
  const supportedPlatforms = useSupportedAiPlatforms()
  const [granularity, setGranularity] = useState<UsageHistoryGranularity>("day")
  const [metric, setMetric] = useState<UsageHistoryMetric>("requestTokens")
  const [selectedSiteId, setSelectedSiteId] = useState<string>(
    siteId === "_default" ? "all" : siteId,
  )
  const [buckets, setBuckets] = useState<UsageHistoryBucket[]>([])
  const [loading, setLoading] = useState(true)
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null)
  const scrollRef = React.useRef<HTMLDivElement | null>(null)
  const wrapRef = React.useRef<HTMLDivElement | null>(null)
  const svgRef = React.useRef<SVGSVGElement | null>(null)
  const chartTooltipRef = React.useRef<HTMLDivElement | null>(null)
  const [portalContainer, setPortalContainer] = useState<Element | DocumentFragment | null>(null)
  const [chartTooltipPosition, setChartTooltipPosition] = useState<{
    top: number
    left: number
  } | null>(null)

  const siteOptions = React.useMemo(
    () => [
      { id: "all", label: t("usageMonitorChartSiteAll") },
      ...supportedPlatforms.map((site) => ({ id: site.id, label: site.name })),
    ],
    [supportedPlatforms],
  )

  const selectedSiteLabel =
    siteOptions.find((site) => site.id === selectedSiteId)?.label || t("usageMonitorChartSiteAll")

  const refresh = React.useCallback(async () => {
    setLoading(true)
    try {
      const events = await getUsageEvents({
        siteId: selectedSiteId === "all" ? undefined : selectedSiteId,
      })
      setBuckets(aggregateUsageEvents(events, granularity))
    } finally {
      setLoading(false)
    }
  }, [granularity, selectedSiteId])

  useEffect(() => {
    void refresh()
  }, [refresh])

  useEffect(() => {
    const unwatch = watchUsageCounterState(() => {
      void refresh()
    })
    return () => unwatch()
  }, [refresh])

  useEffect(() => {
    if (!scrollRef.current) return
    const container = scrollRef.current
    const scrollToRight = () => {
      container.scrollLeft = container.scrollWidth
    }
    scrollToRight()
    const rafId = window.requestAnimationFrame(scrollToRight)
    return () => window.cancelAnimationFrame(rafId)
  }, [granularity, buckets.length])

  useEffect(() => {
    if (wrapRef.current) {
      setPortalContainer(resolveTooltipPortalContainer(wrapRef.current))
    }
  }, [])

  // 图表数据卡用 fixed 定位渲染在文档流外，仅在图表自身随滚动位移、缩放、失焦或按 Esc 时隐藏
  // （避免站内设置弹窗打开时，后台 AI 流式输出触发宿主页滚动把数据卡闪退）
  useEffect(() => {
    if (hoveredIndex === null) return
    const anchorEl = svgRef.current ?? wrapRef.current
    const initialRect = anchorEl?.getBoundingClientRect()
    const origin = initialRect ? { top: initialRect.top, left: initialRect.left } : null
    const hideTooltip = () => setHoveredIndex(null)
    const handleScroll = (event: Event) => {
      const currentEl = svgRef.current ?? wrapRef.current
      if (!currentEl || !origin || isScrollAffectingTrigger(event, currentEl, origin)) {
        hideTooltip()
      }
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") hideTooltip()
    }
    const handleVisibilityChange = () => {
      if (document.hidden) hideTooltip()
    }
    const removeScrollListeners = addScrollListeners(anchorEl, handleScroll)
    window.addEventListener("resize", hideTooltip)
    window.addEventListener("blur", hideTooltip)
    window.addEventListener("keydown", handleKeyDown, true)
    document.addEventListener("visibilitychange", handleVisibilityChange)
    return () => {
      removeScrollListeners()
      window.removeEventListener("resize", hideTooltip)
      window.removeEventListener("blur", hideTooltip)
      window.removeEventListener("keydown", handleKeyDown, true)
      document.removeEventListener("visibilitychange", handleVisibilityChange)
    }
  }, [hoveredIndex])

  const values = buckets.map((bucket) => getUsageMetricValue(bucket, metric))
  // maxValue 用于摘要展示；scaleMaxValue 只避免全零数据时除以零，不对外显示
  const maxValue = values.length > 0 ? Math.max(...values) : 0
  const scaleMaxValue = Math.max(1, maxValue)
  const latestValue = values[values.length - 1] ?? 0
  const metricLabel =
    metric === "requestTokens"
      ? t("usageMonitorChartMetricRequest")
      : metric === "roundTripTokens"
        ? t("usageMonitorChartMetricRoundTrip")
        : metric === "loadedConversationTokens"
          ? t("usageMonitorChartMetricConversation")
          : metric === "loadedOutputTokens"
            ? t("usageMonitorChartMetricOutput")
            : t("usageMonitorChartMetricCount")
  const bucketPixelWidth = granularity === "month" ? 72 : granularity === "hour" ? 48 : 44
  const chartWidth =
    buckets.length > 1 ? Math.max(640, 40 + (buckets.length - 1) * bucketPixelWidth + 48) : 640
  const chartHeight = 220
  const padding = { top: 16, right: 12, bottom: 32, left: 18 }
  const innerWidth = chartWidth - padding.left - padding.right
  const innerHeight = chartHeight - padding.top - padding.bottom
  const stepX = buckets.length > 1 ? innerWidth / (buckets.length - 1) : innerWidth
  const labelStep =
    granularity === "month"
      ? 1
      : granularity === "hour"
        ? 2
        : Math.max(2, Math.ceil(buckets.length / 10))

  const points = buckets.map((bucket, index) => {
    const x = padding.left + stepX * index
    const value = getUsageMetricValue(bucket, metric)
    const ratio = value / scaleMaxValue
    const y = padding.top + innerHeight - ratio * innerHeight
    return { x, y, value, label: bucket.label }
  })

  const linePath =
    points.length > 0
      ? points
          .map(
            (point, index) =>
              `${index === 0 ? "M" : "L"} ${point.x.toFixed(2)} ${point.y.toFixed(2)}`,
          )
          .join(" ")
      : ""

  const areaPath =
    points.length > 0
      ? `${linePath} L ${points[points.length - 1].x.toFixed(2)} ${(padding.top + innerHeight).toFixed(2)} L ${points[0].x.toFixed(2)} ${(padding.top + innerHeight).toFixed(2)} Z`
      : ""

  const hoveredBucket =
    hoveredIndex !== null && hoveredIndex >= 0 && hoveredIndex < buckets.length
      ? buckets[hoveredIndex]
      : null
  const hoveredPoint =
    hoveredIndex !== null && hoveredIndex >= 0 && hoveredIndex < points.length
      ? points[hoveredIndex]
      : null
  const previousHoveredBucket =
    hoveredIndex !== null && hoveredIndex > 0 && hoveredIndex - 1 < buckets.length
      ? buckets[hoveredIndex - 1]
      : null
  const hoveredMetricValue = hoveredBucket ? getUsageMetricValue(hoveredBucket, metric) : 0
  const previousMetricValue = previousHoveredBucket
    ? getUsageMetricValue(previousHoveredBucket, metric)
    : 0
  const hoveredDelta =
    previousHoveredBucket && hoveredBucket ? hoveredMetricValue - previousMetricValue : null

  const formatBucketTime = (bucket: UsageHistoryBucket): string => {
    const start = new Date(bucket.startAt)
    const end = new Date(bucket.endAt - 1)

    if (granularity === "hour") {
      const date = `${start.getFullYear()}/${`${start.getMonth() + 1}`.padStart(2, "0")}/${`${start.getDate()}`.padStart(2, "0")}`
      return `${date} ${`${start.getHours()}`.padStart(2, "0")}:00 - ${`${end.getHours()}`.padStart(2, "0")}:59`
    }

    if (granularity === "day") {
      return `${start.getFullYear()}/${`${start.getMonth() + 1}`.padStart(2, "0")}/${`${start.getDate()}`.padStart(2, "0")}`
    }

    return `${start.getFullYear()}/${`${start.getMonth() + 1}`.padStart(2, "0")}`
  }

  const tooltipWidth = 220
  // 数据点的视口坐标：svg 用 viewBox 渲染，需按实际渲染尺寸换算
  const hoveredAnchor = (() => {
    if (!hoveredPoint || !svgRef.current) return null
    const rect = svgRef.current.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return null
    const scaleX = rect.width / chartWidth
    const scaleY = rect.height / chartHeight
    return {
      x: rect.left + hoveredPoint.x * scaleX,
      y: rect.top + hoveredPoint.y * scaleY,
    }
  })()
  const hoveredAnchorX = hoveredAnchor?.x ?? null
  const hoveredAnchorY = hoveredAnchor?.y ?? null

  // 按实际渲染高度在视口内上下翻转并钳制，避免指标较多时数据卡在矮窗口被裁切
  useLayoutEffect(() => {
    if (
      hoveredAnchorX === null ||
      hoveredAnchorY === null ||
      !hoveredBucket ||
      !portalContainer ||
      !chartTooltipRef.current
    ) {
      setChartTooltipPosition(null)
      return
    }

    const viewportPadding = 8
    const gap = 10
    const cardRect = chartTooltipRef.current.getBoundingClientRect()
    const cardWidth = cardRect.width > 0 ? cardRect.width : tooltipWidth
    const cardHeight = cardRect.height

    const left = Math.max(
      viewportPadding,
      Math.min(hoveredAnchorX - cardWidth / 2, window.innerWidth - cardWidth - viewportPadding),
    )

    const spaceAbove = hoveredAnchorY - viewportPadding
    const spaceBelow = window.innerHeight - hoveredAnchorY - viewportPadding
    const preferAbove = hoveredAnchorY > window.innerHeight / 2
    const placeAbove = preferAbove
      ? spaceAbove >= cardHeight + gap || spaceAbove >= spaceBelow
      : spaceBelow < cardHeight + gap && spaceAbove > spaceBelow

    const rawTop = placeAbove ? hoveredAnchorY - cardHeight - gap : hoveredAnchorY + gap
    const top = Math.max(
      viewportPadding,
      Math.min(
        rawTop,
        Math.max(viewportPadding, window.innerHeight - cardHeight - viewportPadding),
      ),
    )

    setChartTooltipPosition((prev) =>
      prev && prev.top === top && prev.left === left ? prev : { top, left },
    )
  }, [
    hoveredAnchorX,
    hoveredAnchorY,
    hoveredBucket,
    hoveredIndex,
    metric,
    granularity,
    portalContainer,
  ])

  const chartColors = {
    grid: "var(--gh-border, #e5e7eb)",
    area: "var(--gh-user-query-bg, rgba(66, 133, 244, 0.08))",
    line: "var(--gh-primary, #4285f4)",
    guide: "var(--gh-border-active, #6366f1)",
    axis: "var(--gh-text-secondary, #6b7280)",
    text: "var(--gh-text, #374151)",
    cardBg: "var(--gh-card-bg, #ffffff)",
    secondaryBg: "var(--gh-bg-secondary, #f9fafb)",
    border: "var(--gh-border, #e5e7eb)",
    activeBorder: "var(--gh-border-active, #6366f1)",
    shadow: "var(--gh-shadow, 0 10px 30px rgba(0, 0, 0, 0.16))",
  }

  return (
    <div
      style={{
        marginTop: "14px",
        padding: "14px",
        borderRadius: "12px",
        border: `1px solid ${chartColors.border}`,
        background: chartColors.secondaryBg,
      }}>
      <div
        style={{ display: "flex", justifyContent: "space-between", gap: "12px", flexWrap: "wrap" }}>
        <div>
          <div style={{ fontSize: "14px", fontWeight: 600, color: "var(--gh-text, #374151)" }}>
            {t("usageMonitorChartTitle")}
          </div>
          <div
            style={{
              fontSize: "12px",
              color: "var(--gh-text-secondary, #6b7280)",
              marginTop: "4px",
            }}>
            {t("usageMonitorChartDesc")}
          </div>
          <div
            style={{
              marginTop: "8px",
              display: "inline-flex",
              alignItems: "center",
              gap: "8px",
              flexWrap: "wrap",
            }}>
            <span style={{ fontSize: "12px", color: "var(--gh-text-secondary, #6b7280)" }}>
              {t("usageMonitorChartSiteLabel")}
            </span>
            <div className="settings-usage-site-select">
              <SelectDropdown
                className="settings-select-dropdown"
                buttonClassName="settings-select"
                options={siteOptions.map((site) => ({ value: site.id, label: site.label }))}
                value={selectedSiteId}
                ariaLabel={t("usageMonitorChartSiteLabel")}
                onChange={setSelectedSiteId}
              />
            </div>
          </div>
        </div>
        <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "flex-start" }}>
          <div className="settings-segmented">
            {(
              [
                ["hour", t("usageMonitorChartHour")],
                ["day", t("usageMonitorChartDay")],
                ["month", t("usageMonitorChartMonth")],
              ] as Array<[UsageHistoryGranularity, string]>
            ).map(([value, label]) => (
              <button
                type="button"
                key={value}
                className="settings-segmented-item"
                aria-pressed={granularity === value}
                onClick={() => setGranularity(value)}>
                {label}
              </button>
            ))}
          </div>
          {/* 指标项较多，窄窗口下允许横向滚动而不是折行 */}
          <div style={{ maxWidth: "100%", overflowX: "auto", scrollbarWidth: "none" }}>
            <div className="settings-segmented">
              {(
                [
                  ["count", t("usageMonitorChartMetricCount")],
                  ["requestTokens", t("usageMonitorChartMetricRequest")],
                  ["roundTripTokens", t("usageMonitorChartMetricRoundTrip")],
                  ["loadedConversationTokens", t("usageMonitorChartMetricConversation")],
                  ["loadedOutputTokens", t("usageMonitorChartMetricOutput")],
                ] as Array<[UsageHistoryMetric, string]>
              ).map(([value, label]) => (
                <Tooltip
                  key={value}
                  content={t("usageMonitorRoundTripDesc")}
                  disabled={value !== "roundTripTokens"}>
                  <button
                    type="button"
                    className="settings-segmented-item"
                    aria-pressed={metric === value}
                    onClick={() => setMetric(value)}>
                    {label}
                  </button>
                </Tooltip>
              ))}
            </div>
          </div>
        </div>
      </div>

      <div
        style={{
          display: "flex",
          gap: "18px",
          marginTop: "12px",
          marginBottom: "8px",
          flexWrap: "wrap",
        }}>
        <div style={{ fontSize: "12px", color: "var(--gh-text-secondary, #6b7280)" }}>
          <span>{metricLabel}: </span>
          <strong style={{ color: "var(--gh-text, #374151)" }}>{latestValue}</strong>
        </div>
        <div style={{ fontSize: "12px", color: "var(--gh-text-secondary, #6b7280)" }}>
          <span>{t("usageMonitorChartCurrentSite")}: </span>
          <strong style={{ color: "var(--gh-text, #374151)" }}>{selectedSiteLabel}</strong>
        </div>
        <div style={{ fontSize: "12px", color: "var(--gh-text-secondary, #6b7280)" }}>
          <span>{t("usageMonitorChartMax")}: </span>
          <strong style={{ color: "var(--gh-text, #374151)" }}>{maxValue}</strong>
        </div>
      </div>

      <div
        ref={wrapRef}
        style={{
          position: "relative",
          marginTop: "4px",
        }}
        onPointerLeave={(event) => {
          if (event.pointerType !== "touch") setHoveredIndex(null)
        }}>
        <div
          ref={scrollRef}
          style={{
            position: "relative",
            borderRadius: "10px",
            overflowX: "auto",
            overflowY: "hidden",
            background: chartColors.cardBg,
            border: `1px solid ${chartColors.border}`,
            minHeight: "220px",
          }}>
          <div style={{ width: `${chartWidth}px`, minWidth: "100%", position: "relative" }}>
            <svg
              ref={svgRef}
              viewBox={`0 0 ${chartWidth} ${chartHeight}`}
              style={{ width: "100%", height: "220px", display: "block" }}>
              {[0, 0.25, 0.5, 0.75, 1].map((ratio) => {
                const y = padding.top + innerHeight - innerHeight * ratio
                return (
                  <line
                    key={ratio}
                    x1={padding.left}
                    x2={chartWidth - padding.right}
                    y1={y}
                    y2={y}
                    stroke={chartColors.grid}
                    strokeWidth="1"
                    opacity={0.6}
                  />
                )
              })}

              {areaPath && <path d={areaPath} fill={chartColors.area} />}
              {linePath && (
                <path
                  d={linePath}
                  fill="none"
                  stroke={chartColors.line}
                  strokeWidth="2.5"
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
              )}

              {points.map((point) => (
                <circle
                  key={`${point.label}-${point.x}`}
                  cx={point.x}
                  cy={point.y}
                  r="3"
                  fill={chartColors.line}
                />
              ))}

              {hoveredPoint && (
                <line
                  x1={hoveredPoint.x}
                  x2={hoveredPoint.x}
                  y1={padding.top}
                  y2={padding.top + innerHeight}
                  stroke={chartColors.guide}
                  strokeDasharray="4 4"
                  strokeWidth="1"
                  opacity={0.65}
                />
              )}

              {buckets.map((bucket, index) => {
                const point = points[index]
                const previous = points[index - 1]
                const next = points[index + 1]
                const xStart = previous ? (previous.x + point.x) / 2 : padding.left
                const xEnd = next ? (point.x + next.x) / 2 : chartWidth - padding.right

                return (
                  <rect
                    key={`${bucket.key}-hover`}
                    // 使用透明 hover 区域覆盖整个 bucket 宽度，提升折线图在稀疏点位上的悬浮命中率。
                    x={xStart}
                    y={padding.top}
                    width={Math.max(12, xEnd - xStart)}
                    height={innerHeight}
                    fill="transparent"
                    pointerEvents="all"
                    onPointerEnter={(event) => {
                      if (event.pointerType !== "touch") setHoveredIndex(index)
                    }}
                    onPointerMove={(event) => {
                      if (event.pointerType !== "touch") setHoveredIndex(index)
                    }}
                  />
                )
              })}

              {buckets.map((bucket, index) => {
                const shouldShow =
                  index === 0 || index === buckets.length - 1 || index % labelStep === 0
                if (!shouldShow) return null

                const x = padding.left + stepX * index
                return (
                  <text
                    key={bucket.key}
                    x={x}
                    y={chartHeight - 10}
                    textAnchor="middle"
                    fill={chartColors.axis}
                    fontSize="11">
                    {bucket.label}
                  </text>
                )
              })}
            </svg>
          </div>

          {!loading && buckets.every((bucket) => getUsageMetricValue(bucket, metric) === 0) && (
            <div
              style={{
                position: "absolute",
                inset: 0,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                color: chartColors.axis,
                fontSize: "13px",
              }}>
              {t("usageMonitorChartEmpty")}
            </div>
          )}
        </div>

        {/* tooltip 用 portal + fixed 渲染到文档流外，避免撑开设置弹窗的滚动区域 */}
        {hoveredBucket &&
          hoveredAnchor &&
          portalContainer &&
          createPortal(
            <div
              ref={chartTooltipRef}
              data-ophel-portal="true"
              style={{
                position: "fixed",
                left: `${chartTooltipPosition?.left ?? 0}px`,
                top: `${chartTooltipPosition?.top ?? 0}px`,
                width: `${tooltipWidth}px`,
                borderRadius: "10px",
                padding: "10px 12px",
                background: chartColors.cardBg,
                color: chartColors.text,
                border: `1px solid ${chartColors.activeBorder}`,
                boxShadow: chartColors.shadow,
                pointerEvents: "none",
                visibility: chartTooltipPosition ? "visible" : "hidden",
                fontVariantNumeric: "tabular-nums",
                // 与共享 Tooltip 一致，用最大层级逃出设置弹窗的堆叠上下文
                zIndex: 2147483647,
              }}>
              <div style={{ fontSize: "12px", fontWeight: 700, marginBottom: "8px" }}>
                {formatBucketTime(hoveredBucket)}
              </div>
              {/* 差值为 0 时不展示，避免零数据下满屏 "+0 较上一时段" */}
              {hoveredDelta !== null && hoveredDelta !== 0 && (
                <div
                  style={{
                    fontSize: "11px",
                    marginBottom: "8px",
                    color: "var(--gh-text-secondary, #6b7280)",
                  }}>
                  {metricLabel}: {hoveredMetricValue}
                  {" · "}
                  {hoveredDelta >= 0 ? "+" : ""}
                  {hoveredDelta} {t("usageMonitorChartDelta")}
                </div>
              )}
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "1fr auto",
                  gap: "6px 10px",
                  fontSize: "12px",
                }}>
                {/* 零值指标不展示，避免 9 行全零的信息噪音；全零时只保留次数行 */}
                {(() => {
                  const rows: Array<[string, number]> = [
                    [t("usageMonitorChartMetricCount"), hoveredBucket.count],
                    [t("usageMonitorChartMetricRequest"), hoveredBucket.requestTokens],
                    [t("usageMonitorChartMetricRoundTrip"), hoveredBucket.roundTripTokens],
                    [
                      t("usageMonitorChartMetricConversation"),
                      hoveredBucket.loadedConversationTokens,
                    ],
                    [t("usageMonitorChartMetricOutput"), hoveredBucket.loadedOutputTokens],
                    [
                      t("usageMonitorChartMaxConversation"),
                      hoveredBucket.maxLoadedConversationTokens,
                    ],
                    [t("usageMonitorChartMaxRequest"), hoveredBucket.maxRequestTokens],
                    [t("usageMonitorChartMaxRoundTrip"), hoveredBucket.maxRoundTripTokens],
                    [t("usageMonitorChartMaxOutput"), hoveredBucket.maxLoadedOutputTokens],
                  ]
                  const nonZeroRows = rows.filter(([, value]) => value > 0)
                  return (nonZeroRows.length > 0 ? nonZeroRows : [rows[0]]).map(
                    ([label, value]) => (
                      <React.Fragment key={label}>
                        <span style={{ color: chartColors.axis }}>{label}</span>
                        <strong style={{ textAlign: "right" }}>{value}</strong>
                      </React.Fragment>
                    ),
                  )
                })()}
              </div>
            </div>,
            portalContainer,
          )}
      </div>
    </div>
  )
}

const FeaturesPage: React.FC<FeaturesPageProps> = ({ siteId, initialTab }) => {
  const tabs = [
    { id: FEATURES_TAB_IDS.OUTLINE, label: t("tabOutline") },
    { id: FEATURES_TAB_IDS.CONVERSATIONS, label: t("tabConversations") },
    { id: FEATURES_TAB_IDS.PROMPTS, label: t("tabPrompts") },
    { id: FEATURES_TAB_IDS.TAB_SETTINGS, label: t("tabSettingsTab") },
    { id: FEATURES_TAB_IDS.REMINDER, label: t("reminderTab") },
    { id: FEATURES_TAB_IDS.GLOBAL_SEARCH, label: t("navGlobalSearch") },
    { id: FEATURES_TAB_IDS.CONTENT, label: t("navContent") },
    { id: FEATURES_TAB_IDS.READING_HISTORY, label: t("readingHistoryTitle") },
  ]

  const [activeTab, setActiveTab] = useState<string>(initialTab || tabs[0].id)
  const [isPreviewPlaying, setIsPreviewPlaying] = useState(false)
  const previewAudioRef = React.useRef<HTMLAudioElement | null>(null)
  const { settings, updateDeepSetting, updateNestedSetting } = useSettingsStore()

  // 全局搜索 tab：当前键位展示与快捷键跳转
  const globalSearchEnabled =
    settings?.globalSearch?.enabled ?? DEFAULT_SETTINGS.globalSearch.enabled
  const doubleShiftToSearch =
    settings?.globalSearch?.doubleShift ?? DEFAULT_SETTINGS.globalSearch.doubleShift
  const enableFuzzySearch = settings?.globalSearch?.enableFuzzySearch ?? false
  const promptEnterBehavior = settings?.globalSearch?.promptEnterBehavior || "smart"
  const userGlobalSearchBinding =
    settings?.shortcuts?.keybindings?.[SHORTCUT_ACTIONS.OPEN_GLOBAL_SEARCH]
  const globalSearchBinding =
    userGlobalSearchBinding === null
      ? null
      : userGlobalSearchBinding || DEFAULT_KEYBINDINGS[SHORTCUT_ACTIONS.OPEN_GLOBAL_SEARCH]
  const isMacLike = isMacOS()
  const globalSearchShortcutParts = useMemo(
    () => (globalSearchBinding ? getShortcutParts(globalSearchBinding, isMacLike) : []),
    [globalSearchBinding, isMacLike],
  )

  // 描述里内嵌当前实际生效的快捷键，键位被改绑后文案不会过期；
  // 用户已移除绑定时没有按键可交还，退回到不提快捷键的版本
  const globalSearchEnabledDesc = useMemo<React.ReactNode>(() => {
    if (globalSearchShortcutParts.length === 0) {
      return t("globalSearchEnabledDescNoShortcut")
    }

    const [before, after = ""] = t("globalSearchEnabledDesc").split("{shortcut}")
    return (
      <>
        {before}
        {globalSearchShortcutParts.map((part, index) => (
          <React.Fragment key={index}>
            {index > 0 && !isMacLike && <span className="settings-kbd-separator">+</span>}
            <kbd className="settings-kbd">{part}</kbd>
          </React.Fragment>
        ))}
        {after}
      </>
    )
  }, [globalSearchShortcutParts, isMacLike])

  const handleNavigateToGlobalSearchShortcut = () => {
    window.dispatchEvent(
      new CustomEvent("ophel:navigateSettingsPage", {
        detail: {
          page: NAV_IDS.SHORTCUTS,
          settingId: `shortcut-binding-${SHORTCUT_ACTIONS.OPEN_GLOBAL_SEARCH}`,
        },
      }),
    )
  }

  const clearPreviewAudioHandlers = useCallback(() => {
    if (!previewAudioRef.current) return

    previewAudioRef.current.onended = null
    previewAudioRef.current.onerror = null
  }, [])

  const stopNotificationSoundPreview = useCallback(() => {
    const audio = previewAudioRef.current
    if (!audio) {
      setIsPreviewPlaying(false)
      return
    }

    clearPreviewAudioHandlers()
    audio.pause()
    audio.currentTime = 0
    setIsPreviewPlaying(false)
  }, [clearPreviewAudioHandlers])

  useEffect(() => {
    if (initialTab) {
      setActiveTab(initialTab)
    }
  }, [initialTab])

  useEffect(() => {
    return () => {
      stopNotificationSoundPreview()
    }
  }, [stopNotificationSoundPreview])

  useEffect(() => {
    if (activeTab !== FEATURES_TAB_IDS.REMINDER) {
      stopNotificationSoundPreview()
    }
  }, [activeTab, stopNotificationSoundPreview])

  useEffect(() => {
    if (!settings?.tab?.showNotification || !settings.tab.notificationSound) {
      stopNotificationSoundPreview()
    }
  }, [
    settings?.tab?.notificationSound,
    settings?.tab?.showNotification,
    stopNotificationSoundPreview,
  ])

  useEffect(() => {
    const previewAudio = previewAudioRef.current
    if (!previewAudio || !isPreviewPlaying) return

    const volume = settings?.tab?.notificationVolume ?? 0.5
    previewAudio.volume = Math.max(0.1, Math.min(1.0, volume))
  }, [isPreviewPlaying, settings?.tab?.notificationVolume])

  if (!settings) return null

  const prerequisiteToastTemplate = t("enablePrerequisiteToast")
  const showPrerequisiteToast = (label: string) =>
    showToastThrottled(prerequisiteToastTemplate.replace("{setting}", label), 2000, {}, 1500, label)
  const autoRenameLabel = t("autoRenameTabLabel")
  const supportsSystemNotifications = platform.hasCapability("notifications")
  const supportsWindowFocus = platform.hasCapability("windowFocus")
  const showNotificationLabel = t(
    supportsSystemNotifications ? "showNotificationLabel" : "completionReminderLabel",
  )
  const showStatusLabel = t("showStatusLabel")
  const privacyModeLabel = t("privacyModeLabel")
  const readingHistoryLabel = t("readingHistoryPersistenceLabel")
  const formulaCopyLabel = t("formulaCopyLabel")
  const exportPackaging =
    settings.export?.packaging === "zip" || settings.export?.packaging === "markdown"
      ? settings.export.packaging
      : "markdown"
  const exportPackagingOptions = [
    { value: "markdown", label: t("exportPackagingMarkdown") },
    { value: "zip", label: t("exportPackagingZip") },
  ]
  const defaultExportFormat = settings.export?.defaultExportFormat ?? "markdown"
  const defaultExportFormatOptions = [
    { value: "markdown", label: t("exportToMarkdown") },
    { value: "json", label: t("exportToJSON") },
    { value: "txt", label: t("exportToTXT") },
    { value: "html", label: t("exportToHTML") },
    { value: "image", label: t("exportToImage") },
  ]
  const exportStyle = settings.export?.exportStyle === "clean" ? "clean" : "standard"
  const exportStyleOptions = [
    { value: "standard", label: t("exportStyleStandard") },
    { value: "clean", label: t("exportStyleClean") },
  ]
  const formulaCopyFormat = settings.content?.formulaCopyFormat === "mathml" ? "mathml" : "latex"
  const formulaCopyFormatOptions = [
    { value: "latex", label: t("formulaCopyFormatLatex") },
    { value: "mathml", label: t("formulaCopyFormatMathml") },
  ]
  const showFormulaDelimiterPrerequisiteToast = () => {
    if (!settings.content?.formulaCopy) {
      showPrerequisiteToast(formulaCopyLabel)
      return
    }

    showToastThrottled(
      t("formulaDelimiterLatexOnlyToast"),
      2000,
      {},
      1500,
      "formula-delimiter-latex-only",
    )
  }
  const hasMultipleNotificationSoundPresets = NOTIFICATION_SOUND_PRESETS.length > 1
  const formatSecondsOptionLabel = (value: number) => t("secondsValueLabel", { val: String(value) })
  const formatRepeatCountOptionLabel = (value: number) => `${value}x`
  // 数值类设置的下拉选项：SelectDropdown 的值是字符串，提交时再转回数字
  const toNumberOptions = (values: readonly number[], formatLabel: (value: number) => string) =>
    values.map((value) => ({ value: String(value), label: formatLabel(value) }))
  const bookmarkModeOptions = [
    { value: "always", label: t("inlineBookmarkModeAlways") },
    { value: "hover", label: t("inlineBookmarkModeHover") },
    { value: "hidden", label: t("inlineBookmarkModeHidden") },
  ]
  const previewSoundButtonLabel = t("notificationSoundPreviewButtonLabel")
  const playNotificationSoundPreview = (presetId?: string) => {
    const targetPresetId =
      presetId || settings.tab?.notificationSoundPreset || NOTIFICATION_SOUND_PRESETS[0].id
    const sourceUrl = platform.getNotificationSoundUrl(targetPresetId)

    if (!sourceUrl) {
      showToast(t("notificationSoundPreviewFailed"), 2000)
      return
    }

    stopNotificationSoundPreview()

    let previewAudio = previewAudioRef.current
    if (!previewAudio) {
      previewAudio = new Audio()
      previewAudioRef.current = previewAudio
    }

    const volume = settings.tab?.notificationVolume ?? 0.5
    previewAudio.volume = Math.max(0.1, Math.min(1.0, volume))
    previewAudio.src = sourceUrl
    previewAudio.currentTime = 0
    previewAudio.onended = () => {
      clearPreviewAudioHandlers()
      setIsPreviewPlaying(false)
    }
    previewAudio.onerror = () => {
      clearPreviewAudioHandlers()
      setIsPreviewPlaying(false)
      showToast(t("notificationSoundPreviewFailed"), 2000)
    }

    setIsPreviewPlaying(true)
    previewAudio.play().catch(() => {
      clearPreviewAudioHandlers()
      setIsPreviewPlaying(false)
      showToast(t("notificationSoundPreviewFailed"), 2000)
    })
  }
  const notificationSettingsCard = (
    <SettingCard title={t("notificationSettings")} settingId="notification-settings-card">
      <ToggleRow
        label={showNotificationLabel}
        description={t(
          supportsSystemNotifications ? "showNotificationDesc" : "completionReminderSoundOnlyDesc",
        )}
        settingId="tab-show-notification"
        checked={settings.tab?.showNotification ?? false}
        onChange={async () => {
          const checked = settings.tab?.showNotification
          if (!checked) {
            // 油猴无需扩展授权；不支持系统通知的目标仍可启用声音提醒。
            if (!supportsSystemNotifications || !platform.hasCapability("permissions")) {
              updateNestedSetting("tab", "showNotification", true)
              return
            }
            // Options 页面可直接调用 chrome.permissions API（无需先 contains，避免 await 导致 user gesture 丢失）
            if (typeof chrome.permissions !== "undefined") {
              const granted = await chrome.permissions.request({
                permissions: ["notifications"],
              })
              if (granted) {
                updateNestedSetting("tab", "showNotification", true)
              }
            } else {
              // Content Script fallback：通过 background 打开权限请求弹窗
              const response = await sendToBackground({
                type: MSG_CHECK_PERMISSIONS,
                permissions: ["notifications"],
              })
              if (response.success && response.hasPermission) {
                updateNestedSetting("tab", "showNotification", true)
              } else {
                await sendToBackground({
                  type: MSG_REQUEST_PERMISSIONS,
                  permType: "notifications",
                })
                showToast(t("permissionRequestToast"), 3000)
              }
            }
          } else {
            updateNestedSetting("tab", "showNotification", false)
          }
        }}
      />

      <ToggleRow
        label={t("notificationSoundLabel")}
        description={t("notificationSoundDesc")}
        settingId="tab-notification-sound"
        checked={settings.tab?.notificationSound ?? false}
        disabled={!settings.tab?.showNotification}
        onDisabledClick={() => showPrerequisiteToast(showNotificationLabel)}
        onChange={() =>
          updateNestedSetting("tab", "notificationSound", !settings.tab?.notificationSound)
        }
      />

      {hasMultipleNotificationSoundPresets && (
        <SettingRow
          label={t("notificationSoundPresetLabel")}
          settingId="tab-notification-sound-preset"
          disabled={!settings.tab?.showNotification || !settings.tab?.notificationSound}
          onDisabledClick={() => showPrerequisiteToast(showNotificationLabel)}>
          <div className="settings-inline-controls">
            <SelectDropdown
              className="settings-select-dropdown"
              buttonClassName="settings-select"
              options={NOTIFICATION_SOUND_PRESETS.map((preset) => ({
                value: preset.id,
                label: t(preset.labelKey),
              }))}
              value={settings.tab?.notificationSoundPreset || NOTIFICATION_SOUND_PRESETS[0].id}
              ariaLabel={t("notificationSoundPresetLabel")}
              disabled={!settings.tab?.showNotification || !settings.tab?.notificationSound}
              onChange={(nextPresetId) => {
                updateNestedSetting("tab", "notificationSoundPreset", nextPresetId)
                playNotificationSoundPreview(nextPresetId)
              }}
            />
            <Button
              type="button"
              variant={isPreviewPlaying ? "primary" : "secondary"}
              size="sm"
              onClick={() => playNotificationSoundPreview()}
              disabled={!settings.tab?.showNotification || !settings.tab?.notificationSound}
              style={{ minWidth: "56px", flexShrink: 0 }}>
              {previewSoundButtonLabel}
            </Button>
          </div>
        </SettingRow>
      )}

      <SettingRow
        label={t("notificationVolumeLabel")}
        settingId="tab-notification-volume"
        disabled={!settings.tab?.showNotification || !settings.tab?.notificationSound}
        onDisabledClick={() => showPrerequisiteToast(showNotificationLabel)}>
        <Slider
          value={settings.tab?.notificationVolume || 0.5}
          onChange={(value) => updateNestedSetting("tab", "notificationVolume", value)}
          min={0.1}
          max={1}
          step={0.1}
          defaultValue={0.5}
          disabled={!settings.tab?.showNotification || !settings.tab?.notificationSound}
          formatValue={(value) => `${Math.round(value * 100)}%`}
          ariaLabel={t("notificationVolumeLabel")}
        />
      </SettingRow>

      <SettingCardAdvanced>
        <SettingRow
          label={t("notificationRepeatCountLabel")}
          settingId="tab-notification-repeat-count"
          disabled={!settings.tab?.showNotification || !settings.tab?.notificationSound}
          onDisabledClick={() => showPrerequisiteToast(showNotificationLabel)}>
          <SelectDropdown
            className="settings-select-dropdown"
            buttonClassName="settings-select"
            options={toNumberOptions([1, 2, 3, 5], formatRepeatCountOptionLabel)}
            value={String(settings.tab?.notificationRepeatCount ?? 1)}
            ariaLabel={t("notificationRepeatCountLabel")}
            disabled={!settings.tab?.showNotification || !settings.tab?.notificationSound}
            onChange={(value) =>
              updateNestedSetting("tab", "notificationRepeatCount", Number(value))
            }
          />
        </SettingRow>

        <SettingRow
          label={t("notificationRepeatIntervalLabel")}
          settingId="tab-notification-repeat-interval"
          disabled={!settings.tab?.showNotification || !settings.tab?.notificationSound}
          onDisabledClick={() => showPrerequisiteToast(showNotificationLabel)}>
          <SelectDropdown
            className="settings-select-dropdown"
            buttonClassName="settings-select"
            options={toNumberOptions([1, 2, 3, 5, 10], formatSecondsOptionLabel)}
            value={String(settings.tab?.notificationRepeatInterval ?? 3)}
            ariaLabel={t("notificationRepeatIntervalLabel")}
            disabled={!settings.tab?.showNotification || !settings.tab?.notificationSound}
            onChange={(value) =>
              updateNestedSetting("tab", "notificationRepeatInterval", Number(value))
            }
          />
        </SettingRow>

        <ToggleRow
          label={t("notifyWhenFocusedLabel")}
          description={t("notifyWhenFocusedDesc")}
          settingId="tab-notify-when-focused"
          checked={settings.tab?.notifyWhenFocused ?? false}
          disabled={!settings.tab?.showNotification}
          onDisabledClick={() => showPrerequisiteToast(showNotificationLabel)}
          onChange={() =>
            updateNestedSetting("tab", "notifyWhenFocused", !settings.tab?.notifyWhenFocused)
          }
        />

        <ToggleRow
          label={t("autoFocusLabel")}
          description={t(supportsWindowFocus ? "autoFocusDesc" : "autoFocusUnsupportedDesc")}
          settingId="tab-auto-focus"
          checked={supportsWindowFocus && (settings.tab?.autoFocus ?? false)}
          disabled={!supportsWindowFocus}
          onChange={() => updateNestedSetting("tab", "autoFocus", !settings.tab?.autoFocus)}
        />
      </SettingCardAdvanced>
    </SettingCard>
  )
  const usageMonitorCard = (
    <SettingCard title={t("usageMonitorSettingsTitle")} settingId="usage-monitor-card">
      <ToggleRow
        label={t("usageMonitorEnabledLabel")}
        description={t("usageMonitorEnabledDesc")}
        settingId="usage-monitor-enabled"
        checked={settings.usageMonitor?.enabled ?? false}
        onChange={() =>
          updateNestedSetting("usageMonitor", "enabled", !(settings.usageMonitor?.enabled ?? false))
        }
      />

      <SettingRow
        label={t("usageMonitorDailyLimitLabel")}
        description={t("usageMonitorDailyLimitDesc")}
        settingId="usage-monitor-daily-limit"
        disabled={!(settings.usageMonitor?.enabled ?? false)}
        onDisabledClick={() => showPrerequisiteToast(t("usageMonitorEnabledLabel"))}>
        <NumberInput
          value={settings.usageMonitor?.dailyLimit ?? 100}
          onChange={(val) => updateNestedSetting("usageMonitor", "dailyLimit", val)}
          min={1}
          max={9999}
          defaultValue={100}
          disabled={!(settings.usageMonitor?.enabled ?? false)}
          style={{ width: "96px" }}
        />
      </SettingRow>

      <ToggleRow
        label={
          <span className="settings-row-label-with-badge">
            <span>{t("usageMonitorAutoResetLabel")}</span>
            <span className="settings-beta-badge">{t("betaBadge")}</span>
          </span>
        }
        ariaLabel={t("usageMonitorAutoResetLabel")}
        description={t("usageMonitorAutoResetDesc")}
        settingId="usage-monitor-auto-reset"
        checked={settings.usageMonitor?.autoResetEnabled ?? false}
        disabled={!(settings.usageMonitor?.enabled ?? false)}
        onDisabledClick={() => showPrerequisiteToast(t("usageMonitorEnabledLabel"))}
        onChange={() =>
          updateNestedSetting(
            "usageMonitor",
            "autoResetEnabled",
            !(settings.usageMonitor?.autoResetEnabled ?? false),
          )
        }
      />

      <UsageHistoryChart siteId={siteId} />
    </SettingCard>
  )

  return (
    <div>
      <PageTitle title={t("navFeatures")} Icon={FeaturesIcon} />

      <TabGroup tabs={tabs} activeTab={activeTab} onTabChange={setActiveTab} />

      {/* ========== 标签页 Tab ========== */}
      {activeTab === FEATURES_TAB_IDS.TAB_SETTINGS && (
        <>
          {/* 标签页行为卡片 */}
          <SettingCard title={t("tabBehaviorTitle")} settingId="tab-behavior-card">
            <ToggleRow
              label={t("openNewTabLabel")}
              description={t("openNewTabDesc")}
              settingId="tab-open-new"
              checked={settings.tab?.openInNewTab ?? true}
              onChange={() =>
                updateNestedSetting("tab", "openInNewTab", !settings.tab?.openInNewTab)
              }
            />

            <ToggleRow
              label={t("autoRenameTabLabel")}
              description={t("autoRenameTabDesc")}
              settingId="tab-auto-rename"
              checked={settings.tab?.autoRename ?? false}
              onChange={() => updateNestedSetting("tab", "autoRename", !settings.tab?.autoRename)}
            />

            <ToggleRow
              label={t("showStatusLabel")}
              description={t("showStatusDesc")}
              settingId="tab-show-status"
              checked={settings.tab?.showStatus ?? true}
              onChange={() => updateNestedSetting("tab", "showStatus", !settings.tab?.showStatus)}
            />

            <SettingCardAdvanced>
              <SettingRow
                label={t("renameIntervalLabel")}
                settingId="tab-rename-interval"
                disabled={!settings.tab?.autoRename}
                onDisabledClick={() => showPrerequisiteToast(autoRenameLabel)}>
                <SelectDropdown
                  className="settings-select-dropdown"
                  buttonClassName="settings-select"
                  options={toNumberOptions([1, 3, 5, 10, 30, 60], formatSecondsOptionLabel)}
                  value={String(settings.tab?.renameInterval || 3)}
                  ariaLabel={t("renameIntervalLabel")}
                  disabled={!settings.tab?.autoRename}
                  onChange={(value) => updateNestedSetting("tab", "renameInterval", Number(value))}
                />
              </SettingRow>

              <SettingRow
                label={t("titleFormatLabel")}
                description={t("titleFormatDesc")}
                settingId="tab-title-format"
                disabled={!settings.tab?.autoRename}
                onDisabledClick={() => showPrerequisiteToast(autoRenameLabel)}>
                <PlaceholderInput
                  value={settings.tab?.titleFormat ?? "{status}{title}"}
                  onChange={(val) => updateNestedSetting("tab", "titleFormat", val)}
                  placeholders={["{status}", "{title}", "{model}"]}
                  placeholder="{status}{title}"
                  disabled={!settings.tab?.autoRename}
                  style={{ width: "260px" }}
                />
              </SettingRow>

              <ToggleRow
                label={t("hideStatusWhenReadLabel")}
                description={t("hideStatusWhenReadDesc")}
                settingId="tab-hide-status-when-read"
                disabled={!settings.tab?.showStatus}
                onDisabledClick={() => showPrerequisiteToast(showStatusLabel)}
                checked={settings.tab?.hideStatusWhenRead ?? false}
                onChange={() =>
                  updateNestedSetting(
                    "tab",
                    "hideStatusWhenRead",
                    !settings.tab?.hideStatusWhenRead,
                  )
                }
              />
            </SettingCardAdvanced>
          </SettingCard>

          {/* 隐私模式卡片 */}
          <SettingCard title={t("privacyModeTitle")} settingId="tab-privacy-card">
            <ToggleRow
              label={t("privacyModeLabel")}
              description={t("privacyModeDesc")}
              settingId="tab-privacy-mode"
              checked={settings.tab?.privacyMode ?? false}
              onChange={() => updateNestedSetting("tab", "privacyMode", !settings.tab?.privacyMode)}
            />

            <SettingRow
              label={t("privacyTitleLabel")}
              settingId="tab-privacy-title"
              disabled={!settings.tab?.privacyMode}
              onDisabledClick={() => showPrerequisiteToast(privacyModeLabel)}>
              <input
                type="text"
                className="settings-input"
                value={settings.tab?.privacyTitle || "Google"}
                onChange={(e) => updateNestedSetting("tab", "privacyTitle", e.target.value)}
                placeholder="Google"
                disabled={!settings.tab?.privacyMode}
                style={{ width: "180px" }}
              />
            </SettingRow>
          </SettingCard>
        </>
      )}

      {/* ========== 提醒 Tab ========== */}
      {activeTab === FEATURES_TAB_IDS.REMINDER && (
        <>
          {notificationSettingsCard}
          {usageMonitorCard}
        </>
      )}

      {/* ========== 大纲 Tab ========== */}
      {activeTab === FEATURES_TAB_IDS.OUTLINE && (
        <>
          <SettingCard title={t("outlineSettings")} settingId="outline-settings-card">
            <SettingRow
              label={t("outlineFollowModeLabel")}
              description={
                settings.features?.outline?.followMode === "current"
                  ? t("outlineFollowCurrentDesc")
                  : settings.features?.outline?.followMode === "latest"
                    ? t("outlineFollowLatestDesc")
                    : t("outlineFollowManualDesc")
              }
              settingId="outline-follow-mode">
              <SelectDropdown
                className="settings-select-dropdown"
                buttonClassName="settings-select"
                options={[
                  { value: "current", label: t("outlineFollowCurrent") },
                  { value: "latest", label: t("outlineFollowLatest") },
                  { value: "manual", label: t("outlineFollowManual") },
                ]}
                value={settings.features?.outline?.followMode || "current"}
                ariaLabel={t("outlineFollowModeLabel")}
                onChange={(value) =>
                  updateDeepSetting(
                    "features",
                    "outline",
                    "followMode",
                    value as "current" | "latest" | "manual",
                  )
                }
              />
            </SettingRow>

            <SettingCardAdvanced>
              <ToggleRow
                label={t("outlineAutoUpdateLabel")}
                description={t("outlineAutoUpdateDesc")}
                settingId="outline-auto-update"
                checked={settings.features?.outline?.autoUpdate ?? true}
                onChange={() =>
                  updateDeepSetting(
                    "features",
                    "outline",
                    "autoUpdate",
                    !settings.features?.outline?.autoUpdate,
                  )
                }
              />

              <SettingRow
                label={t("outlineUpdateIntervalLabel")}
                settingId="outline-update-interval">
                <NumberInput
                  value={settings.features?.outline?.updateInterval ?? 2}
                  onChange={(val) =>
                    updateDeepSetting("features", "outline", "updateInterval", val)
                  }
                  min={1}
                  max={60}
                  defaultValue={2}
                  style={{ width: "80px" }}
                />
              </SettingRow>

              <ToggleRow
                label={t("outlineShowWordCountLabel")}
                description={t("outlineShowWordCountDesc")}
                settingId="outline-show-word-count"
                checked={settings.features?.outline?.showWordCount ?? false}
                onChange={() =>
                  updateDeepSetting(
                    "features",
                    "outline",
                    "showWordCount",
                    !settings.features?.outline?.showWordCount,
                  )
                }
              />
            </SettingCardAdvanced>
          </SettingCard>

          {/* 收藏图标设置卡片 */}
          <SettingCard title={t("bookmarkSettings")} settingId="bookmark-settings-card">
            <SettingRow
              label={t("inlineBookmarkModeLabel")}
              description={t("inlineBookmarkModeDesc")}
              settingId="outline-inline-bookmark-mode">
              <SelectDropdown
                className="settings-select-dropdown"
                buttonClassName="settings-select"
                options={bookmarkModeOptions}
                value={settings.features?.outline?.inlineBookmarkMode || "always"}
                ariaLabel={t("inlineBookmarkModeLabel")}
                onChange={(value) =>
                  updateDeepSetting(
                    "features",
                    "outline",
                    "inlineBookmarkMode",
                    value as "always" | "hover" | "hidden",
                  )
                }
              />
            </SettingRow>

            <SettingRow
              label={t("panelBookmarkModeLabel")}
              description={t("panelBookmarkModeDesc")}
              settingId="outline-panel-bookmark-mode">
              <SelectDropdown
                className="settings-select-dropdown"
                buttonClassName="settings-select"
                options={bookmarkModeOptions}
                value={settings.features?.outline?.panelBookmarkMode || "always"}
                ariaLabel={t("panelBookmarkModeLabel")}
                onChange={(value) =>
                  updateDeepSetting(
                    "features",
                    "outline",
                    "panelBookmarkMode",
                    value as "always" | "hover" | "hidden",
                  )
                }
              />
            </SettingRow>
          </SettingCard>

          {/* 滚动设置卡片 */}
          <SettingCard title={t("scrollSettings")} settingId="scroll-settings-card">
            <ToggleRow
              label={t("preventAutoScrollLabel")}
              description={t("preventAutoScrollDesc")}
              settingId="outline-prevent-auto-scroll"
              checked={settings.panel?.preventAutoScroll ?? false}
              onChange={() =>
                updateNestedSetting(
                  "panel",
                  "preventAutoScroll",
                  !settings.panel?.preventAutoScroll,
                )
              }
            />
          </SettingCard>
        </>
      )}

      {/* ========== 对话 Tab ========== */}
      {activeTab === FEATURES_TAB_IDS.CONVERSATIONS && (
        <>
          {/* 导出设置卡片 */}
          <SettingCard title={t("exportSettings")} settingId="export-settings-card">
            <ToggleRow
              label={t("exportShowDialogLabel")}
              description={t("exportShowDialogDesc")}
              settingId="export-show-dialog"
              checked={settings.export?.exportShowDialog ?? true}
              onChange={() =>
                updateNestedSetting(
                  "export",
                  "exportShowDialog",
                  !(settings.export?.exportShowDialog ?? true),
                )
              }
            />

            <SettingRow
              label={t("exportDefaultFormatLabel")}
              description={t("exportDefaultFormatDesc")}
              settingId="export-default-format">
              <SelectDropdown
                className="settings-select-dropdown"
                buttonClassName="settings-select"
                options={defaultExportFormatOptions}
                value={defaultExportFormat}
                ariaLabel={t("exportDefaultFormatLabel")}
                onChange={(value) =>
                  updateNestedSetting("export", "defaultExportFormat", value as ExportFormatSetting)
                }
              />
            </SettingRow>

            <SettingRow
              label={t("exportPackagingLabel")}
              description={t("exportPackagingDesc")}
              settingId="export-packaging">
              <SelectDropdown
                className="settings-select-dropdown"
                buttonClassName="settings-select"
                options={exportPackagingOptions}
                value={exportPackaging}
                ariaLabel={t("exportPackagingLabel")}
                onChange={(value) =>
                  updateNestedSetting("export", "packaging", value as ExportPackaging)
                }
              />
            </SettingRow>

            <ToggleRow
              label={t("exportIncludeThoughtsLabel")}
              description={t("exportIncludeThoughtsDesc")}
              settingId="export-include-thoughts"
              checked={settings.export?.includeThoughts ?? true}
              onChange={() =>
                updateNestedSetting(
                  "export",
                  "includeThoughts",
                  !(settings.export?.includeThoughts ?? true),
                )
              }
            />

            <SettingCardAdvanced>
              <ToggleRow
                label={t("exportShowIndexLabel")}
                description={t("exportShowIndexDesc")}
                settingId="export-show-index"
                checked={settings.export?.exportShowIndex ?? false}
                onChange={() =>
                  updateNestedSetting(
                    "export",
                    "exportShowIndex",
                    !(settings.export?.exportShowIndex ?? false),
                  )
                }
              />

              <ToggleRow
                label={t("exportFilenameTimestamp")}
                settingId="export-filename-timestamp"
                checked={settings.export?.exportFilenameTimestamp ?? false}
                onChange={() =>
                  updateNestedSetting(
                    "export",
                    "exportFilenameTimestamp",
                    !settings.export?.exportFilenameTimestamp,
                  )
                }
              />

              <SettingRow
                label={t("exportMarkdownDividerLabel")}
                description={t("exportMarkdownDividerDesc")}
                settingId="export-markdown-divider">
                <LazyInput
                  className="settings-input"
                  value={settings.export?.exportMarkdownDivider ?? "---"}
                  onChange={(val) => updateNestedSetting("export", "exportMarkdownDivider", val)}
                  placeholder="---"
                  style={{ width: "180px" }}
                />
              </SettingRow>

              <SettingRow
                label={t("exportCustomUserName")}
                description={t("exportCustomUserNameDesc")}
                settingId="export-custom-user-name">
                <LazyInput
                  className="settings-input"
                  value={settings.export?.customUserName || ""}
                  onChange={(val) => updateNestedSetting("export", "customUserName", val)}
                  placeholder="User"
                  style={{ width: "180px" }}
                />
              </SettingRow>

              <SettingRow
                label={t("exportCustomModelName")}
                description={t("exportCustomModelNameDesc")}
                settingId="export-custom-model-name">
                <LazyInput
                  className="settings-input"
                  value={settings.export?.customModelName || ""}
                  onChange={(val) => updateNestedSetting("export", "customModelName", val)}
                  placeholder="Site Name"
                  style={{ width: "180px" }}
                />
              </SettingRow>

              <SettingRow
                label={t("exportStyleLabel")}
                description={t("exportStyleDesc")}
                settingId="export-style">
                <SelectDropdown
                  className="settings-select-dropdown"
                  buttonClassName="settings-select"
                  options={exportStyleOptions}
                  value={exportStyle}
                  ariaLabel={t("exportStyleLabel")}
                  onChange={(value) =>
                    updateNestedSetting("export", "exportStyle", value as ExportStyle)
                  }
                />
              </SettingRow>
            </SettingCardAdvanced>
          </SettingCard>

          <SettingCard
            title={t("conversationsSettingsTitle")}
            settingId="conversations-settings-card">
            <ToggleRow
              label={t("folderRainbowLabel")}
              description={t("folderRainbowDesc")}
              settingId="conversation-folder-rainbow"
              checked={settings.features?.conversations?.folderRainbow ?? true}
              onChange={() =>
                updateDeepSetting(
                  "features",
                  "conversations",
                  "folderRainbow",
                  !settings.features?.conversations?.folderRainbow,
                )
              }
            />

            <ToggleRow
              label={t("conversationsSyncUnpinLabel")}
              description={t("conversationsSyncUnpinDesc")}
              settingId="conversation-sync-unpin"
              checked={settings.features?.conversations?.syncUnpin ?? false}
              onChange={() =>
                updateDeepSetting(
                  "features",
                  "conversations",
                  "syncUnpin",
                  !settings.features?.conversations?.syncUnpin,
                )
              }
            />
            <ToggleRow
              label={t("conversationsSyncDeleteLabel")}
              description={t("conversationsSyncDeleteDesc")}
              settingId="conversation-sync-delete"
              checked={settings.features?.conversations?.syncDelete ?? true}
              onChange={() =>
                updateDeepSetting(
                  "features",
                  "conversations",
                  "syncDelete",
                  !(settings.features?.conversations?.syncDelete ?? true),
                )
              }
            />
          </SettingCard>
        </>
      )}
      {/* ========== Prompt Tab ========== */}
      {activeTab === FEATURES_TAB_IDS.PROMPTS && (
        <>
          <SettingCard title={t("promptSettingsTitle")} settingId="prompts-settings-card">
            <ToggleRow
              label={t("promptDoubleClickSendLabel")}
              description={t("promptDoubleClickSendDesc")}
              settingId="prompt-double-click-send"
              checked={settings.features?.prompts?.doubleClickToSend ?? false}
              onChange={() =>
                updateDeepSetting(
                  "features",
                  "prompts",
                  "doubleClickToSend",
                  !settings.features?.prompts?.doubleClickToSend,
                )
              }
            />

            <SettingRow
              label={t("promptSubmitShortcutLabel")}
              description={t("promptSubmitShortcutDesc")}
              settingId="shortcuts-prompt-submit-shortcut">
              <SelectDropdown
                className="settings-select-dropdown"
                buttonClassName="settings-select"
                options={[
                  { value: "enter", label: t("promptSubmitShortcutEnter") },
                  { value: "ctrlEnter", label: t("promptSubmitShortcutCtrlEnter") },
                ]}
                value={settings.features?.prompts?.submitShortcut ?? "enter"}
                ariaLabel={t("promptSubmitShortcutLabel")}
                onChange={(value) =>
                  updateDeepSetting("features", "prompts", "submitShortcut", value)
                }
              />
            </SettingRow>

            <ToggleRow
              label={t("queueSettingLabel")}
              description={t("queueSettingDesc")}
              settingId="prompt-queue"
              checked={settings.features?.prompts?.promptQueue ?? false}
              onChange={() =>
                updateDeepSetting(
                  "features",
                  "prompts",
                  "promptQueue",
                  !(settings.features?.prompts?.promptQueue ?? false),
                )
              }
            />
          </SettingCard>

          <SettingCard title={t("quickQuoteSettingsTitle")} settingId="quick-quote-settings-card">
            <ToggleRow
              label={t("quickQuoteEnabledLabel")}
              description={t("quickQuoteEnabledDesc")}
              settingId="prompt-quick-quote-enabled"
              checked={settings.features?.prompts?.quickQuoteEnabled ?? true}
              onChange={() =>
                updateDeepSetting(
                  "features",
                  "prompts",
                  "quickQuoteEnabled",
                  !(settings.features?.prompts?.quickQuoteEnabled ?? true),
                )
              }
            />
          </SettingCard>
        </>
      )}

      {/* ========== Reading History Tab ========== */}
      {activeTab === FEATURES_TAB_IDS.READING_HISTORY && (
        <SettingCard title={t("readingHistoryTitle")} settingId="reading-history-card">
          <ToggleRow
            label={t("readingHistoryPersistenceLabel")}
            description={t("readingHistoryPersistenceDesc")}
            settingId="reading-history-persistence"
            checked={settings.readingHistory?.persistence ?? false}
            onChange={() =>
              updateNestedSetting(
                "readingHistory",
                "persistence",
                !(settings.readingHistory?.persistence ?? false),
              )
            }
          />

          <ToggleRow
            label={t("readingHistoryAutoRestoreLabel")}
            description={t("readingHistoryAutoRestoreDesc")}
            settingId="reading-history-auto-restore"
            checked={settings.readingHistory?.autoRestore ?? true}
            disabled={!settings.readingHistory?.persistence}
            onDisabledClick={() => showPrerequisiteToast(readingHistoryLabel)}
            onChange={() =>
              updateNestedSetting(
                "readingHistory",
                "autoRestore",
                !settings.readingHistory?.autoRestore,
              )
            }
          />

          <SettingRow
            label={t("readingHistoryCleanup")}
            settingId="reading-history-cleanup-days"
            disabled={!settings.readingHistory?.persistence}
            onDisabledClick={() => showPrerequisiteToast(readingHistoryLabel)}>
            <SelectDropdown
              className="settings-select-dropdown"
              buttonClassName="settings-select"
              options={toNumberOptions([1, 3, 7, 30, 90, -1], (days) =>
                days === -1 ? t("forever") : `${days} ${t(days === 1 ? "day" : "days")}`,
              )}
              value={String(settings.readingHistory?.cleanupDays || 30)}
              ariaLabel={t("readingHistoryCleanup")}
              disabled={!settings.readingHistory?.persistence}
              onChange={(value) =>
                updateNestedSetting("readingHistory", "cleanupDays", Number(value))
              }
            />
          </SettingRow>
        </SettingCard>
      )}

      {/* ========== 内容交互 Tab ========== */}
      {activeTab === FEATURES_TAB_IDS.CONTENT && (
        <SettingCard title={t("interactionEnhance")} settingId="content-interaction-card">
          <ToggleRow
            label={t("assistantMermaidLabel")}
            description={t("assistantMermaidDesc")}
            settingId="content-assistant-mermaid"
            checked={settings.content?.assistantMermaid ?? false}
            onChange={() =>
              updateNestedSetting(
                "content",
                "assistantMermaid",
                !(settings.content?.assistantMermaid ?? false),
              )
            }
          />

          <ToggleRow
            label={t("userQueryMarkdownLabel")}
            description={t("userQueryMarkdownDesc")}
            settingId="content-user-query-markdown"
            checked={settings.content?.userQueryMarkdown ?? true}
            onChange={() =>
              updateNestedSetting(
                "content",
                "userQueryMarkdown",
                !(settings.content?.userQueryMarkdown ?? true),
              )
            }
          />

          <ToggleRow
            label={t("formulaCopyLabel")}
            description={t("formulaCopyDesc")}
            settingId="content-formula-copy"
            checked={settings.content?.formulaCopy ?? true}
            onChange={() =>
              updateNestedSetting("content", "formulaCopy", !settings.content?.formulaCopy)
            }
          />

          <ToggleRow
            label={t("tableCopyLabel")}
            description={t("tableCopyDesc")}
            settingId="content-table-copy"
            checked={settings.content?.tableCopy ?? true}
            onChange={() =>
              updateNestedSetting("content", "tableCopy", !settings.content?.tableCopy)
            }
          />

          <SettingCardAdvanced>
            <SettingRow
              label={t("formulaCopyFormatLabel")}
              description={t("formulaCopyFormatDesc")}
              settingId="content-formula-copy-format"
              disabled={!settings.content?.formulaCopy}
              onDisabledClick={() => showPrerequisiteToast(formulaCopyLabel)}>
              <SelectDropdown
                className="settings-select-dropdown"
                buttonClassName="settings-select"
                options={formulaCopyFormatOptions}
                value={formulaCopyFormat}
                ariaLabel={t("formulaCopyFormatLabel")}
                disabled={!settings.content?.formulaCopy}
                onChange={(value) =>
                  updateNestedSetting("content", "formulaCopyFormat", value as FormulaCopyFormat)
                }
              />
            </SettingRow>

            <ToggleRow
              label={t("formulaDelimiterLabel")}
              description={t("formulaDelimiterDesc")}
              settingId="content-formula-delimiter"
              checked={settings.content?.formulaDelimiter ?? true}
              disabled={!settings.content?.formulaCopy || formulaCopyFormat !== "latex"}
              onDisabledClick={showFormulaDelimiterPrerequisiteToast}
              onChange={() =>
                updateNestedSetting(
                  "content",
                  "formulaDelimiter",
                  !settings.content?.formulaDelimiter,
                )
              }
            />
          </SettingCardAdvanced>
        </SettingCard>
      )}

      {/* ========== 全局搜索 Tab ========== */}
      {activeTab === FEATURES_TAB_IDS.GLOBAL_SEARCH && (
        <>
          <SettingCard
            title={t("globalSearchMatchingSettingsTitle")}
            settingId="global-search-matching-card">
            <ToggleRow
              label={t("globalSearchEnabledLabel")}
              description={globalSearchEnabledDesc}
              checked={globalSearchEnabled}
              onChange={() => updateNestedSetting("globalSearch", "enabled", !globalSearchEnabled)}
              settingId="global-search-enabled"
            />

            <SettingRow
              label={t("globalSearchShortcutSettingLabel")}
              description={t("globalSearchShortcutSettingDesc")}
              disabled={!globalSearchEnabled}
              onDisabledClick={() => showPrerequisiteToast(t("globalSearchEnabledLabel"))}
              settingId="global-search-shortcut-setting-link">
              <span className="settings-global-search-shortcut">
                {globalSearchShortcutParts.map((part, index) => (
                  <React.Fragment key={index}>
                    {index > 0 && !isMacLike && <span className="settings-kbd-separator">+</span>}
                    <kbd className="settings-kbd">{part}</kbd>
                  </React.Fragment>
                ))}
                {doubleShiftToSearch && (
                  <>
                    {globalSearchShortcutParts.length > 0 && (
                      <span className="settings-kbd-separator">/</span>
                    )}
                    <kbd className="settings-kbd">Shift</kbd>
                    <span className="settings-kbd-multiplier">×2</span>
                  </>
                )}
                {globalSearchShortcutParts.length === 0 && !doubleShiftToSearch && (
                  <span className="settings-kbd-empty">{t("shortcutNotSet")}</span>
                )}
              </span>
              <button
                className="settings-btn settings-btn-secondary"
                disabled={!globalSearchEnabled}
                onClick={handleNavigateToGlobalSearchShortcut}>
                {t("globalSearchShortcutSettingAction")}
              </button>
            </SettingRow>

            <ToggleRow
              label={t("doubleShiftToSearch")}
              checked={doubleShiftToSearch}
              disabled={!globalSearchEnabled}
              onDisabledClick={() => showPrerequisiteToast(t("globalSearchEnabledLabel"))}
              onChange={() =>
                updateNestedSetting("globalSearch", "doubleShift", !doubleShiftToSearch)
              }
              settingId="global-search-double-shift"
            />

            <ToggleRow
              label={t("globalSearchEnableFuzzySearchLabel")}
              description={t("globalSearchEnableFuzzySearchDesc")}
              checked={enableFuzzySearch}
              disabled={!globalSearchEnabled}
              onDisabledClick={() => showPrerequisiteToast(t("globalSearchEnabledLabel"))}
              onChange={() =>
                updateNestedSetting("globalSearch", "enableFuzzySearch", !enableFuzzySearch)
              }
              settingId="global-search-fuzzy-search"
            />
          </SettingCard>

          <SettingCard
            title={t("globalSearchPromptSettingsTitle")}
            settingId="global-search-prompt-card">
            <SettingRow
              label={t("globalSearchPromptEnterBehaviorLabel")}
              description={t("globalSearchPromptEnterBehaviorDesc")}
              disabled={!globalSearchEnabled}
              onDisabledClick={() => showPrerequisiteToast(t("globalSearchEnabledLabel"))}
              settingId="global-search-prompt-enter-behavior">
              <SelectDropdown
                className="settings-select-dropdown"
                buttonClassName="settings-select"
                disabled={!globalSearchEnabled}
                options={[
                  { value: "smart", label: t("globalSearchPromptEnterBehaviorSmart") },
                  { value: "locate", label: t("globalSearchPromptEnterBehaviorLocate") },
                ]}
                value={promptEnterBehavior}
                ariaLabel={t("globalSearchPromptEnterBehaviorLabel")}
                onChange={(value) =>
                  updateNestedSetting(
                    "globalSearch",
                    "promptEnterBehavior",
                    value as "smart" | "locate",
                  )
                }
              />
            </SettingRow>
          </SettingCard>
        </>
      )}
    </div>
  )
}

export default FeaturesPage
