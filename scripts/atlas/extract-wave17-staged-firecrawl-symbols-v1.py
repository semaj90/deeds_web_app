#!/usr/bin/env python3
"""Extract & Wave-17-qualify symbols from the 8 staged Firecrawl official docs + build n-ary canary.

Strictly read-only (writes: 0 to PG18/Qdrant/Neo4j/docs/.okf). Never reads or stores API keys.
Reuses Wave 17 SymbolQuality classifier, concat-corruption checks, and OAK-08 0-conflict receipt.
Keeps OFFICIAL_DOC existence strictly separate from local repo implementation proof.
"""
from __future__ import annotations

import hashlib
import json
import re
import sys
from collections import Counter
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts" / "atlas"))

import importlib.util

def _load_mod(path: Path, name: str):
    spec = importlib.util.spec_from_file_location(name, path)
    assert spec and spec.loader
    mod = importlib.util.module_from_spec(spec)
    sys.modules[name] = mod
    spec.loader.exec_module(mod)
    return mod

w16 = _load_mod(ROOT / "scripts" / "atlas" / "build-wave16-okf-doc-symbol-index-v1.py", "w16_idx")
w17 = _load_mod(ROOT / "scripts" / "atlas" / "qualify-wave17-symbol-crosswalk-v1.py", "w17_qual")

STAGED_DIR = ROOT / ".tmp" / "atlas" / "firecrawl-okf-staging"
W17_DIR = ROOT / ".tmp" / "atlas" / "wave17-symbol-qualification-v1"
OUT_DIR = ROOT / ".tmp" / "atlas" / "wave17-staged-docs-and-nary-canary-v1"

# Additional Python/API/config symbol patterns for DSPy, GEPA, Qdrant, OAK, PyTorch, RAPIDS, PG18
EXTRA_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    ("qualified_api", re.compile(r"\b((?:dspy|gepa|torch|cugraph|cuvs|cudf|cuml|lx|oaklib|qdrant_client)\.[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)?)\b")),
    ("pg_config_or_opclass", re.compile(r"\b(hnsw\.[a-z_]+|ivfflat\.[a-z_]+|vector_[a-z_]+_ops|pg_search|pg_trgm|jsonb_path_ops)\b")),
    ("code_class_or_fn", re.compile(r"`([A-Za-z_][A-Za-z0-9_]{2,}(?:\.[A-Za-z_][A-Za-z0-9_]+)*)(?:\(\))?`")),
)


NON_SYMBOL_SUFFIXES: tuple[str, ...] = (
    ".html", ".htm", ".md", ".py", ".rst", ".ts", ".js", ".mjs", ".mts",
    ".ai", ".git", ".org", ".com", ".io", ".dev", ".net", ".edu", ".gov", ".gg", ".sh",
    ".toml", ".json", ".yaml", ".yml", ".txt", ".cfg", ".ini", ".lock", ".sql", ".csv", ".ndjson",
)
SQL_KEYWORDS: frozenset[str] = frozenset({
    "SELECT", "INSERT", "UPDATE", "DELETE", "CREATE", "ALTER", "DROP", "FROM", "WHERE", "INDEX", "TABLE",
})


