import React, { useCallback } from "react"

import type { ConversationManager } from "~core/conversation-manager"
import { t } from "~utils/i18n"
import { showToast } from "~utils/toast"

import { CountdownUndoNotice, DEFAULT_UNDO_DURATION_MS } from "./ui"

interface CleanupUndoNoticeProps {
  manager: ConversationManager
  context: string
  revision: number
  count: number
  disabled: boolean
}

export function ConversationCleanupUndoNotice({
  manager,
  context,
  revision,
  count,
  disabled,
}: CleanupUndoNoticeProps) {
  const handleExpire = useCallback(
    () => manager.expireCleanupUndo(context, revision),
    [manager, context, revision],
  )

  const handleUndo = useCallback(() => {
    if (manager.undoMissingConversationCleanup() > 0) {
      showToast(t("conversationsCleanupRestored"))
    }
  }, [manager])

  return (
    <CountdownUndoNotice
      className="gh-sync-review-notice gh-cleanup-undo-notice"
      message={t("conversationsCleanupDone", { count })}
      actionLabel={t("conversationsCleanupUndo")}
      hint={t("conversationsCleanupUndoHint", { seconds: DEFAULT_UNDO_DURATION_MS / 1000 })}
      disabled={disabled}
      onUndo={handleUndo}
      onExpire={handleExpire}
    />
  )
}
