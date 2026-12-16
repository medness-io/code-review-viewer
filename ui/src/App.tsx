import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  App as McpApp,
  applyDocumentTheme,
  applyHostStyleVariables,
} from "@modelcontextprotocol/ext-apps";
import { z } from "zod";
import { ChapterOverview } from "./components/ChapterOverview";
import { ReviewIntro } from "./components/ReviewIntro";
import {
  IconCheck,
  IconChevronDown,
  IconChevronLeft,
  IconChevronRight,
  IconChevronUp,
  IconClose,
  IconCollapseAll,
  IconComment,
  IconExpandAll,
  IconExternal,
  IconFileFull,
  IconHint,
  IconKeyboard,
  IconNote,
  IconPlus,
  IconRefresh,
  IconSettings,
  IconSidebarLeft,
  IconSkipForward,
  IconSliders,
  IconSwitch,
  IconWrap,
} from "./components/Icons";
import { SubmitReviewModal } from "./components/SubmitReviewModal";
import { formatBatchReviewMessage, formatSingleComment } from "./comments";
import {
  buildSplitPairs,
  buildVisibleSegments,
  GAP_UNFOLD_STEP,
  type DiffSegment,
  type GapExpansion,
} from "./diff";
import { applyFindMarksToHtml, findDiffMatches } from "./find";
import { resolveFileHints, type ResolvedHint } from "./hints";
import { classifyFileHunks } from "./hunks";
import { buildHighlightedDiffRows, detectLanguage } from "./syntax";
import { buildFileTree, type TreeNode } from "./tree";
import {
  buildChapterGroups,
  buildWalkthroughSteps,
  findNextAdvanceStep,
  findNextUndoneStep,
  findStepIndex,
  getAdjacentChapterTarget,
  getAdjacentStep,
  getAncestorDirIds,
} from "./walkthrough";
import type {
  ActiveViewTarget,
  DetectedRepoSummary,
  DiffScope,
  FileDiffResponse,
  FileRole,
  PendingComment,
  RecentReviewSummary,
  ReviewFileItem,
  ReviewPayload,
  StageState,
} from "./types";

type FilterKind = "all" | FileRole | "unreviewed" | "staged";
type LayoutMode = "auto" | "unified" | "split";
type SidebarViewMode = "tree" | "chapters";
type NotesMode = "hidden" | "short" | "detailed";

interface CommentTarget {
  fileKey: string;
  path: string;
  line: number;
  side: "old" | "new";
  codeSnippet?: string;
}

const ROLE_META: Record<FileRole, { label: string }> = {
  core: { label: "Core" },
  plumbing: { label: "Plumbing" },
  test: { label: "Test" },
  infra: { label: "Infra" },
};

const TOGGLE_PANE_SCHEMA = z.object({ isError: z.boolean().optional() }).passthrough();

const SHORTCUT_ITEMS: Array<{ keys: string[]; label: string }> = [
  { keys: ["j", "k"], label: "Next / previous step (chapter overview & files)" },
  { keys: ["[", "]"], label: "Previous / next chapter" },
  { keys: ["o"], label: "Jump to current chapter overview" },
  { keys: ["g"], label: "Go to next undone (unreviewed) file" },
  { keys: ["n", "p"], label: "Next / previous change (hunk) in file" },
  { keys: ["Shift", "N / P"], label: "Next / previous relevant change (skips renames, imports, fmt, skip hints)" },
  { keys: ["h", "Shift+H"], label: "Next / previous inline review hint (syncs hunk cursor)" },
  { keys: ["i"], label: "Toggle inline review hints open / closed" },
  { keys: ["Cmd/Ctrl", "F"], label: "Find in current file diff (Enter / Shift+Enter for next / prev)" },
  { keys: ["↑", "↓"], label: "Scroll diff or overview (PgUp / PgDn for page)" },
  { keys: ["←", "→"], label: "Horizontal scroll (when Wrap is Off)" },
  { keys: ["d"], label: "Toggle Mark done (reviewed)" },
  { keys: ["s"], label: "Stage / Stage rest / unstage current file" },
  { keys: ["c"], label: "Add comment on focused change" },
  { keys: ["Shift", "S"], label: "Open Submit Review batch comments" },
  { keys: ["u"], label: "Toggle Unstaged (vs staged) / vs HEAD diff" },
  { keys: ["w"], label: "Toggle Whole file view" },
  { keys: ["Shift", "↑ / ↓"], label: "Unfold 10 lines above / below focused change" },
  { keys: ["Cmd/Ctrl+Shift", "↑ / ↓"], label: "Unfold entire section above / below focused change" },
  { keys: ["z"], label: "Collapse / expand top controls toolbar" },
  { keys: ["r", "Shift+R"], label: "Toggle Review notes (hidden / short) · Shift+R for detailed" },
  { keys: ["b"], label: "Collapse / expand sidebar (or switch pane in narrow view)" },
  { keys: ["t"], label: "Toggle Tree / Chapters sidebar view" },
  { keys: ["?"], label: "Show / hide keyboard shortcuts" },
  { keys: ["Esc"], label: "Close modal / dropdown / comment box" },
];

const IS_MAC =
  typeof navigator !== "undefined" && /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent);
const MOD_ADD_LABEL = IS_MAC ? "⌘↵" : "Ctrl+↵";
const MOD_SEND_LABEL = IS_MAC ? "⌘⇧↵" : "Ctrl+⇧↵";
const SPONSOR_URL = "https://github.com/sponsors/medness-io";
const REPO_URL = "https://github.com/medness-io/code-review-viewer";
const FEEDBACK_URL = "https://github.com/medness-io/code-review-viewer/issues/new/choose";

function cleanChapterTitle(title: string): string {
  return title.replace(/^\d+[.)]\s+/, "").trim() || title;
}

function splitFileNotes(
  note: string,
  detail?: string
): { shortText: string; detailText: string } {
  const cleanNote = (note || "").trim();
  const cleanDetail = (detail || "").trim();
  if (cleanDetail) {
    return { shortText: cleanNote, detailText: cleanDetail };
  }
  if (!cleanNote) return { shortText: "", detailText: "" };
  const nlIdx = cleanNote.indexOf("\n");
  if (nlIdx > 0) {
    return {
      shortText: cleanNote.slice(0, nlIdx).trim(),
      detailText: cleanNote.slice(nlIdx + 1).trim(),
    };
  }
  const sentenceMatch = cleanNote.match(/^(.+?[.!?])\s+(.+)$/);
  if (sentenceMatch) {
    return {
      shortText: sentenceMatch[1].trim(),
      detailText: sentenceMatch[2].trim(),
    };
  }
  return { shortText: cleanNote, detailText: "" };
}

function splitDisplayPath(repoName: string, relPath: string): { dir: string; file: string } {
  const full = `${repoName}/${relPath}`;
  const slash = full.lastIndexOf("/");
  if (slash === -1) return { dir: "", file: full };
  return { dir: full.slice(0, slash + 1), file: full.slice(slash + 1) };
}

function toFileUri(absPath: string): string {
  const normalized = absPath.replace(/\\/g, "/");
  const withLeadingSlash = normalized.startsWith("/") ? normalized : `/${normalized}`;
  const encoded = withLeadingSlash
    .split("/")
    .map((segment, idx) =>
      idx === 1 && /^[A-Za-z]:$/.test(segment) ? segment : encodeURIComponent(segment)
    )
    .join("/");
  return `file://${encoded}`;
}

