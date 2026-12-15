import type { DiffRow, GitKind } from "./types";

export type DiffSegment =
  | { kind: "rows"; start: number; end: number }
  | { kind: "gap"; start: number; end: number; gapKey: string };

export interface SplitPair {
  left: DiffRow | null;
  right: DiffRow | null;
}

const CONTEXT_LINES = 3;

export function buildVisibleSegments(
  fileKey: string,
  gitKind: GitKind,
  rows: readonly DiffRow[],
  showWholeFile: boolean,
  expandedGapKeys: ReadonlySet<string>
): DiffSegment[] {
  if (showWholeFile || gitKind === "NEW" || gitKind === "CLEAN") {
    return [{ kind: "rows", start: 0, end: rows.length }];
  }

  const keep = new Uint8Array(rows.length);
  for (let i = 0; i < rows.length; i++) {
    if (rows[i][0] !== "c") {
      const lo = Math.max(0, i - CONTEXT_LINES);
      const hi = Math.min(rows.length - 1, i + CONTEXT_LINES);
      for (let j = lo; j <= hi; j++) {
        keep[j] = 1;
      }
    }
  }

  const segments: DiffSegment[] = [];
  let i = 0;
  while (i < rows.length) {
    if (keep[i]) {
      const start = i;
      while (i < rows.length && keep[i]) i++;
      segments.push({ kind: "rows", start, end: i });
    } else {
      const start = i;
      while (i < rows.length && !keep[i]) i++;
      const gapKey = `${fileKey}:${start}:${i}`;
      if (expandedGapKeys.has(gapKey) || i - start <= 2) {
        segments.push({ kind: "rows", start, end: i });
      } else {
        segments.push({ kind: "gap", start, end: i, gapKey });
      }
    }
  }

  return segments;
}

export function buildSplitPairs(
  rows: readonly DiffRow[],
  start: number,
  end: number
): SplitPair[] {
  const pairs: SplitPair[] = [];
  let i = start;

  while (i < end) {
    if (rows[i][0] === "c") {
      pairs.push({ left: rows[i], right: rows[i] });
      i++;
      continue;
    }

    const dels: DiffRow[] = [];
    const adds: DiffRow[] = [];
    while (i < end && rows[i][0] === "d") {
      dels.push(rows[i]);
      i++;
    }
    while (i < end && rows[i][0] === "a") {
      adds.push(rows[i]);
      i++;
    }

    const maxLen = Math.max(dels.length, adds.length);
    for (let k = 0; k < maxLen; k++) {
      pairs.push({
        left: dels[k] ?? null,
        right: adds[k] ?? null,
      });
    }
  }

  return pairs;
}
