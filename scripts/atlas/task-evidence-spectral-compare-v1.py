"""Compare 2-D spectral layouts of one task evidence chain receipt. Diagnostic only, no database, CPU.

Layouts: uncentered cosine Gram (current), centered PCA (H G H), and normalized-adjacency
(Laplacian) eigenmaps of a symmetrized kNN graph. Reports neighbourhood preservation against the
cosine neighbours and stability under node resampling (Procrustes-aligned).
Usage: py -3.13 scripts/atlas/task-evidence-spectral-compare-v1.py RECEIPT.json
"""
import hashlib, importlib.util, json, pathlib, sys
import numpy as np

ROOT = pathlib.Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location('spectral', ROOT / 'python/atlas_compute/spectral.py')
spectral = importlib.util.module_from_spec(spec)
sys.modules['spectral'] = spectral
spec.loader.exec_module(spectral)

SEED, TRIALS, KEEP, NEIGHBOURS = 20261230, 200, 0.9, 5


def top(matrix, count):
    vectors, receipt = spectral.symmetric_eigenspace(matrix, component_count=count)
    return vectors, np.array(receipt.eigenvalues)


def knn(similarity, k):
    s = similarity.copy()
    np.fill_diagonal(s, -np.inf)
    return np.argsort(-s, axis=1, kind='stable')[:, :k]


def gram_layout(g):
    v, w = top(g, 4)
    return v[:, :2] * np.sqrt(np.maximum(w[:2], 0)), w, v, g


def centered_layout(g):
    h = np.eye(len(g)) - 1 / len(g)
    m = h @ g @ h
    return gram_layout((m + m.T) / 2)


def laplacian_layout(k):
    def build(g):
        a = np.zeros_like(g)
        for i, row in enumerate(knn(g, k)):
            a[i, row] = np.maximum(g[i, row], 0)
        a = np.maximum(a, a.T)
        d = a.sum(axis=1)
        if np.any(d == 0):
            sys.exit('ISOLATED_NODE')
        n = a / np.sqrt(np.outer(d, d))
        v, w = top(n, 4)
        # The first eigenvector of N is the trivial sqrt(degree) one; use the next two.
        return v[:, 1:3], w, v, n
    return build


def components(a):
    seen, count = set(), 0
    for start in range(len(a)):
        if start not in seen:
            count += 1
            stack = [start]
            while stack:
                i = stack.pop()
                if i not in seen:
                    seen.add(i)
                    stack.extend(np.flatnonzero(a[i]).tolist())
    return count


def preservation(g, coords):
    want = knn(g, NEIGHBOURS)
    dist = np.linalg.norm(coords[:, None] - coords[None], axis=2)
    got = knn(-dist, NEIGHBOURS)
    return float(np.mean([len(set(a) & set(b)) / NEIGHBOURS for a, b in zip(want.tolist(), got.tolist())]))


def disparity(a, b):
    """Residual after centering, unit scaling and the best rotation/reflection (0 = same shape)."""
    a, b = a - a.mean(axis=0), b - b.mean(axis=0)
    a, b = a / np.linalg.norm(a), b / np.linalg.norm(b)
    s = np.linalg.svd(a.T @ b, compute_uv=False)
    return float(np.sqrt(max(0.0, 1 - s.sum() ** 2)))


path = pathlib.Path(sys.argv[1]).resolve()
raw = path.read_bytes()
receipt = json.loads(raw)
g = np.array(receipt['cosineMatrix'], dtype=np.float64)
n = len(g)
if g.shape != (n, n) or not np.isfinite(g).all() or not np.allclose(g, g.T) or not np.allclose(np.diag(g), 1, atol=2e-4):
    sys.exit('BAD_COSINE_MATRIX')

layouts = {'uncentered_gram': gram_layout, 'centered_pca': centered_layout,
           **{f'laplacian_knn{k}': laplacian_layout(k) for k in (5, 8, 12)}}
rng = np.random.default_rng(SEED)
samples = [np.sort(rng.choice(n, int(n * KEEP), replace=False)) for _ in range(TRIALS)]
results = {}
for name, build in layouts.items():
    coords, w, v, m = build(g)
    shifts = [disparity(coords[s], build(g[np.ix_(s, s)])[0]) for s in samples]
    results[name] = {
        'eigenvalues': [round(float(x), 4) for x in w],
        'gapAfterSecondAxis': round(float(w[2] - w[3] if name.startswith('lap') else w[1] - w[2]), 4),
        'maxResidual': float(np.abs(m @ v - v * w).max()),
        'orthogonalityError': float(np.abs(v.T @ v - np.eye(v.shape[1])).max()),
        'neighbourPreservation': round(preservation(g, coords), 4),
        'disparityMedian': round(float(np.median(shifts)), 4),
        'disparityP95': round(float(np.quantile(shifts, 0.95)), 4),
        'coordinates': np.round(coords, 5).tolist(),
    }
    if name.startswith('lap'):
        results[name]['graphComponents'] = components(m)
    if name != 'laplacian_knn5' and not name.startswith('lap'):
        results[name]['traceShareFirstTwo'] = round(float(w[:2].sum() / np.trace(m)), 4)

out = path.with_name(path.stem.replace('task-evidence-chain-', 'task-evidence-spectral-') + '.json')
if out.exists():
    sys.exit(f'OUTPUT_EXISTS {out}')
out.write_text(json.dumps({
    'schema': 'atlas.task-evidence-spectral-compare.v1', 'status': 'DIAGNOSTIC_ONLY', 'writesPerformed': False,
    'canonicalAuthority': False, 'taskId': receipt['taskId'], 'inputSha256': hashlib.sha256(raw).hexdigest(),
    'inputMatrixRounding': '4 decimals', 'nodeOrder': receipt['cosineMatrixOrder'], 'nodeCount': n,
    'neighbours': NEIGHBOURS, 'resample': {'seed': SEED, 'trials': TRIALS, 'keepFraction': KEEP},
    'randomNeighbourBaseline': round(NEIGHBOURS / (n - 1), 4), 'layouts': results,
}, indent=1), encoding='utf-8')
for name, r in results.items():
    print(name, {k: v for k, v in r.items() if k != 'coordinates'})
print(out)
