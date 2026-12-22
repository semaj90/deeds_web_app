"""Does the `sveltekit-frontend/` title prefix change EG2 ranking? Read-only; vectors stay in memory.

100 rows whose stored input used the prefixed title are re-embedded on the CPU worker (:8094) both ways.
`prefixed` (same input as stored) is the control for CPU-vs-TRT noise; `plain` is the other title form.
argv[1] = new JSON report path. Only the local database (read-only) and local worker are contacted.
"""
import json
import subprocess
import sys
import urllib.request

import numpy as np

PSQL = ["docker", "exec", "legal-ai-postgres", "psql", "-U", "legal_admin", "-d", "legal_ai_db",
        "-X", "-q", "-t", "-A", "-v", "ON_ERROR_STOP=1", "-c"]
REP = "semantic_768_eg2_trt_rtx_v1"
QUERIES = [
    "how is a user session validated", "where are evidence files uploaded", "svelte modal component for documents",
    "redis cache invalidation after a database write", "drizzle schema for cases", "embedding generation request",
    "server sent events streaming handler", "role based access check in an api route", "rerank search results",
    "parse pdf text into chunks", "keyboard shortcut handling", "toast notification store", "websocket reconnect logic",
    "qdrant vector search filter", "form validation with zod", "audio transcription review", "rabbitmq queue consumer",
    "gpu memory lease", "citation extraction from legal text", "dashboard chart data loader",
]


def embed(texts):
    out = []
    for i in range(0, len(texts), 4):
        req = urllib.request.Request("http://127.0.0.1:8094/embed", headers={"Content-Type": "application/json"},
                                     data=json.dumps({"texts": texts[i:i + 4], "dims": [768]}).encode())
        with urllib.request.urlopen(req, timeout=300) as r:
            body = json.load(r)
        v = body.get("vectors") or body.get("embeddings")
        if isinstance(v, dict):
            v = v.get("768") or v.get(768)
        if not v:
            raise SystemExit(f"unexpected /embed response keys: {sorted(body)}")
        out.extend(v)
    a = np.asarray(out, dtype=np.float32)
    assert a.shape == (len(texts), 768), a.shape
    return a / np.linalg.norm(a, axis=1, keepdims=True)


def main(report_path):
    sample_sql = (
        "SELECT json_build_object('id', e.source_id, 'p', c.relative_path, 'c', c.content) "
        "FROM public.codebase_chunk_eg2_embeddings e JOIN public.codebase_chunk_index c ON c.id=e.source_id "
        f"WHERE e.representation_id='{REP}' AND e.embedding_fp32 IS NOT NULL AND NOT coalesce(e.input_truncated,false) "
        "AND e.created_at::date = DATE '2026-12-17' AND c.source_revision IS NULL "
        "ORDER BY md5(e.source_id::text) LIMIT 400")
    lines = subprocess.run(PSQL + [sample_sql], capture_output=True, check=True).stdout.decode("utf-8").splitlines()
    cand = [json.loads(x) for x in lines if x.startswith("{")]

    copy = ("COPY (SELECT source_id, embedding_fp32 FROM public.codebase_chunk_eg2_embeddings "
            f"WHERE representation_id='{REP}' AND embedding_fp32 IS NOT NULL ORDER BY source_id) "
            "TO STDOUT (FORMAT binary)")
    raw = subprocess.run(PSQL + [copy], capture_output=True, check=True).stdout
    off = 19 + int.from_bytes(raw[15:19], "big")
    row = np.dtype([("nf", ">i2"), ("il", ">i4"), ("id", "V16"), ("vl", ">i4"),
                    ("dim", ">i2"), ("pad", ">i2"), ("v", ">f4", 768)])
    a = np.frombuffer(raw, dtype=row, count=(len(raw) - off - 2) // row.itemsize, offset=off)
    ids = {bytes(i).hex(): n for n, i in enumerate(a["id"])}
    full = a["v"].astype(np.float32)
    full /= np.linalg.norm(full, axis=1, keepdims=True)

    # keep only rows whose stored input really is the prefixed form
    import hashlib
    hsql = (f"SELECT source_id::text || ' ' || right(input_sha256,64) FROM public.codebase_chunk_eg2_embeddings "
            f"WHERE representation_id='{REP}' AND source_id = ANY('{{{','.join(r['id'] for r in cand)}}}'::uuid[])")
    stored_hash = dict(x.split() for x in subprocess.run(PSQL + [hsql], capture_output=True, check=True)
                       .stdout.decode().splitlines() if x)

    def text(r, prefix):
        return f"title: {prefix}{r['p']} | text: {r['c'].strip()}"

    rows = [r for r in cand
            if hashlib.sha256(text(r, "sveltekit-frontend/").encode()).hexdigest() == stored_hash[r["id"]]][:100]
    idx = np.array([ids[r["id"].replace("-", "")] for r in rows])
    stored = full[idx]
    pref = embed([text(r, "sveltekit-frontend/") for r in rows])
    plain = embed([text(r, "") for r in rows])

    def neighbours(vecs):
        s = vecs @ full.T
        s[np.arange(len(idx)), idx] = -np.inf
        return s

    truth = neighbours(stored)
    kth = np.sort(truth, axis=1)[:, -10]

    def overlap(vecs):
        s = neighbours(vecs)
        return float(np.mean([(truth[i][np.argsort(-s[i])[:10]] >= kth[i] - 1e-6).mean() for i in range(len(idx))]))

    q = embed([f"task: code retrieval | query: {t}" for t in QUERIES])
    s_stored, s_pref, s_plain = q @ stored.T, q @ pref.T, q @ plain.T

    def top_overlap(x, y, k=10):
        return float(np.mean([len(set(np.argsort(-x[i])[:k]) & set(np.argsort(-y[i])[:k])) / k for i in range(len(x))]))

    report = {
        "schema": "atlas.eg2-title-prefix-effect.v1", "sample_rows": len(rows), "corpus_rows": len(full),
        "queries": len(QUERIES), "databaseWrites": False, "canonicalAuthority": False,
        "cos_stored_vs_cpu_prefixed": {"mean": float((stored * pref).sum(1).mean()), "min": float((stored * pref).sum(1).min())},
        "cos_stored_vs_cpu_plain": {"mean": float((stored * plain).sum(1).mean()), "min": float((stored * plain).sum(1).min())},
        "neighbour_overlap10_control_prefixed": overlap(pref),
        "neighbour_overlap10_plain": overlap(plain),
        "query_score_shift_control": float((s_pref - s_stored).mean()),
        "query_score_shift_plain": float((s_plain - s_stored).mean()),
        "query_score_abs_shift_plain": float(np.abs(s_plain - s_stored).mean()),
        "query_top10_within_sample_overlap_control": top_overlap(s_stored, s_pref),
        "query_top10_within_sample_overlap_plain": top_overlap(s_stored, s_plain),
    }
    with open(report_path, "x", encoding="utf-8") as f:
        json.dump(report, f, indent=2)
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main(sys.argv[1])
