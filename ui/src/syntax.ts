import hljs from "highlight.js/lib/core";
import bash from "highlight.js/lib/languages/bash";
import css from "highlight.js/lib/languages/css";
import diffLang from "highlight.js/lib/languages/diff";
import dockerfile from "highlight.js/lib/languages/dockerfile";
import go from "highlight.js/lib/languages/go";
import ini from "highlight.js/lib/languages/ini";
import java from "highlight.js/lib/languages/java";
import javascript from "highlight.js/lib/languages/javascript";
import json from "highlight.js/lib/languages/json";
import kotlin from "highlight.js/lib/languages/kotlin";
import markdown from "highlight.js/lib/languages/markdown";
import protobuf from "highlight.js/lib/languages/protobuf";
import python from "highlight.js/lib/languages/python";
import rust from "highlight.js/lib/languages/rust";
import scss from "highlight.js/lib/languages/scss";
import sql from "highlight.js/lib/languages/sql";
import typescript from "highlight.js/lib/languages/typescript";
import xml from "highlight.js/lib/languages/xml";
import yaml from "highlight.js/lib/languages/yaml";
import type { DiffRow } from "./types";

hljs.registerLanguage("bash", bash);
hljs.registerLanguage("sh", bash);
hljs.registerLanguage("zsh", bash);
hljs.registerLanguage("css", css);
hljs.registerLanguage("diff", diffLang);
hljs.registerLanguage("dockerfile", dockerfile);
hljs.registerLanguage("go", go);
hljs.registerLanguage("ini", ini);
hljs.registerLanguage("toml", ini);
hljs.registerLanguage("hcl", ini);
hljs.registerLanguage("java", java);
hljs.registerLanguage("javascript", javascript);
hljs.registerLanguage("js", javascript);
hljs.registerLanguage("jsx", javascript);
hljs.registerLanguage("json", json);
hljs.registerLanguage("kotlin", kotlin);
hljs.registerLanguage("kt", kotlin);
hljs.registerLanguage("markdown", markdown);
hljs.registerLanguage("md", markdown);
hljs.registerLanguage("protobuf", protobuf);
hljs.registerLanguage("python", python);
hljs.registerLanguage("py", python);
hljs.registerLanguage("rust", rust);
hljs.registerLanguage("scss", scss);
hljs.registerLanguage("sql", sql);
hljs.registerLanguage("typescript", typescript);
hljs.registerLanguage("ts", typescript);
hljs.registerLanguage("tsx", typescript);
hljs.registerLanguage("xml", xml);
hljs.registerLanguage("html", xml);
hljs.registerLanguage("svg", xml);
hljs.registerLanguage("yaml", yaml);
hljs.registerLanguage("yml", yaml);

const EXT_TO_LANG: Record<string, string> = {
  ts: "typescript",
  tsx: "typescript",
  mts: "typescript",
  cts: "typescript",
  js: "javascript",
  jsx: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  py: "python",
  go: "go",
  java: "java",
  kt: "kotlin",
  kts: "kotlin",
  rs: "rust",
  json: "json",
  jsonc: "json",
  yaml: "yaml",
  yml: "yaml",
  css: "css",
  scss: "scss",
  html: "html",
  htm: "html",
  xml: "xml",
  svg: "xml",
  md: "markdown",
  mdx: "markdown",
  sh: "bash",
  bash: "bash",
  zsh: "bash",
  sql: "sql",
  proto: "protobuf",
  toml: "toml",
  ini: "ini",
  tf: "hcl",
  tfvars: "hcl",
  hcl: "hcl",
  dockerfile: "dockerfile",
};

export function detectLanguage(filePath: string): string | null {
  const base = filePath.split("/").pop()?.toLowerCase() ?? "";
  if (base === "dockerfile" || base.startsWith("dockerfile.")) {
    return "dockerfile";
  }
  const dot = base.lastIndexOf(".");
  if (dot === -1) return null;
  const ext = base.slice(dot + 1);
  return EXT_TO_LANG[ext] ?? null;
}

export function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Splits highlight.js HTML across newlines while balancing open <span ...> tags
 * so multi-line comments, template literals, and JSX remain validly highlighted per line.
 */
function splitHighlightedHtmlByLine(html: string): string[] {
  const rawLines = html.split("\n");
  const out: string[] = [];
  const openTags: string[] = [];
  const tagRegex = /<\/?span(?:\s+[^>]*)?>/g;

  for (const line of rawLines) {
    const prefix = openTags.join("");
    let match: RegExpExecArray | null;
    tagRegex.lastIndex = 0;
    while ((match = tagRegex.exec(line)) !== null) {
      const tag = match[0];
      if (tag.startsWith("</")) {
        openTags.pop();
      } else {
        openTags.push(tag);
      }
    }
    const suffix = "</span>".repeat(openTags.length);
    out.push(prefix + line + suffix);
  }

  return out;
}

function highlightLines(lines: readonly string[], lang: string | null): string[] {
  if (lines.length === 0) return [];
  if (!lang || lines.length > 4000) {
    return lines.map(escapeHtml);
  }
  try {
    const res = hljs.highlight(lines.join("\n"), {
      language: lang,
      ignoreIllegals: true,
    });
    const split = splitHighlightedHtmlByLine(res.value);
    if (split.length === lines.length) {
      return split;
    }
  } catch {
    // Fall back to escaped plain text if grammar fails.
  }
  return lines.map(escapeHtml);
}

/**
 * Computes changed [start, end) character span between an old line and new line
 * using common prefix + common suffix (fast, deterministic, ideal for inline word diffs).
 */
