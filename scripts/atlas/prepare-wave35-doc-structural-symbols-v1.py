"""Build proposal-only structural symbol evidence from the frozen PG export."""
import json
import sys
from hashlib import sha256
from pathlib import Path
from collections import Counter

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "python"))
from atlas_compute.external_doc_structural_symbols_v1 import extract_doc_symbol_proposals

root = Path(".tmp/review")
raw = (root / "wave35-external-doc-source-v1.json").read_bytes()
source = json.loads(raw)
rows = []
counts = Counter()
for row in source["rows"]:
    result = extract_doc_symbol_proposals(row["text"], row["chunk_checksum"])
    counts.update(result["skipped"])
    rows.append({"chunkId": row["chunk_id"], "chunkChecksum": row["chunk_checksum"],
                 "pageRevision": row["page_revision"], "evidenceRevision": row["evidence_revision"],
                 "url": row["url"], "product": row["product"], "productVersion": row["product_version"],
                 **result})
out = {"schema": "atlas.wave35.doc-structural-symbols.v1", "sourceSha256": sha256(raw).hexdigest(),
       "rows": rows, "skippedCounts": dict(counts), "canonicalAuthority": False,
       "productionAdmission": False, "trainingEligible": False, "writesPerformed": False}
with (root / "wave35-doc-structural-symbols-v2.json").open("x", encoding="utf-8") as f:
    json.dump(out, f, indent=2, ensure_ascii=False)
    f.write("\n")
print(json.dumps({"rows": len(rows), "symbols": sum(len(r["symbols"]) for r in rows), "skipped": counts}))
