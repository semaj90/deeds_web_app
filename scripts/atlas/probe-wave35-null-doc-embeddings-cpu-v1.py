"""Transient CPU-only EG2 proposals for the 12 frozen null document vectors."""
import hashlib
import json
import os
import sys
from pathlib import Path
from types import SimpleNamespace
from urllib.request import urlopen

sys.path.insert(0, str(Path("python").resolve()))
from atlas_okf_docs_pipeline import _embed_manifest_texts_v1


def sha(data):
    return hashlib.sha256(data).hexdigest()


root = Path(".tmp/review")
source_bytes = (root / "wave35-external-doc-source-v1.json").read_bytes()
plan_bytes = (root / "wave35-null-doc-embedding-plan-v1.json").read_bytes()
source, plan = json.loads(source_bytes), json.loads(plan_bytes)
assert plan["sourceSha256"] == sha(source_bytes)
by_id = {r["chunk_id"]: r for r in source["rows"]}
rows = [by_id[c["chunkId"]] for c in plan["candidates"]]
assert len(rows) == 12 and all(not r["embedding_present"] and
    sha(r["text"].encode()) == r["chunk_checksum"].removeprefix("sha256:") for r in rows)
with urlopen("http://127.0.0.1:8094/health", timeout=5) as response:
    health = json.load(response)
assert health["status"] == "ok" and health.get("providers") == ["CPUExecutionProvider"]
manifest = SimpleNamespace(embedding_backend="EG2_ONNX", embedding_document_prompt="Document",
    embedding_query_prompt="Retrieval-query", embedding_url="http://127.0.0.1:8094",
    embedding_model=health["model_id"], embedding_batch_size=2)
vectors, recipe = _embed_manifest_texts_v1(manifest, [r["text"] for r in rows], purpose="document")
assert recipe["execution_providers"] == ["CPUExecutionProvider"]
assert recipe["artifact_manifest_sha256"] == health["artifact_manifest_sha256"]
assert recipe["worker_instance_id"] == health["instance_id"]
report = {"schema": "atlas.wave35.null-doc-embedding-cpu-probe.v1", "sourceSha256": sha(source_bytes),
    "planSha256": sha(plan_bytes), "recipe": {k:v for k,v in recipe.items() if k != "input_sha256"},
    "rows": [{"chunkId": r["chunk_id"], "chunkSha256": sha(r["text"].encode()),
        "inputSha256": recipe["input_sha256"][i], "vectorF32leSha256": sha(vectors[i].astype("<f4",copy=False).tobytes())}
        for i,r in enumerate(rows)], "canonicalAuthority": False, "productionAdmission": False,
    "trainingEligible": False, "writesPerformed": False}
output = os.environ.get("WAVE35_PROBE_OUTPUT", "wave35-null-doc-embedding-cpu-probe-v1.json")
if output not in ("wave35-null-doc-embedding-cpu-probe-v1.json", "wave35-null-doc-embedding-cpu-repeat-v1.json"):
    raise ValueError("INVALID_SCRATCH_OUTPUT")
with (root / output).open("x", encoding="utf-8") as f:
    json.dump(report, f, indent=2)
    f.write("\n")
print(json.dumps({"rows": len(rows), "profile": recipe["profile"], "providers": recipe["execution_providers"]}))