function computeChangedRange(
  a: string,
  b: string
): { aStart: number; aEnd: number; bStart: number; bEnd: number } | null {
  if (a === b) return null;
  const minLen = Math.min(a.length, b.length);
  let prefix = 0;
  while (prefix < minLen && a.charCodeAt(prefix) === b.charCodeAt(prefix)) {
    prefix++;
  }
  let suffix = 0;
  while (
    suffix < minLen - prefix &&
    a.charCodeAt(a.length - 1 - suffix) === b.charCodeAt(b.length - 1 - suffix)
  ) {
    suffix++;
  }

  const aEnd = a.length - suffix;
  const bEnd = b.length - suffix;
  // Skip noisy full-line highlight when lines are completely unrelated (< 25% shared).
  const shared = prefix + suffix;
  const maxLen = Math.max(a.length, b.length, 1);
  if (shared / maxLen < 0.25) {
    return null;
  }

  return { aStart: prefix, aEnd, bStart: prefix, bEnd };
}

/**
 * Wraps visible plain-text range [rangeStart, rangeEnd) inside already-highlighted HTML
 * with <mark class="cls">...</mark>, safely closing & reopening around inner HTML tags.
 */
function applyInlineMark(
  html: string,
  rangeStart: number,
  rangeEnd: number,
  markClass: string
): string {
  if (rangeStart >= rangeEnd) return html;

  let out = "";
  let visPos = 0;
  let markOpen = false;
  let i = 0;
  const openMark = `<mark class="${markClass}">`;

  while (i < html.length) {
    if (html[i] === "<") {
      const closeIdx = html.indexOf(">", i);
      if (closeIdx === -1) break;
      if (markOpen) {
        out += "</mark>";
        markOpen = false;
      }
      out += html.slice(i, closeIdx + 1);
      i = closeIdx + 1;
      continue;
    }

    const inside = visPos >= rangeStart && visPos < rangeEnd;
    if (inside && !markOpen) {
      out += openMark;
      markOpen = true;
    } else if (!inside && markOpen) {
      out += "</mark>";
      markOpen = false;
    }

    if (html[i] === "&") {
      const semi = html.indexOf(";", i);
      if (semi !== -1 && semi - i <= 10) {
        out += html.slice(i, semi + 1);
        i = semi + 1;
      } else {
        out += html[i];
        i++;
      }
    } else {
      out += html[i];
      i++;
    }

    visPos++;
    if (markOpen && visPos >= rangeEnd) {
      out += "</mark>";
      markOpen = false;
    }
  }

  if (markOpen) {
    out += "</mark>";
  }
  return out;
}

/**
 * Returns an HTML string per row index in `rows`, with full multi-line syntax highlighting
 * AND inline word-diff <mark> highlights for paired deletion/addition blocks.
 */
export function buildHighlightedDiffRows(
  rows: readonly DiffRow[],
  filePath: string
): string[] {
  const lang = detectLanguage(filePath);

  const oldIndices: number[] = [];
  const oldLines: string[] = [];
  const newIndices: number[] = [];
  const newLines: string[] = [];

  for (let i = 0; i < rows.length; i++) {
    const [t, , , text] = rows[i];
    if (t === "c") {
      newIndices.push(i);
      newLines.push(text);
    } else if (t === "a") {
      newIndices.push(i);
      newLines.push(text);
    } else {
      oldIndices.push(i);
      oldLines.push(text);
    }
  }

  // Highlight old side with context lines included so multi-line block comments stay accurate on deletions too.
  const fullOldText: string[] = [];
  const fullOldRowMap: number[] = [];
  for (let i = 0; i < rows.length; i++) {
    if (rows[i][0] === "c" || rows[i][0] === "d") {
      fullOldText.push(rows[i][3]);
      fullOldRowMap.push(i);
    }
  }

  const out = new Array<string>(rows.length);
  const hlNew = highlightLines(newLines, lang);
  for (let k = 0; k < newIndices.length; k++) {
    out[newIndices[k]] = hlNew[k];
  }

  if (oldIndices.length > 0) {
    const hlOldAll = highlightLines(fullOldText, lang);
    for (let k = 0; k < fullOldRowMap.length; k++) {
      const rowIdx = fullOldRowMap[k];
      if (rows[rowIdx][0] === "d") {
        out[rowIdx] = hlOldAll[k];
      }
    }
  }

  // Pair consecutive deletion + addition blocks for GitHub-style inline word highlights.
  let i = 0;
  while (i < rows.length) {
    if (rows[i][0] !== "d") {
      i++;
      continue;
    }
    const delStart = i;
    while (i < rows.length && rows[i][0] === "d") i++;
    const delEnd = i;
    const addStart = i;
    while (i < rows.length && rows[i][0] === "a") i++;
    const addEnd = i;

    const pairCount = Math.min(delEnd - delStart, addEnd - addStart);
    for (let k = 0; k < pairCount; k++) {
      const dIdx = delStart + k;
      const aIdx = addStart + k;
      const range = computeChangedRange(rows[dIdx][3], rows[aIdx][3]);
      if (!range) continue;
      if (range.aEnd > range.aStart) {
        out[dIdx] = applyInlineMark(out[dIdx], range.aStart, range.aEnd, "word-del");
      }
      if (range.bEnd > range.bStart) {
        out[aIdx] = applyInlineMark(out[aIdx], range.bStart, range.bEnd, "word-add");
      }
    }
  }

  return out;
}
