"""Produce a diagnostic Arrow projection with source-witness PPR, never a serving admission."""
import hashlib
import json
from pathlib import Path

import numpy as np
import pyarrow as pa
import pyarrow.ipc as ipc

root = Path('.tmp/review')
def sha(b):
    return hashlib.sha256(b).hexdigest()
def load(name):
    raw = (root / name).read_bytes()
    return raw, json.loads(raw.decode('utf-8-sig'))

wire = (root / 'wave35-triage-features-v1.arrow').read_bytes()
batch = ipc.open_stream(wire).read_next_batch()
_, features = load('wave35-triage-features-v1.json')
_, obs = load('wave35-triage-cohort-observations-v1.json')
graph_raw, graph = load('wave35-bidirectional-source-graph-v1.json')
ppr_raw, ppr = load('wave35-bidirectional-ppr-v1.json')
_, check = load('wave35-bidirectional-source-graph-readback-v1.json')
if (sha(wire) != features['arrowSha256'] or ppr['inputSha256'] != sha(graph_raw)
        or check['inputSha256'] != sha(graph_raw) or check['reverseSteps'] < 1
        or ppr['networkxMaxAbsError'] > 1e-8 or graph['taskKey'] != obs['taskKey']
        or graph['querySha256'] != obs['querySha256'] or ppr['graphAdmission']):
    raise ValueError('PPR_PROOF_BINDING')
ids = batch.column('canonical_id').to_pylist()
revisions = batch.column('source_revision').to_pylist()
workspaces = batch.column('workspace_revision').to_pylist()
if len(ids) != len(set(ids)) or batch.schema.metadata[b'atlas.query_sha256'].decode() != graph['querySha256']:
    raise ValueError('QUERY_OR_ORDINAL_BINDING')
nodes = {n['id']: n for n in graph['nodes']}
scores = {s['nodeId']: s['pprScore'] for s in ppr['scores']}
values = batch.column('rank_features_13d').values.to_numpy().reshape(-1, 13).copy()
masks = batch.column('feature_mask_u16').to_numpy().copy()
observations = []
for i, cid in enumerate(ids):
    node = nodes.get(cid)
    if not node or cid not in scores:
        continue
    if node['sourceRevision'] != revisions[i] or node['workspaceRevision'] != workspaces[i]:
        raise ValueError('SOURCE_BINDING')
    score = scores[cid]
    if not np.isfinite(score) or not 0 < score <= 1:
        raise ValueError('SCORE_INVALID')
    if int(masks[i]) & (1 << 8):
        raise ValueError('PPR_ALREADY_PRESENT')
    values[i, 8] = score
    masks[i] |= 1 << 8
    observations.append({'ordinal': i, 'canonicalId': cid, 'pprScore': score,
                         'sourceRevision': revisions[i], 'seed': cid in graph['seeds']})
metadata = dict(batch.schema.metadata)
metadata[b'atlas.diagnostic_ppr_sha256'] = sha(ppr_raw).encode()
schema = batch.schema.with_metadata(metadata)
arrays = [batch.column(i) for i in range(batch.num_columns)]
arrays[schema.get_field_index('feature_mask_u16')] = pa.array(masks, type=pa.uint16())
arrays[schema.get_field_index('rank_features_13d')] = pa.FixedSizeListArray.from_arrays(pa.array(values.reshape(-1)), 13)
out = pa.RecordBatch.from_arrays(arrays, schema=schema)
sink = pa.BufferOutputStream()
with ipc.new_stream(sink, schema) as writer:
    writer.write_batch(out)
result = sink.getvalue().to_pybytes()
(root / 'wave35-triage-witness-ppr-features-v1.arrow').write_bytes(result)
report = {'schema': 'atlas.wave35.witness-ppr-features.v1', 'inputArrowSha256': sha(wire),
          'outputArrowSha256': sha(result), 'pprSha256': sha(ppr_raw), 'graphSha256': sha(graph_raw),
          'querySha256': graph['querySha256'], 'observations': observations,
          'availablePprCells': len(observations), 'diagnosticOnly': True, 'graphAdmission': False,
          'productionAdmission': False, 'writesPerformed': False}
(root / 'wave35-triage-witness-ppr-features-v1.json').write_text(json.dumps(report, indent=2)+'\n', encoding='utf8')
print(json.dumps({k: v for k, v in report.items() if k != 'observations'}))
