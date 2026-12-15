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

### 1. Discover uncommitted (or requested branch) changes
- For every active workspace git repository with changes, run:
  ```bash
  git -C <repoPath> status --porcelain=v1 -uall
  ```
- Inspect the relevant diffs (`git diff` and new files) so your notes reflect the actual code — not memory alone.
- Do **not** waste turns hand-counting `+added / -deleted` line numbers: the MCP server computes exact live git stats automatically.

### 2. Synthesize chapters & reasoning from the conversation
Partition **all** changed files into logical feature / domain slices (chapters). Separate unrelated uncommitted work into its own final chapter so the user doesn't accidentally mix commits.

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
- `note`:
  - For `"core"` files: 2–3 concrete sentences on *what* changed and *which* invariants/edge cases to check.
  - For `"plumbing"` / `"test"` / `"infra"` files: 1 crisp sentence stating purpose or test coverage.

### 3. Launch the Code Review Viewer MCP App
Call the MCP tool `open_review_guide` on server `code-review-viewer_code_review_viewer` (using `call_mcp_tool`):

```json
{
  "title": "Short Review Title",
  "summary": "Build/test status (e.g. tsc 0 errors · eslint clean · 42/42 tests)",
  "conversation_id": "<current Conversation ID if available>",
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
        { "repo": "webapp", "path": "src/example.ts", "role": "core", "note": "..." }
      ]
    }
  ]
}
```

- Always pass `conversation_id` when available in context so the review stays scoped to this conversation and never bleeds into other conversations.
- Set `baseRef: "HEAD"` for uncommitted changes (default), or e.g. `"main"` when reviewing a feature branch.
- The server automatically computes live diff stats, appends any omitted uncommitted files under an `"Other Uncommitted Files"` chapter, persists reviewed checkmarks, and lazy-loads full diffs on tap inside the UI.

### 4. Keep the chat reply concise
After calling `open_review_guide`, do **not** re-dump the file tables or diffs in chat. Reply in 1–3 concise sentences confirming the viewer is open, stating verification status, and highlighting any open questions or decisions.
