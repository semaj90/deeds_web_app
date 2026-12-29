#!/usr/bin/env python3
"""Safe non-destructive image-to-JPG converter (Pillow 11+, --dry-run by default).

Design rules:
  - Never modifies, renames, or deletes original source files.
  - Inspects magic bytes first: `.jfif`/`.jif`/`.jpeg`/`.jpg` files that already begin with
    JPEG SOI bytes (`FF D8 FF`) are *copied* byte-for-byte to `.jpg` (zero re-encoding loss).
  - Non-JPEG formats (`.tiff`, `.tif`, `.webp`, `.png`, etc.) are decoded via Pillow.
  - Images carrying an alpha channel fail closed (`SKIPPED_ALPHA`) unless `--allow-flatten`
    is explicitly passed (prevents breaking transparent low-poly alpha-cutout cards).
  - Writes a SHA-256 manifest JSON beside the outputs when `--apply` is used.

Usage:
  py -3.13 scripts/convert-images-to-jpg.py --input-dir "$env:USERPROFILE\\Downloads" --output-dir "$env:USERPROFILE\\Downloads\\converted-jpg"
  py -3.13 scripts/convert-images-to-jpg.py --input-dir "$env:USERPROFILE\\Downloads" --output-dir "$env:USERPROFILE\\Downloads\\converted-jpg" --apply
"""
from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path
import shutil
import sys
from typing import Any

from PIL import Image

SUPPORTED_EXTENSIONS = frozenset({".jfif", ".jif", ".jtif", ".tiff", ".tif", ".webp", ".png", ".bmp"})
JPEG_MAGIC = b"\xff\xd8\xff"


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def is_jpeg_bytes(path: Path) -> bool:
    with path.open("rb") as fh:
        return fh.read(3) == JPEG_MAGIC


def has_alpha(img: Image.Image) -> bool:
    if img.mode in ("RGBA", "LA", "PA"):
        alpha = img.getchannel("A")
        lo, _hi = alpha.getextrema()
        return lo < 255
    return "transparency" in img.info


def plan_or_convert(
    input_dir: Path,
    output_dir: Path,
    *,
    apply: bool = False,
    quality: int = 92,
    allow_flatten: bool = False,
    extensions: frozenset[str] = SUPPORTED_EXTENSIONS,
) -> dict[str, Any]:
    if not input_dir.is_dir():
        raise FileNotFoundError(f"Input directory does not exist: {input_dir}")
    if apply:
        output_dir.mkdir(parents=True, exist_ok=True)

    candidates = sorted(
        p for p in input_dir.iterdir()
        if p.is_file() and p.suffix.lower() in extensions
    )

    entries: list[dict[str, Any]] = []
    counts = {
        "copy_jpeg_lossless": 0,
        "transcode_jpg": 0,
        "skipped_alpha": 0,
        "skipped_exists": 0,
        "errors": 0,
    }

    for src in candidates:
        dst = output_dir / f"{src.stem}.jpg"
        if dst.exists() and dst.resolve() != src.resolve():
            counts["skipped_exists"] += 1
            entries.append({"src": str(src), "dst": str(dst), "action": "SKIPPED_EXISTS"})
            continue

        try:
            if is_jpeg_bytes(src):
                action = "COPY_JPEG_LOSSLESS"
                counts["copy_jpeg_lossless"] += 1
                entry: dict[str, Any] = {
                    "src": str(src),
                    "dst": str(dst),
                    "action": action,
                    "src_bytes": src.stat().st_size,
                    "src_sha256": sha256_file(src) if apply else None,
                }
                if apply:
                    shutil.copy2(src, dst)
                    entry["dst_bytes"] = dst.stat().st_size
                    entry["dst_sha256"] = sha256_file(dst)
                entries.append(entry)
                continue

            with Image.open(src) as img:
                alpha_present = has_alpha(img)
                if alpha_present and not allow_flatten:
                    counts["skipped_alpha"] += 1
                    entries.append({
                        "src": str(src),
                        "dst": str(dst),
                        "action": "SKIPPED_ALPHA",
                        "mode": img.mode,
                        "reason": "Alpha channel present; pass --allow-flatten or export WebP/indexed PNG instead.",
                    })
                    continue

                action = "TRANSCODE_JPG"
                counts["transcode_jpg"] += 1
                entry = {
                    "src": str(src),
                    "dst": str(dst),
                    "action": action,
                    "mode": img.mode,
                    "alpha_flattened": bool(alpha_present and allow_flatten),
                    "src_bytes": src.stat().st_size,
                    "src_sha256": sha256_file(src) if apply else None,
                }
                if apply:
                    if alpha_present:
                        bg = Image.new("RGB", img.size, (255, 255, 255))
                        rgba = img.convert("RGBA")
                        bg.paste(rgba, mask=rgba.getchannel("A"))
                        out_img = bg
                    else:
                        out_img = img.convert("RGB")
                    out_img.save(dst, format="JPEG", quality=quality, optimize=True)
                    entry["dst_bytes"] = dst.stat().st_size
                    entry["dst_sha256"] = sha256_file(dst)
                entries.append(entry)
        except Exception as exc:  # noqa: BLE001
            counts["errors"] += 1
            entries.append({"src": str(src), "dst": str(dst), "action": "ERROR", "error": str(exc)})

    report: dict[str, Any] = {
        "schema": "atlas.image-to-jpg-report.v1",
        "mode": "apply" if apply else "dry_run",
        "input_dir": str(input_dir),
        "output_dir": str(output_dir),
        "quality": quality,
        "allow_flatten": allow_flatten,
        "total_candidates": len(candidates),
        "counts": counts,
        "entries": entries,
    }
    if apply:
        manifest_path = output_dir / "conversion-manifest.json"
        manifest_path.write_text(json.dumps(report, indent=2), encoding="utf-8")
        report["manifest_path"] = str(manifest_path)
    return report


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Safe non-destructive image-to-JPG converter (dry-run by default).")
    parser.add_argument("--input-dir", required=True, type=Path)
    parser.add_argument("--output-dir", required=True, type=Path)
    parser.add_argument("--apply", action="store_true", help="Actually write .jpg copies and conversion-manifest.json.")
    parser.add_argument("--quality", type=int, default=92, help="JPEG quality for transcoded non-JPEG inputs (1-100).")
    parser.add_argument("--allow-flatten", action="store_true", help="Allow flattening alpha images onto white RGB.")
    parser.add_argument("--ext", nargs="*", default=None, help="Optional extension allowlist (e.g. .jfif .tiff).")
    args = parser.parse_args(argv)

    if not (1 <= args.quality <= 100):
        print("ERROR: --quality must be between 1 and 100", file=sys.stderr)
        return 2

    exts = (
        frozenset(e.lower() if e.startswith(".") else f".{e.lower()}" for e in args.ext)
        if args.ext
        else SUPPORTED_EXTENSIONS
    )
    report = plan_or_convert(
        args.input_dir,
        args.output_dir,
        apply=args.apply,
        quality=args.quality,
        allow_flatten=args.allow_flatten,
        extensions=exts,
    )
    summary = {k: v for k, v in report.items() if k != "entries"}
    print(json.dumps(summary, indent=2))
    return 0 if report["counts"]["errors"] == 0 else 1


if __name__ == "__main__":
    raise SystemExit(main())
