"""Read-only, CPU-only, numpy-only probe: IVF (dict centroid -> doc ids) in front of a 256-d int8
shortlist with exact FP32 768-d rescore, plus keyset pagination over the rescored results.

Same cohort and tie-aware recall@10 baseline as eg2-quant-recall-probe-v1.py.
A probe, not a retrieval owner. DIAGNOSTIC_ONLY.
Usage: py -3.13 scripts/atlas/eg2-ivf-shortlist-probe-v1.py [--docs 20000] [--queries 500]
"""
import os

# Single BLAS thread so per-query timings compare like with like. Must precede the numpy import.
for _v in ('OPENBLAS_NUM_THREADS', 'MKL_NUM_THREADS', 'OMP_NUM_THREADS'):
    os.environ[_v] = '1'

import argparse, datetime, hashlib, json, pathlib, platform, subprocess, time  # noqa: E402
import numpy as np  # noqa: E402

REP = 'semantic_768_eg2_trt_rtx_v1'
K = 10
NLISTS = (64, 141, 256)
NPROBES = (1, 4, 8, 16, 32)
POOLS = (100, 500)
SEEDS = (0, 1, 2)  # seed 0 is reported; 1 and 2 only give the recall spread
KMEANS_ITERS = 25

ap = argparse.ArgumentParser()
ap.add_argument('--docs', type=int, default=20000)
ap.add_argument('--queries', type=int, default=500)
ap.add_argument('--out', default='.tmp/atlas/eg2-ivf-shortlist-probe-v1.json')
args = ap.parse_args()
out = pathlib.Path(args.out)
assert not out.exists(), f'{out} exists; pass --out'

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
    """Per-vector symmetric int8, decoded and renormalized (same simulation as v1)."""
    s = np.abs(a).max(axis=1, keepdims=True) / 127.0
    return unit(np.round(a / s).astype(np.float32) * s)


N, Q = args.docs, args.queries
full = unit(x)
q, d = full[:Q], full[Q:]
q256, d256 = int8(unit(q[:, :256])), int8(unit(d[:, :256]))
doc_ids = np.array(ids[Q:])
exact = q @ d.T
kth = -np.partition(-exact, K - 1, axis=1)[:, K - 1]


def recall(tops):
    """Tie-aware; a query returning fewer than K results counts the missing ones as misses."""
    return float(sum((exact[i, t] >= kth[i] - 1e-6).sum() for i, t in enumerate(tops)) / (len(tops) * K))


def top_idx(scores, n):
    if n >= scores.shape[0]:
        return np.arange(scores.shape[0])
    return np.argpartition(-scores, n - 1)[:n]


def kmeans(data, k, seed):
    """Spherical (cosine) k-means, random-doc init, trained on docs only."""
    rng = np.random.default_rng(seed)
    cent = data[rng.choice(len(data), k, replace=False)].copy()
    assign = None
    iters = 0
    for iters in range(1, KMEANS_ITERS + 1):
        sims = data @ cent.T
        new = sims.argmax(axis=1)
        if assign is not None and np.array_equal(new, assign):
            break
        assign = new
        best = sims[np.arange(len(data)), new]
        for c in range(k):
            members = data[assign == c]
            if len(members) == 0:  # reseed an empty list with the worst-fitted doc
                far = int(best.argmin())
                cent[c], best[far] = data[far], np.inf
                continue
            m = members.sum(axis=0)
            cent[c] = m / np.linalg.norm(m)
    assign = (data @ cent.T).argmax(axis=1)
    return cent, assign, iters


class Ivf:
    def __init__(self, k, seed):
        t0 = time.perf_counter()
        self.cent, assign, self.iters = kmeans(d, k, seed)
        self.train_s = time.perf_counter() - t0
        # The inverted list: centroid -> doc ids.
        self.lists = {c: np.flatnonzero(assign == c) for c in range(k)}
        # Contiguous copy per list, so a probe is a slice scan rather than a gather.
        self.codes = {c: d256[m] for c, m in self.lists.items()}
        self.sizes = np.array([len(self.lists[c]) for c in range(k)])
        assert self.sizes.sum() == N

    def search(self, i, nprobe, pool):
        """Return (shortlisted doc positions, exact 768-d scores, vectors scanned)."""
        probe = top_idx(self.cent @ q[i], nprobe)
        members = np.concatenate([self.lists[c] for c in probe])
        approx = np.concatenate([self.codes[c] @ q256[i] for c in probe])
        cand = members[top_idx(approx, pool)]
        return cand, d[cand] @ q[i], len(members)


