#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.11"
# dependencies = [
#   "fastmcp>=2.0.0",
# ]
# ///
"""Unit tests for review_mcp.py (diff parsing, path traversal guard, review building, persistence)."""

from __future__ import annotations

import asyncio
import importlib.util
from pathlib import Path
import subprocess
import tempfile

SERVER_PATH = Path(__file__).parent / "review_mcp.py"
spec = importlib.util.spec_from_file_location("review_mcp", SERVER_PATH)
assert spec and spec.loader
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)


def _git(repo: Path, *args: str) -> None:
    subprocess.run(["git", "-C", str(repo), *args], check=True, capture_output=True)


def test_parse_unified_diff() -> None:
    sample = """diff --git a/a.ts b/a.ts
--- a/a.ts
+++ b/a.ts
@@ -1,3 +1,4 @@
 line1
-old2
+new2
+new3
 line3
"""
    rows, truncated = mod.parse_unified_diff(sample)
    assert not truncated
    assert rows == [
        ["c", 1, 1, "line1"],
        ["d", 2, None, "old2"],
        ["a", None, 2, "new2"],
        ["a", None, 3, "new3"],
        ["c", 3, 4, "line3"],
    ]


def test_end_to_end_git_repo_and_security() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        tmp_path = Path(tmp)
        repo = tmp_path / "repo"
        repo.mkdir()
        mod.DATA_DIR = tmp_path / "data"

        _git(repo, "init")
        _git(repo, "config", "user.email", "test@example.com")
        _git(repo, "config", "user.name", "Tester")

        (repo / "src").mkdir()
        (repo / "src" / "app.ts").write_text("const a = 1;\nconst b = 2;\n", encoding="utf-8")
        _git(repo, "add", ".")
        _git(repo, "commit", "-m", "init")

        # Modify tracked file + add untracked file + add unlisted file
        (repo / "src" / "app.ts").write_text("const a = 10;\nconst b = 2;\nconst c = 3;\n", encoding="utf-8")
        (repo / "src" / "new.ts").write_text("export const x = 42;\n", encoding="utf-8")
        (repo / "extra.txt").write_text("forgot me\n", encoding="utf-8")

        payload = mod._build_review_payload(
            title="Test Review",
            summary="All green",
            repos_in=[{"id": "demo", "name": "demo", "path": str(repo)}],
            chapters_in=[
                {
                    "id": "ch1",
                    "title": "1. Core",
                    "goal": "Update app",
                    "why": "Needs c",
                    "how": "Add c",
                    "beforeAfter": "2 -> 3 lines",
                    "edgeCases": "None",
                    "files": [
                        {"repo": "demo", "path": "src/app.ts", "role": "core", "note": "Changed a and added c"},
                        {"repo": "demo", "path": "src/new.ts", "role": "core", "note": "Added helper"},
                    ],
                }
            ],
        )

        # Should include both explicit files + auto-detected extra.txt
        assert payload["totals"]["files"] == 3
        assert payload["totals"]["core"] == 2
        assert len(payload["chapters"]) == 2
        assert payload["chapters"][1]["id"] == "ch_unlisted"

        # Lazy diff for modified file
        diff_mod = mod.compute_file_diff(str(repo), "src/app.ts")
        assert diff_mod["gitKind"] == "MOD"
        assert diff_mod["added"] == 2
        assert diff_mod["deleted"] == 1
        assert any(r[0] == "d" and r[3] == "const a = 1;" for r in diff_mod["rows"])
        assert any(r[0] == "a" and r[3] == "const c = 3;" for r in diff_mod["rows"])

        # Lazy diff for untracked new file
        diff_new = mod.compute_file_diff(str(repo), "src/new.ts")
        assert diff_new["gitKind"] == "NEW"
        assert diff_new["added"] == 1
        assert diff_new["rows"] == [["a", None, 1, "export const x = 42;"]]

        # Path traversal must be rejected
        try:
            mod.compute_file_diff(str(repo), "../../etc/passwd")
            raise AssertionError("Expected ValueError for path traversal")
        except ValueError:
            pass

        # Reviewed persistence round-trip
        res = mod.set_file_reviewed(payload["reviewKey"], "demo::src/app.ts", True)
        reviewed = (res.structured_content or {}).get("reviewedKeys", [])
        assert "demo::src/app.ts" in reviewed

        # Pending review comments persistence round-trip
        cres = mod.save_review_comments(
            payload["reviewKey"],
            [
                {
                    "id": "c1",
                    "fileKey": "demo::src/app.ts",
                    "path": "src/app.ts",
                    "line": 1,
                    "side": "new",
                    "body": "Use a named constant here.",
                    "codeSnippet": "const a = 10;",
                }
            ],
        )
        saved_comments = (cres.structured_content or {}).get("pendingComments", [])
        assert len(saved_comments) == 1 and saved_comments[0]["id"] == "c1"
        rebuilt = mod._build_review_payload(
            title="Test Review",
            summary="All green",
            repos_in=[{"id": "demo", "name": "demo", "path": str(repo)}],
            chapters_in=[
                {
                    "id": "ch1",
                    "title": "1. Core",
                    "files": [{"repo": "demo", "path": "src/app.ts", "role": "core"}],
                }
            ],
        )
        assert len(rebuilt["pendingComments"]) == 1
        cleared = mod.save_review_comments(payload["reviewKey"], [])
        assert (cleared.structured_content or {}).get("pendingComments") == []

        # Initial stage states should all be unstaged
        by_key = {f["fileKey"]: f for f in payload["files"]}
        assert by_key["demo::src/app.ts"]["stageState"] == "unstaged"
        assert by_key["demo::src/new.ts"]["stageState"] == "unstaged"

        # Explicit stage (modified + untracked new file)
        stage_res = mod.stage_files(
            "stage",
            [
                {"repoPath": str(repo), "path": "src/app.ts", "fileKey": "demo::src/app.ts"},
                {"repoPath": str(repo), "path": "src/new.ts", "fileKey": "demo::src/new.ts"},
            ],
        )
        sc = stage_res.structured_content or {}
        assert sc["changedCount"] == 2
        assert sc["stageStates"]["demo::src/app.ts"] == "staged"
        assert sc["stageStates"]["demo::src/new.ts"] == "staged"

        # Modify src/app.ts again so it becomes partially staged (MM) -> default skips it
        (repo / "src" / "app.ts").write_text("const a = 99;\nconst b = 2;\nconst c = 3;\n", encoding="utf-8")
        partial_res = mod.stage_files(
            "unstage",
            [
                {"repoPath": str(repo), "path": "src/app.ts", "fileKey": "demo::src/app.ts"},
                {"repoPath": str(repo), "path": "src/new.ts", "fileKey": "demo::src/new.ts"},
            ],
        )
        psc = partial_res.structured_content or {}
        assert psc["changedCount"] == 1
        assert psc["skippedPartial"] == ["demo::src/app.ts"]
        assert psc["stageStates"]["demo::src/app.ts"] == "partial"
        assert psc["stageStates"]["demo::src/new.ts"] == "unstaged"

        # Diff scopes on partially staged file (MM):
        # - unstaged: ONLY delta from staged (const a = 10 -> const a = 99)
        diff_unstaged = mod.compute_file_diff(str(repo), "src/app.ts", scope="unstaged")
        assert diff_unstaged["gitKind"] == "MOD"
        assert diff_unstaged["added"] == 1 and diff_unstaged["deleted"] == 1
        assert any(r[0] == "d" and r[3] == "const a = 10;" for r in diff_unstaged["rows"])
        assert any(r[0] == "a" and r[3] == "const a = 99;" for r in diff_unstaged["rows"])

        # - staged: ONLY delta currently in index (const a = 1 -> const a = 10 + const c = 3)
        diff_staged = mod.compute_file_diff(str(repo), "src/app.ts", scope="staged")
        assert diff_staged["gitKind"] == "MOD"
        assert any(r[0] == "d" and r[3] == "const a = 1;" for r in diff_staged["rows"])
        assert any(r[0] == "a" and r[3] == "const a = 10;" for r in diff_staged["rows"])
        assert not any(r[3] == "const a = 99;" for r in diff_staged["rows"])

        # Explicit Stage rest (allow_partial=True) stages remaining changes on partial file
        rest_res = mod.stage_files(
            "stage",
            [{"repoPath": str(repo), "path": "src/app.ts", "fileKey": "demo::src/app.ts"}],
            allow_partial=True,
        )
        rsc = rest_res.structured_content or {}
        assert rsc["changedCount"] == 1
        assert rsc["stageStates"]["demo::src/app.ts"] == "staged"

        # Now unstaged scope on fully staged file returns CLEAN + helpful scopeNote
        diff_unstaged_done = mod.compute_file_diff(str(repo), "src/app.ts", scope="unstaged")
        assert diff_unstaged_done["gitKind"] == "CLEAN"
        assert diff_unstaged_done["rows"] == []
        assert "already staged" in (diff_unstaged_done.get("scopeNote") or "")

        # Multi-conversation isolation: even identical title & repo must get distinct reviewKeys
        res_a = asyncio.run(
            mod.open_review_guide(
                title="Same Title Review",
                repos=[{"id": "demo", "name": "demo", "path": str(repo)}],
                chapters=[{"id": "c1", "title": "A", "files": [{"repo": "demo", "path": "src/app.ts"}]}],
                conversation_id="conv-a",
            )
        )
        key_a = (res_a.structured_content or {})["reviewKey"]

        res_b = asyncio.run(
            mod.open_review_guide(
                title="Same Title Review",
                repos=[{"id": "demo", "name": "demo", "path": str(repo)}],
                chapters=[{"id": "c1", "title": "B", "files": [{"repo": "demo", "path": "src/new.ts"}]}],
                conversation_id="conv-b",
            )
        )
        key_b = (res_b.structured_content or {})["reviewKey"]
        assert key_a != key_b

        # Opening empty entrypoint in a fresh conversation (no matching conv_id) returns launcher, NOT conv B
        res_empty = asyncio.run(mod.open_review_guide())
        sc_empty = res_empty.structured_content or {}
        assert sc_empty.get("empty") is True
        recent_keys = [r["reviewKey"] for r in sc_empty.get("recentReviews", [])]
        assert key_a in recent_keys and key_b in recent_keys

        # Refreshing review A after B was opened MUST still refresh A (not clobbered by B)
        ref_a = mod.refresh_review(key_a)
        assert (ref_a.structured_content or {})["chapters"][0]["title"] == "A"

        # Deleting review B removes it cleanly
        del_b = mod.delete_saved_review(key_b)
        remaining = [r["reviewKey"] for r in (del_b.structured_content or {}).get("recentReviews", [])]
        assert key_b not in remaining and key_a in remaining

        # Raw repo diff opens uncommitted changes directly
        raw_res = mod.open_raw_repo_diff(str(repo))
        assert (raw_res.structured_content or {})["totals"]["files"] == 3

        # Persistent settings round-trip across rebuilds
        assert (raw_res.structured_content or {})["settings"]["syncDoneWithStage"] is False
        s_res = mod.save_settings({"syncDoneWithStage": True})
        assert (s_res.structured_content or {})["settings"]["syncDoneWithStage"] is True
        raw_res2 = mod.open_raw_repo_diff(str(repo))
        assert (raw_res2.structured_content or {})["settings"]["syncDoneWithStage"] is True

        # Duplicate files across chapters must be deduplicated, merge notes, and upgrade role to core
        dup_payload = mod._build_review_payload(
            title="Dedup Test",
            summary="",
            repos_in=[{"id": "demo", "name": "demo", "path": str(repo)}],
            chapters_in=[
                {
                    "id": "ch1",
                    "title": "1. Wiring",
                    "files": [
                        {
                            "repo": "demo",
                            "path": "src/app.ts",
                            "role": "plumbing",
                            "note": "First note",
                            "hints": [
                                {"line": 1, "kind": "focus", "match": "const a", "text": "Check initial value"},
                                {"line": 0, "kind": "focus", "text": "Invalid line ignored"},
                            ],
                        },
                    ],
                },
                {
                    "id": "ch2",
                    "title": "2. Core Logic",
                    "files": [
                        {
                            "repo": "demo",
                            "path": "src/app.ts",
                            "role": "core",
                            "note": "Second note",
                            "hints": [
                                {"line": 3, "endLine": 3, "kind": "boilerplate", "text": "Boilerplate export"},
                            ],
                        },
                        {"repo": "demo", "path": "src/new.ts", "role": "core", "note": "Helper"},
                    ],
                },
            ],
            include_unlisted=False,
        )
        assert dup_payload["totals"]["files"] == 2
        app_entry = next(f for f in dup_payload["files"] if f["path"] == "src/app.ts")
        assert app_entry["role"] == "core"
        assert "First note" in app_entry["note"] and "[2. Core Logic] Second note" in app_entry["note"]
        assert len(app_entry["hints"]) == 2
        assert app_entry["hints"][0]["kind"] == "focus" and app_entry["hints"][0]["match"] == "const a"
        assert app_entry["hints"][1]["kind"] == "skip" and "endLine" not in app_entry["hints"][1]

        # Incremental patch_review_guide via open_review_guide(patch=...) updates touched files,
        # unmarks only modified files, and preserves Done checkmarks on untouched files
        init_res = asyncio.run(
            mod.open_review_guide(
                title="Patchable Review",
                summary="Initial",
                repos=[{"id": "demo", "name": "demo", "path": str(repo)}],
                chapters=[
                    {
                        "id": "ch1",
                        "title": "1. Core",
                        "goal": "Initial goal",
                        "files": [
                            {"repo": "demo", "path": "src/app.ts", "role": "core", "note": "Old note"},
                            {"repo": "demo", "path": "src/new.ts", "role": "core", "note": "Untouched"},
                        ],
                    }
                ],
                include_unlisted=False,
                conversation_id="conv-patch",
            )
        )
        p_key = (init_res.structured_content or {})["reviewKey"]
        mod.set_file_reviewed(p_key, "demo::src/app.ts", True)
        mod.set_file_reviewed(p_key, "demo::src/new.ts", True)

        patched_res = asyncio.run(
            mod.open_review_guide(
                conversation_id="conv-patch",
                summary="After review fix",
                patch={
                    "updateChapters": [{"id": "ch1", "beforeAfter": "Updated behavior"}],
                    "upsertFiles": [
                        {
                            "chapterId": "ch1",
                            "repo": "demo",
                            "path": "src/app.ts",
                            "note": "Fixed edge case",
                            "hints": [{"line": 1, "kind": "focus", "text": "Verify fix"}],
                        },
                        {
                            "chapterId": "ch1",
                            "repo": "demo",
                            "path": "extra.txt",
                            "role": "plumbing",
                            "note": "Added during fix",
                        },
                    ],
                },
            )
        )
        psc = patched_res.structured_content or {}
        assert psc["reviewKey"] == p_key
        assert psc["revision"] == 2
        st_res = mod.get_review_state(p_key, conversation_id="conv-patch")
        st_sc = st_res.structured_content or {}
        assert st_sc["latestReviewKey"] == p_key
        assert st_sc["latestRevision"] == 2
        assert isinstance(st_sc.get("stageByRepo"), dict)
        assert "demo" in st_sc["stageByRepo"]
        fp_before = st_sc.get("treeFingerprint")
        assert isinstance(fp_before, str) and len(fp_before) == 16
        # Staging a file must NOT change treeFingerprint (prevents false "Files changed on disk" toasts)
        _git(repo, "add", "src/app.ts")
        st_staged = mod.get_review_state(p_key, conversation_id="conv-patch")
        assert (st_staged.structured_content or {}).get("treeFingerprint") == fp_before
        (repo / "src" / "app.ts").write_text("export const v = 999;\n", encoding="utf-8")
        st_res2 = mod.get_review_state(p_key, conversation_id="conv-patch")
        fp_after = (st_res2.structured_content or {}).get("treeFingerprint")
        assert fp_after != fp_before

        # appendHints adds an inline Q&A explanation without unmarking reviewed files
        qa_res = asyncio.run(
            mod.open_review_guide(
                conversation_id="conv-patch",
                patch={
                    "appendHints": [
                        {
                            "repo": "demo",
                            "path": "src/new.ts",
                            "line": 1,
                            "kind": "qa",
                            "question": "Why this helper?",
                            "text": "Keeps state pure and testable.",
                        }
                    ],
                    "unmarkReviewed": False,
                },
            )
        )
        qsc = qa_res.structured_content or {}
        assert "demo::src/new.ts" in qsc["reviewedKeys"]
        qa_file = next(f for f in qsc["files"] if f["path"] == "src/new.ts")
        assert any(h["kind"] == "qa" and h.get("question") == "Why this helper?" for h in qa_file["hints"])
        assert psc["summary"] == "After review fix"
        assert psc["totals"]["files"] == 3
        assert psc["chapters"][0]["beforeAfter"] == "Updated behavior"
        assert "demo::src/new.ts" in psc["reviewedKeys"]
        assert "demo::src/app.ts" not in psc["reviewedKeys"]
        patched_app = next(f for f in psc["files"] if f["path"] == "src/app.ts")
        assert patched_app["note"] == "Fixed edge case" and len(patched_app["hints"]) == 1

        # replace_existing=True removes the previous conversation review when starting fresh
        fresh_res = asyncio.run(
            mod.open_review_guide(
                title="Fresh Rebuilt Review",
                repos=[{"id": "demo", "name": "demo", "path": str(repo)}],
                chapters=[{"id": "ch1", "title": "1. Fresh", "files": [{"repo": "demo", "path": "src/app.ts"}]}],
                include_unlisted=False,
                conversation_id="conv-patch",
                replace_existing=True,
            )
        )
        fsc = fresh_res.structured_content or {}
        assert fsc["reviewKey"] != p_key
        assert p_key not in [r["reviewKey"] for r in fsc["recentReviews"]]

        # Refreshing after a new git commit must keep the SAME reviewKey (no duplicate history entries)
        fresh_key = fsc["reviewKey"]
        mod.set_file_reviewed(fresh_key, "demo::src/app.ts", True)
        (repo / "extra.txt").write_text("committed change\n", encoding="utf-8")
        _git(repo, "add", "extra.txt")
        _git(repo, "commit", "-m", "advance HEAD")
        ref_after_commit = mod.refresh_review(fresh_key)
        rsc = ref_after_commit.structured_content or {}
        assert rsc["reviewKey"] == fresh_key
        assert "demo::src/app.ts" in rsc["reviewedKeys"]
        # Creating a distinct explicit-subset review in the SAME conversation keeps both (replace_existing=False)
        subset_res = asyncio.run(
            mod.open_review_guide(
                title="Explicit Subset Review",
                repos=[{"id": "demo", "name": "demo", "path": str(repo)}],
                chapters=[{"id": "ch1", "title": "1. Subset", "files": [{"repo": "demo", "path": "src/new.ts"}]}],
                include_unlisted=False,
                conversation_id="conv-patch",
                conversation_name="Auth Cleanup Chat",
                project_name="Demo Project",
            )
        )
        ssc = subset_res.structured_content or {}
        subset_key = ssc["reviewKey"]
        recent_after_subset = [r["reviewKey"] for r in ssc["recentReviews"]]
        assert fresh_key in recent_after_subset and subset_key in recent_after_subset
        launcher_res = asyncio.run(mod.get_launcher_data())
        lsc = launcher_res.structured_content or {}
        subset_summary = next(r for r in lsc["recentReviews"] if r["reviewKey"] == subset_key)
        assert subset_summary["projectName"] == "Demo Project"
        assert subset_summary["conversationName"] == "Auth Cleanup Chat"

        # Delete + Undo restore preserves review record and conversation mapping
        del_res = mod.delete_saved_review(subset_key)
        dsc = del_res.structured_content or {}
        assert dsc["canUndo"] is True
        assert dsc["deletedTitle"] == "Explicit Subset Review"
        assert subset_key not in [r["reviewKey"] for r in dsc["recentReviews"]]

        undo_res = mod.restore_saved_review(subset_key)
        usc = undo_res.structured_content or {}
        assert usc["restored"] is True
        restored_summary = next(r for r in usc["recentReviews"] if r["reviewKey"] == subset_key)
        assert restored_summary["conversationName"] == "Auth Cleanup Chat"
        assert restored_summary["projectName"] == "Demo Project"
        store_after_undo = mod._load_reviews_store()
        assert store_after_undo["byConversation"].get("conv-patch") == subset_key

        # Host conversation context is surfaced alongside review owner conversationId
        class _FakeReqCtx:
            meta = {"conversationId": "conv-other-active"}

        class _FakeCtx:
            request_context = _FakeReqCtx()

        opened_other = mod.open_saved_review(subset_key, ctx=_FakeCtx())
        oosc = opened_other.structured_content or {}
        assert oosc.get("conversationId") == "conv-patch"
        assert oosc.get("hostConversationId") == "conv-other-active"
        assert oosc.get("conversationName") == "Auth Cleanup Chat"

        polled_other = mod.get_review_state(subset_key, conversation_id="conv-patch", ctx=_FakeCtx())
        posc = polled_other.structured_content or {}
        assert posc.get("hostConversationId") == "conv-other-active"


