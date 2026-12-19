import React from "react";
import { IconChevronLeft, IconClose, IconRefresh } from "./Icons";
import { ToastStack } from "./ToastStack";
import type { DetectedRepoSummary, RecentReviewSummary } from "../types";
import type { ToastItem } from "../utils";

interface LauncherViewProps {
  toast: ToastItem | null;
  hasActiveReview: boolean;
  activeReviewKey?: string;
  canMessage: boolean;
  refreshing: boolean;
  switchingReview: boolean;
  error?: string;
  detectedRepos: readonly DetectedRepoSummary[];
  recentReviews: readonly RecentReviewSummary[];
  groupReviewsByProject: boolean;
  onBack: () => void;
  onRefresh: () => void;
  onRequestGuideFromAgent: () => void;
  onOpenRawRepo: (repoPath: string) => void;
  onOpenSavedReview: (reviewKey: string) => void;
  onDeleteSavedReview: (reviewKey: string) => void;
  onToggleGroupByProject: (grouped: boolean) => void;
  footer: React.ReactNode;
}

export function LauncherView({
  toast,
  hasActiveReview,
  activeReviewKey,
  canMessage,
  refreshing,
  switchingReview,
  error,
  detectedRepos,
  recentReviews,
  groupReviewsByProject,
  onBack,
  onRefresh,
  onRequestGuideFromAgent,
  onOpenRawRepo,
  onOpenSavedReview,
  onDeleteSavedReview,
  onToggleGroupByProject,
  footer,
}: LauncherViewProps) {
  const renderReviewCard = (rev: RecentReviewSummary) => {
    const isCurrent = hasActiveReview && rev.reviewKey === activeReviewKey;
    return (
      <div
        key={rev.reviewKey}
        className={`launcher-card launcher-review-card ${
          isCurrent ? "launcher-card-active" : ""
        }`}
      >
        <button
          type="button"
          className="launcher-card-main"
          disabled={switchingReview}
          onClick={() => onOpenSavedReview(rev.reviewKey)}
          title={`Open saved review: ${rev.title}`}
        >
          <div className="launcher-review-title truncate">{rev.title}</div>
          <div className="launcher-review-meta">
            {!groupReviewsByProject && rev.projectName && (
              <span className="badge">{rev.projectName}</span>
            )}
            {rev.conversationName && (
              <span className="badge badge-conv" title="Conversation">
                {rev.conversationName}
              </span>
            )}
          </div>
          <div className="subtitle truncate">
            {rev.repos.map((r) => `${r.name}@${r.branch}`).join(", ")} ·{" "}
            {rev.totals.files} files ·{" "}
            <span className="stat-add">+{rev.totals.added}</span>{" "}
            <span className="stat-del">-{rev.totals.deleted}</span>
          </div>
        </button>
        <button
          type="button"
          className="icon-btn"
          onClick={() => onDeleteSavedReview(rev.reviewKey)}
          title="Remove from history"
          aria-label="Remove from history"
        >
          <IconClose size={12} />
        </button>
      </div>
    );
  };

  const groupedByProject = groupReviewsByProject
    ? Array.from(
        recentReviews.reduce((map, rev) => {
          const proj = rev.projectName || rev.repos[0]?.name || "Workspace";
          const list = map.get(proj) ?? [];
          list.push(rev);
          map.set(proj, list);
          return map;
        }, new Map<string, RecentReviewSummary[]>())
      )
    : [];

  return (
    <div className="app-shell launcher-shell">
      <ToastStack toast={toast} />
      <div className="launcher-wrap">
        <div className="launcher-inner">
          <div className="launcher-hero">
            <div className="row-between" style={{ gap: 8 }}>
              <div className="title-main">Code Review Viewer</div>
              <div className="row-nowrap" style={{ gap: 6 }}>
                {hasActiveReview && (
                  <button
                    type="button"
                    className="btn"
                    onClick={onBack}
                    title="Back to current review (Esc)"
                  >
                    <IconChevronLeft size={13} /> Back
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-subtle"
                  disabled={refreshing || switchingReview}
                  onClick={onRefresh}
                  title="Refresh saved reviews and workspace repos"
                >
                  <IconRefresh size={13} />
                  {refreshing ? "Refreshing…" : "Refresh"}
                </button>
              </div>
            </div>
            <p className="subtitle" style={{ margin: 0 }}>
              {canMessage
                ? "No review guide has been generated for this conversation yet. Generate one below so chapters and reasoning match this chat — or pick a saved review."
                : "Pick a saved review session below, or ask your agent to prepare a code review in any conversation."}
            </p>
            {error && <p className="stat-del">{error}</p>}
            {canMessage && (
              <div className="row-wrap" style={{ marginTop: 4 }}>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={switchingReview}
                  onClick={onRequestGuideFromAgent}
                  title="Ask the agent to generate a structured review guide for this conversation"
                >
                  Generate Review Guide for This Conversation
                </button>
              </div>
            )}
          </div>

          {detectedRepos.length > 0 && (
            <section className="launcher-section">
              <div className="group-label">Live Workspace Diffs (No LLM Wait)</div>
              {detectedRepos.map((repo) => (
                <div key={repo.path} className="launcher-card">
                  <div style={{ minWidth: 0 }}>
                    <div className="file-name truncate">
                      {repo.name} <span className="badge">{repo.branch}</span>
                    </div>
                    <div className="subtitle truncate">
                      {repo.dirtyCount} uncommitted file{repo.dirtyCount === 1 ? "" : "s"} ·{" "}
                      {repo.path}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn btn-subtle"
                    disabled={switchingReview || repo.dirtyCount === 0}
                    onClick={() => onOpenRawRepo(repo.path)}
                    title={
                      repo.dirtyCount === 0
                        ? "No uncommitted changes in this repository"
                        : `Open live uncommitted diff for ${repo.name}`
                    }
                  >
                    {repo.dirtyCount === 0 ? "Clean" : "Open diff"}
                  </button>
                </div>
              ))}
            </section>
          )}

          {recentReviews.length > 0 && (
            <section className="launcher-section">
              <div className="row-between" style={{ gap: 8 }}>
                <div className="group-label" style={{ padding: 0 }}>
                  Recent Reviews ({recentReviews.length})
                </div>
                <div
                  className="segmented-control"
                  role="tablist"
                  aria-label="Group recent reviews"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={!groupReviewsByProject}
                    className={`segmented-btn ${
                      !groupReviewsByProject ? "segmented-btn-active" : ""
                    }`}
                    onClick={() => onToggleGroupByProject(false)}
                    title="Show flat chronological list"
                  >
                    Recent
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={groupReviewsByProject}
                    className={`segmented-btn ${
                      groupReviewsByProject ? "segmented-btn-active" : ""
                    }`}
                    onClick={() => onToggleGroupByProject(true)}
                    title="Group saved reviews by project"
                  >
                    By project
                  </button>
                </div>
              </div>

              {groupReviewsByProject
                ? groupedByProject.map(([projName, items]) => (
                    <div key={projName} className="launcher-project-group">
                      <div className="launcher-project-header">
                        <span>{projName}</span>
                        <span className="badge">{items.length}</span>
                      </div>
                      {items.map(renderReviewCard)}
                    </div>
                  ))
                : recentReviews.map(renderReviewCard)}
            </section>
          )}
        </div>
      </div>
      {footer}
    </div>
  );
}
