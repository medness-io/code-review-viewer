import type { ResolvedHint } from "./hints";
import type { DiffRow } from "./types";

export type HunkCategory = "relevant" | "rename" | "import" | "comment" | "fmt" | "skip";

export interface HunkInfo {
  idx: number;
  startRow: number;
  endRow: number;
  category: HunkCategory;
  isRelevant: boolean;
  label: string;
  detail?: string;
}

export interface HunkAnalysis {
  hunks: HunkInfo[];
  hunkStartMap: Map<number, number>;
  rowToHunkMap: Map<number, HunkInfo>;
  hunkStartRowIndices: number[];
  relevantHunkIndices: number[];
  mechanicalCount: number;
}

interface RawHunk {
  idx: number;
  startRow: number;
  endRow: number;
  deleted: string[];
  added: string[];
}

const INDENT_SENSITIVE_EXTS = new Set([
  "py",
  "pyi",
  "yaml",
  "yml",
  "coffee",
  "haml",
  "pug",
  "slim",
  "jade",
]);

const RESERVED_TOKENS = new Set([
  "true",
  "false",
  "null",
  "none",
  "nil",
  "undefined",
  "nan",
  "if",
  "else",
  "elif",
  "for",
  "while",
  "do",
  "switch",
  "case",
  "default",
  "break",
  "continue",
  "return",
  "yield",
  "throw",
  "try",
  "catch",
  "finally",
  "const",
  "let",
  "var",
  "val",
  "mut",
  "fn",
  "func",
  "function",
  "def",
  "class",
  "struct",
  "interface",
  "type",
  "enum",
  "public",
  "private",
  "protected",
  "internal",
  "static",
  "readonly",
  "final",
  "async",
  "await",
  "and",
  "or",
  "not",
  "in",
  "is",
  "new",
  "delete",
  "typeof",
  "instanceof",
  "void",
  "this",
  "self",
  "super",
  "export",
  "import",
  "from",
  "as",
  "with",
]);

