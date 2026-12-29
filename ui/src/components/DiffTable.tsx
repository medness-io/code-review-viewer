import React from "react";
import { IconAsk, IconChevronRight, IconClose, IconComment, IconHint } from "./Icons";
import {
  buildSplitPairs,
  GAP_UNFOLD_STEP,
  type DiffSegment,
} from "../diff";
import { applyFindMarksToHtml, type DiffFindMatch } from "../find";
import type { ResolvedHint } from "../hints";
import type { HunkInfo } from "../hunks";
import type { FileDiffResponse, PendingComment, ReviewFileItem } from "../types";
import { IS_MAC, MOD_ADD_LABEL, MOD_SEND_LABEL, type CommentTarget } from "../utils";

export interface DiffTableProps {
  selectedFile: ReviewFileItem;
  activeDiff: FileDiffResponse;
  effectiveLayout: "unified" | "split";
  wrapLines: boolean;
  activeSegments: readonly DiffSegment[];
  highlightedRows: readonly string[];
  hunkStartMap: ReadonlyMap<number, number>;
  rowToHunkMap: ReadonlyMap<number, HunkInfo>;
  activeHunkIdx: number;
  cursorRowIdx: number | null;
  cursorSubtle?: boolean;
  hintsByRowMap: ReadonlyMap<number, ResolvedHint[]>;
  resolvedHintsCount: number;
  hintsExpanded: boolean;
  activeHintIdx: number;
  findOpen: boolean;
  findQuery: string;
  findCaseSensitive: boolean;
  matchedRowSet: ReadonlySet<number>;
  activeFindMatch: DiffFindMatch | null;
  selectedFileComments: readonly PendingComment[];
  commentTarget: CommentTarget | null;
  editingCommentId: string | null;
  commentDraft: string;
  sendingComment: boolean;
  canMessage: boolean;
  tableWrapRef: React.RefObject<HTMLDivElement | null>;
  onExpandGap: (gapKey: string, mode: "top" | "bottom" | "all") => void;
  onFocusHint: (hintIdx: number) => void;
  onJumpHint: (delta: 1 | -1) => void;
  onDismissHints: () => void;
  onClearActiveHint: () => void;
  onReopenQaHint?: (qaHints: readonly ResolvedHint[]) => void;
  onSelectRow: (rowIdx: number, hunkIdx?: number) => void;
  onOpenCommentOnLine: (
    file: ReviewFileItem,
    line: number,
    side: "old" | "new",
    snippet?: string
  ) => void;
  onEditPendingComment: (comment: PendingComment) => void;
  onSendSingleNow: (comment: {
    id?: string;
    path: string;
    line: number;
    side: "old" | "new";
    body: string;
    codeSnippet?: string;
  }) => void;
  onDeletePendingComment: (id: string) => void;
  onCommentDraftChange: (next: string) => void;
  onAddToReview: () => void;
  onAskWhy: () => void;
  onSwitchComposerMode: (mode: "comment" | "ask") => void;
  onCancelComment: () => void;
}

