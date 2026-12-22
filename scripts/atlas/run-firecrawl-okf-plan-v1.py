#!/usr/bin/env python3
"""Keyless-by-default Firecrawl v2 HTTP runner for the .okf official-doc crawl plan.

Security & safety rules:
  - Reads FIRECRAWL_API_KEY from environment ONLY (never CLI args, never saved to disk).
  - Zero npm/npx installs (pure Python stdlib urllib against https://api.firecrawl.dev/v2/scrape).
  - Fails closed if HTTP != 200, success != true, or metadata.statusCode not in 2xx/304.
  - Enforces a C: free-disk guard (>= 5 GiB free) and stages strictly to
    .tmp/atlas/firecrawl-okf-staging/ (never mutates docs/.okf/ or PG18 directly).
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import shutil
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[2]
DEFAULT_PLAN = ROOT / ".tmp" / "atlas" / "wave16-okf-doc-symbol-index-v1" / "firecrawl-crawl-plan.json"
DEFAULT_OUT = ROOT / ".tmp" / "atlas" / "firecrawl-okf-staging"
MIN_FREE_GIB = 5.0
API_URL = "https://api.firecrawl.dev/v2/scrape"


def sha256_bytes(data: bytes) -> str:
    return "sha256:" + hashlib.sha256(data).hexdigest()


def main() -> None:
    ap = argparse.ArgumentParser(description="Safe Firecrawl v2 .okf official-doc staging runner")
    ap.add_argument("--plan", type=Path, default=DEFAULT_PLAN)
    ap.add_argument("--out-dir", type=Path, default=DEFAULT_OUT)
    ap.add_argument("--priority", default="P0", help="Comma-separated priorities to run (e.g. P0 or P0,P1)")
    ap.add_argument("--limit", type=int, default=3, help="Max URLs to scrape per invocation")
    ap.add_argument("--dry-run", action="store_true", help="Print resolved plan without network calls")
    args = ap.parse_args()

    plan = json.loads(args.plan.read_text(encoding="utf-8"))
    allowed_prios = {p.strip().upper() for p in args.priority.split(",") if p.strip()}
    selected = [t for t in plan["targets"] if str(t.get("priority", "")).upper() in allowed_prios][: max(1, args.limit)]

    free_gib = shutil.disk_usage(ROOT.anchor or "/").free / (1024 ** 3)
    if free_gib < MIN_FREE_GIB:
        raise RuntimeError(f"LOW_DISK_FREE:{free_gib:.2f}GiB<{MIN_FREE_GIB}GiB")

    api_key = os.environ.get("FIRECRAWL_API_KEY", "").strip()
    if args.dry_run:
        print(json.dumps({
            "mode": "DRY_RUN",
            "apiKeyPresentInEnv": bool(api_key),
            "diskFreeGiB": round(free_gib, 2),
            "selectedCount": len(selected),
            "targets": selected,
            "outDir": str(args.out_dir.relative_to(ROOT).as_posix()) if args.out_dir.is_relative_to(ROOT) else str(args.out_dir),
            "canonicalAuthority": False,
        }, indent=2))
        return

    if not api_key:
        raise RuntimeError("MISSING_ENV_FIRECRAWL_API_KEY: set $env:FIRECRAWL_API_KEY (rotated key) locally before running without --dry-run")

    args.out_dir.mkdir(parents=True, exist_ok=True)
    receipts: list[dict[str, Any]] = []
    for t in selected:
        url = str(t["url"])
        prod = str(t["product"])
        ver = str(t["version"])
        payload = json.dumps({"url": url, "formats": ["markdown"], "onlyMainContent": True}).encode("utf-8")
        req = urllib.request.Request(
            API_URL,
            data=payload,
            headers={
                "Authorization": f"Bearer {api_key}",
                "Content-Type": "application/json",
            },
            method="POST",
        )
        t0 = time.perf_counter()
        try:
            with urllib.request.urlopen(req, timeout=45) as resp:
                http_status = int(resp.status)
                raw = resp.read()
        except urllib.error.HTTPError as err:
            receipts.append({"product": prod, "version": ver, "url": url, "status": "HTTP_ERROR", "httpStatus": int(err.code)})
            continue
        elapsed_ms = round((time.perf_counter() - t0) * 1000.0, 1)
        body = json.loads(raw.decode("utf-8"))
        data = body.get("data") or {}
        meta = data.get("metadata") or {}
        src_status = int(meta.get("statusCode") or 0)
        ok = http_status == 200 and body.get("success") is True and (200 <= src_status < 300 or src_status == 304)
        md = str(data.get("markdown") or "")
        if not ok or not md.strip():
            receipts.append({
                "product": prod, "version": ver, "url": url,
                "status": "FAILED_CLOSED", "httpStatus": http_status,
                "success": body.get("success"), "sourceStatusCode": src_status,
            })
            continue
        slug = f"{prod}-{ver}".replace("/", "_").replace(" ", "_")
        md_bytes = md.encode("utf-8")
        md_path = args.out_dir / f"{slug}.md"
        md_path.write_bytes(md_bytes)
        receipts.append({
            "product": prod, "version": ver, "url": url,
            "status": "STAGED", "httpStatus": http_status, "sourceStatusCode": src_status,
            "bytes": len(md_bytes), "sha256": sha256_bytes(md_bytes),
            "file": md_path.name, "elapsedMs": elapsed_ms, "canonicalAuthority": False,
        })

    receipt_path = args.out_dir / "receipt.json"
    merged_by_key: dict[str, dict[str, Any]] = {}
    if receipt_path.is_file():
        try:
            prev = json.loads(receipt_path.read_text(encoding="utf-8"))
            for row in prev.get("receipts") or []:
                key = str(row.get("file") or row.get("url") or "")
                if key:
                    merged_by_key[key] = row
        except (OSError, json.JSONDecodeError):
            pass
    for row in receipts:
        key = str(row.get("file") or row.get("url") or "")
        if key:
            merged_by_key[key] = row
    merged_receipts = sorted(merged_by_key.values(), key=lambda r: (str(r.get("product", "")), str(r.get("version", "")), str(r.get("url", ""))))

    manifest = {
        "schema": "atlas.firecrawl-okf-staging-receipt.v1",
        "apiKeyStored": False,
        "canonicalAuthority": False,
        "writes": {"docsOkf": 0, "postgres": 0, "qdrant": 0},
        "lastRunCount": len(receipts),
        "totalMergedReceipts": len(merged_receipts),
        "receipts": merged_receipts,
    }
    receipt_path.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(manifest, indent=2))


if __name__ == "__main__":
    main()
