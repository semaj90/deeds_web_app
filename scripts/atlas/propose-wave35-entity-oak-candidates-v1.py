"""Resolve source-grounded entity mentions against local OAK labels, proposal-only."""
from __future__ import annotations

import argparse
import hashlib
import json
import time
import urllib.request
from pathlib import Path
from typing import Any


def sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def post_json(url: str, value: dict[str, Any], timeout: float) -> dict[str, Any]:
    payload = json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    request = urllib.request.Request(url, data=payload, headers={"Content-Type": "application/json"}, method="POST")
    with urllib.request.urlopen(request, timeout=timeout) as response:
        if response.status != 200:
            raise RuntimeError(f"HTTP_STATUS_{response.status}")
        return json.loads(response.read().decode("utf-8"))


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--entities", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--base-url", default="http://127.0.0.1:8095")
    parser.add_argument("--max-terms", type=int, default=512)
    parser.add_argument("--timeout", type=float, default=30)
    args = parser.parse_args()
    if not 1 <= args.max_terms <= 512 or not 1 <= args.timeout <= 60:
        raise ValueError("BOUNDED_OAK_LOOKUP_REQUIRED")
    source_bytes = args.entities.read_bytes()
    source = json.loads(source_bytes.decode("utf-8"))
    if source.get("writesPerformed") is not False or source.get("productionAdmission") is not False:
        raise ValueError("PROPOSAL_ONLY_ENTITY_INPUT_REQUIRED")
    all_terms = sorted({mention["text"] for row in source["rows"] for mention in row["mentions"]
                        if isinstance(mention.get("text"), str) and len(mention["text"].strip()) >= 2})
    terms: list[str] = []
    skipped: dict[str, str] = {}
    for term in all_terms:
        if len(terms) >= args.max_terms:
            skipped[term] = "QUERY_BUDGET_EXCEEDED"
        elif len(term) > 512 or any(ord(char) < 32 for char in term):
            skipped[term] = "OAK_QUERY_TERM_CONSTRAINT"
        else:
            terms.append(term)
    results: dict[str, dict[str, Any]] = {}
    batches: list[dict[str, Any]] = []
    ontology_revision: str | None = None
    producer_revision: str | None = None
    started = time.perf_counter()
    for offset in range(0, len(terms), 16):
        batch = terms[offset:offset + 16]
        response = post_json(args.base_url.rstrip("/") + "/ontology/oaklib/search", {
            "terms": batch,
            "maxCandidatesPerTerm": 8,
            "sourceProfile": "configured",
        }, args.timeout)
        if response.get("status") != "PROPOSAL_ONLY" or response.get("canonicalAuthority") is not False or response.get("writesPerformed") is not False:
            raise ValueError("OAK_RESPONSE_NOT_PROPOSAL_ONLY")
        current_revision = response.get("ontologyRevision")
        current_producer = response.get("producerRevision")
        if ontology_revision is not None and (ontology_revision != current_revision or producer_revision != current_producer):
            raise ValueError("OAK_REVISION_CHANGED_DURING_BATCH")
        ontology_revision, producer_revision = current_revision, current_producer
        returned = {item.get("searchText"): item for item in response.get("matches", [])}
        for term in batch:
            item = returned.get(term)
            if item is None:
                raise ValueError("OAK_TERM_RESULT_MISSING")
            ids = item.get("externalIds")
            if not isinstance(ids, list) or any(not isinstance(value, str) or not value for value in ids):
                raise ValueError("OAK_EXTERNAL_IDS_INVALID")
            results[term] = {"externalIds": ids, "candidateCount": len(ids),
                             "status": "UNRESOLVED" if not ids else "OAK_CANDIDATE_PROPOSAL"}
        batches.append({"offset": offset, "termCount": len(batch),
                        "requestSha256": "sha256:" + sha(json.dumps(batch, ensure_ascii=False, separators=(",", ":")).encode("utf-8"))})
        print(f"resolved {min(offset + len(batch),len(terms))}/{len(terms)}", flush=True)

    rows = []
    for source_row in source["rows"]:
        mapped_mentions = []
        for mention in source_row["mentions"]:
            fallback = {"externalIds": [], "candidateCount": 0,
                        "status": "SKIPPED_QUERY_CONSTRAINT" if mention["text"] in skipped else "NOT_QUERIED",
                        "reason": skipped.get(mention["text"])}
            mapped_mentions.append({**mention, "oakCandidates": results.get(mention["text"], fallback)})
        rows.append({"chunkId": source_row["chunkId"], "sourceUrl": source_row["sourceUrl"],
                     "pageEvidenceRevision": source_row["pageEvidenceRevision"],
                     "chunkEvidenceRevision": source_row["chunkEvidenceRevision"],
                     "mentions": mapped_mentions, "status": "PROPOSAL_ONLY"})
    report = {
        "schema": "atlas.wave35.external-doc-entity-oak-candidates.v1",
        "entityProposalSha256": "sha256:" + sha(source_bytes),
        "ontologyRevision": ontology_revision,
        "producerRevision": producer_revision,
        "uniqueTermsQueried": len(results),
        "uniqueMentionTerms": len(all_terms),
        "termsSkipped": len(skipped),
        "matchedTerms": sum(bool(value["externalIds"]) for value in results.values()),
        "unresolvedTerms": sum(not value["externalIds"] for value in results.values()),
        "lookupBatches": batches,
        "rows": rows,
        "elapsedMs": round((time.perf_counter() - started) * 1000, 3),
        "canonicalAuthority": False,
        "productionAdmission": False,
        "trainingEligible": False,
        "writesPerformed": False,
    }
    output = (json.dumps(report, sort_keys=True, ensure_ascii=False, separators=(",", ":")) + "\n").encode("utf-8")
    args.out.parent.mkdir(parents=True, exist_ok=True)
    with args.out.open("xb") as handle:
        handle.write(output)
    print(json.dumps({"terms": len(results), "matchedTerms": report["matchedTerms"],
                      "ontologyRevision": ontology_revision, "outputSha256": "sha256:" + sha(output)}, sort_keys=True))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