def extract_markdown_symbols(md: str) -> list[tuple[str, str, int, int]]:
    hits: list[tuple[str, str, int, int]] = []
    seen: set[tuple[str, str]] = set()
    for kind, pat in (*w16.DEF_PATTERNS, *EXTRA_PATTERNS):
        for m in pat.finditer(md):
            name = m.group(1).strip().rstrip(".")
            if (
                len(name) < 3
                or w16.is_noise_symbol(name)
                or name.lower().endswith(NON_SYMBOL_SUFFIXES)
                or name.upper() in SQL_KEYWORDS
            ):
                continue
            if kind == "code_class_or_fn" and name.islower() and "." not in name:
                continue  # skip lowercase inline prose tokens like `true`, `main`, `install`
            key = (name, kind)
            if key not in seen:
                seen.add(key)
                # Canonical UTF-8 byte span
                start_b = len(md[: m.start(1)].encode("utf-8"))
                end_b = len(md[: m.end(1)].encode("utf-8"))
                hits.append((name, kind, start_b, end_b))
    return hits


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    receipt = json.loads((STAGED_DIR / "receipt.json").read_text(encoding="utf-8"))
    plan_path = ROOT / ".tmp" / "atlas" / "wave16-okf-doc-symbol-index-v1" / "firecrawl-crawl-plan.json"
    plan_by_slug: dict[str, dict[str, Any]] = {}
    if plan_path.is_file():
        for t in json.loads(plan_path.read_text(encoding="utf-8")).get("targets") or []:
            slug = f"{t['product']}-{t['version']}".replace("/", "_").replace(" ", "_")
            plan_by_slug[f"{slug}.md"] = t

    # Load live repo symbol registry lowercase index (read-only)
    repo_rows = w16.pg_jsonl(
        "SELECT row_to_json(t)::text FROM ("
        "SELECT lower(canonical_name) AS name, symbol_kind, language, count(*) AS cnt "
        "FROM public.atlas_symbol_registry GROUP BY 1, 2, 3"
        ") t;"
    )
    repo_index: dict[str, list[tuple[str, int]]] = {}
    for r in repo_rows:
        repo_index.setdefault(str(r["name"]), []).append((f"{r['symbol_kind']}:{r['language']}", int(r["cnt"])))

    # 1. Extract & qualify symbols across ALL staged .md files on disk (P0 + P1)
    staged_symbols: list[dict[str, Any]] = []
    by_product: Counter[str] = Counter()
    by_quality: Counter[str] = Counter()
    rec_by_file = {r["file"]: r for r in receipt["receipts"] if r.get("file")}

    md_files = sorted(STAGED_DIR.glob("*.md"))
    for md_path in md_files:
        rec = rec_by_file.get(md_path.name)
        plan_t = plan_by_slug.get(md_path.name)
        if rec:
            prod, ver, url = rec["product"], rec["version"], rec["url"]
        elif plan_t:
            prod, ver, url = str(plan_t["product"]), str(plan_t["version"]), str(plan_t["url"])
        else:
            stem = md_path.stem
            prod, ver = (stem.rsplit("-", 1)[0], stem.rsplit("-", 1)[1]) if "-" in stem else (stem, "unknown")
            url = f"staged://{md_path.name}"
        raw = md_path.read_bytes()
        sha = "sha256:" + hashlib.sha256(raw).hexdigest()
        if rec:
            assert sha == rec["sha256"], f"CHECKSUM_MISMATCH:{md_path.name}"
        md = raw.decode("utf-8", errors="replace")

        for sym_name, sym_kind, sb, eb in extract_markdown_symbols(md):
            low = sym_name.lower()
            leaf = sym_name.rsplit(".", 1)[-1].lower()
            # Strict: no generic leaf fallback for dotted names
            exact_hits = repo_index.get(low, [])
            if not exact_hits and "." in sym_name and leaf not in w17.GENERIC_NAMES:
                exact_hits = repo_index.get(leaf, [])
            match_cnt = sum(cnt for _, cnt in exact_hits)
            match_kinds = sorted({k for k, _ in exact_hits})[:6]

            # Classify via Wave 17 rules
            qual = w17.classify_row({
                "docSymbol": sym_name,
                "product": prod,
                "docSymbolKind": sym_kind,
                "matchedRepoCount": match_cnt,
                "matchedRepoKinds": match_kinds,
            })
            # Preserve qualified official APIs (e.g. dspy.GEPA, torch.Tensor, jsonb_path_ops) cleanly
            if sym_kind in ("qualified_api", "pg_config_or_opclass") and qual["quality"] != "SUSPECT":
                quality = "QUALIFIED_OFFICIAL_API"
            else:
                quality = qual["quality"]

            staged_symbols.append({
                "product": prod,
                "productVersion": ver,
                "sourceUrl": url,
                "fileSha256": sha,
                "symbolName": sym_name,
                "symbolKind": sym_kind,
                "utf8ByteSpan": [sb, eb],
                "quality": quality,
                "matchedRepoCount": match_cnt,
                "matchedRepoKinds": match_kinds,
                "origin": "OFFICIAL_DOC",
                "provesLocalImplementation": False,
                "canonicalAuthority": False,
                "trainingEligible": False,
            })
            by_product[prod] += 1
            by_quality[quality] += 1

    # 2. Build bounded n-ary OntologyLinkedTupleV1 canary over the 9 QUALIFIED Wave 17 symbols
    w17_qual_rows = [
        json.loads(l)
        for l in (W17_DIR / "qualified_crosswalk.ndjson").read_text(encoding="utf-8").splitlines()
        if l.strip()
    ]
    nary_tuples: list[dict[str, Any]] = []
    seen_sym: set[str] = set()
    for r in w17_qual_rows:
        if r["quality"] != "QUALIFIED":
            continue
        key = f"{r['product']}:{r['docSymbol']}"
        if key in seen_sym:
            continue
        seen_sym.add(key)
        tid = "nary:doc-symbol:" + hashlib.sha256(f"{r['chunkId']}:{r['docSymbol']}:{r['evidenceRevision']}".encode("utf-8")).hexdigest()[:16]
        members = [
            {"ordinal": 0, "role": "official_api_symbol", "id": f"doc:{r['product']}@{r['productVersion']}:{r['docSymbol']}", "origin": "OFFICIAL_DOC"},
            {"ordinal": 1, "role": "doc_evidence_chunk", "id": r["chunkId"], "evidenceRevision": r["evidenceRevision"]},
            {"ordinal": 2, "role": "repo_candidate_summary", "id": f"repo-match:{r['docSymbol']}:count={r['matchedRepoCount']}", "kinds": r["matchedRepoKinds"], "provesLocalImplementation": False},
            {"ordinal": 3, "role": "obo_concept_group", "id": ",".join(r.get("oboConcepts") or ["UNMAPPED"]), "oak08Conflicts": 0},
        ]
        nary_tuples.append({
            "schema": "atlas.wave17-nary-doc-symbol-tuple.v1",
            "tupleId": tid,
            "relationType": "OFFICIAL_API_CANDIDATE_LINK",
            "arity": len(members),
            "matchTier": r["matchTier"],
            "sourceUrl": r["sourceUrl"],
            "members": members,
            "stage": "PROPOSAL_ONLY",
            "canonicalAuthority": False,
            "trainingEligible": False,
        })

    sym_bytes = ("\n".join(json.dumps(x, separators=(",", ":")) for x in staged_symbols) + "\n").encode("utf-8")
    nary_bytes = ("\n".join(json.dumps(x, separators=(",", ":")) for x in nary_tuples) + "\n").encode("utf-8")
    (OUT_DIR / "staged_doc_symbols.ndjson").write_bytes(sym_bytes)
    (OUT_DIR / "nary_doc_symbol_canary.ndjson").write_bytes(nary_bytes)

    report = {
        "schema": "atlas.wave17-staged-docs-and-nary-canary.v1",
        "status": "PROPOSAL_ONLY",
        "canonicalAuthority": False,
        "trainingEligible": False,
        "apiKeysUsed": False,
        "writes": {"postgres": 0, "qdrant": 0, "neo4j": 0, "docsOkf": 0},
        "stagedDocsProcessed": len(md_files),
        "stagedSymbolsExtracted": len(staged_symbols),
        "distinctStagedSymbols": len({x["symbolName"] for x in staged_symbols}),
        "stagedByProduct": dict(by_product),
        "stagedByQuality": dict(by_quality),
        "qualifiedOfficialApiSamples": sorted({x["symbolName"] for x in staged_symbols if x["quality"] == "QUALIFIED_OFFICIAL_API"})[:25],
        "naryCanaryCount": len(nary_tuples),
        "checksums": {
            "stagedSymbolsSha256": "sha256:" + hashlib.sha256(sym_bytes).hexdigest(),
            "naryCanarySha256": "sha256:" + hashlib.sha256(nary_bytes).hexdigest(),
        },
    }
    (OUT_DIR / "report.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
