"""Read-only preview: stage the .okf/docs/dspy snapshot into the Parent Atlas coding bucket.

Reads committed Git blobs (exact bytes, so Windows line-ending conversion cannot break hashes), verifies every
recorded SHA-256, and prints the object plan. It uploads nothing and writes no file.
Usage (repo root): python scripts/atlas/preview-okf-dspy-import-v1.py [snapshot-dir]
"""
from __future__ import annotations

import hashlib
import json
import subprocess
import sys

SNAPSHOT = ".okf/docs/dspy/snapshots/20260928T205007Z-9bd30a9471d9"
BUCKET = "parent-atlas-corpus"


def blobs(paths: list[str]) -> dict[str, bytes | None]:
    """One `git cat-file --batch` call for many HEAD paths."""
    request = "".join(f"HEAD:{p}\n" for p in paths).encode()
    out = subprocess.run(["git", "cat-file", "--batch"], input=request, capture_output=True, check=True).stdout
    result, offset = {}, 0
    for path in paths:
        end = out.index(b"\n", offset)
        header = out[offset:end].split()
        offset = end + 1
        if header[-1] == b"missing":
            result[path] = None
            continue
        size = int(header[2])
        result[path] = out[offset:offset + size]
        offset += size + 1
    return result


def main() -> int:
    snapshot = sys.argv[1] if len(sys.argv) > 1 else SNAPSHOT
    # pages.jsonl is ignored by Git (*.jsonl); the committed manifest carries the same page records.
    manifest_path, receipt_path = f"{snapshot}/manifest.json", f"{snapshot}/receipt.json"
    meta = blobs([manifest_path, receipt_path])
    if meta[manifest_path] is None or meta[receipt_path] is None:
        raise SystemExit("manifest.json or receipt.json is not committed")
    recorded_manifest = json.loads(meta[receipt_path])["manifestSha256"].split(":")[-1]
    if hashlib.sha256(meta[manifest_path]).hexdigest() != recorded_manifest:
        raise SystemExit("manifest.json does not match the receipt")
    rows = json.loads(meta[manifest_path])["pages"]
    wanted = [(r, kind, ref, digest) for r in rows for kind, ref, digest in (
        ("rawHtml", r["artifactRefs"]["rawHtml"], r["rawHtmlSha256"]),
        ("normalizedText", r["artifactRefs"]["normalizedText"], r["normalizedTextSha256"]))]
    found = blobs([f"{snapshot}/{ref}" for _, _, ref, _ in wanted])
    problems, objects, total = [], {}, 0
    for row, kind, ref, digest in wanted:
        data = found[f"{snapshot}/{ref}"]
        expected = digest.split(":")[-1]
        if data is None:
            problems.append(f"missing {ref}")
        elif hashlib.sha256(data).hexdigest() != expected:
            problems.append(f"hash mismatch {ref}")
        else:
            key = f"docs/dspy/{snapshot.rsplit('/', 1)[-1]}/{ref}"
            objects[key] = len(data)
    total = sum(objects.values())
    print(json.dumps({
        "schema": "atlas.okf-dspy-import-preview.v1",
        "writesPerformed": False,
        "snapshot": snapshot,
        "gitCommit": subprocess.run(["git", "rev-parse", "HEAD"], capture_output=True, text=True, check=True).stdout.strip(),
        "pages": len(rows),
        "manifestMatchesReceipt": True,
        "uniqueUrls": len({r["canonicalUrl"] for r in rows}),
        "filesChecked": len(wanted),
        "filesVerified": len(wanted) - len(problems),
        "problems": problems[:10],
        "targetBucket": BUCKET,
        "objectsPlanned": len(objects),
        "bytesPlanned": total,
        "sampleKeys": sorted(objects)[:3],
        "rollback": "Before upload, list the target prefix and refuse unless it is empty; record every uploaded key in a "
                    "receipt; rollback removes only keys in that receipt whose stored hash still matches.",
        "admissionState": "LOCAL_UNADMITTED (unchanged by this preview; licence and reuse not reviewed)",
    }, indent=2))
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
