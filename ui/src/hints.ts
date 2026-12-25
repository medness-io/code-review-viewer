import type { DiffRow, HintKind, ReviewHint, ReviewHintAction } from "./types";

export interface ResolvedHint {
  hintIdx: number;
  rowIdx: number;
  endRowIdx: number;
  line: number;
  endLine?: number;
  kind: HintKind;
  question?: string;
  text: string;
  actions?: ReviewHintAction[];
}

function rowLineNumber(row: DiffRow): number | null {
  return row[2] ?? row[1];
}

function findRowByLine(rows: DiffRow[], targetLine: number): number {
  let bestIdx = 0;
  let bestDist = Number.POSITIVE_INFINITY;
  let bestIsChanged = false;

  for (let i = 0; i < rows.length; i++) {
    const ln = rowLineNumber(rows[i]);
    if (ln === null) continue;
    const dist = Math.abs(ln - targetLine);
    const isChanged = rows[i][0] !== "c";
    if (dist < bestDist || (dist === bestDist && isChanged && !bestIsChanged)) {
      bestDist = dist;
      bestIdx = i;
      bestIsChanged = isChanged;
    }
  }
  return bestIdx;
}

function findRowByMatch(rows: DiffRow[], targetLine: number, match: string): number | null {
  const needle = match.trim();
  if (!needle) return null;

  let bestNearIdx: number | null = null;
  let bestNearDist = Number.POSITIVE_INFINITY;
  let bestAnyIdx: number | null = null;
  let bestAnyDist = Number.POSITIVE_INFINITY;

  for (let i = 0; i < rows.length; i++) {
    if (!rows[i][3].includes(needle)) continue;
    const ln = rowLineNumber(rows[i]);
    const dist = ln === null ? 999999 : Math.abs(ln - targetLine);
    if (dist <= 25 && dist < bestNearDist) {
      bestNearDist = dist;
      bestNearIdx = i;
    }
    if (dist < bestAnyDist) {
      bestAnyDist = dist;
      bestAnyIdx = i;
    }
  }

  return bestNearIdx ?? bestAnyIdx;
}

export function resolveFileHints(
  rows: DiffRow[],
  hints: readonly ReviewHint[] | undefined
): ResolvedHint[] {
  if (!hints || hints.length === 0 || rows.length === 0) return [];

  const resolved = hints.map((hint) => {
    const matchedRow = hint.match ? findRowByMatch(rows, hint.line, hint.match) : null;
    const rowIdx = matchedRow ?? findRowByLine(rows, hint.line);
    const endRowIdx =
      hint.endLine && hint.endLine > hint.line
        ? Math.max(rowIdx, findRowByLine(rows, hint.endLine))
        : rowIdx;
    return {
      hintIdx: 0,
      rowIdx,
      endRowIdx,
      line: rowLineNumber(rows[rowIdx]) ?? hint.line,
      endLine: hint.endLine,
      kind: hint.kind,
      question: hint.question,
      text: hint.text,
      actions: hint.actions,
    };
  });

  resolved.sort((a, b) => a.rowIdx - b.rowIdx);
  return resolved.map((h, idx) => ({ ...h, hintIdx: idx }));
}
