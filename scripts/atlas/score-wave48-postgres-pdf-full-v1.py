"""Score the local PDF chunk index with CPU EG2; persist scalar scores only."""
import hashlib
import heapq
import json
from pathlib import Path
import sys
import time
import numpy as np
import requests

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "python"))
from atlas_graph_runtime.eg2_onnx_adapter_v1 import Eg2OnnxClientV1
BASE = ROOT / ".tmp/review/wave48-postgresql-local-index-v1"
QUERIES = [("How does CREATE INDEX CONCURRENTLY work?", "CREATE INDEX"),
    ("How do multicolumn indexes use leading columns?", "multicolumn index"),
    ("How do transactions handle serialization failures?", "serialization failure"),
    ("How does EXPLAIN ANALYZE report execution?", "EXPLAIN ANALYZE"),
    ("How do PostgreSQL full text search indexes work?", "text search")]

def sha(b):
    return hashlib.sha256(b).hexdigest()

def main():
    receipt = json.loads((BASE / "receipt.json").read_bytes())
    raw = (BASE / "chunks.ndjson").read_bytes()
    if sha(raw) != receipt["chunkPayloadSha256"]:
        raise ValueError("CHUNK_PAYLOAD_DIGEST")
    chunks = [json.loads(line) for line in raw.splitlines()]
    if len(chunks) != receipt["chunks"] or any(c["ordinal"] != i or sha(c["text"].encode()) != c["contentSha256"]
                                              for i,c in enumerate(chunks)):
        raise ValueError("CHUNK_IDENTITY")
    health = requests.get("http://127.0.0.1:8094/health", timeout=10).json()
    artifact = health["artifact_manifest_sha256"]
    if health["providers"] != ["CPUExecutionProvider"] or health["artifacts"]["tokenizer_sha256"] != receipt["tokenizerSha256"]:
        raise ValueError("CPU_IDENTITY")
    client = Eg2OnnxClientV1(base_url="http://127.0.0.1:8094", timeout_seconds=120)
    def embed(texts, recipe):
        r = client.embed(texts, task_prompt_name=recipe, expected_artifact_manifest_sha256=artifact,
                         expected_instance_id=health["instance_id"])
        if not r.all_normalized or not r.all_finite or r.truncated_count or r.tokenizer_sha256 != receipt["tokenizerSha256"]:
            raise ValueError("EMBEDDING_QUALIFICATION")
        return np.asarray(r.vectors, dtype=np.float32)
    qvec = np.vstack([embed([q for q,_ in QUERIES[i:i+4]], "Retrieval") for i in range(0,len(QUERIES),4)])
    heaps = [[] for _ in QUERIES]
    relevant = [sum(anchor.lower() in c["text"].lower() for c in chunks) for _,anchor in QUERIES]
    started = time.perf_counter()
    # Checkpoint contains scalar top hits only. A failed run is never treated as complete.
    with (BASE / "eg2-batch-checkpoints-v1.ndjson").open("x", encoding="utf8") as out:
        for i in range(0, len(chunks), 4):
            batch = chunks[i:i+4]
            vectors = embed([c["text"] for c in batch], "Document")
            scores = qvec @ vectors.T
            for qi, heap in enumerate(heaps):
                for j, score in enumerate(scores[qi]):
                    item = (float(score), -(i+j))
                    if len(heap) < 10:
                        heapq.heappush(heap, item)
                    else:
                        heapq.heappushpop(heap, item)
            out.write(json.dumps({"throughOrdinal": i+len(batch)-1, "top": heaps})+"\n")
            out.flush()
            if (i+len(batch)) % 400 == 0:
                print(f"scored {i+len(batch)}/{len(chunks)}", flush=True)
    evaluations = []
    for (q, anchor), heap, total in zip(QUERIES, heaps, relevant):
        ranked = sorted(heap, reverse=True)
        hits = [{"ordinal": -neg, "page": chunks[-neg]["page"], "score": score,
                 "sha256": chunks[-neg]["contentSha256"]} for score,neg in ranked]
        gains = [int(anchor.lower() in chunks[h["ordinal"]]["text"].lower()) for h in hits]
        ideal = sum(1/np.log2(j+2) for j in range(min(10,total)))
        evaluations.append({"query": q, "weakLabelAnchor": anchor, "relevant": total,
            "recallAt10": sum(gains)/total if total else None,
            "ndcgAt10": float(sum(g/np.log2(j+2) for j,g in enumerate(gains))/ideal) if ideal else None, "top": hits})
    report = {"schema": "atlas.wave48.postgres-pdf-full-eg2.v1", "sourceSha256": receipt["sourceSha256"],
        "chunkPayloadSha256": receipt["chunkPayloadSha256"], "tokenizerSha256": receipt["tokenizerSha256"],
        "artifactManifestSha256": artifact, "modelId": health["model_id"], "chunksScored": len(chunks),
        "elapsedMs": round((time.perf_counter()-started)*1000), "evaluations": evaluations,
        "labelStatus": "WEAK_KEYWORD_ANCHORS", "canonicalAuthority": False, "productionAdmission": False,
        "trainingEligible": False, "databaseWrites": False}
    with (BASE / "eg2-full-receipt-v1.json").open("x", encoding="utf8") as out:
        json.dump(report, out, indent=2)
    print(json.dumps({"chunksScored": len(chunks), "elapsedMs": report["elapsedMs"]}), flush=True)

if __name__ == "__main__":
    main()
