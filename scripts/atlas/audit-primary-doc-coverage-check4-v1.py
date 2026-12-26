#!/usr/bin/env python3
"""Blueprint Check 4: Drizzle ORM/Kit Primary Doc Stage-4 Enrichment & Node.js/CUDA Gap Audit.

Materializes local Stage-4 API KV cards, Tree-sitter CST blocks, and N-ary tuples from the
already-captured primary Drizzle ORM (`docs/.okf/pinned/drizzle-orm/raw/*.md`) and Drizzle Kit
(`docs/.okf/pinned/drizzle-kit/raw/*.md`) pages, while auditing the thin `llms-full.txt` files
(`drizzle`, `nodejs`, `cuda`) so keyword expansions for uncaptured namespaces remain strictly
proposal-gated (`PROPOSAL_GATED_PRIMARY_CAPTURE_PENDING`).

Strictly read-only against all datastores (`canonicalAuthority: false`, `databaseWritesPerformed: false`).
"""
from __future__ import annotations

import argparse
import hashlib
import importlib.util
import json
from pathlib import Path
from typing import Any, Sequence

REPO_ROOT = Path(__file__).resolve().parents[2]


def _sha256_file(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def _load_corpus_builder() -> Any:
    spec = importlib.util.spec_from_file_location(
        "build_okf_doc_corpus_kv_nary_v1",
        REPO_ROOT / "scripts" / "atlas" / "build-okf-doc-corpus-kv-nary-v1.py",
    )
    assert spec and spec.loader
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def _inspect_llms_txt(rel_path: str) -> dict[str, Any]:
    p = REPO_ROOT / rel_path
    if not p.exists():
        return {"path": rel_path, "exists": False, "bytes": 0, "lines": 0, "sha256": None}
    raw = p.read_bytes()
    return {
        "path": rel_path,
        "exists": True,
        "bytes": len(raw),
        "lines": len(raw.decode("utf-8", errors="replace").splitlines()),
        "sha256": f"sha256:{hashlib.sha256(raw).hexdigest()}",
    }


def run_primary_doc_coverage_check4_v1(
    *,
    drizzle_orm_out_dir: Path | None = None,
    drizzle_kit_out_dir: Path | None = None,
) -> dict[str, Any]:
    builder = _load_corpus_builder()

    orm_out = drizzle_orm_out_dir or (REPO_ROOT / ".tmp" / "review" / "okf-corpus-drizzle-orm-pinned-v1")
    kit_out = drizzle_kit_out_dir or (REPO_ROOT / ".tmp" / "review" / "okf-corpus-drizzle-kit-pinned-v1")

    orm_receipt = builder.process_corpus_v1(
        corpus_id="drizzle-orm-pinned-v1",
        source_dir=REPO_ROOT / "docs" / ".okf" / "pinned" / "drizzle-orm" / "raw",
        glob_pattern="*.md",
        feature_namespace="database.drizzle.orm",
        product="Drizzle ORM",
        version="0.45.2",
        ontology_ref="ATLASDOM:database.postgresql",
        default_lang="typescript",
        out_dir=orm_out,
        overwrite=True,
    )

    kit_receipt = builder.process_corpus_v1(
        corpus_id="drizzle-kit-pinned-v1",
        source_dir=REPO_ROOT / "docs" / ".okf" / "pinned" / "drizzle-kit" / "raw",
        glob_pattern="*.md",
        feature_namespace="database.drizzle.migrations",
        product="Drizzle Kit",
        version="0.31.x",
        ontology_ref="ATLASDOM:database.postgresql",
        default_lang="typescript",
        out_dir=kit_out,
        overwrite=True,
    )

    trt_receipt_path = REPO_ROOT / ".tmp" / "review" / "okf-corpus-tensorRTX7_26-v1" / "api-kv-receipt-v1.json"
    cuvs_receipt_path = REPO_ROOT / ".tmp" / "review" / "okf-corpus-nvidia-cuvs-raft-v1" / "api-kv-receipt-v1.json"
    trt_cards = json.loads(trt_receipt_path.read_text(encoding="utf-8")).get("cards", 0) if trt_receipt_path.exists() else 0
    cuvs_cards = json.loads(cuvs_receipt_path.read_text(encoding="utf-8")).get("cards", 0) if cuvs_receipt_path.exists() else 0

    otel_node_meta = REPO_ROOT / "docs" / ".okf" / "dev" / "opentelemetry-nodejs-acquisition-v1.json"

    namespaces = {
        "drizzle": {
            "posture": "PRIMARY_DOCS_ENRICHED_LOCAL_STAGE4",
            "keywordExpansionGate": "GROUNDED_IN_PINNED_PRIMARY_DOCS",
            "thinLlmsTxt": _inspect_llms_txt("docs/llms/generated/drizzle.llms-full.txt"),
            "primarySources": [
                {
                    "corpusId": orm_receipt["corpusId"],
                    "sourceDir": "docs/.okf/pinned/drizzle-orm/raw",
                    "sourceFiles": orm_receipt["sourceFiles"],
                    "cards": orm_receipt["cards"],
                    "codeCstBlocks": orm_receipt["codeCstBlocks"],
                    "naryTuples": orm_receipt["naryTuples"],
                    "cardsPayloadSha256": f"sha256:{orm_receipt['cardsPayloadSha256']}",
                },
                {
                    "corpusId": kit_receipt["corpusId"],
                    "sourceDir": "docs/.okf/pinned/drizzle-kit/raw",
                    "sourceFiles": kit_receipt["sourceFiles"],
                    "cards": kit_receipt["cards"],
                    "codeCstBlocks": kit_receipt["codeCstBlocks"],
                    "naryTuples": kit_receipt["naryTuples"],
                    "cardsPayloadSha256": f"sha256:{kit_receipt['cardsPayloadSha256']}",
                },
            ],
            "combinedPrimaryTotals": {
                "sourceFiles": orm_receipt["sourceFiles"] + kit_receipt["sourceFiles"],
                "cards": orm_receipt["cards"] + kit_receipt["cards"],
                "codeCstBlocks": orm_receipt["codeCstBlocks"] + kit_receipt["codeCstBlocks"],
                "naryTuples": orm_receipt["naryTuples"] + kit_receipt["naryTuples"],
            },
        },
        "cuda": {
            "posture": "PARTIAL_PRIMARY_DOCS_TRT_RTX_AND_CUVS_ONLY",
            "keywordExpansionGate": "PROPOSAL_GATED_PRIMARY_CAPTURE_PENDING",
            "thinLlmsTxt": _inspect_llms_txt("docs/llms/generated/cuda.llms-full.txt"),
            "existingSpecializedStage4": {
                "tensorRtx7Cards": trt_cards,
                "cuvsRaftCards": cuvs_cards,
            },
            "missingPrimaryScope": [
                "CUDA Runtime & Driver C++ API reference (cudaMallocAsync, stream/event ordering, occupancy)",
                "PTX / Cooperative Groups / Unified Memory primary chapters beyond thin llms-full.txt summary",
            ],
        },
        "nodejs": {
            "posture": "THIN_LLMS_TXT_ONLY_PROPOSAL_GATED",
            "keywordExpansionGate": "PROPOSAL_GATED_PRIMARY_CAPTURE_PENDING",
            "thinLlmsTxt": _inspect_llms_txt("docs/llms/generated/nodejs.llms-full.txt"),
            "auxiliaryAcquisitionMetadataExists": otel_node_meta.exists(),
            "missingPrimaryScope": [
                "Node.js v22 official API docs (node:worker_threads, node:stream/web, Node-API v9, V8 buffers)",
            ],
        },
    }

    report: dict[str, Any] = {
        "schema": "atlas.blueprint-check4-primary-doc-audit.v1",
        "canonicalAuthority": False,
        "productionAdmission": False,
        "databaseWritesPerformed": False,
        "namespaces": namespaces,
    }
    canonical_bytes = json.dumps(report, sort_keys=True, separators=(",", ":")).encode("utf-8")
    report["reportSha256"] = f"sha256:{hashlib.sha256(canonical_bytes).hexdigest()}"
    return report


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Run Blueprint Check 4 Drizzle enrichment & Node.js/CUDA gap audit.")
    parser.add_argument(
        "--out",
        type=Path,
        default=REPO_ROOT / ".tmp" / "review" / "blueprint-check4-primary-doc-audit-v1.json",
    )
    args = parser.parse_args(argv)
    report = run_primary_doc_coverage_check4_v1()
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(
        json.dumps(
            {
                "schema": report["schema"],
                "drizzlePrimaryTotals": report["namespaces"]["drizzle"]["combinedPrimaryTotals"],
                "cudaPosture": report["namespaces"]["cuda"]["posture"],
                "nodejsPosture": report["namespaces"]["nodejs"]["posture"],
                "databaseWritesPerformed": report["databaseWritesPerformed"],
                "reportSha256": report["reportSha256"],
            },
            indent=2,
        )
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
