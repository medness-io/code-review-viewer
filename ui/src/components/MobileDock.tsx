import React from "react";
import {
  IconAsk,
  IconChapters,
  IconCheck,
  IconChevronDown,
  IconChevronLeft,
  IconChevronRight,
  IconChevronUp,
  IconCollapseAll,
  IconComment,
  IconExpandAll,
  IconFileFull,
  IconFolderTree,
  IconGitDiff,
  IconHint,
  IconNote,
  IconSidebarLeft,
  IconSwitch,
} from "./Icons";
import type { ActiveViewTarget, DiffScope, FileDiffResponse, ReviewFileItem, StageState } from "../types";
import type { NotesMode, SidebarViewMode } from "../utils";

export interface ReviewMobileDockProps {
  mobileHand: "left" | "right";
  activeTarget: ActiveViewTarget;
  selectedFile: ReviewFileItem | null;
  activeDiff?: FileDiffResponse | null;
  hunkCount: number;
  mechanicalCount: number;
  relevantHunkIndices: readonly number[];
  resolvedHintsCount: number;
  activeHintIdx: number;
  notesMode: NotesMode;
  syncDoneWithStage: boolean;
  canMessage: boolean;
  selectedStageState: StageState;
  isSelectedDone: boolean;
  stagingBusy: boolean;
  diffScope: DiffScope;
  showWholeFile: boolean;
  chapterIndex?: number;
  totalChapters: number;
  doneCount: number;
  totalFiles: number;
  onJumpHunk: (delta: 1 | -1) => void;
  onJumpRelevantHunk: (delta: 1 | -1) => void;
  onJumpHint: (delta: 1 | -1) => void;
  onCycleNotesMode: () => void;
  onToggleDone: () => void;
  onStepWalkthrough: (delta: 1 | -1) => void;
  onStepChapter: (delta: 1 | -1) => void;
  onStartReview: () => void;
  onToggleHand: () => void;
  onOpenSidebar: () => void;
  onToggleDiffScope: () => void;
  onOpenComment: () => void;
  onOpenAskWhy: () => void;
  onToggleWholeFile: () => void;
}

