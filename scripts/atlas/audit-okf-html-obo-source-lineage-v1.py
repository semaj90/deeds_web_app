#!/usr/bin/env python3
"""Read-only byte-lineage audit for .okf HTML and OBO sources in a chunk plan."""
from __future__ import annotations

import argparse
import hashlib
import json
import sys
from collections import Counter
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "python"))

from atlas_graph_runtime.okf_html_hypergraph_extractor_v1 import extract_okf_html_packet_v1  # noqa: E402
from atlas_graph_runtime.obo_taxonomy_topk_helpers_v1 import build_obo_term_source_evidence_v1, parse_obo_terms_v1  # noqa: E402


def sha256(data: bytes) -> str:
    return "sha256:" + hashlib.sha256(data).hexdigest()


def audit(plan_path: Path) -> dict[str, Any]:
    plan = json.loads(plan_path.read_text(encoding="utf-8"))
    okf_root = ROOT / ".okf"
    rows = plan.get("sources")
    if not isinstance(rows, list):
        raise ValueError("CHUNK_PLAN_SOURCES_MISSING")
    planned: dict[str, dict[str, Any]] = {}
    for row in rows:
        source_ref = row.get("sourceRef")
        if not isinstance(source_ref, str) or not source_ref.startswith("workspace:"):
            raise ValueError("CHUNK_PLAN_SOURCE_REF_INVALID")
        relative = source_ref.removeprefix("workspace:")
        if relative in planned:
            raise ValueError("CHUNK_PLAN_SOURCE_REF_DUPLICATE")
        planned[relative] = row

    inventory = sorted(p for p in okf_root.rglob("*") if p.is_file())
    extension_counts = Counter(p.suffix.lower() or "[no extension]" for p in inventory)
    html_files = [p for p in inventory if p.suffix.lower() in {".html", ".htm"}]
    obo_files = [p for p in inventory if p.suffix.lower() == ".obo"]
    html_spans = html_candidates = html_summaries = 0
    obo_terms = 0
    oaklib_term_matches = 0
    oaklib_label_matches = 0
    oaklib_rows: list[dict[str, Any]] = []
    checked_sources: list[dict[str, Any]] = []
    failures: list[dict[str, str]] = []

    for path in [*html_files, *obo_files]:
        relative = path.relative_to(okf_root).as_posix()
        source_ref = "workspace:" + relative
        raw = path.read_bytes()
        digest = sha256(raw)
        planned_row = planned.get(relative)
        if planned_row is None:
            failures.append({"sourceRef": source_ref, "reason": "SOURCE_MISSING_FROM_CHUNK_PLAN"})
            continue
        planned_digest = planned_row.get("sourceRevision")
        if planned_digest not in {digest, digest.removeprefix("sha256:")}:
            failures.append({"sourceRef": source_ref, "reason": "SOURCE_REVISION_DIFFERS_FROM_PLAN"})
            continue

        if path.suffix.lower() in {".html", ".htm"}:
            packet = extract_okf_html_packet_v1(path, repo_root=ROOT).model_dump()
            if packet.get("sourceRef") != source_ref or packet.get("sourceSha256") != digest:
                failures.append({"sourceRef": source_ref, "reason": "HTML_SOURCE_IDENTITY_MISMATCH"})
                continue
            spans = packet.get("evidenceSpans", [])
            span_ids = {span.get("spanId") for span in spans}
            for span in spans:
                start, end = span.get("startByte"), span.get("endByte")
                if not isinstance(start, int) or not isinstance(end, int) or start < 0 or end <= start or end > len(raw):
                    failures.append({"sourceRef": source_ref, "reason": "HTML_SPAN_OUT_OF_BOUNDS"})
                    break
                exact = raw[start:end]
                try:
                    decoded = exact.decode("utf-8", errors="strict")
                except UnicodeDecodeError:
                    failures.append({"sourceRef": source_ref, "reason": "HTML_SPAN_NOT_UTF8_ALIGNED"})
                    break
                if decoded != span.get("text") or sha256(exact) != span.get("spanSha256"):
                    failures.append({"sourceRef": source_ref, "reason": "HTML_SPAN_BYTES_OR_HASH_MISMATCH"})
                    break
                if span.get("sourceRef") != source_ref or span.get("sourceRevision") != digest:
                    failures.append({"sourceRef": source_ref, "reason": "HTML_SPAN_SOURCE_BINDING_MISMATCH"})
                    break
            if packet.get("unboundTextNodeCount", 0) != 0:
                failures.append({"sourceRef": source_ref, "reason": "HTML_HAS_UNBOUND_TEXT_NODES"})
            if not set(packet.get("summaryEvidenceSpanIds", [])) <= span_ids:
                failures.append({"sourceRef": source_ref, "reason": "HTML_SUMMARY_CITATION_UNRESOLVED"})
            for candidate in packet.get("candidates", []):
                refs = set(candidate.get("sourceEvidenceSpanIds", []))
                if not refs <= span_ids or (candidate.get("status") == "PROPOSED" and not refs):
                    failures.append({"sourceRef": source_ref, "reason": "HTML_CANDIDATE_CITATION_UNRESOLVED"})
            html_spans += len(spans)
            html_candidates += len(packet.get("candidates", []))
            html_summaries += len(packet.get("summaryEvidenceSpanIds", []))
            checked_sources.append({"sourceRef": source_ref, "sourceRevision": digest, "evidenceSpanCount": len(spans), "unboundTextNodeCount": packet.get("unboundTextNodeCount", 0)})
        else:
            evidence = build_obo_term_source_evidence_v1(path, repo_root=ROOT)
            if evidence.get("sourceRef") != source_ref or evidence.get("sourceRevision") != digest:
                failures.append({"sourceRef": source_ref, "reason": "OBO_SOURCE_IDENTITY_MISMATCH"})
                continue
            for term in evidence.get("terms", []):
                start, end = term.get("startByte"), term.get("endByte")
                exact = raw[start:end] if isinstance(start, int) and isinstance(end, int) and 0 <= start < end <= len(raw) else b""
                if not exact or sha256(exact) != term.get("spanSha256") or exact.decode("utf-8", errors="strict") != term.get("sourceText"):
                    failures.append({"sourceRef": source_ref, "reason": "OBO_TERM_SPAN_BYTES_OR_HASH_MISMATCH"})
                    break
                if term.get("sourceRevision") != digest or term.get("sourceRef") != source_ref:
                    failures.append({"sourceRef": source_ref, "reason": "OBO_TERM_SOURCE_BINDING_MISMATCH"})
                    break
            try:
                from oaklib import get_adapter
            except ImportError as exc:
                raise RuntimeError("OAKLIB_REQUIRED_FOR_ONTOLOGY_CROSSCHECK") from exc
            adapter = get_adapter("pronto:" + str(path.resolve()))
            oak_entities = {str(entity) for entity in adapter.entities()}
            parsed_terms = parse_obo_terms_v1(path)
            unmatched_ids = sorted(set(parsed_terms) - oak_entities)
            label_mismatches = []
            for ontology_id, parsed in parsed_terms.items():
                try:
                    oak_label = adapter.label(ontology_id)
                except Exception:
                    oak_label = None
                if oak_label is not None and str(oak_label) != parsed.name:
                    label_mismatches.append(ontology_id)
            if unmatched_ids or label_mismatches:
                failures.append({"sourceRef": source_ref, "reason": "OBO_OAKLIB_TERM_OR_LABEL_MISMATCH"})
            oaklib_term_matches += len(parsed_terms) - len(unmatched_ids)
            oaklib_label_matches += len(parsed_terms) - len(label_mismatches)
            oaklib_rows.append({
                "sourceRef": source_ref,
                "parsedTermCount": len(parsed_terms),
                "oaklibEntityCount": len(oak_entities),
                "matchedTermIds": len(parsed_terms) - len(unmatched_ids),
                "matchedLabels": len(parsed_terms) - len(label_mismatches),
                "unmatchedIds": unmatched_ids,
                "labelMismatches": label_mismatches,
            })
            obo_terms += evidence.get("termCount", 0)
            checked_sources.append({"sourceRef": source_ref, "sourceRevision": digest, "termCount": evidence.get("termCount", 0)})

    return {
        "schema": "atlas.okf-html-obo-source-lineage-audit.v1",
        "status": "PASS_READ_ONLY" if not failures else "FAILED_CLOSED",
        "authority": "PROPOSAL_ONLY",
        "canonicalAuthority": False,
        "writesPerformed": False,
        "sourceManifestRevision": plan.get("sourceManifestRevision"),
        "chunkPlanSourceCount": len(rows),
        "okfPhysicalFileCount": len(inventory),
        "okfExtensionCounts": dict(sorted(extension_counts.items())),
        "htmlSourceCount": len(html_files),
        "oboSourceCount": len(obo_files),
        "exactPlanRevisionJoins": len(checked_sources),
        "htmlEvidenceSpanCount": html_spans,
        "htmlCandidateCount": html_candidates,
        "htmlSummaryCitationCount": html_summaries,
        "oboTermCount": obo_terms,
        "oaklibTermIdMatches": oaklib_term_matches,
        "oaklibLabelMatches": oaklib_label_matches,
        "oaklibSourceChecks": oaklib_rows,
        "checkedSources": checked_sources,
        "failures": failures,
    }


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--plan", type=Path, required=True)
    parser.add_argument("--report", type=Path, required=True)
    args = parser.parse_args()
    result = audit(args.plan)
    args.report.parent.mkdir(parents=True, exist_ok=True)
    args.report.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({k: v for k, v in result.items() if k not in {"checkedSources", "failures"}}, ensure_ascii=False, indent=2))
    if result["failures"]:
        print(json.dumps({"failures": result["failures"][:20]}, ensure_ascii=False, indent=2))
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
