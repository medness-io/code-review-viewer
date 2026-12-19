# Code Review Viewer for Antigravity

A structured, keyboard-first, and mobile-ready code review IDE built right into Antigravity — designed for reviewing multi-repo, AI-generated changes without losing architectural context.

## Why This Exists

Working with AI coding agents changes how software gets built, and standard review UIs haven't caught up:

1. **Multi-workspace blindness:** In multi-repo projects, reviewing changes directly in Antigravity mixes files together or misses uncommitted changes outside the primary workspace. It's hard to see what actually changed and where.
2. **Structure matters more than filenames:** A class or file name alone rarely tells you if code landed in the right package or architectural layer. Seeing the **full changes tree** — grouped by repository and directory — is the fastest way to verify that the code is properly organized.
3. **Massive diffs where you know the plan, not every line:** Most of the time you set the direction and align on the plan, and the agent implements the work across dozens of files. To review that confidently, you need the **full narrative flow** (*Goal, Why, How, Before → After, Edge Cases*) and per-file notes right next to the diff — not a flat alphabetical file list.
4. **Speed and zero friction:** Reviewing shouldn't feel like a chore. Everything — jumping between chapters, skipping mechanical noise, unfolding folded context, leaving batch comments, and marking files done — should flow effortlessly from the keyboard.
5. **Reviewing on the go with Antigravity Remote:** Delegating a task from your phone is easy; reviewing the result on a phone screen is barely possible in a desktop-first UI. Code Review Viewer includes a dedicated **one-handed mobile dock** (switchable between left and right hand) so you can actually review diffs and leave comments from mobile.

Everything runs **100% locally** with zero configuration and no external services. It's an early, open-source effort with plenty of room to grow and integrate even more tightly into Antigravity over time.

---

## Key Features

- **Multi-Repo Tree + Chapter Walkthrough (`t`):** Switch instantly between the full directory **Tree** (grouped by repository) and **Chapters** (`Overview → Core Logic → Plumbing / Infra / Tests`) with a Review Intro landing page, clickable chapter picker, and segmented dash stepper.
- **Conversation-Aware Review Guide (`interactive-code-review` skill):** Synthesizes uncommitted or branch diffs in a subagent (keeping your main chat context clean) into logical chapters, 2-level file notes (short summary + expandable detail via `r` / `Shift+R`), and sparse inline **focus / skip hints** (`h` / `i`). Supports **incremental patching** after review fixes without rebuilding from scratch.
- **Smart Diff Navigation & Live Git Staging:** Lazy-loads `git diff -U99999` across `vs HEAD`, `Unstaged`, and `Staged` scopes; highlights mechanical changes (renames, imports, comments, formatting, `skip` hints) so `Shift+N` / `Shift+P` jumps straight to relevant logic; supports incremental 10-line context unfolding (`Shift+↑`/`↓`), line-by-line cursor (`↑`/`↓`), in-diff search (`Cmd/Ctrl+F`), and optional **Use Git Stage to track Done**.
- **GitHub-Style Batch Review Comments → Agent Chat:** Click any line or press `c` on the cursor line to queue comments (`Cmd/Ctrl+Enter`) or send immediately (`Cmd/Ctrl+Shift+Enter`), then submit the full batch via `Shift+S` (`Cmd/Ctrl+Enter` anywhere in the dialog).
- **One-Handed Mobile Experience:** Dedicated two-row bottom thumb dock on touch devices (both in the file tree and diff view) with left/right hand switching, synced Done/comments between Global and Local views, and a live **New review version available · Reload** toast.
- **Project-Grouped Launcher & Safe History:** Auto-refreshes saved reviews on open, labels them with **project** and **conversation** names, groups by project, and provides a 6-second **Undo** toast when removing a review.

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

- *"Prepare an interactive code review for the changes we worked on"*
- *"Review my current branch diff against main in Code Review Viewer"*
- *"Update the code review with the fixes we just made"*

You can also open **Code Review Viewer** directly from Antigravity's side pane **`+`** menu or left sidebar to inspect raw workspace diffs or revisit saved reviews grouped by project.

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
| `h` / `Shift+H` | Next / previous inline review hint (syncs hunk & line cursor) |
| `i` | Toggle inline review hint callouts open / closed |
| `Cmd/Ctrl+F` | Find in current file diff (`Enter` / `Shift+Enter` for next / prev) |
| `↑` / `↓` / `w` / `s` | Move line cursor up / down in diff (or scroll overview) |
| `PgUp` / `PgDn` / `Space` / `Shift+Space` | Move line cursor up / down by a full page |
| `←` / `→` | Horizontal scroll (when Wrap is Off) |
| `d` | Toggle Done (and stage/unstage when *Use Git Stage to track Done* is on) |
| `x` | Stage / Stage rest / unstage current file (when manual staging is used) |
| `c` | Add comment on cursor line (or focused change) |
| `a` | Ask why (inline Q&A explanation patched back onto cursor line) |
| `Shift+S` | Open Submit Review batch comments dialog (`Cmd/Ctrl+Enter` to submit) |
| `u` | Toggle Unstaged (vs staged) / vs HEAD diff |
| `f` | Toggle Whole file view |
| `Shift+↑` / `Shift+↓` | Unfold 10 lines above / below focused change |
| `Cmd/Ctrl+Shift+↑` / `↓` | Unfold entire section above / below focused change |
| `z` | Collapse / expand top controls toolbar |
| `r` / `Shift+R` | Toggle Review notes (`hidden` ↔ `short`) / expand `detailed` notes |
| `b` | Collapse / expand left sidebar (or switch pane in narrow view) |
| `t` | Toggle Tree / Chapters sidebar view |
| `Shift+K` | Show / hide inline desktop shortcut badges |
| `?` | Show / hide keyboard shortcuts cheat sheet |
| `Esc` | Close modal / dropdown / comment box / inline hints |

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