export function ReviewMobileDock({
  mobileHand,
  activeTarget,
  selectedFile,
  activeDiff,
  hunkCount,
  mechanicalCount,
  relevantHunkIndices,
  resolvedHintsCount,
  activeHintIdx,
  notesMode,
  syncDoneWithStage,
  canMessage,
  selectedStageState,
  isSelectedDone,
  stagingBusy,
  diffScope,
  showWholeFile,
  chapterIndex,
  totalChapters,
  doneCount,
  totalFiles,
  onJumpHunk,
  onJumpRelevantHunk,
  onJumpHint,
  onCycleNotesMode,
  onToggleDone,
  onStepWalkthrough,
  onStepChapter,
  onStartReview,
  onToggleHand,
  onOpenSidebar,
  onToggleDiffScope,
  onOpenComment,
  onOpenAskWhy,
  onToggleWholeFile,
}: ReviewMobileDockProps) {
  const useRelevant = mechanicalCount > 0 && relevantHunkIndices.length > 0;

  return (
    <nav
      className={`mobile-dock ${mobileHand === "left" ? "mobile-dock-left" : "mobile-dock-right"}`}
      aria-label="One-handed mobile review controls"
    >
      <div className="mobile-dock-primary">
        {selectedFile ? (
          <>
            {hunkCount > 0 && (
              <div className="mobile-dock-cluster">
                <button
                  type="button"
                  className="mobile-thumb-btn"
                  onClick={() => (useRelevant ? onJumpRelevantHunk(-1) : onJumpHunk(-1))}
                  title={useRelevant ? "Previous relevant change" : "Previous change"}
                  aria-label="Previous change"
                >
                  <IconChevronUp size={19} />
                </button>
                <span className="hunk-counter">
                  {useRelevant ? `${relevantHunkIndices.length}` : `${hunkCount}`}
                </span>
                <button
                  type="button"
                  className="mobile-thumb-btn"
                  onClick={() => (useRelevant ? onJumpRelevantHunk(1) : onJumpHunk(1))}
                  title={useRelevant ? "Next relevant change" : "Next change"}
                  aria-label="Next change"
                >
                  <IconChevronDown size={19} />
                </button>
              </div>
            )}

            {resolvedHintsCount > 0 && (
              <button
                type="button"
                className="mobile-thumb-btn icon-btn-hint"
                onClick={() => onJumpHint(1)}
                title="Jump to next review hint (h)"
                aria-label="Next review hint"
              >
                <IconHint size={19} />
                <span className="mobile-thumb-badge">
                  {activeHintIdx >= 0
                    ? `${activeHintIdx + 1}/${resolvedHintsCount}`
                    : resolvedHintsCount}
                </span>
              </button>
            )}

            <button
              type="button"
              className={`mobile-thumb-btn ${
                notesMode === "detailed"
                  ? "icon-btn-active icon-btn-notes-detailed"
                  : notesMode === "short"
                    ? "icon-btn-active"
                    : ""
              }`}
              onClick={onCycleNotesMode}
              title={`Review notes: ${notesMode} (tap to cycle hidden → short → detailed)`}
              aria-label={`Review notes: ${notesMode}`}
            >
              <IconNote size={19} />
              {notesMode === "detailed" && <span className="note-mode-plus">+</span>}
            </button>

            <button
              type="button"
              className={`mobile-thumb-btn mobile-thumb-labeled ${
                syncDoneWithStage && selectedStageState === "partial"
                  ? "btn-partial"
                  : isSelectedDone
                    ? "btn-active"
                    : ""
              }`}
              disabled={syncDoneWithStage && stagingBusy}
              onClick={onToggleDone}
              title={
                syncDoneWithStage
                  ? selectedStageState === "partial"
                    ? "Mark remaining changes done & stage"
                    : isSelectedDone
                      ? "Unmark done & unstage"
                      : "Mark done & stage"
                  : "Mark file done"
              }
            >
              <IconCheck size={17} />
              <span>
                {syncDoneWithStage && selectedStageState === "partial" ? "Done •" : "Done"}
              </span>
            </button>

            <button
              type="button"
              className="mobile-thumb-btn mobile-thumb-labeled btn-subtle"
              onClick={() => onStepWalkthrough(1)}
              title="Next file or chapter"
            >
              <span>Next</span>
              <IconChevronRight size={17} />
            </button>
          </>
        ) : activeTarget.kind === "chapter" && chapterIndex !== undefined ? (
          <>
            {totalChapters > 1 && (
              <div className="mobile-dock-cluster">
                <button
                  type="button"
                  className="mobile-thumb-btn"
                  onClick={() => onStepChapter(-1)}
                  title="Previous chapter"
                  aria-label="Previous chapter"
                >
                  <IconChevronLeft size={16} />
                </button>
                <span className="hunk-counter">
                  {chapterIndex + 1}/{totalChapters}
                </span>
                <button
                  type="button"
                  className="mobile-thumb-btn"
                  onClick={() => onStepChapter(1)}
                  title="Next chapter"
                  aria-label="Next chapter"
                >
                  <IconChevronRight size={16} />
                </button>
              </div>
            )}
            <button
              type="button"
              className="mobile-thumb-btn mobile-thumb-labeled btn-subtle"
              onClick={() => onStepWalkthrough(1)}
              title="Start reviewing files in this chapter"
            >
              <span>Start chapter</span>
              <IconChevronRight size={15} />
            </button>
          </>
        ) : (
          <button
            type="button"
            className="mobile-thumb-btn mobile-thumb-labeled btn-subtle"
            onClick={onStartReview}
            title="Start or continue review walkthrough"
          >
            <span>
              {doneCount > 0 && doneCount < totalFiles ? "Continue review" : "Start review"}
            </span>
            <IconChevronRight size={15} />
          </button>
        )}
      </div>

      <div className="mobile-dock-secondary">
        <button
          type="button"
          className="mobile-sec-btn"
          onClick={onToggleHand}
          title={
            mobileHand === "right"
              ? "Move thumb controls to left hand"
              : "Move thumb controls to right hand"
          }
          aria-label="Switch handedness"
        >
          <IconSwitch size={16} />
        </button>
        <button
          type="button"
          className="mobile-sec-btn"
          onClick={onOpenSidebar}
          title="Switch to files sidebar"
          aria-label="Files sidebar"
        >
          <IconSidebarLeft size={16} />
        </button>
        <button
          type="button"
          className="mobile-sec-btn"
          onClick={() => onStepWalkthrough(-1)}
          title="Previous file or chapter"
          aria-label="Previous step"
        >
          <IconChevronLeft size={16} />
        </button>
        {selectedFile && (
          <>
            {syncDoneWithStage && (
              <button
                type="button"
                className={`mobile-sec-btn ${
                  diffScope === "unstaged" ? "mobile-sec-btn-active" : ""
                }`}
                onClick={onToggleDiffScope}
                title={
                  diffScope === "unstaged"
                    ? "Showing Unstaged delta — tap for full HEAD diff"
                    : "Showing full HEAD diff — tap for Unstaged delta"
                }
                aria-label="Toggle Unstaged vs HEAD diff"
              >
                <IconGitDiff size={16} />
                {selectedStageState === "partial" && diffScope !== "unstaged" && (
                  <span className="mobile-sec-dot" />
                )}
              </button>
            )}
            <button
              type="button"
              className="mobile-sec-btn"
              onClick={onOpenComment}
              title="Add comment on cursor line"
              aria-label="Add comment"
            >
              <IconComment size={16} />
            </button>
            <button
              type="button"
              className="mobile-sec-btn"
              onClick={onOpenAskWhy}
              title={
                canMessage
                  ? "Ask why (inline Q&A on cursor line)"
                  : "Ask why (copy Q&A prompt for cursor line)"
              }
              aria-label="Ask why"
            >
              <IconAsk size={16} />
            </button>
            <button
              type="button"
              className={`mobile-sec-btn ${showWholeFile ? "mobile-sec-btn-active" : ""}`}
              disabled={activeDiff?.gitKind === "NEW" || activeDiff?.gitKind === "CLEAN"}
              onClick={onToggleWholeFile}
              title="Toggle Whole file view"
              aria-label="Toggle whole file"
            >
              <IconFileFull size={16} />
            </button>
          </>
        )}
      </div>
    </nav>
  );
}

