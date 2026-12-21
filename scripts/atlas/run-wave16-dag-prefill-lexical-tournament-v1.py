#!/usr/bin/env python3
"""Read-only DAG prefill tournament + lexical (-ly adverbs, nouns) & AST/CST/symbol concatenation analyzer.

Zero DB writes (BEGIN READ ONLY ... ROLLBACK), zero model calls, strictly PROPOSAL_ONLY.
Joins live PG18 public.openspec_task_summary_v1 (7,989 rows) with public.atlas_symbol_registry
to surface exact symbol hits, compound identifier concatenations, -ly constraint adverbs, and
AST/CST terms; then compares 4 deterministic ranking strategies on the 201 ORNITH WORK_ITEM rows.
"""
from __future__ import annotations

import hashlib
import json
import re
import subprocess
from collections import Counter
from pathlib import Path
from typing import Any

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
OUT_DIR = ROOT / ".tmp" / "atlas" / "wave16-dag-prefill-lexical-tournament-v1"
DAG_READY_PATH = ROOT / "repo-analysis" / "openspec-taskboard" / "dag" / "ready-tasks.json"

# Lexical / AST / CST / symbol-concatenation regexes
LY_RE = re.compile(r"\b([a-z]{3,}ly)\b", re.IGNORECASE)
LY_FALSE_POS = {
    "only", "reply", "apply", "family", "early", "daily", "weekly", "monthly",
    "yearly", "likely", "unlikely", "friendly", "supply", "comply", "rely",
    "holy", "ugly", "ally", "july", "assembly", "anomaly", "monopoly", "multiply",
}
SNAKE_RE = re.compile(r"\b[a-z][a-z0-9]*(?:_[a-z0-9]+){1,}\b")
CAMEL_RE = re.compile(r"\b[a-z]+[A-Z][A-Za-z0-9]*\b")
PASCAL_RE = re.compile(r"\b[A-Z][a-z0-9]+(?:[A-Z][a-z0-9]+)+\b")
QUALIFIED_RE = re.compile(r"\b[A-Za-z_][A-Za-z0-9_]*(?:::|\.)[A-Za-z_][A-Za-z0-9_]*\b")
TASK_ID_RE = re.compile(r"\b[A-Z][A-Z0-9]+(?:-[A-Z0-9]+)+-\d+[a-z]?\b")
AST_CST_TERMS = {
    "ast", "cst", "tree-sitter", "treesitter", "ast-grep", "astgrep", "symbol",
    "symbols", "node", "nodes", "span", "spans", "byte_range", "byterange",
    "identifier", "token", "tokens", "parser", "grammar", "syntax", "import",
    "export", "schema", "zod", "drizzle", "lsp", "graphify", "signature",
}
NOUN_STOP = {
    "this", "that", "with", "from", "task", "tasks", "open", "status", "none",
    "into", "when", "then", "also", "only", "both", "each", "more", "most",
    "some", "such", "does", "done", "have", "will", "must", "need", "needs",
    "should", "could", "would", "after", "before", "under", "over", "about",
    "other", "which", "where", "there", "their", "them", "they", "these",
    "those", "being", "been", "were", "have", "just", "like", "make", "used",
    "using", "same", "still", "stay", "stays", "remains", "without", "within",
    "across", "through", "between", "against", "during", "until", "while",
    "concrete", "software", "legal", "repo", "repository", "parent", "atlas",
    "current", "currently", "implementation", "evidence", "matched", "pairs",
    "ontology", "provided", "unqualified", "qualified", "requires", "request",
    "requests", "summary", "summaries", "feature", "features", "unclassified",
}
WORD_RE = re.compile(r"\b[a-z][a-z0-9-]{3,}\b")


def pg_jsonl(sql: str) -> list[dict[str, Any]]:
    wrapped = f"BEGIN READ ONLY;\n{sql}\nROLLBACK;\n"
    res = subprocess.run(
        ["docker", "exec", "-i", "legal-ai-postgres", "psql", "-U", "legal_admin", "-d", "legal_ai_db", "-v", "ON_ERROR_STOP=1", "-At"],
        input=wrapped, text=True, encoding="utf-8", capture_output=True, check=True,
    )
    return [json.loads(line) for line in res.stdout.splitlines() if line.startswith("{")]


