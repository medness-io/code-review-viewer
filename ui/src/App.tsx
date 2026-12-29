import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  App as McpApp,
  applyDocumentTheme,
  applyHostStyleVariables,
} from "@modelcontextprotocol/ext-apps";
import { z } from "zod";
import { ChapterOverview } from "./components/ChapterOverview";
import { DiffTable } from "./components/DiffTable";
import { LauncherView } from "./components/LauncherView";
import { ReviewMobileDock, SidebarMobileDock } from "./components/MobileDock";
import { QuickGuideCard, QuickGuideSettings, useQuickGuide } from "./components/QuickGuide";
import { ReviewIntro } from "./components/ReviewIntro";
import { ShortcutsModal } from "./components/ShortcutsModal";
import { ToastStack } from "./components/ToastStack";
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
  IconLayoutSplit,
  IconLayoutUnified,
  IconPlus,
  IconRefresh,
  IconSettings,
  IconSidebarLeft,
  IconSkipForward,
  IconSwitch,
  IconWrap,
} from "./components/Icons";
import { SubmitReviewModal } from "./components/SubmitReviewModal";
import {
  cleanChapterTitle,
  FEEDBACK_URL,
  IS_MAC,
  MOD_ADD_LABEL,
  MOD_SEND_LABEL,
  REPO_URL,
  ROLE_META,
  splitDisplayPath,
  splitFileNotes,
  SPONSOR_URL,
  toFileUri,
  type AgentStatusBanner,
  type CommentTarget,
  type FilterKind,
  type LayoutMode,
  type NotesMode,
  type QaNotification,
  type SidebarViewMode,
  type StaleUpdateInfo,
  type ToastItem,
} from "./utils";
import {
  formatAskWhyMessage,
  formatBatchReviewMessage,
  formatSingleComment,
} from "./comments";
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
  ChatMismatchInfo,
  DetectedRepoSummary,
  DiffScope,
  FileDiffResponse,
  FileRole,
  PendingComment,
  RecentReviewSummary,
  ReviewFileItem,
  ReviewPayload,
  StageState,
  ViewerSettings,
} from "./types";

function normalizeRootPath(p: string): string {
  return p.trim().replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
}

