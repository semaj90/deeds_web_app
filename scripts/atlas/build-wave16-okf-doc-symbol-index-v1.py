#!/usr/bin/env python3
"""Build a Pydantic-validated .okf official-doc symbol index & repo crosswalk (read-only, zero keys).

Reads live PG18 atlas_external_doc_{pages,chunks} (BEGIN READ ONLY ... ROLLBACK) plus
docs/.okf/{pinned,langextract} and reconciles extracted doc API symbols against
public.atlas_symbol_registry (42,922) and the OAK-08-resolved .obo vocabulary (126 terms, 0 conflicts).

Outputs ONLY to .tmp/atlas/wave16-okf-doc-symbol-index-v1/ (writes: 0 to PG18/Qdrant/Neo4j/docs/.okf).
NEVER stores API keys. Official doc symbols remain strictly distinct from local repo symbols.
"""
from __future__ import annotations

import hashlib
import json
import re
import subprocess
import sys
from collections import Counter
from pathlib import Path
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "python"))

from parent_atlas_ontology.obo_register_tuple_driver_v1 import OBO_FILES, parse_obo  # noqa: E402

OAK08_V2 = ROOT / ".tmp" / "atlas" / "wave16-oak08-post-fix-v1" / "oak08-post-fix-receipt-v2.json"
OUT_DIR = ROOT / ".tmp" / "atlas" / "wave16-okf-doc-symbol-index-v1"

# Strict extraction patterns for official doc signatures & code blocks
DEF_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    ("function", re.compile(r"\b(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_][A-Za-z0-9_]{2,})\b")),
    ("class", re.compile(r"\b(?:export\s+)?class\s+([A-Za-z_][A-Za-z0-9_]{2,})\b")),
    ("interface", re.compile(r"\b(?:export\s+)?interface\s+([A-Za-z_][A-Za-z0-9_]{2,})\b")),
    ("type", re.compile(r"\b(?:export\s+)?type\s+([A-Za-z_][A-Za-z0-9_]{2,})\s*=")),
    ("sql_object", re.compile(r"\bCREATE\s+(?:INDEX|TABLE|FUNCTION|VIEW|EXTENSION)\s+(?:IF\s+NOT\s+EXISTS\s+)?([A-Za-z_][A-Za-z0-9_.]{2,})\b", re.I)),
    ("py_def", re.compile(r"^\s*(?:async\s+)?def\s+([A-Za-z_][A-Za-z0-9_]{2,})\s*\(", re.M)),
    ("method_call", re.compile(r"\b([A-Za-z_][A-Za-z0-9_]{2,}\.[A-Za-z_][A-Za-z0-9_]{2,})\s*\(")),
    ("bare_call", re.compile(r"^([A-Za-z_][A-Za-z0-9_]{2,})\s*\(")),
)

NOISE_SYMS = {
    "if", "for", "while", "switch", "return", "catch", "function", "class",
    "export", "import", "from", "default", "const", "let", "var", "new",
    "typeof", "void", "true", "false", "null", "undefined", "get", "set",
    # Generic/stdlib leaf names and doc-markdown noise (prevent noisy crosswalk hits)
    "add", "all", "and", "any", "data", "error", "fail", "fetch", "find",
    "info", "key", "keys", "list", "log", "map", "name", "next", "not",
    "one", "push", "pop", "read", "run", "save", "send", "show", "size",
    "sort", "test", "text", "type", "use", "value", "values", "warn", "write",
    "console.log", "console.error", "console.warn", "array.push", "object.keys",
    "dbdb.connect", "math.max", "math.min", "json.parse", "json.stringify",
}


