"""CPU-only known-item evaluation of complete version-bound DSPy chunks."""
import hashlib
import argparse
import importlib.util
import json
import os
from pathlib import Path
import sys
import time
from urllib.parse import urlsplit

os.environ["CUDA_VISIBLE_DEVICES"] = ""
root = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(root / "python"), str(root)]
import numpy as np
from atlas_dspy_corpus_config_v1 import qualified_dspy_snapshot_version_v1
from atlas_graph_runtime.eg2_onnx_adapter_v1 import (
    DEFAULT_EG2_ONNX_DIR, Eg2OnnxClientV1, _load_cached_tokenizer, load_task_prompts)
from atlas_okf_docs_pipeline import PipelineManifest, _embed_manifest_texts_v1
from atlas_graph_runtime.eg2_mrl_latent_sparse_mlp_bridge_v1 import slice_and_normalize_mrl_all_v1

sha = lambda b: hashlib.sha256(b).hexdigest()
parser = argparse.ArgumentParser()
parser.add_argument("--token-windows", action="store_true")
args = parser.parse_args()
base = root / ".tmp/review"
snapshot = root / ".okf/docs/dspy/snapshots/20261218T045258Z-053564a1211d"
version = qualified_dspy_snapshot_version_v1(snapshot)
manifest_bytes = (snapshot / "manifest.json").read_bytes()
pages = {p["canonicalUrl"]: p for p in json.loads(manifest_bytes)["pages"]}
proposal = base / "wave48-dspy-ingestion-v2"
receipt = json.loads((proposal / "receipt.json").read_bytes())
raw = (proposal / "pages.ndjson").read_bytes()
if (version != "3.5.0" or "sha256:" + sha(manifest_bytes) != receipt["manifestSha256"]
        or "sha256:" + sha(raw) != receipt["pagesSha256"]):
    raise ValueError("PROPOSAL_BINDING")
health = Eg2OnnxClientV1(base_url="http://127.0.0.1:8094").health()
artifact = "ddb234314f18df88f8997f1d252e2b673c14a9ced053b601af23319ea49ee996"
if health["artifact_manifest_sha256"] != artifact or health["providers"] != ["CPUExecutionProvider"]:
    raise ValueError("CPU_ARTIFACT_BINDING")
tokenizer = _load_cached_tokenizer(str(DEFAULT_EG2_ONNX_DIR / "tokenizer.json"))
prompts = load_task_prompts()
rows = []
for line in raw.splitlines():
    row = json.loads(line)
    url = row["page"]["url"]
    page = pages[url]
    source = (snapshot / page["artifactRefs"]["normalizedText"]).read_bytes()
    if "sha256:" + sha(source) != page["normalizedTextSha256"]:
        raise ValueError("PAGE_BYTES")
    for c in row["chunks"]:
        text = c["text"]
        if source[c["startByte"]:c["endByte"]] != text.encode() or sha(text.encode()) != c["chunkChecksum"]:
            raise ValueError("CHUNK_BYTES")
    if row["chunks"] and not args.token_windows:
        c = row["chunks"][0]
        query = urlsplit(url).path.removeprefix("/3.5.0/").strip("/").replace("/", " ").replace("_", " ")
        query = query or "DSPy overview"
        if len(tokenizer.encode(prompts["Document"] + c["text"]).ids) <= health["max_tokens"]:
            rows.append(dict(id=c["chunkId"], url=url, text=c["text"], query=query,
                             revision=c["evidenceRevision"], start=c["startByte"], end=c["endByte"]))
if args.token_windows:
    window_raw = (base / "wave48-dspy-token-windows-v1.ndjson").read_bytes()
    window_receipt = json.loads((base / "wave48-dspy-token-windows-receipt-v1.json").read_bytes())
    if sha(window_raw) != window_receipt["childrenSha256"] or sha(raw) != window_receipt["proposalSha256"]:
        raise ValueError("WINDOW_BINDING")
    seen = set()
    for line in window_raw.splitlines():
        child = json.loads(line)
        url = child["sourceUrl"]
        if url in seen:
            continue
        source = (snapshot / pages[url]["artifactRefs"]["normalizedText"]).read_bytes()
        text = child["text"]
        if source[child["startByte"]:child["endByte"]] != text.encode() or sha(text.encode()) != child["contentSha256"]:
            raise ValueError("WINDOW_SOURCE_BYTES")
        if len(tokenizer.encode(prompts["Document"] + text.strip()).ids) > health["max_tokens"]:
            raise ValueError("WINDOW_TOKEN_LIMIT")
        query = urlsplit(url).path.removeprefix("/3.5.0/").strip("/").replace("/", " ").replace("_", " ") or "DSPy overview"
        rows.append(dict(id=child["chunkId"], url=url, text=text, query=query,
                         revision=child["evidenceRevision"], start=child["startByte"], end=child["endByte"]))
        seen.add(url)
