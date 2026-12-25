---
name: interactive-code-review
description: >-
  Prepares a structured, interactive code review guide in the Code Review Viewer
  MCP App for uncommitted, staged, or branch changes. Synthesizes conversation
  reasoning, trade-offs, Before -> After behavior, edge cases, and per-file Core
  Logic vs Plumbing/Test notes, then opens lazy-loaded unified/side-by-side diffs
  with whole-file view and inline line comments. Use whenever the user asks to
  "prepare a review", "review uncommitted changes", "open code review",
  "walk me through the diff", or "present code for review".
---

# Interactive Code Review Guide (MCP App)

Use this skill to open a rich, mobile- and desktop-friendly code review in the **Code Review Viewer** MCP App instead of dumping raw markdown tables or diffs into chat.

## Workflow

### 0. Scope strictly to this conversation & delegate to a subagent
- **Conversation-scoped by default:** Only include repositories and files actually touched or discussed in this conversation (unless the user explicitly asks for *"all uncommitted changes"*, *"all repos"*, or names another branch). In a multi-repo workspace, **never** sweep in unrelated dirty sibling repositories.
- **Unrelated dirty files in the same repo:** If `git status` shows uncommitted files from other/parallel work in the same repo that were **not** part of this conversation's task, list only this conversation's files in `chapters` and pass **`include_unlisted: false`** (the viewer automatically shows a *"Scoped · N other dirty files excluded"* badge so nothing is hidden silently). Use `include_unlisted: true` only when reviewing the whole uncommitted working tree or a clean feature branch.
- **Explicit subset reviews:** If the user asks to review only a specific slice of the conversation (e.g., *"only the auth changes"*, *"only the last commit"*, *"only frontend"*), scope `repos`/`baseRef`/`chapters` to just that slice with `include_unlisted: false` and a distinct title (`replace_existing: false`) so any prior review in this conversation stays preserved in the Launcher.
- **If this conversation's work is already committed** (clean `git status` in the touched repo), review the commits from this conversation by setting `baseRef` to the parent commit before this conversation's work (or `main`) instead of pulling in unrelated dirty repos.
- Unless the change set is tiny (≤ 3 files already in context), **do not** run large `git diff` / file-reading loops in the main conversation.
- Launch a subagent via `invoke_subagent` (`TypeName: "self"`, `Role: "Diff Review Analyst"`) with:
  1. A **5–10 line Context Brief** from this conversation: **only** the conversation's relevant repo path(s), `baseRef` (`"HEAD"` or base commit/branch), task goal, key trade-offs/decisions, build/test verification status, and any unrelated uncommitted files in that same repo to exclude (`include_unlisted: false`) or isolate.
  2. Instructions to execute Steps 1–2 below using **read-only** `git` and file tools, and return **only** the final JSON object (`title`, `summary`, `repos`, `chapters`) matching Step 3.
  3. An explicit instruction **NOT** to call `open_review_guide` itself — the **main agent** must make the single `open_review_guide` MCP call in Step 3 (with its own `conversation_id`) so the side pane auto-opens in the main conversation and batch review comments route back to the main chat.

### 1. Discover changes in the scoped repo(s)
- For each repository scoped in Step 0, inspect `git -C <repoPath> status --porcelain=v1 -uall` (for `baseRef: "HEAD"`) or `git -C <repoPath> diff --name-status <baseRef>` (for committed conversation/branch work).
- Inspect the relevant diffs (`git diff` and new files) so your notes reflect the actual code — not memory alone.
- Do **not** waste turns hand-counting `+added / -deleted` line numbers: the MCP server computes exact live git stats automatically.

### 2. Synthesize chapters & reasoning from the conversation
Partition **all** changed files into logical feature / domain slices (chapters). Assign each changed file to **at most one** chapter (its primary slice) — never duplicate the same path across chapters. Separate unrelated uncommitted work into its own final chapter so the user doesn't accidentally mix commits.

For every chapter, populate:
- `id`: short slug (`"ch1"`, `"ch2"`, ...)
- `title`: numbered slice name (`"1. Auth & Token Refresh"`)
- `goal`: concise product/engineering objective
- `why`: reasoning and key trade-offs (why this design over alternatives)
- `how`: implementation mechanics (data flow, transactions, persistence)
- `beforeAfter`: concrete behavior/contract change
- `edgeCases`: invariants, fallbacks, failure handling, or operational caveats

For every file in `chapter.files`, provide:
- `repo`: matching `id` from `repos`
- `path`: repo-relative path (e.g. `"src/lib/orders/service.ts"`)
- `role`: `"core"` | `"plumbing"` | `"test"` | `"infra"`
  - `"core"` = real domain rules, state transitions, security/concurrency logic, non-trivial UI workflows
  - `"plumbing"` = thin ports/facades, DTOs, barrel exports, route wiring, docs
  - `"test"` = unit/integration tests
  - `"infra"` = Terraform, CI/CD, app hosting YAML, env configs
- `note`: 1 crisp sentence summarizing *what* changed in this file (shown in compact Short note mode).
- `detail` *(optional, for complex `"core"` files)*: 2–3 concrete sentences explaining invariants, edge cases, or trade-offs to verify (expanded on `Shift+R`).
- `hints` *(optional, keep strictly sparse)*:
  - Emit **0 hints** on small or obvious files. Only emit **1–4 high-signal inline hints** on long or complex files:
    - `{ "line": 142, "endLine": 158, "match": "verifyPreviewToken", "kind": "focus" | "skip", "text": "..." }`
    - `"focus"` = subtle invariant, concurrency/security edge case, or non-obvious logic worth inspecting closely.
    - `"skip"` = long repetitive boilerplate, generated code, or purely mechanical block safe to skim (automatically excluded from **Next/Prev Relevant** hunk navigation).
    - Always include a short unique `match` substring from the target line when possible so the viewer anchors cleanly even if line numbers shift slightly.

