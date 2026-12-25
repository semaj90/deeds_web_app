"""Render and verify the OKF Running Corpus & Specification Wiki Workboard.

Reads `.okf/corpora/corpus-wiki-workboard-v1.yaml`, verifies that every declared
`okf_profile`, `local_source`, and `receipt_path` exists on disk, and writes the
deterministic Markdown wiki workboard to `.okf/corpora/corpus-wiki-workboard-v1.md`.

Usage:
  py -3.13 scripts/atlas/build-okf-corpus-wiki-workboard-v1.py
"""
from __future__ import annotations

import json
from collections import Counter
from pathlib import Path
from typing import Any

import yaml

ROOT = Path(__file__).resolve().parents[2]
YAML_PATH = ROOT / ".okf/corpora/corpus-wiki-workboard-v1.yaml"
MD_PATH = ROOT / ".okf/corpora/corpus-wiki-workboard-v1.md"

CATEGORY_TITLES = {
    "datastores_and_search": "Datastores & Search Engines",
    "languages_and_runtimes": "Programming Languages & Runtimes",
    "frameworks_and_libraries": "Frameworks & Libraries",
    "protocols_rfcs_w3c": "Network Protocols, RFCs & W3C Specs",
    "native_apis_and_binary": "Native APIs & Binary Formats",
}


def verify_and_render_workboard_v1(yaml_path: Path = YAML_PATH, *, repo_root: Path = ROOT) -> tuple[str, dict[str, Any]]:
    data = yaml.safe_load(yaml_path.read_text(encoding="utf-8"))
    if data.get("canonical_authority") is not False:
        raise ValueError("WORKBOARD_CANONICAL_AUTHORITY_MUST_BE_FALSE")
    entries = data.get("entries") or []
    seen_ids: set[str] = set()
    stage_counts: Counter[int] = Counter()
    missing_paths: list[str] = []

    for e in entries:
        eid = e["id"]
        if eid in seen_ids:
            raise ValueError(f"DUPLICATE_WORKBOARD_ID:{eid}")
        seen_ids.add(eid)
        stage_counts[int(e["completed_stage"])] += 1
        for field in ("okf_profile", "local_source", "receipt_path"):
            val = e.get(field)
            if val is not None and not (repo_root / val).exists():
                missing_paths.append(f"{eid}.{field}:{val}")

    if missing_paths:
        raise ValueError(f"WORKBOARD_MISSING_PATHS:{','.join(missing_paths)}")

    lines: list[str] = [
        "# OKF Running Corpus & Specification Wiki Workboard",
        "",
        f"> Auto-rendered from `.okf/corpora/corpus-wiki-workboard-v1.yaml` (`updated_at: {data['updated_at']}`, `canonical_authority: false`).",
        "> Tracks every language, library, datastore, RFC/W3C spec, and native API across the 7-stage documentation-to-ACE pipeline.",
        "",
        "## 7-Stage Completion Pipeline",
        "",
        "1. **Version Pinned** (`toolchain_versions` resolved in `.okf/languages/`)",
        "2. **Local Source Acquired** (PDF / HTML snapshot / RFC text saved under `.okf/docs/` or `docs/.okf/`)",
        "3. **Text + Tree-sitter Chunked** (native text/HTML + Tree-sitter CST + exact UTF-8 byte spans)",
        "4. **API KV + N-ary Tuples** (typed `featureLabel` cards + `arity >= 3` `PROPOSAL_ONLY` tuples + OBO CURIEs)",
        "5. **EG2 RTX Embedded (PG18)** (`:18094` FP32 768D + MRL512 in PostgreSQL 18 `pgvector` HNSW)",
        "6. **Qdrant Turbo8 / BM25 Fanout** (`codebase_chunks_eg2_768_turbo8` / `_mrl512_turbo8` + ParadeDB BM25)",
        "7. **Evaluated & Admitted** (held-out Recall@10 / MRR / nDCG@10 + human ontology/eval sign-off)",
        "",
        "## Overall Progress",
        "",
        f"- **Total tracked specs/products:** {len(entries)}",
        f"- **Stage >= 4 (API KV + N-ary Tuples proven):** {sum(v for k, v in stage_counts.items() if k >= 4)}",
        f"- **Stage >= 2 (Local source captured):** {sum(v for k, v in stage_counts.items() if k >= 2)}",
        f"- **Stage 1 (Version pinned / docs queued):** {stage_counts.get(1, 0)}",
        "",
    ]

    for cat_key, cat_title in CATEGORY_TITLES.items():
        cat_entries = [e for e in entries if e["category"] == cat_key]
        if not cat_entries:
            continue
        lines.extend([
            f"## {cat_title}",
            "",
            "| Spec / Product | Version | Stage | Status | Local Source / Receipt | Notes |",
            "|---|---|---:|---|---|---|",
        ])
        for e in cat_entries:
            src = e.get("receipt_path") or e.get("local_source") or "*(queued)*"
            check = "[x]" if int(e["completed_stage"]) >= 7 else "[ ]"
            lines.append(
                f"| {check} **{e['name']}** (`{e['feature_namespace']}`) | `{e['version']}` | **{e['completed_stage']}/7** | `{e['status']}` | `{src}` | {e['notes']} |"
            )
        lines.append("")

    summary = {
        "schema": "atlas.okf-corpus-wiki-workboard-summary.v1",
        "totalEntries": len(entries),
        "stageCounts": {str(k): v for k, v in sorted(stage_counts.items())},
        "canonicalAuthority": False,
        "databaseWrites": False,
    }
    return "\n".join(lines), summary


def main() -> int:
    md, summary = verify_and_render_workboard_v1()
    MD_PATH.write_text(md, encoding="utf-8", newline="\n")
    print(json.dumps(summary, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
