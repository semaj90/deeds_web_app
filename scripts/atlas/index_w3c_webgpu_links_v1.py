#!/usr/bin/env python3
"""Build a deterministic, timestamped link-occurrence index for a captured W3C WebGPU page.

This indexes the captured page only. It does not crawl destinations or admit records.
"""
from __future__ import annotations

import argparse
import hashlib
import json
from collections import Counter
from pathlib import Path
from urllib.parse import unquote, urljoin, urlparse

from bs4 import BeautifulSoup


SCHEMA = "atlas.w3c-webgpu-link-index.v1"


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def index_webgpu_links_v1(html_path: Path, metadata_path: Path) -> tuple[list[dict], dict, list[dict]]:
    raw = html_path.read_bytes()
    page = json.loads(metadata_path.read_text(encoding="utf-8"))
    observed_sha = sha256(raw)
    if observed_sha != page.get("sha256"):
        raise ValueError("captured HTML checksum does not match source metadata")
    page_url = str(page["url"])
    page_paths = {urlparse(page_url).path}
    pinned_url = str(page.get("pinnedUrl") or "")
    if pinned_url:
        page_paths.add(urlparse(pinned_url).path)
    soup = BeautifulSoup(raw, "lxml")
    page_title = soup.title.get_text(" ", strip=True) if soup.title else "WebGPU specification"
    section_nodes = soup.select("h1[id],h2[id],h3[id],h4[id],h5[id],h6[id]")
    ids = {str(node.get("id")) for node in soup.select("[id]") if node.get("id")}
    current_section = "document"
    records: list[dict] = []
    destination_rows: dict[str, dict] = {}
    missing_fragments: Counter[str] = Counter()
    kinds: Counter[str] = Counter()
    external_hosts: Counter[str] = Counter()

    # Walk document order so every occurrence retains the nearest preceding heading.
    all_nodes = soup.select("h1[id],h2[id],h3[id],h4[id],h5[id],h6[id],a[href]")
    for node in all_nodes:
        if node.name.startswith("h") and node.get("id"):
            current_section = str(node["id"])
            continue
        href = str(node.get("href", "")).strip()
        if not href:
            continue
        resolved = urljoin(page_url, href)
        parsed = urlparse(resolved)
        if parsed.scheme == "mailto":
            kind = "mailto"
        elif parsed.netloc and parsed.netloc.lower() == urlparse(page_url).netloc.lower():
            kind = "same_page" if parsed.path in page_paths else "same_origin_other"
        elif parsed.scheme in {"http", "https"}:
            kind = "external"
        else:
            kind = "other"
        fragment = unquote(parsed.fragment)
        fragment_ok = (not fragment or fragment in ids) if kind == "same_page" else None
        if fragment and kind == "same_page" and not fragment_ok:
            missing_fragments[fragment] += 1
        if kind == "external":
            external_hosts[parsed.netloc.lower()] += 1
        kinds[kind] += 1
        text = " ".join(node.get_text(" ", strip=True).split())
        occurrence = len(records)
        rec = {
            "schema": SCHEMA,
            "linkId": "sha256:" + sha256(f"{observed_sha}\n{occurrence}\n{current_section}\n{href}\n{text}".encode("utf-8")),
            "occurrenceOrdinal": occurrence,
            "titleId": "w3c:webgpu:" + current_section,
            "sourceUrl": page_url,
            "resolvedUrl": resolved,
            "href": href,
            "linkText": text[:500],
            "sectionAnchor": current_section,
            "kind": kind,
            "fragment": fragment or None,
            "fragmentResolved": fragment_ok,
            "documentDate": page.get("lastModified"),
            "observedAt": page.get("observedAt"),
            "sourceSha256": "sha256:" + observed_sha,
            "authority": "PROPOSAL_ONLY",
        }
        records.append(rec)
        grouped = destination_rows.setdefault(resolved, {
            "schema": SCHEMA + ".destination",
            "destinationId": "sha256:" + sha256(f"{observed_sha}\n{resolved}".encode("utf-8")),
            "sourceUrl": page_url,
            "resolvedUrl": resolved,
            "kind": kind,
            "fragment": fragment or None,
            "documentDate": page.get("lastModified"),
            "observedAt": page.get("observedAt"),
            "sourceSha256": "sha256:" + observed_sha,
            "occurrenceCount": 0,
            "linkedFromAnchors": [],
            "linkTextSamples": [],
            "authority": "PROPOSAL_ONLY",
        })
        grouped["occurrenceCount"] += 1
        if current_section not in grouped["linkedFromAnchors"]:
            grouped["linkedFromAnchors"].append(current_section)
        if text and text not in grouped["linkTextSamples"] and len(grouped["linkTextSamples"]) < 5:
            grouped["linkTextSamples"].append(text[:200])

    report = {
        "schema": SCHEMA + ".receipt",
        "pageTitle": page_title,
        "sourceUrl": page_url,
        "documentDate": page.get("lastModified"),
        "observedAt": page.get("observedAt"),
        "sourceSha256": "sha256:" + observed_sha,
        "linkOccurrences": len(records),
        "uniqueResolvedUrls": len({r["resolvedUrl"] for r in records}),
        "kindCounts": dict(sorted(kinds.items())),
        "externalHostsByOccurrence": dict(external_hosts.most_common()),
        "unresolvedSameOriginFragmentOccurrences": sum(missing_fragments.values()),
        "unresolvedFragments": dict(missing_fragments.most_common()),
        "recordsAuthority": "PROPOSAL_ONLY",
        "canonicalAuthority": False,
        "writesPerformed": False,
        "externalDestinationsFetched": False,
    }
    report["uniqueDestinations"] = len(destination_rows)
    return records, report, list(destination_rows.values())


