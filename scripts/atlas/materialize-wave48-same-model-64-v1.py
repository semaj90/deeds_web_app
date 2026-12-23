"""Materialize the CPU-only same-model diagnostic through the existing 13D owner."""
import hashlib
import json
import os
import sys
from pathlib import Path

os.environ['CUDA_VISIBLE_DEVICES'] = ''
root = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(root / 'python'))
sys.path.insert(0, str(root))
from atlas_compute.qualified_rank_feature_projection_v1 import project_qualified_lexical_rows_v1
from atlas_graph_runtime.packed_feature_block_v1 import pack_bits_lsb0_v1, unpack_bit_lsb0_v1
import numpy as np
import pyarrow as pa
import pyarrow.ipc as ipc
import torch

review = root / '.tmp/review'
sha = lambda b: hashlib.sha256(b).hexdigest()
def read(name):
    raw = (review/name).read_bytes()
    return raw, json.loads(raw.decode('utf-8-sig'))
raw, source = read('wave35-query-feature-proposal-v2-source-bound.json')
_, original = read('wave35-eg2-projection-input-v1.json')
original_by_id = {r['canonicalId']:r for r in original['rows']}
obsraw, obs = read('wave48-same-model-64-v1.json')
cohortraw, cohort = read('lineage-query-replay-v10.json')
if (obs['inputSha256'] != sha(raw) or obs['cohortSha256'] != sha(cohortraw)
    or obs['querySha256'] != source['identity']['querySha256']
    or obs['ordinalChecksum'] != cohort['ordinalChecksum'] or len(obs['results']) != 64):
    raise ValueError('INPUT_BINDING')
scores = {r['canonicalId']:r for r in obs['results']}
members = {r['canonicalId']:r for r in cohort['corpusManifest']}
if len(scores) != 64 or set(scores) != set(members):
    raise ValueError('ORDINAL_BINDING')
rows = []
for row in source['rows']:
    cid = row['canonicalId']
    s, m = scores[cid], members[cid]
    file = (root / row['sourceRef']).resolve()
    if not file.is_relative_to(root): raise ValueError('SOURCE_SCOPE')
    content = file.read_bytes()
    if (row['sourceRevision'] != s['sourceRevision'] or row['workspaceRevision'] != s['workspaceRevision']
        or 'sha256:'+sha(content) != row['sourceRevision']
        or sha(content[m['byteStart']:m['byteEnd']]) != m['contentSha256']):
        raise ValueError('SOURCE_BINDING')
    base = original_by_id[cid]
    if any(base[k] != row[k] for k in ('sourceRef','sourceRevision','workspaceRevision')):
        raise ValueError('ORIGINAL_BINDING')
    rows.append({**base, 'eg2Diagnostic':{**base['eg2Diagnostic'], 'querySha256':obs['querySha256'], 'cosines':s['cosines']}})
_, board = read('wave35-current-program-v2.json')
task = next(t for t in board['tasks'] if t['taskKey'] == 'parent-atlas-openspec-task-triage-pipeline:41')
if sha(task['text'].encode()) != obs['querySha256'] or task['state'] != 'OPEN':
    raise ValueError('TASK_BINDING')
projection = project_qualified_lexical_rows_v1(rows, task['text'])
values = np.asarray(projection['values'], dtype='<f4')
available = np.asarray(projection['availability'], dtype=bool)
if values.shape != (64,13) or available.shape != values.shape or not np.isfinite(values).all():
    raise ValueError('SHAPE')
masks = np.asarray([sum(int(b)<<i for i,b in enumerate(row)) for row in available], dtype='<u2')
bits = available.reshape(-1).tolist()
packed = pack_bits_lsb0_v1(bits)
if any(unpack_bit_lsb0_v1(packed,i,len(bits)) != b for i,b in enumerate(bits)):
    raise ValueError('BIT_PARITY')
ids = projection['identities']
schema = pa.schema([('ordinal',pa.int64()),('canonical_id',pa.string()),('source_revision',pa.string()),
    ('workspace_revision',pa.string()),('feature_mask_u16',pa.uint16()),('rank_features_13d',pa.list_(pa.float32(),13))],
    metadata={b'atlas.rank_schema_sha256':projection['featureSchemaSha256'].encode(),
              b'atlas.endianness':b'LITTLE_ENDIAN',b'atlas.bit_order':b'LSB0',
              b'atlas.query_sha256':obs['querySha256'].encode(),b'atlas.query_vector_sha256':obs['queryVectorSha256'].encode(),
              b'atlas.model_revision':obs['modelRevision'].encode(),b'atlas.ordinal_checksum':obs['ordinalChecksum'].encode()})
batch = pa.RecordBatch.from_arrays([pa.array(range(64)),pa.array([r['canonicalId'] for r in ids]),
    pa.array([r['sourceRevision'] for r in ids]),pa.array([r['workspaceRevision'] for r in ids]),
    pa.array(masks,type=pa.uint16()),pa.FixedSizeListArray.from_arrays(pa.array(values.reshape(-1)),13)],schema=schema)
sink = pa.BufferOutputStream()
with ipc.new_stream(sink,schema) as writer: writer.write_batch(batch)
wire = sink.getvalue().to_pybytes()
back = ipc.open_stream(wire).read_next_batch()
actual = back.column('rank_features_13d').values.to_numpy(zero_copy_only=False).reshape(64,13)
if not np.array_equal(actual.view('<u4'),values.view('<u4')) or not np.array_equal(back.column('feature_mask_u16').to_numpy(),masks):
    raise ValueError('ARROW_PARITY')
padded = torch.zeros((64,16),dtype=torch.float32,device='cpu')
padded[:,:13] = torch.from_numpy(actual.copy())
if bool(padded[:,13:].any()) or not torch.equal(padded[:,:13],torch.from_numpy(values)):
    raise ValueError('ATEN_PARITY')
with (review/'wave48-same-model-64.arrow').open('xb') as f: f.write(wire)
report = {'schema':'atlas.wave48.same-model-features.v1','observationSha256':sha(obsraw),
    'modelRevision':obs['modelRevision'],'querySha256':obs['querySha256'],'queryVectorSha256':obs['queryVectorSha256'],
    'ordinalChecksum':obs['ordinalChecksum'],'featureSchemaSha256':projection['featureSchemaSha256'],
    'featureNames':projection['featureNames'],'featureAvailableCounts':available.sum(axis=0).tolist(),
    'maskHistogram':{f'0x{int(m):04x}':int((masks==m).sum()) for m in np.unique(masks)},
    'availableCells':int(available.sum()),'totalCells':832,'arrowSha256':sha(wire),'arrowAndCpuExact':True,
    'qualification':'CPU_REENCODED_DIAGNOSTIC_ONLY','canonicalAuthority':False,'productionAdmission':False,'trainingEligible':False}
with (review/'wave48-same-model-features-v1.json').open('x',encoding='utf8') as f: json.dump(report,f,indent=2)
print(json.dumps({k:report[k] for k in ('availableCells','totalCells','maskHistogram','arrowAndCpuExact')}))
