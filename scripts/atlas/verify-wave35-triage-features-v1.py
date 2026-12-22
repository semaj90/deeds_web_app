"""Independently read back task-bound Arrow features and their availability."""
import hashlib
import json
from pathlib import Path
import numpy as np
import pyarrow.ipc as ipc

root = Path('.tmp/review')
def sha(b):
    return hashlib.sha256(b).hexdigest()
def read(name):
    return json.loads((root / name).read_bytes().decode('utf-8-sig'))

receipt_bytes = (root / 'wave35-triage-features-v1.json').read_bytes()
receipt = json.loads(receipt_bytes)
obs_bytes = (root / 'wave35-triage-cohort-observations-v1.json').read_bytes()
obs = json.loads(obs_bytes)
cohort = read('lineage-query-replay-v10.json')
wire = (root / 'wave35-triage-features-v1.arrow').read_bytes()
if sha(wire) != receipt['arrowSha256'] or sha(obs_bytes) != receipt['observationSha256']:
    raise ValueError('DIGEST_MISMATCH')
batch = ipc.open_stream(wire).read_next_batch()
members = sorted(cohort['corpusManifest'], key=lambda x: x['ordinal'])
if (batch.column('canonical_id').to_pylist() != [m['canonicalId'] for m in members]
        or batch.column('source_revision').to_pylist() != [m['sourceRevision'] for m in members]
        or batch.column('workspace_revision').to_pylist() != [m['workspaceRevision'] for m in members]
        or batch.schema.metadata[b'atlas.query_sha256'].decode() != obs['querySha256']
        or batch.schema.metadata[b'atlas.ordinal_checksum'].decode() != cohort['ordinalChecksum']):
    raise ValueError('IDENTITY_MISMATCH')
values = batch.column('rank_features_13d').values.to_numpy().reshape(64, 13)
masks = batch.column('feature_mask_u16').to_numpy()
observations = {r['candidateId']: r for r in obs['rows']}
maximum = max(r['bm25'] for r in observations.values())
for i, m in enumerate(members):
    r = observations[m['canonicalId']]
    if int(masks[i]) != 0x143f or not np.isfinite(values[i]).all():
        raise ValueError('MASK_INVALID')
    for j, dim in enumerate((768,512,256,128)):
        if abs(float(values[i,j]) - r['cosines'][f'eg2_{dim}_cos']) > 1e-6:
            raise ValueError('DENSE_MISMATCH')
    if abs(float(values[i,4]) - (r['bm25'] / maximum if maximum else 0)) > 1e-6:
        raise ValueError('BM25_MISMATCH')
    if any(values[i,j] != 0 for j in (6,7,8,9,11)):
        raise ValueError('MASKED_WIRE_PADDING')
    if abs(float(values[i,12]) - min(1, np.log1p(m['byteEnd'] - m['byteStart']) / 10)) > 1e-6:
        raise ValueError('SPAN_MISMATCH')
report = {'schema': 'atlas.wave35.triage-features-readback.v1', 'receiptSha256': sha(receipt_bytes),
    'arrowSha256': sha(wire), 'rows': 64, 'mask': '0x143f', 'availableCells': 512, 'totalCells': 832,
    'denseLexicalSpanVerified': True, 'ngramAndWeightIndependentRecompute': False,
    'modelCompatibility': 'UNQUALIFIED_CPU_QUERY_TRT_DOCUMENT', 'productionAdmission': False, 'writesPerformed': False}
(root / 'wave35-triage-features-readback-v1.json').write_text(json.dumps(report, indent=2) + '\n', encoding='utf8')
print(json.dumps(report))
