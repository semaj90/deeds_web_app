#!/usr/bin/env python3
"""Convert a capture-doc-site-v1.py snapshot into the input of build-external-doc-admission-envelopes-v1.py.

Writes manifest.json, coordinates.json and raw/<page>.md + .json under docs/.okf/<site>/admission/<stamp>. Every page is checked
against the capture checksums. It does not fetch, embed or touch a datastore. No product version is claimed.

  python scripts/atlas/convert-doc-site-capture-to-admission-v1.py --snapshot .okf/docs/qdrant/snapshots/<stamp>
"""
import argparse
import hashlib
import json
import sys
from pathlib import Path
from urllib.parse import urlparse

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "python"))

from atlas_external_docs import _normalize_ws  # noqa: E402

PRODUCER_REVISION = "doc-site-capture-to-admission.v1"
FETCHER = "BEAUTIFULSOUP_HTTP"
# Reviewed per-site identity. An unlisted site fails; nothing is inferred from its URL.
SITES = {
    "qdrant": {"provider": "qdrant", "product": "qdrant", "versionQualification": "CURRENT_UPSTREAM",
               "language": "en", "publisher": "Qdrant", "authorityClass": "OFFICIAL_PRIMARY"},
}


def digest(data: bytes) -> str:
    return "sha256:" + hashlib.sha256(data).hexdigest()


def write_once(path: Path, data: bytes) -> None:
    """Archive-never-delete: an existing different file is an error, not something to overwrite."""
    if path.exists():
        if path.read_bytes() != data:
            raise SystemExit(f"REFUSING_TO_OVERWRITE:{path}")
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)


def as_json(value: dict) -> bytes:
    return (json.dumps(value, indent=2, ensure_ascii=False, sort_keys=True) + "\n").encode("utf-8")


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--snapshot", type=Path, required=True)
    args = parser.parse_args()
    snapshot = args.snapshot.resolve()
    capture_bytes = (snapshot / "manifest.json").read_bytes()
    capture = json.loads(capture_bytes)
    found = SITES.get(capture["site"])
    if not found:
        raise SystemExit(f"UNREVIEWED_SITE:{capture['site']}")

    out = ROOT / "docs/.okf" / capture["site"] / "admission" / snapshot.name
    namespace = out.relative_to(ROOT).as_posix()
    source_id = f"doc-site:{capture['site']}"
    revision = digest(capture_bytes)
    for page in capture["pages"]:
        body = (snapshot / "pages" / f"{page['file']}.md").read_bytes()
        html = (snapshot / "pages" / f"{page['file']}.html").read_bytes()
        if digest(body) != page["markdownSha256"] or digest(html) != page["htmlSha256"]:
            raise SystemExit(f"CAPTURE_BYTES_CHANGED:{page['url']}")
        write_once(out / "raw" / f"{page['file']}.md", body)
        write_once(out / "raw" / f"{page['file']}.json", as_json({
            "source_id": source_id, "source_revision": revision, "requested_url": page["url"], "resolved_url": page["url"],
            "title": page["title"], "fetcher": FETCHER, "raw_checksum": page["htmlSha256"].removeprefix("sha256:"),
            "normalized_checksum": hashlib.sha256(_normalize_ws(body.decode("utf-8")).encode("utf-8")).hexdigest(),
            "outgoing_urls": [], "fetched_at": capture["capturedAt"],
            "metadata": {"captureManifestSha256": revision, "canonicalAuthority": False},
        }))

    urls = [page["url"] for page in capture["pages"]]
    write_once(out / "manifest.json", as_json({
        "manifest_revision": f"doc-site:{capture['site']}:{snapshot.name}", "workspace_revision": "NOT_ADMITTED",
        "source_snapshot_revision": revision, "producer_revision": PRODUCER_REVISION, "output_root": ".",
        "sources": [{
            "source_id": source_id, "source_revision": revision, "title": f"{found['publisher']} documentation",
            "base_urls": [capture["base"]], "pages": urls, "allowed_domains": [urlparse(capture["base"]).hostname],
            "authority_class": found["authorityClass"], "default_fetcher": FETCHER, "output_namespace": namespace,
            "maximum_pages": len(urls), "maximum_depth": 0, "follow_sitemap": False,
            "provider": found["provider"], "product": found["product"],
            "version_qualification": found["versionQualification"], "language": found["language"],
            "publisher": found["publisher"],
        }],
    }))
    write_once(out / "coordinates.json", as_json(
        {"schema": "atlas.external-doc-coordinates.v1", "sources": {source_id: found}}))
    print(json.dumps({"admissionDir": namespace, "pages": len(urls), "sourceRevision": revision}))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