export function DiffTable({
  selectedFile,
  activeDiff,
  effectiveLayout,
  wrapLines,
  activeSegments,
  highlightedRows,
  hunkStartMap,
  rowToHunkMap,
  activeHunkIdx,
  cursorRowIdx,
  cursorSubtle = false,
  hintsByRowMap,
  resolvedHintsCount,
  hintsExpanded,
  activeHintIdx,
  findOpen,
  findQuery,
  findCaseSensitive,
  matchedRowSet,
  activeFindMatch,
  selectedFileComments,
  commentTarget,
  editingCommentId,
  commentDraft,
  sendingComment,
  canMessage,
  tableWrapRef,
  onExpandGap,
  onFocusHint,
  onJumpHint,
  onDismissHints,
  onClearActiveHint,
  onReopenQaHint,
  onSelectRow,
  onOpenCommentOnLine,
  onEditPendingComment,
  onSendSingleNow,
  onDeletePendingComment,
  onCommentDraftChange,
  onAddToReview,
  onAskWhy,
  onSwitchComposerMode,
  onCancelComment,
}: DiffTableProps) {
  const renderGapRow = (
    seg: Extract<DiffSegment, { kind: "gap" }>,
    colSpan: number
  ): React.ReactNode => {
    const count = seg.end - seg.start;
    const showStepButtons = count > GAP_UNFOLD_STEP;
    return (
      <tr key={seg.gapKey} className="gap-row">
        <td colSpan={colSpan}>
          <div className="gap-controls">
            {showStepButtons && !seg.atFileStart && (
              <button
                type="button"
                className="gap-btn"
                onClick={() => onExpandGap(seg.gapKey, "top")}
                title={`Unfold ${GAP_UNFOLD_STEP} lines below previous change (Shift+↓)`}
              >
                ↓ {GAP_UNFOLD_STEP}
                <kbd className="btn-kbd desktop-kbd">⇧↓</kbd>
              </button>
            )}
            <button
              type="button"
              className="gap-btn"
              onClick={() => onExpandGap(seg.gapKey, "all")}
              title={`Show all ${count} hidden lines (${IS_MAC ? "⌘⇧↑/↓" : "Ctrl+Shift+↑/↓"})`}
            >
              ↕ Show {count} unchanged line{count === 1 ? "" : "s"}
              <kbd className="btn-kbd desktop-kbd">{IS_MAC ? "⌘⇧↑/↓" : "Ctrl+⇧↑/↓"}</kbd>
            </button>
            {showStepButtons && !seg.atFileEnd && (
              <button
                type="button"
                className="gap-btn"
                onClick={() => onExpandGap(seg.gapKey, "bottom")}
                title={`Unfold ${GAP_UNFOLD_STEP} lines above next change (Shift+↑)`}
              >
                ↑ {GAP_UNFOLD_STEP}
                <kbd className="btn-kbd desktop-kbd">⇧↑</kbd>
              </button>
            )}
          </div>
        </td>
      </tr>
    );
  };

  const renderInlineHintRows = (
    hints: ResolvedHint[],
    colSpan: number
  ): React.ReactNode => {
    const nonQa = hints.filter(
      (h) => h.kind !== "qa" && (hintsExpanded || activeHintIdx === h.hintIdx)
    );
    const qaAll = hints.filter((h) => h.kind === "qa");
    const showQaChain =
      qaAll.length > 0 &&
      (hintsExpanded || qaAll.some((h) => activeHintIdx === h.hintIdx));
    const isQaChainActive = qaAll.some((h) => activeHintIdx === h.hintIdx);

    return (
      <>
        {nonQa.map((h) => {
          const isActive = activeHintIdx === h.hintIdx;
          return (
            <tr
              key={`hint-${h.hintIdx}`}
              data-hint-callout={h.hintIdx}
              className={`hint-callout-row ${h.kind === "skip" ? "hint-callout-row-skip" : ""} ${
                isActive ? "hint-callout-row-active" : ""
              }`}
            >
              <td colSpan={colSpan}>
                <div className="hint-callout-body">
                  <div className="hint-callout-main">
                    <span
                      className={`hint-callout-badge ${
                        h.kind === "skip" ? "hint-callout-badge-skip" : ""
                      }`}
                    >
                      {h.kind === "skip" ? "Skip" : "Focus"}
                    </span>
                    <div className="hint-callout-text">
                      <span>{h.text}</span>
                    </div>
                  </div>
                  <div className="row-nowrap" style={{ flexShrink: 0, gap: 2 }}>
                    {resolvedHintsCount > 1 && (
                      <button
                        type="button"
                        className="btn"
                        style={{ height: 22, padding: "0 7px", fontSize: 11 }}
                        onClick={() => onJumpHint(1)}
                        title="Next hint (h)"
                      >
                        Next <kbd className="btn-kbd desktop-kbd">h</kbd>
                      </button>
                    )}
                    <button
                      type="button"
                      className="icon-btn"
                      onClick={onDismissHints}
                      title="Hide hints (i / Esc)"
                      aria-label="Hide hint"
                    >
                      <IconClose size={11} />
                    </button>
                  </div>
                </div>
              </td>
            </tr>
          );
        })}

        {showQaChain && (
          <tr
            key={`qa-chain-${qaAll[0].hintIdx}`}
            data-hint-callout={qaAll[qaAll.length - 1].hintIdx}
            className={`hint-callout-row hint-callout-row-qa ${
              isQaChainActive ? "hint-callout-row-active" : ""
            }`}
          >
            <td colSpan={colSpan}>
              <div className="hint-callout-body hint-callout-body-top">
                <div className="hint-callout-main">
                  <span className="hint-callout-badge hint-callout-badge-qa">
                    {qaAll.length > 1 ? `Q&A (${qaAll.length})` : "Q&A"}
                  </span>
                  <div className="hint-callout-text">
                    {qaAll.map((h) => (
                      <div key={h.hintIdx} className="qa-thread-turn">
                        {h.question && <div className="hint-qa-question">Q: {h.question}</div>}
                        <span>{h.text}</span>
                      </div>
                    ))}
                  </div>
                </div>
                <div className="hint-callout-actions-col">
                  <button
                    type="button"
                    className="icon-btn hint-callout-close-btn"
                    onClick={onDismissHints}
                    title="Hide Q&A (Esc)"
                    aria-label="Hide Q&A"
                  >
                    <IconClose size={11} />
                  </button>
                  {onReopenQaHint && (
                    <button
                      type="button"
                      className="btn hint-callout-action-btn"
                      onClick={() => onReopenQaHint(qaAll)}
                      title="Open Q&A toast to follow up (q)"
                      aria-label="Follow up"
                    >
                      <IconAsk size={12} />
                      <span className="hint-action-label">Follow up</span>
                      <kbd className="btn-kbd desktop-kbd">q</kbd>
                    </button>
                  )}
                  {resolvedHintsCount > 1 && (
                    <button
                      type="button"
                      className="btn hint-callout-action-btn"
                      onClick={() => onJumpHint(1)}
                      title="Next hint (h)"
                      aria-label="Next hint"
                    >
                      <IconChevronRight size={12} />
                      <span className="hint-action-label">Next</span>
                      <kbd className="btn-kbd desktop-kbd">h</kbd>
                    </button>
                  )}
                </div>
              </div>
            </td>
          </tr>
        )}
      </>
    );
  };

  const renderInlinePendingComments = (
    comments: PendingComment[],
    colSpan: number
  ): React.ReactNode =>
    comments.map((c) => (
      <tr key={`pending-${c.id}`} className="pending-comment-row">
        <td colSpan={colSpan}>
          <div className="pending-comment-card">
            <div className="row-between">
              <div className="row-wrap" style={{ gap: 5 }}>
                <span className="badge badge-comment">Pending</span>
                <span className="subtitle" style={{ margin: 0 }}>
                  Line {c.line} ({c.side})
                </span>
              </div>
              <div className="row-nowrap" style={{ gap: 2 }}>
                <button
                  type="button"
                  className="btn"
                  onClick={() => onEditPendingComment(c)}
                >
                  Edit
                </button>
                {canMessage && (
                  <button
                    type="button"
                    className="btn"
                    disabled={sendingComment}
                    onClick={() => onSendSingleNow(c)}
                    title="Send only this comment immediately to chat"
                  >
                    Send now
                  </button>
                )}
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() => onDeletePendingComment(c.id)}
                  title="Delete pending comment"
                  aria-label="Delete comment"
                >
                  <IconClose size={12} />
                </button>
              </div>
            </div>
            <p className="pending-comment-body">{c.body}</p>
          </div>
        </td>
      </tr>
    ));

  const renderCommentComposerRow = (colSpan: number): React.ReactNode => {
    if (!commentTarget) return null;
    const isAskMode = commentTarget.mode === "ask" && !editingCommentId;
    return (
      <tr className="comment-row">
        <td colSpan={colSpan}>
          <div className="comment-box">
            <div className="comment-box-header">
              <div className="subtitle comment-target-label">
                {isAskMode
                  ? "Ask why on"
                  : editingCommentId
                    ? "Edit comment on"
                    : "Comment on"}{" "}
                <strong>
                  {commentTarget.path}:{commentTarget.line}
                </strong>{" "}
                ({commentTarget.side})
              </div>
              {!editingCommentId && (
                <div
                  className="segmented-control"
                  style={{ flexShrink: 0 }}
                  role="tablist"
                  aria-label="Composer mode"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={!isAskMode}
                    className={`segmented-btn ${!isAskMode ? "segmented-btn-active" : ""}`}
                    onClick={() => onSwitchComposerMode("comment")}
                    title={`Comment mode (${IS_MAC ? "⌥C" : "Alt+C"})`}
                  >
                    Comment
                    <kbd className="btn-kbd desktop-kbd">{IS_MAC ? "⌥C" : "Alt+C"}</kbd>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={isAskMode}
                    className={`segmented-btn ${isAskMode ? "segmented-btn-active" : ""}`}
                    onClick={() => onSwitchComposerMode("ask")}
                    title={`Ask why mode (${IS_MAC ? "⌥A" : "Alt+A"})`}
                  >
                    Ask why
                    <kbd className="btn-kbd desktop-kbd">{IS_MAC ? "⌥A" : "Alt+A"}</kbd>
                  </button>
                </div>
              )}
            </div>
            <textarea
              className="comment-input"
              value={commentDraft}
              onChange={(e) => onCommentDraftChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.altKey && !e.metaKey && !e.ctrlKey && !editingCommentId) {
                  if (e.code === "KeyC") {
                    e.preventDefault();
                    onSwitchComposerMode("comment");
                    return;
                  }
                  if (e.code === "KeyA") {
                    e.preventDefault();
                    onSwitchComposerMode("ask");
                    return;
                  }
                }
                if (isAskMode && (e.metaKey || e.ctrlKey) && e.key === "Enter") {
                  e.preventDefault();
                  onAskWhy();
                  return;
                }
                const isInstantPush =
                  ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key === "Enter") ||
                  (e.altKey && e.key === "Enter");
                if (isInstantPush && !editingCommentId && commentDraft.trim()) {
                  e.preventDefault();
                  onSendSingleNow({
                    path: commentTarget.path,
                    line: commentTarget.line,
                    side: commentTarget.side,
                    body: commentDraft,
                    codeSnippet: commentTarget.codeSnippet,
                  });
                } else if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key === "Enter") {
                  e.preventDefault();
                  onAddToReview();
                }
              }}
              placeholder={
                isAskMode
                  ? "Ask why this was implemented this way… (blank = general explanation)"
                  : "Write review comment…"
              }
              autoFocus
            />
            <div className="row-wrap" style={{ gap: 6 }}>
              {isAskMode ? (
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={sendingComment}
                  onClick={onAskWhy}
                  title={
                    canMessage
                      ? `Ask agent and patch explanation inline (${MOD_ADD_LABEL})`
                      : `Copy Q&A prompt (${MOD_ADD_LABEL})`
                  }
                >
                  {sendingComment ? "Asking…" : canMessage ? "Ask agent" : "Copy question"}
                  {!sendingComment && (
                    <kbd className="btn-kbd btn-kbd-primary">{MOD_ADD_LABEL}</kbd>
                  )}
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={!commentDraft.trim()}
                    onClick={onAddToReview}
                    title={`Add to pending review batch (${MOD_ADD_LABEL})`}
                  >
                    {editingCommentId ? "Update comment" : "Add to review"}
                    <kbd className="btn-kbd btn-kbd-primary">{MOD_ADD_LABEL}</kbd>
                  </button>
                  {!editingCommentId && (
                    <button
                      type="button"
                      className="btn btn-subtle"
                      disabled={sendingComment || !commentDraft.trim()}
                      onClick={() =>
                        onSendSingleNow({
                          path: commentTarget.path,
                          line: commentTarget.line,
                          side: commentTarget.side,
                          body: commentDraft,
                          codeSnippet: commentTarget.codeSnippet,
                        })
                      }
                      title={
                        canMessage
                          ? `Send this single comment right away (${MOD_SEND_LABEL} or Alt+Enter)`
                          : `Copy formatted comment (${MOD_SEND_LABEL})`
                      }
                    >
                      {sendingComment ? "Sending…" : canMessage ? "Send now" : "Copy"}
                      {!sendingComment && <kbd className="btn-kbd">{MOD_SEND_LABEL}</kbd>}
                    </button>
                  )}
                </>
              )}
              <button
                type="button"
                className="btn"
                onClick={onCancelComment}
                title="Cancel (Esc)"
              >
                Cancel
                <kbd className="btn-kbd">Esc</kbd>
              </button>
            </div>
          </div>
        </td>
      </tr>
    );
  };

  const wrapCls = wrapLines ? "code-wrap" : "code-nowrap";
  const unifiedColSpan = 2;

  const renderGutterContent = (opts: {
    lineNum: number | null;
    primaryHint?: ResolvedHint;
    rowHints?: readonly ResolvedHint[];
    hasCommentMarker?: boolean;
    isAskComposer?: boolean;
  }) => {
    const { lineNum, primaryHint, rowHints = [], hasCommentMarker = false, isAskComposer = false } = opts;
    if (primaryHint) {
      return (
        <button
          type="button"
          className={`hint-gutter-btn ${
            primaryHint.kind === "skip"
              ? "hint-gutter-skip"
              : primaryHint.kind === "qa"
                ? "hint-gutter-qa"
                : ""
          }`}
          onClick={(e) => {
            e.stopPropagation();
            const isRowOpen =
              !hintsExpanded && rowHints.some((rh) => rh.hintIdx === activeHintIdx);
            if (isRowOpen) {
              onClearActiveHint();
            } else {
              onFocusHint(primaryHint.hintIdx);
            }
          }}
          title={`${primaryHint.kind === "skip" ? "Skip" : primaryHint.kind === "qa" ? "Q&A" : "Focus"} hint (i / h): ${primaryHint.text}`}
          aria-label="Toggle inline hint"
        >
          {primaryHint.kind === "qa" ? <IconAsk size={12} /> : <IconHint size={12} />}
        </button>
      );
    }
    if (hasCommentMarker) {
      return (
        <span className="comment-gutter-marker" aria-hidden="true">
          {isAskComposer ? <IconAsk size={11} /> : <IconComment size={11} />}
        </span>
      );
    }
    return <span className="diff-num-val">{lineNum ?? ""}</span>;
  };

  return (
    <div ref={tableWrapRef} className="diff-table-wrap">
      {activeDiff.truncated && (
        <div className="notice-bar">
          Large file truncated at 6,000 lines / 512 KB for fast rendering.
        </div>
      )}

      {effectiveLayout === "split" && activeDiff.gitKind === "MOD" ? (
        <table className={`diff-table diff-table-split${wrapLines ? "" : " diff-table-nowrap"}`}>
          {wrapLines && (
            <colgroup>
              <col style={{ width: 36 }} />
              <col style={{ width: "calc(50% - 36px)" }} />
              <col style={{ width: 36 }} />
              <col style={{ width: "calc(50% - 36px)" }} />
            </colgroup>
          )}
          <tbody>
            {activeSegments.map((seg, sIdx) => {
              if (seg.kind === "gap") {
                return renderGapRow(seg, 4);
              }

              const pairs = buildSplitPairs(activeDiff.rows, seg.start, seg.end);
              const rowIndexMap = new Map<(typeof activeDiff.rows)[number], number>();
              for (let rIdx = seg.start; rIdx < seg.end; rIdx++) {
                rowIndexMap.set(activeDiff.rows[rIdx], rIdx);
              }

              return pairs.map((pair, pIdx) => {
                const l = pair.left;
                const r = pair.right;
                const lRowIdx = l ? (rowIndexMap.get(l) ?? -1) : -1;
                const rRowIdx = r ? (rowIndexMap.get(r) ?? -1) : -1;
                const lHtmlRaw = l ? (highlightedRows[lRowIdx] ?? "") : "";
                const rHtmlRaw = r ? (highlightedRows[rRowIdx] ?? "") : "";
                const lHtml =
                  findOpen && findQuery && matchedRowSet.has(lRowIdx)
                    ? applyFindMarksToHtml(
                        lHtmlRaw,
                        findQuery,
                        findCaseSensitive,
                        activeFindMatch?.rowIdx === lRowIdx
                          ? activeFindMatch.occurrenceInRow
                          : null
                      )
                    : lHtmlRaw;
                const rHtml =
                  findOpen && findQuery && matchedRowSet.has(rRowIdx)
                    ? applyFindMarksToHtml(
                        rHtmlRaw,
                        findQuery,
                        findCaseSensitive,
                        activeFindMatch?.rowIdx === rRowIdx
                          ? activeFindMatch.occurrenceInRow
                          : null
                      )
                    : rHtmlRaw;
                const findRowsAttr = [lRowIdx, rRowIdx].filter((n) => n >= 0).join(" ");
                const hunkIdx = hunkStartMap.get(lRowIdx) ?? hunkStartMap.get(rRowIdx);
                const rowHunk = rowToHunkMap.get(lRowIdx) ?? rowToHunkMap.get(rRowIdx);
                const isMech = Boolean(rowHunk && !rowHunk.isRelevant);
                const rowHints = [
                  ...(lRowIdx >= 0 ? (hintsByRowMap.get(lRowIdx) ?? []) : []),
                  ...(rRowIdx >= 0 && rRowIdx !== lRowIdx
                    ? (hintsByRowMap.get(rRowIdx) ?? [])
                    : []),
                ];
                const primaryHint = rowHints[0];
                const isCursorRow =
                  cursorRowIdx !== null &&
                  (cursorRowIdx === lRowIdx || cursorRowIdx === rRowIdx);
                const splitRowCls = [
                  hunkIdx !== undefined && hunkIdx === activeHunkIdx ? "hunk-row-active" : "",
                  isCursorRow ? (cursorSubtle ? "cursor-row-subtle" : "cursor-row-active") : "",
                  primaryHint
                    ? primaryHint.kind === "skip"
                      ? "diff-row-hint-skip"
                      : primaryHint.kind === "qa"
                        ? "diff-row-hint-qa"
                        : "diff-row-hint-focus"
                    : "",
                  isMech && rowHunk ? `diff-row-mech diff-row-mech-${rowHunk.category}` : "",
                ]
                  .filter(Boolean)
                  .join(" ");
                const isCommentOpen =
                  commentTarget &&
                  commentTarget.fileKey === selectedFile.fileKey &&
                  ((commentTarget.side === "old" && l && l[1] === commentTarget.line) ||
                    (commentTarget.side === "new" && r && r[2] === commentTarget.line));

                const rowPending = selectedFileComments.filter(
                  (c) =>
                    (c.side === "old" && l && l[1] === c.line) ||
                    (c.side === "new" && r && r[2] === c.line)
                );

                return (
                  <React.Fragment key={`${sIdx}-${pIdx}`}>
                    <tr
                      data-hunk-idx={hunkIdx}
                      data-find-rows={findRowsAttr || undefined}
                      className={splitRowCls || undefined}
                      onClick={() => {
                        const targetIdx = rRowIdx >= 0 ? rRowIdx : lRowIdx;
                        if (targetIdx >= 0) {
                          onSelectRow(targetIdx, rowHunk?.idx);
                        }
                      }}
                    >
                      <td
                        className={`diff-num ${
                          l ? (l[0] === "d" ? "num-del" : "") : "cell-empty"
                        } ${l?.[1] ? "diff-num-clickable" : ""} ${
                          (commentTarget?.side === "old" && l && l[1] === commentTarget.line) ||
                          rowPending.some((c) => c.side === "old")
                            ? "diff-num-has-marker"
                            : ""
                        }`}
                        title={l?.[1] ? "Click to comment on old line" : undefined}
                        onClick={() => {
                          if (l?.[1]) {
                            onOpenCommentOnLine(selectedFile, l[1], "old", l[3]);
                          }
                        }}
                      >
                        {renderGutterContent({
                          lineNum: l?.[1] ?? null,
                          hasCommentMarker: Boolean(
                            (commentTarget?.side === "old" &&
                              commentTarget.fileKey === selectedFile.fileKey &&
                              l &&
                              l[1] === commentTarget.line) ||
                              rowPending.some((c) => c.side === "old")
                          ),
                          isAskComposer: Boolean(
                            commentTarget?.side === "old" &&
                              commentTarget.mode === "ask" &&
                              !editingCommentId
                          ),
                        })}
                      </td>
                      <td
                        className={`diff-code diff-split-divider ${wrapCls} ${
                          l ? (l[0] === "d" ? "row-del" : "") : "cell-empty"
                        }`}
                        dangerouslySetInnerHTML={l ? { __html: lHtml } : undefined}
                      />
                      <td
                        className={`diff-num ${
                          r ? (r[0] === "a" ? "num-add" : "") : "cell-empty"
                        } ${r?.[2] ? "diff-num-clickable" : ""} ${
                          primaryHint ||
                          (commentTarget?.side === "new" &&
                            commentTarget.fileKey === selectedFile.fileKey &&
                            r &&
                            r[2] === commentTarget.line) ||
                          rowPending.some((c) => c.side === "new")
                            ? "diff-num-has-marker"
                            : ""
                        }`}
                        title={r?.[2] ? "Click to comment on new line" : undefined}
                        onClick={() => {
                          if (r?.[2]) {
                            onOpenCommentOnLine(selectedFile, r[2], "new", r[3]);
                          }
                        }}
                      >
                        {renderGutterContent({
                          lineNum: r?.[2] ?? null,
                          primaryHint,
                          rowHints,
                          hasCommentMarker: Boolean(
                            (commentTarget?.side === "new" &&
                              commentTarget.fileKey === selectedFile.fileKey &&
                              r &&
                              r[2] === commentTarget.line) ||
                              rowPending.some((c) => c.side === "new")
                          ),
                          isAskComposer: Boolean(
                            commentTarget?.side === "new" &&
                              commentTarget.mode === "ask" &&
                              !editingCommentId
                          ),
                        })}
                      </td>
                      <td
                        className={`diff-code ${wrapCls} ${
                          r ? (r[0] === "a" ? "row-add" : "") : "cell-empty"
                        }`}
                      >
                        {r && <span dangerouslySetInnerHTML={{ __html: rHtml }} />}
                        {primaryHint ? (
                          <button
                            type="button"
                            className={`hint-pill-btn ${
                              primaryHint.kind === "skip"
                                ? "hint-pill-skip"
                                : primaryHint.kind === "qa"
                                  ? "hint-pill-qa"
                                  : ""
                            }`}
                            onClick={() => {
                              const isRowOpen =
                                !hintsExpanded &&
                                rowHints.some((rh) => rh.hintIdx === activeHintIdx);
                              if (isRowOpen) onClearActiveHint();
                              else onFocusHint(primaryHint.hintIdx);
                            }}
                            title={`${primaryHint.kind === "skip" ? "Skip" : primaryHint.kind === "qa" ? "Q&A" : "Focus"} hint (i / h): ${primaryHint.text}`}
                          >
                            <IconHint size={10} />
                            {primaryHint.kind === "skip"
                              ? "skip"
                              : primaryHint.kind === "qa"
                                ? rowHints.filter((rh) => rh.kind === "qa").length > 1
                                  ? `Q&A (${rowHints.filter((rh) => rh.kind === "qa").length})`
                                  : "Q&A"
                                : "hint"}
                          </button>
                        ) : (
                          hunkIdx !== undefined &&
                          isMech &&
                          rowHunk && (
                            <span
                              className={`hunk-tag hunk-tag-${rowHunk.category}`}
                              title={rowHunk.detail ?? rowHunk.label}
                            >
                              {rowHunk.label}
                            </span>
                          )
                        )}
                      </td>
                    </tr>
                    {rowHints.length > 0 && renderInlineHintRows(rowHints, 4)}
                    {rowPending.length > 0 && renderInlinePendingComments(rowPending, 4)}
                    {isCommentOpen && renderCommentComposerRow(4)}
                  </React.Fragment>
                );
              });
            })}
          </tbody>
        </table>
      ) : (
        <table className="diff-table">
          <tbody>
            {activeSegments.map((seg, sIdx) => {
              if (seg.kind === "gap") {
                return renderGapRow(seg, unifiedColSpan);
              }

              return activeDiff.rows.slice(seg.start, seg.end).map((row, rIdx) => {
                const absIdx = seg.start + rIdx;
                const [t, oldN, newN, text] = row;
                const rawRowHtml = highlightedRows[absIdx] ?? "";
                const rowHtml =
                  findOpen && findQuery && matchedRowSet.has(absIdx)
                    ? applyFindMarksToHtml(
                        rawRowHtml,
                        findQuery,
                        findCaseSensitive,
                        activeFindMatch?.rowIdx === absIdx
                          ? activeFindMatch.occurrenceInRow
                          : null
                      )
                    : rawRowHtml;
                const hunkIdx = hunkStartMap.get(absIdx);
                const rowHunk = rowToHunkMap.get(absIdx);
                const isMech = Boolean(rowHunk && !rowHunk.isRelevant);
                const rowHints = hintsByRowMap.get(absIdx) ?? [];
                const primaryHint = rowHints[0];
                const rowCls = [
                  t === "a" ? "row-add" : t === "d" ? "row-del" : "",
                  hunkIdx !== undefined && hunkIdx === activeHunkIdx ? "hunk-row-active" : "",
                  cursorRowIdx === absIdx
                    ? cursorSubtle
                      ? "cursor-row-subtle"
                      : "cursor-row-active"
                    : "",
                  primaryHint
                    ? primaryHint.kind === "skip"
                      ? "diff-row-hint-skip"
                      : primaryHint.kind === "qa"
                        ? "diff-row-hint-qa"
                        : "diff-row-hint-focus"
                    : "",
                  isMech && rowHunk ? `diff-row-mech diff-row-mech-${rowHunk.category}` : "",
                ]
                  .filter(Boolean)
                  .join(" ");
                const numCls = t === "a" ? "num-add" : t === "d" ? "num-del" : "";
                const signCls = t === "a" ? "sign-add" : t === "d" ? "sign-del" : "";
                const sign = t === "a" ? "+" : t === "d" ? "-" : " ";
                const isCommentOpen =
                  commentTarget &&
                  commentTarget.fileKey === selectedFile.fileKey &&
                  ((commentTarget.side === "old" && oldN === commentTarget.line) ||
                    (commentTarget.side === "new" && newN === commentTarget.line));

                const rowPending = selectedFileComments.filter(
                  (c) =>
                    (c.side === "old" && oldN === c.line) ||
                    (c.side === "new" && newN === c.line)
                );

                return (
                  <React.Fragment key={`${sIdx}-${rIdx}`}>
                    <tr
                      className={rowCls || undefined}
                      data-hunk-idx={hunkIdx}
                      data-find-rows={String(absIdx)}
                      onClick={() => onSelectRow(absIdx, rowHunk?.idx)}
                    >
                      {(() => {
                        const isDelRow = t === "d";
                        const gNum = isDelRow ? oldN : (newN ?? oldN);
                        const gSide: "old" | "new" = isDelRow ? "old" : "new";
                        const hasMarker = Boolean(
                          primaryHint || isCommentOpen || rowPending.length > 0
                        );
                        return (
                          <td
                            className={`diff-num ${numCls} ${gNum ? "diff-num-clickable" : ""} ${
                              hasMarker ? "diff-num-has-marker" : ""
                            }`}
                            title={
                              gNum
                                ? `Click to comment on ${isDelRow ? "old " : ""}line ${gNum}`
                                : undefined
                            }
                            onClick={() => {
                              if (gNum) {
                                onOpenCommentOnLine(selectedFile, gNum, gSide, text);
                              }
                            }}
                          >
                            {renderGutterContent({
                              lineNum: gNum,
                              primaryHint,
                              rowHints,
                              hasCommentMarker: Boolean(isCommentOpen || rowPending.length > 0),
                              isAskComposer: Boolean(
                                isCommentOpen && commentTarget?.mode === "ask" && !editingCommentId
                              ),
                            })}
                          </td>
                        );
                      })()}
                      <td className={`diff-code ${wrapCls}`}>
                        <span className={`diff-sign ${signCls}`}>{sign}</span>
                        <span dangerouslySetInnerHTML={{ __html: rowHtml }} />
                        {primaryHint ? (
                          <button
                            type="button"
                            className={`hint-pill-btn ${
                              primaryHint.kind === "skip"
                                ? "hint-pill-skip"
                                : primaryHint.kind === "qa"
                                  ? "hint-pill-qa"
                                  : ""
                            }`}
                            onClick={() => {
                              const isRowOpen =
                                !hintsExpanded &&
                                rowHints.some((rh) => rh.hintIdx === activeHintIdx);
                              if (isRowOpen) onClearActiveHint();
                              else onFocusHint(primaryHint.hintIdx);
                            }}
                            title={`${primaryHint.kind === "skip" ? "Skip" : primaryHint.kind === "qa" ? "Q&A" : "Focus"} hint (i / h): ${primaryHint.text}`}
                          >
                            <IconHint size={10} />
                            {primaryHint.kind === "skip"
                              ? "skip"
                              : primaryHint.kind === "qa"
                                ? rowHints.filter((rh) => rh.kind === "qa").length > 1
                                  ? `Q&A (${rowHints.filter((rh) => rh.kind === "qa").length})`
                                  : "Q&A"
                                : "hint"}
                          </button>
                        ) : (
                          hunkIdx !== undefined &&
                          isMech &&
                          rowHunk && (
                            <span
                              className={`hunk-tag hunk-tag-${rowHunk.category}`}
                              title={rowHunk.detail ?? rowHunk.label}
                            >
                              {rowHunk.label}
                            </span>
                          )
                        )}
                      </td>
                    </tr>
                    {rowHints.length > 0 && renderInlineHintRows(rowHints, unifiedColSpan)}
                    {rowPending.length > 0 && renderInlinePendingComments(rowPending, unifiedColSpan)}
                    {isCommentOpen && renderCommentComposerRow(unifiedColSpan)}
                  </React.Fragment>
                );
              });
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}
