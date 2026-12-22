import type { PendingComment } from "./types";

function sanitizeSingleLine(raw: string): string {
  return raw.replace(/[\r\n\u2028\u2029\x00-\x1f\x7f]+/g, " ").trim();
}

function safeInlineCode(raw: string): string {
  const clean = sanitizeSingleLine(raw);
  const runs = clean.match(/`+/g);
  const maxRun = runs ? Math.max(...runs.map((r) => r.length)) : 0;
  const fence = "`".repeat(maxRun + 1);
  const pad = clean.startsWith("`") || clean.endsWith("`") ? " " : "";
  return `${fence}${pad}${clean}${pad}${fence}`;
}

export function formatSingleComment(comment: {
  path: string;
  line: number;
  side: "old" | "new";
  body: string;
  codeSnippet?: string;
}): string {
  const sideLabel = comment.side === "old" ? "old line" : "line";
  const header = `[Code Review Comment] ${sanitizeSingleLine(comment.path)}:${comment.line} (${sideLabel})`;
  const snippet = (comment.codeSnippet || "").trim();
  if (snippet) {
    return `${header}\n> ${safeInlineCode(snippet)}\n\n${comment.body.trim()}`;
  }
  return `${header}\n${comment.body.trim()}`;
}

/**
 * Formats a batch of pending review comments grouped by file path with an optional
 * top-level summary message for single-turn delivery to chat.
 */
export function formatBatchReviewMessage(
  comments: readonly PendingComment[],
  summary: string,
  reviewTitle?: string
): string {
  const lines: string[] = [];
  const cleanSummary = summary.trim();
  const titlePart = reviewTitle ? ` — ${sanitizeSingleLine(reviewTitle)}` : "";
  lines.push(`[Code Review Feedback${titlePart}] (${comments.length} comment${comments.length === 1 ? "" : "s"})`);
  if (cleanSummary) {
    lines.push("", cleanSummary);
  }

  const byFile = new Map<string, PendingComment[]>();
  for (const c of comments) {
    const list = byFile.get(c.path) ?? [];
    list.push(c);
    byFile.set(c.path, list);
  }

  for (const [path, fileComments] of byFile.entries()) {
    lines.push("", `### ${safeInlineCode(path)}`);
    const sorted = [...fileComments].sort((a, b) => a.line - b.line);
    for (const c of sorted) {
      const sideLabel = c.side === "old" ? "old line" : "line";
      const snippet = (c.codeSnippet || "").trim();
      if (snippet) {
        lines.push(`- **Line ${c.line} (${sideLabel})** — ${safeInlineCode(snippet)}: ${c.body.trim()}`);
      } else {
        lines.push(`- **Line ${c.line} (${sideLabel})**: ${c.body.trim()}`);
      }
    }
  }

  return lines.join("\n");
}

export function formatAskWhyMessage(args: {
  repo: string;
  path: string;
  line: number;
  side: "old" | "new";
  question: string;
  codeSnippet?: string;
  previousAnswer?: string;
  reviewKey?: string;
}): string {
  const cleanQ = args.question.trim() || "Why was this implemented this way?";
  const snippet = (args.codeSnippet || "").trim();
  const prev = sanitizeSingleLine(args.previousAnswer || "");
  const matchHint = snippet ? sanitizeSingleLine(snippet).slice(0, 60) : "";
  const lines = [
    `[Code Review Q&A] ${sanitizeSingleLine(args.repo)}/${sanitizeSingleLine(args.path)}:${args.line} (${args.side} line)`,
    ...(snippet ? [`> ${safeInlineCode(snippet)}`] : []),
    ...(prev ? ["", `**Previous answer:** ${prev}`] : []),
    "",
    `**${prev ? "Follow-up" : "Question"}:** ${cleanQ}`,
    "",
    "Please answer concisely (2–4 sentences) and patch the explanation directly back onto this line in Code Review Viewer using `open_review_guide` with `patch.appendHints` (`kind: \"qa\"`, `unmarkReviewed: false`)" +
      (matchHint ? ` and \`match: ${JSON.stringify(matchHint)}\`` : "") +
      ". Only if your answer offers a concrete next step or decision, you may optionally include `actions` (max 2 items: `[{\"label\": \"2-4 word button\", \"prompt\": \"reply to send\"}]`); omit `actions` for pure explanations. If you need to inspect surrounding code or callers, delegate the lookup to a `flash` or `flash_lite` `research` subagent.",
  ];
  return lines.join("\n");
}
