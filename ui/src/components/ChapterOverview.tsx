import React from "react";
import { IconChevronLeft, IconChevronRight, IconComment } from "./Icons";
import type { FileRole, ReviewChapter, ReviewFileItem, StageState } from "../types";

const ROLE_LABELS: Record<FileRole, string> = {
  core: "Core",
  plumbing: "Plumbing",
  test: "Test",
  infra: "Infra",
};

interface ChapterOverviewProps {
  chapter: ReviewChapter;
  chapterIndex: number;
  totalChapters: number;
  orderedFiles: ReviewFileItem[];
  reviewedKeys: ReadonlySet<string>;
  commentCountByFile: ReadonlyMap<string, number>;
  getStageState: (f: ReviewFileItem) => StageState;
  onOpenFile: (fileIdx: number) => void;
  onToggleReviewed: (file: ReviewFileItem) => void;
  onStartChapter: () => void;
  onStepChapter: (delta: 1 | -1) => void;
  scrollRef: React.RefObject<HTMLDivElement | null>;
}

export function ChapterOverview({
  chapter,
  chapterIndex,
  totalChapters,
  orderedFiles,
  reviewedKeys,
  commentCountByFile,
  getStageState,
  onOpenFile,
  onToggleReviewed,
  onStartChapter,
  onStepChapter,
  scrollRef,
}: ChapterOverviewProps) {
  const coreFiles = orderedFiles.filter((f) => f.role === "core");
  const otherFiles = orderedFiles.filter((f) => f.role !== "core");
  const doneCount = orderedFiles.filter((f) => reviewedKeys.has(f.fileKey)).length;
  const firstUndone = orderedFiles.find((f) => !reviewedKeys.has(f.fileKey));

  const sections: Array<{ label: string; value: string }> = [
    { label: "Goal", value: chapter.goal },
    { label: "Why this approach", value: chapter.why },
    { label: "How it works", value: chapter.how },
    { label: "Before → After", value: chapter.beforeAfter },
    { label: "Edge cases & invariants", value: chapter.edgeCases },
  ].filter((s) => Boolean(s.value && s.value.trim()));

  const renderRow = (f: ReviewFileItem) => {
    const isDone = reviewedKeys.has(f.fileKey);
    const st = getStageState(f);
    const cCount = commentCountByFile.get(f.fileKey) ?? 0;
    const slash = f.displayName.lastIndexOf("/");
    const dir = slash === -1 ? "" : f.displayName.slice(0, slash + 1);
    const fname = slash === -1 ? f.displayName : f.displayName.slice(slash + 1);

    return (
      <div key={f.fileKey} className="file-card">
        <input
          type="checkbox"
          className="file-check"
          checked={isDone}
          onChange={() => onToggleReviewed(f)}
          aria-label={`Mark ${f.basename} reviewed`}
        />
        <button
          type="button"
          className="file-open-btn"
          onClick={() => onOpenFile(f.idx)}
          title={`${f.repoName}/${f.path}`}
        >
          <div className="row-between">
            <span className="row-nowrap" style={{ minWidth: 0, flex: 1, gap: 6 }}>
              <span
                className={`role-dot role-dot-${f.role}`}
                title={ROLE_LABELS[f.role] ?? "File"}
              />
              <span className="file-path-wrap">
                {dir && <span className="file-path-dir">{dir}</span>}
                <span className={`file-path-file ${isDone ? "file-name-done" : ""}`}>
                  {fname}
                </span>
              </span>
            </span>
            <span
              className="row-nowrap"
              style={{ flexShrink: 0, fontSize: 11.5, gap: 4 }}
            >
              {cCount > 0 && (
                <span className="badge badge-comment">
                  <IconComment size={11} /> {cCount}
                </span>
              )}
              {st === "staged" && <span className="badge badge-staged">Staged</span>}
              {st === "partial" && <span className="badge badge-partial">Partial</span>}
              {f.gitKind === "NEW" ? (
                <span className="stat-add">+{f.added}</span>
              ) : f.gitKind === "DEL" ? (
                <span className="stat-del">-{f.deleted}</span>
              ) : (
                <>
                  <span className="stat-add">+{f.added}</span>
                  <span className="stat-del">-{f.deleted}</span>
                </>
              )}
            </span>
          </div>
          {f.note && <p className="file-note">{f.note}</p>}
        </button>
      </div>
    );
  };

  return (
    <div ref={scrollRef} className="diff-scroll">
      <div className="overview-wrap">
        <div className="overview-hero">
          <div className="row-between" style={{ flexWrap: "wrap", gap: 8 }}>
            <div className="row-wrap">
              <span className="badge">
                Chapter {chapterIndex + 1} / {totalChapters}
              </span>
              <span className="badge">
                {doneCount} / {orderedFiles.length} reviewed
              </span>
              <span style={{ fontSize: 12 }}>
                <span className="stat-add">+{chapter.added}</span>{" "}
                <span className="stat-del">-{chapter.deleted}</span>
              </span>
            </div>
            <div className="row-nowrap">
              {totalChapters > 1 && (
                <>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => onStepChapter(-1)}
                    title="Previous chapter ([)"
                  >
                    <IconChevronLeft size={13} /> Prev
                    <kbd className="btn-kbd desktop-kbd">[</kbd>
                  </button>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => onStepChapter(1)}
                    title="Next chapter (])"
                  >
                    Next <IconChevronRight size={13} />
                    <kbd className="btn-kbd desktop-kbd">]</kbd>
                  </button>
                </>
              )}
              {orderedFiles.length > 0 && (
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() =>
                    firstUndone ? onOpenFile(firstUndone.idx) : onStartChapter()
                  }
                  title="Start reviewing files in this chapter (j)"
                >
                  {doneCount > 0 && firstUndone
                    ? "Continue chapter"
                    : "Start chapter"}
                  <IconChevronRight size={13} />
                  <kbd className="btn-kbd btn-kbd-primary desktop-kbd">j</kbd>
                </button>
              )}
            </div>
          </div>

          <h2 className="overview-title">{chapter.title}</h2>

          {sections.length > 0 && (
            <div className="overview-grid">
              {sections.map((s) => (
                <div key={s.label} className="overview-card">
                  <div className="overview-card-label">{s.label}</div>
                  <p className="overview-card-text">{s.value}</p>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="overview-files">
          {coreFiles.length > 0 && (
            <section className="overview-file-group">
              <div className="group-label">Core Logic ({coreFiles.length})</div>
              {coreFiles.map(renderRow)}
            </section>
          )}
          {otherFiles.length > 0 && (
            <section className="overview-file-group">
              <div className="group-label">
                Plumbing, Infra &amp; Tests ({otherFiles.length})
              </div>
              {otherFiles.map(renderRow)}
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
