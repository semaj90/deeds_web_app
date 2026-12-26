"""Verify MRL diagnostic bindings and mask deltas; numerical replay requires CPU EG2."""
import hashlib
import json
import math
from pathlib import Path
sys_path_dir = str(__import__("pathlib").Path(__file__).resolve().parent)
__import__("sys").path.insert(0, sys_path_dir)
from wave48_run_names import run_name  # noqa: E402

BASE = Path(__file__).resolve().parents[2] / '.tmp/review'
read = lambda p: (BASE / p).read_bytes()
sha = lambda b: hashlib.sha256(b).hexdigest()
prior_raw = read(run_name('wave48-parser-depth-features-v1.json'))
prior = json.loads(prior_raw)
report = json.loads(read(run_name('wave48-mrl-feature-diagnostic-v1.json')))
if (report['inputSha256'] != sha(prior_raw) or report['transform'] != 'slice_and_normalize_mrl_all_v1'
        or report['canonicalAuthority'] is not False or report['productionAdmission'] is not False
        or report['trainingEligible'] is not False or len(report['observations']) != 64):
    raise ValueError('REPORT_BINDING')
cells = 0
for a,b in zip(prior['rowsDiagnostic'],report['observations'],strict=True):
    if any(a[k] != b[k] for k in ('candidateId','querySha256','sourceRevision','ordinalEpoch')):
        raise ValueError('IDENTITY')
    if b['maskU16'] != (a['maskU16'] | 0x000e) or len(b['values']) != 13:
        raise ValueError('MASK')
    for i,(x,y) in enumerate(zip(a['values'],b['values'],strict=True)):
        if i in (1,2,3):
            if not math.isfinite(y) or not -1.000001 <= y <= 1.000001:
                raise ValueError('COSINE')
        elif x != y:
            raise ValueError('UNRELATED_FEATURE_CHANGED')
    for dim in ('512','256','128'):
        digest = b['mrlVectorDigests'][dim]
        if set(digest) != {'querySha256','documentSha256'} or any(len(v)!=64 or any(c not in '0123456789abcdef' for c in v) for v in digest.values()):
            raise ValueError('VECTOR_DIGEST')
    cells += b['maskU16'].bit_count()
if cells != report['availableCells']:
    raise ValueError('COUNT')
print(json.dumps({'rowsVerified':64,'availableCells':cells,'numericalReplayPerformed':False,'workspaceAdmitted':False}))
