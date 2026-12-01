#!/usr/bin/env python3
"""Read-only file-count and byte inventory for the Parent Atlas workstation repo.

Counts regular files by top-level directory and by broad storage role, including
hidden, ignored, dependency, environment, temporary, cache, generated, and archive
folders. It reads directory entries and file metadata only; it never opens file
contents, follows symlinks, or changes source data. Output must be a new run-scoped
JSON receipt under the repository's .tmp/review directory.
"""

from __future__ import annotations

import argparse
import json
import os
import stat
import time
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parents[2]
SCHEMA = "atlas.parent-atlas-repo-directory-analysis.v1"

def classify_role(relative_parts: tuple[str, ...]) -> str:
    # The first matching ancestor owns the count: a venv's site-packages remain
    # environment files, and files beneath .tmp remain temporary artifacts.
    for part in (piece.casefold() for piece in relative_parts):
        if part == ".git":
            return "git_internal"
        if part.startswith((".venv", ".python", "python-env", "venv-", "miniforge", "conda-")) or part in {"venv", "env", "conda"}:
            return "python_environments"
        if part in {".tmp", "tmp", "temp", "scratch"}:
            return "temporary"
        if part in {"archive", "archives", "backup", "backups", "deeds_labs", "deeds_lab", "gsd_archives"} or "archive" in part or "backup" in part:
            return "archives_and_backups"
        if part in {"node_modules", "vendor", "site-packages", "dist-packages"}:
            return "dependencies"
        if part in {"generated", "reports", "artifacts", "models", "data"}:
            return "generated_and_data"
        if part in {".svelte-kit", "__pycache__", ".pytest_cache", ".mypy_cache", ".ruff_cache", ".cache", "cache", "build", "dist", "target", "coverage", "test-results", "playwright-report"}:
            return "build_and_cache"
    return "project_and_other"


def scan_tree(root: Path, *, max_files: int = 3_000_000) -> dict[str, Any]:
    root = root.resolve(strict=True)
    started = time.perf_counter()
    top_counts: Counter[str] = Counter()
    top_bytes: Counter[str] = Counter()
    role_counts: Counter[str] = Counter()
    role_bytes: Counter[str] = Counter()
    errors: Counter[str] = Counter()
    errors_by_top: Counter[str] = Counter()
    skipped_symlinks = 0
    is_junction = getattr(os.path, "isjunction", lambda _path: False)
    special_files = 0
    file_count = 0
    byte_count = 0
    stack: list[tuple[Path, tuple[str, ...]]] = [(root, ())]
    truncated = False
    reparse_flag = getattr(stat, "FILE_ATTRIBUTE_REPARSE_POINT", 0x400)

    while stack:
        directory, rel_parts = stack.pop()
        try:
            with os.scandir(directory) as entries:
                for entry in entries:
                    if file_count >= max_files:
                        truncated = True
                        stack.clear()
                        break
                    child_parts = rel_parts + (entry.name,)
                    try:
                        if entry.is_symlink():
                            skipped_symlinks += 1
                            continue
                        if entry.is_dir(follow_symlinks=False):
                            entry_stat = entry.stat(follow_symlinks=False)
                            is_reparse_point = bool(
                                getattr(entry_stat, "st_file_attributes", 0) & reparse_flag
                            )
                            if is_junction(entry.path) or is_reparse_point:
                                skipped_symlinks += 1
                                continue
                            stack.append((Path(entry.path), child_parts))
                            continue
                        if not entry.is_file(follow_symlinks=False):
                            special_files += 1
                            continue
                        size = entry.stat(follow_symlinks=False).st_size
                    except OSError as exc:
                        errors[type(exc).__name__] += 1
                        errors_by_top[child_parts[0] if child_parts else "<root>"] += 1
                        continue

                    file_count += 1
                    byte_count += size
                    top = child_parts[0] if len(child_parts) > 1 else "<root-files>"
                    role = classify_role(child_parts)
                    top_counts[top] += 1
                    top_bytes[top] += size
                    role_counts[role] += 1
                    role_bytes[role] += size
        except OSError as exc:
            errors[type(exc).__name__] += 1
            errors_by_top[rel_parts[0] if rel_parts else "<root>"] += 1

    elapsed = round(time.perf_counter() - started, 3)
    return {
        "schema": SCHEMA,
        "generatedAt": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
        "root": str(root),
        "scope": "filesystem_metadata_only; includes hidden and ignored paths",
        "consistency": "LIVE_FILESYSTEM_SCAN_NOT_ATOMIC",
        "symlinkPolicy": "not_followed",
        "fileContentRead": False,
        "complete": not truncated and not any(name != "FileNotFoundError" for name in errors),
        "racedDisappearanceCount": errors.get("FileNotFoundError", 0),
        "truncatedAtFileLimit": truncated,
        "maxFiles": max_files,
        "fileCount": file_count,
        "regularFileBytes": byte_count,
        "fileCountByTopLevel": dict(sorted(top_counts.items())),
        "bytesByTopLevel": dict(sorted(top_bytes.items())),
        "fileCountByRole": dict(sorted(role_counts.items())),
        "bytesByRole": dict(sorted(role_bytes.items())),
        "skippedLinkOrJunctionCount": skipped_symlinks,
        "skippedSpecialFileCount": special_files,
        "scanErrorCount": sum(errors.values()),
        "scanErrorsByType": dict(sorted(errors.items())),
        "scanErrorsByTopLevel": dict(sorted(errors_by_top.items())),
        "elapsedSeconds": elapsed,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=REPO_ROOT)
    parser.add_argument("--out", required=True, type=Path)
    parser.add_argument("--max-files", type=int, default=3_000_000)
    args = parser.parse_args()
    if args.max_files < 1:
        parser.error("--max-files must be positive")
    output = args.out.resolve()
    review_root = (REPO_ROOT / ".tmp" / "review").resolve()
    try:
        output.relative_to(review_root)
    except ValueError:
        parser.error("--out must be inside repository .tmp/review")
    if output.exists():
        parser.error("--out already exists; choose a new run-scoped path")

    receipt = scan_tree(args.root, max_files=args.max_files)
    output.parent.mkdir(parents=True, exist_ok=True)
    with output.open("x", encoding="utf-8", newline="\n") as handle:
        json.dump(receipt, handle, indent=2, ensure_ascii=False)
        handle.write("\n")
    print(json.dumps({
        "complete": receipt["complete"],
        "fileCount": receipt["fileCount"],
        "regularFileBytes": receipt["regularFileBytes"],
        "roles": receipt["fileCountByRole"],
        "scanErrorCount": receipt["scanErrorCount"],
        "skippedLinkOrJunctionCount": receipt["skippedLinkOrJunctionCount"],
        "elapsedSeconds": receipt["elapsedSeconds"],
        "receipt": output.relative_to(REPO_ROOT).as_posix(),
    }, indent=2))
    return 0 if receipt["complete"] else 2


if __name__ == "__main__":
    raise SystemExit(main())
