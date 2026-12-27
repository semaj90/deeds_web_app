#!/usr/bin/env python3
"""File one uploaded coding video into the video library and describe it.

The upload route streams the file to <root>/_uploads first. This step moves it into the library
folder its title names (same drive, so it is a rename), or into _duplicates when the library
already holds the same bytes, and writes a one-entry catalog for the transcript and index
scripts. Nothing is deleted, and the shared catalog is only read.

Usage: py -3.13 -X utf8 scripts/atlas/video_upload_admit_v1.py --staged <file> --name <file name> \
         --sha256 sha256:<hex> --root D:/video-library --job-dir <folder> [--catalog <catalog.jsonl>]
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
import unicodedata
from pathlib import Path

import jsonschema

from video_catalog_v1 import ENTRY_SCHEMA_PATH, REPO, VIDEO_EXTENSIONS, Rules, build_entry, sha256_file

INDEX = "_uploads/index.jsonl"
MAX_STEM = 120


def safe_name(name: str) -> str:
    """A Windows-safe file name that keeps the title readable and the extension lower case."""
    base = unicodedata.normalize("NFKC", name).replace("\\", "/").split("/")[-1]
    stem, extension = os.path.splitext(base)
    extension = extension.lower()
    if extension not in VIDEO_EXTENSIONS:
        raise SystemExit(f"not a video file type: {extension or 'no extension'}")
    stem = re.sub(r'[<>:"/\\|?*\x00-\x1f]', " ", stem)
    stem = re.sub(r"\s+", " ", stem).strip(" .")[:MAX_STEM].strip(" .")
    if not stem or re.fullmatch(r"(?i)con|prn|aux|nul|com\d|lpt\d", stem):
        stem = f"video {stem}".strip()
    return stem + extension


def known_path(root: Path, sha: str, catalog: Path | None) -> str | None:
    """Where the library already holds these bytes, from the catalog and earlier uploads."""
    for source in (catalog, root / INDEX):
        if not source or not source.exists():
            continue
        for line in source.read_text("utf-8").splitlines():
            row = json.loads(line) if line else {}
            if row.get("videoSha256") == sha and (root / row["relativePath"]).is_file():
                return row["relativePath"]
    return None


def free_target(folder: Path, name: str, sha: str) -> Path:
    """A path in folder that holds nothing else: the plain name, else the name plus the checksum."""
    stem, extension = os.path.splitext(name)
    for candidate in (name, f"{stem} ({sha[7:15]}){extension}"):
        target = folder / candidate
        if not target.exists() or sha256_file(target) == sha:
            return target
    raise SystemExit(f"two different files want the name {name}")


def admit(staged: Path, name: str, sha: str, root: Path, rules: Rules, catalog: Path | None = None) -> tuple[Path, bool]:
    """(the library file to work on, whether the library already had it)."""
    name = safe_name(name)
    existing = known_path(root, sha, catalog)
    if existing:
        if staged.is_file():
            spare = free_target(root / "_duplicates", name, sha)
            spare.parent.mkdir(parents=True, exist_ok=True)
            os.replace(staged, spare)
        return root / existing, True
    if sha256_file(staged) != sha:
        raise SystemExit("the staged upload does not match its checksum")
    folder = root / rules.library_for(os.path.splitext(name)[0], name)
    folder.mkdir(parents=True, exist_ok=True)
    target = free_target(folder, name, sha)
    duplicate = target.exists()
    if not duplicate:
        os.replace(staged, target)
    return target, duplicate


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--staged", required=True, type=Path)
    parser.add_argument("--name", required=True)
    parser.add_argument("--sha256", required=True)
    parser.add_argument("--root", required=True, type=Path)
    parser.add_argument("--job-dir", required=True, type=Path)
    parser.add_argument("--catalog", type=Path, default=REPO / ".tmp" / "video-catalog" / "catalog.jsonl")
    args = parser.parse_args()

    root = args.root.resolve()
    rules = Rules()
    target, duplicate = admit(args.staged, args.name, args.sha256, root, rules, args.catalog)
    entry = build_entry(rules, root, target)
    jsonschema.Draft202012Validator(json.loads(ENTRY_SCHEMA_PATH.read_text("utf-8"))).validate(entry)
    args.job_dir.mkdir(parents=True, exist_ok=True)
    (args.job_dir / "catalog.jsonl").write_text(json.dumps(entry, ensure_ascii=False) + "\n", "utf-8")
    (root / INDEX).parent.mkdir(parents=True, exist_ok=True)
    with (root / INDEX).open("a", encoding="utf-8") as index:
        index.write(json.dumps({"videoSha256": entry["videoSha256"],
                                "relativePath": entry["relativePath"]}, ensure_ascii=False) + "\n")
    print(json.dumps({"relativePath": entry["relativePath"], "videoSha256": entry["videoSha256"],
                      "hasAudio": entry["hasAudio"], "durationSeconds": entry["durationSeconds"],
                      "duplicate": duplicate}))
    return 0


if __name__ == "__main__":
    sys.exit(main())