export function App() {
  const appRef = useRef<McpApp | null>(null);
  const diffScrollRef = useRef<HTMLDivElement | null>(null);
  const diffTableWrapRef = useRef<HTMLDivElement | null>(null);
  const sidebarScrollRef = useRef<HTMLDivElement | null>(null);
  const lastActiveTargetRef = useRef<ActiveViewTarget | null>(null);
  const findInputRef = useRef<HTMLInputElement | null>(null);

  const [payload, setPayload] = useState<ReviewPayload | null>(null);
  const [loadingInitial, setLoadingInitial] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [canMessage, setCanMessage] = useState(false);

  const [filter, setFilter] = useState<FilterKind>("all");
  const [search, setSearch] = useState("");
  const [activeTarget, setActiveTarget] = useState<ActiveViewTarget | null>(null);
  const [reviewedKeys, setReviewedKeys] = useState<Set<string>>(new Set());
  const [stageStates, setStageStates] = useState<Record<string, StageState>>({});
  const [stagingBusy, setStagingBusy] = useState(false);

  const [layoutMode, setLayoutMode] = useState<LayoutMode>("auto");
  const [diffScope, setDiffScope] = useState<DiffScope>("head");
  const [showWholeFile, setShowWholeFile] = useState(false);
  const [wrapLines, setWrapLines] = useState(true);
  const [viewportWidth, setViewportWidth] = useState<number>(() =>
    typeof window !== "undefined" ? window.innerWidth : 1024
  );

  const [diffCache, setDiffCache] = useState<Record<string, FileDiffResponse>>({});
  const [loadingDiffKey, setLoadingDiffKey] = useState<string | null>(null);
  const [diffError, setDiffError] = useState<string | null>(null);
  const [gapExpansions, setGapExpansions] = useState<Map<string, GapExpansion>>(new Map());
  const [collapsedChapters, setCollapsedChapters] = useState<Set<string>>(new Set());
  const [viewMode, setViewMode] = useState<SidebarViewMode>("tree");
  const [collapsedDirs, setCollapsedDirs] = useState<Set<string>>(new Set());
  const [sidebarWidth, setSidebarWidth] = useState<number>(300);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(false);
  const [resizing, setResizing] = useState<boolean>(false);
  const [showLauncher, setShowLauncher] = useState<boolean>(false);
  const [settingsOpen, setSettingsOpen] = useState<boolean>(false);
  const [syncDoneWithStage, setSyncDoneWithStage] = useState<boolean>(false);
  const [autoAdvanceOnDone, setAutoAdvanceOnDone] = useState<boolean>(true);
  const [mobileHand, setMobileHand] = useState<"left" | "right">("right");
  const [chapterMenuOpen, setChapterMenuOpen] = useState<boolean>(false);
  const [recentReviews, setRecentReviews] = useState<RecentReviewSummary[]>([]);
  const [detectedRepos, setDetectedRepos] = useState<DetectedRepoSummary[]>([]);
  const [switchingReview, setSwitchingReview] = useState<boolean>(false);

  const [controlsCollapsed, setControlsCollapsed] = useState<boolean>(() =>
    typeof window !== "undefined" ? window.innerWidth < 640 : false
  );
  const [notesMode, setNotesMode] = useState<NotesMode>("short");
  const [activeHunkIdx, setActiveHunkIdx] = useState<number>(-1);
  const [activeHintIdx, setActiveHintIdx] = useState<number>(-1);
  const [hintsExpanded, setHintsExpanded] = useState<boolean>(false);
  const [shortcutsOpen, setShortcutsOpen] = useState<boolean>(false);
  const [findOpen, setFindOpen] = useState<boolean>(false);
  const [findQuery, setFindQuery] = useState<string>("");
  const [findCaseSensitive, setFindCaseSensitive] = useState<boolean>(false);
  const [findMatchIdx, setFindMatchIdx] = useState<number>(0);

  // Batch review comments state
  const [pendingComments, setPendingComments] = useState<PendingComment[]>([]);
  const [commentTarget, setCommentTarget] = useState<CommentTarget | null>(null);
  const [editingCommentId, setEditingCommentId] = useState<string | null>(null);
  const [commentDraft, setCommentDraft] = useState("");
  const [sendingComment, setSendingComment] = useState(false);
  const [submitModalOpen, setSubmitModalOpen] = useState(false);
  const [reviewSummaryDraft, setReviewSummaryDraft] = useState("");
  const [submittingReview, setSubmittingReview] = useState(false);

  const [toast, setToast] = useState<string | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 3200);
  }, []);

  const applyReviewPayload = useCallback((next: ReviewPayload | null) => {
    setLoadingInitial(false);
    setPayload(next);
    if (next?.recentReviews) setRecentReviews(next.recentReviews);
    if (next?.detectedRepos) setDetectedRepos(next.detectedRepos);
    setReviewedKeys(new Set(next?.reviewedKeys ?? []));
    setPendingComments(next?.pendingComments ?? []);
    if (next?.settings) {
      if (typeof next.settings.syncDoneWithStage === "boolean") {
        setSyncDoneWithStage(next.settings.syncDoneWithStage);
      }
      if (typeof next.settings.autoAdvanceOnDone === "boolean") {
        setAutoAdvanceOnDone(next.settings.autoAdvanceOnDone);
      }
      if (next.settings.mobileHand === "left" || next.settings.mobileHand === "right") {
        setMobileHand(next.settings.mobileHand);
      }
    }
    const nextStages: Record<string, StageState> = {};
    for (const f of next?.files ?? []) {
      if (f.stageState) nextStages[f.fileKey] = f.stageState;
    }
    setStageStates(nextStages);
    setDiffCache({});
    setGapExpansions(new Map());
    setCommentTarget(null);
    setEditingCommentId(null);
    setCommentDraft("");
    setSettingsOpen(false);
    setShowLauncher(false);
    setChapterMenuOpen(false);
    setActiveHunkIdx(-1);

    if (next && !next.empty && (next.files?.length ?? 0) > 0) {
      const nextChapters = next.chapters ?? [];
      const nextFiles = next.files ?? [];
      setActiveTarget((prev) => {
        if (prev?.kind === "intro") return prev;
        if (prev?.kind === "file" && prev.fileIdx < nextFiles.length) return prev;
        if (
          prev?.kind === "chapter" &&
          nextChapters.some((c) => c.id === prev.chapterId)
        ) {
          return prev;
        }
        if (typeof window !== "undefined" && window.innerWidth >= 720) {
          return { kind: "intro" };
        }
        return null;
      });
    } else {
      setActiveTarget(null);
    }
  }, []);

  useEffect(() => {
    const onResize = () => setViewportWidth(window.innerWidth);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  useEffect(() => {
    const app = new McpApp({ name: "Code Review Viewer", version: "1.0.0" }, {});
    appRef.current = app;

    app.ontoolinput = () => {
      setLoadingInitial(true);
    };

    app.ontoolresult = (result) => {
      const sc = result?.structuredContent as ReviewPayload | undefined;
      applyReviewPayload(sc ?? { empty: true });
    };

    app.onhostcontextchanged = (ctx) => {
      if (ctx.theme) applyDocumentTheme(ctx.theme);
      if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
    };

    app
      .connect()
      .then(() => {
        const ctx = app.getHostContext();
        if (ctx?.theme) applyDocumentTheme(ctx.theme);
        if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
        const caps = app.getHostCapabilities();
        setCanMessage(Boolean((caps as Record<string, unknown> | undefined)?.message));
      })
      .catch((err) => {
        setLoadingInitial(false);
        setDiffError(err instanceof Error ? err.message : String(err));
      });
  }, [applyReviewPayload]);

  const files = useMemo(() => payload?.files ?? [], [payload]);
  const chapters = useMemo(() => payload?.chapters ?? [], [payload]);
  const multiRepo = (payload?.repos?.length ?? 1) > 1;

  const selectedFile: ReviewFileItem | null =
    activeTarget?.kind === "file" && activeTarget.fileIdx < files.length
      ? files[activeTarget.fileIdx]
      : null;

  // 3-tier responsive layout:
  // 1) >=720px: show BOTH sidebar & diff pane (Auto picks Split only when diff pane >=700px, else 1-col Unified)
  // 2) <720px: true single-pane mode (either sidebar or diff pane)
  const isDualPane = viewportWidth >= 720;
  const effectiveSidebarWidth = Math.max(
    220,
    Math.min(sidebarWidth, Math.floor(viewportWidth * 0.42))
  );
  const diffPaneWidth =
    isDualPane && !sidebarCollapsed
      ? viewportWidth - effectiveSidebarWidth
      : viewportWidth;
  const effectiveLayout: "unified" | "split" =
    layoutMode === "unified"
      ? "unified"
      : layoutMode === "split"
        ? "split"
        : diffPaneWidth >= 700
          ? "split"
          : "unified";

  useEffect(() => {
    const reviewKey = payload?.reviewKey;
    if (!reviewKey) return;
    const syncState = async () => {
      const app = appRef.current;
      if (!app) return;
      try {
        const res = await app.callServerTool({
          name: "get_review_state",
          arguments: { review_key: reviewKey },
        });
        const sc = res?.structuredContent as
          | { reviewedKeys?: string[]; pendingComments?: PendingComment[] }
          | undefined;
        if (sc?.reviewedKeys) {
          setReviewedKeys(new Set(sc.reviewedKeys));
        }
        if (Array.isArray(sc?.pendingComments)) {
          setPendingComments(sc.pendingComments);
        }
      } catch {
        // Ignore transient sync errors on focus.
      }
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        void syncState();
      }
    };
    const onFocus = () => void syncState();
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [payload?.reviewKey]);

  const loadDiffForFile = useCallback(
    async (file: ReviewFileItem, scope: DiffScope, force = false) => {
      const cacheKey = `${file.fileKey}::${scope}`;
      if (!force && diffCache[cacheKey]) return;
      const app = appRef.current;
      if (!app) return;

      setLoadingDiffKey(cacheKey);
      setDiffError(null);
      try {
        const res = await app.callServerTool({
          name: "get_file_diff",
          arguments: {
            repo_path: file.repoPath,
            file_path: file.path,
            base_ref: file.baseRef,
            scope,
          },
        });
        const sc = res?.structuredContent as FileDiffResponse | undefined;
        if (!sc) {
          throw new Error("Empty diff response from server.");
        }
        setDiffCache((prev) => ({ ...prev, [cacheKey]: sc }));
      } catch (err) {
        setDiffError(err instanceof Error ? err.message : String(err));
      } finally {
        setLoadingDiffKey((prev) => (prev === cacheKey ? null : prev));
      }
    },
    [diffCache]
  );

  useEffect(() => {
    if (selectedFile) {
      void loadDiffForFile(selectedFile, diffScope);
    }
  }, [selectedFile, diffScope, loadDiffForFile]);

  const getStageState = useCallback(
    (f: ReviewFileItem): StageState => stageStates[f.fileKey] ?? f.stageState ?? "unstaged",
    [stageStates]
  );

  // When Sync Done with Git Stage is enabled, already-staged files automatically count as Done,
  // and partially staged files (edited after staging) pop back to Undone until re-staged.
  const effectiveDoneKeys = useMemo(() => {
    if (!syncDoneWithStage) return reviewedKeys;
    const set = new Set<string>();
    for (const f of files) {
      const st = getStageState(f);
      if (st === "staged" || (st === "clean" && reviewedKeys.has(f.fileKey))) {
        set.add(f.fileKey);
      }
    }
    return set;
  }, [files, getStageState, reviewedKeys, syncDoneWithStage]);

  const fileMatchesFilter = useCallback(
    (f: ReviewFileItem) => {
      if (filter === "unreviewed" && effectiveDoneKeys.has(f.fileKey)) return false;
      if (filter === "staged") {
        const st = getStageState(f);
        if (st !== "staged" && st !== "partial") return false;
      }
      if (filter !== "all" && filter !== "unreviewed" && filter !== "staged" && f.role !== filter) {
        return false;
      }
      if (search.trim()) {
        const q = search.trim().toLowerCase();
        const hay = `${f.displayName} ${f.note} ${f.chapterTitle}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    },
    [effectiveDoneKeys, filter, getStageState, search]
  );

  const visibleFiles = useMemo(
    () => files.filter(fileMatchesFilter),
    [files, fileMatchesFilter]
  );
  const visibleFileIdxSet = useMemo(
    () => new Set(visibleFiles.map((f) => f.idx)),
    [visibleFiles]
  );

  const chapterGroups = useMemo(
    () => buildChapterGroups(chapters, files, visibleFileIdxSet),
    [chapters, files, visibleFileIdxSet]
  );
  const walkthroughSteps = useMemo(
    () => buildWalkthroughSteps(chapterGroups),
    [chapterGroups]
  );

  const fileTree = useMemo(
    () => buildFileTree(visibleFiles, multiRepo),
    [visibleFiles, multiRepo]
  );

  const allDirIds = useMemo(() => {
    const ids: string[] = [];
    const walk = (nodes: TreeNode[]) => {
      for (const node of nodes) {
        if (node.kind === "dir") {
          ids.push(node.id);
          walk(node.children);
        }
      }
    };
    walk(fileTree);
    return ids;
  }, [fileTree]);

  const allChapterIds = useMemo(
    () => chapterGroups.map((g) => g.chapter.id),
    [chapterGroups]
  );

  const canToggleExpandAll =
    viewMode === "tree" ? allDirIds.length > 0 : allChapterIds.length > 0;

  const isAllCollapsed =
    !search.trim() &&
    (viewMode === "tree"
      ? allDirIds.length > 0 && allDirIds.every((id) => collapsedDirs.has(id))
      : allChapterIds.length > 0 && allChapterIds.every((id) => collapsedChapters.has(id)));

  const handleToggleExpandCollapseAll = useCallback(() => {
    if (viewMode === "tree") {
      setCollapsedDirs(isAllCollapsed ? new Set() : new Set(allDirIds));
    } else {
      setCollapsedChapters(isAllCollapsed ? new Set() : new Set(allChapterIds));
    }
  }, [allChapterIds, allDirIds, isAllCollapsed, viewMode]);

  const commentCountByFile = useMemo(() => {
    const map = new Map<string, number>();
    for (const c of pendingComments) {
      map.set(c.fileKey, (map.get(c.fileKey) ?? 0) + 1);
    }
    return map;
  }, [pendingComments]);

  const navigateToTarget = useCallback((target: ActiveViewTarget | null) => {
    setActiveTarget(target);
    setActiveHunkIdx(-1);
    setActiveHintIdx(-1);
    setCommentTarget(null);
    setEditingCommentId(null);
    setCommentDraft("");
    setSettingsOpen(false);
    setShowLauncher(false);
    setChapterMenuOpen(false);
    if (diffScrollRef.current) {
      diffScrollRef.current.scrollTop = 0;
    }
  }, []);

  const openFile = useCallback(
    (idx: number) => {
      navigateToTarget({ kind: "file", fileIdx: idx });
    },
    [navigateToTarget]
  );

  const openChapterOverview = useCallback(
    (chapterId: string) => {
      navigateToTarget({ kind: "chapter", chapterId });
    },
    [navigateToTarget]
  );

  // Auto-expand collapsed ancestor directories and scroll the active file into view in the Tree.
  useEffect(() => {
    if (!selectedFile || viewMode !== "tree") return;
    const ancestors = getAncestorDirIds(selectedFile, multiRepo);
    if (ancestors.length > 0) {
      setCollapsedDirs((prev) => {
        let changed = false;
        const next = new Set(prev);
        for (const id of ancestors) {
          if (next.has(id)) {
            next.delete(id);
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    }
    const raf = window.requestAnimationFrame(() => {
      const container = sidebarScrollRef.current;
      if (!container) return;
      const rows = container.querySelectorAll<HTMLElement>("[data-tree-file-key]");
      for (const row of rows) {
        if (row.dataset.treeFileKey === selectedFile.fileKey) {
          row.scrollIntoView({ block: "nearest" });
          break;
        }
      }
    });
    return () => window.cancelAnimationFrame(raf);
  }, [multiRepo, selectedFile, viewMode]);

  const currentChapterId: string | null = useMemo(() => {
    if (activeTarget?.kind === "chapter") return activeTarget.chapterId;
    if (selectedFile) return selectedFile.chapterId;
    return chapterGroups[0]?.chapter.id ?? null;
  }, [activeTarget, chapterGroups, selectedFile]);

  const currentChapterGroup = useMemo(
    () =>
      chapterGroups.find((g) => g.chapter.id === currentChapterId) ??
      chapterGroups[0] ??
      null,
    [chapterGroups, currentChapterId]
  );

  const currentStepIdx = useMemo(
    () => findStepIndex(walkthroughSteps, activeTarget),
    [walkthroughSteps, activeTarget]
  );
  const currentStep = currentStepIdx >= 0 ? walkthroughSteps[currentStepIdx] : null;

  const stepWalkthrough = useCallback(
    (delta: 1 | -1) => {
      const next = getAdjacentStep(walkthroughSteps, activeTarget, delta);
      if (next) navigateToTarget(next);
    },
    [activeTarget, navigateToTarget, walkthroughSteps]
  );

  const stepChapter = useCallback(
    (delta: 1 | -1) => {
      const next = getAdjacentChapterTarget(chapterGroups, currentChapterId, delta);
      if (next) navigateToTarget(next);
    },
    [chapterGroups, currentChapterId, navigateToTarget]
  );

  const jumpToCurrentOverview = useCallback(() => {
    if (currentChapterGroup) {
      openChapterOverview(currentChapterGroup.chapter.id);
    }
  }, [currentChapterGroup, openChapterOverview]);

  const jumpToNextUndone = useCallback(() => {
    const next = findNextUndoneStep(walkthroughSteps, files, effectiveDoneKeys, activeTarget);
    if (next) {
      navigateToTarget(next);
    } else {
      showToast("All visible files are marked done.");
    }
  }, [activeTarget, effectiveDoneKeys, files, navigateToTarget, showToast, walkthroughSteps]);

  const setFileReviewedManual = useCallback(
    async (fileKey: string, nextChecked: boolean) => {
      setReviewedKeys((prev) => {
        const copy = new Set(prev);
        if (nextChecked) copy.add(fileKey);
        else copy.delete(fileKey);
        return copy;
      });

      const app = appRef.current;
      const reviewKey = payload?.reviewKey;
      if (!app || !reviewKey) return;
      try {
        const res = await app.callServerTool({
          name: "set_file_reviewed",
          arguments: {
            review_key: reviewKey,
            file_key: fileKey,
            reviewed: nextChecked,
          },
        });
        const sc = res?.structuredContent as { reviewedKeys?: string[] } | undefined;
        if (sc?.reviewedKeys) {
          setReviewedKeys(new Set(sc.reviewedKeys));
        }
      } catch {
        // Optimistic state stays visible; will reconcile on next refresh.
      }
    },
    [payload?.reviewKey]
  );

  const toggleMobileHand = useCallback(async () => {
    const nextHand: "left" | "right" = mobileHand === "right" ? "left" : "right";
    setMobileHand(nextHand);
    const app = appRef.current;
    if (!app) return;
    try {
      await app.callServerTool({
        name: "save_settings",
        arguments: { settings: { mobileHand: nextHand } },
      });
    } catch {
      // Kept locally for this session.
    }
  }, [mobileHand]);

  const toggleSyncDoneWithStage = useCallback(async () => {
    const nextVal = !syncDoneWithStage;
    setSyncDoneWithStage(nextVal);
    showToast(
      nextVal
        ? "Sync Done ↔ Git Stage: ON (staged files count as Done)"
        : "Sync Done ↔ Git Stage: OFF (Done is manual)"
    );
    const app = appRef.current;
    if (!app) return;
    try {
      await app.callServerTool({
        name: "save_settings",
        arguments: { settings: { syncDoneWithStage: nextVal } },
      });
    } catch {
      // Optimistic toggle remains active in session.
    }
  }, [showToast, syncDoneWithStage]);

  const toggleAutoAdvanceOnDone = useCallback(async () => {
    const nextVal = !autoAdvanceOnDone;
    setAutoAdvanceOnDone(nextVal);
    showToast(
      nextVal
        ? "Auto-advance on Done / Stage: ON"
        : "Auto-advance on Done / Stage: OFF"
    );
    const app = appRef.current;
    if (!app) return;
    try {
      await app.callServerTool({
        name: "save_settings",
        arguments: { settings: { autoAdvanceOnDone: nextVal } },
      });
    } catch {
      // Optimistic toggle remains active in session.
    }
  }, [autoAdvanceOnDone, showToast]);

  const advanceAfterCompletingFile = useCallback(
    (completedFileKey: string) => {
      if (!autoAdvanceOnDone || selectedFile?.fileKey !== completedFileKey) return;
      const doneAfter = new Set(effectiveDoneKeys);
      doneAfter.add(completedFileKey);
      const next = findNextAdvanceStep(
        walkthroughSteps,
        chapterGroups,
        files,
        doneAfter,
        activeTarget
      );
      if (next) {
        navigateToTarget(next);
      } else {
        showToast("All visible files reviewed!");
      }
    },
    [
      activeTarget,
      autoAdvanceOnDone,
      chapterGroups,
      effectiveDoneKeys,
      files,
      navigateToTarget,
      selectedFile?.fileKey,
      showToast,
      walkthroughSteps,
    ]
  );

  const persistPendingComments = useCallback(
    async (nextComments: PendingComment[]) => {
      setPendingComments(nextComments);
      const app = appRef.current;
      const reviewKey = payload?.reviewKey;
      if (!app || !reviewKey) return;
      try {
        const res = await app.callServerTool({
          name: "save_review_comments",
          arguments: { review_key: reviewKey, comments: nextComments },
        });
        const sc = res?.structuredContent as
          | { pendingComments?: PendingComment[] }
          | undefined;
        if (sc?.pendingComments) {
          setPendingComments(sc.pendingComments);
        }
      } catch {
        // Keep optimistic drafts visible in UI even if persistence fails.
      }
    },
    [payload?.reviewKey]
  );

  const runStageAction = useCallback(
    async (
      action: "stage" | "unstage",
      targetFiles: ReviewFileItem[],
      allowPartial = false
    ) => {
      const app = appRef.current;
      if (!app || targetFiles.length === 0) return;
      setStagingBusy(true);
      try {
        const res = await app.callServerTool({
          name: "stage_files",
          arguments: {
            action,
            allow_partial: allowPartial,
            files: targetFiles.map((f) => ({
              repoPath: f.repoPath,
              path: f.path,
              fileKey: f.fileKey,
            })),
          },
        });
        const sc = res?.structuredContent as
          | {
              changedCount?: number;
              skippedPartial?: string[];
              errors?: string[];
              stageStates?: Record<string, StageState>;
            }
          | undefined;
        if (sc?.stageStates) {
          setStageStates((prev) => ({ ...prev, ...sc.stageStates }));

          // Invalidate cached diffs for touched files so Unstaged / Staged scopes refresh immediately.
          const touched = new Set(Object.keys(sc.stageStates));
          setDiffCache((prev) => {
            const next: Record<string, FileDiffResponse> = {};
            for (const [k, v] of Object.entries(prev)) {
              const fileKey = k.slice(0, k.lastIndexOf("::"));
              if (!touched.has(fileKey)) next[k] = v;
            }
            return next;
          });

          // Staging a file implies it has been reviewed, so auto-mark newly staged files as done.
          if (action === "stage") {
            const toMarkDone = targetFiles
              .map((f) => f.fileKey)
              .filter((k) => sc.stageStates?.[k] === "staged" && !reviewedKeys.has(k));
            if (toMarkDone.length > 0) {
              setReviewedKeys((prev) => {
                const copy = new Set(prev);
                for (const k of toMarkDone) copy.add(k);
                return copy;
              });
              const reviewKey = payload?.reviewKey;
              if (reviewKey) {
                for (const k of toMarkDone) {
                  void app
                    .callServerTool({
                      name: "set_file_reviewed",
                      arguments: { review_key: reviewKey, file_key: k, reviewed: true },
                    })
                    .catch(() => {});
                }
              }
            }
            if (
              targetFiles.length === 1 &&
              sc.stageStates?.[targetFiles[0].fileKey] === "staged"
            ) {
              advanceAfterCompletingFile(targetFiles[0].fileKey);
            }
          }
        }
        const verb = action === "stage" ? "Staged" : "Unstaged";
        const changed = sc?.changedCount ?? 0;
        const skipped = sc?.skippedPartial?.length ?? 0;
        const errs = sc?.errors ?? [];
        if (errs.length > 0) {
          showToast(`Git error: ${errs[0]}`);
        } else if (skipped > 0 && changed === 0) {
          showToast(
            `Skipped ${skipped} partially staged file${skipped === 1 ? "" : "s"} (manage hunks in git).`
          );
        } else if (skipped > 0) {
          showToast(
            `${verb} ${changed} file${changed === 1 ? "" : "s"} · skipped ${skipped} partially staged.`
          );
        } else {
          showToast(`${verb} ${changed} file${changed === 1 ? "" : "s"}.`);
        }
      } catch (err) {
        showToast(err instanceof Error ? err.message : "Staging failed.");
      } finally {
        setStagingBusy(false);
      }
    },
    [advanceAfterCompletingFile, payload?.reviewKey, reviewedKeys, showToast]
  );

  const toggleReviewed = useCallback(
    async (file: ReviewFileItem) => {
      if (syncDoneWithStage) {
        const st = getStageState(file);
        if (st === "unstaged") {
          await runStageAction("stage", [file], false);
          return;
        }
        if (st === "partial") {
          await runStageAction("stage", [file], true);
          return;
        }
        if (st === "staged") {
          await runStageAction("unstage", [file], false);
          await setFileReviewedManual(file.fileKey, false);
          return;
        }
      }
      const nextChecked = !effectiveDoneKeys.has(file.fileKey);
      await setFileReviewedManual(file.fileKey, nextChecked);
      if (nextChecked) {
        advanceAfterCompletingFile(file.fileKey);
      }
    },
    [
      advanceAfterCompletingFile,
      effectiveDoneKeys,
      getStageState,
      runStageAction,
      setFileReviewedManual,
      syncDoneWithStage,
    ]
  );

  const handleRefresh = useCallback(async () => {
    const app = appRef.current;
    if (!app) return;
    setRefreshing(true);
    try {
      const res = await app.callServerTool({
        name: "refresh_review",
        arguments: payload?.reviewKey ? { review_key: payload.reviewKey } : {},
      });
      const sc = res?.structuredContent as ReviewPayload | undefined;
      if (sc) {
        applyReviewPayload(sc);
        showToast("Refreshed live git status and diffs.");
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Refresh failed");
    } finally {
      setRefreshing(false);
    }
  }, [applyReviewPayload, payload?.reviewKey, showToast]);

  const handleRefreshLauncher = useCallback(async () => {
    const app = appRef.current;
    if (!app) return;
    setRefreshing(true);
    try {
      const res = await app.callServerTool({
        name: "open_review_guide",
        arguments: {},
      });
      const sc = res?.structuredContent as ReviewPayload | undefined;
      if (sc) {
        applyReviewPayload(sc);
        showToast("Refreshed saved reviews and workspace repos.");
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Refresh failed.");
    } finally {
      setRefreshing(false);
    }
  }, [applyReviewPayload, showToast]);

  const handleOpenSavedReview = useCallback(
    async (reviewKey: string) => {
      const app = appRef.current;
      if (!app) return;
      setSwitchingReview(true);
      try {
        const res = await app.callServerTool({
          name: "open_saved_review",
          arguments: { review_key: reviewKey },
        });
        const sc = res?.structuredContent as ReviewPayload | undefined;
        if (sc) {
          setActiveTarget(null);
          applyReviewPayload(sc);
        }
      } catch (err) {
        showToast(err instanceof Error ? err.message : "Could not open saved review.");
      } finally {
        setSwitchingReview(false);
      }
    },
    [applyReviewPayload, showToast]
  );

  const handleOpenRawRepo = useCallback(
    async (repoPath: string) => {
      const app = appRef.current;
      if (!app) return;
      setSwitchingReview(true);
      try {
        const res = await app.callServerTool({
          name: "open_raw_repo_diff",
          arguments: { repo_path: repoPath },
        });
        const sc = res?.structuredContent as ReviewPayload | undefined;
        if (sc) {
          setActiveTarget(null);
          applyReviewPayload(sc);
        }
      } catch (err) {
        showToast(err instanceof Error ? err.message : "Could not load repository diff.");
      } finally {
        setSwitchingReview(false);
      }
    },
    [applyReviewPayload, showToast]
  );

  const handleDeleteSavedReview = useCallback(
    async (reviewKey: string) => {
      const app = appRef.current;
      if (!app) return;
      try {
        const res = await app.callServerTool({
          name: "delete_saved_review",
          arguments: { review_key: reviewKey },
        });
        const sc = res?.structuredContent as
          | { recentReviews?: RecentReviewSummary[] }
          | undefined;
        if (sc?.recentReviews) {
          setRecentReviews(sc.recentReviews);
        }
        showToast("Removed saved review.");
      } catch (err) {
        showToast(err instanceof Error ? err.message : "Could not delete review.");
      }
    },
    [showToast]
  );

  const startSidebarResize = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      e.preventDefault();
      const startX = e.clientX;
      const startW = sidebarWidth;
      setResizing(true);
      document.body.style.userSelect = "none";
      document.body.style.cursor = "col-resize";

      const onMove = (ev: PointerEvent) => {
        const maxW = Math.min(640, Math.max(300, Math.floor(window.innerWidth * 0.6)));
        const nextW = Math.max(220, Math.min(maxW, startW + (ev.clientX - startX)));
        setSidebarWidth(nextW);
      };
      const onUp = () => {
        setResizing(false);
        document.body.style.userSelect = "";
        document.body.style.cursor = "";
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    },
    [sidebarWidth]
  );

  const handleRequestGuideFromAgent = useCallback(async () => {
    const app = appRef.current;
    if (!app || !canMessage) return;
    try {
      await app.sendMessage({
        role: "user",
        content: [
          {
            type: "text",
            text: "Prepare an interactive code review guide for the changes we worked on in this conversation and open it in Code Review Viewer.",
          },
        ],
      });
      showToast("Requested fresh review guide in chat.");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not send message.");
    }
  }, [canMessage, showToast]);

  const copyTextToClipboard = useCallback(async (text: string): Promise<boolean> => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {
      // Blocked by iframe permissions-policy; fall through.
    }

    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.top = "-9999px";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      const copied = document.execCommand("copy");
      document.body.removeChild(ta);
      if (copied) return true;
    } catch {
      // Fall through to host MCP server clipboard tool.
    }

    const app = appRef.current;
    if (app) {
      try {
        const res = await app.callServerTool({
          name: "copy_to_clipboard",
          arguments: { text },
        });
        const sc = res?.structuredContent as { ok?: boolean } | undefined;
        if (sc?.ok) return true;
      } catch {
        // Ignore and report failure below.
      }
    }
    return false;
  }, []);

  const handleOpenInEditor = useCallback(
    async (file: ReviewFileItem) => {
      const app = appRef.current;
      if (!app || !canMessage) {
        const ok = await copyTextToClipboard(file.absPath);
        showToast(
          ok
            ? "Global view has no editor pane — copied path to clipboard."
            : "Open-in-editor is only available in conversation side pane."
        );
        return;
      }
      try {
        const res = await app.request(
          {
            method: "com.google.antigravity/toggle-aux-pane",
            params: { tabType: "fileView", uri: toFileUri(file.absPath) },
          } as unknown as Parameters<McpApp["request"]>[0],
          TOGGLE_PANE_SCHEMA
        );
        if (res?.isError) {
          const ok = await copyTextToClipboard(file.absPath);
          showToast(
            ok
              ? "Editor pane unavailable for this file — copied path to clipboard."
              : "Editor pane unavailable in this view."
          );
        }
      } catch {
        const ok = await copyTextToClipboard(file.absPath);
        showToast(
          ok
            ? "Editor pane unavailable — copied path to clipboard."
            : "Open-in-editor is only available in desktop side pane."
        );
      }
    },
    [canMessage, copyTextToClipboard, showToast]
  );

  const handleAddToReview = useCallback(async () => {
    if (!commentTarget || !commentDraft.trim()) return;
    const body = commentDraft.trim();
    let nextComments: PendingComment[];
    if (editingCommentId) {
      nextComments = pendingComments.map((c) =>
        c.id === editingCommentId ? { ...c, body } : c
      );
      showToast(`Updated pending comment on ${commentTarget.path}:${commentTarget.line}.`);
    } else {
      const item: PendingComment = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        fileKey: commentTarget.fileKey,
        path: commentTarget.path,
        line: commentTarget.line,
        side: commentTarget.side,
        body,
        codeSnippet: commentTarget.codeSnippet,
        createdAt: new Date().toISOString(),
      };
      nextComments = [...pendingComments, item];
      showToast(
        `Added to review (${nextComments.length} pending) — Shift+S to submit.`
      );
    }
    setCommentTarget(null);
    setEditingCommentId(null);
    setCommentDraft("");
    setSettingsOpen(false);
    setShowLauncher(false);
    await persistPendingComments(nextComments);
  }, [commentDraft, commentTarget, editingCommentId, pendingComments, persistPendingComments, showToast]);

  const openExternalUrl = useCallback(
    async (url: string, label: string) => {
      const app = appRef.current;
      if (app) {
        try {
          await app.openLink({ url });
          return;
        } catch {
          // Fall back to clipboard copy below.
        }
      }
      const ok = await copyTextToClipboard(url);
      showToast(ok ? `Copied ${label} link to clipboard.` : url);
    },
    [copyTextToClipboard, showToast]
  );

  const renderAppFooter = (variant: "launcher" | "intro") => (
    <footer className={`app-footer-bar app-footer-${variant}`}>
      <div className="app-footer-inner">
        <button
          type="button"
          className="app-footer-link"
          onClick={() => void openExternalUrl(REPO_URL, "repository")}
          title="Open source on GitHub (MIT License)"
        >
          Open source (MIT)
        </button>
        <div className="app-footer-links">
          <button
            type="button"
            className="app-footer-link"
            onClick={() => void openExternalUrl(FEEDBACK_URL, "feedback")}
            title="Report a bug or request a feature on GitHub Issues"
          >
            Feedback ↗
          </button>
          <button
            type="button"
            className="app-footer-link"
            onClick={() => void openExternalUrl(SPONSOR_URL, "GitHub Sponsors")}
            title="Support Code Review Viewer on GitHub Sponsors"
          >
            GitHub Sponsors ↗
          </button>
        </div>
      </div>
    </footer>
  );

  const handleSendSingleNow = useCallback(
    async (comment: {
      id?: string;
      path: string;
      line: number;
      side: "old" | "new";
      body: string;
      codeSnippet?: string;
    }) => {
      const app = appRef.current;
      const text = formatSingleComment(comment);
      if (!app || !canMessage) {
        const ok = await copyTextToClipboard(text);
        showToast(
          ok
            ? `Copied comment on ${comment.path}:${comment.line}.`
            : "Could not copy — open Code Review in a conversation side pane."
        );
        return;
      }
      setSendingComment(true);
      try {
        const res = await app.sendMessage({
          role: "user",
          content: [{ type: "text", text }],
        });
        if (res?.isError) {
          showToast("Host rejected message — open Code Review in a conversation side pane.");
          return;
        }
        if (comment.id) {
          const remaining = pendingComments.filter((c) => c.id !== comment.id);
          await persistPendingComments(remaining);
        } else {
          setCommentTarget(null);
          setEditingCommentId(null);
          setCommentDraft("");
        }
        showToast(`Sent comment on ${comment.path}:${comment.line} to chat.`);
      } catch (err) {
        showToast(err instanceof Error ? err.message : "Failed to send comment.");
      } finally {
        setSendingComment(false);
      }
    },
    [canMessage, copyTextToClipboard, pendingComments, persistPendingComments, showToast]
  );

  const handleSubmitBatchReview = useCallback(async () => {
    const app = appRef.current;
    if (pendingComments.length === 0) return;
    const text = formatBatchReviewMessage(pendingComments, reviewSummaryDraft, payload?.title);
    if (!app || !canMessage) {
      const ok = await copyTextToClipboard(text);
      showToast(
        ok
          ? `Copied ${pendingComments.length} comments as Markdown.`
          : "Could not copy to clipboard."
      );
      return;
    }
    setSubmittingReview(true);
    try {
      const res = await app.sendMessage({
        role: "user",
        content: [{ type: "text", text }],
      });
      if (res?.isError) {
        showToast("Host rejected review message.");
        return;
      }
      const count = pendingComments.length;
      setReviewSummaryDraft("");
      setSubmitModalOpen(false);
      await persistPendingComments([]);
      showToast(`Submitted ${count} review comment${count === 1 ? "" : "s"} to chat.`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Failed to submit review.");
    } finally {
      setSubmittingReview(false);
    }
  }, [canMessage, copyTextToClipboard, payload?.title, pendingComments, persistPendingComments, reviewSummaryDraft, showToast]);

  const handleCopyBatchMarkdown = useCallback(async () => {
    if (pendingComments.length === 0) return;
    const text = formatBatchReviewMessage(pendingComments, reviewSummaryDraft, payload?.title);
    const ok = await copyTextToClipboard(text);
    showToast(
      ok
        ? `Copied ${pendingComments.length} comments as Markdown.`
        : "Could not copy to clipboard."
    );
  }, [copyTextToClipboard, payload?.title, pendingComments, reviewSummaryDraft, showToast]);

  const handleDeletePendingComment = useCallback(
    async (id: string) => {
      const next = pendingComments.filter((c) => c.id !== id);
      await persistPendingComments(next);
    },
    [pendingComments, persistPendingComments]
  );

  const activeCacheKey = selectedFile ? `${selectedFile.fileKey}::${diffScope}` : null;
  const activeDiff = activeCacheKey ? diffCache[activeCacheKey] : undefined;
  const activeLanguage = selectedFile ? detectLanguage(selectedFile.path) : null;
  const highlightedRows = useMemo(() => {
    if (!selectedFile || !activeDiff || activeDiff.rows.length === 0) return [];
    return buildHighlightedDiffRows(activeDiff.rows, selectedFile.path);
  }, [selectedFile, activeDiff]);

  const activeSegments = useMemo(() => {
    if (!selectedFile || !activeDiff || !activeCacheKey) return [];
    return buildVisibleSegments(
      activeCacheKey,
      activeDiff.gitKind,
      activeDiff.rows,
      showWholeFile,
      gapExpansions
    );
  }, [selectedFile, activeDiff, activeCacheKey, showWholeFile, gapExpansions]);

  const expandGap = useCallback(
    (gapKey: string, mode: "top" | "bottom" | "all", step = GAP_UNFOLD_STEP) => {
      setGapExpansions((prev) => {
        const next = new Map(prev);
        const cur = next.get(gapKey) ?? { top: 0, bottom: 0 };
        if (mode === "all") {
          next.set(gapKey, { ...cur, all: true });
        } else if (mode === "top") {
          next.set(gapKey, { ...cur, top: cur.top + step });
        } else {
          next.set(gapKey, { ...cur, bottom: cur.bottom + step });
        }
        return next;
      });
    },
    []
  );

  useEffect(() => {
    if (activeTarget !== null) {
      lastActiveTargetRef.current = activeTarget;
    }
  }, [activeTarget]);

  const resolvedHints = useMemo(() => {
    if (!activeDiff || activeDiff.isBinary || !selectedFile?.hints?.length) return [];
    return resolveFileHints(activeDiff.rows, selectedFile.hints);
  }, [activeDiff, selectedFile?.hints]);

  const hintsByRowMap = useMemo(() => {
    const map = new Map<number, ResolvedHint[]>();
    for (const h of resolvedHints) {
      const list = map.get(h.rowIdx) ?? [];
      list.push(h);
      map.set(h.rowIdx, list);
    }
    return map;
  }, [resolvedHints]);

  const {
    hunks,
    hunkStartMap,
    rowToHunkMap,
    hunkStartRowIndices,
    relevantHunkIndices,
    mechanicalCount,
  } = useMemo(() => {
    if (!activeDiff) {
      return {
        hunks: [],
        hunkStartMap: new Map<number, number>(),
        rowToHunkMap: new Map(),
        hunkStartRowIndices: [],
        relevantHunkIndices: [],
        mechanicalCount: 0,
      };
    }
    return classifyFileHunks(activeDiff.rows, selectedFile?.path ?? "", resolvedHints);
  }, [activeDiff, resolvedHints, selectedFile?.path]);
  const hunkCount = hunks.length;

  const findMatches = useMemo(() => {
    if (!findOpen || !findQuery || !activeDiff || activeDiff.isBinary) return [];
    return findDiffMatches(activeDiff.rows, findQuery, findCaseSensitive);
  }, [activeDiff, findCaseSensitive, findOpen, findQuery]);

  const activeFindMatch =
    findMatches.length > 0
      ? findMatches[Math.min(findMatchIdx, findMatches.length - 1)]
      : null;

  const matchedRowSet = useMemo(() => {
    const s = new Set<number>();
    for (const m of findMatches) s.add(m.rowIdx);
    return s;
  }, [findMatches]);

  useEffect(() => {
    setFindMatchIdx(0);
  }, [findQuery, findCaseSensitive, selectedFile?.fileKey, diffScope]);

  const scrollToFindMatch = useCallback(
    (idx: number) => {
      if (findMatches.length === 0) return;
      const wrapped = ((idx % findMatches.length) + findMatches.length) % findMatches.length;
      setFindMatchIdx(wrapped);
      const targetRowIdx = findMatches[wrapped].rowIdx;

      const containingGap = activeSegments.find(
        (seg) => seg.kind === "gap" && targetRowIdx >= seg.start && targetRowIdx < seg.end
      );
      if (containingGap && containingGap.kind === "gap") {
        expandGap(containingGap.gapKey, "all");
      }

      requestAnimationFrame(() => {
        const container = diffScrollRef.current;
        if (!container) return;
        const rowEl = container.querySelector<HTMLElement>(
          `tr[data-find-rows~="${targetRowIdx}"]`
        );
        if (rowEl) {
          rowEl.scrollIntoView({ block: "center", behavior: "smooth" });
        }
      });
    },
    [activeSegments, findMatches]
  );

  useEffect(() => {
    if (!findOpen || !findQuery || findMatches.length === 0) return;
    scrollToFindMatch(0);
  }, [findOpen, findQuery, findCaseSensitive, findMatches.length]);

  const scrollToHunkIdx = useCallback((nextIdx: number) => {
    setActiveHunkIdx(nextIdx);
    setActiveHintIdx(-1);
    const container = diffScrollRef.current;
    if (!container) return;
    const targetRow = container.querySelector<HTMLElement>(`tr[data-hunk-idx="${nextIdx}"]`);
    if (targetRow) {
      targetRow.scrollIntoView({ block: "center", behavior: "smooth" });
    }
  }, []);

  const focusHint = useCallback(
    (nextIdx: number) => {
      if (resolvedHints.length === 0) return;
      const wrapped =
        ((nextIdx % resolvedHints.length) + resolvedHints.length) % resolvedHints.length;
      const hint = resolvedHints[wrapped];
      setActiveHintIdx(wrapped);

      const containingHunk =
        rowToHunkMap.get(hint.rowIdx) ??
        hunks.find((hk) => hint.rowIdx < hk.endRow && hint.endRowIdx >= hk.startRow);
      if (containingHunk) {
        setActiveHunkIdx(containingHunk.idx);
      }

      const containingGap = activeSegments.find(
        (seg) => seg.kind === "gap" && hint.rowIdx >= seg.start && hint.rowIdx < seg.end
      );
      if (containingGap && containingGap.kind === "gap") {
        expandGap(containingGap.gapKey, "all");
      }

      requestAnimationFrame(() => {
        const container = diffScrollRef.current;
        if (!container) return;
        const rowEl =
          container.querySelector<HTMLElement>(`tr[data-hint-callout="${wrapped}"]`) ??
          container.querySelector<HTMLElement>(`tr[data-find-rows~="${hint.rowIdx}"]`);
        if (rowEl) {
          rowEl.scrollIntoView({ block: "center", behavior: "smooth" });
        }
      });
    },
    [activeSegments, hunks, resolvedHints, rowToHunkMap]
  );

  const jumpToHint = useCallback(
    (delta: 1 | -1) => {
      if (resolvedHints.length === 0) {
        showToast("No inline review hints in this file.");
        return;
      }
      if (activeHintIdx >= 0) {
        focusHint(activeHintIdx + delta);
        return;
      }
      if (activeHunkIdx >= 0 && hunks[activeHunkIdx]) {
        const curHunk = hunks[activeHunkIdx];
        if (delta > 0) {
          const fromHunk = resolvedHints.findIndex((h) => h.rowIdx >= curHunk.startRow);
          focusHint(fromHunk >= 0 ? fromHunk : 0);
        } else {
          let fromHunk = -1;
          for (let i = resolvedHints.length - 1; i >= 0; i--) {
            if (resolvedHints[i].rowIdx <= curHunk.endRow) {
              fromHunk = i;
              break;
            }
          }
          focusHint(fromHunk >= 0 ? fromHunk : resolvedHints.length - 1);
        }
        return;
      }
      focusHint(delta > 0 ? 0 : resolvedHints.length - 1);
    },
    [activeHintIdx, activeHunkIdx, focusHint, hunks, resolvedHints, showToast]
  );

  const jumpToHunk = useCallback(
    (delta: 1 | -1) => {
      if (hunkCount === 0) return;
      const nextIdx =
        activeHunkIdx < 0
          ? delta > 0
            ? 0
            : hunkCount - 1
          : (activeHunkIdx + delta + hunkCount) % hunkCount;
      scrollToHunkIdx(nextIdx);
    },
    [activeHunkIdx, hunkCount, scrollToHunkIdx]
  );

  const jumpToRelevantHunk = useCallback(
    (delta: 1 | -1) => {
      if (hunkCount === 0) return;
      if (relevantHunkIndices.length === 0) {
        showToast("No relevant changes in this file (mechanical only).");
        return;
      }
      let nextIdx: number;
      if (activeHunkIdx < 0) {
        nextIdx =
          delta > 0
            ? relevantHunkIndices[0]
            : relevantHunkIndices[relevantHunkIndices.length - 1];
      } else if (delta > 0) {
        nextIdx =
          relevantHunkIndices.find((idx) => idx > activeHunkIdx) ?? relevantHunkIndices[0];
      } else {
        const prevMatches = relevantHunkIndices.filter((idx) => idx < activeHunkIdx);
        nextIdx =
          prevMatches.length > 0
            ? prevMatches[prevMatches.length - 1]
            : relevantHunkIndices[relevantHunkIndices.length - 1];
      }
      scrollToHunkIdx(nextIdx);
    },
    [activeHunkIdx, hunkCount, relevantHunkIndices, scrollToHunkIdx, showToast]
  );

  const expandAroundFocusedHunk = useCallback(
    (direction: "above" | "below", expandAll: boolean) => {
      if (!selectedFile || !activeDiff || showWholeFile) return;
      const targetHunk =
        activeHunkIdx >= 0 && activeHunkIdx < hunks.length ? hunks[activeHunkIdx] : hunks[0];
      if (!targetHunk) return;

      const gaps = activeSegments.filter(
        (seg): seg is Extract<DiffSegment, { kind: "gap" }> => seg.kind === "gap"
      );
      if (gaps.length === 0) return;

      if (direction === "above") {
        let candidate: Extract<DiffSegment, { kind: "gap" }> | null = null;
        for (const g of gaps) {
          if (g.end <= targetHunk.startRow) candidate = g;
        }
        if (candidate) {
          expandGap(candidate.gapKey, expandAll ? "all" : "bottom");
        }
      } else {
        const candidate = gaps.find((g) => g.start >= targetHunk.endRow);
        if (candidate) {
          expandGap(candidate.gapKey, expandAll ? "all" : "top");
        }
      }
    },
    [activeDiff, activeHunkIdx, activeSegments, expandGap, hunks, selectedFile, showWholeFile]
  );

  const openCommentOnLine = useCallback(
    (file: ReviewFileItem, line: number, side: "old" | "new", snippet?: string) => {
      setEditingCommentId(null);
      setCommentDraft("");
      setCommentTarget({
        fileKey: file.fileKey,
        path: file.path,
        line,
        side,
        codeSnippet: snippet,
      });
    },
    []
  );

  const openCommentOnFocusedHunk = useCallback(() => {
    if (!selectedFile || !activeDiff || activeDiff.rows.length === 0) return;
    const rowIdx =
      activeHunkIdx >= 0 && activeHunkIdx < hunkStartRowIndices.length
        ? hunkStartRowIndices[activeHunkIdx]
        : (hunkStartRowIndices[0] ?? 0);
    const row = activeDiff.rows[rowIdx];
    if (!row) return;
    const [, oldN, newN, text] = row;
    const side: "old" | "new" = newN !== null ? "new" : "old";
    const line = newN ?? oldN ?? 1;
    openCommentOnLine(selectedFile, line, side, text);
  }, [activeDiff, activeHunkIdx, hunkStartRowIndices, openCommentOnLine, selectedFile]);

  const handleToggleStageSelected = useCallback(() => {
    if (!selectedFile || stagingBusy) return;
    const st = getStageState(selectedFile);
    if (st === "unstaged") {
      void runStageAction("stage", [selectedFile], false);
    } else if (st === "partial") {
      void runStageAction("stage", [selectedFile], true);
    } else if (st === "staged") {
      void runStageAction("unstage", [selectedFile], false);
    }
  }, [getStageState, runStageAction, selectedFile, stagingBusy]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      const tag = el?.tagName;
      const isEditing =
        tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || Boolean(el?.isContentEditable);

      if (e.key === "Escape") {
        if (shortcutsOpen) {
          setShortcutsOpen(false);
          return;
        }
        if (findOpen) {
          setFindOpen(false);
          return;
        }
        if (submitModalOpen) {
          setSubmitModalOpen(false);
          return;
        }
        if (chapterMenuOpen) {
          setChapterMenuOpen(false);
          return;
        }
        if (commentTarget) {
          setCommentTarget(null);
          setEditingCommentId(null);
          setCommentDraft("");
          return;
        }
        if (showLauncher && payload && !payload.empty && files.length > 0) {
          setShowLauncher(false);
          return;
        }
        if (settingsOpen) {
          setSettingsOpen(false);
          return;
        }
        if (!isDualPane && activeTarget !== null) {
          setActiveTarget(null);
        }
        return;
      }

      if (
        (e.metaKey || e.ctrlKey) &&
        !e.shiftKey &&
        !e.altKey &&
        e.key.toLowerCase() === "f" &&
        selectedFile &&
        activeDiff &&
        !activeDiff.isBinary
      ) {
        e.preventDefault();
        setFindOpen(true);
        requestAnimationFrame(() => {
          findInputRef.current?.focus();
          findInputRef.current?.select();
        });
        return;
      }

      if (
        !isEditing &&
        e.shiftKey &&
        !e.altKey &&
        (e.key === "ArrowUp" || e.key === "ArrowDown") &&
        selectedFile &&
        activeDiff &&
        !showWholeFile &&
        !shortcutsOpen &&
        !submitModalOpen
      ) {
        e.preventDefault();
        expandAroundFocusedHunk(
          e.key === "ArrowUp" ? "above" : "below",
          e.metaKey || e.ctrlKey
        );
        return;
      }

      if (isEditing || e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.key === "?") {
        e.preventDefault();
        setShortcutsOpen((v) => !v);
        return;
      }
      if (shortcutsOpen || submitModalOpen) return;

      const scroller = diffScrollRef.current;
      if (e.key === "ArrowDown" && scroller) {
        e.preventDefault();
        scroller.scrollBy({ top: 72, behavior: "auto" });
        return;
      }
      if (e.key === "ArrowUp" && scroller) {
        e.preventDefault();
        scroller.scrollBy({ top: -72, behavior: "auto" });
        return;
      }
      if (e.key === "PageDown" && scroller) {
        e.preventDefault();
        scroller.scrollBy({
          top: Math.max(200, Math.floor(scroller.clientHeight * 0.85)),
          behavior: "auto",
        });
        return;
      }
      if (e.key === "PageUp" && scroller) {
        e.preventDefault();
        scroller.scrollBy({
          top: -Math.max(200, Math.floor(scroller.clientHeight * 0.85)),
          behavior: "auto",
        });
        return;
      }
      if (e.key === "ArrowRight" && !wrapLines && diffTableWrapRef.current) {
        e.preventDefault();
        diffTableWrapRef.current.scrollBy({ left: 80, behavior: "auto" });
        return;
      }
      if (e.key === "ArrowLeft" && !wrapLines && diffTableWrapRef.current) {
        e.preventDefault();
        diffTableWrapRef.current.scrollBy({ left: -80, behavior: "auto" });
        return;
      }

      if (e.shiftKey && e.key === "S") {
        e.preventDefault();
        setSubmitModalOpen(true);
        return;
      }
      if (e.shiftKey && e.key === "N") {
        e.preventDefault();
        jumpToRelevantHunk(1);
        return;
      }
      if (e.shiftKey && e.key === "P") {
        e.preventDefault();
        jumpToRelevantHunk(-1);
        return;
      }
      if (e.shiftKey && e.key === "H") {
        e.preventDefault();
        jumpToHint(-1);
        return;
      }
      if (e.shiftKey && e.key === "R" && selectedFile) {
        e.preventDefault();
        setNotesMode((m) => (m === "detailed" ? "short" : "detailed"));
        return;
      }
      if (e.key === "]") {
        e.preventDefault();
        stepChapter(1);
        return;
      }
      if (e.key === "[") {
        e.preventDefault();
        stepChapter(-1);
        return;
      }

      const key = e.key.toLowerCase();
      if (key === "j") {
        e.preventDefault();
        stepWalkthrough(1);
      } else if (key === "k") {
        e.preventDefault();
        stepWalkthrough(-1);
      } else if (key === "o") {
        e.preventDefault();
        jumpToCurrentOverview();
      } else if (key === "g") {
        e.preventDefault();
        jumpToNextUndone();
      } else if (key === "n") {
        e.preventDefault();
        jumpToHunk(1);
      } else if (key === "p") {
        e.preventDefault();
        jumpToHunk(-1);
      } else if (key === "h") {
        e.preventDefault();
        jumpToHint(1);
      } else if (key === "i" && selectedFile) {
        e.preventDefault();
        if (resolvedHints.length === 0) {
          showToast("No inline review hints in this file.");
        } else {
          setHintsExpanded((v) => {
            if (v) setActiveHintIdx(-1);
            return !v;
          });
        }
      } else if (key === "d" && selectedFile) {
        e.preventDefault();
        void toggleReviewed(selectedFile);
      } else if (key === "s" && selectedFile) {
        e.preventDefault();
        handleToggleStageSelected();
      } else if (key === "c" && selectedFile) {
        e.preventDefault();
        openCommentOnFocusedHunk();
      } else if (key === "u" && selectedFile) {
        e.preventDefault();
        setActiveHunkIdx(-1);
        setDiffScope((prev) => (prev === "unstaged" ? "head" : "unstaged"));
      } else if (
        key === "w" &&
        activeDiff &&
        activeDiff.gitKind !== "NEW" &&
        activeDiff.gitKind !== "CLEAN"
      ) {
        e.preventDefault();
        setShowWholeFile((v) => !v);
      } else if (key === "z") {
        e.preventDefault();
        setControlsCollapsed((v) => !v);
      } else if (key === "r" && selectedFile) {
        e.preventDefault();
        setNotesMode((m) => (m === "hidden" ? "short" : "hidden"));
      } else if (key === "b") {
        e.preventDefault();
        if (isDualPane) {
          setSidebarCollapsed((v) => !v);
        } else if (activeTarget !== null) {
          lastActiveTargetRef.current = activeTarget;
          setActiveTarget(null);
        } else {
          const fallback = lastActiveTargetRef.current ?? { kind: "intro" };
          navigateToTarget(fallback);
        }
      } else if (key === "t") {
        e.preventDefault();
        setViewMode((v) => (v === "tree" ? "chapters" : "tree"));
        if (isDualPane && sidebarCollapsed) {
          setSidebarCollapsed(false);
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [
    activeDiff,
    activeTarget,
    chapterMenuOpen,
    commentTarget,
    expandAroundFocusedHunk,
    files.length,
    findOpen,
    handleToggleStageSelected,
    isDualPane,
    jumpToCurrentOverview,
    jumpToHint,
    jumpToHunk,
    jumpToRelevantHunk,
    jumpToNextUndone,
    navigateToTarget,
    openCommentOnFocusedHunk,
    payload,
    resolvedHints.length,
    selectedFile,
    settingsOpen,
    shortcutsOpen,
    showLauncher,
    showToast,
    showWholeFile,
    sidebarCollapsed,
    stepChapter,
    stepWalkthrough,
    submitModalOpen,
    toggleReviewed,
    walkthroughSteps,
    wrapLines,
  ]);

  if (loadingInitial && !payload) {
    return (
      <div className="app-shell">
        <div className="empty-state">
          <div className="title-main">Loading Code Review Viewer…</div>
        </div>
      </div>
    );
  }

  const hasActiveReview = Boolean(payload && !payload.empty && files.length > 0);

  if (showLauncher || !payload || payload.empty || files.length === 0) {
    return (
      <div className="app-shell launcher-shell">
        {toast && (
          <div className="toast-pill" role="status" aria-live="polite">
            {toast}
          </div>
        )}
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
                      onClick={() => setShowLauncher(false)}
                      title="Back to current review (Esc)"
                    >
                      <IconChevronLeft size={13} /> Back
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn-subtle"
                    disabled={refreshing || switchingReview}
                    onClick={() => void handleRefreshLauncher()}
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
              {payload?.error && <p className="stat-del">{payload.error}</p>}
              {canMessage && (
                <div className="row-wrap" style={{ marginTop: 4 }}>
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={switchingReview}
                    onClick={handleRequestGuideFromAgent}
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
                      onClick={() => void handleOpenRawRepo(repo.path)}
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
                <div className="group-label">Recent Reviews ({recentReviews.length})</div>
                {recentReviews.map((rev) => (
                  <div key={rev.reviewKey} className="launcher-card">
                    <button
                      type="button"
                      className="launcher-card-main"
                      disabled={switchingReview}
                      onClick={() => void handleOpenSavedReview(rev.reviewKey)}
                      title={`Open saved review: ${rev.title}`}
                    >
                      <div className="file-name truncate">{rev.title}</div>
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
                      onClick={() => void handleDeleteSavedReview(rev.reviewKey)}
                      title="Remove from history"
                      aria-label="Remove from history"
                    >
                      <IconClose size={12} />
                    </button>
                  </div>
                ))}
              </section>
            )}
          </div>
        </div>
        {renderAppFooter("launcher")}
      </div>
    );
  }

  const showGuidePane = isDualPane ? !sidebarCollapsed : activeTarget === null;
  const showDiffPane = isDualPane || activeTarget !== null;
  const coreCount = files.filter((f) => f.role === "core").length;
  const stagedCount = files.filter((f) => getStageState(f) === "staged").length;
  const partialCount = files.filter((f) => getStageState(f) === "partial").length;
  const stageableReviewed = files.filter(
    (f) => effectiveDoneKeys.has(f.fileKey) && getStageState(f) === "unstaged"
  );
  const selectedStageState = selectedFile ? getStageState(selectedFile) : "clean";
  const totals = payload.totals ?? { files: files.length, core: coreCount, added: 0, deleted: 0 };

  const selectedFileComments = selectedFile
    ? pendingComments.filter((c) => c.fileKey === selectedFile.fileKey)
    : [];

  const toggleDirCollapsed = (dirId: string) => {
    setCollapsedDirs((prev) => {
      const next = new Set(prev);
      if (next.has(dirId)) next.delete(dirId);
      else next.add(dirId);
      return next;
    });
  };

  const renderTreeNodes = (nodes: TreeNode[], depth: number): React.ReactNode =>
    nodes.map((node) => {
      if (node.kind === "dir") {
        const isCollapsed = !search.trim() && collapsedDirs.has(node.id);
        return (
          <div key={`dir:${node.id}`}>
            <button
              type="button"
              className="tree-dir-btn"
              style={{ paddingLeft: 4 + depth * 8 }}
              onClick={() => toggleDirCollapsed(node.id)}
              aria-expanded={!isCollapsed}
            >
              <span className="tree-dir-label">
                <span className="chapter-chevron">
                  {isCollapsed ? <IconChevronRight size={12} /> : <IconChevronDown size={12} />}
                </span>
                <span className="truncate">{node.name}</span>
              </span>
              <span style={{ flexShrink: 0, fontSize: 11, color: "var(--text-tertiary)" }}>
                {node.fileCount}
              </span>
            </button>
            {!isCollapsed && renderTreeNodes(node.children, depth + 1)}
          </div>
        );
      }

      const f = node.file;
      const isSelected = activeTarget?.kind === "file" && activeTarget.fileIdx === f.idx;
      const isDone = effectiveDoneKeys.has(f.fileKey);
      const stageState = getStageState(f);
      const cCount = commentCountByFile.get(f.fileKey) ?? 0;

      return (
        <div
          key={f.fileKey}
          data-tree-file-key={f.fileKey}
          className={`tree-file-row ${isSelected ? "tree-file-row-selected" : ""}`}
          style={{ paddingLeft: 6 + depth * 8 }}
        >
          <input
            type="checkbox"
            className="file-check"
            style={{ marginTop: 0, width: 13, height: 13 }}
            checked={isDone}
            onChange={() => void toggleReviewed(f)}
            aria-label={`Mark ${f.basename} reviewed`}
          />
          <button
            type="button"
            className="tree-file-btn"
            onClick={() => openFile(f.idx)}
            title={`${(ROLE_META[f.role] ?? ROLE_META.plumbing).label} · ${f.path}${f.note ? `\n${f.note}` : ""}`}
          >
            <span className="row-wrap" style={{ minWidth: 0, gap: 5, flexWrap: "nowrap" }}>
              <span className={`role-dot role-dot-${f.role}`} />
              <span className={`file-name truncate ${isDone ? "file-name-done" : ""}`}>
                {node.name}
              </span>
            </span>
            <span
              className="row-wrap"
              style={{ flexShrink: 0, fontSize: 11, gap: 3, flexWrap: "nowrap" }}
            >
              {(f.hints?.length ?? 0) > 0 && (
                <span
                  className="badge badge-hint"
                  title={`${f.hints?.length} inline review hint${f.hints?.length === 1 ? "" : "s"}`}
                >
                  <IconHint size={10} />
                  {f.hints?.length}
                </span>
              )}
              {cCount > 0 && (
                <span className="badge badge-comment">
                  <IconComment size={10} />
                  {cCount}
                </span>
              )}
              {stageState === "staged" && <span className="badge badge-staged">S</span>}
              {stageState === "partial" && <span className="badge badge-partial">P</span>}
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
          </button>
        </div>
      );
    });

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
                onClick={() => expandGap(seg.gapKey, "top")}
                title={`Unfold ${GAP_UNFOLD_STEP} lines below previous change (Shift+↓)`}
              >
                ↓ {GAP_UNFOLD_STEP}
              </button>
            )}
            <button
              type="button"
              className="gap-btn"
              onClick={() => expandGap(seg.gapKey, "all")}
              title={`Show all ${count} hidden lines (Cmd/Ctrl+Shift+↑/↓)`}
            >
              ↕ Show {count} unchanged line{count === 1 ? "" : "s"}
            </button>
            {showStepButtons && !seg.atFileEnd && (
              <button
                type="button"
                className="gap-btn"
                onClick={() => expandGap(seg.gapKey, "bottom")}
                title={`Unfold ${GAP_UNFOLD_STEP} lines above next change (Shift+↑)`}
              >
                ↑ {GAP_UNFOLD_STEP}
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
  ): React.ReactNode =>
    hints
      .filter((h) => hintsExpanded || activeHintIdx === h.hintIdx)
      .map((h) => {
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
                  <span>{h.text}</span>
                </div>
                <div className="row-nowrap" style={{ flexShrink: 0, gap: 2 }}>
                  {resolvedHints.length > 1 && (
                    <button
                      type="button"
                      className="btn"
                      style={{ height: 22, padding: "0 7px", fontSize: 11 }}
                      onClick={() => jumpToHint(1)}
                      title="Next hint (h)"
                    >
                      Next (h)
                    </button>
                  )}
                  <button
                    type="button"
                    className="icon-btn"
                    onClick={() => {
                      if (hintsExpanded) {
                        setHintsExpanded(false);
                      }
                      setActiveHintIdx(-1);
                    }}
                    title="Hide hints (i)"
                    aria-label="Hide hint"
                  >
                    <IconClose size={11} />
                  </button>
                </div>
              </div>
            </td>
          </tr>
        );
      });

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
                  onClick={() => {
                    setEditingCommentId(c.id);
                    setCommentDraft(c.body);
                    setCommentTarget({
                      fileKey: c.fileKey,
                      path: c.path,
                      line: c.line,
                      side: c.side,
                      codeSnippet: c.codeSnippet,
                    });
                  }}
                >
                  Edit
                </button>
                {canMessage && (
                  <button
                    type="button"
                    className="btn"
                    disabled={sendingComment}
                    onClick={() => void handleSendSingleNow(c)}
                    title="Send only this comment immediately to chat"
                  >
                    Send now
                  </button>
                )}
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() => void handleDeletePendingComment(c.id)}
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
    return (
      <tr className="comment-row">
        <td colSpan={colSpan}>
          <div className="comment-box">
            <div className="subtitle" style={{ margin: 0 }}>
              {editingCommentId ? "Edit comment on" : "Comment on"}{" "}
              <strong>
                {commentTarget.path}:{commentTarget.line}
              </strong>{" "}
              ({commentTarget.side})
            </div>
            <textarea
              className="comment-input"
              value={commentDraft}
              onChange={(e) => setCommentDraft(e.target.value)}
              onKeyDown={(e) => {
                const isInstantPush =
                  ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key === "Enter") ||
                  (e.altKey && e.key === "Enter");
                if (isInstantPush && !editingCommentId && commentDraft.trim()) {
                  e.preventDefault();
                  void handleSendSingleNow({
                    path: commentTarget.path,
                    line: commentTarget.line,
                    side: commentTarget.side,
                    body: commentDraft,
                    codeSnippet: commentTarget.codeSnippet,
                  });
                } else if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key === "Enter") {
                  e.preventDefault();
                  void handleAddToReview();
                }
              }}
              placeholder={`Write review comment… (${MOD_ADD_LABEL} add · ${MOD_SEND_LABEL} send now)`}
              autoFocus
            />
            <div className="row-nowrap" style={{ gap: 6 }}>
              <button
                type="button"
                className="btn btn-primary"
                disabled={!commentDraft.trim()}
                onClick={() => void handleAddToReview()}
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
                    void handleSendSingleNow({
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
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setCommentTarget(null);
                  setEditingCommentId(null);
                  setCommentDraft("");
                }}
                title="Cancel comment (Esc)"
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

  return (
    <div className="app-shell">
      {/* LEFT SIDEBAR: FULL TREE / CHAPTERS */}
      <aside
        className={`guide-pane ${showGuidePane ? "" : "hidden-pane"}`}
        style={isDualPane && showGuidePane ? { width: effectiveSidebarWidth } : undefined}
      >
        <div className="sidebar-topbar">
          <div className="row-nowrap" style={{ minWidth: 0, flex: 1, gap: 6 }}>
            <button
              type="button"
              className="sidebar-title-btn truncate"
              onClick={() => navigateToTarget({ kind: "intro" })}
              title="Open Review Intro (all chapters & goals)"
            >
              <h1 className="title-main truncate">{payload.title || "Code Review"}</h1>
            </button>
            <span className="badge">
              {effectiveDoneKeys.size}/{files.length}
            </span>
          </div>
          <div className="row-nowrap" style={{ flexShrink: 0, gap: 2 }}>
            <button
              type="button"
              className="icon-btn"
              onClick={() => {
                setSettingsOpen(false);
                setShowLauncher(true);
              }}
              title="All reviews & launcher"
              aria-label="Open review selector"
            >
              <IconSwitch />
            </button>
            <button
              type="button"
              className={`icon-btn ${settingsOpen || syncDoneWithStage ? "icon-btn-active" : ""}`}
              onClick={() => setSettingsOpen((v) => !v)}
              title={
                syncDoneWithStage
                  ? "Settings (Sync Done ↔ Git Stage: ON)"
                  : "Settings"
              }
              aria-label="Settings"
            >
              <IconSettings />
            </button>
            <button
              type="button"
              className="icon-btn"
              disabled={refreshing}
              onClick={handleRefresh}
              title="Refresh live git stats"
              aria-label="Refresh"
            >
              <IconRefresh />
            </button>
            {isDualPane ? (
              <button
                type="button"
                className="icon-btn"
                onClick={() => setSidebarCollapsed(true)}
                title="Collapse sidebar (b)"
                aria-label="Collapse sidebar"
              >
                <IconSidebarLeft />
              </button>
            ) : (
              <button
                type="button"
                className="btn"
                onClick={() => {
                  const target = lastActiveTargetRef.current ?? { kind: "intro" };
                  navigateToTarget(target);
                }}
                title="Switch to review pane (b)"
              >
                Review <IconChevronRight size={13} />
              </button>
            )}
          </div>
        </div>

        <div className="sidebar-subbar">
          <div className="row-between" style={{ gap: 6 }}>
            <input
              type="search"
              className="search-input"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter files…"
            />
            <div
              className="segmented-control"
              role="tablist"
              aria-label="Sidebar view"
              title="Toggle Tree / Chapters (t)"
            >
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === "tree"}
                className={`segmented-btn ${viewMode === "tree" ? "segmented-btn-active" : ""}`}
                onClick={() => setViewMode("tree")}
                title="Directory tree view (t)"
              >
                Tree
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === "chapters"}
                className={`segmented-btn ${viewMode === "chapters" ? "segmented-btn-active" : ""}`}
                onClick={() => setViewMode("chapters")}
                title="Guided chapters view (t)"
              >
                Chapters
              </button>
            </div>
          </div>

          <div className="pill-strip">
            {(
              [
                { id: "all", label: `All (${files.length})` },
                { id: "core", label: `Core (${coreCount})` },
                { id: "plumbing", label: "Plumbing" },
                { id: "test", label: "Tests" },
                { id: "infra", label: "Infra" },
                { id: "unreviewed", label: "Undone" },
                { id: "staged", label: `Staged (${stagedCount + partialCount})` },
              ] as Array<{ id: FilterKind; label: string }>
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                className={`filter-tab ${filter === tab.id ? "filter-tab-active" : ""}`}
                onClick={() => setFilter(tab.id)}
                title={`Filter files: ${tab.label}`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="stage-bar">
            <span className="subtitle truncate">
              <span className="stat-add">+{totals.added}</span>{" "}
              <span className="stat-del">-{totals.deleted}</span>
              {" · "}
              {stagedCount}/{files.length} staged
              {partialCount > 0 ? ` · ${partialCount} partial` : ""}
            </span>
            <div className="row-nowrap" style={{ flexShrink: 0, gap: 4 }}>
              {canToggleExpandAll && (
                <button
                  type="button"
                  className="icon-btn"
                  disabled={Boolean(search.trim())}
                  onClick={handleToggleExpandCollapseAll}
                  title={
                    search.trim()
                      ? "All items stay expanded while searching"
                      : isAllCollapsed
                        ? `Expand all ${viewMode === "tree" ? "folders" : "chapters"}`
                        : `Collapse all ${viewMode === "tree" ? "folders" : "chapters"}`
                  }
                  aria-label={isAllCollapsed ? "Expand all" : "Collapse all"}
                >
                  {isAllCollapsed ? <IconExpandAll size={14} /> : <IconCollapseAll size={14} />}
                </button>
              )}
              {!syncDoneWithStage && stageableReviewed.length > 0 && (
                <button
                  type="button"
                  className="btn btn-active"
                  style={{ height: 22, padding: "0 7px", fontSize: 11 }}
                  disabled={stagingBusy}
                  onClick={() => void runStageAction("stage", stageableReviewed, false)}
                  title="Stage all files marked done (skips partially staged)"
                >
                  {stagingBusy ? "Staging…" : `Stage done (${stageableReviewed.length})`}
                </button>
              )}
            </div>
          </div>
        </div>

        {settingsOpen && (
          <div className="switcher-drawer">
            <div className="row-between">
              <span className="group-label" style={{ padding: 0 }}>
                Viewer Settings
              </span>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setSettingsOpen(false)}
                title="Close settings (Esc)"
                aria-label="Close settings"
              >
                <IconClose size={12} />
              </button>
            </div>
            <div
              className="setting-row"
              role="switch"
              aria-checked={syncDoneWithStage}
              tabIndex={0}
              onClick={() => void toggleSyncDoneWithStage()}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  void toggleSyncDoneWithStage();
                }
              }}
            >
              <div style={{ minWidth: 0 }}>
                <div className="file-name">Sync Done ↔ Git Stage</div>
                <p className="subtitle" style={{ marginTop: 2 }}>
                  Marking Done stages the file, unmarking unstages it, and already-staged files
                  automatically count as Done.
                </p>
              </div>
              <div className={`switch-track ${syncDoneWithStage ? "switch-track-on" : ""}`}>
                <div className="switch-thumb" />
              </div>
            </div>
            <div
              className="setting-row"
              role="switch"
              aria-checked={autoAdvanceOnDone}
              tabIndex={0}
              onClick={() => void toggleAutoAdvanceOnDone()}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  void toggleAutoAdvanceOnDone();
                }
              }}
            >
              <div style={{ minWidth: 0 }}>
                <div className="file-name">Auto-advance on Done / Stage</div>
                <p className="subtitle" style={{ marginTop: 2 }}>
                  Automatically jump to the next undone file (or next chapter overview) after
                  marking or staging the current file.
                </p>
              </div>
              <div className={`switch-track ${autoAdvanceOnDone ? "switch-track-on" : ""}`}>
                <div className="switch-thumb" />
              </div>
            </div>
          </div>
        )}

        <div
          ref={sidebarScrollRef}
          className={`scroll-body ${viewMode === "tree" ? "scroll-body-tree" : ""}`}
        >
          {viewMode === "tree" ? (
            fileTree.length > 0 ? renderTreeNodes(fileTree, 0) : null
          ) : (
            chapterGroups.map((g) => {
              const ch = g.chapter;
              const matched = g.orderedFileIndices.map((idx) => files[idx]);
              const coreFiles = matched.filter((f) => f.role === "core");
              const otherFiles = matched.filter((f) => f.role !== "core");
              const doneInCh = ch.fileIndices.filter(
                (i) => files[i] && effectiveDoneKeys.has(files[i].fileKey)
              ).length;
              const isChapterCollapsed = !search.trim() && collapsedChapters.has(ch.id);
              const isOverviewActive =
                activeTarget?.kind === "chapter" && activeTarget.chapterId === ch.id;

              const renderCard = (f: ReviewFileItem) => {
                const isSelected =
                  activeTarget?.kind === "file" && activeTarget.fileIdx === f.idx;
                const isDone = effectiveDoneKeys.has(f.fileKey);
                const stageState = getStageState(f);
                const cCount = commentCountByFile.get(f.fileKey) ?? 0;

                const { dir, file } = splitDisplayPath(f.repoName, f.path);
                return (
                  <div
                    key={f.fileKey}
                    className={`file-card ${isSelected ? "file-card-selected" : ""}`}
                  >
                    <input
                      type="checkbox"
                      className="file-check"
                      checked={isDone}
                      onChange={() => void toggleReviewed(f)}
                      aria-label={`Mark ${f.basename} reviewed`}
                    />
                    <button
                      type="button"
                      className="file-open-btn"
                      onClick={() => openFile(f.idx)}
                      title={`${f.repoName}/${f.path}`}
                    >
                      <div className="row-between">
                        <span className="row-nowrap" style={{ minWidth: 0, flex: 1, gap: 6 }}>
                          <span className={`role-dot role-dot-${f.role}`} />
                          <span className="file-path-wrap">
                            {dir && <span className="file-path-dir">{dir}</span>}
                            <span
                              className={`file-path-file ${isDone ? "file-name-done" : ""}`}
                            >
                              {file}
                            </span>
                          </span>
                        </span>
                        <span
                          className="row-nowrap"
                          style={{ flexShrink: 0, fontSize: 11.5, gap: 4 }}
                        >
                          {(f.hints?.length ?? 0) > 0 && (
                            <span
                              className="badge badge-hint"
                              title={`${f.hints?.length} inline review hint${f.hints?.length === 1 ? "" : "s"}`}
                            >
                              <IconHint size={10} />
                              {f.hints?.length}
                            </span>
                          )}
                          {cCount > 0 && (
                            <span className="badge badge-comment">
                              <IconComment size={10} />
                              {cCount}
                            </span>
                          )}
                          {stageState === "staged" && (
                            <span className="badge badge-staged">S</span>
                          )}
                          {stageState === "partial" && (
                            <span className="badge badge-partial">P</span>
                          )}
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
                <section key={ch.id} className="chapter-card">
                  <div
                    className="chapter-header"
                    style={isChapterCollapsed ? { borderBottom: "none" } : undefined}
                  >
                    <button
                      type="button"
                      className="chapter-toggle-btn"
                      onClick={() =>
                        setCollapsedChapters((prev) => {
                          const next = new Set(prev);
                          if (next.has(ch.id)) next.delete(ch.id);
                          else next.add(ch.id);
                          return next;
                        })
                      }
                      aria-expanded={!isChapterCollapsed}
                    >
                      <h2 className="chapter-title truncate">
                        <span className="chapter-chevron">
                          {isChapterCollapsed ? (
                            <IconChevronRight size={12} />
                          ) : (
                            <IconChevronDown size={12} />
                          )}
                        </span>
                        <span className="truncate">{ch.title}</span>
                      </h2>
                      <span className="badge">
                        {doneInCh}/{ch.fileIndices.length}
                      </span>
                    </button>
                    <div className="row-between" style={{ marginTop: 4 }}>
                      <div className="chapter-meta">
                        {matched.length} files ·{" "}
                        <span className="stat-add">+{ch.added}</span>{" "}
                        <span className="stat-del">-{ch.deleted}</span>
                      </div>
                      <button
                        type="button"
                        className={`btn ${isOverviewActive ? "btn-active" : ""}`}
                        style={{ height: 22, padding: "0 7px", fontSize: 11 }}
                        onClick={() => openChapterOverview(ch.id)}
                      >
                        Overview
                      </button>
                    </div>
                  </div>

                  {!isChapterCollapsed && (
                    <div className="chapter-files">
                      {coreFiles.length > 0 && (
                        <>
                          <div className="group-label">Core Logic ({coreFiles.length})</div>
                          {coreFiles.map(renderCard)}
                        </>
                      )}
                      {otherFiles.length > 0 && (
                        <>
                          <div className="group-label">
                            Plumbing, Infra &amp; Tests ({otherFiles.length})
                          </div>
                          {otherFiles.map(renderCard)}
                        </>
                      )}
                    </div>
                  )}
                </section>
              );
            })
          )}

          {visibleFiles.length === 0 && (
            <div className="empty-state">No files match the current filter.</div>
          )}
        </div>
      </aside>

      {isDualPane && !sidebarCollapsed && (
        <div
          className={`pane-resizer ${resizing ? "pane-resizer-active" : ""}`}
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize review sidebar"
          onPointerDown={startSidebarResize}
          onDoubleClick={() => setSidebarWidth(300)}
          title="Drag to resize · double-click to reset"
        />
      )}

      {/* RIGHT / MAIN PANE: ALIGNED 42px TOPBAR + DASH STEPPER + SINGLE-ROW CONTROLS + FIXED NOTES */}
      <main className={`diff-pane ${showDiffPane ? "" : "hidden-pane"}`}>
        <header className="stepper-header">
          <div className="stepper-topbar">
            <div className="stepper-left">
              {isDualPane && sidebarCollapsed && (
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() => setSidebarCollapsed(false)}
                  title="Expand sidebar (b)"
                  aria-label="Expand sidebar"
                >
                  <IconSidebarLeft />
                </button>
              )}

              {currentChapterGroup && (
                <>
                  <button
                    type="button"
                    className="stepper-pill"
                    onClick={() => setChapterMenuOpen((v) => !v)}
                    title={`${currentChapterGroup.chapter.title} ([ / ] to switch chapter)`}
                  >
                    <span className="truncate">
                      Ch {currentChapterGroup.chapterIndex + 1}/{chapterGroups.length} ·{" "}
                      {cleanChapterTitle(currentChapterGroup.chapter.title)}
                    </span>
                    <IconChevronDown size={12} />
                  </button>

                  <span
                    className="stepper-count"
                    title={
                      currentStep?.stepInChapter === 0
                        ? "Chapter overview"
                        : `File ${currentStep?.stepInChapter ?? 0} of ${currentChapterGroup.orderedFileIndices.length}`
                    }
                  >
                    {currentStep?.stepInChapter === 0
                      ? "Intro"
                      : `${currentStep?.stepInChapter ?? 0}/${currentChapterGroup.orderedFileIndices.length}`}
                  </span>
                </>
              )}

              {isDualPane && (
                <>
                  <span className="toolbar-sep" />

                  <div className="row-nowrap" style={{ gap: 1 }}>
                    <button
                      type="button"
                      className="icon-btn"
                      onClick={() => stepWalkthrough(-1)}
                      title="Previous step (k)"
                      aria-label="Previous step"
                    >
                      <IconChevronLeft />
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      onClick={() => stepWalkthrough(1)}
                      title="Next step (j)"
                      aria-label="Next step"
                    >
                      <IconChevronRight />
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      onClick={jumpToNextUndone}
                      title="Next undone file (g)"
                      aria-label="Next undone file"
                    >
                      <IconSkipForward />
                    </button>
                  </div>
                </>
              )}
            </div>

            <div className="row-nowrap" style={{ flexShrink: 0, gap: 4 }}>
              {isDualPane && selectedFile && (
                <>
                  <button
                    type="button"
                    className={`btn ${
                      syncDoneWithStage && selectedStageState === "partial"
                        ? "btn-partial"
                        : effectiveDoneKeys.has(selectedFile.fileKey)
                          ? "btn-active"
                          : ""
                    }`}
                    disabled={syncDoneWithStage && stagingBusy}
                    onClick={() => void toggleReviewed(selectedFile)}
                    title={
                      syncDoneWithStage
                        ? selectedStageState === "partial"
                          ? "Stage remaining unstaged changes & mark done (d)"
                          : effectiveDoneKeys.has(selectedFile.fileKey)
                            ? "Unmark done & unstage (d)"
                            : "Mark done & stage (d)"
                        : "Mark done (d)"
                    }
                  >
                    {effectiveDoneKeys.has(selectedFile.fileKey) && <IconCheck size={12} />}
                    {syncDoneWithStage && selectedStageState === "partial"
                      ? "Stage rest"
                      : "Done"}
                  </button>
                  {!syncDoneWithStage && selectedStageState === "unstaged" && (
                    <button
                      type="button"
                      className="btn btn-subtle"
                      disabled={stagingBusy}
                      onClick={() => void runStageAction("stage", [selectedFile], false)}
                      title="Stage file (s)"
                    >
                      Stage
                    </button>
                  )}
                  {!syncDoneWithStage && selectedStageState === "staged" && (
                    <button
                      type="button"
                      className="btn btn-staged"
                      disabled={stagingBusy}
                      onClick={() => void runStageAction("unstage", [selectedFile], false)}
                      title="Click to unstage (s)"
                    >
                      <IconCheck size={12} /> Staged
                    </button>
                  )}
                  {!syncDoneWithStage && selectedStageState === "partial" && (
                    <button
                      type="button"
                      className="btn btn-partial"
                      disabled={stagingBusy}
                      onClick={() => void runStageAction("stage", [selectedFile], true)}
                      title="Stage remaining unstaged changes (s)"
                    >
                      Stage rest
                    </button>
                  )}
                </>
              )}

              <button
                type="button"
                className={`btn ${pendingComments.length > 0 ? "btn-primary" : ""}`}
                onClick={() => setSubmitModalOpen(true)}
                title="Pending review comments & submit batch (Shift+S)"
              >
                <IconComment size={13} />
                {pendingComments.length > 0 ? `Submit (${pendingComments.length})` : "0"}
              </button>

              <button
                type="button"
                className={`icon-btn ${!controlsCollapsed ? "icon-btn-active" : ""}`}
                onClick={() => setControlsCollapsed((v) => !v)}
                title={controlsCollapsed ? "Show view controls (z)" : "Hide view controls (z)"}
                aria-expanded={!controlsCollapsed}
                aria-label="Toggle view controls"
              >
                <IconSliders />
              </button>
            </div>
          </div>

          {/* SEGMENTED DASH STEPPER BAR (Overview dash + one dash per file in chapter) */}
          {currentChapterGroup && (
            <div className="dash-stepper" role="navigation" aria-label="Chapter progress stepper">
              <button
                type="button"
                className={`dash-step dash-step-overview ${
                  activeTarget?.kind === "chapter" &&
                  activeTarget.chapterId === currentChapterGroup.chapter.id
                    ? "dash-step-active"
                    : ""
                }`}
                onClick={() => openChapterOverview(currentChapterGroup.chapter.id)}
                title={`Overview: ${currentChapterGroup.chapter.title} (o)`}
                aria-label="Chapter overview"
              >
                <span className="dash-bar" />
              </button>
              {currentChapterGroup.orderedFileIndices.map((fIdx, i) => {
                const f = files[fIdx];
                const isActive =
                  activeTarget?.kind === "file" && activeTarget.fileIdx === fIdx;
                const isDone = f && effectiveDoneKeys.has(f.fileKey);
                return (
                  <button
                    key={f.fileKey}
                    type="button"
                    className={`dash-step ${
                      isActive ? "dash-step-active" : isDone ? "dash-step-done" : ""
                    }`}
                    onClick={() => openFile(fIdx)}
                    title={`${i + 1}/${currentChapterGroup.orderedFileIndices.length}: ${f.displayName}${isDone ? " (done)" : ""}`}
                    aria-label={`File ${i + 1}: ${f.basename}`}
                  >
                    <span className="dash-bar" />
                  </button>
                );
              })}
            </div>
          )}

          {/* CHAPTER JUMP POPOVER */}
          {chapterMenuOpen && (
            <div className="chapter-popover" role="menu">
              <button
                type="button"
                className={`chapter-popover-item ${
                  activeTarget === null || activeTarget.kind === "intro"
                    ? "chapter-popover-item-active"
                    : ""
                }`}
                onClick={() => {
                  navigateToTarget({ kind: "intro" });
                  setChapterMenuOpen(false);
                }}
                title="Show all chapters and goals overview"
              >
                <span className="truncate">
                  <strong>All chapters</strong> — Review intro &amp; goals
                </span>
                <span className="badge">{chapterGroups.length}</span>
              </button>
              {chapterGroups.map((g) => {
                const isCur = g.chapter.id === currentChapterGroup?.chapter.id;
                const doneInCh = g.orderedFileIndices.filter(
                  (i) => files[i] && effectiveDoneKeys.has(files[i].fileKey)
                ).length;
                return (
                  <button
                    key={g.chapter.id}
                    type="button"
                    className={`chapter-popover-item ${
                      isCur ? "chapter-popover-item-active" : ""
                    }`}
                    onClick={() => openChapterOverview(g.chapter.id)}
                    title={`Open chapter overview: ${g.chapter.title}`}
                  >
                    <span className="truncate">
                      <strong>{g.chapterIndex + 1}.</strong> {g.chapter.title}
                    </span>
                    <span className="row-nowrap" style={{ flexShrink: 0, gap: 6, fontSize: 11 }}>
                      <span className="badge">
                        {doneInCh}/{g.orderedFileIndices.length}
                      </span>
                      <span className="stat-add">+{g.chapter.added}</span>
                      <span className="stat-del">-{g.chapter.deleted}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {/* SEPARATELY COLLAPSIBLE SINGLE-ROW CONTROLS TOOLBAR */}
          {!controlsCollapsed && (
            <div className="controls-row">
              {selectedFile ? (
                <>
                  <div className="row-nowrap" style={{ gap: 6 }}>
                    <div
                      className="segmented-control"
                      role="tablist"
                      aria-label="Diff comparison scope"
                      title="Diff scope (u toggles Unstaged / vs HEAD)"
                    >
                      {(
                        [
                          { id: "head", label: "vs HEAD" },
                          {
                            id: "unstaged",
                            label: selectedStageState === "partial" ? "Unstaged ●" : "Unstaged",
                          },
                          { id: "staged", label: "Staged" },
                        ] as Array<{ id: DiffScope; label: string }>
                      ).map((sc) => (
                        <button
                          key={sc.id}
                          type="button"
                          role="tab"
                          aria-selected={diffScope === sc.id}
                          className={`segmented-btn ${diffScope === sc.id ? "segmented-btn-active" : ""}`}
                          onClick={() => {
                            setActiveHunkIdx(-1);
                            setDiffScope(sc.id);
                          }}
                          title={
                            sc.id === "head"
                              ? "All working tree changes vs base ref (u)"
                              : sc.id === "unstaged"
                                ? "Only unstaged working tree delta (u)"
                                : "Only staged index changes"
                          }
                        >
                          {sc.label}
                        </button>
                      ))}
                    </div>

                    <div
                      className="segmented-control"
                      role="tablist"
                      aria-label="Diff layout"
                    >
                      {(["auto", "unified", "split"] as LayoutMode[]).map((mode) => (
                        <button
                          key={mode}
                          type="button"
                          role="tab"
                          aria-selected={layoutMode === mode}
                          className={`segmented-btn ${layoutMode === mode ? "segmented-btn-active" : ""}`}
                          onClick={() => setLayoutMode(mode)}
                          title={
                            mode === "auto"
                              ? "Automatically switch between Split and 1-column based on pane width"
                              : mode === "unified"
                                ? "Force 1-column unified diff"
                                : "Force side-by-side split diff"
                          }
                        >
                          {mode === "auto"
                            ? `Auto (${effectiveLayout === "split" ? "Split" : "1-col"})`
                            : mode === "unified"
                              ? "1-col"
                              : "Split"}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="row-nowrap" style={{ gap: 2 }}>
                    {hunkCount > 0 && (
                      <>
                        <div className="hunk-nav-group">
                          <button
                            type="button"
                            className="icon-btn"
                            onClick={() => jumpToHunk(-1)}
                            title="Previous change (p)"
                            aria-label="Previous change"
                          >
                            <IconChevronUp />
                          </button>
                          <span className="hunk-counter" title="Changes in file (p / n)">
                            {activeHunkIdx >= 0 ? `${activeHunkIdx + 1}/${hunkCount}` : `${hunkCount}Δ`}
                          </span>
                          <button
                            type="button"
                            className="icon-btn"
                            onClick={() => jumpToHunk(1)}
                            title="Next change (n)"
                            aria-label="Next change"
                          >
                            <IconChevronDown />
                          </button>
                        </div>
                        {mechanicalCount > 0 && (
                          <div className="hunk-rel-group">
                            {relevantHunkIndices.length > 0 ? (
                              <>
                                <button
                                  type="button"
                                  className="icon-btn icon-btn-rel"
                                  onClick={() => jumpToRelevantHunk(-1)}
                                  title="Previous relevant change (Shift+P)"
                                  aria-label="Previous relevant change"
                                >
                                  <IconChevronUp />
                                </button>
                                <span
                                  className="hunk-rel-badge"
                                  title={`${relevantHunkIndices.length} relevant, ${mechanicalCount} mechanical (Shift+P / Shift+N)`}
                                >
                                  {relevantHunkIndices.length} rel
                                </span>
                                <button
                                  type="button"
                                  className="icon-btn icon-btn-rel"
                                  onClick={() => jumpToRelevantHunk(1)}
                                  title="Next relevant change (Shift+N)"
                                  aria-label="Next relevant change"
                                >
                                  <IconChevronDown />
                                </button>
                              </>
                            ) : (
                              <span
                                className="hunk-mech-only-badge"
                                title={`All ${mechanicalCount} change${mechanicalCount === 1 ? "" : "s"} classified as mechanical (renames, imports, comments, or formatting)`}
                              >
                                mech only
                              </span>
                            )}
                          </div>
                        )}
                        <span className="toolbar-sep" />
                      </>
                    )}
                    {resolvedHints.length > 0 && (
                      <>
                        <div className="hint-nav-group">
                          <button
                            type="button"
                            className={`icon-btn icon-btn-hint ${hintsExpanded ? "icon-btn-active" : ""}`}
                            onClick={() =>
                              setHintsExpanded((v) => {
                                if (v) setActiveHintIdx(-1);
                                return !v;
                              })
                            }
                            title={`Toggle inline review hints (i) · ${resolvedHints.length} in file`}
                            aria-label="Toggle inline hints"
                          >
                            <IconHint size={13} />
                          </button>
                          <button
                            type="button"
                            className="icon-btn icon-btn-hint"
                            onClick={() => jumpToHint(-1)}
                            title="Previous hint (Shift+H)"
                            aria-label="Previous hint"
                          >
                            <IconChevronUp />
                          </button>
                          <span
                            className="hint-counter"
                            title="Inline review hints (Shift+H / h · i to toggle all)"
                          >
                            {activeHintIdx >= 0
                              ? `${activeHintIdx + 1}/${resolvedHints.length}`
                              : `${resolvedHints.length}`}
                          </span>
                          <button
                            type="button"
                            className="icon-btn icon-btn-hint"
                            onClick={() => jumpToHint(1)}
                            title="Next hint (h)"
                            aria-label="Next hint"
                          >
                            <IconChevronDown />
                          </button>
                        </div>
                        <span className="toolbar-sep" />
                      </>
                    )}
                    <button
                      type="button"
                      className={`btn ${showWholeFile ? "btn-active" : ""}`}
                      disabled={activeDiff?.gitKind === "NEW" || activeDiff?.gitKind === "CLEAN"}
                      onClick={() => setShowWholeFile((v) => !v)}
                      title="Toggle Whole file (w)"
                    >
                      <IconFileFull size={13} />
                      {activeDiff?.gitKind === "NEW" ? "New" : "Full"}
                    </button>
                    <button
                      type="button"
                      className={`icon-btn ${wrapLines ? "icon-btn-active" : ""}`}
                      onClick={() => setWrapLines((v) => !v)}
                      title={wrapLines ? "Line wrap: On" : "Line wrap: Off"}
                      aria-label="Toggle line wrap"
                    >
                      <IconWrap />
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      onClick={openCommentOnFocusedHunk}
                      title="Add comment on current change (c)"
                      aria-label="Add comment"
                    >
                      <IconPlus />
                    </button>
                    {isDualPane && (
                      <button
                        type="button"
                        className="icon-btn"
                        onClick={() => void handleOpenInEditor(selectedFile)}
                        title={
                          canMessage
                            ? "Open in Antigravity editor (falls back to copying path)"
                            : "Copy file path (Open in editor requires conversation side pane)"
                        }
                        aria-label={canMessage ? "Open in editor" : "Copy file path"}
                      >
                        <IconExternal />
                      </button>
                    )}
                    <button
                      type="button"
                      className={`icon-btn ${shortcutsOpen ? "icon-btn-active" : ""}`}
                      onClick={() => setShortcutsOpen((v) => !v)}
                      title="Keyboard shortcuts (?)"
                      aria-label="Keyboard shortcuts"
                    >
                      <IconKeyboard />
                    </button>
                  </div>
                </>
              ) : (
                <div className="row-between" style={{ width: "100%" }}>
                  <span className="subtitle truncate">
                    <kbd className="kbd">j</kbd> next · <kbd className="kbd">[</kbd>{" "}
                    <kbd className="kbd">]</kbd> chapters · <kbd className="kbd">g</kbd> next
                    undone · <kbd className="kbd">?</kbd> shortcuts
                  </span>
                  <button
                    type="button"
                    className={`icon-btn ${shortcutsOpen ? "icon-btn-active" : ""}`}
                    onClick={() => setShortcutsOpen((v) => !v)}
                    title="Keyboard shortcuts (?)"
                    aria-label="Keyboard shortcuts"
                  >
                    <IconKeyboard />
                  </button>
                </div>
              )}
            </div>
          )}
        </header>

        {toast && (
          <div className="toast-pill" role="status" aria-live="polite">
            {toast}
          </div>
        )}

        {findOpen && selectedFile && activeDiff && !activeDiff.isBinary && (
          <div className="diff-find-bar" role="search" aria-label="Find in file diff">
            <input
              ref={findInputRef}
              type="text"
              className="diff-find-input"
              value={findQuery}
              onChange={(e) => setFindQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  scrollToFindMatch(findMatchIdx + (e.shiftKey ? -1 : 1));
                } else if (e.key === "Escape") {
                  e.preventDefault();
                  setFindOpen(false);
                }
              }}
              placeholder="Find in file…"
              aria-label="Find in file"
              autoFocus
            />
            <span className="diff-find-count">
              {findQuery
                ? findMatches.length > 0
                  ? `${Math.min(findMatchIdx + 1, findMatches.length)}/${findMatches.length}`
                  : "0/0"
                : ""}
            </span>
            <button
              type="button"
              className={`icon-btn diff-find-case ${findCaseSensitive ? "icon-btn-active" : ""}`}
              onClick={() => setFindCaseSensitive((v) => !v)}
              title="Match case"
              aria-label="Match case"
              aria-pressed={findCaseSensitive}
            >
              Aa
            </button>
            <button
              type="button"
              className="icon-btn"
              disabled={findMatches.length === 0}
              onClick={() => scrollToFindMatch(findMatchIdx - 1)}
              title="Previous match (Shift+Enter)"
              aria-label="Previous match"
            >
              <IconChevronUp />
            </button>
            <button
              type="button"
              className="icon-btn"
              disabled={findMatches.length === 0}
              onClick={() => scrollToFindMatch(findMatchIdx + 1)}
              title="Next match (Enter)"
              aria-label="Next match"
            >
              <IconChevronDown />
            </button>
            <button
              type="button"
              className="icon-btn"
              onClick={() => setFindOpen(false)}
              title="Close find (Esc)"
              aria-label="Close find"
            >
              <IconClose size={12} />
            </button>
          </div>
        )}

        {/* FIXED, SEPARATELY COLLAPSIBLE FILE REVIEW NOTES BAR */}
        {selectedFile && (() => {
          const { dir, file } = splitDisplayPath(selectedFile.repoName, selectedFile.path);
          const { shortText, detailText } = splitFileNotes(
            selectedFile.note,
            selectedFile.detail
          );
          const hasAnyNotes = Boolean(
            shortText || detailText || currentChapterGroup?.chapter.goal
          );
          const hasMoreDetail = Boolean(detailText || currentChapterGroup?.chapter.goal);
          return (
          <div className="file-context-bar">
            <button
              type="button"
              className="file-notes-toggle"
              onClick={() =>
                setNotesMode((m) =>
                  m === "hidden" ? "short" : m === "short" && hasMoreDetail ? "detailed" : "hidden"
                )
              }
              aria-expanded={notesMode !== "hidden"}
              title={`${selectedFile.repoName}/${selectedFile.path} — toggle notes (r) · detailed (Shift+R)`}
            >
              <span className="row-nowrap" style={{ gap: 6, minWidth: 0, flex: 1 }}>
                <span className="chapter-chevron">
                  {notesMode === "hidden" ? (
                    <IconChevronRight size={13} />
                  ) : (
                    <IconChevronDown size={13} />
                  )}
                </span>
                <span className={`role-dot role-dot-${selectedFile.role}`} />
                <span className="badge">
                  {(ROLE_META[selectedFile.role] ?? ROLE_META.plumbing).label}
                </span>
                {activeLanguage && (
                  <span className="badge badge-lang">{activeLanguage}</span>
                )}
                <span className="file-path-wrap">
                  {dir && <span className="file-path-dir">{dir}</span>}
                  <span className="file-path-file">{file}</span>
                </span>
              </span>
              <span className="row-nowrap" style={{ fontSize: 12, flexShrink: 0, gap: 6 }}>
                {selectedFileComments.length > 0 && (
                  <span className="badge badge-comment">
                    <IconComment size={10} /> {selectedFileComments.length}
                  </span>
                )}
                {selectedFile.gitKind === "NEW" ? (
                  <span className="stat-add">+{selectedFile.added}</span>
                ) : (
                  <>
                    <span className="stat-add">+{selectedFile.added}</span>
                    <span className="stat-del">-{selectedFile.deleted}</span>
                  </>
                )}
              </span>
            </button>
            {notesMode !== "hidden" && hasAnyNotes && (
              <div className="file-notes-body">
                {shortText && (
                  <p className="file-note-primary">
                    {shortText}
                    {notesMode === "short" && hasMoreDetail && (
                      <>
                        {" "}
                        <button
                          type="button"
                          className="gap-btn file-note-more"
                          onClick={() => setNotesMode("detailed")}
                          title="Show detailed review note (Shift+R)"
                        >
                          More
                        </button>
                      </>
                    )}
                  </p>
                )}
                {notesMode === "detailed" && detailText && (
                  <p className="file-note-detail">{detailText}</p>
                )}
                {notesMode === "detailed" && currentChapterGroup?.chapter.goal && (
                  <p className="file-note-chapter">
                    <button
                      type="button"
                      className="gap-btn"
                      onClick={() => openChapterOverview(currentChapterGroup.chapter.id)}
                      title="Open full chapter overview (o)"
                    >
                      {currentChapterGroup.chapter.title}
                    </button>{" "}
                    — {currentChapterGroup.chapter.goal}
                    {shortText && (
                      <>
                        {" · "}
                        <button
                          type="button"
                          className="gap-btn file-note-more"
                          onClick={() => setNotesMode("short")}
                          title="Collapse to short summary (Shift+R)"
                        >
                          Less
                        </button>
                      </>
                    )}
                  </p>
                )}
              </div>
            )}
          </div>
          );
        })()}

        {/* MAIN CONTENT: CHAPTER OVERVIEW OR LIVE FILE DIFF */}
        {activeTarget?.kind === "chapter" && currentChapterGroup ? (
          <ChapterOverview
            chapter={currentChapterGroup.chapter}
            chapterIndex={currentChapterGroup.chapterIndex}
            totalChapters={chapterGroups.length}
            orderedFiles={currentChapterGroup.orderedFileIndices.map((idx) => files[idx])}
            reviewedKeys={effectiveDoneKeys}
            commentCountByFile={commentCountByFile}
            getStageState={getStageState}
            onOpenFile={openFile}
            onToggleReviewed={(f) => void toggleReviewed(f)}
            onStartChapter={() => {
              const firstIdx = currentChapterGroup.orderedFileIndices[0];
              if (firstIdx !== undefined) openFile(firstIdx);
            }}
            onStepChapter={stepChapter}
            scrollRef={diffScrollRef}
          />
        ) : !selectedFile ? (
          <ReviewIntro
            title={payload.title ?? "Code Review"}
            summary={payload.summary ?? ""}
            repos={payload.repos ?? []}
            chapterGroups={chapterGroups}
            files={files}
            reviewedKeys={effectiveDoneKeys}
            totals={totals}
            onOpenChapter={openChapterOverview}
            onStartReview={() => {
              const firstUndone = findNextUndoneStep(walkthroughSteps, files, effectiveDoneKeys, null);
              if (firstUndone) {
                navigateToTarget(firstUndone);
              } else if (walkthroughSteps[0]) {
                navigateToTarget(walkthroughSteps[0].target);
              }
            }}
            footer={renderAppFooter("intro")}
            scrollRef={diffScrollRef}
          />
        ) : (
          <div ref={diffScrollRef} className="diff-scroll">
            {loadingDiffKey === activeCacheKey && !activeDiff ? (
              <div className="empty-state">Loading live git diff…</div>
            ) : diffError ? (
              <div className="empty-state">
                <div className="stat-del">Failed to load diff</div>
                <p className="subtitle">{diffError}</p>
                <button
                  type="button"
                  className="btn"
                  onClick={() => void loadDiffForFile(selectedFile, diffScope, true)}
                >
                  Retry
                </button>
              </div>
            ) : activeDiff?.isBinary ? (
              <div className="empty-state">Binary file — diff preview unavailable.</div>
            ) : activeDiff && activeDiff.rows.length === 0 ? (
              <div className="empty-state">
                <div>{activeDiff.scopeNote || "Empty file or no textual diff lines."}</div>
                {diffScope !== "head" && (
                  <button
                    type="button"
                    className="btn btn-compact"
                    onClick={() => {
                      setActiveHunkIdx(-1);
                      setDiffScope("head");
                    }}
                  >
                    Switch to vs HEAD
                  </button>
                )}
              </div>
            ) : activeDiff ? (
              <div ref={diffTableWrapRef} className="diff-table-wrap">
                {activeDiff.truncated && (
                  <div className="notice-bar">
                    Large file truncated at 6,000 lines / 512 KB for fast rendering.
                  </div>
                )}

                {effectiveLayout === "split" && activeDiff.gitKind === "MOD" ? (
                  <table className="diff-table diff-table-split">
                    <colgroup>
                      <col style={{ width: 42 }} />
                      <col style={{ width: "calc(50% - 42px)" }} />
                      <col style={{ width: 42 }} />
                      <col style={{ width: "calc(50% - 42px)" }} />
                    </colgroup>
                    <tbody>
                      {activeSegments.map((seg, sIdx) => {
                        if (seg.kind === "gap") {
                          return renderGapRow(seg, 4);
                        }

                        const pairs = buildSplitPairs(activeDiff.rows, seg.start, seg.end);
                        const wrapCls = wrapLines ? "code-wrap" : "code-nowrap";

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
                          const findRowsAttr = [lRowIdx, rRowIdx]
                            .filter((n) => n >= 0)
                            .join(" ");
                          const hunkIdx =
                            hunkStartMap.get(lRowIdx) ?? hunkStartMap.get(rRowIdx);
                          const rowHunk =
                            rowToHunkMap.get(lRowIdx) ?? rowToHunkMap.get(rRowIdx);
                          const isMech = Boolean(rowHunk && !rowHunk.isRelevant);
                          const splitRowCls = [
                            hunkIdx !== undefined && hunkIdx === activeHunkIdx
                              ? "hunk-row-active"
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

                          const rowHints = [
                            ...(lRowIdx >= 0 ? (hintsByRowMap.get(lRowIdx) ?? []) : []),
                            ...(rRowIdx >= 0 && rRowIdx !== lRowIdx
                              ? (hintsByRowMap.get(rRowIdx) ?? [])
                              : []),
                          ];
                          const primaryHint = rowHints[0];

                          return (
                            <React.Fragment key={`${sIdx}-${pIdx}`}>
                              <tr
                                data-hunk-idx={hunkIdx}
                                data-find-rows={findRowsAttr || undefined}
                                className={splitRowCls || undefined}
                              >
                                <td
                                  className={`diff-num ${
                                    l ? (l[0] === "d" ? "num-del" : "") : "cell-empty"
                                  } ${l?.[1] ? "diff-num-clickable" : ""}`}
                                  title={l?.[1] ? "Click to comment on old line" : undefined}
                                  onClick={() => {
                                    if (l?.[1]) {
                                      openCommentOnLine(selectedFile, l[1], "old", l[3]);
                                    }
                                  }}
                                >
                                  {l?.[1] ?? ""}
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
                                  } ${r?.[2] ? "diff-num-clickable" : ""}`}
                                  title={r?.[2] ? "Click to comment on new line" : undefined}
                                  onClick={() => {
                                    if (r?.[2]) {
                                      openCommentOnLine(selectedFile, r[2], "new", r[3]);
                                    }
                                  }}
                                >
                                  {r?.[2] ?? ""}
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
                                        primaryHint.kind === "skip" ? "hint-pill-skip" : ""
                                      }`}
                                      onClick={() =>
                                        activeHintIdx === primaryHint.hintIdx && !hintsExpanded
                                          ? setActiveHintIdx(-1)
                                          : focusHint(primaryHint.hintIdx)
                                      }
                                      title={`${primaryHint.kind === "skip" ? "Skip" : "Focus"} hint (i / h): ${primaryHint.text}`}
                                    >
                                      <IconHint size={10} />
                                      {primaryHint.kind === "skip" ? "skip" : "hint"}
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
                              {rowPending.length > 0 &&
                                renderInlinePendingComments(rowPending, 4)}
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
                          return renderGapRow(seg, 3);
                        }

                        const wrapCls = wrapLines ? "code-wrap" : "code-nowrap";
                        const slice = activeDiff.rows.slice(seg.start, seg.end);
                        return slice.map((row, rIdx) => {
                          const absIdx = seg.start + rIdx;
                          const [t, oldN, newN, text] = row;
                          const rowHtmlRaw = highlightedRows[absIdx] ?? "";
                          const rowHtml =
                            findOpen && findQuery && matchedRowSet.has(absIdx)
                              ? applyFindMarksToHtml(
                                  rowHtmlRaw,
                                  findQuery,
                                  findCaseSensitive,
                                  activeFindMatch?.rowIdx === absIdx
                                    ? activeFindMatch.occurrenceInRow
                                    : null
                                )
                              : rowHtmlRaw;
                          const hunkIdx = hunkStartMap.get(absIdx);
                          const rowHunk = rowToHunkMap.get(absIdx);
                          const isMech = Boolean(rowHunk && !rowHunk.isRelevant);
                          const rowCls = [
                            t === "a" ? "row-add" : t === "d" ? "row-del" : "",
                            hunkIdx !== undefined && hunkIdx === activeHunkIdx
                              ? "hunk-row-active"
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

                          const rowHints = hintsByRowMap.get(absIdx) ?? [];
                          const primaryHint = rowHints[0];

                          return (
                            <React.Fragment key={`${sIdx}-${rIdx}`}>
                              <tr
                                className={rowCls || undefined}
                                data-hunk-idx={hunkIdx}
                                data-find-rows={String(absIdx)}
                              >
                                <td
                                  className={`diff-num ${numCls} ${
                                    oldN ? "diff-num-clickable" : ""
                                  }`}
                                  title={oldN ? "Click to comment on old line" : undefined}
                                  onClick={() => {
                                    if (oldN) {
                                      openCommentOnLine(selectedFile, oldN, "old", text);
                                    }
                                  }}
                                >
                                  {oldN ?? ""}
                                </td>
                                <td
                                  className={`diff-num ${numCls} ${
                                    newN ? "diff-num-clickable" : ""
                                  }`}
                                  title={newN ? "Click to comment on new line" : undefined}
                                  onClick={() => {
                                    if (newN) {
                                      openCommentOnLine(selectedFile, newN, "new", text);
                                    }
                                  }}
                                >
                                  {newN ?? ""}
                                </td>
                                <td className={`diff-code ${wrapCls}`}>
                                  <span className={`diff-sign ${signCls}`}>{sign}</span>
                                  <span dangerouslySetInnerHTML={{ __html: rowHtml }} />
                                  {primaryHint ? (
                                    <button
                                      type="button"
                                      className={`hint-pill-btn ${
                                        primaryHint.kind === "skip" ? "hint-pill-skip" : ""
                                      }`}
                                      onClick={() =>
                                        activeHintIdx === primaryHint.hintIdx && !hintsExpanded
                                          ? setActiveHintIdx(-1)
                                          : focusHint(primaryHint.hintIdx)
                                      }
                                      title={`${primaryHint.kind === "skip" ? "Skip" : "Focus"} hint (i / h): ${primaryHint.text}`}
                                    >
                                      <IconHint size={10} />
                                      {primaryHint.kind === "skip" ? "skip" : "hint"}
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
                              {rowHints.length > 0 && renderInlineHintRows(rowHints, 3)}
                              {rowPending.length > 0 &&
                                renderInlinePendingComments(rowPending, 3)}
                              {isCommentOpen && renderCommentComposerRow(3)}
                            </React.Fragment>
                          );
                        });
                      })}
                    </tbody>
                  </table>
                )}
              </div>
            ) : null}
          </div>
        )}

        {!isDualPane &&
          activeTarget !== null &&
          !commentTarget &&
          !submitModalOpen &&
          !shortcutsOpen && (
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
                          onClick={() =>
                            mechanicalCount > 0 && relevantHunkIndices.length > 0
                              ? jumpToRelevantHunk(-1)
                              : jumpToHunk(-1)
                          }
                          title={
                            mechanicalCount > 0 && relevantHunkIndices.length > 0
                              ? "Previous relevant change"
                              : "Previous change"
                          }
                          aria-label="Previous change"
                        >
                          <IconChevronUp size={19} />
                        </button>
                        <span className="hunk-counter">
                          {mechanicalCount > 0 && relevantHunkIndices.length > 0
                            ? `${relevantHunkIndices.length}`
                            : `${hunkCount}`}
                        </span>
                        <button
                          type="button"
                          className="mobile-thumb-btn"
                          onClick={() =>
                            mechanicalCount > 0 && relevantHunkIndices.length > 0
                              ? jumpToRelevantHunk(1)
                              : jumpToHunk(1)
                          }
                          title={
                            mechanicalCount > 0 && relevantHunkIndices.length > 0
                              ? "Next relevant change"
                              : "Next change"
                          }
                          aria-label="Next change"
                        >
                          <IconChevronDown size={19} />
                        </button>
                      </div>
                    )}

                    {resolvedHints.length > 0 && (
                      <button
                        type="button"
                        className="mobile-thumb-btn icon-btn-hint"
                        onClick={() => jumpToHint(1)}
                        title="Jump to next review hint (h)"
                        aria-label="Next review hint"
                      >
                        <IconHint size={19} />
                        <span className="mobile-thumb-badge">
                          {activeHintIdx >= 0
                            ? `${activeHintIdx + 1}/${resolvedHints.length}`
                            : resolvedHints.length}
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
                      onClick={() =>
                        setNotesMode((m) =>
                          m === "hidden" ? "short" : m === "short" ? "detailed" : "hidden"
                        )
                      }
                      title={`Review notes: ${notesMode} (tap to cycle hidden → short → detailed)`}
                      aria-label={`Review notes: ${notesMode}`}
                    >
                      <IconNote size={19} />
                      {notesMode === "detailed" && <span className="note-mode-plus">+</span>}
                    </button>

                    <button
                      type="button"
                      className={`mobile-thumb-btn mobile-thumb-labeled ${
                        effectiveDoneKeys.has(selectedFile.fileKey) ? "btn-active" : ""
                      }`}
                      disabled={syncDoneWithStage && stagingBusy}
                      onClick={() => void toggleReviewed(selectedFile)}
                      title={
                        syncDoneWithStage
                          ? "Mark done & stage file"
                          : "Mark file reviewed"
                      }
                    >
                      <IconCheck size={17} />
                      <span>
                        {effectiveDoneKeys.has(selectedFile.fileKey)
                          ? "Done"
                          : syncDoneWithStage && selectedStageState === "unstaged"
                            ? "Stage"
                            : "Done"}
                      </span>
                    </button>

                    <button
                      type="button"
                      className="mobile-thumb-btn mobile-thumb-labeled btn-subtle"
                      onClick={() => stepWalkthrough(1)}
                      title="Next file or chapter"
                    >
                      <span>Next</span>
                      <IconChevronRight size={17} />
                    </button>
                  </>
                ) : activeTarget.kind === "chapter" && currentChapterGroup ? (
                  <>
                    {chapterGroups.length > 1 && (
                      <div className="mobile-dock-cluster">
                        <button
                          type="button"
                          className="mobile-thumb-btn"
                          onClick={() => stepChapter(-1)}
                          title="Previous chapter"
                          aria-label="Previous chapter"
                        >
                          <IconChevronLeft size={16} />
                        </button>
                        <span className="hunk-counter">
                          {currentChapterGroup.chapterIndex + 1}/{chapterGroups.length}
                        </span>
                        <button
                          type="button"
                          className="mobile-thumb-btn"
                          onClick={() => stepChapter(1)}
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
                      onClick={() => stepWalkthrough(1)}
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
                    onClick={() => {
                      const firstUndone = findNextUndoneStep(
                        walkthroughSteps,
                        files,
                        effectiveDoneKeys,
                        null
                      );
                      if (firstUndone) {
                        navigateToTarget(firstUndone);
                      } else if (walkthroughSteps[0]) {
                        navigateToTarget(walkthroughSteps[0].target);
                      }
                    }}
                    title="Start or continue review walkthrough"
                  >
                    <span>
                      {effectiveDoneKeys.size > 0 && effectiveDoneKeys.size < files.length
                        ? "Continue review"
                        : "Start review"}
                    </span>
                    <IconChevronRight size={15} />
                  </button>
                )}
              </div>

              <div className="mobile-dock-secondary">
                <button
                  type="button"
                  className="mobile-sec-btn"
                  onClick={() => void toggleMobileHand()}
                  title={
                    mobileHand === "right"
                      ? "Move thumb controls to left hand"
                      : "Move thumb controls to right hand"
                  }
                  aria-label="Switch handedness"
                >
                  <IconSwitch size={13} />
                  <span>{mobileHand === "right" ? "Left" : "Right"}</span>
                </button>
                <button
                  type="button"
                  className="mobile-sec-btn"
                  onClick={() => setActiveTarget(null)}
                  title="Switch to files sidebar"
                >
                  <IconSidebarLeft size={13} />
                  <span>Files</span>
                </button>
                <button
                  type="button"
                  className="mobile-sec-btn"
                  onClick={() => stepWalkthrough(-1)}
                  title="Previous file or chapter"
                >
                  <IconChevronLeft size={13} />
                  <span>Prev</span>
                </button>
                {selectedFile && (
                  <>
                    {syncDoneWithStage && (
                      <button
                        type="button"
                        className={`mobile-sec-btn ${
                          diffScope === "unstaged" ? "mobile-sec-btn-active" : ""
                        }`}
                        onClick={() => {
                          setActiveHunkIdx(-1);
                          setDiffScope((prev) => (prev === "unstaged" ? "head" : "unstaged"));
                        }}
                        title="Toggle Unstaged delta vs full HEAD diff"
                      >
                        <span>
                          {diffScope === "unstaged"
                            ? "Unstaged"
                            : selectedStageState === "partial"
                              ? "HEAD ●"
                              : "HEAD"}
                        </span>
                      </button>
                    )}
                    <button
                      type="button"
                      className="mobile-sec-btn"
                      onClick={openCommentOnFocusedHunk}
                      title="Add comment on current change"
                    >
                      <IconComment size={13} />
                      <span>Comment</span>
                    </button>
                    <button
                      type="button"
                      className={`mobile-sec-btn ${showWholeFile ? "mobile-sec-btn-active" : ""}`}
                      disabled={activeDiff?.gitKind === "NEW" || activeDiff?.gitKind === "CLEAN"}
                      onClick={() => setShowWholeFile((v) => !v)}
                      title="Toggle Whole file view"
                    >
                      <IconFileFull size={13} />
                      <span>Full</span>
                    </button>
                  </>
                )}
              </div>
            </nav>
          )}
      </main>

      {submitModalOpen && (
        <SubmitReviewModal
          comments={pendingComments}
          summary={reviewSummaryDraft}
          onSummaryChange={setReviewSummaryDraft}
          canMessage={canMessage}
          submitting={submittingReview}
          onSubmit={() => void handleSubmitBatchReview()}
          onCopyMarkdown={() => void handleCopyBatchMarkdown()}
          onDeleteComment={(id) => void handleDeletePendingComment(id)}
          onClearAll={() => {
            void persistPendingComments([]);
            setSubmitModalOpen(false);
            showToast("Cleared pending comments.");
          }}
          onJumpToComment={(c) => {
            const match = files.find((f) => f.fileKey === c.fileKey);
            if (match) {
              openFile(match.idx);
            }
            setSubmitModalOpen(false);
          }}
          onClose={() => setSubmitModalOpen(false)}
        />
      )}

      {shortcutsOpen && (
        <div
          className="shortcuts-backdrop"
          onClick={() => setShortcutsOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Keyboard shortcuts"
        >
          <div className="shortcuts-modal" onClick={(e) => e.stopPropagation()}>
            <div className="shortcuts-header">
              <span className="title-main">Keyboard Shortcuts</span>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setShortcutsOpen(false)}
                title="Close shortcuts (Esc)"
                aria-label="Close"
              >
                <IconClose />
              </button>
            </div>
            <div className="shortcuts-list">
              {SHORTCUT_ITEMS.map((item) => (
                <div key={item.label} className="shortcut-row">
                  <span>{item.label}</span>
                  <span className="shortcut-keys">
                    {item.keys.map((k) => (
                      <kbd key={k} className="kbd">
                        {k}
                      </kbd>
                    ))}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
