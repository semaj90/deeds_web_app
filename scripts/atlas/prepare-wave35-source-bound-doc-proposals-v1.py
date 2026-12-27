"""Emit metadata proposals only for exact local-capture/PG18 document chunks."""
from __future__ import annotations

import argparse
import hashlib
import json
import re
import sys
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "python"))
from atlas_external_docs import classify_domain, classify_ontology, extract_code_blocks_and_signatures  # noqa: E402
from parent_atlas_ontology.domain_atlasdom_crosswalk_v1 import map_classifier_label  # noqa: E402


def sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def load_json(path: Path) -> tuple[bytes, Any]:
    raw = path.read_bytes()
    return raw, json.loads(raw.decode("utf-8"))


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--source", type=Path, required=True)
    parser.add_argument("--crosswalk", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()

    source_bytes, source = load_json(args.source)
    crosswalk_bytes, crosswalk = load_json(args.crosswalk)
    if crosswalk.get("readOnly") is not True or crosswalk.get("writesPerformed") is not False:
        raise ValueError("READ_ONLY_CROSSWALK_REQUIRED")

    qualified: dict[str, dict[str, Any]] = {}
    for capture in crosswalk.get("libraryCaptureCrosswalk", []):
        for page in capture.get("pgPages", []):
            for chunk in page.get("chunkResults", []):
                if chunk.get("sourceQualified") is True:
                    if chunk["chunkId"] in qualified:
                        raise ValueError("DUPLICATE_QUALIFIED_CHUNK_ID")
                    qualified[chunk["chunkId"]] = {
                        "pageId": page["pageId"],
                        "url": capture["url"],
                        "pageContentHash": page["pageContentHash"],
                        "pageEvidenceRevision": page["pageEvidenceRevision"],
                        "product": page["product"],
                        "productVersion": page["productVersion"],
                        "sourceAuthority": page["sourceAuthority"],
                        "startByte": chunk["startByte"],
                        "endByte": chunk["endByte"],
                        "chunkEvidenceRevision": chunk["chunkEvidenceRevision"],
                    }

    producer_path = ROOT / "python" / "atlas_external_docs.py"
    mapping_path = ROOT / "python" / "parent_atlas_ontology" / "domain_atlasdom_crosswalk_v1.py"
    producer_hashes = {
        "atlasExternalDocsSha256": sha(producer_path.read_bytes()),
        "domainCrosswalkSha256": sha(mapping_path.read_bytes()),
    }
    output_rows: list[dict[str, Any]] = []
    seen: set[str] = set()
    for row in source.get("rows", []):
        chunk_id = str(row.get("chunk_id") or "")
        binding = qualified.get(chunk_id)
        if binding is None:
            continue
        if chunk_id in seen:
            raise ValueError("DUPLICATE_SOURCE_CHUNK_ID")
        seen.add(chunk_id)
        text = str(row.get("text") or "")
        text_bytes = text.encode("utf-8")
        chunk_hash = sha(text_bytes)
        if chunk_hash != str(row.get("chunk_checksum", "")).removeprefix("sha256:"):
            raise ValueError("SOURCE_CHUNK_CHECKSUM_MISMATCH")
        if len(text_bytes) != binding["endByte"] - binding["startByte"]:
            raise ValueError("PG18_SPAN_LENGTH_MISMATCH")
        if row.get("url") != binding["url"]:
            raise ValueError("SOURCE_URL_MISMATCH")
        if str(row.get("page_hash", "")).removeprefix("sha256:") != str(binding["pageContentHash"]).removeprefix("sha256:"):
            raise ValueError("SOURCE_PAGE_HASH_MISMATCH")

        domain = classify_domain(str(binding["product"] or ""), text)
        mapped = map_classifier_label(domain)
        ontology = list(classify_ontology(text))
        _, signatures = extract_code_blocks_and_signatures(text)
        signature_rows: list[dict[str, Any]] = []
        for signature in signatures:
            hits = list(re.finditer(re.escape(signature), text))
            if len(hits) != 1:
                continue
            start_char = hits[0].start()
            end_char = hits[0].end()
            signature_rows.append({
                "signature": signature,
                "chunkLocalStartByte": len(text[:start_char].encode("utf-8")),
                "chunkLocalEndByte": len(text[:end_char].encode("utf-8")),
                "symbolMention": (re.search(r"([A-Za-z_][\w.]*)\s*\(", signature).group(1)
                                  if re.search(r"([A-Za-z_][\w.]*)\s*\(", signature) else None),
                "kind": "DOCUMENTATION_OBSERVATION",
            })

        output_rows.append({
            "chunkId": chunk_id,
            "pageId": binding["pageId"],
            "url": binding["url"],
            "product": binding["product"],
            "productVersion": binding["productVersion"],
            "sourceAuthority": binding["sourceAuthority"],
            "pageContentSha256": "sha256:" + str(binding["pageContentHash"]).removeprefix("sha256:"),
            "pageEvidenceRevision": binding["pageEvidenceRevision"],
            "chunkEvidenceRevision": binding["chunkEvidenceRevision"],
            "chunkSha256": "sha256:" + chunk_hash,
            "evidenceSpan": {
                "coordinateSpace": "NORMALIZED_PAGE_UTF8_BYTES",
                "startByte": binding["startByte"],
                "endByte": binding["endByte"],
            },
            "domainCandidate": {
                "label": domain,
                "atlasdomCandidate": mapped.get("atlasdomId") if mapped.get("status") == "MAPPED_EXACT" else None,
                "mappingStatus": mapped.get("status"),
                "evidenceChunkId": chunk_id,
                "evidenceSpan": {"startByte": binding["startByte"], "endByte": binding["endByte"]},
                "reviewRequired": True,
            },
            "ontologyClassCandidates": [
                {"label": label, "evidenceChunkId": chunk_id,
                 "evidenceSpan": {"startByte": binding["startByte"], "endByte": binding["endByte"]},
                 "reviewRequired": True}
                for label in ontology
            ],
            "apiSignatureObservations": [
                {**item,
                 "pageStartByte": binding["startByte"] + item["chunkLocalStartByte"],
                 "pageEndByte": binding["startByte"] + item["chunkLocalEndByte"]}
                for item in signature_rows
            ],
            "status": "PROPOSAL_ONLY",
        })

    if len(output_rows) != len(qualified):
        missing = sorted(set(qualified) - seen)
        raise ValueError(f"QUALIFIED_CHUNK_MISSING_FROM_SOURCE_EXPORT:{len(missing)}")
    report = {
        "schema": "atlas.wave35.source-bound-doc-metadata-proposals.v1",
        "sourceSha256": "sha256:" + sha(source_bytes),
        "crosswalkSha256": "sha256:" + sha(crosswalk_bytes),
        "producerRevision": producer_hashes,
        "qualifiedChunkCount": len(output_rows),
        "rows": output_rows,
        "canonicalAuthority": False,
        "productionAdmission": False,
        "trainingEligible": False,
        "writesPerformed": False,
    }
    output = (json.dumps(report, sort_keys=True, ensure_ascii=False, separators=(",", ":")) + "\n").encode("utf-8")
    args.out.parent.mkdir(parents=True, exist_ok=True)
    with args.out.open("xb") as handle:
        handle.write(output)
    print(json.dumps({"qualifiedChunks": len(output_rows),
                      "domainCandidates": sum(bool(r["domainCandidate"]["label"]) for r in output_rows),
                      "apiSignatureObservations": sum(len(r["apiSignatureObservations"]) for r in output_rows),
                      "outputSha256": "sha256:" + sha(output)}, sort_keys=True))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
