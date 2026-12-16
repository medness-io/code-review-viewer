import type { ActiveViewTarget, ReviewChapter, ReviewFileItem } from "./types";

export interface ChapterStepGroup {
  chapter: ReviewChapter;
  chapterIndex: number;
  orderedFileIndices: number[];
}

export interface WalkthroughStep {
  target: ActiveViewTarget;
  chapterId: string;
  chapterIndex: number;
  /** 0 = Chapter Overview, 1..N = file index within this chapter */
  stepInChapter: number;
  totalFilesInChapter: number;
}

/**
 * Builds ordered chapter groups (Core files first, then Plumbing/Infra/Tests)
 * respecting the caller's visible file index set.
 */
export function buildChapterGroups(
  chapters: readonly ReviewChapter[],
  files: readonly ReviewFileItem[],
  visibleFileIdxSet: ReadonlySet<number>
): ChapterStepGroup[] {
  const groups: ChapterStepGroup[] = [];
  for (const ch of chapters) {
    const matched = ch.fileIndices.filter(
      (idx) => visibleFileIdxSet.has(idx) && Boolean(files[idx])
    );
    if (matched.length === 0) continue;
    const core = matched.filter((idx) => files[idx].role === "core");
    const rest = matched.filter((idx) => files[idx].role !== "core");
    groups.push({
      chapter: ch,
      chapterIndex: groups.length,
      orderedFileIndices: [...core, ...rest],
    });
  }
  return groups;
}

/**
 * Flattens chapters into a guided review sequence where every chapter starts
 * with its Overview (step 0), followed by its files (steps 1..N).
 */
export function buildWalkthroughSteps(
  groups: readonly ChapterStepGroup[]
): WalkthroughStep[] {
  const steps: WalkthroughStep[] = [];
  for (const g of groups) {
    const total = g.orderedFileIndices.length;
    steps.push({
      target: { kind: "chapter", chapterId: g.chapter.id },
      chapterId: g.chapter.id,
      chapterIndex: g.chapterIndex,
      stepInChapter: 0,
      totalFilesInChapter: total,
    });
    g.orderedFileIndices.forEach((fileIdx, idx) => {
      steps.push({
        target: { kind: "file", fileIdx },
        chapterId: g.chapter.id,
        chapterIndex: g.chapterIndex,
        stepInChapter: idx + 1,
        totalFilesInChapter: total,
      });
    });
  }
  return steps;
}

export function targetsEqual(
  a: ActiveViewTarget | null,
  b: ActiveViewTarget | null
): boolean {
  if (!a || !b || a.kind !== b.kind) return false;
  if (a.kind === "intro") return true;
  return a.kind === "chapter"
    ? b.kind === "chapter" && a.chapterId === b.chapterId
    : b.kind === "file" && a.fileIdx === b.fileIdx;
}

export function findStepIndex(
  steps: readonly WalkthroughStep[],
  target: ActiveViewTarget | null
): number {
  if (!target) return -1;
  return steps.findIndex((s) => targetsEqual(s.target, target));
}

export function getAdjacentStep(
  steps: readonly WalkthroughStep[],
  current: ActiveViewTarget | null,
  delta: 1 | -1
): ActiveViewTarget | null {
  if (steps.length === 0) return null;
  const idx = findStepIndex(steps, current);
  if (idx === -1) return steps[delta > 0 ? 0 : steps.length - 1].target;
  const next = (idx + delta + steps.length) % steps.length;
  return steps[next].target;
}

export function getAdjacentChapterTarget(
  groups: readonly ChapterStepGroup[],
  currentChapterId: string | null,
  delta: 1 | -1
): ActiveViewTarget | null {
  if (groups.length === 0) return null;
  const idx = currentChapterId
    ? groups.findIndex((g) => g.chapter.id === currentChapterId)
    : -1;
  const next =
    idx === -1
      ? delta > 0
        ? 0
        : groups.length - 1
      : (idx + delta + groups.length) % groups.length;
  return { kind: "chapter", chapterId: groups[next].chapter.id };
}

/**
 * Finds the next unreviewed (not-done) file step starting after the current position,
 * wrapping around from the beginning so the reviewer can jump right back to remaining work.
 */
export function findNextUndoneStep(
  steps: readonly WalkthroughStep[],
  files: readonly ReviewFileItem[],
  reviewedKeys: ReadonlySet<string>,
  current: ActiveViewTarget | null
): ActiveViewTarget | null {
  if (steps.length === 0) return null;
  const curIdx = findStepIndex(steps, current);
  const start = curIdx === -1 ? 0 : (curIdx + 1) % steps.length;

  for (let offset = 0; offset < steps.length; offset++) {
    const step = steps[(start + offset) % steps.length];
    if (step.target.kind === "file") {
      const f = files[step.target.fileIdx];
      if (f && !reviewedKeys.has(f.fileKey)) {
        return step.target;
      }
    }
  }
  return null;
}

/**
 * Finds the next step to auto-advance to right after marking/staging the current file as done.
 * Lands on the next undone file — or the next Chapter Overview if we just finished a chapter
 * and the upcoming chapter still has undone files.
 */
export function findNextAdvanceStep(
  steps: readonly WalkthroughStep[],
  groups: readonly ChapterStepGroup[],
  files: readonly ReviewFileItem[],
  doneKeysAfter: ReadonlySet<string>,
  current: ActiveViewTarget | null
): ActiveViewTarget | null {
  if (steps.length === 0) return null;
  const curIdx = findStepIndex(steps, current);
  const start = curIdx === -1 ? 0 : (curIdx + 1) % steps.length;
  const groupById = new Map(groups.map((g) => [g.chapter.id, g]));

  for (let offset = 0; offset < steps.length; offset++) {
    const step = steps[(start + offset) % steps.length];
    if (step.target.kind === "file") {
      const f = files[step.target.fileIdx];
      if (f && !doneKeysAfter.has(f.fileKey)) {
        return step.target;
      }
    } else if (step.target.kind === "chapter") {
      const g = groupById.get(step.target.chapterId);
      const hasUndone = g?.orderedFileIndices.some(
        (idx) => files[idx] && !doneKeysAfter.has(files[idx].fileKey)
      );
      if (hasUndone) {
        return step.target;
      }
    }
  }
  return null;
}

/**
 * Returns all ancestor directory IDs for a file path so Tree view can auto-expand
 * collapsed folders when guided walkthrough steps onto a nested file.
 */
export function getAncestorDirIds(file: ReviewFileItem, multiRepo: boolean): string[] {
  const rawParts = file.path.split("/").filter(Boolean);
  const parts = multiRepo ? [file.repoName, ...rawParts] : rawParts;
  const ids: string[] = [];
  let cur = "";
  for (let i = 0; i < parts.length - 1; i++) {
    cur = cur ? `${cur}/${parts[i]}` : parts[i];
    ids.push(cur);
  }
  return ids;
}
