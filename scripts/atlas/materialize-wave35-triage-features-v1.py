"""Materialize query-bound diagnostic features without changing canonical stores."""
import hashlib
import json
import os
import sys
from pathlib import Path

os.environ['CUDA_VISIBLE_DEVICES'] = ''
sys.path.insert(0, str(Path.cwd() / 'python'))
sys.path.insert(0, str(Path.cwd()))
from atlas_compute.qualified_rank_feature_projection_v1 import project_qualified_lexical_rows_v1
from atlas_graph_runtime.packed_feature_block_v1 import pack_bits_lsb0_v1, unpack_bit_lsb0_v1
import numpy as np
import pyarrow as pa
import pyarrow.ipc as ipc
import torch

root = Path('.tmp/review')
def read(name):
    raw = (root / name).read_bytes()
    return raw, json.loads(raw.decode('utf-8-sig'))
def sha(b):
    return hashlib.sha256(b).hexdigest()

cohort_raw, cohort = read('lineage-query-replay-v10.json')
source_raw, source = read('wave35-eg2-projection-input-v1.json')
obs_raw, obs = read('wave35-triage-cohort-observations-v1.json')
_, board = read('wave35-current-program-v2.json')
task = next(t for t in board['tasks'] if t['taskKey'] == obs['taskKey'])
if (obs['cohortSha256'] != sha(cohort_raw) or obs['inputSha256'] != sha(source_raw)
        or obs['ordinalChecksum'] != cohort['ordinalChecksum'] or sha(task['text'].encode()) != obs['querySha256']):
    raise ValueError('INPUT_BINDING')
members = {r['canonicalId']: r for r in cohort['corpusManifest']}
scores = {r['candidateId']: r for r in obs['rows']}
if len(members) != 64 or len(scores) != 64 or len(source['rows']) != 64 or set(members) != set(scores):
    raise ValueError('ORDINAL_BINDING')
rows = []
for row in source['rows']:
    key = row['canonicalId']
    member, score = members[key], scores[key]
    if (row['sourceRevision'] != member['sourceRevision'] or score['sourceRevision'] != member['sourceRevision']
            or row['workspaceRevision'] != member['workspaceRevision'] or sha(row['text'].encode()) != member['contentSha256']):
        raise ValueError('SOURCE_BINDING')
    pin = row['eg2Diagnostic']['pin']
    if not obs['queryModelRevision'].endswith(pin['artifactManifestSha256']):
        raise ValueError('QUERY_MODEL_PIN')
    rows.append({**row, 'bm25CsrScore': score['bm25'], 'eg2Diagnostic': {
        **row['eg2Diagnostic'], 'querySha256': obs['querySha256'], 'cosines': score['cosines']}})
projection = project_qualified_lexical_rows_v1(rows, task['text'])
values = np.asarray(projection['values'], dtype='<f4')
available = np.asarray(projection['availability'], dtype=bool)
if values.shape != (64, 13) or available.shape != values.shape or not np.isfinite(values).all():
    raise ValueError('FEATURE_SHAPE')
masks = np.asarray([sum(int(b) << i for i,b in enumerate(row)) for row in available], dtype='<u2')
bits = available.reshape(-1).tolist()
packed = pack_bits_lsb0_v1(bits)
if any(unpack_bit_lsb0_v1(packed, i, len(bits)) != b for i,b in enumerate(bits)):
    raise ValueError('BITMAP_PARITY')
ids = projection['identities']
schema = pa.schema([('ordinal', pa.int64()), ('canonical_id', pa.string()), ('source_revision', pa.string()),
    ('workspace_revision', pa.string()), ('feature_mask_u16', pa.uint16()), ('rank_features_13d', pa.list_(pa.float32(), 13))],
    metadata={b'atlas.rank_schema_sha256': projection['featureSchemaSha256'].encode(), b'atlas.endianness': b'LITTLE_ENDIAN',
              b'atlas.bit_order': b'LSB0', b'atlas.query_sha256': obs['querySha256'].encode(),
              b'atlas.ordinal_checksum': cohort['ordinalChecksum'].encode()})
batch = pa.RecordBatch.from_arrays([pa.array(range(64)), pa.array([r['canonicalId'] for r in ids]),
    pa.array([r['sourceRevision'] for r in ids]), pa.array([r['workspaceRevision'] for r in ids]), pa.array(masks, type=pa.uint16()),
    pa.FixedSizeListArray.from_arrays(pa.array(values.reshape(-1)), 13)], schema=schema)
sink = pa.BufferOutputStream()
with ipc.new_stream(sink, schema) as writer:
    writer.write_batch(batch)
wire = sink.getvalue().to_pybytes()
back = ipc.open_stream(wire).read_next_batch()
actual = back.column('rank_features_13d').values.to_numpy(zero_copy_only=False).reshape(64,13)
if not np.array_equal(actual.view('<u4'), values.view('<u4')) or not np.array_equal(back.column('feature_mask_u16').to_numpy(), masks):
    raise ValueError('ARROW_PARITY')
padded = torch.zeros((64,16), dtype=torch.float32, device='cpu')
padded[:, :13] = torch.from_numpy(actual.copy())
if bool(padded[:, 13:].any()) or not torch.equal(padded[:, :13], torch.from_numpy(values)):
    raise ValueError('ATEN_PARITY')
(root / 'wave35-triage-features-v1.arrow').write_bytes(wire)
report = {'schema': 'atlas.wave35.triage-features.v1', 'taskKey': obs['taskKey'], 'querySha256': obs['querySha256'],
    'queryVectorSha256': obs['queryVectorSha256'], 'queryModelRevision': obs['queryModelRevision'],
    'documentModelRevision': obs['documentModelRevision'], 'observationSha256': sha(obs_raw),
    'ordinalChecksum': cohort['ordinalChecksum'], 'featureNames': projection['featureNames'],
    'featureSchemaSha256': projection['featureSchemaSha256'], 'featureAvailableCounts': available.sum(axis=0).tolist(),
    'maskHistogram': {f'0x{int(m):04x}': int((masks == m).sum()) for m in np.unique(masks)},
    'availableCells': int(available.sum()), 'totalCells': 64*13, 'arrowSha256': sha(wire),
    'arrowAndCpuExact': True, 'qualification': 'CPU_QUERY_TRT_DOCUMENT_DIAGNOSTIC',
    'canonicalAuthority': False, 'productionAdmission': False, 'trainingEligible': False}
(root / 'wave35-triage-features-v1.json').write_text(json.dumps(report, indent=2) + '\n', encoding='utf8')
print(json.dumps({'rows': 64, 'available': report['availableCells'], 'masks': report['maskHistogram'], 'arrowSha256': sha(wire)}))
