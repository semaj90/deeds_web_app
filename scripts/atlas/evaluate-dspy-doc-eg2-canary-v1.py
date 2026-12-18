"""Local-only EG2 known-item smoke over a verified DSPy documentation snapshot."""
import argparse
import hashlib
import importlib.util
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "python"))
sys.path.insert(0, str(ROOT))

import numpy as np
from atlas_dspy_corpus_config_v1 import qualified_dspy_snapshot_version_v1
from atlas_doc_coordinate import build_doc_coordinate
from atlas_external_docs import chunk_document, _normalize_ws, _sha
from atlas_okf_docs_pipeline import PipelineManifest, _embed_manifest_texts_v1


def select_pages_v1(pages, limit, manifest_digest):
    """Stable sample across the entire snapshot, independent of manifest ordering."""
    fetched = [page for page in pages if page.get("status") == "FETCHED"]
    urls = [page["canonicalUrl"] for page in fetched]
    if len(set(urls)) != len(urls):
        raise ValueError("CANARY_DUPLICATE_PAGE_URL")
    def priority(page):
        url = page["canonicalUrl"]
        return (hashlib.sha256((manifest_digest + "|" + url).encode()).hexdigest(), url)
    return sorted(fetched, key=priority)[:limit]


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("snapshot", type=Path)
    parser.add_argument("--worker-url", required=True)
    parser.add_argument("--model-id", required=True)
    parser.add_argument("--artifact-sha256", required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--limit", type=int, default=8)
    args = parser.parse_args()
    if not 1 <= args.limit <= 64:
        raise ValueError("CANARY_LIMIT_OUT_OF_RANGE")
    if not re.fullmatch(r"[0-9a-f]{64}", args.artifact_sha256):
        raise ValueError("EG2_ARTIFACT_PIN_INVALID")
    root = args.snapshot.resolve()
    version = qualified_dspy_snapshot_version_v1(root)
    manifest_bytes = (root / "manifest.json").read_bytes()
    snapshot = json.loads(manifest_bytes)
    # One bounded first chunk per page. This is a smoke, not a relevance benchmark.
    from atlas_graph_runtime.eg2_onnx_adapter_v1 import (
        DEFAULT_EG2_ONNX_DIR, _load_cached_tokenizer, load_task_prompts)
    tokenizer = _load_cached_tokenizer(str((DEFAULT_EG2_ONNX_DIR / "tokenizer.json").resolve()))
    prompts = load_task_prompts()
    def bounded_excerpt(text, prompt):
        text = text.strip()[:1200]
        encoded = tokenizer.encode(text, add_special_tokens=False)
        if len(encoded.ids) > 400:
            text = text[:encoded.offsets[399][1]].strip()
        if not text or len(tokenizer.encode(prompt + text).ids) > 512:
            raise ValueError("CANARY_TOKEN_BUDGET_EXCEEDED")
        return text
    docs, queries, identities = [], [], []
    snapshot_digest = hashlib.sha256(manifest_bytes).hexdigest()
    for page in select_pages_v1(snapshot["pages"], args.limit, snapshot_digest):
        url = page["canonicalUrl"]
        text = (root / page["artifactRefs"]["normalizedText"]).read_bytes().decode("utf-8")
        normalized = _normalize_ws(text)
        coord = build_doc_coordinate(provider="stanfordnlp", product="dspy",
                                     product_version=version, url=url, content_hash=_sha(normalized))
        chunks = chunk_document(source_id=f"stanfordnlp:dspy:{version}:{url}",
                                source_revision=_sha(normalized), source_url=url,
                                title=page["title"], text=text, doc_coordinate=coord,
                                chunk_identity_version="V2")
        if not chunks:
            continue
        chunk = chunks[0]
        # Bound the diagnostic input explicitly. Full chunk evidence remains identified.
        doc = bounded_excerpt(chunk.text, prompts["Document"])
        query = bounded_excerpt(page["title"], prompts["Retrieval-query"])
        if not doc or not query:
            continue
        docs.append(doc)
        queries.append(query)
        identities.append({"chunkId": chunk.chunk_id, "evidenceRevision": chunk.chunk_evidence_revision,
                           "url": url, "documentInputSha256": _sha(doc), "queryInputSha256": _sha(query),
                           "documentExcerpt": doc != chunk.text.strip()})
        if len(docs) == args.limit:
            break
    if len(docs) != args.limit or len({i["chunkId"] for i in identities}) != args.limit:
        raise ValueError("CANARY_COHORT_INVALID")
    manifest = PipelineManifest(manifest_revision="local-canary", workspace_revision="local-snapshot",
        source_snapshot_revision=hashlib.sha256(manifest_bytes).hexdigest(), producer_revision="canary-v1",
        output_root="", sources=(), qdrant_collection="", qdrant_url="", qdrant_api_key_env=None,
        embedding_url=args.worker_url, embedding_model=args.model_id, low_rank=0, kmeans_clusters=0,
        som_rows=0, som_columns=0, embedding_backend="EG2_ONNX", embedding_batch_size=4)
    # The existing helper verifies worker identity, normalization, provider and input receipts.
    from atlas_graph_runtime.eg2_onnx_adapter_v1 import Eg2OnnxClientV1
    if Eg2OnnxClientV1(base_url=args.worker_url).health().get("artifact_manifest_sha256") != args.artifact_sha256:
        raise ValueError("EG2_ARTIFACT_PIN_MISMATCH")
    vectors, doc_receipt = _embed_manifest_texts_v1(manifest, docs, purpose="document")
    query_vectors, query_receipt = _embed_manifest_texts_v1(manifest, queries, purpose="query")
    if any(r.get("artifact_manifest_sha256") != args.artifact_sha256 for r in (doc_receipt, query_receipt)):
        raise ValueError("EG2_ARTIFACT_PIN_CHANGED")
    spec = importlib.util.spec_from_file_location("atlas_ssl_baseline", ROOT / "scripts/atlas/eval-okf-ssl-baseline-v1.py")
    baseline = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(baseline)
    score_sets = {"eg2_768": query_vectors @ vectors.T, "bm25": baseline.bm25(queries, docs)}
    for dimension in (512, 256, 128):
        score_sets[f"eg2_mrl{dimension}"] = baseline.prefix(query_vectors, dimension) @ baseline.prefix(vectors, dimension).T
    def rank_metrics(scores):
        if not np.isfinite(scores).all():
            raise ValueError("CANARY_SCORES_NONFINITE")
        # Equal scores count against the paired result, as in the existing baseline.
        ranks = baseline.ranks(scores)
        return {"ranks": ranks.tolist(), "recallAt1": float((ranks <= 1).mean()),
                "recallAt10": float((ranks <= 10).mean()), "mrr": float((1 / ranks).mean())}
    metrics = {name: rank_metrics(scores) for name, scores in score_sets.items()}
    ranks = metrics["eg2_768"]["ranks"]
    report = {"schema": "atlas.dspy-eg2-local-canary.v1", "version": version,
              "snapshotManifestSha256": snapshot_digest,
              "selection": "SHA256_MANIFEST_AND_URL_V1",
              "inputPolicy": {"documentPrompt": "Document", "queryPrompt": "Retrieval-query",
                              "maxCharacters": 1200, "maxContentTokens": 400, "maxFormattedTokens": 512},
              "cohort": identities, "documentRecipe": doc_receipt, "queryRecipe": query_receipt,
              "knownItemRanks": ranks, "recallAt1": metrics["eg2_768"]["recallAt1"],
              "mrr": metrics["eg2_768"]["mrr"], "metrics": metrics,
              "evaluation": "TITLE_TO_EXCERPT_DIAGNOSTIC_UNREVIEWED",
              "canonicalAuthority": False, "datastoreWritesPerformed": False}
    output = args.output.resolve()
    if not output.is_relative_to((ROOT / ".tmp/review").resolve()):
        raise ValueError("CANARY_OUTPUT_OUTSIDE_REVIEW")
    with output.open("x", encoding="utf-8") as stream:
        json.dump(report, stream, indent=2, ensure_ascii=False)
        stream.write("\n")
    print(json.dumps({"output": str(output), "rows": args.limit,
                      "metrics": {k: {m: v for m, v in result.items() if m != "ranks"}
                                  for k, result in metrics.items()}}))


if __name__ == "__main__":
    main()
