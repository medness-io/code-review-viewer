---
description: Prepare or update an interactive Code Review Viewer walkthrough (optionally scoped to a specific area, branch, or focus).
argument-hint: "[optional focus, e.g. 'auth layer', 'vs main', or 'only backend']"
---

Run the `interactive-code-review` skill to prepare (or incrementally update) an interactive code review in **Code Review Viewer**.

- If the user provided arguments (`$ARGUMENTS`), treat them as the **explicit scope, base ref, or priority focus** (for example: review that feature/layer first, compare against the requested branch/ref, or limit the review to the requested subset).
- If no arguments were provided, follow the standard `interactive-code-review` workflow scoped strictly to the changes touched in this conversation.
- Delegate diff scanning and synthesis to a subagent so main chat context stays clean, and open the result via `open_review_guide`.
