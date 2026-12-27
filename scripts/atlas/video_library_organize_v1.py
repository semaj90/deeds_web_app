"""Move cataloged videos into domain libraries, chosen from their titles.

Dry-run by default. With --apply each file is copied, the copy is re-read and compared
with the catalog SHA-256, and only then is the original removed. Every move is appended
to <dest>/move-manifest.jsonl first-in, so it can be reversed. Videos inside subfolders
of the source (extracted projects, datasets) are left where they are.

Usage: py -3.13 -X utf8 scripts/atlas/video_library_organize_v1.py --source <folder> \
         --catalog <catalog.jsonl> --dest <folder> [--apply]
       py -3.13 -X utf8 scripts/atlas/video_library_organize_v1.py --refile --dest <folder> [--apply]

--refile re-places the videos in <dest>/unsorted using the current rules. It only
renames inside <dest>, never overwrites, and appends to the same manifest.
"""
import argparse
import datetime
import json
import os
import shutil
import sys
from collections import defaultdict
from pathlib import Path

from video_catalog_v1 import Rules, sha256_file

MIN_FREE_BYTES = 3 * 1024**3
SPEED_RANGE = (7.8, 6.4)  # measured audio-seconds per CPU wall-second on one sample video


def plan_moves(rules: Rules, entries: list) -> list:
    """(entry, relative destination) for every top-level video; extra copies go to _duplicates."""
    top = [e for e in entries if "/" not in e["relativePath"]]
    seen, moves, taken = set(), [], set()
    for entry in sorted(top, key=lambda e: (e["videoSha256"], len(e["relativePath"]), e["relativePath"])):
        name = entry["relativePath"]
        if entry["videoSha256"] in seen:
            folder = "_duplicates"
        else:
            folder = rules.library_for(entry["title"], name)
            seen.add(entry["videoSha256"])
        target = f"{folder}/{name}"
        if target.lower() in taken:
            raise SystemExit(f"two files would land on {target}")
        taken.add(target.lower())
        moves.append((entry, target))
    return moves


def size_report(moves: list) -> str:
    groups = defaultdict(lambda: {"videos": 0, "bytes": 0, "seconds": 0.0, "audioSeconds": 0.0})
    for entry, target in moves:
        row = groups[target.split("/")[0]]
        row["videos"] += 1
        row["bytes"] += entry["byteLength"]
        row["seconds"] += entry["durationSeconds"] or 0
        row["audioSeconds"] += (entry["durationSeconds"] or 0) if entry["hasAudio"] else 0
    lines = ["| Library | Videos | GB | Hours | CPU hours to transcribe |", "|---|---|---|---|---|"]
    total = defaultdict(float)
    for name, row in sorted(groups.items(), key=lambda item: -item[1]["audioSeconds"]):
        for key, value in row.items():
            total[key] += value
        lines.append(_row(name, row))
    lines.append(_row("**Total**", total))
    return "\n".join(lines) + "\n"


def _row(name: str, row: dict) -> str:
    low, high = (row["audioSeconds"] / 3600 / speed for speed in SPEED_RANGE)
    return (f"| {name} | {int(row['videos'])} | {row['bytes'] / 1e9:.1f} | "
            f"{row['seconds'] / 3600:.1f} | {low:.1f}-{high:.1f} |")


def move_one(source: Path, target: Path, expected_sha: str) -> None:
    """Copy, verify by re-reading the copy, then remove the original."""
    target.parent.mkdir(parents=True, exist_ok=True)
    if not (target.exists() and sha256_file(target) == expected_sha):
        if target.exists():
            raise OSError("a different file is already at the destination")
        partial = target.with_name(target.name + ".partial")
        shutil.copy2(source, partial)
        if sha256_file(partial) != expected_sha:
            raise OSError("copy does not match the catalog checksum; original kept")
        partial.rename(target)
    os.remove(source)


def plan_refile(rules: Rules, entries: list) -> list:
    """(entry, new relative path) for unsorted videos the rules can now place."""
    moves = []
    for entry in entries:
        current = entry["relativePath"]
        if not current.startswith("unsorted/"):
            continue
        name = current.split("/", 1)[1]
        folder = rules.library_for(entry["title"], name)
        if folder != "unsorted":
            moves.append((entry, f"{folder}/{name}"))
    return moves