def compare_webgpu_destination_snapshots_v1(previous: list[dict], current: list[dict]) -> dict:
    """Compare captured destination identities without treating one capture as a time series."""
    old = {str(row["resolvedUrl"]): row for row in previous}
    new = {str(row["resolvedUrl"]): row for row in current}
    added = sorted(new.keys() - old.keys())
    removed = sorted(old.keys() - new.keys())
    retained = sorted(old.keys() & new.keys())
    old_hashes = {str(row.get("sourceSha256")) for row in previous}
    new_hashes = {str(row.get("sourceSha256")) for row in current}
    return {
        "schema": SCHEMA + ".temporal-delta",
        "comparisonStatus": "COMPARABLE_CAPTURE_REVISIONS" if old and new and old_hashes != new_hashes else "NO_COMPARABLE_PRIOR_SNAPSHOT",
        "previousSourceRevisions": sorted(old_hashes),
        "currentSourceRevisions": sorted(new_hashes),
        "addedDestinationCount": len(added),
        "removedDestinationCount": len(removed),
        "retainedDestinationCount": len(retained),
        "addedDestinations": added,
        "removedDestinations": removed,
        "retainedDestinations": retained,
        "temporalAuthority": "OBSERVED_CAPTURE_DELTA_ONLY",
        "authority": "PROPOSAL_ONLY",
        "writesPerformed": False,
    }


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--html", type=Path, required=True)
    parser.add_argument("--metadata", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    records, report, destinations = index_webgpu_links_v1(args.html, args.metadata)
    args.out.mkdir(parents=True, exist_ok=True)
    jsonl = args.out / "webgpu-link-occurrences-v1.jsonl"
    payload = "".join(json.dumps(row, ensure_ascii=False, sort_keys=True) + "\n" for row in records).encode("utf-8")
    jsonl.write_bytes(payload)
    destination_path = args.out / "webgpu-link-destinations-v1.jsonl"
    destination_payload = "".join(json.dumps(row, ensure_ascii=False, sort_keys=True) + "\n" for row in destinations).encode("utf-8")
    destination_path.write_bytes(destination_payload)
    report["indexPath"] = str(jsonl)
    report["indexSha256"] = "sha256:" + sha256(payload)
    report["destinationIndexPath"] = str(destination_path)
    report["destinationIndexSha256"] = "sha256:" + sha256(destination_payload)
    report_path = args.out / "webgpu-link-index-receipt-v1.json"
    report_path.write_text(json.dumps(report, ensure_ascii=False, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    print(json.dumps(report, ensure_ascii=False, sort_keys=True))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
