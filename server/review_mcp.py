#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.11"
# dependencies = [
#   "fastmcp>=2.0.0",
# ]
# ///
"""Global Antigravity MCP App server for interactive Code Review Guides & live Git Diffs."""

from __future__ import annotations

import argparse
import copy
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import threading
from typing import Any
from urllib.parse import unquote, urlparse
import urllib.request

from fastmcp import Context, FastMCP
from mcp.types import CallToolResult, TextContent

APP_URI = "ui://code-review-viewer/app.html"
MAX_FILE_BYTES = 512 * 1024
MAX_FILE_LINES = 6000
GIT_TIMEOUT_SEC = 15

DATA_DIR = Path(
    os.environ.get("CODE_REVIEW_VIEWER_DATA_DIR", "~/.gemini/data/code-review-viewer")
).expanduser()
HTML_PATH = Path(
    os.environ.get("CODE_REVIEW_VIEWER_HTML", str(Path(__file__).parent / "index.html"))
)

mcp = FastMCP("code-review-viewer")


def _now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _state_file() -> Path:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    return DATA_DIR / "state.json"


def _last_review_file() -> Path:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    return DATA_DIR / "last_review.json"


def _reviews_store_file() -> Path:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    return DATA_DIR / "reviews.json"


MAX_SAVED_REVIEWS = 25
MAX_UNDO_DELETED_REVIEWS = 10
MAX_CONV_NAME_CACHE = 256
_DELETED_REVIEWS: dict[str, dict[str, Any]] = {}
_CONVERSATION_NAME_CACHE: dict[str, str] = {}
_JSON_WRITE_LOCK = threading.RLock()


class _NoRedirectHandler(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req: Any, fp: Any, code: int, msg: str, headers: Any, newurl: str) -> None:
        return None


_LOCAL_HTTP_OPENER = urllib.request.build_opener(
    urllib.request.ProxyHandler({}),
    _NoRedirectHandler(),
)


def _validate_loopback_address(addr: str) -> str | None:
    clean = addr.strip()
    if not clean or "/" in clean or "@" in clean or "?" in clean or "#" in clean:
        return None
    parsed = urlparse(f"http://{clean}")
    host = (parsed.hostname or "").lower()
    if host not in ("127.0.0.1", "localhost", "::1"):
        return None
    if parsed.port is None:
        return None
    return clean


def _fetch_local_conversation(conversation_id: str | None, timeout: float = 0.8) -> dict[str, Any] | None:
    cid = (conversation_id or "").strip()
    if not cid:
        return None
    addr = _validate_loopback_address(os.environ.get("ANTIGRAVITY_LS_ADDRESS", ""))
    csrf = os.environ.get("ANTIGRAVITY_CSRF_TOKEN", "").strip()
    if not addr or not csrf:
        return None
    try:
        req = urllib.request.Request(
            f"http://{addr}/product.v1.ConversationService/GetConversation",
            data=json.dumps({"conversationId": cid}).encode("utf-8"),
            headers={
                "Content-Type": "application/json",
                "Connect-Protocol-Version": "1",
                "x-antigravity-csrf-token": csrf,
            },
            method="POST",
        )
        with _LOCAL_HTTP_OPENER.open(req, timeout=timeout) as resp:
            data = json.loads(resp.read().decode("utf-8", errors="replace"))
        if isinstance(data, dict):
            return data
    except Exception:
        pass
    return None


def _get_conversation_run_state(conversation_id: str | None) -> str:
    """Best-effort lookup of Antigravity ConversationService state.runState (empty string if unavailable)."""
    data = _fetch_local_conversation(conversation_id, timeout=0.8)
    if isinstance(data, dict):
        st = data.get("state") if isinstance(data.get("state"), dict) else {}
        return str(st.get("runState") or "").strip()
    return ""


def _resolve_conversation_name(conversation_id: str | None) -> str:
    """Resolve a human-readable conversation title via local Antigravity ConversationService."""
    cid = (conversation_id or "").strip()
    if not cid:
        return ""
    if cid in _CONVERSATION_NAME_CACHE:
        return _CONVERSATION_NAME_CACHE[cid]
    data = _fetch_local_conversation(cid, timeout=1.0)
    if isinstance(data, dict):
        ann = data.get("annotations") if isinstance(data.get("annotations"), dict) else {}
        title = str(ann.get("title") or "").strip()
        if not title:
            st = data.get("state") if isinstance(data.get("state"), dict) else {}
            raw_summary = str(st.get("summary") or "").strip()
            lines = raw_summary.splitlines()
            summary = lines[0].strip() if lines else ""
            title = (summary[:69].rstrip() + "…") if len(summary) > 72 else summary
        if title:
            if len(_CONVERSATION_NAME_CACHE) >= MAX_CONV_NAME_CACHE:
                _CONVERSATION_NAME_CACHE.clear()
            _CONVERSATION_NAME_CACHE[cid] = title
            return title
    return ""


def _load_reviews_store() -> dict[str, Any]:
    store = _load_json(_reviews_store_file(), {"reviews": {}, "byConversation": {}})
    reviews = store.setdefault("reviews", {})
    by_conv = store.setdefault("byConversation", {})
    dirty = False
    if not reviews:
        legacy = _load_json(_last_review_file(), {})
        if isinstance(legacy, dict) and legacy.get("reviewKey") and isinstance(legacy.get("rawInput"), dict):
            key = str(legacy["reviewKey"])
            reviews[key] = _make_saved_review_record(legacy, conversation_id=None)
            dirty = True

    if len(reviews) > 1:
        ordered = sorted(
            reviews.items(),
            key=lambda kv: str(kv[1].get("updatedAt", "")),
            reverse=True,
        )
        seen_sigs: set[tuple[Any, ...]] = set()
        deduped: dict[str, Any] = {}
        for rk, rec in ordered:
            repo_sig = tuple(
                sorted(
                    (str(r.get("path", "")), str(r.get("baseRef", "HEAD")))
                    for r in (rec.get("repos") or [])
                )
            )
            sig = (str(rec.get("conversationId") or ""), str(rec.get("title") or ""), repo_sig)
            if sig in seen_sigs:
                dirty = True
                continue
            seen_sigs.add(sig)
            deduped[rk] = rec
        if dirty:
            store["reviews"] = deduped
            store["byConversation"] = {
                c: rk for c, rk in by_conv.items() if rk in deduped
            }

    if dirty:
        _save_json(_reviews_store_file(), store)
    return store


def _infer_project_name(repos: list[dict[str, Any]], explicit: str | None = None) -> str:
    clean = (explicit or "").strip()
    if clean:
        return clean
    valid = [r for r in (repos or []) if isinstance(r, dict)]
    if not valid:
        return "Workspace"
    if len(valid) == 1:
        return str(valid[0].get("name") or Path(str(valid[0].get("path") or "")).name or "Workspace")
    parents = {
        Path(str(r.get("path") or "")).parent.name
        for r in valid
        if str(r.get("path") or "").strip()
    }
    if len(parents) == 1:
        only_parent = next(iter(parents))
        if only_parent:
            return only_parent
    return str(valid[0].get("name") or "Workspace")


def _make_saved_review_record(
    payload: dict[str, Any],
    conversation_id: str | None,
    project_name: str | None = None,
    conversation_name: str | None = None,
    revision: int = 1,
) -> dict[str, Any]:
    repos_out = [
        {
            "id": r.get("id", ""),
            "name": r.get("name", ""),
            "path": r.get("path", ""),
            "branch": r.get("branch", ""),
            "head": r.get("head", ""),
            "baseRef": r.get("baseRef", "HEAD"),
        }
        for r in (payload.get("repos") or [])
    ]
    resolved_project = _infer_project_name(
        repos_out,
        explicit=project_name or payload.get("projectName"),
    )
    resolved_conv_name = (
        _resolve_conversation_name(conversation_id)
        or conversation_name
        or payload.get("conversationName")
        or ""
    ).strip()
    return {
        "reviewKey": payload["reviewKey"],
        "title": payload.get("title", "Code Review"),
        "summary": payload.get("summary", ""),
        "projectName": resolved_project,
        "conversationName": resolved_conv_name,
        "revision": max(1, int(revision or 1)),
        "updatedAt": payload.get("updatedAt") or _now_iso(),
        "conversationId": conversation_id,
        "repos": repos_out,
        "totals": payload.get("totals") or {"files": 0, "core": 0, "added": 0, "deleted": 0},
        "rawInput": payload.get("rawInput") or {},
    }


def _save_review_record(
    payload: dict[str, Any],
    conversation_id: str | None = None,
    project_name: str | None = None,
    conversation_name: str | None = None,
    bump_revision: bool = True,
) -> int:
    store = _load_reviews_store()
    reviews: dict[str, Any] = store.setdefault("reviews", {})
    by_conv: dict[str, str] = store.setdefault("byConversation", {})
    key = str(payload["reviewKey"])
    existing = reviews.get(key, {}) if isinstance(reviews.get(key), dict) else {}
    resolved_conv = conversation_id or existing.get("conversationId")
    resolved_project = project_name or payload.get("projectName") or existing.get("projectName")
    resolved_conv_name = (
        conversation_name or payload.get("conversationName") or existing.get("conversationName")
    )
    prev_rev = int(existing.get("revision") or 0)
    next_rev = (prev_rev + 1) if bump_revision else max(1, prev_rev)
    payload["revision"] = next_rev
    reviews[key] = _make_saved_review_record(
        payload,
        conversation_id=resolved_conv,
        project_name=resolved_project,
        conversation_name=resolved_conv_name,
        revision=next_rev,
    )
    if resolved_conv:
        by_conv[resolved_conv] = key

    if len(reviews) > MAX_SAVED_REVIEWS:
        ordered = sorted(reviews.items(), key=lambda kv: str(kv[1].get("updatedAt", "")), reverse=True)
        keep_keys = {k for k, _ in ordered[:MAX_SAVED_REVIEWS]}
        store["reviews"] = {k: v for k, v in reviews.items() if k in keep_keys}
        store["byConversation"] = {c: rk for c, rk in by_conv.items() if rk in keep_keys}

    _save_json(_reviews_store_file(), store)
    return next_rev


def _list_recent_reviews() -> list[dict[str, Any]]:
    store = _load_reviews_store()
    reviews: dict[str, Any] = store.get("reviews", {})
    ordered = sorted(reviews.values(), key=lambda r: str(r.get("updatedAt", "")), reverse=True)
    dirty = False
    out: list[dict[str, Any]] = []
    for r in ordered:
        conv_name = str(r.get("conversationName") or "").strip()
        if r.get("conversationId"):
            resolved = _resolve_conversation_name(str(r.get("conversationId")))
            if resolved and resolved != conv_name:
                r["conversationName"] = resolved
                conv_name = resolved
                dirty = True
                dirty = True
        out.append(
            {
                "reviewKey": r.get("reviewKey", ""),
                "title": r.get("title", "Code Review"),
                "summary": r.get("summary", ""),
                "projectName": _infer_project_name(r.get("repos", []), explicit=r.get("projectName")),
                "conversationName": conv_name,
                "updatedAt": r.get("updatedAt", ""),
                "repos": r.get("repos", []),
                "totals": r.get("totals", {"files": 0, "core": 0, "added": 0, "deleted": 0}),
            }
        )
    if dirty:
        _save_json(_reviews_store_file(), store)
    return out


