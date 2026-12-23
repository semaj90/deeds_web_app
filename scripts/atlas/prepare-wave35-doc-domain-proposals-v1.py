"""Classify frozen external chunks with existing deterministic rules, proposal-only."""
import json
import sys
from pathlib import Path
from hashlib import sha256

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "python"))
from atlas_external_docs import classify_domain, classify_ontology
from parent_atlas_ontology.domain_atlasdom_crosswalk_v1 import map_classifier_label

root = Path(".tmp/review")
raw = (root / "wave35-external-doc-source-v1.json").read_bytes()
source = json.loads(raw)
rows = []
for row in source["rows"]:
    digest = sha256(row["text"].encode()).hexdigest()
    if digest != row["chunk_checksum"].removeprefix("sha256:"):
        raise ValueError("DOC_CONTENT_DIGEST_MISMATCH")
    domain = classify_domain(row["product"] or "", row["text"])
    labels = classify_ontology(row["text"])
    mapping = map_classifier_label(domain)
    rows.append({"chunkId": row["chunk_id"], "chunkSha256": digest,
                 "pageRevision": row["page_revision"], "evidenceRevision": row["evidence_revision"],
                 "domainCandidate": domain, "ontologyLabelCandidates": list(labels),
                 "atlasdomCandidate": mapping.get("atlasdomId") if mapping["status"] == "MAPPED_EXACT" else None,
                 "mappingStatus": mapping["status"], "status": "PROPOSAL_ONLY"})
out = {"schema": "atlas.wave35.doc-domain-proposals.v1", "sourceSha256": sha256(raw).hexdigest(),
       "producer": "atlas_external_docs.classify_domain/classify_ontology",
       "producerSourceSha256": sha256(Path("python/atlas_external_docs.py").read_bytes()).hexdigest(),
       "rows": rows, "canonicalAuthority": False, "productionAdmission": False, "writesPerformed": False}
with (root / "wave35-doc-domain-proposals-v1.json").open("x", encoding="utf-8") as f:
    json.dump(out, f, indent=2, ensure_ascii=False)
    f.write("\n")
print(json.dumps({"rows": len(rows), "mapped": sum(r["atlasdomCandidate"] is not None for r in rows)}))