function rootsOverlap(a: string, b: string): boolean {
  const na = normalizeRootPath(a);
  const nb = normalizeRootPath(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  // Avoid matching a bare Windows drive letter like "c:" against every path on drive C:
  if (/^[a-z]:$/.test(na) || /^[a-z]:$/.test(nb)) return false;
  return na.startsWith(`${nb}/`) || nb.startsWith(`${na}/`);
}

const TOGGLE_PANE_SCHEMA = z.object({ isError: z.boolean().optional() }).passthrough();

export function App() {
  const appRef = useRef<McpApp | null>(null);
  const diffScrollRef = useRef<HTMLDivElement | null>(null);
  const diffTableWrapRef = useRef<HTMLDivElement | null>(null);
  const sidebarScrollRef = useRef<HTMLDivElement | null>(null);
  const lastActiveTargetRef = useRef<ActiveViewTarget | null>(null);
  const findInputRef = useRef<HTMLInputElement | null>(null);
  const quickGuideHydrateRef = useRef<(settings?: ViewerSettings | null) => void>(() => {});

  const [payload, setPayload] = useState<ReviewPayload | null>(null);
  const [loadingInitial, setLoadingInitial] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [canMessage, setCanMessage] = useState(false);
  const [hostContext, setHostContext] = useState<{
    conversationId?: string;
    conversationName?: string;
    workspaceRoots: string[];
  }>({ workspaceRoots: [] });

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
  const [isTouchDevice, setIsTouchDevice] = useState<boolean>(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return false;
    }
    return (
      window.matchMedia("(pointer: coarse)").matches ||
      window.matchMedia("(hover: none)").matches
    );
  });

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
  const [groupReviewsByProject, setGroupReviewsByProject] = useState<boolean>(false);
  const [showShortcutBadges, setShowShortcutBadges] = useState<boolean>(true);
  const [chapterMenuOpen, setChapterMenuOpen] = useState<boolean>(false);
  const [recentReviews, setRecentReviews] = useState<RecentReviewSummary[]>([]);
  const [detectedRepos, setDetectedRepos] = useState<DetectedRepoSummary[]>([]);
  const [switchingReview, setSwitchingReview] = useState<boolean>(false);

  const [controlsCollapsed, setControlsCollapsed] = useState<boolean>(() =>
    typeof window !== "undefined" ? window.innerWidth < 640 : false
  );
  const [notesMode, setNotesMode] = useState<NotesMode>("short");
  const [activeHunkIdx, setActiveHunkIdx] = useState<number>(-1);
  const [cursorRowIdx, setCursorRowIdx] = useState<number | null>(null);
  const [cursorMode, setCursorMode] = useState<"explicit" | "scroll">("explicit");
  const cursorModeRef = useRef<"explicit" | "scroll">("explicit");
  const scrollAnchorTopRef = useRef<number | null>(null);
  const programmaticScrollUntilRef = useRef<number>(0);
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

  const [toast, setToast] = useState<ToastItem | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const [staleUpdate, setStaleUpdate] = useState<StaleUpdateInfo | null>(null);
  const dismissedUpdateTokenRef = useRef<string | null>(null);
  const [agentStatus, setAgentStatus] = useState<AgentStatusBanner | null>(null);
  const pendingAgentRef = useRef<{ startedAt: number; seenRunning: boolean } | null>(null);
  const [qaNotifications, setQaNotifications] = useState<QaNotification[]>([]);
  const prevPayloadRef = useRef<ReviewPayload | null>(null);
  const lastSeenDiskFpRef = useRef<string | null>(null);
  const lastSeenFileFpsRef = useRef<Record<string, string>>({});
  const diskDebounceTimerRef = useRef<number | null>(null);
  const diffCacheRef = useRef<Record<string, FileDiffResponse>>({});
  const selectedFileRef = useRef<ReviewFileItem | null>(null);
  const diffScopeRef = useRef<DiffScope>("head");
  const pendingQaScrollRef = useRef<{ fileKey: string; line: number; text: string } | null>(null);

  const dismissToast = useCallback(() => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    setToast(null);
  }, []);

  const showToast = useCallback(
    (
      msg: string,
      options?: { actionLabel?: string; onAction?: () => void; durationMs?: number }
    ) => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
        toastTimerRef.current = null;
      }
      const nextToast = {
        message: msg,
        actionLabel: options?.actionLabel,
        onAction: options?.onAction,
      };
      setToast(nextToast);
      const duration = options?.durationMs ?? (options?.onAction ? 6000 : 3200);
      toastTimerRef.current = window.setTimeout(() => {
        toastTimerRef.current = null;
        setToast((prev) => (prev === nextToast ? null : prev));
      }, duration);
    },
    []
  );

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const applyReviewPayload = useCallback((next: ReviewPayload | null) => {
    const prev = prevPayloadRef.current;
    const isSameReview = Boolean(
      prev && next && !next.empty && prev.reviewKey && prev.reviewKey === next.reviewKey
    );

    if (isSameReview && prev?.files && next?.files) {
      const prevQaSigs = new Set<string>();
      for (const f of prev.files) {
        for (const h of f.hints ?? []) {
          if (h.kind === "qa") {
            prevQaSigs.add(`${f.fileKey}::${h.line}::${h.question || ""}::${h.text}`);
          }
        }
      }
      const newlyArrived: QaNotification[] = [];
      for (const f of next.files) {
        for (const h of f.hints ?? []) {
          if (h.kind !== "qa") continue;
          const sig = `${f.fileKey}::${h.line}::${h.question || ""}::${h.text}`;
          if (!prevQaSigs.has(sig)) {
            newlyArrived.push({
              id: `${sig}::${Date.now()}_${newlyArrived.length}`,
              fileIdx: f.idx,
              fileKey: f.fileKey,
              repoId: f.repoId,
              basename: f.basename,
              path: f.path,
              line: h.line,
              question: h.question,
              text: h.text,
              actions: h.actions,
              thread: [{ question: h.question, text: h.text }],
              expanded: false,
            });
          }
        }
      }
      if (newlyArrived.length > 0) {
        pendingAgentRef.current = null;
        setAgentStatus(null);
        setQaNotifications((cur) => {
          const nextList = [...cur];
          for (const item of newlyArrived) {
            const matchIdx = nextList.findIndex(
              (existing) =>
                existing.fileKey === item.fileKey && existing.line === item.line
            );
            if (matchIdx >= 0) {
              const existing = nextList[matchIdx];
              const updated: QaNotification = {
                ...existing,
                question: item.question,
                text: item.text,
                actions: item.actions,
                sending: false,
                thread: [
                  ...existing.thread,
                  { question: item.question, text: item.text },
                ],
              };
              nextList.splice(matchIdx, 1);
              nextList.unshift(updated);
            } else {
              nextList.unshift(item);
            }
          }
          return nextList.slice(0, 8);
        });
      }
    } else if (!isSameReview) {
      setQaNotifications([]);
    }

    prevPayloadRef.current = next;
    lastSeenDiskFpRef.current = next?.treeFingerprint || null;
    if (next?.fileFingerprints) {
      lastSeenFileFpsRef.current = next.fileFingerprints;
    }
    setLoadingInitial(false);
    setPayload(next);
    if (next?.recentReviews) setRecentReviews(next.recentReviews);
    if (next?.detectedRepos) setDetectedRepos(next.detectedRepos);
    const incomingHostConvId = next?.hostConversationId?.trim();
    const incomingHostConvName = next?.hostConversationName?.trim();
    const incomingHostRoots =
      Array.isArray(next?.hostWorkspaceRoots) && next.hostWorkspaceRoots.length > 0
        ? next.hostWorkspaceRoots
        : Array.isArray(next?.detectedRepos) && next.detectedRepos.length > 0
          ? next.detectedRepos.map((r) => r.path).filter(Boolean)
          : [];
    if (incomingHostConvId || incomingHostRoots.length > 0) {
      setHostContext((prev) => ({
        conversationId: incomingHostConvId || prev.conversationId,
        conversationName: incomingHostConvName || (incomingHostConvId && incomingHostConvId !== prev.conversationId ? undefined : prev.conversationName),
        workspaceRoots: incomingHostRoots.length > 0 ? incomingHostRoots : prev.workspaceRoots,
      }));
    }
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
      if (typeof next.settings.groupReviewsByProject === "boolean") {
        setGroupReviewsByProject(next.settings.groupReviewsByProject);
      }
      if (typeof next.settings.showShortcutBadges === "boolean") {
        setShowShortcutBadges(next.settings.showShortcutBadges);
      }
      quickGuideHydrateRef.current(next.settings);
    }
    const nextStages: Record<string, StageState> = {};
    for (const f of next?.files ?? []) {
      if (f.stageState) nextStages[f.fileKey] = f.stageState;
    }
    setStageStates(nextStages);
    setStaleUpdate(null);

    if (!isSameReview) {
      setDiffCache({});
      setGapExpansions(new Map());
      setCommentTarget(null);
      setEditingCommentId(null);
      setCommentDraft("");
      setSettingsOpen(false);
      setShowLauncher(false);
      setChapterMenuOpen(false);
      setActiveHunkIdx(-1);
    } else if (prev?.files && next?.files) {
      const prevByKey = new Map(prev.files.map((f) => [f.fileKey, f]));
      const changedKeys = new Set<string>();
      for (const f of next.files) {
        const oldF = prevByKey.get(f.fileKey);
        if (
          !oldF ||
          oldF.added !== f.added ||
          oldF.deleted !== f.deleted ||
          oldF.gitKind !== f.gitKind ||
          oldF.stageState !== f.stageState
        ) {
          changedKeys.add(f.fileKey);
        }
      }
      if (
        changedKeys.size > 0 ||
        (prev.treeFingerprint &&
          next.treeFingerprint &&
          prev.treeFingerprint !== next.treeFingerprint)
      ) {
        const activeKey = selectedFileRef.current?.fileKey;
        setDiffCache((cur) => {
          const updated: Record<string, FileDiffResponse> = {};
          for (const [k, v] of Object.entries(cur)) {
            const fk = k.split("::").slice(0, -1).join("::");
            if (changedKeys.size > 0 ? !changedKeys.has(fk) : fk === activeKey) {
              updated[k] = v;
            }
          }
          return updated;
        });
      }
    }

    if (next && !next.empty && (next.files?.length ?? 0) > 0) {
      const nextChapters = next.chapters ?? [];
      const nextFiles = next.files ?? [];
      setActiveTarget((prevTarget) => {
        if (prevTarget?.kind === "intro") return prevTarget;
        if (prevTarget?.kind === "file" && prevTarget.fileIdx < nextFiles.length) {
          return prevTarget;
        }
        if (
          prevTarget?.kind === "chapter" &&
          nextChapters.some((c) => c.id === prevTarget.chapterId)
        ) {
          return prevTarget;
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
      if (!prevPayloadRef.current) {
        setLoadingInitial(true);
      }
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

  const chatMismatch = useMemo<ChatMismatchInfo | null>(() => {
    if (!canMessage || !payload || payload.empty) return null;
    const hostConv = hostContext.conversationId?.trim();
    const reviewConv = payload.conversationId?.trim();
    if (hostConv && reviewConv && hostConv !== reviewConv) {
      return {
        reason: "conversation",
        reviewLabel:
          payload.conversationName?.trim() ||
          payload.projectName?.trim() ||
          "its original conversation",
        activeLabel: hostContext.conversationName?.trim() || "this conversation",
      };
    }
    const reviewRoots = (payload.repos ?? []).map((r) => r.path).filter(Boolean);
    if (hostContext.workspaceRoots.length > 0 && reviewRoots.length > 0) {
      const anyMatch = reviewRoots.some((rr) =>
        hostContext.workspaceRoots.some((hr) => rootsOverlap(rr, hr))
      );
      if (!anyMatch) {
        return {
          reason: "workspace",
          reviewLabel:
            payload.projectName?.trim() ||
            payload.conversationName?.trim() ||
            "another workspace",
          activeLabel: hostContext.conversationName?.trim() || "the active workspace",
        };
      }
    }
    return null;
  }, [canMessage, hostContext, payload]);

  const canDirectMessage = canMessage && !chatMismatch;

  const selectedFile: ReviewFileItem | null =
    activeTarget?.kind === "file" && activeTarget.fileIdx < files.length
      ? files[activeTarget.fileIdx]
      : null;

  useEffect(() => {
    selectedFileRef.current = selectedFile;
  }, [selectedFile]);

  useEffect(() => {
    diffScopeRef.current = diffScope;
  }, [diffScope]);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return;
    }
    const coarseMq = window.matchMedia("(pointer: coarse)");
    const hoverMq = window.matchMedia("(hover: none)");
    const onMediaChange = () => {
      setIsTouchDevice(Boolean(coarseMq.matches || hoverMq.matches));
    };
    coarseMq.addEventListener?.("change", onMediaChange);
    hoverMq.addEventListener?.("change", onMediaChange);
    return () => {
      coarseMq.removeEventListener?.("change", onMediaChange);
      hoverMq.removeEventListener?.("change", onMediaChange);
    };
  }, []);

  // 3-tier responsive layout:
  // 1) >=720px: show BOTH sidebar & diff pane (Auto picks Split only when diff pane >=700px, else 1-col Unified)
  // 2) <720px: true single-pane mode (either sidebar or diff pane)
  // 3) Mobile bottom thumb dock: ONLY on touch/mobile devices in single-pane mode (never on zoomed desktop)
  const isDualPane = viewportWidth >= 720;
  const showMobileDock = !isDualPane && isTouchDevice;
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
    diffCacheRef.current = diffCache;
  }, [diffCache]);

  const loadDiffForFile = useCallback(
    async (file: ReviewFileItem, scope: DiffScope, force = false, silent = false) => {
      const cacheKey = `${file.fileKey}::${scope}`;
      if (!force && diffCacheRef.current[cacheKey]) return;
      const app = appRef.current;
      if (!app) return;

      if (!silent) {
        setLoadingDiffKey(cacheKey);
        setDiffError(null);
      }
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
        const sc = res?.structuredContent as
          | (FileDiffResponse & { stageState?: StageState })
          | undefined;
        if (!sc) {
          throw new Error("Empty diff response from server.");
        }
        setDiffCache((prev) => {
          const existing = prev[cacheKey];
          if (
            silent &&
            existing &&
            existing.added === sc.added &&
            existing.deleted === sc.deleted &&
            existing.rows.length === sc.rows.length &&
            JSON.stringify(existing.rows) === JSON.stringify(sc.rows)
          ) {
            return prev;
          }
          return { ...prev, [cacheKey]: sc };
        });
        if (sc.stageState) {
          setStageStates((prev) =>
            prev[file.fileKey] === sc.stageState
              ? prev
              : { ...prev, [file.fileKey]: sc.stageState as StageState }
          );
        }
      } catch (err) {
        if (!silent) {
          setDiffError(err instanceof Error ? err.message : String(err));
        }
      } finally {
        if (!silent) {
          setLoadingDiffKey((prev) => (prev === cacheKey ? null : prev));
        }
      }
    },
    []
  );

  const filesRef = useRef<ReviewFileItem[]>([]);
  filesRef.current = files;
  const reviewedKeysRef = useRef<Set<string>>(reviewedKeys);
  reviewedKeysRef.current = reviewedKeys;
  const syncDoneWithStageRef = useRef<boolean>(syncDoneWithStage);
  syncDoneWithStageRef.current = syncDoneWithStage;
  const staleUpdateReasonRef = useRef<StaleUpdateInfo["reason"] | undefined>(staleUpdate?.reason);
  staleUpdateReasonRef.current = staleUpdate?.reason;
  const changedDiskKeysRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    changedDiskKeysRef.current.clear();
    return () => {
      if (diskDebounceTimerRef.current !== null) {
        window.clearTimeout(diskDebounceTimerRef.current);
        diskDebounceTimerRef.current = null;
      }
    };
  }, [payload?.reviewKey]);

  const isAgentPollingFast = Boolean(agentStatus && agentStatus.phase !== "finished");

  useEffect(() => {
    const reviewKey = payload?.reviewKey;
    if (!reviewKey) return;
    let cancelled = false;
    const currentRevision = payload?.revision ?? 1;
    const currentConvId = payload?.conversationId ?? undefined;
    const syncState = async () => {
      const app = appRef.current;
      if (!app || cancelled) return;
      try {
        const res = await app.callServerTool({
          name: "get_review_state",
          arguments: {
            review_key: reviewKey,
            ...(currentConvId ? { conversation_id: currentConvId } : {}),
          },
        });
        if (cancelled || prevPayloadRef.current?.reviewKey !== reviewKey) return;
        const sc = res?.structuredContent as
          | {
              reviewedKeys?: string[];
              pendingComments?: PendingComment[];
              settings?: ViewerSettings;
              stageByRepo?: Record<string, Record<string, StageState>>;
              treeFingerprint?: string;
              fileFingerprints?: Record<string, string>;
              agentRunState?: string;
              latestReviewKey?: string;
              latestRevision?: number;
              latestUpdatedAt?: string;
              hostConversationId?: string;
              hostConversationName?: string;
            }
          | undefined;
        if (sc?.hostConversationId) {
          const hId = sc.hostConversationId.trim();
          const hName = sc.hostConversationName?.trim();
          if (hId) {
            setHostContext((prev) =>
              prev.conversationId === hId && (!hName || prev.conversationName === hName)
                ? prev
                : {
                    ...prev,
                    conversationId: hId,
                    conversationName: hName || (hId === prev.conversationId ? prev.conversationName : undefined),
                  }
            );
          }
        }
        if (sc?.settings) {
          if (typeof sc.settings.syncDoneWithStage === "boolean") {
            setSyncDoneWithStage(sc.settings.syncDoneWithStage);
          }
          if (typeof sc.settings.autoAdvanceOnDone === "boolean") {
            setAutoAdvanceOnDone(sc.settings.autoAdvanceOnDone);
          }
          if (sc.settings.mobileHand === "left" || sc.settings.mobileHand === "right") {
            setMobileHand(sc.settings.mobileHand);
          }
          if (typeof sc.settings.groupReviewsByProject === "boolean") {
            setGroupReviewsByProject(sc.settings.groupReviewsByProject);
          }
          if (typeof sc.settings.showShortcutBadges === "boolean") {
            setShowShortcutBadges(sc.settings.showShortcutBadges);
          }
          quickGuideHydrateRef.current(sc.settings);
        }
        if (sc?.reviewedKeys) {
          setReviewedKeys((prev) => {
            if (prev.size === sc.reviewedKeys!.length && sc.reviewedKeys!.every((k) => prev.has(k))) {
              return prev;
            }
            return new Set(sc.reviewedKeys);
          });
        }
        if (Array.isArray(sc?.pendingComments)) {
          setPendingComments((prev) => {
            if (
              prev.length === sc.pendingComments!.length &&
              prev.every((p, i) => p.id === sc.pendingComments![i]?.id && p.body === sc.pendingComments![i]?.body)
            ) {
              return prev;
            }
            return sc.pendingComments!;
          });
        }
        if (sc?.stageByRepo && typeof sc.stageByRepo === "object") {
          const curFiles = filesRef.current;
          setStageStates((prev) => {
            let changed = false;
            const next = { ...prev };
            for (const f of curFiles) {
              const repoMap = sc.stageByRepo?.[f.repoId];
              if (repoMap) {
                const nextVal = repoMap[f.path] ?? "clean";
                if (next[f.fileKey] !== nextVal) {
                  next[f.fileKey] = nextVal;
                  changed = true;
                }
              }
            }
            return changed ? next : prev;
          });
        }
        const latestKey = (sc?.latestReviewKey || reviewKey).trim();
        const latestRev = typeof sc?.latestRevision === "number" ? sc.latestRevision : currentRevision;
        const latestAt = sc?.latestUpdatedAt || "";
        const isNewerReview = latestKey !== reviewKey || latestRev > currentRevision;
        const diskFp = (sc?.treeFingerprint || "").trim();
        const incomingFileFps = sc?.fileFingerprints ?? {};
        const diskChangedSinceLastCheck = Boolean(
          diskFp && lastSeenDiskFpRef.current && diskFp !== lastSeenDiskFpRef.current
        );
        if (diskChangedSinceLastCheck) {
          const prevFps = lastSeenFileFpsRef.current;
          if (Object.keys(prevFps).length > 0) {
            const allKeys = new Set([
              ...Object.keys(prevFps),
              ...Object.keys(incomingFileFps),
            ]);
            for (const fk of allKeys) {
              if (prevFps[fk] !== incomingFileFps[fk]) {
                changedDiskKeysRef.current.add(fk);
              }
            }
          }
          lastSeenDiskFpRef.current = diskFp;
          lastSeenFileFpsRef.current = incomingFileFps;

          if (diskDebounceTimerRef.current !== null) {
            window.clearTimeout(diskDebounceTimerRef.current);
          }
          const capturedDiskFp = diskFp;
          diskDebounceTimerRef.current = window.setTimeout(async () => {
            diskDebounceTimerRef.current = null;
            if (prevPayloadRef.current?.reviewKey !== reviewKey) return;
            const changedSet = new Set(changedDiskKeysRef.current);
            changedDiskKeysRef.current.clear();
            const curOpen = selectedFileRef.current;
            const openKey = curOpen?.fileKey || "";
            const currentChanged = Boolean(openKey && changedSet.has(openKey));
            const otherChanged = [...changedSet].some((fk) => fk !== openKey);
            const curScope = diffScopeRef.current;
            const openCacheKey = curOpen ? `${curOpen.fileKey}::${curScope}` : "";

            // When manual Done tracking is used (Git Stage sync OFF), auto-unmark ONLY
            // the specific Done files whose content actually changed on disk.
            if (!syncDoneWithStageRef.current && changedSet.size > 0) {
              const toUnmark = [...changedSet].filter((fk) => reviewedKeysRef.current.has(fk));
              if (toUnmark.length > 0) {
                setReviewedKeys((prev) => {
                  const next = new Set(prev);
                  for (const fk of toUnmark) next.delete(fk);
                  return next;
                });
                for (const fk of toUnmark) {
                  try {
                    await app.callServerTool({
                      name: "set_file_reviewed",
                      arguments: { review_key: reviewKey, file_key: fk, reviewed: false },
                    });
                  } catch {
                    // Best-effort persistence.
                  }
                }
              }
            }
            // Evict cached diffs for all OTHER files while preserving the currently open file untouched
            setDiffCache((cur) => {
              if (!openCacheKey || !cur[openCacheKey]) return {};
              return { [openCacheKey]: cur[openCacheKey] };
            });

            if (otherChanged) {
              try {
                const refRes = await app.callServerTool({
                  name: "refresh_review",
                  arguments: { review_key: reviewKey },
                });
                if (prevPayloadRef.current?.reviewKey !== reviewKey) return;
                const refPayload = refRes?.structuredContent as ReviewPayload | undefined;
                if (refPayload && refPayload.reviewKey === reviewKey) {
                  // Update review metadata & sidebar stats without touching current file's diffCache
                  prevPayloadRef.current = refPayload;
                  lastSeenDiskFpRef.current = refPayload.treeFingerprint || capturedDiskFp;
                  if (refPayload.fileFingerprints) {
                    lastSeenFileFpsRef.current = refPayload.fileFingerprints;
                  }
                  setPayload(refPayload);
                  if (refPayload.recentReviews) setRecentReviews(refPayload.recentReviews);
                }
              } catch {
                // Non-fatal background refresh error.
              }
              if (!currentChanged) {
                showToast("Updated other files in background.");
              }
            }

            if (currentChanged) {
              const token = `disk::${reviewKey}::${capturedDiskFp}`;
              if (dismissedUpdateTokenRef.current !== token) {
                setStaleUpdate({
                  reviewKey,
                  revision: currentRevision,
                  updatedAt: latestAt,
                  token,
                  reason: "disk",
                });
              }
            }
          }, 4000);
        } else if (diskFp) {
          lastSeenDiskFpRef.current = diskFp;
          if (Object.keys(incomingFileFps).length > 0) {
            lastSeenFileFpsRef.current = incomingFileFps;
          }
        }
        if (isNewerReview) {
          pendingAgentRef.current = null;
          setAgentStatus(null);
          const token = `${latestKey}::${latestRev}::${latestAt}`;
          if (dismissedUpdateTokenRef.current !== token) {
            setStaleUpdate({
              reviewKey: latestKey,
              revision: latestRev,
              updatedAt: latestAt,
              token,
              reason: "review",
            });
          }
        } else if (!diskChangedSinceLastCheck && staleUpdateReasonRef.current === "review") {
          setStaleUpdate(null);
        }
        const pendingAgent = pendingAgentRef.current;
        if (pendingAgent && !isNewerReview) {
          const elapsed = Date.now() - pendingAgent.startedAt;
          const runState = (sc?.agentRunState || "").trim();
          if (runState === "RUN_STATE_RUNNING") {
            pendingAgent.seenRunning = true;
          }
          if (runState === "RUN_STATE_IDLE" && (pendingAgent.seenRunning || elapsed >= 5000)) {
            pendingAgentRef.current = null;
            setAgentStatus({ phase: "finished", text: "Agent finished — check chat" });
            setQaNotifications((cur) =>
              cur.some((item) => item.sending)
                ? cur.map((item) => (item.sending ? { ...item, sending: false } : item))
                : cur
            );
          } else if (elapsed >= 25000) {
            setAgentStatus((prev) =>
              prev?.phase === "slow"
                ? prev
                : { phase: "slow", text: "Still working — check chat if input is needed" }
            );
          }
        }
      } catch {
        // Ignore transient sync errors on focus/poll.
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
    if (!showLauncher) {
      void syncState();
    }
    const pollMs = isAgentPollingFast ? 3000 : 15000;
    const pollId = window.setInterval(() => {
      if (document.visibilityState === "visible" && !showLauncher) {
        void syncState();
      }
    }, pollMs);
    return () => {
      cancelled = true;
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibility);
      window.clearInterval(pollId);
    };
  }, [
    isAgentPollingFast,
    payload?.conversationId,
    payload?.reviewKey,
    payload?.revision,
    showLauncher,
    showToast,
  ]);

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

  const toggleGroupReviewsByProject = useCallback(async (nextVal: boolean) => {
    setGroupReviewsByProject(nextVal);
    const app = appRef.current;
    if (!app) return;
    try {
      await app.callServerTool({
        name: "save_settings",
        arguments: { settings: { groupReviewsByProject: nextVal } },
      });
    } catch {
      // Kept locally for this session.
    }
  }, []);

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
        ? "Use Git Stage to track Done: ON"
        : "Use Git Stage to track Done: OFF (Done is manual)"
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

  const toggleShowShortcutBadges = useCallback(async () => {
    const nextVal = !showShortcutBadges;
    setShowShortcutBadges(nextVal);
    showToast(nextVal ? "Shortcut badges: Shown (⇧K)" : "Shortcut badges: Hidden (⇧K)");
    const app = appRef.current;
    if (!app) return;
    try {
      await app.callServerTool({
        name: "save_settings",
        arguments: { settings: { showShortcutBadges: nextVal } },
      });
    } catch {
      // Optimistic toggle remains active in session.
    }
  }, [showShortcutBadges, showToast]);

  const quickGuideContext = useMemo(
    () => ({
      isTouchDevice,
      isDualPane,
      sidebarCollapsed,
      isLauncherOpen: showLauncher || !payload || Boolean(payload.empty) || files.length === 0,
      hasOverlayOpen: Boolean(
        commentTarget || submitModalOpen || shortcutsOpen || settingsOpen || chapterMenuOpen
      ),
      activeTargetKind: activeTarget?.kind ?? null,
    }),
    [
      activeTarget?.kind,
      chapterMenuOpen,
      commentTarget,
      files.length,
      isDualPane,
      isTouchDevice,
      payload,
      settingsOpen,
      shortcutsOpen,
      showLauncher,
      sidebarCollapsed,
      submitModalOpen,
    ]
  );

  const quickGuide = useQuickGuide({
    appRef,
    showToast,
    context: quickGuideContext,
  });
  quickGuideHydrateRef.current = quickGuide.hydrateFromSettings;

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

  const handleRefreshLauncher = useCallback(
    async (silent = false) => {
      const app = appRef.current;
      if (!app) return;
      if (!silent) setRefreshing(true);
      try {
        const res = await app.callServerTool({
          name: "get_launcher_data",
          arguments: {},
        });
        const sc = res?.structuredContent as
          | {
              recentReviews?: RecentReviewSummary[];
              detectedRepos?: DetectedRepoSummary[];
              settings?: { groupReviewsByProject?: boolean };
            }
          | undefined;
        if (sc) {
          if (sc.recentReviews) setRecentReviews(sc.recentReviews);
          if (sc.detectedRepos) setDetectedRepos(sc.detectedRepos);
          if (typeof sc.settings?.groupReviewsByProject === "boolean") {
            setGroupReviewsByProject(sc.settings.groupReviewsByProject);
          }
          if (!silent) showToast("Refreshed saved reviews and workspace repos.");
        }
      } catch (err) {
        if (!silent) {
          showToast(err instanceof Error ? err.message : "Refresh failed.");
        }
      } finally {
        if (!silent) setRefreshing(false);
      }
    },
    [showToast]
  );

  const isLauncherOpen = showLauncher || !payload || Boolean(payload.empty) || files.length === 0;

  useEffect(() => {
    if (!loadingInitial && isLauncherOpen) {
      void handleRefreshLauncher(true);
    }
  }, [handleRefreshLauncher, isLauncherOpen, loadingInitial]);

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
          if (sc.reviewKey !== prevPayloadRef.current?.reviewKey) {
            setActiveTarget(null);
          }
          applyReviewPayload(sc);
          if (!sc.empty) {
            setShowLauncher(false);
          }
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
          if (sc.reviewKey !== prevPayloadRef.current?.reviewKey) {
            setActiveTarget(null);
          }
          applyReviewPayload(sc);
          if (!sc.empty) {
            setShowLauncher(false);
          }
        }
      } catch (err) {
        showToast(err instanceof Error ? err.message : "Could not load repository diff.");
      } finally {
        setSwitchingReview(false);
      }
    },
    [applyReviewPayload, showToast]
  );

  const handleRestoreSavedReview = useCallback(
    async (reviewKey: string) => {
      const app = appRef.current;
      if (!app) return;
      try {
        const res = await app.callServerTool({
          name: "restore_saved_review",
          arguments: { review_key: reviewKey },
        });
        const sc = res?.structuredContent as
          | { restored?: boolean; recentReviews?: RecentReviewSummary[] }
          | undefined;
        if (sc?.recentReviews) {
          setRecentReviews(sc.recentReviews);
        }
        showToast(sc?.restored ? "Restored saved review." : "Could not restore review.");
      } catch (err) {
        showToast(err instanceof Error ? err.message : "Could not restore review.");
      }
    },
    [showToast]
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
          | {
              canUndo?: boolean;
              deletedTitle?: string;
              recentReviews?: RecentReviewSummary[];
            }
          | undefined;
        if (sc?.recentReviews) {
          setRecentReviews(sc.recentReviews);
        }
        const rawTitle = (sc?.deletedTitle || "").trim();
        const shortTitle =
          rawTitle.length > 34 ? `${rawTitle.slice(0, 33).trimEnd()}…` : rawTitle;
        const msg = shortTitle ? `Removed "${shortTitle}"` : "Removed saved review";
        if (sc?.canUndo) {
          showToast(msg, {
            actionLabel: "Undo",
            durationMs: 6000,
            onAction: () => {
              dismissToast();
              void handleRestoreSavedReview(reviewKey);
            },
          });
        } else {
          showToast(`${msg}.`);
        }
      } catch (err) {
        showToast(err instanceof Error ? err.message : "Could not delete review.");
      }
    },
    [dismissToast, handleRestoreSavedReview, showToast]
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
        window.removeEventListener("pointercancel", onUp);
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onUp);
    },
    [sidebarWidth]
  );

  const handleRequestGuideFromAgent = useCallback(async () => {
    const app = appRef.current;
    if (!app || !canMessage) return;
    try {
      const res = await app.sendMessage({
        role: "user",
        content: [
          {
            type: "text",
            text: "Prepare an interactive code review guide for the changes we worked on in this conversation and open it in Code Review Viewer.",
          },
        ],
      });
      if (res?.isError) {
        showToast("Host rejected message — open Code Review in a conversation side pane.");
        return;
      }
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
      try {
        ta.select();
        const copied = document.execCommand("copy");
        if (copied) return true;
      } finally {
        document.body.removeChild(ta);
      }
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
      if (!app || !canMessage || chatMismatch) {
        const ok = await copyTextToClipboard(text);
        showToast(
          chatMismatch
            ? ok
              ? `Different chat active (${chatMismatch.reviewLabel}) — copied comment instead of sending here.`
              : `Different chat active (${chatMismatch.reviewLabel}) — switch to that conversation to send.`
            : ok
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
    [canMessage, chatMismatch, copyTextToClipboard, pendingComments, persistPendingComments, showToast]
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

  useEffect(() => {
    cursorModeRef.current = cursorMode;
  }, [cursorMode]);

  useEffect(() => {
    setCursorRowIdx(null);
    setCursorMode("explicit");
    scrollAnchorTopRef.current = null;
  }, [selectedFile?.fileKey, diffScope, payload?.reviewKey]);

  // On touch mobile, once the user scrolls past a small deadzone (>= 24px),
  // scrolling takes control of the single cursor (clearing any old hunk highlight).
  useEffect(() => {
    if (!showMobileDock || !selectedFile || !activeDiff || activeDiff.isBinary || commentTarget) {
      return;
    }
    const scroller = diffScrollRef.current;
    if (!scroller) return;
    let rafId = 0;
    const updateScrollCursor = () => {
      rafId = 0;
      if (Date.now() < programmaticScrollUntilRef.current) {
        scrollAnchorTopRef.current = scroller.scrollTop;
        return;
      }
      if (cursorModeRef.current === "explicit") {
        if (scrollAnchorTopRef.current === null) {
          scrollAnchorTopRef.current = scroller.scrollTop;
          return;
        }
        if (Math.abs(scroller.scrollTop - scrollAnchorTopRef.current) < 24) {
          return;
        }
      }
      const scRect = scroller.getBoundingClientRect();
      const targetY = scRect.top + scRect.height * 0.45;
      const rows = scroller.querySelectorAll<HTMLElement>("tr[data-find-rows]");
      let bestRowIdx: number | null = null;
      let bestDist = Number.POSITIVE_INFINITY;
      for (let i = 0; i < rows.length; i++) {
        const r = rows[i].getBoundingClientRect();
        if (r.bottom < scRect.top || r.top > scRect.bottom) continue;
        const mid = (r.top + r.bottom) * 0.5;
        const dist = Math.abs(mid - targetY);
        if (dist < bestDist) {
          bestDist = dist;
          const attr = rows[i].getAttribute("data-find-rows") || "";
          const parts = attr.trim().split(/\s+/).map(Number).filter((n) => !Number.isNaN(n));
          if (parts.length > 0) {
            bestRowIdx = parts[parts.length - 1];
          }
        }
      }
      if (bestRowIdx !== null) {
        setCursorRowIdx(bestRowIdx);
        setCursorMode("scroll");
        cursorModeRef.current = "scroll";
        const hk = rowToHunkMap.get(bestRowIdx);
        setActiveHunkIdx(hk ? hk.idx : -1);
      }
    };
    const onScroll = () => {
      if (!rafId) {
        rafId = window.requestAnimationFrame(updateScrollCursor);
      }
    };
    scroller.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      scroller.removeEventListener("scroll", onScroll);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [activeDiff, commentTarget, rowToHunkMap, selectedFile, showMobileDock]);

  const visibleVisualRows = useMemo(() => {
    if (!activeDiff) return [] as Array<{ primaryRowIdx: number; rowIndices: number[] }>;
    const out: Array<{ primaryRowIdx: number; rowIndices: number[] }> = [];
    for (const seg of activeSegments) {
      if (seg.kind !== "rows") continue;
      if (effectiveLayout === "split") {
        const pairs = buildSplitPairs(activeDiff.rows, seg.start, seg.end);
        const rowIndexMap = new Map<(typeof activeDiff.rows)[number], number>();
        for (let rIdx = seg.start; rIdx < seg.end; rIdx++) {
          rowIndexMap.set(activeDiff.rows[rIdx], rIdx);
        }
        for (const pair of pairs) {
          const lRowIdx = pair.left ? (rowIndexMap.get(pair.left) ?? -1) : -1;
          const rRowIdx = pair.right ? (rowIndexMap.get(pair.right) ?? -1) : -1;
          const indices: number[] = [];
          if (lRowIdx >= 0) indices.push(lRowIdx);
          if (rRowIdx >= 0 && rRowIdx !== lRowIdx) indices.push(rRowIdx);
          if (indices.length > 0) {
            out.push({
              primaryRowIdx: rRowIdx >= 0 ? rRowIdx : lRowIdx,
              rowIndices: indices,
            });
          }
        }
      } else {
        for (let i = seg.start; i < seg.end; i++) {
          out.push({ primaryRowIdx: i, rowIndices: [i] });
        }
      }
    }
    return out;
  }, [activeDiff, activeSegments, effectiveLayout]);

  const getVisibleViewportRowIdx = useCallback(
    (preferredRowIdx: number | null): number | null => {
      const scroller = diffScrollRef.current;
      if (!scroller) return preferredRowIdx;
      const scRect = scroller.getBoundingClientRect();
      if (scRect.height <= 0) return preferredRowIdx;
      if (preferredRowIdx !== null) {
        const curEl = scroller.querySelector<HTMLElement>(
          `tr[data-find-rows~="${preferredRowIdx}"]`
        );
        if (curEl) {
          const r = curEl.getBoundingClientRect();
          if (r.bottom > scRect.top + 8 && r.top < scRect.bottom - 8) {
            return preferredRowIdx;
          }
        }
      }
      const targetY = scRect.top + Math.min(120, scRect.height * 0.28);
      const rows = scroller.querySelectorAll<HTMLElement>("tr[data-find-rows]");
      for (const el of rows) {
        const r = el.getBoundingClientRect();
        if (r.bottom >= targetY) {
          const attr = el.getAttribute("data-find-rows") || "";
          const first = Number(attr.trim().split(/\s+/)[0]);
          if (Number.isFinite(first)) return first;
        }
      }
      return preferredRowIdx;
    },
    []
  );

  const moveLineCursor = useCallback(
    (delta: number) => {
      if (visibleVisualRows.length === 0) return;
      const snappedCursor = getVisibleViewportRowIdx(cursorRowIdx);
      const wasOffscreen = snappedCursor !== cursorRowIdx && snappedCursor !== null;
      let nextPos: number;
      if (snappedCursor === null) {
        const anchor =
          activeHunkIdx >= 0 && activeHunkIdx < hunkStartRowIndices.length
            ? hunkStartRowIndices[activeHunkIdx]
            : null;
        const anchorPos =
          anchor !== null
            ? visibleVisualRows.findIndex((vr) => vr.rowIndices.includes(anchor))
            : -1;
        if (anchorPos >= 0) {
          nextPos = Math.max(
            0,
            Math.min(
              visibleVisualRows.length - 1,
              Math.abs(delta) > 1 ? anchorPos + delta : anchorPos
            )
          );
        } else {
          nextPos =
            delta > 0
              ? Math.min(visibleVisualRows.length - 1, Math.max(0, delta - 1))
              : Math.max(0, visibleVisualRows.length + delta);
        }
      } else {
        const curPos = visibleVisualRows.findIndex((vr) =>
          vr.rowIndices.includes(snappedCursor)
        );
        const step = wasOffscreen && Math.abs(delta) === 1 ? 0 : delta;
        if (curPos === -1) {
          const fallbackPos = visibleVisualRows.findIndex(
            (vr) => vr.primaryRowIdx >= snappedCursor
          );
          const basePos = fallbackPos === -1 ? visibleVisualRows.length - 1 : fallbackPos;
          nextPos = Math.max(0, Math.min(visibleVisualRows.length - 1, basePos + step));
        } else {
          nextPos = Math.max(0, Math.min(visibleVisualRows.length - 1, curPos + step));
        }
      }
      const nextVisual = visibleVisualRows[nextPos];
      const nextRow = nextVisual.primaryRowIdx;
      setCursorRowIdx(nextRow);
      setCursorMode("explicit");
      cursorModeRef.current = "explicit";
      const containingHunk =
        nextVisual.rowIndices
          .map((idx) => rowToHunkMap.get(idx))
          .find((hk) => hk !== undefined) ?? null;
      if (containingHunk) {
        setActiveHunkIdx(containingHunk.idx);
      }
      requestAnimationFrame(() => {
        const container = diffScrollRef.current;
        if (!container) return;
        const rowEl = container.querySelector<HTMLElement>(`tr[data-find-rows~="${nextRow}"]`);
        if (rowEl) {
          rowEl.scrollIntoView({
            block: Math.abs(delta) > 1 ? "center" : "nearest",
            behavior: "auto",
          });
        }
      });
    },
    [activeHunkIdx, cursorRowIdx, hunkStartRowIndices, rowToHunkMap, visibleVisualRows]
  );

  const scrollToHunkIdx = useCallback(
    (nextIdx: number) => {
      setActiveHunkIdx(nextIdx);
      setActiveHintIdx(-1);
      const startRow = hunkStartRowIndices[nextIdx];
      if (startRow !== undefined) {
        setCursorRowIdx(startRow);
        setCursorMode("explicit");
        cursorModeRef.current = "explicit";
        scrollAnchorTopRef.current = null;
      }
      programmaticScrollUntilRef.current = Date.now() + 550;
      const container = diffScrollRef.current;
      if (!container) return;
      const targetRow = container.querySelector<HTMLElement>(`tr[data-hunk-idx="${nextIdx}"]`);
      if (targetRow) {
        targetRow.scrollIntoView({ block: "center", behavior: "smooth" });
      }
    },
    [hunkStartRowIndices]
  );

  const focusHint = useCallback(
    (nextIdx: number) => {
      if (resolvedHints.length === 0) return;
      const wrapped =
        ((nextIdx % resolvedHints.length) + resolvedHints.length) % resolvedHints.length;
      const hint = resolvedHints[wrapped];
      setActiveHintIdx(wrapped);
      setCursorRowIdx(hint.rowIdx);
      setCursorMode("explicit");
      cursorModeRef.current = "explicit";
      scrollAnchorTopRef.current = null;
      programmaticScrollUntilRef.current = Date.now() + 550;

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

  useEffect(() => {
    const pending = pendingQaScrollRef.current;
    if (!pending || !selectedFile || selectedFile.fileKey !== pending.fileKey || !activeDiff) {
      return;
    }
    const matchHint =
      resolvedHints.find((h) => h.kind === "qa" && h.text === pending.text) ??
      resolvedHints.find((h) => h.kind === "qa" && h.line === pending.line);
    pendingQaScrollRef.current = null;
    if (matchHint) {
      focusHint(matchHint.hintIdx);
    }
  }, [activeDiff, focusHint, resolvedHints, selectedFile]);

  const handleJumpToQaNotification = useCallback(
    (qa: QaNotification) => {
      const targetFile =
        files.find((f) => f.fileKey === qa.fileKey) ?? files[qa.fileIdx];
      if (!targetFile) return;
      pendingQaScrollRef.current = {
        fileKey: targetFile.fileKey,
        line: qa.line,
        text: qa.text,
      };
      if (selectedFile?.fileKey === targetFile.fileKey && activeDiff) {
        const matchHint =
          resolvedHints.find((h) => h.kind === "qa" && h.text === qa.text) ??
          resolvedHints.find((h) => h.kind === "qa" && h.line === qa.line);
        if (matchHint) {
          pendingQaScrollRef.current = null;
          focusHint(matchHint.hintIdx);
        }
      } else {
        openFile(targetFile.idx);
      }
    },
    [activeDiff, files, focusHint, openFile, resolvedHints, selectedFile?.fileKey]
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
      const anchorRow =
        cursorRowIdx !== null
          ? cursorRowIdx
          : activeHunkIdx >= 0 && hunks[activeHunkIdx]
            ? delta > 0
              ? hunks[activeHunkIdx].startRow
              : hunks[activeHunkIdx].endRow
            : null;
      if (anchorRow !== null) {
        if (delta > 0) {
          const fromAnchor = resolvedHints.findIndex((h) => h.rowIdx >= anchorRow);
          focusHint(fromAnchor >= 0 ? fromAnchor : 0);
        } else {
          let fromAnchor = -1;
          for (let i = resolvedHints.length - 1; i >= 0; i--) {
            if (resolvedHints[i].rowIdx <= anchorRow) {
              fromAnchor = i;
              break;
            }
          }
          focusHint(fromAnchor >= 0 ? fromAnchor : resolvedHints.length - 1);
        }
        return;
      }
      focusHint(delta > 0 ? 0 : resolvedHints.length - 1);
    },
    [activeHintIdx, activeHunkIdx, cursorRowIdx, focusHint, hunks, resolvedHints, showToast]
  );

  const jumpToHunk = useCallback(
    (delta: 1 | -1) => {
      if (hunkCount === 0) return;
      if (cursorRowIdx !== null) {
        const curHunk = rowToHunkMap.get(cursorRowIdx);
        if (delta > 0) {
          const afterRow = curHunk ? curHunk.endRow - 1 : cursorRowIdx;
          const next = hunks.find((h) => h.startRow > afterRow);
          scrollToHunkIdx(next ? next.idx : 0);
        } else {
          const beforeRow = curHunk ? curHunk.startRow : cursorRowIdx;
          let prevIdx = -1;
          for (let i = hunks.length - 1; i >= 0; i--) {
            if (hunks[i].startRow < beforeRow && hunks[i].idx !== curHunk?.idx) {
              prevIdx = hunks[i].idx;
              break;
            }
          }
          scrollToHunkIdx(prevIdx >= 0 ? prevIdx : hunkCount - 1);
        }
        return;
      }
      const nextIdx =
        activeHunkIdx < 0
          ? delta > 0
            ? 0
            : hunkCount - 1
          : (activeHunkIdx + delta + hunkCount) % hunkCount;
      scrollToHunkIdx(nextIdx);
    },
    [activeHunkIdx, cursorRowIdx, hunkCount, hunks, rowToHunkMap, scrollToHunkIdx]
  );

  const jumpToRelevantHunk = useCallback(
    (delta: 1 | -1) => {
      if (hunkCount === 0) return;
      if (relevantHunkIndices.length === 0) {
        showToast("No relevant changes in this file (mechanical only).");
        return;
      }
      if (cursorRowIdx !== null) {
        const curHunk = rowToHunkMap.get(cursorRowIdx);
        if (delta > 0) {
          const afterRow = curHunk ? curHunk.endRow - 1 : cursorRowIdx;
          const next = relevantHunkIndices.find((idx) => hunks[idx].startRow > afterRow);
          scrollToHunkIdx(next !== undefined ? next : relevantHunkIndices[0]);
        } else {
          const beforeRow = curHunk ? curHunk.startRow : cursorRowIdx;
          let prevIdx: number | undefined;
          for (let i = relevantHunkIndices.length - 1; i >= 0; i--) {
            const idx = relevantHunkIndices[i];
            if (hunks[idx].startRow < beforeRow && idx !== curHunk?.idx) {
              prevIdx = idx;
              break;
            }
          }
          scrollToHunkIdx(
            prevIdx !== undefined ? prevIdx : relevantHunkIndices[relevantHunkIndices.length - 1]
          );
        }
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
    [
      activeHunkIdx,
      cursorRowIdx,
      hunkCount,
      hunks,
      relevantHunkIndices,
      rowToHunkMap,
      scrollToHunkIdx,
      showToast,
    ]
  );

  const expandAroundFocusedHunk = useCallback(
    (direction: "above" | "below", expandAll: boolean) => {
      if (!selectedFile || !activeDiff || showWholeFile) return;
      const cursorHunk = cursorRowIdx !== null ? rowToHunkMap.get(cursorRowIdx) : undefined;
      const targetHunk =
        cursorHunk ??
        (activeHunkIdx >= 0 && activeHunkIdx < hunks.length ? hunks[activeHunkIdx] : hunks[0]);
      const anchorStart = targetHunk ? targetHunk.startRow : (cursorRowIdx ?? 0);
      const anchorEnd = targetHunk ? targetHunk.endRow : (cursorRowIdx ?? 0) + 1;

      const gaps = activeSegments.filter(
        (seg): seg is Extract<DiffSegment, { kind: "gap" }> => seg.kind === "gap"
      );
      if (gaps.length === 0) return;

      if (direction === "above") {
        let candidate: Extract<DiffSegment, { kind: "gap" }> | null = null;
        for (const g of gaps) {
          if (g.end <= anchorStart) candidate = g;
        }
        if (candidate) {
          expandGap(candidate.gapKey, expandAll ? "all" : "bottom");
        }
      } else {
        const candidate = gaps.find((g) => g.start >= anchorEnd);
        if (candidate) {
          expandGap(candidate.gapKey, expandAll ? "all" : "top");
        }
      }
    },
    [
      activeDiff,
      activeHunkIdx,
      activeSegments,
      cursorRowIdx,
      expandGap,
      hunks,
      rowToHunkMap,
      selectedFile,
      showWholeFile,
    ]
  );

  const openCommentOnLine = useCallback(
    (
      file: ReviewFileItem,
      line: number,
      side: "old" | "new",
      snippet?: string,
      mode: "comment" | "ask" = "comment"
    ) => {
      setEditingCommentId(null);
      setCommentDraft("");
      setCommentTarget({
        fileKey: file.fileKey,
        repoId: file.repoId,
        path: file.path,
        line,
        side,
        codeSnippet: snippet,
        mode,
      });
    },
    []
  );

  const openCommentOnFocusedHunk = useCallback(
    (mode: "comment" | "ask" = "comment") => {
      if (!selectedFile || !activeDiff || activeDiff.rows.length === 0) return;
      const snappedRow = getVisibleViewportRowIdx(cursorRowIdx);
      const rowIdx =
        snappedRow !== null && snappedRow >= 0 && snappedRow < activeDiff.rows.length
          ? snappedRow
          : activeHunkIdx >= 0 && activeHunkIdx < hunkStartRowIndices.length
            ? hunkStartRowIndices[activeHunkIdx]
            : (hunkStartRowIndices[0] ?? 0);
      const row = activeDiff.rows[rowIdx];
      if (!row) return;
      const [, oldN, newN, text] = row;
      const side: "old" | "new" = newN !== null ? "new" : "old";
      const line = newN ?? oldN ?? 1;
      setCursorRowIdx(rowIdx);
      setCursorMode("explicit");
      openCommentOnLine(selectedFile, line, side, text, mode);
    },
    [
      activeDiff,
      activeHunkIdx,
      cursorRowIdx,
      getVisibleViewportRowIdx,
      hunkStartRowIndices,
      openCommentOnLine,
      selectedFile,
    ]
  );

  const handleAskWhy = useCallback(async () => {
    if (!commentTarget || !selectedFile) return;
    const text = formatAskWhyMessage({
      repo: commentTarget.repoId || selectedFile.repoId,
      path: commentTarget.path,
      line: commentTarget.line,
      side: commentTarget.side,
      question: commentDraft,
      codeSnippet: commentTarget.codeSnippet,
      reviewKey: payload?.reviewKey,
    });
    const app = appRef.current;
    if (!app || !canMessage || chatMismatch) {
      const ok = await copyTextToClipboard(text);
      showToast(
        chatMismatch
          ? ok
            ? `Different chat active (${chatMismatch.reviewLabel}) — copied Q&A prompt instead of sending here.`
            : `Different chat active (${chatMismatch.reviewLabel}) — switch to that conversation to ask.`
          : ok
            ? "Q&A prompt copied to clipboard."
            : "Could not copy Q&A prompt."
      );
      setCommentTarget(null);
      setCommentDraft("");
      return;
    }
    setSendingComment(true);
    try {
      const res = await app.sendMessage({
        role: "user",
        content: [{ type: "text", text }],
      });
      if (res?.isError) {
        showToast("Host rejected question — open Code Review in a conversation side pane.");
        return;
      }
      setCommentTarget(null);
      setCommentDraft("");
      pendingAgentRef.current = { startedAt: Date.now(), seenRunning: false };
      setAgentStatus({ phase: "running", text: "Agent working…" });
      showToast("Asked agent — explanation will appear inline once patched.");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not send question.");
    } finally {
      setSendingComment(false);
    }
  }, [
    canMessage,
    chatMismatch,
    commentDraft,
    commentTarget,
    copyTextToClipboard,
    payload?.reviewKey,
    selectedFile,
    showToast,
  ]);

  const handleFollowUpQa = useCallback(
    async (qa: QaNotification, question: string) => {
      const cleanQ = question.trim();
      if (!cleanQ) return;
      const text = formatAskWhyMessage({
        repo: qa.repoId,
        path: qa.path,
        line: qa.line,
        side: "new",
        question: cleanQ,
        previousAnswer: qa.text,
        reviewKey: payload?.reviewKey,
      });
      const app = appRef.current;
      if (!app || !canMessage || chatMismatch) {
        const ok = await copyTextToClipboard(text);
        showToast(
          chatMismatch
            ? ok
              ? `Different chat active (${chatMismatch.reviewLabel}) — copied follow-up instead of sending here.`
              : `Different chat active (${chatMismatch.reviewLabel}) — switch to that conversation.`
            : ok
              ? "Follow-up prompt copied to clipboard."
              : "Could not copy prompt."
        );
        return;
      }
      setQaNotifications((cur) =>
        cur.map((item) => (item.id === qa.id ? { ...item, sending: true } : item))
      );
      try {
        const res = await app.sendMessage({
          role: "user",
          content: [{ type: "text", text }],
        });
        if (res?.isError) {
          setQaNotifications((cur) =>
            cur.map((item) => (item.id === qa.id ? { ...item, sending: false } : item))
          );
          showToast("Host rejected follow-up — open Code Review in a conversation side pane.");
          return;
        }
        pendingAgentRef.current = { startedAt: Date.now(), seenRunning: false };
        setAgentStatus({ phase: "running", text: "Agent working…" });
        showToast("Follow-up sent — answer will update this card.");
      } catch (err) {
        setQaNotifications((cur) =>
          cur.map((item) => (item.id === qa.id ? { ...item, sending: false } : item))
        );
        showToast(err instanceof Error ? err.message : "Could not send follow-up.");
      }
    },
    [canMessage, chatMismatch, copyTextToClipboard, payload?.reviewKey, showToast]
  );

  const handleAddCommentFromQa = useCallback(
    async (qa: QaNotification, body: string) => {
      const cleanBody = body.trim();
      if (!cleanBody) return;
      const newComment: PendingComment = {
        id: `c_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        fileKey: qa.fileKey,
        path: qa.path,
        line: qa.line,
        side: "new",
        body: cleanBody,
        createdAt: new Date().toISOString(),
      };
      await persistPendingComments([...pendingComments, newComment]);
      showToast(`Added comment on ${qa.basename}:${qa.line}`);
    },
    [pendingComments, persistPendingComments, showToast]
  );

  const handleReopenQaHint = useCallback(
    (qaHints: readonly ResolvedHint[]) => {
      if (!selectedFile || qaHints.length === 0) return;
      const latest = qaHints[qaHints.length - 1];
      const targetId = `qa-reopen::${selectedFile.fileKey}::${latest.line}`;
      setQaNotifications((cur) => {
        const existingIdx = cur.findIndex(
          (item) => item.fileKey === selectedFile.fileKey && item.line === latest.line
        );
        if (existingIdx >= 0) {
          const nextList = [...cur];
          const existing = { ...nextList[existingIdx], expanded: true };
          nextList.splice(existingIdx, 1);
          nextList.unshift(existing);
          return nextList;
        }
        const reopened: QaNotification = {
          id: targetId,
          fileIdx: selectedFile.idx,
          fileKey: selectedFile.fileKey,
          repoId: selectedFile.repoId,
          basename: selectedFile.basename,
          path: selectedFile.path,
          line: latest.line,
          question: latest.question,
          text: latest.text,
          actions: latest.actions,
          thread: qaHints.map((h) => ({ question: h.question, text: h.text })),
          expanded: true,
        };
        return [reopened, ...cur].slice(0, 8);
      });
      if (!isTouchDevice) {
        requestAnimationFrame(() => {
          const input = document.querySelector<HTMLInputElement>(
            `input[data-qa-input]`
          );
          input?.focus();
        });
      }
    },
    [isTouchDevice, selectedFile]
  );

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
    const onPointerClickBlur = (e: MouseEvent) => {
      if (e.detail === 0) return; // Keep focus for keyboard Tab/Enter activation
      const target = e.target as HTMLElement | null;
      const btn = target?.closest?.('button, [role="switch"]') as HTMLElement | null;
      if (btn) {
        btn.blur();
      }
    };
    window.addEventListener("click", onPointerClickBlur);
    return () => window.removeEventListener("click", onPointerClickBlur);
  }, []);

  useEffect(() => {
    const isLauncherOpen = showLauncher || !payload || Boolean(payload.empty) || files.length === 0;
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      const tag = el?.tagName;
      const isEditing =
        tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || Boolean(el?.isContentEditable);

      if (isLauncherOpen) {
        if (e.key === "Escape" && showLauncher && payload && !payload.empty && files.length > 0) {
          setShowLauncher(false);
        }
        return;
      }

      if (e.key === "Escape") {
        if (shortcutsOpen) {
          setShortcutsOpen(false);
          return;
        }
        if (submitModalOpen) {
          setSubmitModalOpen(false);
          return;
        }
        if (findOpen) {
          setFindOpen(false);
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
        if (activeHintIdx >= 0 || hintsExpanded) {
          setActiveHintIdx(-1);
          setHintsExpanded(false);
          return;
        }
        if (qaNotifications.length > 0) {
          const expandedQa = qaNotifications.find((q) => q.expanded);
          const targetId = expandedQa ? expandedQa.id : qaNotifications[0].id;
          setQaNotifications((cur) => cur.filter((item) => item.id !== targetId));
          return;
        }
        if (agentStatus) {
          pendingAgentRef.current = null;
          setAgentStatus(null);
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
      if (e.key === " " && scroller && tag !== "BUTTON" && tag !== "A") {
        e.preventDefault();
        const dir = e.shiftKey ? -1 : 1;
        if (selectedFile && activeDiff && !activeDiff.isBinary && visibleVisualRows.length > 0) {
          const pageLines = Math.max(10, Math.floor(scroller.clientHeight / 22) - 2);
          moveLineCursor(dir * pageLines);
        } else {
          scroller.scrollBy({
            top: dir * Math.max(200, Math.floor(scroller.clientHeight * 0.85)),
            behavior: "auto",
          });
        }
        return;
      }
      if (e.key === "ArrowDown" && scroller) {
        e.preventDefault();
        if (selectedFile && activeDiff && !activeDiff.isBinary && visibleVisualRows.length > 0) {
          moveLineCursor(1);
        } else {
          scroller.scrollBy({ top: 72, behavior: "auto" });
        }
        return;
      }
      if (e.key === "ArrowUp" && scroller) {
        e.preventDefault();
        if (selectedFile && activeDiff && !activeDiff.isBinary && visibleVisualRows.length > 0) {
          moveLineCursor(-1);
        } else {
          scroller.scrollBy({ top: -72, behavior: "auto" });
        }
        return;
      }
      if (e.key === "PageDown" && scroller) {
        e.preventDefault();
        if (selectedFile && activeDiff && !activeDiff.isBinary && visibleVisualRows.length > 0) {
          const pageLines = Math.max(10, Math.floor(scroller.clientHeight / 22) - 2);
          moveLineCursor(pageLines);
        } else {
          scroller.scrollBy({
            top: Math.max(200, Math.floor(scroller.clientHeight * 0.85)),
            behavior: "auto",
          });
        }
        return;
      }
      if (e.key === "PageUp" && scroller) {
        e.preventDefault();
        if (selectedFile && activeDiff && !activeDiff.isBinary && visibleVisualRows.length > 0) {
          const pageLines = Math.max(10, Math.floor(scroller.clientHeight / 22) - 2);
          moveLineCursor(-pageLines);
        } else {
          scroller.scrollBy({
            top: -Math.max(200, Math.floor(scroller.clientHeight * 0.85)),
            behavior: "auto",
          });
        }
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

      if (e.shiftKey && e.key === "Q" && qaNotifications.length > 0) {
        e.preventDefault();
        handleJumpToQaNotification(qaNotifications[0]);
        return;
      }
      if (e.shiftKey && e.key === "K") {
        e.preventDefault();
        void toggleShowShortcutBadges();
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
      } else if (key === "d") {
        if (selectedFile) {
          e.preventDefault();
          void toggleReviewed(selectedFile);
        } else if (
          activeTarget?.kind === "chapter" ||
          activeTarget?.kind === "intro"
        ) {
          e.preventDefault();
          stepWalkthrough(1);
        }
      } else if (key === "w" && scroller) {
        e.preventDefault();
        if (selectedFile && activeDiff && !activeDiff.isBinary && visibleVisualRows.length > 0) {
          moveLineCursor(-1);
        } else {
          scroller.scrollBy({ top: -72, behavior: "auto" });
        }
      } else if (key === "s" && scroller) {
        e.preventDefault();
        if (selectedFile && activeDiff && !activeDiff.isBinary && visibleVisualRows.length > 0) {
          moveLineCursor(1);
        } else {
          scroller.scrollBy({ top: 72, behavior: "auto" });
        }
      } else if (key === "x" && selectedFile) {
        e.preventDefault();
        handleToggleStageSelected();
      } else if (key === "c" && selectedFile) {
        e.preventDefault();
        openCommentOnFocusedHunk("comment");
      } else if (key === "q") {
        const activeHint =
          activeHintIdx >= 0 && activeHintIdx < resolvedHints.length
            ? resolvedHints[activeHintIdx]
            : null;
        const activeQaRow =
          activeHint && activeHint.kind === "qa"
            ? activeHint.rowIdx
            : cursorRowIdx !== null
              ? cursorRowIdx
              : -1;
        const qaHintsAtCursor =
          activeQaRow >= 0
            ? (hintsByRowMap.get(activeQaRow) ?? []).filter((h) => h.kind === "qa")
            : [];
        if (qaHintsAtCursor.length > 0 && (qaNotifications.length === 0 || activeHint?.kind === "qa")) {
          e.preventDefault();
          handleReopenQaHint(qaHintsAtCursor);
        } else if (qaNotifications.length > 0) {
          e.preventDefault();
          const top = qaNotifications[0];
          if (!top.expanded) {
            setQaNotifications((cur) =>
              cur.map((item, idx) => (idx === 0 ? { ...item, expanded: true } : item))
            );
          }
          requestAnimationFrame(() => {
            const input = document.querySelector<HTMLInputElement>(
              `input[data-qa-input="${CSS.escape(top.id)}"]`
            );
            input?.focus();
          });
        }
      } else if (key === "l") {
        e.preventDefault();
        setStaleUpdate(null);
        if (selectedFile) {
          void loadDiffForFile(selectedFile, diffScope, true, false);
        }
        void handleRefresh();
      } else if (key === "a" && selectedFile) {
        e.preventDefault();
        openCommentOnFocusedHunk("ask");
      } else if (key === "u" && selectedFile) {
        e.preventDefault();
        setActiveHunkIdx(-1);
        setDiffScope((prev) => (prev === "unstaged" ? "head" : "unstaged"));
      } else if (
        key === "f" &&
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
    activeHintIdx,
    activeTarget,
    chapterMenuOpen,
    commentTarget,
    expandAroundFocusedHunk,
    files.length,
    findOpen,
    handleJumpToQaNotification,
    handleRefresh,
    handleToggleStageSelected,
    hintsExpanded,
    isDualPane,
    jumpToCurrentOverview,
    jumpToHint,
    jumpToHunk,
    jumpToRelevantHunk,
    jumpToNextUndone,
    loadDiffForFile,
    moveLineCursor,
    navigateToTarget,
    openCommentOnFocusedHunk,
    payload,
    qaNotifications,
    resolvedHints.length,
    selectedFile,
    settingsOpen,
    shortcutsOpen,
    showLauncher,
    showToast,
    showWholeFile,
    sidebarCollapsed,
    toggleShowShortcutBadges,
    visibleVisualRows.length,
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
      <LauncherView
        toast={toast}
        hasActiveReview={hasActiveReview}
        activeReviewKey={payload?.reviewKey}
        canMessage={canMessage}
        refreshing={refreshing}
        switchingReview={switchingReview}
        error={payload?.error}
        detectedRepos={detectedRepos}
        recentReviews={recentReviews}
        groupReviewsByProject={groupReviewsByProject}
        onBack={() => setShowLauncher(false)}
        onRefresh={() => void handleRefreshLauncher()}
        onRequestGuideFromAgent={handleRequestGuideFromAgent}
        onOpenRawRepo={(repoPath) => void handleOpenRawRepo(repoPath)}
        onOpenSavedReview={(reviewKey) => void handleOpenSavedReview(reviewKey)}
        onDeleteSavedReview={(reviewKey) => void handleDeleteSavedReview(reviewKey)}
        onToggleGroupByProject={(grouped) => void toggleGroupReviewsByProject(grouped)}
        footer={renderAppFooter("launcher")}
      />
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

  return (
    <div
      className={`app-shell${showShortcutBadges ? "" : " hide-kbds"}${
        showMobileDock ? " has-mobile-dock" : ""
      }`}
    >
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
              className={`icon-btn icon-btn-has-dot ${settingsOpen ? "icon-btn-active" : ""}`}
              onClick={() => setSettingsOpen((v) => !v)}
              title={
                syncDoneWithStage
                  ? "Settings (Use Git Stage to track Done: ON)"
                  : "Settings"
              }
              aria-label="Settings"
            >
              <IconSettings />
              {syncDoneWithStage && !settingsOpen && (
                <span className="settings-active-dot" aria-hidden="true" />
              )}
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
            ) : !showMobileDock ? (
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
            ) : null}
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
                  e.stopPropagation();
                  void toggleSyncDoneWithStage();
                }
              }}
            >
              <div style={{ minWidth: 0 }}>
                <div className="file-name">Use Git Stage to track Done</div>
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
                  e.stopPropagation();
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
            <div
              className="setting-row"
              role="switch"
              aria-checked={showShortcutBadges}
              tabIndex={0}
              onClick={() => void toggleShowShortcutBadges()}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  e.stopPropagation();
                  void toggleShowShortcutBadges();
                }
              }}
            >
              <div style={{ minWidth: 0 }}>
                <div className="file-name">Show shortcut badges (⇧K)</div>
                <p className="subtitle" style={{ marginTop: 2 }}>
                  Display inline keyboard shortcut badges on desktop buttons and folded diff controls.
                </p>
              </div>
              <div className={`switch-track ${showShortcutBadges ? "switch-track-on" : ""}`}>
                <div className="switch-thumb" />
              </div>
            </div>
            <QuickGuideSettings
              enabled={quickGuide.enabled}
              onToggle={() => void quickGuide.toggleEnabled()}
              onReset={() => void quickGuide.resetTips()}
            />
          </div>
        )}

        <QuickGuideCard
          active={quickGuide.activeStep}
          placement="anchored"
          onDismiss={(id) => void quickGuide.markSeen(id)}
          onDisableAll={() => void quickGuide.toggleEnabled()}
        />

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
                        title="Open chapter overview (o)"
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

        {showMobileDock && activeTarget === null && (
          <SidebarMobileDock
            mobileHand={mobileHand}
            viewMode={viewMode}
            canToggleExpandAll={canToggleExpandAll}
            isAllCollapsed={isAllCollapsed}
            searchActive={Boolean(search.trim())}
            onGoToReview={() => {
              const target = lastActiveTargetRef.current ?? { kind: "intro" };
              navigateToTarget(target);
            }}
            onToggleHand={() => void toggleMobileHand()}
            onToggleExpandAll={handleToggleExpandCollapseAll}
            onToggleViewMode={() => {
              const nextMode = viewMode === "tree" ? "chapters" : "tree";
              setViewMode(nextMode);
              showToast(nextMode === "tree" ? "Sidebar: File tree" : "Sidebar: Chapters");
            }}
          />
        )}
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
              {(isDualPane ? sidebarCollapsed : !showMobileDock) && (
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() => {
                    if (isDualPane) {
                      setSidebarCollapsed(false);
                    } else {
                      lastActiveTargetRef.current = activeTarget;
                      setActiveTarget(null);
                    }
                  }}
                  title={isDualPane ? "Expand sidebar (b)" : "Show files & chapters (b)"}
                  aria-label={isDualPane ? "Expand sidebar" : "Show files & chapters"}
                >
                  <IconSidebarLeft />
                </button>
              )}

              {currentChapterGroup && (() => {
                const isReviewIntro = !activeTarget || activeTarget.kind === "intro";
                return (
                <>
                  <button
                    type="button"
                    className="stepper-pill"
                    onClick={() => setChapterMenuOpen((v) => !v)}
                    title={
                      isReviewIntro
                        ? "All chapters — Review intro & goals ([ / ] to switch chapter)"
                        : `${currentChapterGroup.chapter.title} ([ / ] to switch chapter)`
                    }
                  >
                    <span className="truncate">
                      {isReviewIntro ? (
                        `All chapters (${chapterGroups.length})`
                      ) : (
                        <>
                          Ch {currentChapterGroup.chapterIndex + 1}/{chapterGroups.length} ·{" "}
                          {cleanChapterTitle(currentChapterGroup.chapter.title)}
                        </>
                      )}
                    </span>
                    <IconChevronDown size={12} />
                  </button>

                  <span
                    className="stepper-count"
                    title={
                      isReviewIntro
                        ? `${effectiveDoneKeys.size} of ${files.length} files done`
                        : currentStep?.stepInChapter === 0
                          ? "Chapter overview"
                          : `File ${currentStep?.stepInChapter ?? 0} of ${currentChapterGroup.orderedFileIndices.length}`
                    }
                  >
                    {isReviewIntro
                      ? `${effectiveDoneKeys.size}/${files.length}`
                      : currentStep?.stepInChapter === 0
                        ? "Intro"
                        : `${currentStep?.stepInChapter ?? 0}/${currentChapterGroup.orderedFileIndices.length}`}
                  </span>
                </>
                );
              })()}

              {!showMobileDock && (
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
              {!showMobileDock && selectedFile && (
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
                          ? "Mark remaining changes done & stage (d)"
                          : effectiveDoneKeys.has(selectedFile.fileKey)
                            ? "Unmark done & unstage (d)"
                            : "Mark done & stage (d)"
                        : "Mark done (d)"
                    }
                  >
                    {effectiveDoneKeys.has(selectedFile.fileKey) && <IconCheck size={12} />}
                    {syncDoneWithStage && selectedStageState === "partial"
                      ? "Done •"
                      : "Done"}
                    <kbd className="btn-kbd desktop-kbd">d</kbd>
                  </button>
                  {!syncDoneWithStage && selectedStageState === "unstaged" && (
                    <button
                      type="button"
                      className="btn btn-subtle"
                      disabled={stagingBusy}
                      onClick={() => void runStageAction("stage", [selectedFile], false)}
                      title="Stage file (x)"
                    >
                      Stage
                      <kbd className="btn-kbd desktop-kbd">x</kbd>
                    </button>
                  )}
                  {!syncDoneWithStage && selectedStageState === "staged" && (
                    <button
                      type="button"
                      className="btn btn-staged"
                      disabled={stagingBusy}
                      onClick={() => void runStageAction("unstage", [selectedFile], false)}
                      title="Click to unstage (x)"
                    >
                      <IconCheck size={12} /> Staged
                      <kbd className="btn-kbd desktop-kbd">x</kbd>
                    </button>
                  )}
                  {!syncDoneWithStage && selectedStageState === "partial" && (
                    <button
                      type="button"
                      className="btn btn-partial"
                      disabled={stagingBusy}
                      onClick={() => void runStageAction("stage", [selectedFile], true)}
                      title="Stage remaining unstaged changes (x)"
                    >
                      Stage rest
                      <kbd className="btn-kbd desktop-kbd">x</kbd>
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
                <kbd
                  className={`btn-kbd desktop-kbd ${
                    pendingComments.length > 0 ? "btn-kbd-primary" : ""
                  }`}
                >
                  ⇧S
                </kbd>
              </button>
              {!showMobileDock && (
                <button
                  type="button"
                  className={`icon-btn ${shortcutsOpen ? "icon-btn-active" : ""}`}
                  onClick={() => setShortcutsOpen((v) => !v)}
                  title="Keyboard shortcuts (?)"
                  aria-label="Keyboard shortcuts"
                >
                  <IconKeyboard />
                </button>
              )}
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
              {!showMobileDock && (
                <button
                  type="button"
                  className={`dash-controls-toggle ${!controlsCollapsed ? "dash-controls-toggle-open" : ""}`}
                  onClick={() => setControlsCollapsed((v) => !v)}
                  title={controlsCollapsed ? "Show view controls (z)" : "Hide view controls (z)"}
                  aria-expanded={!controlsCollapsed}
                  aria-label="Toggle view controls"
                >
                  {controlsCollapsed ? <IconChevronDown size={13} /> : <IconChevronUp size={13} />}
                  <kbd className="btn-kbd desktop-kbd">z</kbd>
                </button>
              )}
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

          {/* SEPARATELY COLLAPSIBLE SINGLE-ROW CONTROLS TOOLBAR (desktop only; mobile uses thumb dock) */}
          {!showMobileDock && !controlsCollapsed && (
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
                              : "Only unstaged working tree delta (u)"
                          }
                        >
                          {sc.label}
                          {diffScope !== sc.id && (
                            <kbd className="btn-kbd desktop-kbd">u</kbd>
                          )}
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
                          aria-label={
                            mode === "auto"
                              ? `Auto layout (${effectiveLayout === "split" ? "2-column" : "1-column"})`
                              : mode === "unified"
                                ? "1-column unified diff"
                                : "2-column split diff"
                          }
                        >
                          {mode === "auto" ? (
                            <>
                              Auto
                              {effectiveLayout === "split" ? (
                                <IconLayoutSplit size={13} />
                              ) : (
                                <IconLayoutUnified size={13} />
                              )}
                            </>
                          ) : mode === "unified" ? (
                            <IconLayoutUnified size={14} />
                          ) : (
                            <IconLayoutSplit size={14} />
                          )}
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
                      title="Toggle Whole file (f)"
                    >
                      <IconFileFull size={13} />
                      {activeDiff?.gitKind === "NEW" ? "New" : "Full"}
                      <kbd className="btn-kbd desktop-kbd">f</kbd>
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
                      onClick={() => openCommentOnFocusedHunk("comment")}
                      title="Add comment on current change (c)"
                      aria-label="Add comment"
                    >
                      <IconPlus />
                    </button>
                    {!showMobileDock && (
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
                  </div>
                </>
              ) : (
                <div className="row-between" style={{ width: "100%" }}>
                  <span className="subtitle truncate">
                    <kbd className="kbd">j</kbd> next · <kbd className="kbd">[</kbd>{" "}
                    <kbd className="kbd">]</kbd> chapters · <kbd className="kbd">g</kbd> next
                    undone · <kbd className="kbd">?</kbd> shortcuts
                  </span>
                </div>
              )}
            </div>
          )}
        </header>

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
                {hasAnyNotes && <kbd className="btn-kbd desktop-kbd">r</kbd>}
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
                          <kbd className="btn-kbd desktop-kbd">⇧R</kbd>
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
                      <kbd className="btn-kbd desktop-kbd">o</kbd>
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
                          <kbd className="btn-kbd desktop-kbd">⇧R</kbd>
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
            excludedDirtyCount={payload.excludedDirtyCount}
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
              <DiffTable
                selectedFile={selectedFile}
                activeDiff={activeDiff}
                effectiveLayout={effectiveLayout}
                wrapLines={wrapLines}
                activeSegments={activeSegments}
                highlightedRows={highlightedRows}
                hunkStartMap={hunkStartMap}
                rowToHunkMap={rowToHunkMap}
                activeHunkIdx={activeHunkIdx}
                cursorRowIdx={cursorRowIdx}
                cursorSubtle={cursorMode === "scroll"}
                hintsByRowMap={hintsByRowMap}
                resolvedHintsCount={resolvedHints.length}
                hintsExpanded={hintsExpanded}
                activeHintIdx={activeHintIdx}
                findOpen={findOpen}
                findQuery={findQuery}
                findCaseSensitive={findCaseSensitive}
                matchedRowSet={matchedRowSet}
                activeFindMatch={activeFindMatch}
                selectedFileComments={selectedFileComments}
                commentTarget={commentTarget}
                editingCommentId={editingCommentId}
                commentDraft={commentDraft}
                sendingComment={sendingComment}
                canMessage={canDirectMessage}
                tableWrapRef={diffTableWrapRef}
                onExpandGap={expandGap}
                onFocusHint={focusHint}
                onJumpHint={jumpToHint}
                onDismissHints={() => {
                  if (hintsExpanded) setHintsExpanded(false);
                  setActiveHintIdx(-1);
                }}
                onClearActiveHint={() => setActiveHintIdx(-1)}
                onReopenQaHint={handleReopenQaHint}
                onSelectRow={(rowIdx, hunkIdx) => {
                  setCursorRowIdx(rowIdx);
                  setCursorMode("explicit");
                  cursorModeRef.current = "explicit";
                  scrollAnchorTopRef.current = diffScrollRef.current?.scrollTop ?? null;
                  setActiveHunkIdx(hunkIdx !== undefined ? hunkIdx : -1);
                }}
                onOpenCommentOnLine={openCommentOnLine}
                onEditPendingComment={(c) => {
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
                onSendSingleNow={(c) => void handleSendSingleNow(c)}
                onDeletePendingComment={(id) => void handleDeletePendingComment(id)}
                onCommentDraftChange={setCommentDraft}
                onAddToReview={() => void handleAddToReview()}
                onAskWhy={() => void handleAskWhy()}
                onSwitchComposerMode={(mode) =>
                  setCommentTarget((prev) => (prev ? { ...prev, mode } : prev))
                }
                onCancelComment={() => {
                  setCommentTarget(null);
                  setEditingCommentId(null);
                  setCommentDraft("");
                }}
              />
            ) : null}
          </div>
        )}

        {showMobileDock &&
          activeTarget !== null &&
          !commentTarget &&
          !submitModalOpen &&
          !shortcutsOpen && (
            <ReviewMobileDock
              mobileHand={mobileHand}
              activeTarget={activeTarget}
              selectedFile={selectedFile}
              activeDiff={activeDiff}
              hunkCount={hunkCount}
              mechanicalCount={mechanicalCount}
              relevantHunkIndices={relevantHunkIndices}
              resolvedHintsCount={resolvedHints.length}
              activeHintIdx={activeHintIdx}
              notesMode={notesMode}
              syncDoneWithStage={syncDoneWithStage}
              canMessage={canDirectMessage}
              selectedStageState={selectedStageState}
              isSelectedDone={Boolean(selectedFile && effectiveDoneKeys.has(selectedFile.fileKey))}
              stagingBusy={stagingBusy}
              diffScope={diffScope}
              showWholeFile={showWholeFile}
              chapterIndex={currentChapterGroup?.chapterIndex}
              totalChapters={chapterGroups.length}
              doneCount={effectiveDoneKeys.size}
              totalFiles={files.length}
              onJumpHunk={jumpToHunk}
              onJumpRelevantHunk={jumpToRelevantHunk}
              onJumpHint={jumpToHint}
              onCycleNotesMode={() =>
                setNotesMode((m) =>
                  m === "hidden" ? "short" : m === "short" ? "detailed" : "hidden"
                )
              }
              onToggleDone={() => {
                if (selectedFile) void toggleReviewed(selectedFile);
              }}
              onStepWalkthrough={stepWalkthrough}
              onStepChapter={stepChapter}
              onStartReview={() => {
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
              onToggleHand={() => void toggleMobileHand()}
              onOpenSidebar={() => setActiveTarget(null)}
              onToggleDiffScope={() => {
                setActiveHunkIdx(-1);
                const nextScope = diffScope === "unstaged" ? "head" : "unstaged";
                setDiffScope(nextScope);
                showToast(
                  nextScope === "unstaged"
                    ? "Diff: Unstaged changes only"
                    : "Diff: All changes vs HEAD"
                );
              }}
              onOpenComment={() => openCommentOnFocusedHunk("comment")}
              onOpenAskWhy={() => openCommentOnFocusedHunk("ask")}
              onToggleWholeFile={() => {
                const nextVal = !showWholeFile;
                setShowWholeFile(nextVal);
                showToast(nextVal ? "Whole file view: ON" : "Whole file view: OFF");
              }}
            />
          )}
      </main>

      <QuickGuideCard
        active={quickGuide.activeStep}
        placement="floating"
        withMobileDockOffset={showMobileDock}
        onDismiss={(id) => void quickGuide.markSeen(id)}
        onDisableAll={() => void quickGuide.toggleEnabled()}
      />

      <ToastStack
        toast={toast}
        staleUpdate={staleUpdate}
        agentStatus={agentStatus}
        qaNotifications={qaNotifications}
        canMessage={canDirectMessage}
        isTouchDevice={isTouchDevice}
        switchingReview={switchingReview}
        onReloadUpdate={(targetKey) => {
          const isDisk = staleUpdate?.reason === "disk";
          setStaleUpdate(null);
          if (isDisk) {
            if (selectedFile) {
              void loadDiffForFile(selectedFile, diffScope, true, false);
            }
            void handleRefresh();
          } else {
            void handleOpenSavedReview(targetKey);
          }
        }}
        onDismissUpdate={(token) => {
          dismissedUpdateTokenRef.current = token;
          setStaleUpdate(null);
        }}
        onDismissAgentStatus={() => {
          pendingAgentRef.current = null;
          setAgentStatus(null);
        }}
        onToggleQaExpand={(id) =>
          setQaNotifications((cur) =>
            cur.map((item) =>
              item.id === id ? { ...item, expanded: !item.expanded } : item
            )
          )
        }
        onJumpToQa={handleJumpToQaNotification}
        onDismissQa={(id) =>
          setQaNotifications((cur) => cur.filter((item) => item.id !== id))
        }
        onFollowUpQa={(qa, text) => void handleFollowUpQa(qa, text)}
        onAddCommentFromQa={(qa, text) => void handleAddCommentFromQa(qa, text)}
      />

      {submitModalOpen && (
        <SubmitReviewModal
          comments={pendingComments}
          summary={reviewSummaryDraft}
          onSummaryChange={setReviewSummaryDraft}
          canMessage={canMessage}
          chatMismatch={chatMismatch}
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

      {shortcutsOpen && <ShortcutsModal onClose={() => setShortcutsOpen(false)} />}
    </div>
  );
}