def _extract_conversation_id(ctx: Context | None, explicit_id: str | None = None) -> str | None:
    if explicit_id and explicit_id.strip():
        return explicit_id.strip()
    if ctx is None:
        return None
    try:
        req_ctx = getattr(ctx, "request_context", None)
        meta = getattr(req_ctx, "meta", None) if req_ctx else None
        if meta is None:
            return None
        meta_dict = meta.model_dump() if hasattr(meta, "model_dump") else (meta if isinstance(meta, dict) else vars(meta))
        for k in ("conversationId", "conversation_id", "com.google.antigravity/conversationId", "threadId"):
            val = meta_dict.get(k)
            if isinstance(val, str) and val.strip():
                return val.strip()
    except Exception:
        pass
    return None


def _host_context_fields(
    ctx: Context | None,
    detected_repos: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    out: dict[str, Any] = {}
    host_conv_id = _extract_conversation_id(ctx)
    if host_conv_id:
        out["hostConversationId"] = host_conv_id
        host_conv_name = _resolve_conversation_name(host_conv_id)
        if host_conv_name:
            out["hostConversationName"] = host_conv_name
    roots = [
        str(r.get("path") or r.get("root") or "").strip()
        for r in (detected_repos or [])
        if isinstance(r, dict) and (r.get("path") or r.get("root"))
    ]
    if roots:
        out["hostWorkspaceRoots"] = roots
    return out


def _file_uri_to_path(uri: str) -> str:
    parsed = urlparse(uri)
    path = unquote(parsed.path)
    if parsed.netloc and parsed.netloc.lower() != "localhost":
        return f"//{parsed.netloc}{path}"
    if re.match(r"^/[A-Za-z]:/", path):
        return path[1:]
    return path


async def _detect_workspace_project_name(ctx: Context | None) -> str:
    """Resolve the active Antigravity workspace/project name from MCP client roots."""
    if ctx is None:
        return ""
    try:
        session = getattr(ctx, "session", None)
        if session and hasattr(session, "list_roots"):
            roots_res = await session.list_roots()
            for root in getattr(roots_res, "roots", []) or []:
                name = str(getattr(root, "name", "") or "").strip()
                if name and not name.startswith("file://"):
                    return name
                uri = str(getattr(root, "uri", "") or "").strip()
                if uri.startswith("file://"):
                    folder = Path(_file_uri_to_path(uri)).name.strip()
                    if folder:
                        return folder
    except Exception:
        pass
    return ""


async def _detect_workspace_repos(ctx: Context | None) -> list[dict[str, Any]]:
    """Best-effort discovery of git repositories from MCP client roots (if supported by host)."""
    roots_paths: list[str] = []
    if ctx is not None:
        try:
            session = getattr(ctx, "session", None)
            if session and hasattr(session, "list_roots"):
                roots_res = await session.list_roots()
                for root in getattr(roots_res, "roots", []) or []:
                    uri = str(getattr(root, "uri", "") or "")
                    if uri.startswith("file://"):
                        roots_paths.append(_file_uri_to_path(uri))
        except Exception:
            pass

    seen: set[str] = set()
    detected: list[dict[str, Any]] = []
    for raw in roots_paths:
        try:
            repo_root = _resolve_repo_root(raw)
        except Exception:
            continue
        key = str(repo_root)
        if key in seen:
            continue
        seen.add(key)
        porcelain = _get_porcelain_stage_map(repo_root)
        detected.append(
            {
                "name": repo_root.name,
                "path": key,
                "branch": _git_branch_name(repo_root),
                "head": _git_head_short(repo_root),
                "dirtyCount": len(porcelain),
            }
        )
    return detected


def _load_json(path: Path, default: dict[str, Any]) -> dict[str, Any]:
    with _JSON_WRITE_LOCK:
        if path.is_file():
            try:
                data = json.loads(path.read_text(encoding="utf-8"))
                if isinstance(data, dict):
                    return data
            except Exception as exc:
                try:
                    backup = path.with_suffix(f"{path.suffix}.corrupt")
                    shutil.copy2(path, backup)
                except Exception:
                    pass
                print(f"[code-review-viewer] Failed to parse {path}: {exc}", file=sys.stderr)
        return copy.deepcopy(default)


def _save_json(path: Path, data: dict[str, Any]) -> None:
    payload_text = json.dumps(data, ensure_ascii=False, indent=2)
    with _JSON_WRITE_LOCK:
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp_path: Path | None = None
        try:
            with tempfile.NamedTemporaryFile(
                mode="w",
                encoding="utf-8",
                dir=str(path.parent),
                prefix=f".{path.name}.",
                suffix=".tmp",
                delete=False,
            ) as fh:
                tmp_path = Path(fh.name)
                fh.write(payload_text)
                fh.flush()
                os.fsync(fh.fileno())
            os.replace(tmp_path, path)
            tmp_path = None
        finally:
            if tmp_path is not None:
                try:
                    tmp_path.unlink(missing_ok=True)
                except OSError:
                    pass


def _run_git(repo_path: Path, args: list[str]) -> tuple[int, str, str]:
    env = {
        **os.environ,
        "GIT_OPTIONAL_LOCKS": "0",
        "GIT_TERMINAL_PROMPT": "0",
    }
    try:
        proc = subprocess.run(
            ["git", "-c", "core.fsmonitor=false", "-c", "color.ui=false", "-C", str(repo_path), *args],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=GIT_TIMEOUT_SEC,
            env=env,
        )
        return proc.returncode, proc.stdout, proc.stderr
    except subprocess.TimeoutExpired:
        return 124, "", f"git timed out after {GIT_TIMEOUT_SEC}s"
    except OSError as exc:
        return 127, "", str(exc)


def _effective_base_ref(repo_root: Path, base_ref: str) -> str:
    clean = _validate_base_ref(base_ref)
    if clean == "HEAD":
        rc, _, _ = _run_git(repo_root, ["rev-parse", "--verify", "HEAD"])
        if rc != 0:
            return EMPTY_TREE_HASH
    return clean


def _split_lines_strict(text: str) -> list[str]:
    if not text:
        return []
    lines = text.split("\n")
    if lines and lines[-1] == "":
        lines.pop()
    return [ln[:-1] if ln.endswith("\r") else ln for ln in lines]


def _read_bounded_bytes(target: Path, limit: int = MAX_FILE_BYTES) -> tuple[bytes, bool]:
    with target.open("rb") as fh:
        raw = fh.read(limit + 1)
    if len(raw) > limit:
        return raw[:limit], True
    return raw, False


def _is_binary_diff_header(diff_out: str) -> bool:
    for ln in _split_lines_strict(diff_out):
        if ln.startswith("@@ "):
            return False
        if ln.startswith("Binary files ") or ln == "GIT binary patch":
            return True
    return False


def _resolve_repo_root(raw_path: str) -> Path:
    p = Path(os.path.expanduser(raw_path)).resolve()
    if not p.is_dir():
        raise ValueError(f"Repository directory does not exist: {raw_path}")
    rc, out, err = _run_git(p, ["rev-parse", "--show-toplevel"])
    if rc != 0 or not out.strip():
        raise ValueError(f"Not a git repository: {raw_path} ({err.strip()})")
    return Path(out.strip()).resolve()


def _validate_base_ref(base_ref: str) -> str:
    clean = (base_ref or "HEAD").strip()
    if not clean or clean.startswith("-") or not re.fullmatch(r"[A-Za-z0-9._/@~^{}-]+", clean):
        raise ValueError(f"Invalid git ref: {base_ref!r}")
    return clean


def _safe_file_path(repo_root: Path, rel_path: str) -> tuple[str, Path]:
    clean = rel_path.strip().lstrip("/")
    if not clean or "\x00" in clean:
        raise ValueError("Invalid file path.")
    target = (repo_root / clean).resolve()
    try:
        rel_norm = target.relative_to(repo_root).as_posix()
    except ValueError as exc:
        raise ValueError(f"Path escapes repository root: {rel_path}") from exc
    return rel_norm, target


def _git_head_short(repo_root: Path) -> str:
    rc, out, _ = _run_git(repo_root, ["rev-parse", "--short", "HEAD"])
    return out.strip() if rc == 0 else "no-head"


def _git_branch_name(repo_root: Path) -> str:
    rc, out, _ = _run_git(repo_root, ["rev-parse", "--abbrev-ref", "HEAD"])
    return out.strip() if rc == 0 else "HEAD"


def _parse_stage_state(code: str) -> str:
    """Classify two-character `git status --porcelain=v1` XY code into stage state."""
    if len(code) < 2 or code == "??":
        return "unstaged"
    x, y = code[0], code[1]
    staged_codes = {"M", "A", "D", "R", "C"}
    if x in staged_codes and y == " ":
        return "staged"
    if x in staged_codes and y != " ":
        return "partial"
    return "unstaged"


def _get_porcelain_stage_map(repo_root: Path) -> dict[str, tuple[str, str]]:
    """Return map of rel_path -> (porcelain_XY_code, stageState) for working tree changes."""
    rc, out, _ = _run_git(repo_root, ["status", "--porcelain=v1", "-z", "-uall"])
    entries: dict[str, tuple[str, str]] = {}
    if rc != 0 or not out:
        return entries
    parts = out.split("\x00")
    idx = 0
    while idx < len(parts):
        entry = parts[idx]
        idx += 1
        if len(entry) < 4:
            continue
        code = entry[:2]
        rel = entry[3:]
        if code[0] in ("R", "C") or code[1] in ("R", "C"):
            # In -z porcelain v1, renames/copies are followed by the original path NUL record
            idx += 1
        if rel:
            entries[rel] = (code, _parse_stage_state(code))
    return entries


def _parse_numstat_z(out_ns: str) -> dict[str, tuple[int, int, bool]]:
    """Parse `git diff --numstat -z` output accurately, including renames and special characters."""
    result: dict[str, tuple[int, int, bool]] = {}
    if not out_ns:
        return result
    parts = out_ns.split("\x00")
    idx = 0
    while idx < len(parts):
        rec = parts[idx]
        idx += 1
        if not rec:
            continue
        tabs = rec.split("\t", 2)
        if len(tabs) < 3:
            continue
        a_raw, d_raw, path_raw = tabs
        is_bin = a_raw == "-" or d_raw == "-"
        try:
            a_val = 0 if is_bin else int(a_raw)
            d_val = 0 if is_bin else int(d_raw)
        except ValueError:
            a_val, d_val = 0, 0
        if path_raw == "":
            # Rename/copy in --numstat -z: empty path field followed by old_path\0new_path\0
            if idx + 1 < len(parts):
                new_path = parts[idx + 1]
                idx += 2
                if new_path:
                    result[new_path] = (a_val, d_val, is_bin)
        else:
            result[path_raw] = (a_val, d_val, is_bin)
    return result


def _compute_repos_fingerprint(
    repos: list[dict[str, Any]],
) -> tuple[str, dict[str, dict[str, str]], dict[str, str]]:
    """Compute a staging-independent fingerprint across repos, plus stageByRepo and per-file fingerprints."""
    hasher = hashlib.sha256()
    stage_by_repo: dict[str, dict[str, str]] = {}
    file_fps: dict[str, str] = {}
    for repo_info in sorted(repos, key=lambda r: str(r.get("id") or r.get("path") or "")):
        if not isinstance(repo_info, dict):
            continue
        rid = str(repo_info.get("id") or "").strip()
        rpath = str(repo_info.get("path") or "").strip()
        base_ref = _validate_base_ref(str(repo_info.get("baseRef") or "HEAD"))
        if not rid or not rpath:
            continue
        try:
            root = _resolve_repo_root(rpath)
            head = _git_head_short(root)
            eff_ref = _effective_base_ref(root, base_ref)
            porcelain = _get_porcelain_stage_map(root)
            stage_by_repo[rid] = {rel: st for rel, (_code, st) in porcelain.items()}
            rc_ns, out_ns, _ = _run_git(
                root, ["diff", "--no-ext-diff", "--no-textconv", eff_ref, "--numstat", "-z", "--"]
            )
            parsed_ns = _parse_numstat_z(out_ns) if rc_ns == 0 and out_ns else {}
            numstat_by_rel = {
                rel: ("-:-" if is_bin else f"{a}:{d}")
                for rel, (a, d, is_bin) in parsed_ns.items()
            }
            hasher.update(f"repo:{rid}:{head}:{base_ref}\n".encode("utf-8"))
            if rc_ns == 0 and out_ns:
                hasher.update(out_ns.encode("utf-8", errors="replace"))
            # Include sorted dirty file paths, byte sizes, and bounded content hashes
            # (staging- and mtime-independent; per-file fingerprints exclude HEAD so committing
            # another file never falsely marks untouched files as changed)
            all_rels = sorted(set(porcelain.keys()) | set(numstat_by_rel.keys()))
            for rel in all_rels:
                size = -1
                content_hash = ""
                try:
                    raw_target = root / rel
                    if not raw_target.is_symlink():
                        _, safe_target = _safe_file_path(root, rel)
                        if safe_target.is_file():
                            size = safe_target.stat().st_size
                            raw_bytes, _ = _read_bounded_bytes(safe_target, MAX_FILE_BYTES)
                            content_hash = hashlib.sha256(raw_bytes).hexdigest()[:16]
                except (OSError, ValueError):
                    pass
                ns = numstat_by_rel.get(rel, "")
                file_fps[f"{rid}::{rel}"] = f"{size}:{content_hash}:{ns}"
                hasher.update(f"f:{rel}:{size}:{content_hash}\n".encode("utf-8"))
        except Exception:
            continue
    return hasher.hexdigest()[:16], stage_by_repo, file_fps


def _get_repo_status_map(repo_root: Path, base_ref: str = "HEAD") -> dict[str, dict[str, Any]]:
    """Return map of rel_path -> {gitKind, stageState, added, deleted, isBinary}."""
    base_ref = _validate_base_ref(base_ref)
    eff_ref = _effective_base_ref(repo_root, base_ref)
    result: dict[str, dict[str, Any]] = {}
    porcelain = _get_porcelain_stage_map(repo_root)

    rc_ns, out_ns, _ = _run_git(
        repo_root, ["diff", "--no-ext-diff", "--no-textconv", eff_ref, "--numstat", "-z", "--"]
    )
    numstat = _parse_numstat_z(out_ns) if rc_ns == 0 and out_ns else {}

    if base_ref == "HEAD":
        for rel, (code, stage_state) in porcelain.items():
            if code == "??":
                is_bin = False
                added = 0
                raw_target = repo_root / rel
                if not raw_target.is_symlink():
                    try:
                        _, target = _safe_file_path(repo_root, rel)
                        if target.is_file():
                            raw, _ = _read_bounded_bytes(target, MAX_FILE_BYTES)
                            is_bin = b"\x00" in raw[:8192]
                            if not is_bin:
                                added = len(_split_lines_strict(raw.decode("utf-8", errors="replace")))
                    except (OSError, ValueError):
                        pass
                result[rel] = {
                    "gitKind": "NEW",
                    "stageState": stage_state,
                    "added": added,
                    "deleted": 0,
                    "isBinary": is_bin,
                }
            elif "D" in code:
                a_val, d_val, is_bin = numstat.get(rel, (0, 0, False))
                result[rel] = {
                    "gitKind": "DEL",
                    "stageState": stage_state,
                    "added": a_val,
                    "deleted": d_val,
                    "isBinary": is_bin,
                }
            else:
                a_val, d_val, is_bin = numstat.get(rel, (0, 0, False))
                git_kind = "NEW" if "A" in code else "MOD"
                result[rel] = {
                    "gitKind": git_kind,
                    "stageState": stage_state,
                    "added": a_val,
                    "deleted": d_val,
                    "isBinary": is_bin,
                }
    else:
        rc_ns2, out_ns2, _ = _run_git(
            repo_root, ["diff", "--no-ext-diff", "--no-textconv", eff_ref, "--name-status", "-z", "--"]
        )
        if rc_ns2 == 0 and out_ns2:
            tokens = out_ns2.split("\x00")
            idx = 0
            while idx < len(tokens):
                st_code = tokens[idx]
                idx += 1
                if not st_code or idx >= len(tokens):
                    continue
                if st_code.startswith(("R", "C")):
                    if idx + 1 >= len(tokens):
                        break
                    rel = tokens[idx + 1]
                    idx += 2
                else:
                    rel = tokens[idx]
                    idx += 1
                if not rel:
                    continue
                a_val, d_val, is_bin = numstat.get(rel, (0, 0, False))
                git_kind = "NEW" if st_code.startswith("A") else "DEL" if st_code.startswith("D") else "MOD"
                stage_state = porcelain[rel][1] if rel in porcelain else "clean"
                result[rel] = {
                    "gitKind": git_kind,
                    "stageState": stage_state,
                    "added": a_val,
                    "deleted": d_val,
                    "isBinary": is_bin,
                }

    return result


def parse_unified_diff(diff_text: str, max_lines: int = MAX_FILE_LINES) -> tuple[list[list[Any]], bool]:
    """Parse `git diff -U99999` into compact rows: [type, oldLine, newLine, text]."""
    rows: list[list[Any]] = []
    old_ln = 0
    new_ln = 0
    in_hunk = False
    truncated = False

    for raw in _split_lines_strict(diff_text):
        if raw.startswith("@@ "):
            m = re.match(r"^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@", raw)
            if m:
                old_ln = int(m.group(1))
                new_ln = int(m.group(2))
                in_hunk = True
            continue
        if not in_hunk:
            continue
        if raw.startswith("\\ No newline at end of file"):
            continue
        if len(rows) >= max_lines:
            truncated = True
            break
        if raw.startswith("+"):
            rows.append(["a", None, new_ln, raw[1:]])
            new_ln += 1
        elif raw.startswith("-"):
            rows.append(["d", old_ln, None, raw[1:]])
            old_ln += 1
        elif raw.startswith(" "):
            rows.append(["c", old_ln, new_ln, raw[1:]])
            old_ln += 1
            new_ln += 1
        else:
            rows.append(["c", old_ln, new_ln, raw])
            old_ln += 1
            new_ln += 1

    return rows, truncated


EMPTY_TREE_HASH = "4b825dc642cb6eb9a060e54bf8d69288fbee4904"


def _read_disk_as_rows(
    target: Path,
    row_type: str,
) -> tuple[list[list[Any]], bool, bool]:
    """Read a file from disk into diff rows (`a` or `c`). Returns (rows, is_binary, truncated)."""
    if target.is_symlink() or not target.is_file():
        return [], False, False
    raw_bytes, truncated = _read_bounded_bytes(target, MAX_FILE_BYTES)
    if b"\x00" in raw_bytes[:8192]:
        return [], True, False
    lines = _split_lines_strict(raw_bytes.decode("utf-8", errors="replace"))
    if len(lines) > MAX_FILE_LINES:
        lines = lines[:MAX_FILE_LINES]
        truncated = True
    if row_type == "a":
        rows = [["a", None, idx + 1, ln] for idx, ln in enumerate(lines)]
    else:
        rows = [["c", idx + 1, idx + 1, ln] for idx, ln in enumerate(lines)]
    return rows, False, truncated


def _diff_response(
    repo_root: Path,
    rel_norm: str,
    git_kind: str,
    scope: str,
    rows: list[list[Any]],
    *,
    is_binary: bool = False,
    truncated: bool = False,
    scope_note: str | None = None,
) -> dict[str, Any]:
    added = sum(1 for r in rows if r[0] == "a")
    deleted = sum(1 for r in rows if r[0] == "d")
    res: dict[str, Any] = {
        "repoPath": str(repo_root),
        "path": rel_norm,
        "gitKind": git_kind,
        "scope": scope,
        "added": added,
        "deleted": deleted,
        "isBinary": is_binary,
        "truncated": truncated,
        "rows": rows,
    }
    if scope_note:
        res["scopeNote"] = scope_note
    return res


def compute_file_diff(
    repo_path: str,
    rel_path: str,
    base_ref: str = "HEAD",
    scope: str = "head",
) -> dict[str, Any]:
    repo_root = _resolve_repo_root(repo_path)
    base_ref = _validate_base_ref(base_ref)
    clean_scope = (scope or "head").strip().lower()
    if clean_scope not in ("head", "unstaged", "staged"):
        raise ValueError(f"Unsupported diff scope: {scope!r}")
    rel_norm, target = _safe_file_path(repo_root, rel_path)

    porcelain = _get_porcelain_stage_map(repo_root)
    xy_code, stage_state = porcelain.get(rel_norm, ("  ", "clean"))
    status_map = _get_repo_status_map(repo_root, base_ref)
    meta = status_map.get(rel_norm)

    if clean_scope == "staged":
        if xy_code == "??" or stage_state in ("unstaged", "clean"):
            return _diff_response(
                repo_root,
                rel_norm,
                "CLEAN",
                "staged",
                [],
                scope_note="No staged changes in this file yet.",
            )
        cached_ref = _effective_base_ref(repo_root, "HEAD")
        rc, diff_out, _ = _run_git(
            repo_root, ["diff", "--no-ext-diff", "--no-textconv", "-U99999", "--cached", cached_ref, "--", rel_norm]
        )
        if rc == 0 and diff_out.strip():
            is_binary = _is_binary_diff_header(diff_out)
            git_kind = "NEW" if xy_code.startswith("A") else "DEL" if xy_code.startswith("D") else "MOD"
            if is_binary:
                return _diff_response(repo_root, rel_norm, git_kind, "staged", [], is_binary=True)
            rows, truncated = parse_unified_diff(diff_out)
            return _diff_response(repo_root, rel_norm, git_kind, "staged", rows, truncated=truncated)
        return _diff_response(
            repo_root,
            rel_norm,
            "CLEAN",
            "staged",
            [],
            scope_note="No staged changes in this file yet.",
        )

    if clean_scope == "unstaged":
        if xy_code == "??":
            rows, is_bin, truncated = _read_disk_as_rows(target, "a")
            return _diff_response(
                repo_root, rel_norm, "NEW", "unstaged", rows, is_binary=is_bin, truncated=truncated
            )
        if stage_state in ("staged", "clean"):
            note = (
                "All changes in this file are already staged."
                if stage_state == "staged"
                else "No unstaged changes in this file."
            )
            return _diff_response(repo_root, rel_norm, "CLEAN", "unstaged", [], scope_note=note)
        rc, diff_out, _ = _run_git(
            repo_root, ["diff", "--no-ext-diff", "--no-textconv", "-U99999", "--", rel_norm]
        )
        if rc == 0 and diff_out.strip():
            is_binary = _is_binary_diff_header(diff_out)
            git_kind = "DEL" if xy_code.endswith("D") else "MOD"
            if is_binary:
                return _diff_response(repo_root, rel_norm, git_kind, "unstaged", [], is_binary=True)
            rows, truncated = parse_unified_diff(diff_out)
            return _diff_response(repo_root, rel_norm, git_kind, "unstaged", rows, truncated=truncated)
        return _diff_response(
            repo_root,
            rel_norm,
            "CLEAN",
            "unstaged",
            [],
            scope_note="All changes in this file are already staged.",
        )

    # Default scope == "head" (working tree vs base_ref)
    if meta and meta["gitKind"] == "NEW" and not _is_tracked(repo_root, rel_norm):
        rows, is_bin, truncated = _read_disk_as_rows(target, "a")
        return _diff_response(
            repo_root, rel_norm, "NEW", "head", rows, is_binary=is_bin, truncated=truncated
        )

    eff_ref = _effective_base_ref(repo_root, base_ref)
    rc, diff_out, _ = _run_git(
        repo_root, ["diff", "--no-ext-diff", "--no-textconv", "-U99999", eff_ref, "--", rel_norm]
    )
    if rc == 0 and diff_out.strip():
        is_binary = _is_binary_diff_header(diff_out)
        git_kind = meta["gitKind"] if meta else "MOD"
        if is_binary:
            return _diff_response(repo_root, rel_norm, git_kind, "head", [], is_binary=True)
        rows, truncated = parse_unified_diff(diff_out)
        return _diff_response(repo_root, rel_norm, git_kind, "head", rows, truncated=truncated)

    # Unchanged file fallback: return full file as context rows so the viewer still works
    if target.is_file():
        rows, is_bin, truncated = _read_disk_as_rows(target, "c")
        return _diff_response(
            repo_root, rel_norm, "CLEAN", "head", rows, is_binary=is_bin, truncated=truncated
        )

    return _diff_response(repo_root, rel_norm, meta["gitKind"] if meta else "DEL", "head", [])


def _is_tracked(repo_root: Path, rel_norm: str) -> bool:
    rc, _, _ = _run_git(repo_root, ["ls-files", "--error-unmatch", "--", rel_norm])
    return rc == 0


def _compute_review_key(
    repos: list[dict[str, Any]],
    title: str,
    conversation_id: str | None = None,
) -> str:
    h = hashlib.sha256()
    h.update(f"{conversation_id or ''}|{title}".encode("utf-8"))
    for r in sorted(repos, key=lambda x: x["path"]):
        h.update(f"|{r['path']}:{r.get('baseRef', 'HEAD')}".encode("utf-8"))
    return h.hexdigest()[:16]


def _normalize_role(role: str | None, path: str) -> str:
    clean = (role or "").strip().lower()
    if clean in ("core", "plumbing", "test", "infra"):
        return clean
    low = path.lower()
    if ".test." in low or "_test." in low or "/tests/" in low or low.endswith(".spec.ts"):
        return "test"
    if low.endswith((".tf", ".yaml", ".yml", ".toml", ".json")) or "config/" in low:
        return "infra"
    return "plumbing"


def _normalize_hints(raw_hints: Any) -> list[dict[str, Any]]:
    if not isinstance(raw_hints, list):
        return []
    out: list[dict[str, Any]] = []
    for item in raw_hints:
        if not isinstance(item, dict):
            continue
        text = str(item.get("text") or "").strip()
        if not text:
            continue
        try:
            line = int(item.get("line"))
        except (TypeError, ValueError):
            continue
        if line < 1:
            continue
        end_line: int | None = None
        if item.get("endLine") is not None:
            try:
                parsed_end = int(item.get("endLine"))
                if parsed_end >= line:
                    end_line = parsed_end
            except (TypeError, ValueError):
                end_line = None
        raw_kind = str(item.get("kind") or "focus").strip().lower()
        if raw_kind in ("skip", "ignore", "boilerplate", "irrelevant"):
            kind = "skip"
        elif raw_kind in ("qa", "question", "answer", "explain", "explanation"):
            kind = "qa"
        else:
            kind = "focus"
        hint: dict[str, Any] = {"line": line, "kind": kind, "text": text}
        if end_line is not None and end_line > line:
            hint["endLine"] = end_line
        match_str = str(item.get("match") or "").strip()
        if match_str:
            hint["match"] = match_str[:120]
        question_str = str(item.get("question") or "").strip()
        if question_str:
            hint["question"] = question_str[:240]
        raw_actions = item.get("actions")
        if isinstance(raw_actions, list):
            actions: list[dict[str, str]] = []
            for act in raw_actions:
                if not isinstance(act, dict):
                    continue
                label = str(act.get("label") or "").strip()
                prompt = str(act.get("prompt") or "").strip()
                if label and prompt:
                    actions.append({"label": label[:48], "prompt": prompt[:500]})
                    if len(actions) >= 2:
                        break
            if actions:
                hint["actions"] = actions
        out.append(hint)
    return out


DEFAULT_SETTINGS: dict[str, Any] = {
    "syncDoneWithStage": False,
    "autoAdvanceOnDone": True,
    "sponsorDismissed": False,
    "mobileHand": "right",
    "groupReviewsByProject": False,
    "showShortcutBadges": True,
    "onboardingEnabled": True,
    "onboardingSeenDesktop": [],
    "onboardingSeenMobile": [],
}


def _clean_onboarding_seen(raw: Any) -> list[str]:
    if not isinstance(raw, list):
        return []
    out: list[str] = []
    for item in raw:
        s = str(item or "").strip()
        if s and s not in out:
            out.append(s[:48])
            if len(out) >= 20:
                break
    return out


def _load_settings(state: dict[str, Any]) -> dict[str, Any]:
    raw = state.get("settings")
    merged = copy.deepcopy(DEFAULT_SETTINGS)
    if isinstance(raw, dict):
        if "syncDoneWithStage" in raw:
            merged["syncDoneWithStage"] = bool(raw["syncDoneWithStage"])
        if "autoAdvanceOnDone" in raw:
            merged["autoAdvanceOnDone"] = bool(raw["autoAdvanceOnDone"])
        if "sponsorDismissed" in raw:
            merged["sponsorDismissed"] = bool(raw["sponsorDismissed"])
        if raw.get("mobileHand") in ("left", "right"):
            merged["mobileHand"] = raw["mobileHand"]
        if "groupReviewsByProject" in raw:
            merged["groupReviewsByProject"] = bool(raw["groupReviewsByProject"])
        if "showShortcutBadges" in raw:
            merged["showShortcutBadges"] = bool(raw["showShortcutBadges"])
        if "onboardingEnabled" in raw:
            merged["onboardingEnabled"] = bool(raw["onboardingEnabled"])
        if "onboardingSeenDesktop" in raw:
            merged["onboardingSeenDesktop"] = _clean_onboarding_seen(raw["onboardingSeenDesktop"])
        if "onboardingSeenMobile" in raw:
            merged["onboardingSeenMobile"] = _clean_onboarding_seen(raw["onboardingSeenMobile"])
    return merged


def _load_usage_stats(state: dict[str, Any], recent_count: int = 0) -> dict[str, int]:
    raw = state.get("stats") if isinstance(state.get("stats"), dict) else {}
    reviewed_map = state.get("reviewed") if isinstance(state.get("reviewed"), dict) else {}
    historical_reviewed = sum(len(v) for v in reviewed_map.values() if isinstance(v, list))
    files_reviewed = max(int(raw.get("filesReviewedTotal", 0) or 0), historical_reviewed)
    reviews_opened = max(int(raw.get("reviewsOpenedTotal", 0) or 0), recent_count)
    return {
        "filesReviewedTotal": files_reviewed,
        "reviewsOpenedTotal": reviews_opened,
    }


def _build_review_payload(
    title: str | None,
    summary: str | None,
    repos_in: list[dict[str, Any]] | None,
    chapters_in: list[dict[str, Any]] | None,
    include_unlisted: bool = True,
    conversation_id: str | None = None,
) -> dict[str, Any]:
    resolved_repos: list[dict[str, Any]] = []
    repo_by_id: dict[str, dict[str, Any]] = {}
    status_by_repo: dict[str, dict[str, dict[str, Any]]] = {}

    for idx, raw_repo in enumerate(repos_in or []):
        raw_path = str(raw_repo.get("path", "")).strip()
        if not raw_path:
            continue
        root = _resolve_repo_root(raw_path)
        base_ref = _validate_base_ref(str(raw_repo.get("baseRef") or "HEAD"))
        repo_id = str(raw_repo.get("id") or root.name or f"repo_{idx}").strip()
        repo_name = str(raw_repo.get("name") or root.name).strip()
        entry = {
            "id": repo_id,
            "name": repo_name,
            "path": str(root),
            "baseRef": base_ref,
            "head": _git_head_short(root),
            "branch": _git_branch_name(root),
        }
        resolved_repos.append(entry)
        repo_by_id[repo_id] = entry
        repo_by_id[str(root)] = entry
        status_by_repo[repo_id] = _get_repo_status_map(root, base_ref)

    default_repo = resolved_repos[0] if resolved_repos else None
    file_index_by_key: dict[str, int] = {}
    files_flat: list[dict[str, Any]] = []
    chapters_out: list[dict[str, Any]] = []

    def add_file(
        chapter_id: str,
        chapter_title: str,
        repo_entry: dict[str, Any],
        rel_path: str,
        role: str | None,
        note: str,
        raw_hints: Any = None,
        detail: str = "",
    ) -> int | None:
        repo_root = Path(repo_entry["path"])
        rel_norm, target = _safe_file_path(repo_root, rel_path)
        file_key = f"{repo_entry['id']}::{rel_norm}"
        clean_note = note.strip()
        clean_detail = detail.strip()
        norm_role = _normalize_role(role, rel_norm)
        norm_hints = _normalize_hints(raw_hints)

        if file_key in file_index_by_key:
            existing = files_flat[file_index_by_key[file_key]]
            if norm_role == "core" and existing["role"] != "core":
                existing["role"] = "core"
            if clean_note and clean_note not in existing["note"]:
                prefix = f"[{chapter_title}] " if chapter_id != existing["chapterId"] else ""
                existing["note"] = (
                    f"{existing['note']}\n{prefix}{clean_note}"
                    if existing["note"]
                    else f"{prefix}{clean_note}"
                )
            if clean_detail and clean_detail not in existing.get("detail", ""):
                prefix = f"[{chapter_title}] " if chapter_id != existing["chapterId"] else ""
                prev_detail = existing.get("detail", "")
                existing["detail"] = (
                    f"{prev_detail}\n{prefix}{clean_detail}"
                    if prev_detail
                    else f"{prefix}{clean_detail}"
                )
            if norm_hints:
                existing_hints = existing.setdefault("hints", [])
                seen_h = {(h["line"], h["text"]) for h in existing_hints}
                for h in norm_hints:
                    if (h["line"], h["text"]) not in seen_h:
                        existing_hints.append(h)
                        seen_h.add((h["line"], h["text"]))
            return None

        st = status_by_repo.get(repo_entry["id"], {}).get(rel_norm)
        git_kind = st["gitKind"] if st else ("CLEAN" if target.is_file() else "DEL")
        stage_state = st["stageState"] if st else "clean"
        added = st["added"] if st else 0
        deleted = st["deleted"] if st else 0
        is_binary = st["isBinary"] if st else False

        idx = len(files_flat)
        file_index_by_key[file_key] = idx
        display_name = rel_norm[4:] if rel_norm.startswith("src/") else rel_norm
        file_entry: dict[str, Any] = {
            "idx": idx,
            "fileKey": file_key,
            "chapterId": chapter_id,
            "chapterTitle": chapter_title,
            "repoId": repo_entry["id"],
            "repoName": repo_entry["name"],
            "repoPath": repo_entry["path"],
            "baseRef": repo_entry["baseRef"],
            "path": rel_norm,
            "displayName": display_name,
            "basename": Path(rel_norm).name,
            "absPath": str(target),
            "role": norm_role,
            "gitKind": git_kind,
            "stageState": stage_state,
            "added": added,
            "deleted": deleted,
            "isBinary": is_binary,
            "note": clean_note,
        }
        if clean_detail:
            file_entry["detail"] = clean_detail
        if norm_hints:
            file_entry["hints"] = norm_hints
        files_flat.append(file_entry)
        return idx

    for ch_idx, raw_ch in enumerate(chapters_in or []):
        ch_id = str(raw_ch.get("id") or f"ch{ch_idx + 1}")
        ch_title = str(raw_ch.get("title") or f"Chapter {ch_idx + 1}")
        ch_file_indices: list[int] = []

        for rf in raw_ch.get("files") or []:
            if isinstance(rf, str):
                rf = {"path": rf}
            rel_path = str(rf.get("path") or "").strip()
            if not rel_path:
                continue
            repo_ref = str(rf.get("repo") or rf.get("repoId") or "").strip()
            repo_entry = repo_by_id.get(repo_ref) or default_repo
            if not repo_entry:
                continue
            f_idx = add_file(
                chapter_id=ch_id,
                chapter_title=ch_title,
                repo_entry=repo_entry,
                rel_path=rel_path,
                role=rf.get("role"),
                note=str(rf.get("note") or ""),
                raw_hints=rf.get("hints"),
                detail=str(rf.get("detail") or ""),
            )
            if f_idx is not None:
                ch_file_indices.append(f_idx)

        if not ch_file_indices:
            continue

        ch_added = sum(files_flat[i]["added"] for i in ch_file_indices)
        ch_deleted = sum(files_flat[i]["deleted"] for i in ch_file_indices)
        chapters_out.append(
            {
                "id": ch_id,
                "title": ch_title,
                "goal": str(raw_ch.get("goal") or ""),
                "why": str(raw_ch.get("why") or ""),
                "how": str(raw_ch.get("how") or ""),
                "beforeAfter": str(raw_ch.get("beforeAfter") or ""),
                "edgeCases": str(raw_ch.get("edgeCases") or ""),
                "added": ch_added,
                "deleted": ch_deleted,
                "fileIndices": ch_file_indices,
            }
        )

    # Auto-append any uncommitted files not explicitly placed in a chapter so nothing is silently omitted.
    excluded_dirty_count = 0
    if include_unlisted:
        unlisted_indices: list[int] = []
        ch_id = "ch_unlisted"
        ch_title = (
            "Uncommitted Changes"
            if not chapters_out
            else "Other Uncommitted Files (Not in Guide Chapters)"
        )
        for repo_entry in resolved_repos:
            for rel_path in sorted(status_by_repo.get(repo_entry["id"], {}).keys()):
                if f"{repo_entry['id']}::{rel_path}" in file_index_by_key:
                    continue
                f_idx = add_file(
                    chapter_id=ch_id,
                    chapter_title=ch_title,
                    repo_entry=repo_entry,
                    rel_path=rel_path,
                    role=None,
                    note="Uncommitted file detected in git status.",
                )
                if f_idx is not None:
                    unlisted_indices.append(f_idx)
        if unlisted_indices:
            chapters_out.append(
                {
                    "id": ch_id,
                    "title": ch_title,
                    "goal": "Additional uncommitted files detected in git status.",
                    "why": "Automatically included so every local modification is visible during review.",
                    "how": "",
                    "beforeAfter": "",
                    "edgeCases": "Check whether these belong in this commit or should stay unstaged.",
                    "added": sum(files_flat[i]["added"] for i in unlisted_indices),
                    "deleted": sum(files_flat[i]["deleted"] for i in unlisted_indices),
                    "fileIndices": unlisted_indices,
                }
            )
    else:
        for repo_entry in resolved_repos:
            for rel_path in status_by_repo.get(repo_entry["id"], {}).keys():
                if f"{repo_entry['id']}::{rel_path}" not in file_index_by_key:
                    excluded_dirty_count += 1

    clean_title = (title or "").strip() or (
        f"Code Review — {', '.join(r['name'] for r in resolved_repos)}"
        if resolved_repos
        else "Code Review Viewer"
    )
    review_key = _compute_review_key(resolved_repos, clean_title, conversation_id=conversation_id)
    state = _load_json(_state_file(), {"reviewed": {}, "comments": {}, "settings": {}})
    reviewed_list = list(state.get("reviewed", {}).get(review_key, []))
    pending_comments = list(state.get("comments", {}).get(review_key, []))
    settings = _load_settings(state)

    total_added = sum(f["added"] for f in files_flat)
    total_deleted = sum(f["deleted"] for f in files_flat)
    core_count = sum(1 for f in files_flat if f["role"] == "core")

    tree_fp, _, file_fps = _compute_repos_fingerprint(resolved_repos)

    return {
        "reviewKey": review_key,
        "title": clean_title,
        "summary": (summary or "").strip(),
        "updatedAt": _now_iso(),
        "treeFingerprint": tree_fp,
        **({"excludedDirtyCount": excluded_dirty_count} if excluded_dirty_count > 0 else {}),
        "fileFingerprints": file_fps,
        "repos": resolved_repos,
        "totals": {
            "files": len(files_flat),
            "core": core_count,
            "added": total_added,
            "deleted": total_deleted,
        },
        "chapters": chapters_out,
        "files": files_flat,
        "reviewedKeys": reviewed_list,
        "pendingComments": pending_comments,
        "settings": settings,
        "rawInput": {
            "title": clean_title,
            "summary": (summary or "").strip(),
            "repos": repos_in or [],
            "chapters": chapters_in or [],
            "includeUnlisted": include_unlisted,
        },
    }


def _strip_raw_input(payload: dict[str, Any]) -> dict[str, Any]:
    public = {k: v for k, v in payload.items() if k != "rawInput"}
    recent = _list_recent_reviews()
    state = _load_json(_state_file(), {"reviewed": {}, "comments": {}, "settings": {}})
    store = _load_reviews_store()
    rec = store.get("reviews", {}).get(str(payload.get("reviewKey") or ""), {})
    if isinstance(rec, dict) and rec.get("conversationId"):
        public["conversationId"] = rec["conversationId"]
    if isinstance(rec, dict):
        public["projectName"] = _infer_project_name(
            public.get("repos", []),
            explicit=rec.get("projectName") or public.get("projectName"),
        )
        conv_name = str(rec.get("conversationName") or "").strip()
        if not conv_name and rec.get("conversationId"):
            conv_name = _resolve_conversation_name(str(rec.get("conversationId")))
        if conv_name:
            public["conversationName"] = conv_name
        public["revision"] = int(rec.get("revision") or payload.get("revision") or 1)
    public["recentReviews"] = recent
    public["usageStats"] = _load_usage_stats(state, len(recent))
    return public


def _apply_review_patch(
    review_key: str,
    patch: dict[str, Any],
    summary_override: str | None = None,
) -> tuple[dict[str, Any], dict[str, int]]:
    store = _load_reviews_store()
    rec = store.get("reviews", {}).get(review_key)
    if not isinstance(rec, dict):
        raise ValueError(f"Saved review {review_key!r} not found.")
    raw_orig = rec.get("rawInput") if isinstance(rec.get("rawInput"), dict) else None
    if not raw_orig or not raw_orig.get("repos"):
        raise ValueError(f"Saved review {review_key!r} has no stored repositories.")

    raw = copy.deepcopy(raw_orig)
    repos_in: list[dict[str, Any]] = list(raw.get("repos") or [])
    chapters_in: list[dict[str, Any]] = list(raw.get("chapters") or [])
    default_repo_id = str(repos_in[0].get("id") or repos_in[0].get("name") or "repo") if repos_in else "repo"

    if summary_override is not None:
        raw["summary"] = summary_override
    elif isinstance(patch.get("summary"), str):
        raw["summary"] = patch["summary"]

    chapters_by_id: dict[str, dict[str, Any]] = {}
    for ch in chapters_in:
        if isinstance(ch, dict) and ch.get("id"):
            ch.setdefault("files", [])
            chapters_by_id[str(ch["id"])] = ch

    updated_chapters = 0
    for ch_patch in patch.get("updateChapters") or patch.get("update_chapters") or []:
        if not isinstance(ch_patch, dict) or not ch_patch.get("id"):
            continue
        ch_id = str(ch_patch["id"]).strip()
        existing_ch = chapters_by_id.get(ch_id)
        if existing_ch is None:
            new_ch = {
                "id": ch_id,
                "title": str(ch_patch.get("title") or ch_id),
                "goal": str(ch_patch.get("goal") or ""),
                "why": str(ch_patch.get("why") or ""),
                "how": str(ch_patch.get("how") or ""),
                "beforeAfter": str(ch_patch.get("beforeAfter") or ""),
                "edgeCases": str(ch_patch.get("edgeCases") or ""),
                "files": [],
            }
            chapters_in.append(new_ch)
            chapters_by_id[ch_id] = new_ch
        else:
            for field in ("title", "goal", "why", "how", "beforeAfter", "edgeCases"):
                if field in ch_patch and ch_patch[field] is not None:
                    existing_ch[field] = str(ch_patch[field])
        updated_chapters += 1

    def _norm_ref(entry: dict[str, Any]) -> tuple[str, str]:
        repo_id = str(entry.get("repo") or entry.get("repoId") or default_repo_id).strip()
        rel_path = str(entry.get("path") or "").strip().lstrip("/")
        return repo_id, rel_path

    remove_set: set[tuple[str, str]] = set()
    for rem in patch.get("removeFiles") or patch.get("remove_files") or []:
        if isinstance(rem, str):
            remove_set.add((default_repo_id, rem.strip().lstrip("/")))
        elif isinstance(rem, dict) and rem.get("path"):
            remove_set.add(_norm_ref(rem))

    removed_files = 0
    if remove_set:
        for ch in chapters_in:
            before = ch.get("files") or []
            kept = []
            for rf in before:
                rf_dict = {"path": rf} if isinstance(rf, str) else rf
                if isinstance(rf_dict, dict) and _norm_ref(rf_dict) in remove_set:
                    removed_files += 1
                    continue
                kept.append(rf)
            ch["files"] = kept

    touched_file_keys: set[str] = set()
    upserted_files = 0
    for f_patch in patch.get("upsertFiles") or patch.get("upsert_files") or []:
        if not isinstance(f_patch, dict) or not f_patch.get("path"):
            continue
        repo_id, rel_path = _norm_ref(f_patch)
        if not rel_path:
            continue
        target_ch_id = str(f_patch.get("chapterId") or f_patch.get("chapter_id") or "").strip()

        found_ch: dict[str, Any] | None = None
        found_idx = -1
        for ch in chapters_in:
            files_list = ch.get("files") or []
            for idx, rf in enumerate(files_list):
                rf_dict = {"path": rf} if isinstance(rf, str) else rf
                if isinstance(rf_dict, dict) and _norm_ref(rf_dict) == (repo_id, rel_path):
                    found_ch = ch
                    found_idx = idx
                    break
            if found_ch is not None:
                break

        if found_ch is not None and found_idx >= 0:
            existing_raw = found_ch["files"][found_idx]
            merged = {"repo": repo_id, "path": rel_path} if isinstance(existing_raw, str) else dict(existing_raw)
            if "role" in f_patch and f_patch["role"] is not None:
                merged["role"] = f_patch["role"]
            if "note" in f_patch and f_patch["note"] is not None:
                merged["note"] = str(f_patch["note"])
            if "detail" in f_patch and f_patch["detail"] is not None:
                merged["detail"] = str(f_patch["detail"])
            if "hints" in f_patch:
                merged["hints"] = f_patch["hints"]
            if target_ch_id and target_ch_id in chapters_by_id and target_ch_id != str(found_ch.get("id")):
                found_ch["files"].pop(found_idx)
                chapters_by_id[target_ch_id].setdefault("files", []).append(merged)
            else:
                found_ch["files"][found_idx] = merged
        else:
            dest_ch = chapters_by_id.get(target_ch_id) if target_ch_id else None
            if dest_ch is None:
                if chapters_in:
                    dest_ch = chapters_in[0]
                else:
                    dest_ch = {
                        "id": target_ch_id or "ch1",
                        "title": "1. Updates",
                        "files": [],
                    }
                    chapters_in.append(dest_ch)
                    chapters_by_id[dest_ch["id"]] = dest_ch
            new_entry: dict[str, Any] = {
                "repo": repo_id,
                "path": rel_path,
                "role": f_patch.get("role") or "core",
                "note": str(f_patch.get("note") or ""),
            }
            if "detail" in f_patch and f_patch["detail"]:
                new_entry["detail"] = str(f_patch["detail"])
            if "hints" in f_patch and f_patch["hints"]:
                new_entry["hints"] = f_patch["hints"]
            dest_ch.setdefault("files", []).append(new_entry)

        touched_file_keys.add(f"{repo_id}::{rel_path}")
        upserted_files += 1

    appended_hints = 0
    for h_patch in patch.get("appendHints") or patch.get("append_hints") or []:
        if not isinstance(h_patch, dict):
            continue
        rel_path = str(h_patch.get("path") or "").strip().lstrip("/")
        if not rel_path:
            continue
        repo_id = str(h_patch.get("repo") or default_repo_id).strip() or default_repo_id
        norm = _normalize_hints([h_patch])
        if not norm:
            continue
        new_hint = norm[0]
        target_entry: dict[str, Any] | None = None
        for ch in chapters_in:
            for rf in ch.get("files") or []:
                if isinstance(rf, dict):
                    rf_repo = str(rf.get("repo") or default_repo_id).strip()
                    rf_path = str(rf.get("path") or "").strip().lstrip("/")
                    if rf_repo == repo_id and rf_path == rel_path:
                        target_entry = rf
                        break
            if target_entry is not None:
                break
        if target_entry is None:
            dest_ch = chapters_in[0] if chapters_in else {"id": "ch1", "title": "1. Updates", "files": []}
            if not chapters_in:
                chapters_in.append(dest_ch)
            target_entry = {"repo": repo_id, "path": rel_path, "role": "core", "note": ""}
            dest_ch.setdefault("files", []).append(target_entry)
        existing_hints = target_entry.setdefault("hints", [])
        if not isinstance(existing_hints, list):
            existing_hints = []
            target_entry["hints"] = existing_hints
        existing_hints.append(new_hint)
        appended_hints += 1

    unmark_reviewed = patch.get("unmarkReviewed", patch.get("unmark_reviewed", True))
    unmarked_count = 0
    if unmark_reviewed and touched_file_keys:
        state = _load_json(_state_file(), {"reviewed": {}, "comments": {}, "settings": {}})
        reviewed_map = state.setdefault("reviewed", {})
        existing_done = list(reviewed_map.get(review_key, []))
        filtered_done = [k for k in existing_done if k not in touched_file_keys]
        unmarked_count = len(existing_done) - len(filtered_done)
        if unmarked_count > 0:
            reviewed_map[review_key] = filtered_done
            _save_json(_state_file(), state)

    payload = _build_review_payload(
        title=raw.get("title"),
        summary=raw.get("summary"),
        repos_in=repos_in,
        chapters_in=chapters_in,
        include_unlisted=bool(raw.get("includeUnlisted", True)),
        conversation_id=rec.get("conversationId"),
    )
    _save_review_record(payload, conversation_id=rec.get("conversationId"))
    return payload, {
        "upsertedFiles": upserted_files,
        "removedFiles": removed_files,
        "updatedChapters": updated_chapters,
        "appendedHints": appended_hints,
        "unmarkedReviewed": unmarked_count,
    }


def _rebuild_saved_review(review_key: str) -> dict[str, Any] | None:
    store = _load_reviews_store()
    rec = store.get("reviews", {}).get(review_key)
    if not isinstance(rec, dict):
        return None
    raw = rec.get("rawInput") if isinstance(rec.get("rawInput"), dict) else None
    if not raw or not raw.get("repos"):
        return None
    payload = _build_review_payload(
        title=raw.get("title"),
        summary=raw.get("summary"),
        repos_in=raw.get("repos"),
        chapters_in=raw.get("chapters"),
        include_unlisted=bool(raw.get("includeUnlisted", True)),
        conversation_id=rec.get("conversationId"),
    )
    _save_review_record(payload, conversation_id=rec.get("conversationId"), bump_revision=False)
    return payload


@mcp.resource(
    APP_URI,
    name="Code Review Viewer App",
    mime_type="text/html;profile=mcp-app",
    meta={"ui": {"prefersBorder": False}},
)
def review_app_html() -> str:
    if HTML_PATH.is_file():
        return HTML_PATH.read_text(encoding="utf-8")
    return "<html><body><h2>Code Review Viewer UI not built yet. Run npm run build in ui/.</h2></body></html>"


@mcp.tool(
    name="open_review_guide",
    title="Code Review",
    meta={
        "ui": {"resourceUri": APP_URI},
        "com.google.antigravity/ui": {
            "entrypoints": [
                {"type": "aux_pane", "title": "Code Review", "hideFloatingComposer": True},
                {"type": "global", "title": "Code Review"},
            ]
        },
    },
)
async def open_review_guide(
    title: str | None = None,
    summary: str | None = None,
    repos: list[dict[str, Any]] | None = None,
    chapters: list[dict[str, Any]] | None = None,
    include_unlisted: bool = True,
    conversation_id: str | None = None,
    conversation_name: str | None = None,
    project_name: str | None = None,
    patch: dict[str, Any] | None = None,
    replace_existing: bool = False,
    ctx: Context | None = None,
) -> CallToolResult:
    """Open or incrementally patch the interactive Code Review Viewer.

    - Pass `patch` (with `conversation_id`) to incrementally update only modified files/chapters
      in the active conversation's review without re-sending the entire guide (preserves Done
      checkmarks on untouched files and unmarks modified files by default).
    - Pass `replace_existing=True` when rebuilding a full guide from scratch to delete the
      previous saved review for this conversation.
    - Pass `conversation_id`, `conversation_name` (short title of the current conversation), and
      `project_name` (workspace/project name) so reviews are easy to recognize and group in the
      Launcher.
    - When called with no arguments (e.g. from the sidebar or '+' pane menu), restores the review
      belonging to the active conversation (if matched), or opens the Review Launcher.
    """
    conv_id = _extract_conversation_id(ctx, explicit_id=conversation_id)

    if isinstance(patch, dict):
        store = _load_reviews_store()
        target_key = str(patch.get("reviewKey") or patch.get("review_key") or "").strip()
        if not target_key and conv_id:
            target_key = str(store.get("byConversation", {}).get(conv_id) or "").strip()
        if not target_key:
            return CallToolResult(
                content=[
                    TextContent(
                        type="text",
                        text="No existing saved review found for this conversation — call open_review_guide with repos and chapters to create one.",
                    )
                ],
                structuredContent={
                    "empty": True,
                    "error": "No existing review to patch for this conversation.",
                    "recentReviews": _list_recent_reviews(),
                    "detectedRepos": await _detect_workspace_repos(ctx),
                },
            )
        payload, stats = _apply_review_patch(target_key, patch, summary_override=summary)
        public = _strip_raw_input(payload)
        public.update(_host_context_fields(ctx, await _detect_workspace_repos(ctx)))
        text_summary = (
            f"Patched Code Review '{public['title']}': "
            f"{stats['upsertedFiles']} file(s) updated, {stats['removedFiles']} removed, "
            f"{stats['updatedChapters']} chapter(s) updated, {stats['unmarkedReviewed']} unmarked for re-review."
        )
        return CallToolResult(
            content=[TextContent(type="text", text=text_summary)],
            structuredContent=public,
        )

    if not repos and not chapters:
        store = _load_reviews_store()
        matched_key = store.get("byConversation", {}).get(conv_id) if conv_id else None
        detected_for_host = await _detect_workspace_repos(ctx)
        host_fields = _host_context_fields(ctx, detected_for_host)
        if matched_key:
            try:
                payload = _rebuild_saved_review(matched_key)
                if payload:
                    public = _strip_raw_input(payload)
                    public.update(host_fields)
                    return CallToolResult(
                        content=[
                            TextContent(
                                type="text",
                                text=(
                                    f"Restored Code Review '{public['title']}' "
                                    f"({public['totals']['files']} files, +{public['totals']['added']} / -{public['totals']['deleted']})."
                                ),
                            )
                        ],
                        structuredContent=public,
                    )
            except Exception as exc:
                return CallToolResult(
                    content=[TextContent(type="text", text=f"Could not restore conversation review: {exc}")],
                    structuredContent={
                        "empty": True,
                        "error": str(exc),
                        "recentReviews": _list_recent_reviews(),
                        "detectedRepos": detected_for_host,
                        **host_fields,
                    },
                )

        recent = _list_recent_reviews()
        launcher_state = _load_json(_state_file(), {"reviewed": {}, "comments": {}, "settings": {}})
        return CallToolResult(
            content=[
                TextContent(
                    type="text",
                    text=(
                        f"Code Review Viewer launcher opened ({len(recent)} saved review(s), "
                        f"{len(detected_for_host)} detected workspace repo(s))."
                    ),
                )
            ],
            structuredContent={
                "empty": True,
                "settings": _load_settings(launcher_state),
                "usageStats": _load_usage_stats(launcher_state, len(recent)),
                "recentReviews": recent,
                "detectedRepos": detected_for_host,
                **host_fields,
            },
        )

    old_conv_key: str | None = None
    if replace_existing and conv_id:
        store = _load_reviews_store()
        old_conv_key = store.get("byConversation", {}).get(conv_id)

    payload = _build_review_payload(
        title=title,
        summary=summary,
        repos_in=repos,
        chapters_in=chapters,
        include_unlisted=include_unlisted,
        conversation_id=conv_id,
    )
    if old_conv_key and old_conv_key != payload["reviewKey"]:
        store = _load_reviews_store()
        store.get("reviews", {}).pop(old_conv_key, None)
        _save_json(_reviews_store_file(), store)
    detected_project_name = await _detect_workspace_project_name(ctx)
    _save_review_record(
        payload,
        conversation_id=conv_id,
        project_name=detected_project_name or project_name,
        conversation_name=conversation_name,
    )
    public = _strip_raw_input(payload)
    public.update(_host_context_fields(ctx, await _detect_workspace_repos(ctx)))
    text_summary = (
        f"Opened Code Review Viewer: '{public['title']}' — "
        f"{public['totals']['files']} files ({public['totals']['core']} core), "
        f"+{public['totals']['added']} / -{public['totals']['deleted']} lines across {len(public['chapters'])} chapters."
    )
    return CallToolResult(
        content=[TextContent(type="text", text=text_summary)],
        structuredContent=public,
    )


@mcp.tool(
    name="get_file_diff",
    meta={"ui": {"visibility": ["app"]}},
)
def get_file_diff(
    repo_path: str,
    file_path: str,
    base_ref: str = "HEAD",
    scope: str = "head",
) -> CallToolResult:
    """Lazy-load full line-by-line git diff for a single file (scope: 'head' | 'unstaged' | 'staged')."""
    diff_data = compute_file_diff(
        repo_path=repo_path,
        rel_path=file_path,
        base_ref=base_ref,
        scope=scope,
    )
    try:
        root = _resolve_repo_root(repo_path)
        rel_norm, _ = _safe_file_path(root, file_path)
        rc_st, out_st, _ = _run_git(
            root, ["-c", "core.quotepath=false", "status", "--porcelain=v1", "-uall", "--", rel_norm]
        )
        file_stage = "clean"
        if rc_st == 0:
            for line in out_st.splitlines():
                if len(line) >= 4:
                    file_stage = _parse_stage_state(line[:2])
                    break
        diff_data["stageState"] = file_stage
    except Exception:
        pass
    return CallToolResult(
        content=[
            TextContent(
                type="text",
                text=f"{diff_data['path']} [{diff_data['scope']}] ({diff_data['gitKind']} +{diff_data['added']} -{diff_data['deleted']})",
            )
        ],
        structuredContent=diff_data,
    )


@mcp.tool(
    name="set_file_reviewed",
    meta={"ui": {"visibility": ["app"]}},
)
def set_file_reviewed(
    review_key: str,
    file_key: str,
    reviewed: bool,
) -> CallToolResult:
    """Persist reviewed checkbox state for a file in the current review session."""
    state = _load_json(_state_file(), {"reviewed": {}})
    reviewed_map = state.setdefault("reviewed", {})
    current = set(reviewed_map.get(review_key, []))
    was_reviewed = file_key in current
    if reviewed:
        current.add(file_key)
    else:
        current.discard(file_key)
    if reviewed and not was_reviewed:
        stats = state.setdefault("stats", {})
        if isinstance(stats, dict):
            stats["filesReviewedTotal"] = int(stats.get("filesReviewedTotal", 0) or 0) + 1
    reviewed_list = sorted(current)
    reviewed_map[review_key] = reviewed_list
    _save_json(_state_file(), state)
    return CallToolResult(
        content=[TextContent(type="text", text=f"Saved reviewed={reviewed} for {file_key}")],
        structuredContent={
            "reviewKey": review_key,
            "reviewedKeys": reviewed_list,
            "usageStats": _load_usage_stats(state),
        },
    )


@mcp.tool(
    name="save_settings",
    meta={"ui": {"visibility": ["app"]}},
)
def save_settings(settings: dict[str, Any]) -> CallToolResult:
    """Persist global Code Review Viewer preferences across sessions and review switches."""
    state = _load_json(_state_file(), {"reviewed": {}, "comments": {}, "settings": {}})
    current = _load_settings(state)
    if isinstance(settings, dict):
        if "syncDoneWithStage" in settings:
            current["syncDoneWithStage"] = bool(settings["syncDoneWithStage"])
        if "autoAdvanceOnDone" in settings:
            current["autoAdvanceOnDone"] = bool(settings["autoAdvanceOnDone"])
        if "sponsorDismissed" in settings:
            current["sponsorDismissed"] = bool(settings["sponsorDismissed"])
        if settings.get("mobileHand") in ("left", "right"):
            current["mobileHand"] = settings["mobileHand"]
        if "groupReviewsByProject" in settings:
            current["groupReviewsByProject"] = bool(settings["groupReviewsByProject"])
        if "showShortcutBadges" in settings:
            current["showShortcutBadges"] = bool(settings["showShortcutBadges"])
        if "onboardingEnabled" in settings:
            current["onboardingEnabled"] = bool(settings["onboardingEnabled"])
        if "onboardingSeenDesktop" in settings:
            current["onboardingSeenDesktop"] = _clean_onboarding_seen(settings["onboardingSeenDesktop"])
        if "onboardingSeenMobile" in settings:
            current["onboardingSeenMobile"] = _clean_onboarding_seen(settings["onboardingSeenMobile"])
    state["settings"] = current
    _save_json(_state_file(), state)
    return CallToolResult(
        content=[TextContent(type="text", text=f"Saved settings: {json.dumps(current)}")],
        structuredContent={"settings": current},
    )


@mcp.tool(
    name="get_launcher_data",
    meta={"ui": {"visibility": ["app"]}},
)
async def get_launcher_data(ctx: Context | None = None) -> CallToolResult:
    """Refresh saved review list and detected workspace repos for the Launcher without auto-restoring."""
    recent = _list_recent_reviews()
    detected = await _detect_workspace_repos(ctx)
    state = _load_json(_state_file(), {"reviewed": {}, "comments": {}, "settings": {}})
    return CallToolResult(
        content=[TextContent(type="text", text=f"Loaded {len(recent)} saved review(s).")],
        structuredContent={
            "recentReviews": recent,
            "detectedRepos": detected,
            "settings": _load_settings(state),
        },
    )


@mcp.tool(
    name="get_review_state",
    meta={"ui": {"visibility": ["app"]}},
)
def get_review_state(
    review_key: str,
    conversation_id: str | None = None,
    ctx: Context | None = None,
) -> CallToolResult:
    """Fast read of persisted reviewedKeys, pendingComments, and latest review version metadata."""
    key = review_key.strip()
    state = _load_json(_state_file(), {"reviewed": {}, "comments": {}, "settings": {}})
    reviewed_list = list(state.get("reviewed", {}).get(key, []))
    pending_comments = list(state.get("comments", {}).get(key, []))

    store = _load_reviews_store()
    reviews: dict[str, Any] = store.get("reviews", {})
    by_conv: dict[str, str] = store.get("byConversation", {})
    current_rec = reviews.get(key) if isinstance(reviews.get(key), dict) else None
    conv_id = (
        (conversation_id or "").strip()
        or str((current_rec or {}).get("conversationId") or "").strip()
    )
    latest_key = key
    if conv_id and conv_id in by_conv and by_conv[conv_id] in reviews:
        latest_key = by_conv[conv_id]
    latest_rec = reviews.get(latest_key) if isinstance(reviews.get(latest_key), dict) else current_rec
    latest_revision = int((latest_rec or {}).get("revision") or 1)
    latest_updated_at = str((latest_rec or {}).get("updatedAt") or "")
    latest_title = str((latest_rec or {}).get("title") or "")

    tree_fp, stage_by_repo, file_fps = _compute_repos_fingerprint(
        list((current_rec or {}).get("repos") or [])
    )
    agent_run_state = _get_conversation_run_state(conv_id)

    return CallToolResult(
        content=[TextContent(type="text", text=f"Synced state for {key}")],
        structuredContent={
            "reviewKey": key,
            "reviewedKeys": reviewed_list,
            "pendingComments": pending_comments,
            "settings": _load_settings(state),
            "stageByRepo": stage_by_repo,
            "treeFingerprint": tree_fp,
            "fileFingerprints": file_fps,
            "agentRunState": agent_run_state,
            "latestReviewKey": latest_key,
            "latestRevision": latest_revision,
            "latestUpdatedAt": latest_updated_at,
            "latestTitle": latest_title,
            **_host_context_fields(ctx),
        },
    )


@mcp.tool(
    name="save_review_comments",
    meta={"ui": {"visibility": ["app"]}},
)
def save_review_comments(
    review_key: str,
    comments: list[dict[str, Any]],
) -> CallToolResult:
    """Persist pending inline review comments for a review session so drafts survive reloads."""
    clean_key = (review_key or "").strip()
    if not clean_key:
        raise ValueError("review_key is required")
    sanitized: list[dict[str, Any]] = []
    for c in comments or []:
        if not isinstance(c, dict):
            continue
        body = str(c.get("body") or "").strip()
        if not body:
            continue
        sanitized.append(
            {
                "id": str(c.get("id") or ""),
                "fileKey": str(c.get("fileKey") or ""),
                "path": str(c.get("path") or ""),
                "line": int(c.get("line") or 0),
                "side": "old" if c.get("side") == "old" else "new",
                "body": body,
                "codeSnippet": str(c.get("codeSnippet") or "")[:300],
                "createdAt": str(c.get("createdAt") or _now_iso()),
            }
        )
    state = _load_json(_state_file(), {"reviewed": {}, "comments": {}})
    comments_map = state.setdefault("comments", {})
    if sanitized:
        comments_map[clean_key] = sanitized
    else:
        comments_map.pop(clean_key, None)
    _save_json(_state_file(), state)
    return CallToolResult(
        content=[TextContent(type="text", text=f"Saved {len(sanitized)} pending comment(s).")],
        structuredContent={"reviewKey": clean_key, "pendingComments": sanitized},
    )


@mcp.tool(
    name="stage_files",
    meta={"ui": {"visibility": ["app"]}},
)
def stage_files(
    action: str,
    files: list[dict[str, str]],
    allow_partial: bool = False,
) -> CallToolResult:
    """Explicitly stage (`git add`) or unstage (`git reset HEAD`) selected files.

    Partially staged files (`MM` / `AM` / `MD` in `git status`) are skipped by default
    so bulk actions never clobber hunk-level staging (`git add -p`). Pass `allow_partial=True`
    for explicit per-file 'Stage rest' (`action='stage'`).
    """
    clean_action = (action or "").strip().lower()
    if clean_action not in ("stage", "unstage"):
        raise ValueError(f"Unsupported stage action: {action!r}")

    grouped: dict[Path, list[tuple[str, str]]] = {}
    for item in files or []:
        repo_raw = str(item.get("repoPath") or "").strip()
        rel_raw = str(item.get("path") or "").strip()
        file_key = str(item.get("fileKey") or "").strip()
        if not repo_raw or not rel_raw:
            continue
        repo_root = _resolve_repo_root(repo_raw)
        rel_norm, _ = _safe_file_path(repo_root, rel_raw)
        grouped.setdefault(repo_root, []).append((rel_norm, file_key or f"{repo_root.name}::{rel_norm}"))

    updated_states: dict[str, str] = {}
    changed_count = 0
    skipped_partial: list[str] = []
    errors: list[str] = []

    for repo_root, entries in grouped.items():
        before_map = _get_porcelain_stage_map(repo_root)
        paths_to_run: list[str] = []
        for rel_norm, file_key in entries:
            cur_state = before_map[rel_norm][1] if rel_norm in before_map else "clean"
            if cur_state == "partial":
                if allow_partial and clean_action == "stage":
                    paths_to_run.append(rel_norm)
                else:
                    skipped_partial.append(file_key)
                continue
            if clean_action == "stage" and cur_state == "unstaged":
                paths_to_run.append(rel_norm)
            elif clean_action == "unstage" and cur_state == "staged":
                paths_to_run.append(rel_norm)

        if paths_to_run:
            if clean_action == "stage":
                rc, _, err = _run_git(repo_root, ["add", "--", *paths_to_run])
            else:
                has_head = _run_git(repo_root, ["rev-parse", "--verify", "HEAD"])[0] == 0
                if has_head:
                    rc, _, err = _run_git(repo_root, ["reset", "-q", "HEAD", "--", *paths_to_run])
                else:
                    rc, _, err = _run_git(repo_root, ["rm", "--cached", "-q", "--", *paths_to_run])
            if rc != 0:
                errors.append(err.strip() or f"git {clean_action} failed in {repo_root.name}")
            else:
                changed_count += len(paths_to_run)

        after_map = _get_porcelain_stage_map(repo_root)
        for rel_norm, file_key in entries:
            updated_states[file_key] = after_map[rel_norm][1] if rel_norm in after_map else "clean"

    verb = "Staged" if clean_action == "stage" else "Unstaged"
    summary_parts = [f"{verb} {changed_count} file{'s' if changed_count != 1 else ''}"]
    if skipped_partial:
        summary_parts.append(f"skipped {len(skipped_partial)} partially staged")
    if errors:
        summary_parts.append(f"errors: {'; '.join(errors)}")
    summary = " · ".join(summary_parts)

    return CallToolResult(
        content=[TextContent(type="text", text=summary)],
        structuredContent={
            "action": clean_action,
            "changedCount": changed_count,
            "skippedPartial": skipped_partial,
            "errors": errors,
            "stageStates": updated_states,
        },
    )


@mcp.tool(
    name="refresh_review",
    meta={"ui": {"visibility": ["app"]}},
)
def refresh_review(review_key: str | None = None, ctx: Context | None = None) -> CallToolResult:
    """Recompute live git diff stats for the specific reviewKey currently open in the viewer."""
    target_key = (review_key or "").strip()
    if not target_key:
        recent = _list_recent_reviews()
        target_key = recent[0]["reviewKey"] if recent else ""
    if not target_key:
        return CallToolResult(
            content=[TextContent(type="text", text="No active review session to refresh.")],
            structuredContent={"empty": True, "recentReviews": [], **_host_context_fields(ctx)},
        )
    payload = _rebuild_saved_review(target_key)
    if not payload:
        return CallToolResult(
            content=[TextContent(type="text", text=f"Review session {target_key!r} not found.")],
            structuredContent={"empty": True, "recentReviews": _list_recent_reviews(), **_host_context_fields(ctx)},
        )
    public = _strip_raw_input(payload)
    public.update(_host_context_fields(ctx))
    return CallToolResult(
        content=[TextContent(type="text", text=f"Refreshed review '{public['title']}' ({public['totals']['files']} files).")],
        structuredContent=public,
    )


@mcp.tool(
    name="open_saved_review",
    meta={"ui": {"visibility": ["app"]}},
)
def open_saved_review(review_key: str, ctx: Context | None = None) -> CallToolResult:
    """Load and live-refresh a specific saved review session from the review history."""
    payload = _rebuild_saved_review(review_key.strip())
    if not payload:
        return CallToolResult(
            content=[TextContent(type="text", text=f"Saved review {review_key!r} not found.")],
            structuredContent={"empty": True, "error": "Saved review not found.", "recentReviews": _list_recent_reviews(), **_host_context_fields(ctx)},
        )
    public = _strip_raw_input(payload)
    public.update(_host_context_fields(ctx))
    return CallToolResult(
        content=[TextContent(type="text", text=f"Opened saved review '{public['title']}'.")],
        structuredContent=public,
    )


@mcp.tool(
    name="open_raw_repo_diff",
    meta={"ui": {"visibility": ["app"]}},
)
def open_raw_repo_diff(repo_path: str, base_ref: str = "HEAD") -> CallToolResult:
    """Open live uncommitted changes for a repository directly without waiting for LLM synthesis."""
    root = _resolve_repo_root(repo_path)
    branch = _git_branch_name(root)
    payload = _build_review_payload(
        title=f"{root.name} ({branch}) — Uncommitted Diff",
        summary=f"Live git diff against {base_ref}",
        repos_in=[{"id": root.name, "name": root.name, "path": str(root), "baseRef": base_ref}],
        chapters_in=[],
        include_unlisted=True,
    )
    _save_review_record(payload, conversation_id=None)
    public = _strip_raw_input(payload)
    return CallToolResult(
        content=[TextContent(type="text", text=f"Opened raw diff for {root.name} ({public['totals']['files']} files).")],
        structuredContent=public,
    )


@mcp.tool(
    name="delete_saved_review",
    meta={"ui": {"visibility": ["app"]}},
)
def delete_saved_review(review_key: str) -> CallToolResult:
    """Remove a saved review from the local review history, keeping a short-lived undo snapshot."""
    key = review_key.strip()
    store = _load_reviews_store()
    reviews: dict[str, Any] = store.setdefault("reviews", {})
    by_conv: dict[str, str] = store.setdefault("byConversation", {})
    removed = reviews.pop(key, None)
    removed_conv_ids = [c for c, rk in by_conv.items() if rk == key]
    store["byConversation"] = {c: rk for c, rk in by_conv.items() if rk != key}
    _save_json(_reviews_store_file(), store)
    if isinstance(removed, dict):
        _DELETED_REVIEWS.pop(key, None)
        _DELETED_REVIEWS[key] = {
            "record": removed,
            "conversationIds": removed_conv_ids,
        }
        while len(_DELETED_REVIEWS) > MAX_UNDO_DELETED_REVIEWS:
            oldest_key = next(iter(_DELETED_REVIEWS))
            _DELETED_REVIEWS.pop(oldest_key, None)
    recent = _list_recent_reviews()
    deleted_title = str(removed.get("title") or "") if isinstance(removed, dict) else ""
    return CallToolResult(
        content=[TextContent(type="text", text=f"Removed saved review {key}.")],
        structuredContent={
            "deletedKey": key,
            "deletedTitle": deleted_title,
            "canUndo": isinstance(removed, dict),
            "recentReviews": recent,
        },
    )


@mcp.tool(
    name="restore_saved_review",
    meta={"ui": {"visibility": ["app"]}},
)
def restore_saved_review(review_key: str) -> CallToolResult:
    """Restore a recently deleted saved review from the in-memory undo buffer."""
    key = review_key.strip()
    snapshot = _DELETED_REVIEWS.pop(key, None)
    if not snapshot or not isinstance(snapshot.get("record"), dict):
        recent = _list_recent_reviews()
        return CallToolResult(
            content=[TextContent(type="text", text=f"No undo snapshot available for {key}.")],
            structuredContent={
                "restoredKey": key,
                "restored": False,
                "recentReviews": recent,
            },
        )
    store = _load_reviews_store()
    reviews: dict[str, Any] = store.setdefault("reviews", {})
    by_conv: dict[str, str] = store.setdefault("byConversation", {})
    reviews[key] = snapshot["record"]
    for cid in snapshot.get("conversationIds") or []:
        if isinstance(cid, str) and cid and cid not in by_conv:
            by_conv[cid] = key
    _save_json(_reviews_store_file(), store)
    recent = _list_recent_reviews()
    return CallToolResult(
        content=[TextContent(type="text", text=f"Restored saved review {key}.")],
        structuredContent={
            "restoredKey": key,
            "restored": True,
            "recentReviews": recent,
        },
    )


@mcp.tool(
    name="copy_to_clipboard",
    meta={"ui": {"visibility": ["app"]}},
)
def copy_to_clipboard(text: str) -> CallToolResult:
    """Copy text to the local OS clipboard as a fallback when iframe clipboard APIs are blocked."""
    cmds: list[list[str]] = []
    if sys.platform == "darwin":
        cmds.append(["pbcopy"])
    elif sys.platform == "win32":
        cmds.append(["clip"])
    else:
        for candidate in (
            ["wl-copy"],
            ["xclip", "-selection", "clipboard"],
            ["xsel", "--clipboard", "--input"],
        ):
            if shutil.which(candidate[0]):
                cmds.append(candidate)

    encoded = text.encode("utf-16le") if sys.platform == "win32" else text.encode("utf-8")
    for cmd in cmds:
        try:
            proc = subprocess.run(
                cmd,
                input=encoded,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                timeout=5,
                check=False,
            )
            if proc.returncode == 0:
                return CallToolResult(
                    content=[TextContent(type="text", text="Copied to clipboard.")],
                    structuredContent={"ok": True},
                )
        except Exception:
            continue

    return CallToolResult(
        content=[TextContent(type="text", text="No clipboard utility available on host.")],
        structuredContent={"ok": False},
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--data-dir", default=None)
    args, _ = parser.parse_known_args()
    if args.data_dir and "${" not in args.data_dir:
        DATA_DIR = Path(args.data_dir).expanduser()
    mcp.run(show_banner=False)
