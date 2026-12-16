import type { DiffRow, GitKind } from "./types";

export interface GapExpansion {
  top: number;
  bottom: number;
  all?: boolean;
}

export type DiffSegment =
  | { kind: "rows"; start: number; end: number }
  | {
      kind: "gap";
      start: number;
      end: number;
      gapKey: string;
      atFileStart: boolean;
      atFileEnd: boolean;
    };

export interface SplitPair {
  left: DiffRow | null;
  right: DiffRow | null;
}

const CONTEXT_LINES = 3;
export const GAP_UNFOLD_STEP = 10;

export function buildVisibleSegments(
  fileKey: string,
  gitKind: GitKind,
  rows: readonly DiffRow[],
  showWholeFile: boolean,
  gapExpansions: ReadonlyMap<string, GapExpansion>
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
  const pushRows = (start: number, end: number) => {
    if (start >= end) return;
    const prev = segments[segments.length - 1];
    if (prev && prev.kind === "rows" && prev.end === start) {
      prev.end = end;
    } else {
      segments.push({ kind: "rows", start, end });
    }
  };

  let i = 0;
  while (i < rows.length) {
    if (keep[i]) {
      const start = i;
      while (i < rows.length && keep[i]) i++;
      pushRows(start, i);
    } else {
      const start = i;
      while (i < rows.length && !keep[i]) i++;
      const end = i;
      const gapKey = `${fileKey}:${start}:${end}`;
      const exp = gapExpansions.get(gapKey);

      if (exp?.all || end - start <= 2) {
        pushRows(start, end);
        continue;
      }

      const topN = Math.min(exp?.top ?? 0, end - start);
      const bottomN = Math.min(exp?.bottom ?? 0, end - start - topN);
      const remStart = start + topN;
      const remEnd = end - bottomN;

      if (remEnd - remStart <= 2) {
        pushRows(start, end);
      } else {
        if (topN > 0) pushRows(start, remStart);
        segments.push({
          kind: "gap",
          start: remStart,
          end: remEnd,
          gapKey,
          atFileStart: start === 0,
          atFileEnd: end === rows.length,
        });
        if (bottomN > 0) pushRows(remEnd, end);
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
