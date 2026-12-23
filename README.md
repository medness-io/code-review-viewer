# Code Review Viewer for Antigravity

A structured, keyboard-first, and mobile-ready code review IDE built right into Antigravity — designed for reviewing multi-repo, AI-generated changes without losing architectural context.

<table>
  <tr>
    <td align="center" width="75%">
      <img src="./assets/demo-desktop.gif" alt="Code Review Viewer desktop walkthrough" />
      <br />
      <sub><b>Desktop</b> — slash command, chapters, split diff, inline focus hints, auto-stage</sub>
    </td>
    <td align="center" width="25%">
      <img src="./assets/demo-mobile.gif" alt="Code Review Viewer mobile walkthrough" />
      <br />
      <sub><b>Mobile</b> — one-handed thumb dock, inline comments, Ask why</sub>
    </td>
  </tr>
</table>

<details>
<summary><b>Watch full walkthrough (47s, 1080p with pause &amp; scrub controls)</b></summary>

https://github.com/user-attachments/assets/9e38408d-7a99-4890-b9e8-d579b1f639fc

</details>

## Why This Exists

The hype about AI agents shipping production software completely hands-off doesn't hold up in real codebases. Our role is shifting from typing every line to **owning the architecture and taking care of the software** — treating an agent like a junior or mid-level developer whose work you still inspect, understand, and stand behind so you aren't silently accumulating technical debt.

When Antigravity moved from 1.0 to 2.0, the one thing I kept opening a separate IDE for was simply **seeing the whole change in context** — how the code is structured, whether it's architecturally sound, and why each piece changed. I didn't want a wall-of-text summary; I wanted the agent to break its work into logical pieces, show the actual code, and explain its choices right alongside the diff. Code Review Viewer is my answer to that gap:

1. **Multi-workspace blindness:** In multi-repo projects, reviewing changes directly in Antigravity mixes files together or misses uncommitted changes outside the primary workspace. It's hard to see what actually changed and where.
2. **Structure matters more than filenames:** A class or file name alone rarely tells you if code landed in the right package or architectural layer. Seeing the **full changes tree** — grouped by repository and directory — is the fastest way to verify that the code is properly organized.
3. **Massive diffs where you know the plan, not every line:** Most of the time you set the direction and align on the plan, and the agent implements the work across dozens of files. To review that confidently, you need the **full narrative flow** (*Goal, Why, How, Before → After, Edge Cases*) and per-file notes right next to the diff — not a flat alphabetical file list.
4. **Speed and zero friction:** Reviewing shouldn't feel like a chore. Everything — jumping between chapters, skipping mechanical noise, unfolding folded context, leaving batch comments, and marking files done — should flow effortlessly from the keyboard.
5. **Reviewing on the go with Antigravity Remote:** Delegating a task from your phone is easy; reviewing the result on a phone screen is barely possible in a desktop-first UI. Code Review Viewer includes a dedicated **one-handed mobile dock** (switchable between left and right hand) so you can actually review diffs and leave comments from mobile.

Everything runs **100% locally** with zero configuration and no external services. It's an early, open-source effort with plenty of room to grow and integrate even more tightly into Antigravity over time.

---

## Key Features

- **Multi-Repo Tree + Chapter Walkthrough (`t`):** Switch instantly between the full directory **Tree** (grouped by repository) and **Chapters** (`Overview → Core Logic → Plumbing / Infra / Tests`) with a Review Intro landing page, clickable chapter picker, and segmented dash stepper.
- **Conversation-Aware Review Guide (`/interactive-code-review`):** Synthesizes uncommitted or branch diffs in a subagent (keeping your main chat context clean) into logical chapters, 2-level per-file notes (`r` / `Shift+R`), and sparse inline **focus / skip hints** (`h` / `i`). Supports **incremental patching** after review fixes without rebuilding from scratch.
- **Inline Q&A (`a` / `q` / `Shift+Q`):** Ask the agent *why* on any diff line, expand and follow up directly inside a floating Q&A toast, and have the answer patched inline onto the referenced line.
- **Smart Diff Navigation, Background Refresh & Live Git Staging:** Lazy-loads `git diff -U99999` across `vs HEAD` and `Unstaged` scopes; skips mechanical noise (`Shift+N` / `Shift+P`); unfolds folded context (`Shift+↑`/`↓`); silently refreshes non-active files in the background while prompting only when the open file changes on disk (`l`); and optionally syncs **Done** with `git add` / `git reset`.
- **GitHub-Style Batch Review Comments & Cross-Chat Guard:** Queue line comments (`c`, `Cmd/Ctrl+Enter`) or send immediately, then submit the grouped batch via `Shift+S`. Automatically detects if the open review belongs to a different conversation or workspace so comments never land in the wrong chat by accident.
- **One-Handed Mobile Experience:** Dedicated two-row bottom thumb dock on touch devices (both in the file tree and diff view) with left/right hand switching, synced Done/comments across Global and Local views, and live **New review version available · Reload** toasts.
- **Project-Grouped Launcher & Safe History:** Auto-refreshes saved reviews on open, labels them with **project** and **conversation** names, groups by project, and provides a 6-second **Undo** toast when removing a review.

