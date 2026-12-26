"""Build a local ACE packet from revision-bound SQL-aware retrieval evidence."""
import hashlib
import json
import math
from pathlib import Path
import requests
import sys

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "python"))
from atlas_graph_runtime.tree_node_ppr_hmm_multihead_ranker_v1 import (
    ATLAS_RANK_FEATURE_NAMES_V1, assemble_13d_candidate_feature_batch_v1,
)

BASE = ROOT / ".tmp/review/wave48-postgresql-local-index-v1"
URL = "http://127.0.0.1:8090"
sha = lambda b: hashlib.sha256(b).hexdigest()
read = lambda name: (BASE / name).read_bytes()


def main():
    hybrid = json.loads(read("structural-hybrid-v1.json"))
    dense = json.loads(read("structural-eg2-delta-v1.json"))
    chunks_raw = read("structural-chunk-proposals-v1.ndjson")
    pages_raw = read("pages.ndjson")
    tuples = json.loads(read("ontology-proposals-v2.json"))["tuples"]
    chunks = list(map(json.loads, chunks_raw.splitlines()))
    ordinal_map_sha = sha(json.dumps([c["candidateId"] for c in chunks],
                                     separators=(",", ":")).encode())
    pages = {p["page"]: p for p in map(json.loads, pages_raw.splitlines())}
    pdf_sha = json.loads(read("receipt.json"))["sourceSha256"]
    evaluation = hybrid["evaluations"][1]
    semantic = dense["evaluations"][1]
    dense_by = {h["ordinal"]: h["score"] for h in semantic["top"]}
    bm25_by = {h["ordinal"]: h["score"] for h in evaluation["bm25"]["top"]}
    semantic_max = max(dense_by.values())
    bm25_max = max(bm25_by.values())
    evidence, features, witnesses = [], [], []
    seen_pages = set()
    for hit in evaluation["rrf"]["top"]:
        c = chunks[hit["ordinal"]]
        page = pages[c["page"]]
        page_bytes = page["text"].encode("utf8")
        excerpt = page_bytes[c["startByte"]:c["endByte"]]
        if (sha(page_bytes) != page["sha256"] or excerpt != c["text"].encode("utf8")
                or sha(excerpt) != c["contentSha256"]):
            raise ValueError("SOURCE_SPAN_BINDING")
        ref = f"pdf:sha256:{pdf_sha}:page:{c['page']}:bytes:{c['startByte']}-{c['endByte']}"
        if c["page"] not in seen_pages:
            evidence.append({"sourceRef": ref, "sourceRevision": "sha256:" + pdf_sha,
                "page": c["page"], "startByte": c["startByte"], "endByte": c["endByte"],
                "contentSha256": c["contentSha256"], "text": c["text"][:900]})
            seen_pages.add(c["page"])
        values = dict.fromkeys(ATLAS_RANK_FEATURE_NAMES_V1)
        if hit["ordinal"] in dense_by:
            values["eg2_768_cos"] = dense_by[hit["ordinal"]]
        if hit["ordinal"] in bm25_by and bm25_max > 0:
            values["bm25_csr_norm"] = bm25_by[hit["ordinal"]] / bm25_max
        values["byte_span_log_norm"] = min(1.0, math.log1p(c["endByte"] - c["startByte"]) / 10.0)
        matrix, masks = assemble_13d_candidate_feature_batch_v1([values])
        mask = sum(1 << i for i, available in enumerate(masks[0]) if available)
        local_tuples = [t["tupleId"] for t in tuples
                        if t["sourceRef"].endswith(":page:" + str(c["page"]))
                        and c["startByte"] <= t["evidenceSpan"]["start"]
                        and t["evidenceSpan"]["end"] <= c["endByte"]]
        witnesses.extend(local_tuples)
        features.append({"candidateOrdinal": c["ordinal"], "candidateId": c["candidateId"],
            "sourceRef": ref, "featureMaskU16": mask, "featureNames": [
                name for i, name in enumerate(ATLAS_RANK_FEATURE_NAMES_V1) if mask & (1 << i)],
            "featureValues13D": [values[name] for name in ATLAS_RANK_FEATURE_NAMES_V1],
            "tupleIds": local_tuples})
        if len(evidence) == 3:
            break
    packet = {"schema": "atlas.wave48.postgres-structural-ace-proposal.v1",
        "query": evaluation["query"], "sourcePdfSha256": pdf_sha,
        "retrieval": {"method": "EG2_CPU_BM25_RRF_DIAGNOSTIC", "candidateCount": len(features),
            "ordinalMapSha256": ordinal_map_sha,
            "hybridReceiptSha256": sha(read("structural-hybrid-v1.json")),
            "eg2ReceiptSha256": sha(read("structural-eg2-delta-v1.json"))},
        "engineeringConcept": {"curie": "ATLASDOM:database.postgresql",
            "ontologyRevision": "sha256:" + sha((ROOT / ".okf/ontologies/atlas-domain-and-language-terms-v1.obo").read_bytes()),
            "relatedTupleIds": sorted(set(witnesses)), "tupleStatus": "NO_TOPK_SOURCE_SPAN_MATCH" if not witnesses else "PROPOSAL_ONLY"},
        "evidence": evidence, "rankingFeatures": features, "authority": "PROPOSAL_ONLY",
        "workspaceRevision": None, "canonicalAuthority": False, "productionAdmission": False,
        "trainingEligible": False}
    messages = [{"role": "system", "content": "Use only these source excerpts. State uncertainty. Do not claim changes were made."},
                {"role": "user", "content": json.dumps(packet, ensure_ascii=False, separators=(",", ":"))}]
    rendered = requests.post(URL + "/apply-template",
        json={"messages": messages, "add_generation_prompt": True}, timeout=30).json()["prompt"]
    token_result = requests.post(URL + "/tokenize",
        json={"content": rendered, "add_special": True, "parse_special": True}, timeout=30)
    token_result.raise_for_status()
    tokens = token_result.json()["tokens"]
    if len(tokens) > 4096:
        raise ValueError("ACE_TOKEN_BUDGET")
    report = {"schema": "atlas.wave48.postgres-structural-ace-packet-receipt.v1",
        "packet": packet, "renderedPromptSha256": sha(rendered.encode()),
        "tokenizerEndpoint": "/tokenize", "actualPromptTokens": len(tokens),
        "evidenceCount": len(evidence), "featureMasks": sorted({f["featureMaskU16"] for f in features}),
        "tupleWitnessCount": len(set(witnesses)), "inferencePerformed": False,
        "databaseWrites": False, "canonicalAuthority": False, "productionAdmission": False}
    path = BASE / "structural-ace-packet-v2.json"
    with path.open("x", encoding="utf8") as out:
        json.dump(report, out, indent=2, ensure_ascii=False)
        out.write("\n")
    print(json.dumps({k: report[k] for k in
        ("actualPromptTokens", "evidenceCount", "featureMasks", "tupleWitnessCount", "inferencePerformed")}))


if __name__ == "__main__":
    main()