def is_noise_symbol(name: str) -> bool:
    low = name.lower()
    if low in NOISE_SYMS:
        return True
    if "." in low:
        lhs, rhs = low.split(".", 1)
        if lhs in ("console", "array", "object", "json", "math", "string", "number", "window", "document"):
            return True
        # Doubled-token markdown concat artifact like "dbdb.connect"
        if len(lhs) >= 4 and len(lhs) % 2 == 0 and lhs[: len(lhs) // 2] == lhs[len(lhs) // 2 :]:
            return True
        if rhs in ("push", "pop", "map", "filter", "reduce", "forEach".lower(), "toString".lower()):
            return True
    return False


class OkfDocSymbolProposalV1(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    schema_version: Literal["atlas.okf-doc-symbol-proposal.v1"] = "atlas.okf-doc-symbol-proposal.v1"
    origin: Literal["OFFICIAL_DOC"] = "OFFICIAL_DOC"
    proves_local_implementation: Literal[False] = False
    canonical_authority: Literal[False] = False
    training_eligible: Literal[False] = False
    chunk_id: str = Field(min_length=1)
    product: str = Field(min_length=1)
    product_version: str = Field(min_length=1)
    source_url: str = Field(min_length=1)
    evidence_revision: str = Field(min_length=1)
    symbol_name: str = Field(min_length=2)
    symbol_kind: str = Field(min_length=2)
    extraction_source: Literal["api_signatures", "code_blocks", "heading_path"]
    raw_fragment: str = Field(max_length=240)
    matched_repo_symbol_count: int = Field(ge=0)
    matched_repo_kinds: list[str]
    obo_concepts: list[str]


FIRECRAWL_CRAWL_PLAN: dict[str, Any] = {
    "schema": "atlas.firecrawl-okf-crawl-plan.v1",
    "apiKeyEnvVar": "FIRECRAWL_API_KEY",
    "apiKeyStoredInRepo": False,
    "status": "PROPOSAL_ONLY_NOT_EXECUTED",
    "canonicalAuthority": False,
    "targetDir": "docs/.okf/pinned/",
    "targets": [
        {"product": "dspy", "version": "3.5.0", "mode": "v2/map+scrape", "url": "https://dspy.ai/", "priority": "P0", "reason": "Missing version-pinned pages in PG18 atlas_external_doc_pages"},
        {"product": "gepa", "version": "0.1.4", "mode": "v2/map+scrape", "url": "https://github.com/gepa-ai/gepa", "priority": "P0", "reason": "Optimizer contract & API reference"},
        {"product": "qdrant", "version": "v1.20.2", "mode": "v2/map+scrape", "url": "https://qdrant.tech/documentation/", "priority": "P0", "reason": "Scalar/Turbo8 quantization + gRPC payload indexes"},
        {"product": "oaklib", "version": "0.7.4", "mode": "v2/map+scrape", "url": "https://incatools.github.io/ontology-access-kit/", "priority": "P1", "reason": "OBO/OWL adapter selectors & term lookup"},
        {"product": "langextract", "version": "1.7.2", "mode": "v2/scrape", "url": "https://pypi.org/project/langextract/", "priority": "P1", "reason": "Refresh pinned 1.6.0 snapshot to match runtime"},
        {"product": "pytorch", "version": "2.13-2.14", "mode": "v2/map+scrape", "url": "https://docs.pytorch.org/docs/stable/", "priority": "P1", "reason": "Bitwise/INT4/inference_mode/sparse CSR APIs"},
        {"product": "rapids-cugraph-cuvs", "version": "26.06", "mode": "v2/map+scrape", "url": "https://docs.rapids.ai/api/", "priority": "P1", "reason": "cuGraph PageRank & cuVS index contracts"},
        {"product": "postgresql", "version": "18", "mode": "v2/scrape", "url": "https://www.postgresql.org/docs/18/indexes.html", "priority": "P1", "reason": "Supplement existing 6 PG18 pages (skip scan / GIN / multicolumn)"},
        {"product": "svelte-5-bits-ui-v2", "version": "current", "mode": "v2/map+scrape", "url": "https://bits-ui.com/docs/getting-started", "priority": "P2", "reason": "Refresh existing 5 bits-ui pages"},
    ],
    "ingestionContract": [
        "1. Verify HTTP 200 + success=true + data.metadata.statusCode in 2xx/304",
        "2. Validate every extracted symbol with OkfDocSymbolProposalV1 (Pydantic strict)",
        "3. Preserve exact URL, SHA-256 capture checksum, product_version, and UTF-8 byte spans",
        "4. Keep origin=OFFICIAL_DOC strictly separate from local atlas_symbol_registry rows",
        "5. Do NOT store FIRECRAWL_API_KEY in repo files, manifests, or receipts",
    ],
}


def pg_jsonl(sql: str) -> list[dict[str, Any]]:
    wrapped = f"BEGIN READ ONLY;\n{sql}\nROLLBACK;\n"
    res = subprocess.run(
        ["docker", "exec", "-i", "legal-ai-postgres", "psql", "-U", "legal_admin", "-d", "legal_ai_db", "-v", "ON_ERROR_STOP=1", "-At"],
        input=wrapped, text=True, encoding="utf-8", capture_output=True, check=True,
    )
    return [json.loads(l) for l in res.stdout.splitlines() if l.startswith("{")]


def extract_from_fragment(fragment: str) -> list[tuple[str, str]]:
    hits: list[tuple[str, str]] = []
    seen: set[tuple[str, str]] = set()
    for kind, pat in DEF_PATTERNS:
        for m in pat.finditer(fragment):
            name = m.group(1).strip().rstrip(".")
            if len(name) < 3 or is_noise_symbol(name):
                continue
            key = (name, kind)
            if key not in seen:
                seen.add(key)
                hits.append(key)
    return hits


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    oak = json.loads(OAK08_V2.read_text(encoding="utf-8"))
    if int(oak.get("conflictCount", -1)) != 0:
        raise RuntimeError(f"OAK08_CONFLICTS_PRESENT:{oak.get('conflictCount')}")

    obo_tokens: dict[str, list[str]] = {}
    for rel in OBO_FILES:
        terms, _, _ = parse_obo(rel, repo_root=ROOT)
        for t in terms.values():
            if t.id.startswith("ATLASEXT:"):
                continue
            tok = t.id.split(":", 1)[-1].split(".")[0].lower()
            if len(tok) >= 3:
                obo_tokens.setdefault(tok, []).append(t.id)
    for k in obo_tokens:
        obo_tokens[k] = sorted(set(obo_tokens[k]))

    # Live read-only PG18 loads
    chunks = pg_jsonl(
        "SELECT row_to_json(t)::text FROM ("
        "SELECT c.chunk_id, p.product, p.product_version, p.url AS source_url, "
        "c.evidence_revision, c.api_signatures, c.code_blocks, c.heading_path "
        "FROM public.atlas_external_doc_chunks c "
        "JOIN public.atlas_external_doc_pages p ON p.id = c.page_id "
        "ORDER BY c.chunk_id"
        ") t;"
    )
    repo_rows = pg_jsonl(
        "SELECT row_to_json(t)::text FROM ("
        "SELECT lower(canonical_name) AS name, symbol_kind, language, count(*) AS cnt "
        "FROM public.atlas_symbol_registry "
        "GROUP BY 1, 2, 3"
        ") t;"
    )
    repo_index: dict[str, list[tuple[str, int]]] = {}
    for r in repo_rows:
        repo_index.setdefault(str(r["name"]), []).append((f"{r['symbol_kind']}:{r['language']}", int(r["cnt"])))

    # Disk .okf/pinned + .okf/langextract inventory
    pinned_files = sorted((ROOT / "docs" / ".okf" / "pinned").rglob("chunks.jsonl"))
    pinned_chunk_count = 0
    for pf in pinned_files:
        pinned_chunk_count += sum(1 for l in pf.read_text(encoding="utf-8").splitlines() if l.strip())
    le_corpus = ROOT / "docs" / ".okf" / "langextract" / "corpus.jsonl"
    le_docs = sum(1 for l in le_corpus.read_text(encoding="utf-8").splitlines() if l.strip()) if le_corpus.is_file() else 0

    proposals: list[OkfDocSymbolProposalV1] = []
    crosswalk: list[dict[str, Any]] = []
    seen_prop: set[tuple[str, str, str]] = set()
    by_product: Counter[str] = Counter()
    by_kind: Counter[str] = Counter()
    matched_distinct_syms: set[str] = set()
    all_distinct_syms: set[str] = set()

    for c in chunks:
        cid = str(c["chunk_id"])
        prod = str(c["product"])
        pver = str(c["product_version"])
        url = str(c["source_url"])
        ev_rev = str(c["evidence_revision"])
        prod_low = prod.lower().split("-")[0]
        obo_hits = sorted(set(obo_tokens.get(prod_low, [])))

        sources: list[tuple[str, str]] = []
        for s in (c.get("api_signatures") or []):
            sources.append(("api_signatures", str(s)))
        for b in (c.get("code_blocks") or []):
            sources.append(("code_blocks", str(b)[:2000]))

        for src_col, frag in sources:
            for sym_name, sym_kind in extract_from_fragment(frag):
                dedupe = (cid, sym_name.lower(), sym_kind)
                if dedupe in seen_prop:
                    continue
                seen_prop.add(dedupe)
                lookup_key = sym_name.split(".")[-1].lower()
                repo_matches = repo_index.get(sym_name.lower(), []) or repo_index.get(lookup_key, [])
                match_cnt = sum(cnt for _, cnt in repo_matches)
                match_kinds = sorted({k for k, _ in repo_matches})[:6]

                prop = OkfDocSymbolProposalV1(
                    chunk_id=cid,
                    product=prod,
                    product_version=pver,
                    source_url=url,
                    evidence_revision=ev_rev,
                    symbol_name=sym_name,
                    symbol_kind=sym_kind,
                    extraction_source=src_col,  # type: ignore[arg-type]
                    raw_fragment=re.sub(r"\s+", " ", frag).strip()[:240],
                    matched_repo_symbol_count=match_cnt,
                    matched_repo_kinds=match_kinds,
                    obo_concepts=obo_hits,
                )
                proposals.append(prop)
                by_product[prod] += 1
                by_kind[sym_kind] += 1
                all_distinct_syms.add(sym_name.lower())
                if match_cnt > 0:
                    matched_distinct_syms.add(sym_name.lower())
                    crosswalk.append({
                        "docSymbol": sym_name,
                        "docSymbolKind": sym_kind,
                        "product": prod,
                        "productVersion": pver,
                        "chunkId": cid,
                        "sourceUrl": url,
                        "evidenceRevision": ev_rev,
                        "matchedRepoCount": match_cnt,
                        "matchedRepoKinds": match_kinds,
                        "oboConcepts": obo_hits,
                        "canonicalAuthority": False,
                    })

    prop_bytes = ("\n".join(p.model_dump_json() for p in proposals) + ("\n" if proposals else "")).encode("utf-8")
    cw_bytes = ("\n".join(json.dumps(x, separators=(",", ":")) for x in crosswalk) + ("\n" if crosswalk else "")).encode("utf-8")
    plan_bytes = (json.dumps(FIRECRAWL_CRAWL_PLAN, indent=2) + "\n").encode("utf-8")

    (OUT_DIR / "doc_symbol_proposals.ndjson").write_bytes(prop_bytes)
    (OUT_DIR / "doc_to_repo_crosswalk.ndjson").write_bytes(cw_bytes)
    (OUT_DIR / "firecrawl-crawl-plan.json").write_bytes(plan_bytes)

    report = {
        "schema": "atlas.wave16-okf-doc-symbol-index.v1",
        "status": "PROPOSAL_ONLY",
        "canonicalAuthority": False,
        "apiKeysStored": False,
        "writes": {"postgres": 0, "qdrant": 0, "neo4j": 0, "docsOkf": 0},
        "oak08ConflictCount": 0,
        "inputs": {
            "pg18DocChunks": len(chunks),
            "pinnedChunksJsonlFiles": len(pinned_files),
            "pinnedChunkRows": pinned_chunk_count,
            "langextractCorpusDocs": le_docs,
            "repoSymbolDistinctKeys": len(repo_index),
        },
        "outputs": {
            "validatedProposals": len(proposals),
            "distinctDocSymbols": len(all_distinct_syms),
            "crosswalkRows": len(crosswalk),
            "matchedDistinctDocSymbols": len(matched_distinct_syms),
            "byProduct": dict(by_product),
            "bySymbolKind": dict(by_kind),
            "sampleMatches": sorted(matched_distinct_syms)[:20],
            "firecrawlPlanTargets": len(FIRECRAWL_CRAWL_PLAN["targets"]),
            "docSymbolProposalsSha256": "sha256:" + hashlib.sha256(prop_bytes).hexdigest(),
            "crosswalkSha256": "sha256:" + hashlib.sha256(cw_bytes).hexdigest(),
            "firecrawlPlanSha256": "sha256:" + hashlib.sha256(plan_bytes).hexdigest(),
        },
    }
    (OUT_DIR / "report.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
