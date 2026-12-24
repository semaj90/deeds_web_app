"""Score only changed SQL-aware PDF windows against the pinned CPU EG2 lane."""
import hashlib
import json
from pathlib import Path
import sys
import numpy as np
import requests

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "python"))
from atlas_graph_runtime.eg2_onnx_adapter_v1 import Eg2OnnxClientV1

BASE = ROOT / ".tmp/review/wave48-postgresql-local-index-v1"
sha = lambda b: hashlib.sha256(b).hexdigest()
key = lambda c: (c["page"], c["startByte"], c["endByte"], c["contentSha256"])


def main():
    original = json.loads((BASE / "receipt.json").read_bytes())
    proposal = json.loads((BASE / "structural-chunk-receipt-v1.json").read_bytes())
    dense = json.loads((BASE / "eg2-full-receipt-v1.json").read_bytes())
    old_raw = (BASE / "chunks.ndjson").read_bytes()
    new_raw = (BASE / "structural-chunk-proposals-v1.ndjson").read_bytes()
    assert sha(old_raw) == original["chunkPayloadSha256"] == dense["chunkPayloadSha256"]
    assert sha(new_raw) == proposal["payloadSha256"]
    assert proposal["sourceSha256"] == dense["sourceSha256"] == original["sourceSha256"]
    old = list(map(json.loads, old_raw.splitlines()))
    new = list(map(json.loads, new_raw.splitlines()))
    old_map = {key(c): c for c in old}
    new_map = {key(c): c for c in new}
    assert len(old_map) == len(old) and len(new_map) == len(new)
    assert all(sha(c["text"].encode()) == c["contentSha256"] for c in old + new)
    added = [c for c in new if key(c) not in old_map]
    health = requests.get("http://127.0.0.1:8094/health", timeout=10).json()
    assert health["providers"] == ["CPUExecutionProvider"]
    assert health["artifact_manifest_sha256"] == dense["artifactManifestSha256"]
    assert health["artifacts"]["tokenizer_sha256"] == original["tokenizerSha256"]
    client = Eg2OnnxClientV1(base_url="http://127.0.0.1:8094", timeout_seconds=120)

    def embed(texts, recipe):
        result = client.embed(texts, task_prompt_name=recipe,
                              expected_artifact_manifest_sha256=dense["artifactManifestSha256"],
                              expected_instance_id=health["instance_id"])
        assert result.all_normalized and result.all_finite and not result.truncated_count
        assert result.tokenizer_sha256 == original["tokenizerSha256"]
        return np.asarray(result.vectors, dtype=np.float32)

    evaluations = dense["evaluations"]
    queries = np.vstack([embed([e["query"] for e in evaluations[i:i+4]], "Retrieval")
                         for i in range(0, len(evaluations), 4)])
    vectors = np.vstack([embed([c["text"] for c in added[i:i+4]], "Document")
                         for i in range(0, len(added), 4)]) if added else np.empty((0, 768), np.float32)
    scores = queries @ vectors.T
    results = []
    for qi, evaluation in enumerate(evaluations):
        candidates = {}
        for hit in evaluation["top"]:
            c = old[hit["ordinal"]]
            assert c["contentSha256"] == hit["sha256"]
            if key(c) in new_map:
                candidates[key(c)] = hit["score"]
        for j, c in enumerate(added):
            candidates[key(c)] = float(scores[qi, j])
        top = sorted(candidates.items(), key=lambda pair: (-pair[1], new_map[pair[0]]["ordinal"]))[:10]
        # Unscored unchanged rows were below the original tenth score. Strict
        # inequality avoids claiming completeness at a floating-point tie.
        cutoff = evaluation["top"][-1]["score"]
        complete = len(top) == 10 and top[-1][1] > cutoff + 1e-6
        if all(key(old[h["ordinal"]]) in new_map for h in evaluation["top"]):
            complete = True
        results.append({"query": evaluation["query"], "completeTop10Bound": complete,
                        "originalCutoff": cutoff, "top": [
                            {"ordinal": new_map[k]["ordinal"], "score": v, "sha256": k[-1]}
                            for k, v in top]})
    report = {"schema": "atlas.wave48.postgres-structural-delta.v1",
              "originalReceiptSha256": sha((BASE / "eg2-full-receipt-v1.json").read_bytes()),
              "structuralPayloadSha256": sha(new_raw), "artifactManifestSha256": dense["artifactManifestSha256"],
              "changedChunksEmbedded": len(added), "unchangedChunksReused": len(new)-len(added),
              "evaluations": results, "canonicalAuthority": False, "productionAdmission": False,
              "trainingEligible": False, "databaseWrites": False}
    with (BASE / "structural-eg2-delta-v1.json").open("x", encoding="utf8") as out:
        json.dump(report, out, indent=2)
    print(json.dumps({"changed": len(added), "complete": [r["completeTop10Bound"] for r in results]}))


if __name__ == "__main__":
    main()
