import React, { useEffect, useState } from "react";
import { IconChevronDown, IconChevronUp, IconClose, IconExternal } from "./Icons";
import {
  IS_MAC,
  MOD_ADD_LABEL,
  type AgentStatusBanner,
  type QaNotification,
  type StaleUpdateInfo,
  type ToastItem,
} from "../utils";

interface ToastStackProps {
  toast: ToastItem | null;
  staleUpdate?: StaleUpdateInfo | null;
  agentStatus?: AgentStatusBanner | null;
  qaNotifications?: readonly QaNotification[];
  canMessage?: boolean;
  isTouchDevice?: boolean;
  switchingReview?: boolean;
  onReloadUpdate?: (reviewKey: string) => void;
  onDismissUpdate?: (token: string) => void;
  onDismissAgentStatus?: () => void;
  onToggleQaExpand?: (id: string) => void;
  onJumpToQa?: (qa: QaNotification) => void;
  onDismissQa?: (id: string) => void;
  onFollowUpQa?: (qa: QaNotification, text: string) => void;
  onAddCommentFromQa?: (qa: QaNotification, text: string) => void;
}

export function ToastStack({
  toast,
  staleUpdate,
  agentStatus,
  qaNotifications = [],
  canMessage = false,
  isTouchDevice = false,
  switchingReview = false,
  onReloadUpdate,
  onDismissUpdate,
  onDismissAgentStatus,
  onToggleQaExpand,
  onJumpToQa,
  onDismissQa,
  onFollowUpQa,
  onAddCommentFromQa,
}: ToastStackProps) {
  const [drafts, setDrafts] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!onFollowUpQa) return;
    const expandedWithActions = qaNotifications.find(
      (q) => q.expanded && !q.sending && q.actions && q.actions.length > 0
    );
    if (!expandedWithActions) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey) {
        if (e.key === "1" || e.key === "2") {
          const idx = e.key === "1" ? 0 : 1;
          const act = expandedWithActions.actions?.[idx];
          if (act) {
            e.preventDefault();
            e.stopPropagation();
            onFollowUpQa(expandedWithActions, act.prompt);
          }
        }
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [onFollowUpQa, qaNotifications]);

  const hasAnything =
    Boolean(toast) ||
    Boolean(agentStatus) ||
    Boolean(staleUpdate && onReloadUpdate && onDismissUpdate) ||
    qaNotifications.length > 0;

  if (!hasAnything) return null;

  const submitFollowUp = (qa: QaNotification) => {
    const val = (drafts[qa.id] || "").trim();
    if (!val || qa.sending) return;
    onFollowUpQa?.(qa, val);
    setDrafts((prev) => ({ ...prev, [qa.id]: "" }));
  };

  const submitComment = (qa: QaNotification) => {
    const val = (drafts[qa.id] || "").trim();
    if (!val) return;
    onAddCommentFromQa?.(qa, val);
    setDrafts((prev) => ({ ...prev, [qa.id]: "" }));
  };

  return (
    <div className="toast-stack" aria-live="polite">
      {qaNotifications.map((qa) => {
        const draft = drafts[qa.id] ?? "";
        const thread = qa.thread.length > 0 ? qa.thread : [{ question: qa.question, text: qa.text }];
        return (
          <div
            key={qa.id}
            className={`qa-toast-card${qa.expanded ? " qa-toast-expanded" : ""}`}
            role="status"
          >
            <div className="qa-toast-header">
              <button
                type="button"
                className="qa-toast-title-btn"
                onClick={() => onToggleQaExpand?.(qa.id)}
                title={qa.expanded ? "Collapse answer (q)" : "Expand answer & focus input (q)"}
              >
                <span className="hint-callout-badge hint-callout-badge-qa">Q&amp;A</span>
                <span className="qa-toast-loc truncate">
                  {qa.basename}:{qa.line}
                </span>
                {qa.expanded ? <IconChevronDown size={12} /> : <IconChevronUp size={12} />}
                <kbd className="btn-kbd desktop-kbd">q</kbd>
              </button>
              <div className="row-nowrap" style={{ flexShrink: 0, gap: 2 }}>
                <button
                  type="button"
                  className="toast-action-btn"
                  onClick={() => onJumpToQa?.(qa)}
                  title={`Jump to ${qa.path}:${qa.line} (Shift+Q)`}
                >
                  Go <IconExternal size={10} />
                  <kbd className="btn-kbd desktop-kbd">⇧Q</kbd>
                </button>
                <button
                  type="button"
                  className="toast-dismiss-btn"
                  onClick={() => {
                    setDrafts((prev) => {
                      if (!(qa.id in prev)) return prev;
                      const next = { ...prev };
                      delete next[qa.id];
                      return next;
                    });
                    onDismissQa?.(qa.id);
                  }}
                  title="Dismiss answer (Esc)"
                  aria-label="Dismiss answer"
                >
                  <IconClose size={11} />
                </button>
              </div>
            </div>
            {qa.expanded ? (
              <>
                <div className="qa-toast-body" data-qa-body={qa.id}>
                  {thread.map((entry, idx) => (
                    <div key={idx} className="qa-thread-turn">
                      {entry.question && (
                        <div className="hint-qa-question">Q: {entry.question}</div>
                      )}
                      <div className="qa-toast-answer">{entry.text}</div>
                    </div>
                  ))}
                  {qa.sending && <div className="subtitle">Asking agent…</div>}
                </div>
                {qa.actions && qa.actions.length > 0 && onFollowUpQa && (
                  <div className="qa-actions-row">
                    {qa.actions.slice(0, 2).map((act, idx) => (
                      <button
                        key={idx}
                        type="button"
                        className="btn btn-subtle qa-action-btn"
                        disabled={Boolean(qa.sending)}
                        onClick={() => onFollowUpQa(qa, act.prompt)}
                        title={
                          canMessage
                            ? `Reply (${IS_MAC ? "⌘" : "Ctrl+"}${idx + 1}): ${act.prompt}`
                            : `Copy reply (${IS_MAC ? "⌘" : "Ctrl+"}${idx + 1}): ${act.prompt}`
                        }
                      >
                        {act.label}
                        <kbd className="btn-kbd">
                          {IS_MAC ? "⌘" : "Ctrl+"}
                          {idx + 1}
                        </kbd>
                      </button>
                    ))}
                  </div>
                )}
                {(onFollowUpQa || onAddCommentFromQa) && (
                  <div className="qa-followup-bar">
                    <input
                      type="text"
                      className="qa-followup-input"
                      data-qa-input={qa.id}
                      autoFocus={!isTouchDevice}
                      value={draft}
                      onChange={(e) =>
                        setDrafts((prev) => ({ ...prev, [qa.id]: e.target.value }))
                      }
                      onKeyDown={(e) => {
                        if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                          e.preventDefault();
                          submitFollowUp(qa);
                        } else if (
                          e.key === "ArrowUp" ||
                          e.key === "ArrowDown" ||
                          e.key === "PageUp" ||
                          e.key === "PageDown"
                        ) {
                          const bodyEl = document.querySelector<HTMLElement>(
                            `[data-qa-body="${CSS.escape(qa.id)}"]`
                          );
                          if (bodyEl && bodyEl.scrollHeight > bodyEl.clientHeight) {
                            e.preventDefault();
                            const delta =
                              e.key === "ArrowUp"
                                ? -48
                                : e.key === "ArrowDown"
                                  ? 48
                                  : e.key === "PageUp"
                                    ? -160
                                    : 160;
                            bodyEl.scrollBy({ top: delta, behavior: "auto" });
                          }
                        } else if (e.key === "Escape") {
                          e.preventDefault();
                          e.stopPropagation();
                          onDismissQa?.(qa.id);
                        }
                      }}
                      placeholder="Follow up or add comment… (Esc to close)"
                      aria-label="Follow up question or review comment"
                    />
                    <div className="row-nowrap" style={{ gap: 4 }}>
                      {onFollowUpQa && (
                        <button
                          type="button"
                          className="btn btn-primary qa-followup-btn"
                          disabled={!draft.trim() || Boolean(qa.sending)}
                          onClick={() => submitFollowUp(qa)}
                          title={
                            canMessage
                              ? `Send follow-up question (${MOD_ADD_LABEL})`
                              : `Copy follow-up question (${MOD_ADD_LABEL})`
                          }
                        >
                          {qa.sending ? "…" : canMessage ? "Follow up" : "Copy Q"}
                          {!qa.sending && (
                            <kbd className="btn-kbd btn-kbd-primary desktop-kbd">
                              {MOD_ADD_LABEL}
                            </kbd>
                          )}
                        </button>
                      )}
                      {onAddCommentFromQa && (
                        <button
                          type="button"
                          className="btn qa-followup-btn"
                          disabled={!draft.trim()}
                          onClick={() => submitComment(qa)}
                          title={`Add as pending review comment on ${qa.path}:${qa.line}`}
                        >
                          + Comment
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </>
            ) : (
              <button
                type="button"
                className="qa-toast-preview"
                onClick={() => onToggleQaExpand?.(qa.id)}
                title="Click to expand full explanation"
              >
                {qa.text}
              </button>
            )}
          </div>
        );
      })}

      {agentStatus && (
        <div
          className={`toast-pill has-action agent-status-pill agent-status-${agentStatus.phase}`}
          role="status"
        >
          {agentStatus.phase !== "finished" && <span className="agent-status-dot" />}
          <span className="toast-msg">{agentStatus.text}</span>
          {onDismissAgentStatus && (
            <button
              type="button"
              className="toast-dismiss-btn"
              style={{ width: "auto", padding: "0 5px", gap: 4 }}
              onClick={onDismissAgentStatus}
              title="Dismiss status (Esc)"
              aria-label="Dismiss agent status"
            >
              <kbd className="btn-kbd desktop-kbd">Esc</kbd>
              <IconClose size={11} />
            </button>
          )}
        </div>
      )}

      {staleUpdate && onReloadUpdate && onDismissUpdate && (
        <div className="toast-pill has-action update-toast" role="status">
          <span className="toast-msg">
            {staleUpdate.reason === "disk"
              ? "Current file changed on disk"
              : "New review version available"}
          </span>
          <button
            type="button"
            className="toast-action-btn"
            disabled={switchingReview}
            onClick={() => onReloadUpdate(staleUpdate.reviewKey)}
            title={
              staleUpdate.reason === "disk"
                ? "Refresh current file diff (l)"
                : "Reload latest review version"
            }
          >
            {switchingReview
              ? "Loading…"
              : staleUpdate.reason === "disk"
                ? "Refresh"
                : "Reload"}
            {!switchingReview && staleUpdate.reason === "disk" && (
              <kbd className="btn-kbd desktop-kbd">l</kbd>
            )}
          </button>
          <button
            type="button"
            className="toast-dismiss-btn"
            onClick={() => onDismissUpdate(staleUpdate.token)}
            title="Dismiss until next update"
            aria-label="Dismiss update notification"
          >
            <IconClose size={11} />
          </button>
        </div>
      )}

      {toast && (
        <div
          className={`toast-pill${toast.onAction ? " has-action" : ""}`}
          role="status"
        >
          <span className="toast-msg">{toast.message}</span>
          {toast.actionLabel && toast.onAction && (
            <button
              type="button"
              className="toast-action-btn"
              onClick={toast.onAction}
            >
              {toast.actionLabel}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
