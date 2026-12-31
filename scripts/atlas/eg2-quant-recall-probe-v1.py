"""Read-only, CPU-only recall probe: INT8 and MRL-prefix EG2 vectors against exact FP32 768-d.

Queries are held-out stored documents (document-to-document), not real user queries.
DIAGNOSTIC_ONLY: the cohort carries no source revision and is not evidence for any gate.
Usage: py -3.13 scripts/atlas/eg2-quant-recall-probe-v1.py [--docs 20000] [--queries 500]
"""
import argparse, hashlib, json, subprocess, datetime, pathlib
import numpy as np

REP = 'semantic_768_eg2_trt_rtx_v1'
K = 10

ap = argparse.ArgumentParser()
ap.add_argument('--docs', type=int, default=20000)
ap.add_argument('--queries', type=int, default=500)
ap.add_argument('--out', default='.tmp/atlas/eg2-quant-recall-probe-v1.json')
args = ap.parse_args()

# Deterministic cohort: order by md5(source_id). One COPY in a read-only session.
sql = (f"COPY (SELECT source_id, content_hash, embedding_fp32::text FROM codebase_chunk_eg2_embeddings "
       f"WHERE representation_id='{REP}' AND embedding_fp32 IS NOT NULL "
       f"ORDER BY md5(source_id::text) LIMIT {int(args.docs + args.queries)}) TO STDOUT")
raw = subprocess.run(
    ['docker', 'exec', '-e', 'PGOPTIONS=-c default_transaction_read_only=on', 'legal-ai-postgres',
     'psql', '-U', 'legal_admin', '-d', 'legal_ai_db', '-X', '-v', 'ON_ERROR_STOP=1', '-c', sql],
    check=True, capture_output=True).stdout.decode()

ids, vecs = [], []
cohort = hashlib.sha256()
for line in raw.splitlines():
    sid, content_hash, vec = line.split('\t')
    ids.append(sid)
    vecs.append(np.fromstring(vec[1:-1], dtype=np.float32, sep=','))
    cohort.update(f'{sid}\t{content_hash}\t{vec}\n'.encode())
x = np.vstack(vecs)
assert x.shape == (args.docs + args.queries, 768), x.shape


def unit(a):
    n = np.linalg.norm(a, axis=1, keepdims=True)
    assert (n > 0).all()
    return a / n


def int8(a):
    """Per-vector symmetric int8, decoded and renormalized."""
    s = np.abs(a).max(axis=1, keepdims=True) / 127.0
    return unit(np.round(a / s).astype(np.float32) * s)


full = unit(x)
q, d = full[:args.queries], full[args.queries:]
exact = q @ d.T
kth = -np.partition(-exact, K - 1, axis=1)[:, K - 1]


def recall(top):
    """Tie-aware: a hit is any result whose exact score reaches the exact 10th score."""
    picked = np.take_along_axis(exact, top, axis=1)
    return float((picked >= kth[:, None] - 1e-6).mean())


def top(scores, n):
    return np.argpartition(-scores, n - 1, axis=1)[:, :n]


results = []
variants = {}
for dim in (768, 512, 256, 128):
    qp, dp = unit(q[:, :dim]), unit(d[:, :dim])
    for kind, (qv, dv) in {'fp32': (qp, dp), 'int8': (int8(qp), int8(dp))}.items():
        scores = qv @ dv.T
        variants[(dim, kind)] = scores
        results.append({'variant': f'{dim}-{kind}', 'recall@10': round(recall(top(scores, K)), 4),
                        'bytesPerVector': dim * (4 if kind == 'fp32' else 1) + (4 if kind == 'int8' else 0)})

# Prefilter on a small representation, then rescore the pool with exact FP32 768-d.
for dim in (128, 256):
    for pool in (100, 200, 500):
        cand = top(variants[(dim, 'int8')], pool)
        best = top(np.take_along_axis(exact, cand, axis=1), K)
        results.append({'variant': f'{dim}-int8 pool {pool} + 768 rescore',
                        'recall@10': round(recall(np.take_along_axis(cand, best, axis=1)), 4)})

receipt = {
    'schema': 'atlas.eg2-quant-recall-probe.v1', 'status': 'DIAGNOSTIC_ONLY', 'writesPerformed': False,
    'createdAt': datetime.datetime.now(datetime.timezone.utc).isoformat(),
    'representationId': REP, 'docs': args.docs, 'queries': args.queries,
    'queryKind': 'held-out stored documents', 'baseline': 'exact cosine on FP32 768-d',
    'cohortSha256': cohort.hexdigest(), 'results': results,
}
out = pathlib.Path(args.out)
assert not out.exists(), f'{out} exists; pass --out'
out.parent.mkdir(parents=True, exist_ok=True)
out.write_text(json.dumps(receipt, indent=2), encoding='utf-8')
for r in results:
    print(f"{r['variant']:32} {r['recall@10']:.4f}")
print('receipt', out)
