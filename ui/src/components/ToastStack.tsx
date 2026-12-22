import React, { useState } from "react";
import { IconChevronDown, IconChevronUp, IconClose, IconExternal } from "./Icons";
import {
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
                <div className="qa-toast-body">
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
                            ? `Reply: ${act.prompt}`
                            : `Copy reply: ${act.prompt}`
                        }
                      >
                        {act.label}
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
              onClick={onDismissAgentStatus}
              title="Dismiss status"
              aria-label="Dismiss agent status"
            >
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