def brute_768(i):
    return top_idx(d @ q[i], K)


def flat_256(i, pool):
    cand = top_idx(d256 @ q256[i], pool)
    return cand[top_idx(d[cand] @ q[i], K)]


def timed(fn, reps=3):
    """Median over reps of (wall seconds for a one-query-at-a-time loop over all queries) / Q, in ms."""
    runs = []
    for _ in range(reps):
        t0 = time.perf_counter()
        res = [fn(i) for i in range(Q)]
        runs.append((time.perf_counter() - t0) / Q * 1000)
    return float(np.median(runs)), res


for i in range(min(Q, 50)):  # warm-up
    brute_768(i), flat_256(i, 100)

reference = []
ms, res = timed(brute_768)
brute_ms = ms
reference.append({'variant': 'brute force 768 FP32', 'recall@10': round(recall(res), 4), 'scanned': 1.0,
                  'msPerQuery': round(ms, 3)})
for pool in POOLS:
    ms, res = timed(lambda i: flat_256(i, pool))
    reference.append({'variant': f'flat 256-int8 pool {pool} + 768 rescore', 'recall@10': round(recall(res), 4),
                      'scanned': 1.0, 'msPerQuery': round(ms, 3)})

results, indexes, built = [], [], {}
for nlist in NLISTS:
    for seed in SEEDS:
        built[(nlist, seed)] = Ivf(nlist, seed)
    ivf = built[(nlist, 0)]
    s = ivf.sizes
    indexes.append({'nlist': nlist, 'iterations': ivf.iters, 'trainSeconds': round(ivf.train_s, 2),
                    'listSize': {'min': int(s.min()), 'median': float(np.median(s)), 'mean': round(float(s.mean()), 1),
                                 'p95': float(np.percentile(s, 95)), 'max': int(s.max())},
                    'maxOverMean': round(float(s.max() / s.mean()), 2),
                    # faiss-style: 1.0 is perfectly balanced
                    'imbalanceFactor': round(float(nlist * (s.astype(float) ** 2).sum() / N ** 2), 3)})
    for nprobe in NPROBES:
        for pool in POOLS:
            def run(i, ivf=ivf):
                cand, scores, n = ivf.search(i, nprobe, pool)
                return cand[top_idx(scores, K)], n
            ms, res = timed(run)
            spread = [recall([run(i, built[(nlist, sd)])[0] for i in range(Q)]) for sd in SEEDS[1:]]
            spread.append(recall([r[0] for r in res]))
            results.append({'nlist': nlist, 'nprobe': nprobe, 'pool': pool,
                            'recall@10': round(recall([r[0] for r in res]), 4),
                            'recallSeedMin': round(min(spread), 4), 'recallSeedMax': round(max(spread), 4),
                            'scanned': round(float(np.mean([r[1] for r in res]) / N), 4),
                            'centroidCompares': nlist, 'msPerQuery': round(ms, 3),
                            'speedupVsBrute': round(brute_ms / ms, 2)})


# ---- keyset pagination over the rescored shortlist ----
def ranked(cand, scores):
    """Total order (score desc, id asc)."""
    rows = [(float(s), str(doc_ids[c])) for c, s in zip(cand, scores)]
    rows.sort(key=lambda r: (-r[0], r[1]))
    return rows


def page(rows, cursor, size):
    """Rows strictly after cursor=(score, id). The cursor survives a JSON round trip exactly."""
    if cursor is not None:
        s, last = json.loads(cursor)
        rows = [r for r in rows if r[0] < s or (r[0] == s and r[1] > last)]
    items = rows[:size]
    return items, (json.dumps(items[-1]) if items else None)


