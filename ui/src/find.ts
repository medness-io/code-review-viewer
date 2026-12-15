import type { DiffRow } from "./types";

export interface DiffFindMatch {
  rowIdx: number;
  occurrenceInRow: number;
}

export function findDiffMatches(
  rows: DiffRow[],
  query: string,
  caseSensitive: boolean
): DiffFindMatch[] {
  if (!query) return [];
  const needle = caseSensitive ? query : query.toLowerCase();
  const matches: DiffFindMatch[] = [];

  for (let rowIdx = 0; rowIdx < rows.length; rowIdx++) {
    const rawText = rows[rowIdx][3];
    const haystack = caseSensitive ? rawText : rawText.toLowerCase();
    let pos = 0;
    let occurrenceInRow = 0;
    while (pos <= haystack.length - needle.length) {
      const idx = haystack.indexOf(needle, pos);
      if (idx === -1) break;
      matches.push({ rowIdx, occurrenceInRow });
      occurrenceInRow++;
      pos = idx + Math.max(1, needle.length);
    }
  }
  return matches;
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function decodeBasicEntities(s: string): string {
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;/g, "'")
    .replace(/&amp;/g, "&");
}

/**
 * Highlights substring occurrences inside syntax-highlighted HTML without corrupting
 * HTML tags or entities.
 */
export function applyFindMarksToHtml(
  html: string,
  query: string,
  caseSensitive: boolean,
  activeOccurrenceInRow: number | null
): string {
  if (!query || !html) return html;
  const needle = caseSensitive ? query : query.toLowerCase();
  const parts = html.split(/(<[^>]+>)/g);
  let occ = 0;

  return parts
    .map((part) => {
      if (!part || part.startsWith("<")) return part;
      const decoded = decodeBasicEntities(part);
      const haystack = caseSensitive ? decoded : decoded.toLowerCase();
      if (!haystack.includes(needle)) return part;

      let out = "";
      let pos = 0;
      while (pos < decoded.length) {
        const idx = haystack.indexOf(needle, pos);
        if (idx === -1) {
          out += escapeHtml(decoded.slice(pos));
          break;
        }
        if (idx > pos) {
          out += escapeHtml(decoded.slice(pos, idx));
        }
        const matched = decoded.slice(idx, idx + query.length);
        const cls =
          activeOccurrenceInRow !== null && occ === activeOccurrenceInRow
            ? "find-mark find-mark-active"
            : "find-mark";
        out += `<mark class="${cls}">${escapeHtml(matched)}</mark>`;
        occ++;
        pos = idx + query.length;
      }
      return out;
    })
    .join("");
}
