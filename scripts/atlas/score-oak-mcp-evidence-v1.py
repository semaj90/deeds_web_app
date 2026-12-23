"""Score actual captured OAK text with CPU EG2 and source-bound lexical evidence."""
import hashlib
import json
from pathlib import Path
import sys
import time

import numpy as np
import requests

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "python"))
from atlas_graph_runtime.eg2_onnx_adapter_v1 import Eg2OnnxClientV1

BASE = ROOT / ".tmp/review"


def sha(b):
    return hashlib.sha256(b).hexdigest()


def main():
    raw = (BASE / "oak-mcp-corpus-v1.json").read_bytes()
    corpus = json.loads(raw)
    chunks = corpus["chunks"]
    pages = {p["url"]: p for p in corpus["pages"]}
    for c in chunks:
        page = pages[c["sourceUrl"]]
        span = page["markdown"].encode()[c["startByte"]:c["endByte"]]
        if span != c["text"].encode() or sha(span) != c["contentSha256"]:
            raise ValueError("SOURCE_SPAN")
    client = Eg2OnnxClientV1(base_url="http://127.0.0.1:8094", timeout_seconds=120)
    health = client.health()
    if health["providers"] != ["CPUExecutionProvider"] or health["artifacts"]["tokenizer_sha256"] != corpus["tokenizerSha256"]:
        raise ValueError("CPU_MODEL_IDENTITY")
    def embed(texts, recipe):
        result = client.embed(texts, task_prompt_name=recipe,
            expected_artifact_manifest_sha256=health["artifact_manifest_sha256"],
            expected_instance_id=health["instance_id"])
        if not result.all_normalized or not result.all_finite or result.truncated_count:
            raise ValueError("EMBEDDING_QUALIFICATION")
        return np.asarray(result.vectors, dtype=np.float32)
    query = "How does OAK basic_search and outgoing_relationship_map use get_adapter?"
    started = time.perf_counter()
    q = embed([query], "Retrieval")[0]
    scores = []
    for i in range(0, len(chunks), 4):
        batch = chunks[i:i+4]
        vectors = embed([c["text"] for c in batch], "Document")
        scores.extend(float(s) for s in vectors @ q)
    ranked = sorted(range(len(chunks)), key=lambda i: (-scores[i], i))
    result = {"schema": "atlas.oak-mcp-eg2-ranking.v1", "query": query,
        "corpusSha256": sha(raw), "modelId": health["model_id"],
        "artifactManifestSha256": health["artifact_manifest_sha256"],
        "tokenizerSha256": corpus["tokenizerSha256"], "elapsedMs": (time.perf_counter()-started)*1000,
        "scored": len(chunks), "top": [{"ordinal": i, "score": scores[i],
          "chunkId": chunks[i]["chunkId"], "contentSha256": chunks[i]["contentSha256"]} for i in ranked[:10]],
        "reviewedRelevance": False, "canonicalAuthority": False, "productionAdmission": False}
    with (BASE / "oak-mcp-eg2-ranking-v1.json").open("x", encoding="utf8") as out:
        json.dump(result, out, indent=2)
    print(json.dumps({"scored": len(chunks), "topScore": scores[ranked[0]], "elapsedMs": result["elapsedMs"]}))


if __name__ == "__main__":
    main()
