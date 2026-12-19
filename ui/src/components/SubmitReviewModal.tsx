import React, { useEffect } from "react";
import { IconClose } from "./Icons";
import type { PendingComment } from "../types";

interface SubmitReviewModalProps {
  comments: readonly PendingComment[];
  summary: string;
  onSummaryChange: (next: string) => void;
  canMessage: boolean;
  submitting: boolean;
  onSubmit: () => void;
  onCopyMarkdown: () => void;
  onDeleteComment: (id: string) => void;
  onClearAll: () => void;
  onJumpToComment: (comment: PendingComment) => void;
  onClose: () => void;
}

export function SubmitReviewModal({
  comments,
  summary,
  onSummaryChange,
  canMessage,
  submitting,
  onSubmit,
  onCopyMarkdown,
  onDeleteComment,
  onClearAll,
  onJumpToComment,
  onClose,
}: SubmitReviewModalProps) {
  const byFile = new Map<string, PendingComment[]>();
  for (const c of comments) {
    const list = byFile.get(c.path) ?? [];
    list.push(c);
    byFile.set(c.path, list);
  }

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
        if (comments.length > 0 && canMessage && !submitting) {
          e.preventDefault();
          e.stopPropagation();
          onSubmit();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [canMessage, comments.length, onSubmit, submitting]);

  return (
    <div
      className="shortcuts-backdrop"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Submit review comments"
    >
      <div
        className="shortcuts-modal submit-modal"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="shortcuts-header">
          <div className="row-wrap">
            <span className="title-main">
              Pending Review Comments ({comments.length})
            </span>
          </div>
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            title="Close modal (Esc)"
            aria-label="Close"
          >
            <IconClose />
          </button>
        </div>

        <div className="submit-body">
          {comments.length === 0 ? (
            <p className="subtitle" style={{ margin: 0 }}>
              No pending comments yet. Click any line number (or press{" "}
              <kbd className="kbd">c</kbd> on a diff) and choose{" "}
              <strong>Add to review</strong> to batch comments.
            </p>
          ) : (
            <>
              <div className="submit-comment-list">
                {[...byFile.entries()].map(([path, items]) => (
                  <div key={path} className="submit-file-group">
                    <div className="submit-file-path">{path}</div>
                    {items
                      .slice()
                      .sort((a, b) => a.line - b.line)
                      .map((c) => (
                        <div key={c.id} className="submit-comment-item">
                          <button
                            type="button"
                            className="submit-comment-jump"
                            onClick={() => onJumpToComment(c)}
                            title="Jump to this file and line"
                          >
                            <div className="row-wrap" style={{ gap: 5 }}>
                              <span className="badge">
                                L{c.line} ({c.side})
                              </span>
                              {c.codeSnippet && (
                                <code className="submit-snippet truncate">
                                  {c.codeSnippet.trim()}
                                </code>
                              )}
                            </div>
                            <div className="submit-comment-text">{c.body}</div>
                          </button>
                          <button
                            type="button"
                            className="icon-btn"
                            onClick={() => onDeleteComment(c.id)}
                            title="Remove comment"
                            aria-label="Remove comment"
                          >
                            <IconClose size={12} />
                          </button>
                        </div>
                      ))}
                  </div>
                ))}
              </div>

              <textarea
                className="comment-input"
                value={summary}
                onChange={(e) => onSummaryChange(e.target.value)}
                placeholder="Optional overall review message… (Cmd/Ctrl+Enter to submit)"
              />

              {!canMessage && (
                <p className="subtitle" style={{ margin: 0 }}>
                  Opened in global view — copy markdown below or open Code Review
                  in a conversation side pane to submit straight to chat.
                </p>
              )}

              <div className="row-between" style={{ flexWrap: "wrap", gap: 8 }}>
                <button
                  type="button"
                  className="btn"
                  disabled={submitting}
                  onClick={onClearAll}
                  title="Discard all pending review comments"
                >
                  Clear all
                </button>
                <div className="row-nowrap">
                  <button
                    type="button"
                    className="btn btn-subtle"
                    disabled={submitting}
                    onClick={onCopyMarkdown}
                    title="Copy all pending comments as formatted Markdown"
                  >
                    Copy Markdown
                  </button>
                  {canMessage && (
                    <button
                      type="button"
                      className="btn btn-primary"
                      disabled={submitting}
                      onClick={onSubmit}
                      title="Send all pending review comments to the active chat (Cmd/Ctrl+Enter)"
                    >
                      {submitting
                        ? "Submitting…"
                        : `Submit review (${comments.length})`}
                      {!submitting && (
                        <kbd className="btn-kbd btn-kbd-primary">
                          {typeof navigator !== "undefined" &&
                          /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent)
                            ? "⌘↵"
                            : "Ctrl+↵"}
                        </kbd>
                      )}
                    </button>
                  )}
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
