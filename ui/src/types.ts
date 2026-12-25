export type FileRole = "core" | "plumbing" | "test" | "infra";
export type GitKind = "MOD" | "NEW" | "DEL" | "CLEAN";
export type StageState = "unstaged" | "staged" | "partial" | "clean";
export type DiffScope = "head" | "unstaged" | "staged";
export type HintKind = "focus" | "skip" | "qa";

export interface ReviewHintAction {
  label: string;
  prompt: string;
}

export interface ReviewHint {
  line: number;
  endLine?: number;
  kind: HintKind;
  match?: string;
  question?: string;
  text: string;
  actions?: ReviewHintAction[];
}

export interface RepoSummary {
  id: string;
  name: string;
  path: string;
  baseRef: string;
  head: string;
  branch: string;
}

export interface ReviewFileItem {
  idx: number;
  fileKey: string;
  chapterId: string;
  chapterTitle: string;
  repoId: string;
  repoName: string;
  repoPath: string;
  baseRef: string;
  path: string;
  displayName: string;
  basename: string;
  absPath: string;
  role: FileRole;
  gitKind: GitKind;
  stageState?: StageState;
  added: number;
  deleted: number;
  isBinary: boolean;
  note: string;
  detail?: string;
  hints?: ReviewHint[];
}

export interface ReviewChapter {
  id: string;
  title: string;
  goal: string;
  why: string;
  how: string;
  beforeAfter: string;
  edgeCases: string;
  added: number;
  deleted: number;
  fileIndices: number[];
}

export interface RecentReviewSummary {
  reviewKey: string;
  title: string;
  summary: string;
  projectName?: string;
  conversationName?: string;
  updatedAt: string;
  repos: RepoSummary[];
  totals: {
    files: number;
    core: number;
    added: number;
    deleted: number;
  };
}

export interface DetectedRepoSummary {
  name: string;
  path: string;
  branch: string;
  head: string;
  dirtyCount: number;
}

export interface PendingComment {
  id: string;
  fileKey: string;
  path: string;
  line: number;
  side: "old" | "new";
  body: string;
  codeSnippet?: string;
  createdAt: string;
}

export type ActiveViewTarget =
  | { kind: "intro" }
  | { kind: "chapter"; chapterId: string }
  | { kind: "file"; fileIdx: number };

export interface ViewerSettings {
  syncDoneWithStage: boolean;
  autoAdvanceOnDone?: boolean;
  sponsorDismissed?: boolean;
  mobileHand?: "left" | "right";
  groupReviewsByProject?: boolean;
  showShortcutBadges?: boolean;
  onboardingEnabled?: boolean;
  onboardingSeenDesktop?: string[];
  onboardingSeenMobile?: string[];
}

export interface UsageStats {
  filesReviewedTotal: number;
  reviewsOpenedTotal: number;
}

export interface ChatMismatchInfo {
  reason: "conversation" | "workspace";
  reviewLabel: string;
  activeLabel: string;
}

export interface ReviewPayload {
  empty?: boolean;
  error?: string;
  reviewKey?: string;
  conversationId?: string | null;
  projectName?: string;
  conversationName?: string;
  hostConversationId?: string;
  hostConversationName?: string;
  hostWorkspaceRoots?: string[];
  title?: string;
  summary?: string;
  revision?: number;
  updatedAt?: string;
  treeFingerprint?: string;
  fileFingerprints?: Record<string, string>;
  excludedDirtyCount?: number;
  repos?: RepoSummary[];
  totals?: {
    files: number;
    core: number;
    added: number;
    deleted: number;
  };
  chapters?: ReviewChapter[];
  files?: ReviewFileItem[];
  reviewedKeys?: string[];
  pendingComments?: PendingComment[];
  settings?: ViewerSettings;
  usageStats?: UsageStats;
  recentReviews?: RecentReviewSummary[];
  detectedRepos?: DetectedRepoSummary[];
}

export type DiffRow = ["c" | "a" | "d", number | null, number | null, string];

export interface FileDiffResponse {
  repoPath: string;
  path: string;
  gitKind: GitKind;
  scope?: DiffScope;
  scopeNote?: string;
  added: number;
  deleted: number;
  isBinary: boolean;
  truncated: boolean;
  rows: DiffRow[];
}
