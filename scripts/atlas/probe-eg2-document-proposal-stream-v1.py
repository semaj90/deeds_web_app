"""Bounded local snapshot → transient EG2 proposal smoke; no datastore writes."""
import argparse
import hashlib
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "python"))
from atlas_dspy_corpus_config_v1 import qualified_dspy_snapshot_version_v1
from atlas_doc_coordinate import build_doc_coordinate
from atlas_external_docs import chunk_document, _normalize_ws, _sha
from atlas_okf_docs_pipeline import PipelineManifest, iter_eg2_document_proposals_v1


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("snapshot", type=Path)
    parser.add_argument("--worker-url", required=True)
    parser.add_argument("--model-id", required=True)
    parser.add_argument("--artifact-sha256", required=True)
    parser.add_argument("--tokenizer-sha256", required=True)
    parser.add_argument("--output", required=True, type=Path)
    args = parser.parse_args()
    version = qualified_dspy_snapshot_version_v1(args.snapshot)
    raw = (args.snapshot / "manifest.json").read_bytes()
    snapshot = json.loads(raw)
    digest = hashlib.sha256(raw).hexdigest()
    def chunks():
        count = 0
        for page in sorted(snapshot["pages"], key=lambda p: p.get("canonicalUrl", "")):
            if page.get("status") != "FETCHED":
                continue
            url = page["canonicalUrl"]
            text = (args.snapshot / page["artifactRefs"]["normalizedText"]).read_bytes().decode("utf-8")
            coord = build_doc_coordinate(provider="stanfordnlp", product="dspy",
                product_version=version, url=url, content_hash=_sha(_normalize_ws(text)))
            for chunk in chunk_document(source_id=f"stanfordnlp:dspy:{version}:{url}",
                source_revision=_sha(_normalize_ws(text)), source_url=url, title=page["title"],
                text=text, maximum_chars=1200, overlap_chars=100, doc_coordinate=coord,
                chunk_identity_version="V2"):
                yield chunk
                count += 1
                if count == 4:
                    return
    manifest = PipelineManifest(manifest_revision=digest, workspace_revision="local-snapshot",
        source_snapshot_revision=digest, producer_revision="stream-smoke-v1", output_root="",
        sources=(), qdrant_collection="", qdrant_url="", qdrant_api_key_env=None,
        embedding_url=args.worker_url, embedding_model=args.model_id, low_rank=0,
        kmeans_clusters=0, som_rows=0, som_columns=0, embedding_backend="EG2_ONNX",
        embedding_batch_size=4)
    rows = []
    for proposals, _vectors in iter_eg2_document_proposals_v1(manifest, chunks(),
            expected_artifact_sha256=args.artifact_sha256,
            expected_tokenizer_sha256=args.tokenizer_sha256, maximum_chars=1200):
        rows.extend(proposals)
    if not rows:
        raise ValueError("NO_QUALIFIED_CHUNKS")
    receipt = {"schema": "atlas.eg2-document-stream-smoke.v1", "snapshot_sha256": digest,
        "rows": rows, "canonicalAuthority": False, "datastoreWrites": False}
    with args.output.open("x", encoding="utf-8") as out:
        json.dump(receipt, out, indent=2, sort_keys=True)
    print(json.dumps({"proposed": len(rows), "datastoreWrites": False}))


if __name__ == "__main__":
    main()