rows.sort(key=lambda r: sha((sha(manifest_bytes) + r["url"]).encode()))
rows = rows[:64]
if len(rows) != 64 or len({r["query"] for r in rows}) != 64 or len({r["id"] for r in rows}) != 64:
    raise ValueError("COHORT_IDENTITY")
manifest = PipelineManifest(manifest_revision=sha(manifest_bytes), workspace_revision="LOCAL_DIAGNOSTIC",
    source_snapshot_revision=sha(manifest_bytes), producer_revision="wave48-full-chunks-v1",
    output_root="", sources=(), qdrant_collection="", qdrant_url="", qdrant_api_key_env=None,
    embedding_url="http://127.0.0.1:8094", embedding_model=health["model_id"], low_rank=0,
    kmeans_clusters=0, som_rows=0, som_columns=0, embedding_backend="EG2_ONNX", embedding_batch_size=4)
start = time.perf_counter()
q, qr = _embed_manifest_texts_v1(manifest, [r["query"] for r in rows], purpose="query")
d, dr = _embed_manifest_texts_v1(manifest, [r["text"] for r in rows], purpose="document", maximum_chars=10000)
if any(r["artifact_manifest_sha256"] != artifact for r in (qr, dr)):
    raise ValueError("ARTIFACT_CHANGED")
spec = importlib.util.spec_from_file_location("baseline", root / "scripts/atlas/eval-okf-ssl-baseline-v1.py")
baseline = importlib.util.module_from_spec(spec)
spec.loader.exec_module(baseline)
qv, dv = slice_and_normalize_mrl_all_v1(q), slice_and_normalize_mrl_all_v1(d)
scores = {"eg2_768": q @ d.T, "bm25": baseline.bm25([r["query"] for r in rows], [r["text"] for r in rows])}
for dim in (512, 256, 128):
    scores[f"eg2_mrl{dim}"] = qv[dim] @ dv[dim].T
metrics = {}
for name, matrix in scores.items():
    if not np.isfinite(matrix).all():
        raise ValueError("NONFINITE_SCORE")
    ranks = baseline.ranks(matrix)
    metrics[name] = dict(recallAt1=float((ranks <= 1).mean()), recallAt10=float((ranks <= 10).mean()),
                         mrr=float((1 / ranks).mean()), ranks=ranks.tolist())
report = dict(schema="atlas.wave48.dspy-full-chunk-evaluation.v1", version=version,
    inputMode="TOKEN_WINDOW_PROPOSAL" if args.token_windows else "ORIGINAL_FULL_CHUNK",
    snapshotSha256=sha(manifest_bytes), proposalSha256=sha(raw), artifactManifestSha256=artifact,
    tokenizerSha256=dr["tokenizer_sha256"], queryVectorSha256=sha(q.astype("<f4").tobytes()),
    documentVectorSha256=sha(d.astype("<f4").tobytes()), queryRecipe=qr["prompt_name"],
    documentRecipe=dr["prompt_name"], cohort=[{k:v for k,v in r.items() if k != "text"} for r in rows],
    metrics=metrics, elapsedMs=(time.perf_counter()-start)*1000,
    labelStatus="UNREVIEWED_URL_PATH_TO_FIRST_CHUNK", productionAdmission=False, writesPerformed=False)
output = "wave48-dspy-window-eg2-v1.json" if args.token_windows else "wave48-dspy-full-chunks-eg2-v1.json"
with (base / output).open("x", encoding="utf8") as f:
    json.dump(report, f, indent=2, allow_nan=False); f.write("\n")
print(json.dumps({name:{k:v for k,v in m.items() if k != "ranks"} for name,m in metrics.items()}))