def test_file_uri_to_path() -> None:
    assert mod._file_uri_to_path("file:///Users/alice/my%20repo") == "/Users/alice/my repo"
    assert mod._file_uri_to_path("file://localhost/Users/alice/repo") == "/Users/alice/repo"
    assert mod._file_uri_to_path("file:///C:/Users/Alice/repo") == "C:/Users/Alice/repo"
    assert mod._file_uri_to_path("file:///c%3A/Users/Alice/my%20repo") == "c:/Users/Alice/my repo"
    assert mod._file_uri_to_path("file://fileserver/share/repo") == "//fileserver/share/repo"


def test_normalize_hints_actions() -> None:
    hints = mod._normalize_hints(
        [
            {
                "line": 12,
                "kind": "qa",
                "question": "Should we drop the limit?",
                "text": "Yes, removing it is safe here.",
                "actions": [
                    {"label": "Remove limit", "prompt": "Please remove MAX_LEN check."},
                    {"label": "", "prompt": "ignored"},
                    {"label": "Keep limit", "prompt": "Keep it as-is."},
                    {"label": "Third option", "prompt": "Should be capped at 2."},
                ],
            }
        ]
    )
    assert len(hints) == 1
    assert hints[0]["actions"] == [
        {"label": "Remove limit", "prompt": "Please remove MAX_LEN check."},
        {"label": "Keep limit", "prompt": "Keep it as-is."},
    ]