interface SidebarMobileDockProps {
  mobileHand: "left" | "right";
  viewMode: SidebarViewMode;
  canToggleExpandAll: boolean;
  isAllCollapsed: boolean;
  searchActive: boolean;
  onGoToReview: () => void;
  onToggleHand: () => void;
  onToggleExpandAll: () => void;
  onToggleViewMode: () => void;
}

export function SidebarMobileDock({
  mobileHand,
  viewMode,
  canToggleExpandAll,
  isAllCollapsed,
  searchActive,
  onGoToReview,
  onToggleHand,
  onToggleExpandAll,
  onToggleViewMode,
}: SidebarMobileDockProps) {
  return (
    <nav
      className={`mobile-dock ${mobileHand === "left" ? "mobile-dock-left" : "mobile-dock-right"}`}
      aria-label="Mobile files navigation"
    >
      <div className="mobile-dock-primary">
        <button
          type="button"
          className="mobile-thumb-btn mobile-thumb-labeled mobile-thumb-primary"
          onClick={onGoToReview}
          title="Go to review pane"
          aria-label="Go to review"
        >
          Review <IconChevronRight size={15} />
        </button>
      </div>
      <div className="mobile-dock-secondary">
        <button
          type="button"
          className="mobile-sec-btn"
          onClick={onToggleHand}
          title={
            mobileHand === "right"
              ? "Move thumb controls to left hand"
              : "Move thumb controls to right hand"
          }
          aria-label="Switch handedness"
        >
          <IconSwitch size={16} />
        </button>
        {canToggleExpandAll && (
          <button
            type="button"
            className="mobile-sec-btn"
            disabled={searchActive}
            onClick={onToggleExpandAll}
            title={isAllCollapsed ? "Expand all" : "Collapse all"}
            aria-label={isAllCollapsed ? "Expand all" : "Collapse all"}
          >
            {isAllCollapsed ? <IconExpandAll size={16} /> : <IconCollapseAll size={16} />}
          </button>
        )}
        <button
          type="button"
          className="mobile-sec-btn"
          onClick={onToggleViewMode}
          title={
            viewMode === "tree" ? "Switch to Chapters view" : "Switch to File tree view"
          }
          aria-label="Toggle Tree or Chapters"
        >
          {viewMode === "tree" ? <IconChapters size={16} /> : <IconFolderTree size={16} />}
        </button>
      </div>
    </nav>
  );
}