def walk(fetch, size):
    seen, cursor = [], None
    while True:
        items, cursor = page(fetch(), cursor, size)
        if not items:
            return seen
        seen.extend(items)
        assert len(seen) <= N, 'cursor did not advance'


pg = {'order': '(score desc, id asc)', 'config': {'nlist': 141, 'nprobe': 8}, 'checks': []}
ivf = built[(141, 0)]
for pool in POOLS:
    lists = [ranked(*ivf.search(i, 8, pool)[:2]) for i in range(Q)]
    for size in (1, 7, 10, 25):
        bad = 0
        for rows in lists:
            got = walk(lambda: rows, size)
            bad += got != rows or len({r[1] for r in got}) != len(got)
        pg['checks'].append({'mode': 'fixed list', 'pool': pool, 'pageSize': size, 'queries': Q, 'failures': int(bad)})
    # Stateless server: the whole search is re-run for every page.
    bad = sum(walk(lambda i=i: ranked(*ivf.search(i, 8, pool)[:2]), 10) != lists[i] for i in range(50))
    pg['checks'].append({'mode': 'search re-run per page', 'pool': pool, 'pageSize': 10, 'queries': 50,
                         'failures': int(bad)})
    # Forced ties: coarse scores so the id tie-break actually carries the order.
    bad = ties = 0
    for i in range(Q):
        cand, scores, _ = ivf.search(i, 8, pool)
        rows = ranked(cand, np.round(scores, 2))
        ties += len(rows) - len({r[0] for r in rows})
        bad += walk(lambda: rows, 7) != rows
    pg['checks'].append({'mode': 'forced ties (scores rounded to 2 dp)', 'pool': pool, 'pageSize': 7,
                         'queries': Q, 'tiedRows': int(ties), 'failures': int(bad)})
pg['limit'] = ('A cursor only walks the shortlist: at most min(pool, probed list members) rows, then an empty page. '
               'It cannot continue into the rest of the corpus. It is valid only for the same query, index build, '
               'nprobe, pool and data; changing any of these needs a new first page.')
assert all(c['failures'] == 0 for c in pg['checks']), pg['checks']

receipt = {
    'schema': 'atlas.eg2-ivf-shortlist-probe.v1', 'status': 'DIAGNOSTIC_ONLY', 'writesPerformed': False,
    'databaseWritesPerformed': False,
    'createdAt': datetime.datetime.now(datetime.timezone.utc).isoformat(),
    'representationId': REP, 'docs': N, 'queries': Q, 'queryKind': 'held-out stored documents',
    'baseline': 'exact cosine on FP32 768-d, tie-aware recall@10', 'cohortSha256': cohort.hexdigest(),
    'kmeans': {'space': 'unit 768-d docs', 'metric': 'cosine (spherical)', 'init': 'random docs',
               'maxIterations': KMEANS_ITERS, 'reportedSeed': 0, 'spreadSeeds': list(SEEDS)},
    'timing': {'method': 'time.perf_counter around a one-query-at-a-time Python loop over all queries, '
                         'median of 3 runs, one BLAS thread, warm in-memory arrays',
               'caveat': 'int8 is simulated as decoded float32 (no int8 kernel); excludes DB, I/O and network',
               'numpy': np.__version__, 'python': platform.python_version(), 'cpu': platform.processor()},
    'reference': reference, 'indexes': indexes, 'results': results, 'pagination': pg,
}
out.parent.mkdir(parents=True, exist_ok=True)
out.write_text(json.dumps(receipt, indent=2), encoding='utf-8')
print('cohort', cohort.hexdigest())
for r in reference:
    print(f"{r['variant']:42} r={r['recall@10']:.4f} ms={r['msPerQuery']}")
for r in indexes:
    print(r)
for r in results:
    print(f"nlist={r['nlist']:3} nprobe={r['nprobe']:2} pool={r['pool']:3} r={r['recall@10']:.4f} "
          f"[{r['recallSeedMin']:.4f},{r['recallSeedMax']:.4f}] scan={r['scanned']:.4f} ms={r['msPerQuery']} "
          f"x{r['speedupVsBrute']}")
for c in pg['checks']:
    print(c)
print('receipt', out)
