#!/usr/bin/env python3
"""Wave 17 symbol precision & qualification classifier over Wave 16 .okf crosswalk.

Strictly read-only (writes: 0 to PG18/Qdrant/Neo4j/docs/.okf).
Evaluates ALL 56 Wave 16 crosswalk rows + ALL 227 proposals using:
  - SymbolQuality enum: QUALIFIED | CONTEXT_REQUIRED | SUSPECT
  - 5-tier matching hierarchy (never leaf-falling back on generic verbs/methods!)
  - Concatenation corruption detector (tconsole.log, tTodo.reset, dbdb.connect)
  - Product-language compatibility check (postgresql/pgvector SQL != JS/TS)
  - Preserves rejected/suspect rows as labeled hard-negative candidates
  - Emits a read-only PG18 symbols[] backfill proposal (expected_previous_symbols: [])
"""
from __future__ import annotations

import hashlib
import json
import re
import subprocess
from collections import Counter
from enum import Enum
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[2]
W16_DIR = ROOT / ".tmp" / "atlas" / "wave16-okf-doc-symbol-index-v1"
OUT_DIR = ROOT / ".tmp" / "atlas" / "wave17-symbol-qualification-v1"


class SymbolQuality(str, Enum):
    QUALIFIED = "QUALIFIED"
    CONTEXT_REQUIRED = "CONTEXT_REQUIRED"
    SUSPECT = "SUSPECT"


GENERIC_NAMES = {
    "add", "data", "error", "value", "result", "item", "items", "get", "set",
    "has", "run", "test", "main", "log", "reset", "push", "pop", "now", "load",
    "query", "handle", "resolve", "invalidate", "reverse", "extract", "create",
    "props", "vector", "geometry", "migrate", "crc32",
}

STDLIB_RECEIVERS = {"console", "array", "object", "json", "math", "string", "number", "window", "document", "body", "formdata"}
SQL_PRODUCTS = {"postgresql", "pgvector"}
TS_PRODUCTS = {"svelte", "sveltekit", "bits-ui", "drizzle-orm", "drizzle-kit"}

# Known markdown/escaped-tab concatenation artifacts (leading 't' before lowercase/camel or doubled token)
TAB_CONCAT_RE = re.compile(r"^t(?:console|Todo|const|let|var|return|function|export|import)\b")


