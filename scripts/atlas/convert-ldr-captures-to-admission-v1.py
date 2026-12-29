#!/usr/bin/env python3
"""Convert verified LDR captures into the input of build-external-doc-admission-envelopes-v1.py.

Writes one folder per page (manifest.json, coordinates.json, raw/<id>.md + .json). It does not fetch, embed or touch
a datastore. Capture verification is the existing load_verified_captures(); this file only translates field names.

  python scripts/atlas/convert-ldr-captures-to-admission-v1.py --capture-manifest docs/.okf/ldr/manifest-<runId>.json
"""
from __future__ import annotations

import argparse
import hashlib
import importlib.util
import json
import re
import sys
from pathlib import Path
from urllib.parse import urlparse

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "python"))

from atlas_external_docs import _normalize_ws  # noqa: E402

_spec = importlib.util.spec_from_file_location("prepare_ldr_vector_corpus", ROOT / "scripts/docs-atlas/prepare-ldr-vector-corpus.py")
_prepare = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_prepare)

FETCHER = "FIRECRAWL_V2"
PRODUCER_REVISION = "ldr-capture-to-admission.v1"
OUTPUT = "docs/.okf/ldr/admission"


def commit_from_title(capture: dict) -> str:
    """The GitHub pages are pinned to a commit: take the full SHA from the captured title and check it against the URL."""
    found = re.search(r" at ([0-9a-f]{40}) ", capture["metadata"]["title"])
    if not found or f"/blob/{found.group(1)[:7]}/" not in capture["url"]:
        raise ValueError(f"PINNED_COMMIT_NOT_PROVEN:{capture['sourceId']}")
    return found.group(1)


def stated_version(capture: dict, sentence: str, version: str) -> str:
    if f"{sentence} {version}" not in capture["markdown"]:
        raise ValueError(f"STATED_VERSION_NOT_IN_CAPTURE:{capture['sourceId']}:{version}")
    return version


def identity(capture: dict) -> dict:
    """Reviewed per-source identity. An unknown source fails; nothing is inferred from the URL alone."""
    source_id = capture["sourceId"]
    if source_id in ("ldr-api-quickstart", "ldr-mcp-server"):
        return {"provider": "LearningCircuit", "product": "local-deep-research", "versionQualification": "EXACT_VERSION",
                "productVersion": commit_from_title(capture), "language": "python", "publisher": "LearningCircuit",
                "authorityClass": "OFFICIAL_PRIMARY"}
    if source_id == "firecrawl-scrape-api":
        return {"provider": "firecrawl", "product": "firecrawl", "versionQualification": "CURRENT_UPSTREAM",
                "language": "http", "publisher": "Firecrawl", "authorityClass": "OFFICIAL_PRIMARY"}
    if source_id == "beautifulsoup-docs":
        # readthedocs copy, not the author's site (crummy.com), and behind it: never OFFICIAL.
        return {"provider": "beautifulsoup", "product": "beautifulsoup4", "versionQualification": "EXACT_VERSION",
                "productVersion": stated_version(capture, "This document covers Beautiful Soup version", "4.8.1"),
                "language": "python", "publisher": "Read the Docs copy", "authorityClass": "COMMUNITY_MIRROR"}
    raise ValueError(f"UNREVIEWED_SOURCE:{source_id}")


def write_once(path: Path, data: bytes) -> str:
    """Archive-never-delete: an existing different file is an error, not something to overwrite."""
    if path.exists():
        if path.read_bytes() != data:
            raise SystemExit(f"REFUSING_TO_OVERWRITE:{path.relative_to(ROOT).as_posix()}")
        return "unchanged"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)
    return "written"


def as_json(value: dict) -> bytes:
    return (json.dumps(value, indent=2, ensure_ascii=False, sort_keys=True) + "\n").encode("utf-8")


def convert(capture: dict) -> str:
    source_id, url, checksum, meta = capture["sourceId"], capture["url"], capture["checksum"], capture["metadata"]
    found = identity(capture)
    revision = f"sha256:{checksum}"
    title = meta["title"]  # the captured page's own title; capture["title"] is only the manifest label
    namespace = f"{OUTPUT}/{source_id}"
    folder = ROOT / namespace
    captured = capture["markdown"].encode("utf-8")
    if hashlib.sha256(captured).hexdigest() != checksum:
        raise ValueError(f"CAPTURE_BYTES_CHANGED:{source_id}")
    source = {
        "source_id": f"ldr:{source_id}", "source_revision": revision, "title": title, "base_urls": [url], "pages": [url],
        "allowed_domains": [urlparse(url).hostname], "authority_class": found["authorityClass"], "default_fetcher": FETCHER,
        "output_namespace": namespace, "maximum_pages": 1, "maximum_depth": 0, "follow_sitemap": False,
        "provider": found["provider"], "product": found["product"], "version_qualification": found["versionQualification"],
        "language": found["language"], "publisher": found["publisher"],
    }
    if "productVersion" in found:
        source["product_version"] = found["productVersion"]
    write_once(folder / "manifest.json", as_json({
        "manifest_revision": f"ldr-admission:{meta['runId']}:{source_id}", "workspace_revision": "NOT_ADMITTED",
        "source_snapshot_revision": f"ldr-run:{meta['runId']}", "producer_revision": PRODUCER_REVISION, "output_root": ".",
        "sources": [source],
    }))
    write_once(folder / "coordinates.json", as_json({"schema": "atlas.external-doc-coordinates.v1", "sources": {f"ldr:{source_id}": found}}))
    write_once(folder / "raw" / f"{source_id}.md", captured)
    return write_once(folder / "raw" / f"{source_id}.json", as_json({
        "source_id": f"ldr:{source_id}", "source_revision": revision, "requested_url": meta["requestedUrl"], "resolved_url": meta["resolvedUrl"],
        "title": title, "fetcher": FETCHER, "raw_checksum": meta["rawChecksum"],
        "normalized_checksum": hashlib.sha256(_normalize_ws(capture["markdown"]).encode("utf-8")).hexdigest(),
        "outgoing_urls": [], "fetched_at": meta["capturedAt"],
        "metadata": {"ldrRunId": meta["runId"], "capturedMarkdownSha256": checksum, "canonicalAuthority": False},
    }))


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--capture-manifest", action="append", required=True)
    args = parser.parse_args()
    for capture in _prepare.load_verified_captures(args.capture_manifest, FETCHER):
        print(f"{convert(capture):9} {OUTPUT}/{capture['sourceId']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