const TOKEN_RE = /[A-Za-z_$][A-Za-z0-9_$]*|[^A-Za-z_$]+/g;
const IDENT_RE = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
const COMMENT_LINE_RE = /^\s*(?:\/\/|\/\*|\*\/|\*(?:\s|$)|#(?!include\b|define\b|if\b|else\b|endif\b|pragma\b)|<!--|-->|--\s|"""|''')/;
const IMPORT_LINE_RE =
  /^\s*(?:import\s+|from\s+\S+\s+import\s+|export\s+(?:type\s+)?(?:\*|\{[^}]*\})\s+from\s+|#include\s+[<"]|using\s+[\w.]+\s*;|use\s+[\w:{}*,\s]+;|package\s+[\w.]+|const\s+\w+\s*=\s*require\s*\()/;

const CATEGORY_LABELS: Record<HunkCategory, string> = {
  relevant: "Relevant",
  rename: "rename",
  import: "import",
  comment: "comment",
  fmt: "fmt",
  skip: "skip",
};

function isIndentSensitive(filePath: string): boolean {
  const dot = filePath.lastIndexOf(".");
  if (dot < 0) return false;
  return INDENT_SENSITIVE_EXTS.has(filePath.slice(dot + 1).toLowerCase());
}

function tokenizeLine(line: string): string[] {
  return line.match(TOKEN_RE) ?? [];
}

function extractLineRenamePairs(oldLine: string, newLine: string): Array<[string, string]> | null {
  if (oldLine === newLine) return [];
  const oldTokens = tokenizeLine(oldLine);
  const newTokens = tokenizeLine(newLine);
  if (oldTokens.length !== newTokens.length) return null;

  const pairs: Array<[string, string]> = [];
  for (let i = 0; i < oldTokens.length; i++) {
    const a = oldTokens[i];
    const b = newTokens[i];
    if (a === b) continue;
    if (!IDENT_RE.test(a) || !IDENT_RE.test(b)) return null;
    if (RESERVED_TOKENS.has(a.toLowerCase()) || RESERVED_TOKENS.has(b.toLowerCase())) {
      return null;
    }
    pairs.push([a, b]);
  }
  return pairs;
}

function isFormattingOnly(hunk: RawHunk, indentSensitive: boolean): boolean {
  const allChanged = [...hunk.deleted, ...hunk.added];
  if (allChanged.every((line) => line.trim() === "")) return true;

  if (indentSensitive) {
    if (hunk.deleted.length !== hunk.added.length) return false;
    return hunk.deleted.every((line, i) => line.trimEnd() === hunk.added[i].trimEnd());
  }

  const stripWs = (lines: string[]) => lines.map((l) => l.replace(/\s+/g, "")).join("");
  return stripWs(hunk.deleted) === stripWs(hunk.added);
}

function isCommentOnly(hunk: RawHunk): boolean {
  const nonBlank = [...hunk.deleted, ...hunk.added].filter((l) => l.trim() !== "");
  return nonBlank.length > 0 && nonBlank.every((l) => COMMENT_LINE_RE.test(l));
}

function isImportOnly(hunk: RawHunk): boolean {
  const nonBlank = [...hunk.deleted, ...hunk.added].filter((l) => l.trim() !== "");
  return nonBlank.length > 0 && nonBlank.every((l) => IMPORT_LINE_RE.test(l));
}

function detectConfirmedRenames(rawHunks: RawHunk[]): Map<string, string> {
  const pairCounts = new Map<string, number>();
  const targetsBySource = new Map<string, Set<string>>();

  for (const hunk of rawHunks) {
    if (hunk.deleted.length === 0 || hunk.deleted.length !== hunk.added.length) continue;
    for (let i = 0; i < hunk.deleted.length; i++) {
      const pairs = extractLineRenamePairs(hunk.deleted[i], hunk.added[i]);
      if (!pairs) continue;
      for (const [oldId, newId] of pairs) {
        const key = `${oldId}\u0000${newId}`;
        pairCounts.set(key, (pairCounts.get(key) ?? 0) + 1);
        const targets = targetsBySource.get(oldId) ?? new Set<string>();
        targets.add(newId);
        targetsBySource.set(oldId, targets);
      }
    }
  }

  const confirmed = new Map<string, string>();
  for (const [key, count] of pairCounts.entries()) {
    if (count < 2) continue;
    const [oldId, newId] = key.split("\u0000");
    const targets = targetsBySource.get(oldId);
    if (targets && targets.size === 1) {
      confirmed.set(oldId, newId);
    }
  }
  return confirmed;
}

function matchConfirmedRenameHunk(hunk: RawHunk, confirmed: Map<string, string>): string | null {
  if (confirmed.size === 0 || hunk.deleted.length === 0 || hunk.deleted.length !== hunk.added.length) {
    return null;
  }
  const matchedPairs = new Set<string>();
  for (let i = 0; i < hunk.deleted.length; i++) {
    const pairs = extractLineRenamePairs(hunk.deleted[i], hunk.added[i]);
    if (!pairs) return null;
    for (const [oldId, newId] of pairs) {
      if (confirmed.get(oldId) !== newId) return null;
      matchedPairs.add(`${oldId} → ${newId}`);
    }
  }
  if (matchedPairs.size === 0) return null;
  return Array.from(matchedPairs).slice(0, 2).join(", ");
}

export function classifyFileHunks(
  rows: DiffRow[],
  filePath: string,
  resolvedHints: readonly ResolvedHint[] = []
): HunkAnalysis {
  const rawHunks: RawHunk[] = [];
  let i = 0;
  while (i < rows.length) {
    if (rows[i][0] === "c") {
      i++;
      continue;
    }
    const startRow = i;
    const deleted: string[] = [];
    const added: string[] = [];
    while (i < rows.length && rows[i][0] !== "c") {
      if (rows[i][0] === "d") deleted.push(rows[i][3]);
      else if (rows[i][0] === "a") added.push(rows[i][3]);
      i++;
    }
    rawHunks.push({
      idx: rawHunks.length,
      startRow,
      endRow: i,
      deleted,
      added,
    });
  }

  const indentSensitive = isIndentSensitive(filePath);
  const confirmedRenames = detectConfirmedRenames(rawHunks);

  const hunks: HunkInfo[] = [];
  const hunkStartMap = new Map<number, number>();
  const rowToHunkMap = new Map<number, HunkInfo>();
  const hunkStartRowIndices: number[] = [];
  const relevantHunkIndices: number[] = [];

  for (const raw of rawHunks) {
    let category: HunkCategory = "relevant";
    let detail: string | undefined;

    if (isFormattingOnly(raw, indentSensitive)) {
      category = "fmt";
      detail = "Formatting / whitespace only";
    } else if (isCommentOnly(raw)) {
      category = "comment";
      detail = "Comment-only change";
    } else if (isImportOnly(raw)) {
      category = "import";
      detail = "Import-only change";
    } else {
      const renameDetail = matchConfirmedRenameHunk(raw, confirmedRenames);
      if (renameDetail) {
        category = "rename";
        detail = `Rename: ${renameDetail}`;
      } else if (resolvedHints.length > 0) {
        const overlapping = resolvedHints.filter(
          (h) => h.rowIdx < raw.endRow && h.endRowIdx >= raw.startRow
        );
        const skipHint = overlapping.find((h) => h.kind === "skip");
        const hasFocusHint = overlapping.some((h) => h.kind === "focus");
        if (skipHint && !hasFocusHint) {
          category = "skip";
          detail = `Skip: ${skipHint.text}`;
        }
      }
    }

    const info: HunkInfo = {
      idx: raw.idx,
      startRow: raw.startRow,
      endRow: raw.endRow,
      category,
      isRelevant: category === "relevant",
      label: CATEGORY_LABELS[category],
      detail,
    };

    hunks.push(info);
    hunkStartMap.set(raw.startRow, raw.idx);
    hunkStartRowIndices.push(raw.startRow);
    if (info.isRelevant) {
      relevantHunkIndices.push(raw.idx);
    }
    for (let r = raw.startRow; r < raw.endRow; r++) {
      rowToHunkMap.set(r, info);
    }
  }

  return {
    hunks,
    hunkStartMap,
    rowToHunkMap,
    hunkStartRowIndices,
    relevantHunkIndices,
    mechanicalCount: hunks.length - relevantHunkIndices.length,
  };
}
