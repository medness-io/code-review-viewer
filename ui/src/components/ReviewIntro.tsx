import React from "react";
import { IconCheck, IconChevronRight } from "./Icons";
import type { RepoSummary, ReviewFileItem } from "../types";
import type { ChapterStepGroup } from "../walkthrough";

interface ReviewIntroProps {
  title: string;
  summary: string;
  repos: RepoSummary[];
  chapterGroups: ChapterStepGroup[];
  files: ReviewFileItem[];
  reviewedKeys: ReadonlySet<string>;
  totals: { files: number; added: number; deleted: number };
  excludedDirtyCount?: number;
  onOpenChapter: (chapterId: string) => void;
  onStartReview: () => void;
  footer?: React.ReactNode;
  scrollRef: React.RefObject<HTMLDivElement | null>;
}

function cleanTitle(title: string): string {
  return title.replace(/^\d+[.)]\s+/, "").trim() || title;
}

export function ReviewIntro({
  title,
  summary,
  repos,
  chapterGroups,
  files,
  reviewedKeys,
  totals,
  excludedDirtyCount = 0,
  onOpenChapter,
  onStartReview,
  footer,
  scrollRef,
}: ReviewIntroProps) {
  const totalFiles = files.length;
  const doneCount = files.filter((f) => reviewedKeys.has(f.fileKey)).length;
  const coreCount = files.filter((f) => f.role === "core").length;

  return (
    <div className="intro-shell">
      <div ref={scrollRef} className="diff-scroll">
        <div className="overview-wrap">
          <div className="overview-hero">
            <div className="row-between" style={{ flexWrap: "wrap", gap: 8 }}>
              <div className="row-wrap">
                <span className="badge">
                  {chapterGroups.length} chapter{chapterGroups.length === 1 ? "" : "s"}
                </span>
                <span className="badge">
                  {doneCount} / {totalFiles} reviewed
                </span>
                {coreCount > 0 && <span className="badge">{coreCount} core</span>}
                {excludedDirtyCount > 0 && (
                  <span
                    className="badge"
                    title="This review is scoped to specific files; other dirty files in the repository were excluded."
                  >
                    Scoped · {excludedDirtyCount} other dirty file
                    {excludedDirtyCount === 1 ? "" : "s"} excluded
                  </span>
                )}
                <span style={{ fontSize: 12 }}>
                  <span className="stat-add">+{totals.added}</span>{" "}
                  <span className="stat-del">-{totals.deleted}</span>
                </span>
              </div>

              {chapterGroups.length > 0 && (
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={onStartReview}
                  title="Jump into walkthrough (j)"
                >
                  {doneCount > 0 && doneCount < totalFiles
                    ? "Continue review"
                    : "Start review"}
                  <IconChevronRight size={13} />
                  <kbd className="btn-kbd btn-kbd-primary desktop-kbd">j</kbd>
                </button>
              )}
            </div>

            <h2 className="overview-title">{title}</h2>

            {summary && <p className="intro-summary">{summary}</p>}

            {repos.length > 0 && (
              <div className="row-wrap" style={{ marginTop: 2 }}>
                {repos.map((r) => (
                  <span key={r.id} className="badge">
                    {r.name}@{r.branch}
                    {r.baseRef && r.baseRef !== "HEAD" ? ` vs ${r.baseRef}` : ""}
                  </span>
                ))}
              </div>
            )}
          </div>

          <section className="overview-file-group">
            <div className="group-label">
              Changes &amp; Goals ({chapterGroups.length})
            </div>
            <div className="intro-chapter-list">
              {chapterGroups.map((g) => {
                const ch = g.chapter;
                const chFiles = g.orderedFileIndices.map((idx) => files[idx]);
                const chDone = chFiles.filter((f) => reviewedKeys.has(f.fileKey)).length;
                const chCore = chFiles.filter((f) => f.role === "core").length;
                const isAllDone = chFiles.length > 0 && chDone === chFiles.length;
                const goalText = ch.goal || ch.beforeAfter || ch.why || "";

                return (
                  <button
                    key={ch.id}
                    type="button"
                    className={`intro-chapter-card ${isAllDone ? "intro-chapter-card-done" : ""}`}
                    onClick={() => onOpenChapter(ch.id)}
                    title={`Open chapter overview: ${cleanTitle(ch.title)}`}
                  >
                    <div className="row-between" style={{ gap: 8 }}>
                      <span className="row-nowrap" style={{ minWidth: 0, flex: 1, gap: 8 }}>
                        <span
                          className={`intro-chapter-num ${isAllDone ? "intro-chapter-num-done" : ""}`}
                        >
                          {isAllDone ? <IconCheck size={11} /> : g.chapterIndex + 1}
                        </span>
                        <span className="intro-chapter-title truncate">
                          {cleanTitle(ch.title)}
                        </span>
                      </span>
                      <span className="row-nowrap" style={{ flexShrink: 0, gap: 6, fontSize: 11.5 }}>
                        {chCore > 0 && <span className="badge">{chCore} core</span>}
                        <span className="badge">
                          {chDone}/{chFiles.length}
                        </span>
                        <span>
                          <span className="stat-add">+{ch.added}</span>{" "}
                          <span className="stat-del">-{ch.deleted}</span>
                        </span>
                        <IconChevronRight size={13} />
                      </span>
                    </div>
                    {goalText && <p className="intro-chapter-goal">{goalText}</p>}
                  </button>
                );
              })}
            </div>
          </section>
        </div>
      </div>
      {footer}
    </div>
  );
}
