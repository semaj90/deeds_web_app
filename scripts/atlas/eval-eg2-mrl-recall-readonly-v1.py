"""P108D-MRL-EVAL-01: recall@10 of EG2 MRL prefixes against exact 768-d. Read-only, CPU only.

Queries are stored document vectors (self excluded), NOT natural-language queries.
Tie-aware: a hit is any candidate whose exact 768-d cosine >= the 10th best - 1e-6.
"""
import hashlib, json, subprocess, sys, time
from pathlib import Path
import numpy as np

REP = "semantic_768_eg2_trt_rtx_v1"
N_QUERIES, K, DIMS, BUDGETS, BATCH = 1000, 10, (512, 256, 128), (50, 100), 100
OUT = Path(__file__).resolve().parents[2] / "docs/reports/eg2-mrl-recall-vs-768-v1.json"
FILTER = f"""FROM codebase_chunk_eg2_embeddings e JOIN codebase_chunk_index c ON c.id=e.source_id
 WHERE e.representation_id='{REP}' AND e.embedding_fp32 IS NOT NULL
   AND c.source_revision IS NOT NULL AND e.content_hash=c.content_hash"""


def psql(sql):
    return subprocess.Popen(["docker", "exec", "-e", "PGOPTIONS=-c default_transaction_read_only=on",
                             "legal-ai-postgres", "psql", "-U", "legal_admin", "-d", "legal_ai_db", "-q", "-At", "-c", sql],
                            stdout=subprocess.PIPE, text=True, encoding="utf-8")


def load():
    p = psql(f"COPY (SELECT e.source_id, c.source_revision, e.input_sha256, e.model_revision, e.embedding_fp32 {FILTER} ORDER BY e.source_id) TO STDOUT")
    rows, keys, models = [], hashlib.sha256(), set()
    for line in p.stdout:
        sid, rev, digest, model, vec = line.rstrip("\n").split("\t")
        keys.update(f"{sid}|{rev}|{digest}\n".encode())
        models.add(model)
        rows.append(np.fromstring(vec[1:-1], sep=",", dtype=np.float32))
    if p.wait() != 0 or not rows:
        sys.exit("load failed")
    return np.stack(rows), "sha256:" + keys.hexdigest(), sorted(models)


def unit(m):
    n = np.linalg.norm(m, axis=1, keepdims=True)
    if not np.all(np.isfinite(n)) or np.any(n == 0):
        sys.exit("zero or non-finite vector")
    return m / n


def top(scores, k):
    return np.argpartition(scores, -k, axis=1)[:, -k:]


def main():
    started = time.time()
    raw, cohort, models = load()
    x = unit(raw)
    del raw
    n = len(x)
    q = np.linspace(0, n - 1, N_QUERIES).astype(np.int64)
    print(f"loaded {n} rows in {time.time()-started:.0f}s", flush=True)

    truth, threshold, tied = [], np.empty(N_QUERIES, np.float32), 0
    for s in range(0, N_QUERIES, BATCH):
        ids = q[s:s + BATCH]
        sc = x[ids] @ x.T
        sc[np.arange(len(ids)), ids] = -np.inf
        best = -np.sort(-np.partition(sc, -(K + 1), axis=1)[:, -(K + 1):], axis=1)
        threshold[s:s + BATCH] = best[:, K - 1] - 1e-6
        tied += int(np.sum(best[:, K] >= best[:, K - 1] - 1e-6))
        truth.append(sc)  # exact scores, kept for rescoring
    truth = np.concatenate(truth)

    result = {}
    for d in DIMS:
        xd = unit(x[:, :d].copy())
        hits = {"prefix_only": 0, **{f"rescore768_top{b}": 0 for b in BUDGETS}}
        for s in range(0, N_QUERIES, BATCH):
            ids = q[s:s + BATCH]
            sc = xd[ids] @ xd.T
            sc[np.arange(len(ids)), ids] = -np.inf
            exact = truth[s:s + BATCH]
            thr = threshold[s:s + BATCH][:, None]
            hits["prefix_only"] += int(np.sum(np.take_along_axis(exact, top(sc, K), 1) >= thr))
            for b in BUDGETS:
                cand = np.take_along_axis(exact, top(sc, b), 1)
                kept = np.take_along_axis(cand, top(cand, K), 1)
                hits[f"rescore768_top{b}"] += int(np.sum(kept >= thr))
        result[str(d)] = {k: round(v / (N_QUERIES * K), 4) for k, v in hits.items()}
        print(d, result[str(d)], flush=True)

    report = {
        "schema": "atlas.eg2-mrl-recall-vs-768.v1", "gate": "P108D-MRL-EVAL-01",
        "representation_id": REP, "model_revisions": models, "cohort_rows": n,
        "cohort_filter": "embedding_fp32 and chunk source_revision present, content_hash equal",
        "cohort_checksum": cohort, "query_count": N_QUERIES, "query_type": "stored document vector, self excluded",
        "top_k": K, "tie_aware": True, "queries_tied_at_rank_10": tied,
        "recall_at_10_vs_exact_768": result, "seconds": round(time.time() - started),
        "canonicalAuthority": False, "writesPerformed": False,
    }
    OUT.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({k: report[k] for k in ("cohort_rows", "cohort_checksum", "queries_tied_at_rank_10", "seconds")}))


if __name__ == "__main__":
    main()