<table>
  <tr>
    <td align="center" width="50%">
      <img src="./assets/feature-tree-intro.png" alt="Multi-Repo Tree and Review Intro" />
      <br />
      <sub><b>Multi-Repo Tree &amp; Review Intro</b> — chapter roadmap, core vs plumbing filters, live staged count</sub>
    </td>
    <td align="center" width="50%">
      <img src="./assets/feature-chapters.png" alt="Structured Chapter Overview" />
      <br />
      <sub><b>Narrative Chapter Overviews</b> — Goal, Why, How, Before → After, and Edge Cases</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="./assets/feature-file-notes.png" alt="Expandable Per-File Review Notes and Chapter Context" />
      <br />
      <sub><b>Per-File Review Notes (<code>r</code> / <code>Shift+R</code>)</b> — 2-level summary, rationale, and chapter context right above the diff</sub>
    </td>
    <td align="center" width="50%">
      <img src="./assets/feature-split-hints.png" alt="Split Diff with Inline FOCUS Hints" />
      <br />
      <sub><b>Split Diff &amp; Inline Focus Hints</b> — folded context unfolding and sparse <code>FOCUS</code> callouts</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="./assets/feature-qa-flow.gif" alt="Inline Ask Why Q&A Toast and Diff Patch" />
      <br />
      <sub><b>Inline Q&amp;A (<code>a</code> / <code>q</code> / <code>Shift+Q</code>)</b> — ask the agent on any line, read &amp; follow up in a floating toast, patched inline</sub>
    </td>
    <td align="center" width="50%">
      <img src="./assets/feature-comments-flow.gif" alt="Inline and Batch Review Comments to Agent Chat" />
      <br />
      <sub><b>Batch Review Comments → Chat</b> — queue line comments, review grouped modal, submit with <code>Shift+S</code></sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="./assets/feature-diff-toolbar.png" alt="Expanded Diff Toolbar and Live Disk Refresh" />
      <br />
      <sub><b>Diff Scopes &amp; Live Disk Refresh</b> — <code>vs HEAD</code> / <code>Unstaged</code>, hunk &amp; hint steppers, refresh toast</sub>
    </td>
    <td align="center" width="50%">
      <img src="./assets/feature-mobile-comments.png" alt="Mobile Thumb Dock, Batch Comments, and Ask Why" />
      <br />
      <sub><b>Mobile Dock, Comments &amp; Ask Why</b> — one-handed thumb controls, pending comments, inline Q&amp;A</sub>
    </td>
  </tr>
</table>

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

Run `/interactive-code-review` or ask Antigravity in any conversation:

- *"Prepare an interactive code review for the changes we worked on"*
- *"Review my current branch diff against main in Code Review Viewer"*
- *"Update the code review with the fixes we just made"*

You can also open **Code Review Viewer** directly from Antigravity's side pane **`+`** menu or left sidebar to inspect raw workspace diffs or revisit saved reviews grouped by project.

<p align="center">
  <img src="./assets/feature-launcher.png" alt="Project-Grouped Review Launcher" width="640" />
</p>

---

## Keyboard Shortcuts

<p align="center">
  <img src="./assets/feature-shortcuts.png" alt="Keyboard Shortcuts Cheat Sheet Modal" width="600" />
</p>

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
| `q` / `Shift+Q` | Expand & focus top Q&A answer toast / jump to its file & line |
| `l` | Refresh current file diff & live git stats |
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
| `Esc` | Close modal / dropdown / comment box / inline hints / Q&A toast |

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
