import type { FileRole, ReviewHintAction } from "./types";

export type FilterKind = "all" | FileRole | "unreviewed" | "staged";
export type LayoutMode = "auto" | "unified" | "split";
export type SidebarViewMode = "tree" | "chapters";
export type NotesMode = "hidden" | "short" | "detailed";

export interface CommentTarget {
  fileKey: string;
  repoId?: string;
  path: string;
  line: number;
  side: "old" | "new";
  codeSnippet?: string;
  mode?: "comment" | "ask";
}

export interface ToastItem {
  message: string;
  actionLabel?: string;
  onAction?: () => void;
}

export interface StaleUpdateInfo {
  reviewKey: string;
  revision: number;
  updatedAt: string;
  token: string;
  reason?: "review" | "disk";
}

export interface AgentStatusBanner {
  phase: "running" | "slow" | "finished";
  text: string;
}

export interface QaThreadEntry {
  question?: string;
  text: string;
}

export interface QaNotification {
  id: string;
  fileIdx: number;
  fileKey: string;
  repoId: string;
  basename: string;
  path: string;
  line: number;
  question?: string;
  text: string;
  actions?: ReviewHintAction[];
  thread: QaThreadEntry[];
  expanded: boolean;
  sending?: boolean;
}

export const ROLE_META: Record<FileRole, { label: string }> = {
  core: { label: "Core" },
  plumbing: { label: "Plumbing" },
  test: { label: "Test" },
  infra: { label: "Infra" },
};

export const SHORTCUT_ITEMS: Array<{ keys: string[]; label: string }> = [
  { keys: ["j", "k"], label: "Next / previous step (chapter overview & files)" },
  { keys: ["[", "]"], label: "Previous / next chapter" },
  { keys: ["o"], label: "Jump to current chapter overview" },
  { keys: ["g"], label: "Go to next undone (unreviewed) file" },
  { keys: ["n", "p"], label: "Next / previous change (hunk) in file" },
  {
    keys: ["Shift", "N / P"],
    label: "Next / previous relevant change (skips renames, imports, fmt, skip hints)",
  },
  { keys: ["h", "Shift+H"], label: "Next / previous inline review hint (syncs hunk cursor)" },
  { keys: ["i"], label: "Toggle inline review hints open / closed" },
  {
    keys: ["Cmd/Ctrl", "F"],
    label: "Find in current file diff (Enter / Shift+Enter for next / prev)",
  },
  { keys: ["↑", "↓", "w", "s"], label: "Move line cursor up / down (or scroll overview)" },
  { keys: ["PgUp", "PgDn", "Space", "Shift+Space"], label: "Move line cursor up / down by a full page" },
  { keys: ["←", "→"], label: "Horizontal scroll (when Wrap is Off)" },
  { keys: ["d"], label: "Toggle Mark done (reviewed) · or enter first file from overview" },
  { keys: ["x"], label: "Stage / Stage rest / unstage current file (when manual staging is used)" },
  { keys: ["c"], label: "Add comment on cursor line (or focused change)" },
  { keys: ["a"], label: "Ask why (inline Q&A explanation patched back onto cursor line)" },
  { keys: ["q", "Shift+Q"], label: "Expand/focus top Q&A answer toast · Shift+Q to jump to its line" },
  { keys: ["l"], label: "Refresh current file diff & live git stats" },
  { keys: ["Shift", "S"], label: "Open Submit Review batch comments" },
  { keys: ["u"], label: "Toggle Unstaged (vs staged) / vs HEAD diff" },
  { keys: ["f"], label: "Toggle Whole file view" },
  { keys: ["Shift", "↑ / ↓"], label: "Unfold 10 lines above / below focused change" },
  { keys: ["Cmd/Ctrl+Shift", "↑ / ↓"], label: "Unfold entire section above / below focused change" },
  { keys: ["z"], label: "Collapse / expand top controls toolbar" },
  { keys: ["r", "Shift+R"], label: "Toggle Review notes (hidden / short) · Shift+R for detailed" },
  { keys: ["b"], label: "Collapse / expand sidebar (or switch pane in narrow view)" },
  { keys: ["t"], label: "Toggle Tree / Chapters sidebar view" },
  { keys: ["Shift", "K"], label: "Show / hide inline shortcut badges on desktop" },
  { keys: ["?"], label: "Show / hide keyboard shortcuts" },
  { keys: ["Esc"], label: "Close modal / dropdown / comment box / inline hints / Q&A toast" },
];

export const IS_MAC =
  typeof navigator !== "undefined" &&
  /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent);
export const MOD_ADD_LABEL = IS_MAC ? "⌘↵" : "Ctrl+↵";
export const MOD_SEND_LABEL = IS_MAC ? "⌘⇧↵" : "Ctrl+⇧↵";
export const SPONSOR_URL = "https://github.com/sponsors/medness-io";
export const REPO_URL = "https://github.com/medness-io/code-review-viewer";
export const FEEDBACK_URL = "https://github.com/medness-io/code-review-viewer/issues/new/choose";

export function cleanChapterTitle(title: string): string {
  return title.replace(/^\d+[.)]\s+/, "").trim() || title;
}

export function splitFileNotes(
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

export function splitDisplayPath(repoName: string, relPath: string): { dir: string; file: string } {
  const full = `${repoName}/${relPath}`;
  const slash = full.lastIndexOf("/");
  if (slash === -1) return { dir: "", file: full };
  return { dir: full.slice(0, slash + 1), file: full.slice(slash + 1) };
}

export function toFileUri(absPath: string): string {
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
