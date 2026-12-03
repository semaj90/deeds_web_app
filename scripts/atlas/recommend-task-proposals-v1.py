#!/usr/bin/env python3
"""Two-Phase Read-Only Batch Task Proposal Recommender (v1).

Phase 1 (CPU-only, off the :8090 inference path):
  - Parses multiple `openspec/changes/*/tasks.md` files into normalized open rows
    (`task_id`, `file_path`, `line`, `utf8_byte_span`, `text`); routes ambiguous/missing
    IDs to `review_queue`.
  - The current CLI computes only a local lexical research baseline. BM42, EG2,
    AST vectors, PG18 FTS, admitted graph, and ontology mappings are unavailable
    unless supplied by their qualified existing owners; this CLI does not fake them.
  - The pure ranking helper can re-normalize four supplied lane scores, but
    KMeans/OBO/graph are metadata or grouping inputs, never retrieval votes.

Phase 2 (:8090 OpenAI-compatible facade, read-only):
  - Computes deterministic `Rank%_i = (S_i / sum(S_j)) * 100` for 1-4 proposals
    (the LLM never invents percentages).
  - Prints the 1-4 %-ranked `PROPOSAL_ONLY` recommendations.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import math
import re
import sys
import urllib.request
from collections import Counter
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Mapping, Sequence

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
_OPEN_TASK_RE = re.compile(r"^\s*-\s*\[\s\]\s+(.+?)\s*$")
_TASK_ID_RE = re.compile(r"^([A-Z]{2,12}(?:-[A-Z]{2,12})*-[0-9]{2,8}[A-Z]?)\s*(?:—|--|-|:)\s*(.+)$")
_TOKEN_RE = re.compile(r"[a-z0-9_]{3,}")

DOMAIN_UINT8_MAP: dict[str, int] = {
    "api": 1,
    "auth": 2,
    "cache": 3,
    "compiler": 4,
    "database": 5,
    "database.postgresql": 6,
    "devops": 7,
    "devops.env-config": 8,
    "devops.process-mgmt": 9,
    "error-handling": 10,
    "frontend": 11,
    "frontend.sveltekit": 12,
    "gpu": 13,
    "graph": 14,
    "machine-learning": 15,
    "retrieval": 16,
    "test": 17,
}

BASE_WEIGHTS: dict[str, float] = {
    "bm25": 0.5,
    "bm42": 0.5,
    "eg2": 1.0,
    "ast_vec": 1.0,
}


@dataclass(frozen=True)
class NormalizedTaskRow:
    task_id: str
    change_id: str
    file_path: str
    line: int
    utf8_byte_start: int
    utf8_byte_end: int
    text: str
    domain: str
    domain_uint8: int


def infer_domain(text: str) -> tuple[str, int]:
    lower = text.lower()
    if any(k in lower for k in ("pgvector", "halfvec", "hnsw", "postgres", "pg18")):
        dom = "database.postgresql"
    elif any(k in lower for k in ("drizzle", "migration", "sql", "schema")):
        dom = "database"
    elif any(k in lower for k in ("svelte", "$state", "$derived", "+page", "+server")):
        dom = "frontend.sveltekit"
    elif any(k in lower for k in ("cuvs", "cagra", "cugraph", "rapids", "cuda", "cutile", "vram")):
        dom = "gpu"
    elif any(k in lower for k in ("qlora", "kmeans", "classifier", "embedding", "mlp", "dspy")):
        dom = "machine-learning"
    elif any(k in lower for k in ("neo4j", "hypergraph", "graphify", "pagerank", "kag")):
        dom = "graph"
    elif any(k in lower for k in ("ast-grep", "tree-sitter", "compiler", "tsgo")):
        dom = "compiler"
    elif any(k in lower for k in ("valkey", "redis", "bitfrost", "centroid", "cache")):
        dom = "cache"
    elif any(k in lower for k in ("vitest", "pytest", "test", "smoke")):
        dom = "test"
    elif any(k in lower for k in ("grant", "auth", "scope", "admin")):
        dom = "auth"
    elif any(k in lower for k in ("error", "replay", "patch", "blocked")):
        dom = "error-handling"
    else:
        dom = "retrieval"
    return dom, DOMAIN_UINT8_MAP[dom]


def ingest_openspec_tasks(
    tasks_files: Sequence[Path],
    *,
    repo_root: Path = ROOT,
    limit: int = 50,
) -> tuple[list[NormalizedTaskRow], list[dict[str, Any]]]:
    """Parse multiple tasks.md files into normalized rows + ambiguous review_queue."""
    rows: list[NormalizedTaskRow] = []
    review_queue: list[dict[str, Any]] = []
    seen_ids: set[str] = set()

    for path in sorted(tasks_files):
        raw_bytes = path.read_bytes()
        rel_path = path.resolve().relative_to(repo_root.resolve()).as_posix()
        change_id = path.parent.name
        offset = 0
        for line_no, line_bytes in enumerate(raw_bytes.splitlines(keepends=True), start=1):
            line_len = len(line_bytes)
            line_text = line_bytes.decode("utf-8", errors="replace").rstrip("\r\n")
            m = _OPEN_TASK_RE.match(line_text)
            if m:
                body = m.group(1).strip()
                tid_match = _TASK_ID_RE.match(body)
                if not tid_match:
                    review_queue.append({
                        "reason": "MISSING_OR_AMBIGUOUS_TASK_ID",
                        "file_path": rel_path,
                        "line": line_no,
                        "text": body[:160],
                    })
                else:
                    task_id, desc = tid_match.group(1), tid_match.group(2).strip()
                    if task_id in seen_ids:
                        review_queue.append({
                            "reason": "DUPLICATE_TASK_ID",
                            "task_id": task_id,
                            "file_path": rel_path,
                            "line": line_no,
                        })
                    else:
                        seen_ids.add(task_id)
                        dom, uint8_id = infer_domain(desc)
                        rows.append(
                            NormalizedTaskRow(
                                task_id=task_id,
                                change_id=change_id,
                                file_path=rel_path,
                                line=line_no,
                                utf8_byte_start=offset,
                                utf8_byte_end=offset + line_len,
                                text=desc,
                                domain=dom,
                                domain_uint8=uint8_id,
                            )
                        )
                        if len(rows) >= limit:
                            return rows, review_queue
            offset += line_len
    return rows, review_queue


def _tokenize(text: str) -> list[str]:
    return _TOKEN_RE.findall(text.lower())


def bm25_scores(query: str, docs: Sequence[str], k1: float = 1.5, b: float = 0.75) -> list[float]:
    q_tokens = _tokenize(query)
    if not docs or not q_tokens:
        return [0.0] * len(docs)
    tokenized = [_tokenize(d) for d in docs]
    avgdl = sum(len(t) for t in tokenized) / max(1, len(tokenized))
    n_docs = len(tokenized)
    df: Counter[str] = Counter()
    for t in tokenized:
        df.update(set(t))

    scores: list[float] = []
    for doc_tokens in tokenized:
        tf = Counter(doc_tokens)
        dl = len(doc_tokens)
        s = 0.0
        for term in q_tokens:
            if term not in tf:
                continue
            idf = math.log(1.0 + (n_docs - df[term] + 0.5) / (df[term] + 0.5))
            num = tf[term] * (k1 + 1.0)
            den = tf[term] + k1 * (1.0 - b + b * (dl / max(1.0, avgdl)))
            s += idf * (num / den)
        scores.append(s)
    max_s = max(scores) if scores else 0.0
    return [round(s / max_s, 6) if max_s > 0 else 0.0 for s in scores]


def cpu_kmeans_assign(features: np.ndarray, k: int = 4, seed: int = 17, iters: int = 15) -> list[int]:
    """Deterministic CPU-only KMeans assignment (never touches GPU VRAM)."""
    n = features.shape[0]
    if n == 0:
        return []
    k_eff = min(max(1, k), n)
    rng = np.random.default_rng(seed)
    idx = rng.choice(n, size=k_eff, replace=False)
    centroids = features[idx].copy()
    labels = np.zeros(n, dtype=np.int32)
    for _ in range(iters):
        dists = np.linalg.norm(features[:, None, :] - centroids[None, :, :], axis=2)
        new_labels = np.argmin(dists, axis=1)
        if np.array_equal(new_labels, labels):
            break
        labels = new_labels
        for c in range(k_eff):
            members = features[labels == c]
            if len(members) > 0:
                centroids[c] = members.mean(axis=0)
    return [int(x) for x in labels]


def probe_8095_health(timeout_s: float = 1.5) -> dict[str, Any]:
    """Read-only service health probe; this does not query OBO concepts."""
    req = urllib.request.Request("http://127.0.0.1:8095/health", method="GET")
    try:
        with urllib.request.urlopen(req, timeout=timeout_s) as resp:
            body = json.loads(resp.read().decode("utf-8"))
            oak = body.get("oaklibSource", {})
            return {
                "reachable": body.get("status") == "ok" and oak.get("status") == "SOURCE_CONFIGURED",
                "ontologyRevision": oak.get("ontologyRevision"),
            }
    except Exception as exc:
        return {"reachable": False, "error": f"{type(exc).__name__}: {exc}"}


def compute_deterministic_rank_percentages(
    candidates: Sequence[Mapping[str, Any]],
    *,
    bm42_admitted: bool = False,
    eg2_admitted: bool = False,
    ast_vec_admitted: bool = False,
    graph_admitted: bool = False,
) -> tuple[list[dict[str, Any]], list[str]]:
    """Compute S_i and Rank%_i deterministically before any LLM formatting."""
    degraded: list[str] = []
    weights = dict(BASE_WEIGHTS)
    if not bm42_admitted:
        weights["bm42"] = 0.0
        degraded.append("bm42")
    if not eg2_admitted:
        weights["eg2"] = 0.0
        degraded.append("eg2")
    if not ast_vec_admitted:
        weights["ast_vec"] = 0.0
        degraded.append("ast_vec")
    if not graph_admitted:
        degraded.append("graph_snapshot")

    total_w = sum(weights.values())
    if total_w <= 0:
        raise ValueError("ALL_SIGNAL_WEIGHTS_ZERO")
    norm_w = {k: v / total_w for k, v in weights.items()}

    scored: list[dict[str, Any]] = []
    for cand in candidates:
        for name in BASE_WEIGHTS:
            value = float(cand.get(f"r_{name}", 0.0))
            if not math.isfinite(value) or value < 0.0 or value > 1.0:
                raise ValueError(f"INVALID_NORMALIZED_SIGNAL:{name}")
        s_i = (
            norm_w["bm25"] * float(cand.get("r_bm25", 0.0))
            + norm_w["bm42"] * float(cand.get("r_bm42", 0.0))
            + norm_w["eg2"] * float(cand.get("r_eg2", 0.0))
            + norm_w["ast_vec"] * float(cand.get("r_ast_vec", 0.0))
        )
        scored.append({**dict(cand), "score": round(s_i, 6)})

    scored.sort(key=lambda x: (-x["score"], str(x.get("source_ref", ""))))
    top_k = scored[:4]
    denom = sum(item["score"] for item in top_k)
    for item in top_k:
        item["rank_pct"] = round((item["score"] / denom) * 100.0, 1) if denom > 0 else 0.0
    return top_k, degraded


def format_proposal_block(
    task: NormalizedTaskRow,
    cluster_id: int,
    obo_status: str,
    proposals: Sequence[Mapping[str, Any]],
    degraded_signals: Sequence[str],
    *,
    bm42_admitted: bool = False,
    eg2_admitted: bool = False,
    ast_vec_admitted: bool = True,
    graph_admitted: bool = False,
) -> str:
    lines = [
        f"[TASK: {task.task_id}] Domain heuristic: {task.domain} (unadmitted uint8 hint) | Group hint: {cluster_id} (metadata-only) | Authority: PROPOSAL_ONLY",
        (
            f"Signals: local_BM25_research=ok (not PG18 FTS), BM42={'qualified' if bm42_admitted else 'unavailable'}, "
            f"AST_VEC={'ok' if ast_vec_admitted else 'unadmitted'}, "
            f"OAK_health:8095={obo_status} (no concept mapping), EG2={'qualified' if eg2_admitted else 'unavailable'}, "
            f"Graph={'ok' if graph_admitted else 'stale'}"
            + (f" | degraded_signals={list(degraded_signals)}" if degraded_signals else "")
        ),
        "",
    ]
    for idx, p in enumerate(proposals, start=1):
        lines.append(f"  {idx}. [{p['rank_pct']:.1f}%] {p['title']}")
        lines.append(f"     Evidence: {p['source_ref']} ({p['source_sha256']})")
        lines.append(f"     Local source evidence only; whole-file digest={p['source_sha256']}")
        lines.append("")
    return "\n".join(lines)


def main() -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--limit-tasks", type=int, default=3)
    parser.add_argument("--k-clusters", type=int, default=4)
    parser.add_argument("--probe-8095-health", "--probe-8095", dest="probe_8095_health", action="store_true")
    parser.add_argument("--emit-cohort", help="Optional JSON cohort output path under .tmp/")
    args = parser.parse_args()

    task_files = sorted((ROOT / "openspec" / "changes").glob("*/tasks.md"))[:10]
    rows, review_queue = ingest_openspec_tasks(task_files, repo_root=ROOT, limit=args.limit_tasks)
    if not rows:
        print(f"NO_OPEN_TASKS_WITH_DECLARED_IDS review_queue={len(review_queue)}")
        for item in review_queue[:20]:
            print(f"REVIEW {item['reason']} {item['file_path']}:{item['line']} {item.get('text', '')}")
        if args.emit_cohort:
            out_path = Path(args.emit_cohort).resolve()
            scratch_root = (ROOT / ".tmp" / "atlas").resolve()
            if not out_path.is_relative_to(scratch_root):
                raise ValueError("COHORT_OUTPUT_MUST_BE_UNDER_REPO_TMP_ATLAS")
            out_path.parent.mkdir(parents=True, exist_ok=True)
            with out_path.open("x", encoding="utf-8") as out:
                json.dump({
                    "schema": "atlas.task-proposal-cohort.v1",
                    "proposal_only": True,
                    "canonical_authority": False,
                    "writes_performed": False,
                    "status": "BLOCKED_TASK_ID_RECONCILIATION",
                    "review_queue": review_queue,
                    "rows": [],
                }, out, indent=2)
        return 2

    atlas_candidates = sorted(
        (ROOT / "sveltekit-frontend" / "src" / "lib" / "server" / "atlas").rglob("*.ts")
    )[:40]
    candidate_docs: list[tuple[str, str, str]] = []
    for p in atlas_candidates:
        if p.name.endswith(".spec.ts"):
            continue
        rel = p.relative_to(ROOT).as_posix()
        raw = p.read_bytes()
        try:
            txt = raw.decode("utf-8", errors="strict")[:2048]
        except UnicodeDecodeError:
            continue
        digest = hashlib.sha256(raw).hexdigest()
        candidate_docs.append((rel, txt, f"sha256:{digest}"))

    feat_matrix = np.array(
        [[r.domain_uint8 / 17.0, min(1.0, len(r.text) / 160.0), min(1.0, r.line / 2000.0)] for r in rows],
        dtype=np.float32,
    )
    cluster_ids = cpu_kmeans_assign(feat_matrix, k=args.k_clusters)
    matrix_digest = "sha256:" + hashlib.sha256(feat_matrix.tobytes()).hexdigest()

    obo_status = "not_probed"
    if args.probe_8095_health:
        probe = probe_8095_health()
        obo_status = "healthy" if probe.get("reachable") else "offline"

    cohort_rows: list[dict[str, Any]] = []
    for task, cid in zip(rows, cluster_ids):
        scores = bm25_scores(task.text, [d[1] for d in candidate_docs])
        raw_cands = []
        for (rel, txt, source_sha256), r_bm25 in zip(candidate_docs, scores):
            raw_cands.append({
                "title": f"Review {Path(rel).name}: {txt.strip().splitlines()[0][:180] if txt.strip() else 'empty source preview'}",
                "source_ref": rel,
                "source_sha256": source_sha256,
                "r_bm25": r_bm25,
                "r_bm42": 0.0,
                "r_eg2": 0.0,
                "r_ast_vec": 0.0,
                "group_hint": int(cid),
            })

        ranked, degraded = compute_deterministic_rank_percentages(
            raw_cands, bm42_admitted=False, eg2_admitted=False, ast_vec_admitted=False, graph_admitted=False
        )
        print(
            format_proposal_block(
                task,
                cid,
                obo_status,
                ranked,
                degraded,
                bm42_admitted=False,
                eg2_admitted=False,
                ast_vec_admitted=False,
                graph_admitted=False,
            )
        )
        cohort_rows.append({
            "task_id": task.task_id,
            "change_id": task.change_id,
            "domain": task.domain,
            "domain_uint8": task.domain_uint8,
            "cluster_id": cid,
            "degraded_signals": degraded,
            "top_source_ref": ranked[0]["source_ref"] if ranked else None,
            "proposal_only": True,
        })

    if args.emit_cohort:
        out_path = Path(args.emit_cohort).resolve()
        scratch_root = (ROOT / ".tmp" / "atlas").resolve()
        if not out_path.is_relative_to(scratch_root):
            raise ValueError("COHORT_OUTPUT_MUST_BE_UNDER_REPO_TMP_ATLAS")
        out_path.parent.mkdir(parents=True, exist_ok=True)
        with out_path.open("x", encoding="utf-8") as out:
            json.dump({
                "schema": "atlas.task-proposal-cohort.v1",
                "proposal_only": True,
                "canonical_authority": False,
                "writes_performed": False,
                "matrix_digest": matrix_digest,
                "review_queue_count": len(review_queue),
                "rows": cohort_rows,
            }, out, indent=2)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