def rrf_fuse(rankings: list[list[str]], k: int = 60) -> list[tuple[str, float]]:
    scores: dict[str, float] = {}
    for rank_list in rankings:
        for idx, tid in enumerate(rank_list, start=1):
            scores[tid] = scores.get(tid, 0.0) + 1.0 / (k + idx)
    return sorted(scores.items(), key=lambda kv: (-kv[1], kv[0]))


def spearman_corr(order_a: list[str], order_b: list[str]) -> float:
    ra = {tid: i for i, tid in enumerate(order_a)}
    rb = {tid: i for i, tid in enumerate(order_b)}
    common = sorted(set(ra) & set(rb))
    if len(common) < 2:
        return 0.0
    a = np.array([ra[t] for t in common], dtype=np.float64)
    b = np.array([rb[t] for t in common], dtype=np.float64)
    a -= a.mean()
    b -= b.mean()
    denom = float(np.linalg.norm(a) * np.linalg.norm(b))
    return round(float(np.dot(a, b) / denom), 4) if denom > 0 else 0.0


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    summaries = pg_jsonl(
        "SELECT row_to_json(t)::text FROM ("
        "SELECT task_hash, canonical_task_key_candidate AS \"taskKey\", change_id AS change, "
        "source_ref, summary_kind, summary_text, keywords, triage_class, risk_tier, cluster_id, topo_y_graph "
        "FROM public.openspec_task_summary_v1 "
        "ORDER BY summary_kind, canonical_task_key_candidate NULLS LAST, task_hash"
        ") t;"
    )
    symbols_rows = pg_jsonl(
        "SELECT row_to_json(t)::text FROM ("
        "SELECT DISTINCT lower(canonical_name) AS name, symbol_kind "
        "FROM public.atlas_symbol_registry "
        "WHERE length(canonical_name) >= 5"
        ") t;"
    )
    symbol_vocab: set[str] = {str(r["name"]) for r in symbols_rows if r.get("name")}
    # Ready DAG metadata (fanout / priority / wave)
    ready_map: dict[str, dict[str, Any]] = {}
    if DAG_READY_PATH.is_file():
        for r in json.loads(DAG_READY_PATH.read_text(encoding="utf-8")):
            ready_map[str(r["taskKey"])] = r

    ly_counter: Counter[str] = Counter()
    noun_counter: Counter[str] = Counter()
    concat_counter: Counter[str] = Counter()
    ast_counter: Counter[str] = Counter()
    sym_hit_counter: Counter[str] = Counter()

    ext_rows = [r for r in summaries if r["summary_kind"] == "EXTRACTIVE"]
    orn_rows = [r for r in summaries if r["summary_kind"] == "ORNITH"]

    def extract_signals(row: dict[str, Any]) -> dict[str, Any]:
        txt = str(row.get("summary_text") or "")
        kws = [str(k) for k in (row.get("keywords") or [])]
        blob = txt + " " + " ".join(kws)
        blob_l = blob.lower()

        ly_terms = sorted({w.lower() for w in LY_RE.findall(blob) if w.lower() not in LY_FALSE_POS})
        snakes = sorted(set(SNAKE_RE.findall(blob)))
        camels = sorted(set(CAMEL_RE.findall(blob)))
        pascals = sorted(set(PASCAL_RE.findall(blob)))
        quals = sorted(set(QUALIFIED_RE.findall(blob)))
        ids = sorted(set(TASK_ID_RE.findall(blob)))
        concats = sorted(set(snakes + camels + pascals + quals))

        words = [w for w in WORD_RE.findall(blob_l) if w not in NOUN_STOP and not w.endswith("ly")]
        ast_hits = sorted({w for w in words if w in AST_CST_TERMS})
        sym_hits = sorted({w for w in (set(words) | {c.lower() for c in concats}) if w in symbol_vocab})

        return {
            "taskKey": row["taskKey"],
            "summaryKind": row["summary_kind"],
            "clusterId": row["cluster_id"],
            "riskTier": row["risk_tier"],
            "triageClass": row["triage_class"],
            "lyAdverbs": ly_terms[:10],
            "symbolConcats": concats[:12],
            "astCstTerms": ast_hits[:10],
            "symbolRegistryHits": sym_hits[:10],
            "taskIds": ids[:4],
            "concatCount": len(concats),
            "symHitCount": len(sym_hits),
            "astCount": len(ast_hits),
            "lyCount": len(ly_terms),
            "kwCount": len(kws),
            "summaryLen": len(txt),
            "nounsSample": sorted(set(words))[:12],
        }

    # Global corpus profile across all 7,788 EXTRACTIVE rows
    for r in ext_rows:
        sig = extract_signals(r)
        ly_counter.update(sig["lyAdverbs"])
        noun_counter.update(sig["nounsSample"])
        concat_counter.update(sig["symbolConcats"])
        ast_counter.update(sig["astCstTerms"])
        sym_hit_counter.update(sig["symbolRegistryHits"])

    # Tournament over the 201 ORNITH WORK_ITEM rows (richest summaries + real cluster IDs)
    orn_sigs: list[dict[str, Any]] = []
    for r in orn_rows:
        sig = extract_signals(r)
        rd = ready_map.get(str(r["taskKey"]) or "", {})
        sig["fanout"] = int(rd.get("fanoutCount", 0) or 0)
        sig["priority"] = int(rd.get("priority", 0) or 0)
        sig["topoYGraph"] = r.get("topo_y_graph")
        orn_sigs.append(sig)

    by_id = {s["taskKey"]: s for s in orn_sigs}

    rank_struct_sym = [
        s["taskKey"] for s in sorted(
            orn_sigs,
            key=lambda x: (-(x["symHitCount"] * 3 + x["concatCount"] * 2 + x["astCount"] * 2 + x["lyCount"]), x["taskKey"]),
        )
    ]
    rank_sem_prose = [
        s["taskKey"] for s in sorted(
            orn_sigs,
            key=lambda x: (-(x["kwCount"] * 3 + min(x["summaryLen"] // 40, 12)), x["taskKey"]),
        )
    ]
    rank_dag_mut = [
        s["taskKey"] for s in sorted(
            orn_sigs,
            key=lambda x: (-x["fanout"], x["riskTier"] if x["riskTier"] is not None else 9, -x["priority"], x["taskKey"]),
        )
    ]
    fused_pairs = rrf_fuse([rank_struct_sym, rank_sem_prose, rank_dag_mut], k=60)
    rank_hybrid_rrf = [tid for tid, _ in fused_pairs]
    rrf_score_map = dict(fused_pairs)

    def eval_topk(name: str, lane: str, order: list[str], k: int = 25) -> dict[str, Any]:
        top = [by_id[tid] for tid in order[:k]]
        return {
            "strategy": name,
            "lane": lane,
            "k": k,
            "avgSymHits": round(float(np.mean([x["symHitCount"] for x in top])), 2),
            "avgConcats": round(float(np.mean([x["concatCount"] for x in top])), 2),
            "avgAstCst": round(float(np.mean([x["astCount"] for x in top])), 2),
            "avgLyAdverbs": round(float(np.mean([x["lyCount"] for x in top])), 2),
            "avgRiskTier": round(float(np.mean([x["riskTier"] for x in top if x["riskTier"] is not None])), 2),
            "safeTier0Pct": round(100.0 * sum(1 for x in top if x["riskTier"] == 0) / max(len(top), 1), 1),
            "avgSummaryLen": round(float(np.mean([x["summaryLen"] for x in top])), 1),
            "uniqueClusters": len({x["clusterId"] for x in top}),
            "top5": [x["taskKey"] for x in top[:5]],
        }

    tournament = [
        eval_topk("STRUCTURAL_SYMBOL_AST_CST_TUPLES", "STRUCTURAL_NOT_SEMANTIC", rank_struct_sym),
        eval_topk("SEMANTIC_ORNITH_PROSE_ONLY", "SEMANTIC_PROSE_NOT_EG2_768", rank_sem_prose),
        eval_topk("DAG_MUTATION_SAFE_FIRST", "GRAPH_DAG_MUTATION_POLICY", rank_dag_mut),
        eval_topk("HYBRID_FUSED_RRF_CROSS_LANE", "SINGLE_FUSION_OWNER_RRF", rank_hybrid_rrf),
    ]

    top25_recs = [
        {
            "rank": i,
            "rrfScore": round(rrf_score_map[tid], 6),
            **by_id[tid],
            "canonicalAuthority": False,
            "dispatchAuthorized": False,
        }
        for i, tid in enumerate(rank_hybrid_rrf[:25], start=1)
    ]

    ndjson_bytes = ("\n".join(json.dumps(s, separators=(",", ":")) for s in orn_sigs) + "\n").encode("utf-8")
    (OUT_DIR / "feature_signals_ornith_201.ndjson").write_bytes(ndjson_bytes)
    (OUT_DIR / "top25_recommendations.json").write_text(json.dumps(top25_recs, indent=2) + "\n", encoding="utf-8")

    report = {
        "schema": "atlas.wave16-dag-prefill-lexical-tournament.v2",
        "status": "PROPOSAL_ONLY",
        "canonicalAuthority": False,
        "dispatchAuthorized": False,
        "writes": {"postgres": 0, "qdrant": 0, "valkey": 0, "eg2": 0},
        "modelCalls": 0,
        "laneSeparationContract": {
            "semanticEqualsStructural": False,
            "eg2Semantic768Included": False,
            "lanes": {
                "SEMANTIC_DENSE_EG2": "EG2 semantic_768 / MRL512 (NOT included in this script)",
                "STRUCTURAL_AST_CST_SYMBOL": "Tree-sitter CST / AST-grep / atlas_symbol_registry / CALLS|IMPORTS tuples (NOT semantic)",
                "GRAPH_DAG_MUTATION": "Neo4j/NetworkX DEPENDS_ON + PG18 Kanban DAG + mutationClass/riskTier 0..5",
                "COMPUTE_RESIDENCY_MLP_FSM_HMM_ISOQUANT": "THV1 4x4x6, <=4096 ACE JSON, MLP(13D), FSM residency/swaps, ISOQuant/PFB1, HMM transitions",
            },
        },
        "corpus": {
            "extractiveRows": len(ext_rows),
            "ornithRows": len(orn_rows),
            "activeSymbolVocabSize": len(symbol_vocab),
            "extractiveWithSymbolHit": sum(1 for r in ext_rows if any(w in symbol_vocab for w in WORD_RE.findall(str(r.get("summary_text") or "").lower()))),
            "ornithWithSymbolHit": sum(1 for s in orn_sigs if s["symHitCount"] > 0),
        },
        "topCorpusSignals": {
            "lyAdverbs": ly_counter.most_common(15),
            "nouns": noun_counter.most_common(20),
            "symbolConcats": concat_counter.most_common(20),
            "astCstTerms": ast_counter.most_common(15),
            "symbolRegistryHits": sym_hit_counter.most_common(15),
        },
        "tournamentTop25": tournament,
        "rankCorrelationsSpearman": {
            "structVsSemProse": spearman_corr(rank_struct_sym, rank_sem_prose),
            "structVsDagMut": spearman_corr(rank_struct_sym, rank_dag_mut),
            "semProseVsDagMut": spearman_corr(rank_sem_prose, rank_dag_mut),
            "hybridVsStruct": spearman_corr(rank_hybrid_rrf, rank_struct_sym),
            "hybridVsDagMut": spearman_corr(rank_hybrid_rrf, rank_dag_mut),
        },
        "signalsSha256": "sha256:" + hashlib.sha256(ndjson_bytes).hexdigest(),
    }
    (OUT_DIR / "report.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
