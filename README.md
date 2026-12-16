# Code Review Viewer for Antigravity

A fast, keyboard-first code review IDE right inside Antigravity's side pane — turning large AI-generated diffs into structured, chapter-guided walkthroughs with live git staging and batch review comments.

## Why This Exists

When working with AI coding agents, a single task easily touches 30–60 files across multiple architectural layers. Reviewing that in a traditional editor is clunky: you open a generated review guide in one pane, the git changes tree on the left, and file diffs in the middle. There is never enough room for the review context on top, jumping between the guide and individual files breaks flow, and alphabetical file lists hide *why* changes were made.

**Code Review Viewer** puts the entire review workflow directly inside Antigravity:

- **Full changes tree on the left** with instant `Tree | Chapters` switching (`t`), drag-resizing, and role/status filtering.
- **Chapter-guided walkthrough on top** (`Overview → Core files → Plumbing / Tests / Infra`) with a clickable chapter picker, segmented dash stepper, and collapsible per-file review notes (`r`).
- **Live syntax-highlighted diffs** (`vs HEAD`, `Unstaged`, or `Staged` scopes) with word-level highlights, hunk navigation (`n`/`p`), whole-file expansion (`w`), and one-key git staging (`s`).
- **GitHub-style batch review comments** (`c`, `Shift+S`) queued across multiple files and sent straight back to the owning Antigravity conversation.

Everything runs **100% locally** with zero configuration and no external services.

---

## Key Features

- **Conversation-Aware Review Guide (`interactive-code-review` skill):** Synthesizes uncommitted or branch diffs into logical feature chapters (*Goal, Why, How, Before → After, Edge Cases*) and tags every file as `Core`, `Plumbing`, `Test`, or `Infra` with concise review notes. Unlisted dirty files are automatically appended so nothing slips through.
- **Live Git Diffs & Staging:** Lazy-loads `git diff -U99999` on demand across `HEAD`, `Unstaged`, and `Staged` scopes; supports single-file and partial-stage (`Stage rest`) actions directly from the viewer.
- **Syntax Highlighting & Responsive Layout:** Powered by `highlight.js` (19 languages, synced to Antigravity's light/dark theme) with word-level diff highlights and a 3-tier responsive layout (`>= 720px` dual-pane with Auto switching Split / 1-column at `diffPane >= 700px`; `< 720px` single-pane).
- **Batch Review Comments → Agent Chat:** Click any line number or press `c` on the focused hunk to queue comments (`Add to review`) or send immediately (`Send now`), then submit the full batch via `Shift+S`.
- **Isolated Per-Conversation History & Launcher:** Keeps review sessions scoped by `conversation_id`, lets you switch between recent reviews, or open a raw live repo diff with zero LLM wait from the side pane `+` menu or global sidebar.
- **Persistent Settings:** Toggle `Sync Done ↔ Git Stage` and `Auto-advance on Done / Stage` from the gear menu.

---

## Prerequisites

- [`git`](https://git-scm.com/)
- [`uv`](https://docs.astral.sh/uv/) (Python script runner; manages `fastmcp` automatically on first run)

> Node.js is **not** required to install or use the plugin — the single-file UI bundle (`server/index.html`) is prebuilt and committed.

---

## Installation

### Option 1: Clone directly into Antigravity's global plugins directory (recommended)

**macOS / Linux:**

```bash
git clone https://github.com/medness-io/code-review-viewer.git ~/.gemini/config/plugins/code-review-viewer
```

**Windows (PowerShell):**

```powershell
git clone https://github.com/medness-io/code-review-viewer.git "$env:USERPROFILE\.gemini\config\plugins\code-review-viewer"
```

Antigravity discovers plugins in `~/.gemini/config/plugins/` automatically.

### Option 2: Install via `agy` CLI

```bash
git clone https://github.com/medness-io/code-review-viewer.git
agy plugin install ./code-review-viewer
```

> **Note:** Ensure `uv` is available on your system `PATH` (for example `/usr/local/bin` or `~/.local/bin` on macOS/Linux, or your user `PATH` on Windows).

---

## Usage

Ask Antigravity in any conversation:

- *"Prepare an interactive code review for all uncommitted changes"*
- *"Review my current branch diff against main in Code Review Viewer"*
- *"Walk me through the uncommitted Core Logic changes first"*

You can also open **Code Review Viewer** directly from Antigravity's side pane **`+`** menu or left sidebar to inspect raw workspace diffs or revisit saved reviews.

---

## Keyboard Shortcuts

| Keys | Action |
| :--- | :--- |
| `j` / `k` | Next / previous step (chapter overview & files) |
| `[` / `]` | Previous / next chapter |
| `o` | Jump to current chapter overview |
| `g` | Go to next undone (unreviewed) file |
| `n` / `p` | Next / previous change (hunk) in file |
| `Shift+N` / `Shift+P` | Next / previous relevant change (skips renames, imports, comments, fmt, `skip` hints) |
| `h` / `Shift+H` | Next / previous inline review hint (syncs hunk cursor) |
| `i` | Toggle inline review hint callouts open / closed |
| `Cmd/Ctrl+F` | Find in current file diff (`Enter` / `Shift+Enter` for next / prev) |
| `↑` / `↓` | Scroll diff or overview (`PgUp` / `PgDn` for page) |
| `←` / `→` | Horizontal scroll (when Wrap is Off) |
| `d` | Toggle Mark done (reviewed) |
| `s` | Stage / Stage rest / unstage current file |
| `c` | Add comment on focused change |
| `Shift+S` | Open Submit Review batch comments modal |
| `u` | Toggle Unstaged (vs staged) / vs HEAD diff |
| `w` | Toggle Whole file view |
| `Shift+↑` / `Shift+↓` | Unfold 10 lines above / below focused change |
| `Cmd/Ctrl+Shift+↑` / `↓` | Unfold entire section above / below focused change |
| `z` | Collapse / expand top controls toolbar |
| `r` / `Shift+R` | Toggle Review notes (`hidden` ↔ `short`) / expand `detailed` notes |
| `b` | Collapse / expand left sidebar |
| `t` | Toggle Tree / Chapters sidebar view |
| `?` | Show / hide keyboard shortcuts |
| `Esc` | Close modal / dropdown / comment box |

---

## Local Development

Build the React/TypeScript single-file UI bundle (outputs to `server/index.html`):

```bash
cd ui
npm ci
npm run build
```

Run server unit tests:

```bash
uv run --script server/test_review_mcp.py
```

Validate the Antigravity plugin manifest and structure:

```bash
agy plugin validate .
```

---

## License & Support

Released under the [MIT License](./LICENSE).

Code Review Viewer is free and open-source. If it saves you time reviewing agent diffs, you can support ongoing maintenance via [GitHub Sponsors](https://github.com/sponsors/medness-io).

*Interested in shareable GitHub PR walkthroughs for teams? Open an issue to share your use case.*