### 3. Launch the Code Review Viewer MCP App
Call the MCP tool `open_review_guide` on server `code-review-viewer_code_review_viewer` (using `call_mcp_tool`):

```json
{
  "title": "Short Review Title",
  "summary": "1–2 concise sentences explaining the overall solution, architectural approach, and key trade-offs (do not dump raw CLI build/test command output here)",
  "conversation_id": "<current Conversation ID if available>",
  "conversation_name": "<short human-readable topic of this conversation>",
  "project_name": "<workspace or project name, e.g. code-review-viewer or my-workspace>",
  "repos": [
    { "id": "webapp", "name": "webapp", "path": "/abs/path/to/repo", "baseRef": "HEAD" }
  ],
  "chapters": [
    {
      "id": "ch1",
      "title": "1. Slice Name",
      "goal": "...",
      "why": "...",
      "how": "...",
      "beforeAfter": "...",
      "edgeCases": "...",
      "files": [
        {
          "repo": "webapp",
          "path": "src/example.ts",
          "role": "core",
          "note": "...",
          "hints": [
            { "line": 42, "match": "verifyToken", "kind": "focus", "text": "Timing-safe check; verify legacy tokens intentionally 404." }
          ]
        }
      ]
    }
  ]
}
```

- Always pass `conversation_id`, `conversation_name` (a short 3–6 word title of this conversation/task), and `project_name` (the workspace or project name) so the review stays scoped to this conversation and is clearly labeled & groupable in the Launcher.
- Set `baseRef: "HEAD"` for uncommitted changes (default), or e.g. `"main"` when reviewing a feature branch.
- The server automatically computes live diff stats, appends any omitted uncommitted files under an `"Other Uncommitted Files"` chapter, persists reviewed checkmarks, and lazy-loads full diffs on tap inside the UI.

### 4. Incremental Updates vs. Starting Fresh (After Review Feedback)
When this conversation **already has an open Code Review** and you finish addressing user review feedback (or the user asks to *"update the review"*):
- **Small / targeted changes** (fixing review comments, edge cases, tests, or adding ≤ ~30% new files within the existing chapter structure):
  - Do **NOT** re-run a full subagent scan or re-send the entire review JSON.
  - Call `open_review_guide` with `conversation_id` + `patch` containing **only** the files/chapters you just changed:
    ```json
    {
      "conversation_id": "<current Conversation ID>",
      "summary": "Optional updated 1–2 sentence overview of the solution if scope changed",
      "patch": {
        "updateChapters": [{ "id": "ch1", "beforeAfter": "..." }],
        "upsertFiles": [
          { "chapterId": "ch1", "repo": "webapp", "path": "src/example.ts", "note": "Updated note...", "hints": [...] }
        ],
        "removeFiles": [],
        "unmarkReviewed": true
      }
    }
    ```
  - This live-updates the open side pane, preserves **Done** checkmarks on untouched files, and automatically unmarks the modified files for re-review.
  - **Always include every file you modified OR newly created** in `patch.upsertFiles` (especially when the review was created with `include_unlisted: false`, so newly added files are immediately added to the review and never left out).
- **Significant architectural pivot** (e.g., > 40% of files changed/added, chapters no longer match the design, or a new repository was touched):
  - **Ask the user first** before rebuilding: state briefly that the changes significantly reshaped the review and ask whether to replace the existing review with a fresh guide (using `replace_existing: true`, which deletes the old saved review) or patch the current one.
- Do **not** auto-update the review after every intermediate coding edit — only after completing review feedback or when the user asks.

### 5. Answering Inline "Ask Why" Questions from the Viewer
When the user sends a `[Code Review Q&A]` request from the viewer asking why a specific line/block was implemented a certain way:
- If you already know the reason from the current conversation, answer directly in **2–4 concise sentences**.
- If you need to inspect surrounding code, callers, or git history, delegate the lookup to a **`flash` or `flash_lite` `research` subagent** (`invoke_subagent`) so main context stays clean and fast.
- Patch the explanation directly back onto that line using `open_review_guide` with `patch.appendHints` and `unmarkReviewed: false` (so the user sees the answer right inside the diff without leaving the viewer):
  ```json
  {
    "conversation_id": "<current Conversation ID>",
    "patch": {
      "appendHints": [
        {
          "repo": "<repo>",
          "path": "<path>",
          "line": 42,
          "match": "<short snippet>",
          "kind": "qa",
          "question": "<user's question>",
          "text": "<2-4 sentence explanation>",
          "actions": [
            { "label": "Implement fix", "prompt": "Go ahead and implement this fix." },
            { "label": "Keep as-is", "prompt": "Keep the current implementation as-is." }
          ]
        }
      ],
      "unmarkReviewed": false
    }
  }
  ```
- `actions` is **optional** (max 2 items, short 2–4 word labels). Include it **only** when your answer actually offers a concrete next step or trade-off choice; omit `actions` for pure factual explanations.

### 6. Keep the chat reply concise
After calling `open_review_guide`, do **not** re-dump the file tables or diffs in chat. Reply in 1–3 concise sentences confirming the viewer is open or updated, stating verification status, and highlighting any open questions or decisions.