def refile(dest: Path, apply: bool) -> int:
    catalog = dest / "catalog.jsonl"
    entries = [json.loads(line) for line in catalog.read_text("utf-8").splitlines() if line]
    moves = plan_refile(Rules(), entries)
    for entry, target in moves:
        print(f"{target.rsplit('/', 1)[0]:<24} {entry['title']}")
    left = sum(e["relativePath"].startswith("unsorted/") for e in entries) - len(moves)
    print(f"refile={len(moves)} still_unsorted={left}")
    if not apply:
        return 0
    failed = []
    with (dest / "move-manifest.jsonl").open("a", encoding="utf-8") as manifest:
        for entry, relative in moves:
            source, target = dest / entry["relativePath"], dest / relative
            try:
                target.parent.mkdir(parents=True, exist_ok=True)
                if target.exists():
                    raise OSError("a file is already at the destination")
                os.rename(source, target)
            except OSError as error:
                failed.append({"file": entry["relativePath"], "error": str(error)})
                continue
            manifest.write(json.dumps({
                "from": str(source), "to": str(target), "sha256": entry["videoSha256"],
                "bytes": entry["byteLength"],
                "movedAt": datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds"),
            }, ensure_ascii=False) + "\n")
            entry["relativePath"] = relative
    partial = catalog.with_suffix(".partial")
    partial.write_text("".join(json.dumps(e, ensure_ascii=False) + "\n" for e in entries), "utf-8")
    os.replace(partial, catalog)
    report = size_report([(e, e["relativePath"]) for e in entries])
    (dest / "SIZES.md").write_text("# Video libraries\n\n" + report, "utf-8")
    print(json.dumps({"refiled": len(moves) - len(failed), "failed": failed}, indent=2, ensure_ascii=False))
    return 1 if failed else 0


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--source", type=Path)
    parser.add_argument("--catalog", type=Path)
    parser.add_argument("--refile", action="store_true")
    parser.add_argument("--dest", required=True, type=Path)
    parser.add_argument("--apply", action="store_true")
    args = parser.parse_args()
    if args.refile:
        return refile(args.dest, args.apply)
    if not (args.source and args.catalog):
        parser.error("--source and --catalog are required unless --refile")

    entries = [json.loads(line) for line in args.catalog.read_text("utf-8").splitlines() if line]
    moves = plan_moves(Rules(), entries)
    needed = sum(e["byteLength"] for e, _ in moves)
    anchor = Path(args.dest.anchor)
    free = shutil.disk_usage(anchor).free
    longest = max(len(str(args.dest / t)) for _, t in moves)
    print(size_report(moves))
    print(f"files={len(moves)} left_in_subfolders={len(entries) - len(moves)} "
          f"need_GB={needed / 1e9:.1f} free_GB={free / 1e9:.1f} longest_path={longest}")
    if not args.apply:
        return 0
    if free - needed < MIN_FREE_BYTES:
        raise SystemExit("not enough free space on the destination")

    args.dest.mkdir(parents=True, exist_ok=True)
    moved, failed = [], []
    with (args.dest / "move-manifest.jsonl").open("a", encoding="utf-8") as manifest:
        for number, (entry, relative) in enumerate(moves, 1):
            source, target = args.source / entry["relativePath"], args.dest / relative
            try:
                if shutil.disk_usage(anchor).free - entry["byteLength"] < MIN_FREE_BYTES:
                    raise OSError("destination is nearly full; original kept")
                move_one(source, target, entry["videoSha256"])
            except OSError as error:
                failed.append({"file": entry["relativePath"], "error": str(error)})
                continue
            manifest.write(json.dumps({
                "from": str(source), "to": str(target), "sha256": entry["videoSha256"],
                "bytes": entry["byteLength"],
                "movedAt": datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds"),
            }, ensure_ascii=False) + "\n")
            manifest.flush()
            moved.append((entry, relative))
            if number % 100 == 0:
                print(f"{number}/{len(moves)}", file=sys.stderr, flush=True)

    # A catalog for the new location: same checksums, new paths, root = dest.
    (args.dest / "catalog.jsonl").write_text(
        "".join(json.dumps({**e, "relativePath": t}, ensure_ascii=False) + "\n" for e, t in moved), "utf-8"
    )
    if moved:
        (args.dest / "SIZES.md").write_text("# Video libraries\n\n" + size_report(moved), "utf-8")
    print(json.dumps({"moved": len(moved), "failed": len(failed), "failures": failed[:20]}, indent=2, ensure_ascii=False))
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
