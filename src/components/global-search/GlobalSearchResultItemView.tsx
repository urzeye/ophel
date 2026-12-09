import React from "react"

import { PlatformIcon } from "~components/PlatformIcon"
import { Tooltip } from "~components/ui"
import { getReadableTextColor } from "~utils/color"

import { splitGlobalSearchHighlightSegments } from "./highlight"
import type { GlobalSearchMatchReason, GlobalSearchResultItem } from "./types"

interface GlobalSearchResultItemViewProps {
  item: GlobalSearchResultItem
  index: number
  optionIdPrefix: string
  isActive: boolean
  highlightTokens: string[]
  outlineRoleLabels: {
    query: string
    reply: string
  }
  matchReasonLabels: Record<GlobalSearchMatchReason, string>
  /** 站外对话结果站点名旁的"站外"标注文案 */
  offsiteConversationLabel: string
  onMouseMove: (index: number) => void
  onMouseEnter: (item: GlobalSearchResultItem, event: React.MouseEvent<HTMLDivElement>) => void
  onMouseLeave: () => void
  onClick: (item: GlobalSearchResultItem) => void
}

export const GlobalSearchResultItemView = React.memo(
  ({
    item,
    index,
    optionIdPrefix,
    isActive,
    highlightTokens,
    outlineRoleLabels,
    matchReasonLabels,
    offsiteConversationLabel,
    onMouseMove,
    onMouseEnter,
    onMouseLeave,
    onClick,
  }: GlobalSearchResultItemViewProps) => {
    const renderSearchHighlightedParts = (
      value: string,
      variant: "default" | "tag" | "code" = "default",
      fuzzyIndexes?: number[],
    ) => {
      const segments = splitGlobalSearchHighlightSegments(value, highlightTokens, fuzzyIndexes)

      return segments.map((segment, segmentIndex) => {
        if (segment.matchType === "none") {
          return (
            <React.Fragment key={`plain-${segmentIndex}-${segment.text.length}`}>
              {segment.text}
            </React.Fragment>
          )
        }

        const highlightClassName = [
          "settings-search-highlight",
          variant === "tag" ? "settings-search-highlight-tag" : "",
          variant === "code" ? "settings-search-highlight-code" : "",
          segment.matchType === "fuzzy" ? "settings-search-highlight-fuzzy" : "",
        ]
          .filter(Boolean)
          .join(" ")

        return (
          <mark
            key={`highlight-${segmentIndex}-${segment.text.length}`}
            className={highlightClassName}>
            {segment.text}
          </mark>
        )
      })
    }

    const isOutlineItem = item.category === "outline" && Boolean(item.outlineTarget)
    const isConversationItem = item.category === "conversations"
    const isPromptItem = item.category === "prompts"
    const isTipItem = Boolean(item.tipId)
    const isOutlineQuery = isOutlineItem && Boolean(item.outlineTarget?.isUserQuery)
    const outlineRoleLabel = isOutlineQuery ? outlineRoleLabels.query : outlineRoleLabels.reply
    const showCodeOnMeta = Boolean(item.code) && !isOutlineItem
    // 大纲行的面包屑只有「大纲 / 角色 / 层级」，已由分组标题、角色徽章和编号徽章表达，不再重复渲染
    const showBreadcrumb = !isOutlineItem
    const fuzzyMatchField = item.fuzzyMatch?.field
    const fuzzyTitleIndexes = fuzzyMatchField === "title" ? item.fuzzyMatch?.indexes : undefined
    const fuzzyBreadcrumbIndexes =
      fuzzyMatchField === "breadcrumb" ? item.fuzzyMatch?.indexes : undefined
    const fuzzySnippetIndexes = fuzzyMatchField === "snippet" ? item.fuzzyMatch?.indexes : undefined
    const fuzzyCodeIndexes = fuzzyMatchField === "code" ? item.fuzzyMatch?.indexes : undefined
    const promptSnippetPrefix =
      item.category === "prompts" && item.matchReasons?.includes("content")
        ? `${matchReasonLabels.content}: `
        : ""
    const matchReasonBadges =
      item.matchReasons && item.matchReasons.length > 0
        ? item.matchReasons.map((reason) => ({
            reason,
            label: matchReasonLabels[reason],
          }))
        : []
    const showMeta = showBreadcrumb || matchReasonBadges.length > 0

    return (
      <div
        id={`${optionIdPrefix}-${index}`}
        role="option"
        aria-selected={isActive}
        tabIndex={-1}
        data-global-search-index={index}
        data-global-search-item-id={item.id}
        className={`settings-search-item ${isActive ? "active" : ""} ${
          isTipItem ? "tip-item" : ""
        } ${
          isOutlineItem
            ? isOutlineQuery
              ? "settings-search-outline-item outline-query"
              : "settings-search-outline-item outline-reply"
            : ""
        } ${isConversationItem ? "conversation-item" : ""}`.trim()}
        onMouseMove={() => onMouseMove(index)}
        onMouseEnter={(event) => {
          if (!isPromptItem) {
            return
          }

          onMouseEnter(item, event)
        }}
        onMouseLeave={() => {
          if (!isPromptItem) {
            return
          }

          onMouseLeave()
        }}
        onClick={() => onClick(item)}>
        <div className="settings-search-item-title">
          {isTipItem ? (
            <div className="gs-tip-item-head">
              <span className="gs-tip-icon" aria-hidden="true">
                💡
              </span>
              <Tooltip
                content={item.title}
                showOnlyWhenTruncated
                triggerStyle={{ display: "block", flex: 1, minWidth: 0 }}>
                <span className="settings-search-item-title-text">
                  {renderSearchHighlightedParts(item.title, "default", fuzzyTitleIndexes)}
                </span>
              </Tooltip>
            </div>
          ) : isOutlineItem ? (
            <div className="settings-search-outline-head">
              <span
                className={`settings-search-outline-role ${isOutlineQuery ? "query" : "reply"}`}>
                {renderSearchHighlightedParts(outlineRoleLabel)}
              </span>
              {item.code ? (
                <Tooltip content={item.code} showOnlyWhenTruncated>
                  <span className="settings-search-outline-code">
                    {renderSearchHighlightedParts(item.code, "code", fuzzyCodeIndexes)}
                  </span>
                </Tooltip>
              ) : null}
              <Tooltip
                content={item.title}
                showOnlyWhenTruncated
                triggerStyle={{ display: "block", flex: 1, minWidth: 0 }}>
                <span className="settings-search-item-title-text">
                  {renderSearchHighlightedParts(item.title, "default", fuzzyTitleIndexes)}
                </span>
              </Tooltip>
            </div>
          ) : isConversationItem && item.sourceSite ? (
            <div className="settings-search-conversation-head">
              <PlatformIcon
                platform={item.sourceSite}
                size={14}
                className="settings-search-conversation-site-icon"
              />
              <Tooltip
                content={item.title}
                showOnlyWhenTruncated
                triggerStyle={{ display: "block", flex: 1, minWidth: 0 }}>
                <span className="settings-search-item-title-text">
                  {renderSearchHighlightedParts(item.title, "default", fuzzyTitleIndexes)}
                </span>
              </Tooltip>
              {item.sourceSite.isOffsite ? (
                <Tooltip content={item.sourceSite.name}>
                  <span className="settings-search-offsite-badge">{offsiteConversationLabel}</span>
                </Tooltip>
              ) : null}
            </div>
          ) : (
            <Tooltip
              content={item.title}
              showOnlyWhenTruncated
              triggerStyle={{ display: "block", flex: 1, minWidth: 0 }}>
              <span className="settings-search-item-title-text">
                {renderSearchHighlightedParts(item.title, "default", fuzzyTitleIndexes)}
              </span>
            </Tooltip>
          )}
        </div>
        {item.snippet ? (
          <Tooltip
            content={`${promptSnippetPrefix}${item.snippet}`}
            showOnlyWhenTruncated
            triggerStyle={{ display: "block" }}>
            <div className="settings-search-item-snippet">
              {promptSnippetPrefix ? (
                <span className="settings-search-item-snippet-prefix">{promptSnippetPrefix}</span>
              ) : null}
              {renderSearchHighlightedParts(item.snippet, "default", fuzzySnippetIndexes)}
            </div>
          </Tooltip>
        ) : null}
        {showMeta ? (
          <div className={`settings-search-item-meta ${showCodeOnMeta ? "" : "no-code"}`.trim()}>
            <div className="settings-search-item-meta-left">
              {showBreadcrumb ? (
                <Tooltip
                  content={item.breadcrumb}
                  showOnlyWhenTruncated
                  triggerStyle={{ minWidth: 0, maxWidth: "100%" }}>
                  <span className="settings-search-item-breadcrumb">
                    {renderSearchHighlightedParts(
                      item.breadcrumb,
                      "default",
                      fuzzyBreadcrumbIndexes,
                    )}
                  </span>
                </Tooltip>
              ) : null}
              {item.category === "conversations" && item.tagBadges && item.tagBadges.length > 0 ? (
                <div className="settings-search-tag-list">
                  {item.tagBadges.map((tag) => (
                    <Tooltip key={tag.id} content={tag.name} showOnlyWhenTruncated>
                      <span
                        className="settings-search-tag"
                        style={{
                          backgroundColor: tag.color,
                          color: getReadableTextColor(tag.color),
                        }}>
                        {renderSearchHighlightedParts(tag.name, "tag")}
                      </span>
                    </Tooltip>
                  ))}
                </div>
              ) : null}
              {matchReasonBadges.length > 0 ? (
                <div className="settings-search-match-reason-list">
                  {matchReasonBadges.map((reasonBadge) => (
                    <span key={reasonBadge.reason} className="settings-search-match-reason-badge">
                      {reasonBadge.label}
                    </span>
                  ))}
                </div>
              ) : null}
            </div>
            {showCodeOnMeta ? (
              <Tooltip content={item.code!} showOnlyWhenTruncated>
                <code>{renderSearchHighlightedParts(item.code!, "code", fuzzyCodeIndexes)}</code>
              </Tooltip>
            ) : null}
          </div>
        ) : null}
      </div>
    )
  },
)