def is_concat_corruption(name: str) -> tuple[bool, str | None]:
    if TAB_CONCAT_RE.match(name):
        return True, "ESCAPED_TAB_CONCAT_PREFIX"
    if "." in name:
        lhs = name.split(".", 1)[0].lower()
        if len(lhs) >= 4 and len(lhs) % 2 == 0 and lhs[: len(lhs) // 2] == lhs[len(lhs) // 2 :]:
            return True, "DOUBLED_TOKEN_CONCAT"
    return False, None


def classify_row(row: dict[str, Any]) -> dict[str, Any]:
    name = str(row["docSymbol"]).strip()
    prod = str(row["product"]).lower()
    kind = str(row["docSymbolKind"])
    repo_kinds = [str(k) for k in row.get("matchedRepoKinds", [])]
    repo_cnt = int(row.get("matchedRepoCount", 0))
    leaf = name.rsplit(".", 1)[-1].lower()
    lhs = name.split(".", 1)[0].lower() if "." in name else ""

    reasons: list[str] = []
    quality = SymbolQuality.QUALIFIED
    tier = "TIER1_EXACT_QUALIFIED_CANDIDATE"

    # 1. Corruption check
    bad_concat, concat_reason = is_concat_corruption(name)
    if not name or re.search(r"\s", name):
        quality = SymbolQuality.SUSPECT
        tier = "TIER5_REJECTED_HARD_NEGATIVE"
        reasons.append("EMPTY_OR_WHITESPACE")
    elif bad_concat:
        quality = SymbolQuality.SUSPECT
        tier = "TIER5_REJECTED_HARD_NEGATIVE"
        reasons.append(str(concat_reason))
    # 2. SQL example table / language mismatch check
    elif prod in SQL_PRODUCTS and kind in ("sql_object", "bare_call"):
        has_sql_repo = any(k.endswith(":sql") or k.endswith(":pgsql") for k in repo_kinds)
        if not has_sql_repo:
            quality = SymbolQuality.SUSPECT
            tier = "TIER5_REJECTED_HARD_NEGATIVE"
            reasons.append("LANGUAGE_MISMATCH_SQL_DOC_VS_NON_SQL_REPO")
    # 3. Stdlib receiver / DOM API (classify explicitly before generic leaf fallback)
    elif lhs in STDLIB_RECEIVERS:
        quality = SymbolQuality.CONTEXT_REQUIRED
        tier = "TIER4_STDLIB_OR_DOM_CONTEXT_REQUIRED"
        reasons.append(f"STDLIB_OR_DOM_RECEIVER:{lhs}")
    # 4. Leaf fallback trap on dotted expressions (e.g., searchParams.get matching 62 repo .get methods)
    elif "." in name and leaf in GENERIC_NAMES and repo_cnt >= 10:
        quality = SymbolQuality.SUSPECT
        tier = "TIER5_REJECTED_HARD_NEGATIVE"
        reasons.append("GENERIC_LEAF_FALLBACK_INFLATION")
    # 5. Bare generic identifier or unqualified single token
    elif leaf in GENERIC_NAMES and "." not in name:
        quality = SymbolQuality.CONTEXT_REQUIRED
        tier = "TIER4_GENERIC_IDENTIFIER_CONTEXT_REQUIRED"
        reasons.append("BARE_GENERIC_IDENTIFIER")
    # 6. Product/repo symbol kind mismatch (e.g. TS type matching unknown-lang function)
    elif prod in TS_PRODUCTS and kind in ("type", "interface") and not any(k.startswith(("type:", "interface:")) for k in repo_kinds):
        quality = SymbolQuality.CONTEXT_REQUIRED
        tier = "TIER3_KIND_MISMATCH_CONTEXT_REQUIRED"
        reasons.append("DOC_TYPE_MATCHED_NON_TYPE_REPO_SYMBOL")
    elif "." in name and kind == "method_call":
        tier = "TIER2_QUALIFIED_METHOD_CANDIDATE"
        reasons.append("QUALIFIED_RECEIVER_METHOD_NEEDS_TYPE_CHECK")
    elif prod in TS_PRODUCTS and kind == "type" and any(k.startswith("type:ts") for k in repo_kinds):
        tier = "TIER1_EXACT_QUALIFIED_CANDIDATE"
        reasons.append("EXACT_TYPE_AND_LANG_MATCH")
    else:
        quality = SymbolQuality.CONTEXT_REQUIRED
        tier = "TIER4_NEEDS_SIGNATURE_AND_IMPORT_PROOF"
        reasons.append("NO_IMPORT_OR_SIGNATURE_PROOF")

    return {
        **row,
        "quality": quality.value,
        "matchTier": tier,
        "reasons": reasons,
        "hardNegativeCandidate": quality == SymbolQuality.SUSPECT,
        "verifiedResolution": False,
        "canonicalAuthority": False,
    }


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    cw_rows = [json.loads(l) for l in (W16_DIR / "doc_to_repo_crosswalk.ndjson").read_text(encoding="utf-8").splitlines() if l.strip()]
    prop_rows = [json.loads(l) for l in (W16_DIR / "doc_symbol_proposals.ndjson").read_text(encoding="utf-8").splitlines() if l.strip()]

    qualified_rows = [classify_row(r) for r in cw_rows]
    hard_negatives = [r for r in qualified_rows if r["hardNegativeCandidate"]]
    q_counts = Counter(r["quality"] for r in qualified_rows)
    t_counts = Counter(r["matchTier"] for r in qualified_rows)

    # Read-only PG18 chunk verification for backfill proposal (ONLY QUALIFIED + Tier2 non-suspect!)
    res = subprocess.run(
        ["docker", "exec", "-i", "legal-ai-postgres", "psql", "-U", "legal_admin", "-d", "legal_ai_db", "-v", "ON_ERROR_STOP=1", "-At",
         "-c", "BEGIN READ ONLY; SELECT chunk_id || '|' || evidence_revision || '|' || COALESCE(cardinality(symbols),0)::text FROM public.atlas_external_doc_chunks; ROLLBACK;"],
        text=True, encoding="utf-8", capture_output=True, check=True,
    )
    chunk_meta = {}
    for line in res.stdout.splitlines():
        parts = line.split("|")
        if len(parts) == 3:
            chunk_meta[parts[0]] = {"evidenceRevision": parts[1], "prevSymbolCount": int(parts[2])}

    backfill_by_chunk: dict[str, set[str]] = {}
    for r in qualified_rows:
        if r["quality"] == SymbolQuality.QUALIFIED.value and r["chunkId"] in chunk_meta:
            backfill_by_chunk.setdefault(r["chunkId"], set()).add(r["docSymbol"])

    backfill_proposals = [
        {
            "chunk_id": cid,
            "evidence_revision": chunk_meta[cid]["evidenceRevision"],
            "symbols": sorted(syms),
            "expected_previous_symbols": [],
            "observed_previous_symbol_count": chunk_meta[cid]["prevSymbolCount"],
            "admission_status": "PROPOSAL_ONLY",
            "canonical_authority": False,
        }
        for cid, syms in sorted(backfill_by_chunk.items())
    ]

    # Regression fixture self-check on all 6 explicitly named symbols
    fixture_checks = {
        "tconsole.log": classify_row({"docSymbol": "tconsole.log", "product": "svelte", "docSymbolKind": "method_call", "matchedRepoCount": 154, "matchedRepoKinds": ["method:ts"]})["quality"],
        "dbdb.connect": classify_row({"docSymbol": "dbdb.connect", "product": "drizzle-orm", "docSymbolKind": "method_call", "matchedRepoCount": 1, "matchedRepoKinds": ["method:ts"]})["quality"],
        "console.log": classify_row({"docSymbol": "console.log", "product": "svelte", "docSymbolKind": "method_call", "matchedRepoCount": 154, "matchedRepoKinds": ["method:ts"]})["quality"],
        "array.push": classify_row({"docSymbol": "array.push", "product": "svelte", "docSymbolKind": "method_call", "matchedRepoCount": 10, "matchedRepoKinds": ["method:ts"]})["quality"],
        "add": classify_row({"docSymbol": "add", "product": "svelte", "docSymbolKind": "bare_call", "matchedRepoCount": 20, "matchedRepoKinds": ["function:ts"]})["quality"],
        "data": classify_row({"docSymbol": "data", "product": "sveltekit", "docSymbolKind": "bare_call", "matchedRepoCount": 30, "matchedRepoKinds": ["type:ts"]})["quality"],
        "error": classify_row({"docSymbol": "error", "product": "sveltekit", "docSymbolKind": "bare_call", "matchedRepoCount": 12, "matchedRepoKinds": ["function:ts"]})["quality"],
    }
    assert fixture_checks["tconsole.log"] == "SUSPECT"
    assert fixture_checks["dbdb.connect"] == "SUSPECT"
    assert fixture_checks["console.log"] == "CONTEXT_REQUIRED"
    assert fixture_checks["array.push"] == "CONTEXT_REQUIRED"
    assert fixture_checks["add"] == "CONTEXT_REQUIRED"
    assert fixture_checks["data"] == "CONTEXT_REQUIRED"
    assert fixture_checks["error"] == "CONTEXT_REQUIRED"

    qual_bytes = ("\n".join(json.dumps(r, separators=(",", ":")) for r in qualified_rows) + "\n").encode("utf-8")
    hn_bytes = ("\n".join(json.dumps(r, separators=(",", ":")) for r in hard_negatives) + "\n").encode("utf-8")
    bf_bytes = ("\n".join(json.dumps(r, separators=(",", ":")) for r in backfill_proposals) + "\n").encode("utf-8")

    (OUT_DIR / "qualified_crosswalk.ndjson").write_bytes(qual_bytes)
    (OUT_DIR / "hard_negative_candidates.ndjson").write_bytes(hn_bytes)
    (OUT_DIR / "symbols_backfill_proposal.ndjson").write_bytes(bf_bytes)

    report = {
        "schema": "atlas.wave17-symbol-qualification.v1",
        "status": "PROPOSAL_ONLY",
        "canonicalAuthority": False,
        "trainingEligible": False,
        "writes": {"postgres": 0, "qdrant": 0, "neo4j": 0, "docsOkf": 0},
        "beforeWave16": {
            "proposals": len(prop_rows),
            "crosswalkRows": len(cw_rows),
            "pg18ChunksMissingSymbols": sum(1 for v in chunk_meta.values() if v["prevSymbolCount"] == 0),
            "pg18ChunksTotal": len(chunk_meta),
        },
        "afterWave17": {
            "qualityCounts": dict(q_counts),
            "tierCounts": dict(t_counts),
            "hardNegativeRows": len(hard_negatives),
            "qualifiedSymbolNames": sorted({r["docSymbol"] for r in qualified_rows if r["quality"] == "QUALIFIED"}),
            "backfillProposalChunks": len(backfill_proposals),
            "backfillApplied": False,
        },
        "regressionFixtures": fixture_checks,
        "checksums": {
            "qualifiedCrosswalkSha256": "sha256:" + hashlib.sha256(qual_bytes).hexdigest(),
            "hardNegativesSha256": "sha256:" + hashlib.sha256(hn_bytes).hexdigest(),
            "backfillProposalSha256": "sha256:" + hashlib.sha256(bf_bytes).hexdigest(),
        },
    }
    (OUT_DIR / "report.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