def test_security_and_git_edge_cases() -> None:
    # Loopback address validation for CSRF-authenticated local HTTP calls
    assert mod._validate_loopback_address("127.0.0.1:4242") == "127.0.0.1:4242"
    assert mod._validate_loopback_address("localhost:8080") == "localhost:8080"
    assert mod._validate_loopback_address("[::1]:9000") == "[::1]:9000"
    assert mod._validate_loopback_address("evil.example:4242") is None
    assert mod._validate_loopback_address("127.0.0.1@evil.example:4242") is None
    assert mod._validate_loopback_address("127.0.0.1:4242/foo") is None
    assert mod._validate_loopback_address("localhost") is None

    # Strict line splitting preserves Unicode line separators inside diff lines
    diff_u2028 = "@@ -1,1 +1,1 @@\n-old\u2028line\r\n+new\u2028line\r\n"
    rows, trunc = mod.parse_unified_diff(diff_u2028)
    assert not trunc
    assert rows == [["d", 1, None, "old\u2028line"], ["a", None, 1, "new\u2028line"]]

    # Binary header detection works even after long headers (>400 chars)
    long_path = "a/" + ("very_long_dir_name/" * 25) + "image.png"
    long_bin_diff = f"diff --git {long_path} b/{long_path[2:]}\nindex 111..222 100644\nBinary files {long_path} and b/{long_path[2:]} differ\n"
    assert mod._is_binary_diff_header(long_bin_diff) is True

    with tempfile.TemporaryDirectory() as tmp:
        tmp_path = Path(tmp)
        # Corrupt JSON backup + atomic save
        bad_json = tmp_path / "state.json"
        bad_json.write_text("{corrupt", encoding="utf-8")
        loaded = mod._load_json(bad_json, {"reviewed": {}})
        assert loaded == {"reviewed": {}}
        assert bad_json.with_suffix(".json.corrupt").is_file()
        mod._save_json(bad_json, {"reviewed": {"k": ["f"]}})
        assert mod._load_json(bad_json, {}) == {"reviewed": {"k": ["f"]}}

        # Unborn repo (0 commits) + filename with spaces & " -> " + untracked symlink escape
        unborn = tmp_path / "unborn"
        unborn.mkdir()
        _git(unborn, "init")
        _git(unborn, "config", "user.email", "test@example.com")
        _git(unborn, "config", "user.name", "Test")
        weird_name = "a -> b file.txt"
        (unborn / weird_name).write_text("hello\nworld\n", encoding="utf-8")
        _git(unborn, "add", weird_name)
        status_map = mod._get_repo_status_map(unborn, "HEAD")
        assert weird_name in status_map
        assert status_map[weird_name]["added"] == 2
        diff_head = mod.compute_file_diff(str(unborn), weird_name, base_ref="HEAD", scope="head")
        assert diff_head["added"] == 2
        diff_staged = mod.compute_file_diff(str(unborn), weird_name, base_ref="HEAD", scope="staged")
        assert diff_staged["added"] == 2

        # Untracked symlink pointing outside repo is ignored safely (not read)
        secret = tmp_path / "outside_secret.txt"
        secret.write_text("TOP_SECRET\n", encoding="utf-8")
        link = unborn / "escape_link.txt"
        link.symlink_to(secret)
        status_with_link = mod._get_repo_status_map(unborn, "HEAD")
        assert status_with_link["escape_link.txt"]["added"] == 0
        rows_link, is_bin_link, _ = mod._read_disk_as_rows(link, "a")
        assert rows_link == [] and is_bin_link is False

        # Onboarding settings persistence (separate desktop & mobile seen tracks)
        prev_data_dir = mod.DATA_DIR
        try:
            mod.DATA_DIR = tmp_path / "onboarding_data"
            saved_onb = mod.save_settings(
                {
                    "onboardingEnabled": True,
                    "onboardingSeenDesktop": ["desktop_sidebar", "desktop_sidebar", "desktop_intro"],
                    "onboardingSeenMobile": ["mobile_tree"],
                }
            )
            onb_sc = (saved_onb.structured_content or {}).get("settings") or {}
            assert onb_sc["onboardingEnabled"] is True
            assert onb_sc["onboardingSeenDesktop"] == ["desktop_sidebar", "desktop_intro"]
            assert onb_sc["onboardingSeenMobile"] == ["mobile_tree"]
        finally:
            mod.DATA_DIR = prev_data_dir

        # Per-file fingerprints detect same-length content edits without false positives on staging or unrelated commits
        fp_repo = tmp_path / "fp_repo"
        fp_repo.mkdir()
        _git(fp_repo, "init")
        _git(fp_repo, "config", "user.email", "test@example.com")
        _git(fp_repo, "config", "user.name", "Test")
        (fp_repo / "a.txt").write_text("alpha\n", encoding="utf-8")
        (fp_repo / "b.txt").write_text("bravo\n", encoding="utf-8")
        _git(fp_repo, "add", ".")
        _git(fp_repo, "commit", "-m", "init")
        (fp_repo / "a.txt").write_text("alpxa\n", encoding="utf-8")
        (fp_repo / "b.txt").write_text("brxvo\n", encoding="utf-8")
        repo_spec = [{"id": "r", "path": str(fp_repo), "baseRef": "HEAD"}]
        _, _, fps1 = mod._compute_repos_fingerprint(repo_spec)

        # Staging a.txt must NOT change its fingerprint
        _git(fp_repo, "add", "a.txt")
        _, _, fps_staged = mod._compute_repos_fingerprint(repo_spec)
        assert fps_staged["r::a.txt"] == fps1["r::a.txt"]

        # Committing b.txt (changes HEAD) must NOT change a.txt's fingerprint
        _git(fp_repo, "reset", "-q", "HEAD", "--", "a.txt")
        _git(fp_repo, "add", "b.txt")
        _git(fp_repo, "commit", "-m", "commit b only")
        _, _, fps_after_commit = mod._compute_repos_fingerprint(repo_spec)
        assert fps_after_commit["r::a.txt"] == fps1["r::a.txt"]

        # Same-length 1-char edit to a.txt MUST change a.txt's fingerprint
        (fp_repo / "a.txt").write_text("alpza\n", encoding="utf-8")
        _, _, fps_edited = mod._compute_repos_fingerprint(repo_spec)
        assert fps_edited["r::a.txt"] != fps1["r::a.txt"]


if __name__ == "__main__":
    test_parse_unified_diff()
    test_file_uri_to_path()
    test_normalize_hints_actions()
    test_security_and_git_edge_cases()
    test_end_to_end_git_repo_and_security()
    print("ALL SERVER TESTS PASSED")
