"""CPU diagnostic projection; never promote mismatched EG2 or workspace identities."""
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
def sha(b):
    return hashlib.sha256(b).hexdigest()
def read(name):
    raw = (root / name).read_bytes()
    return raw, json.loads(raw)

raw, obs = read('wave35-rebind-query-observations-v2.json')
review_raw, review = read('wave35-packet-rebind-review-v1.json')
_, board = read('wave35-current-program-v2.json')
task = next(t for t in board['tasks'] if t['taskKey'] == obs['taskKey'])
if sha(review_raw) != obs['reviewSha256'] or sha(task['text'].encode()) != obs['querySha256']:
    raise ValueError('QUERY_BINDING')
expected = [(m['canonicalChunkId'], r['sourceRef'], r['sourceRevision'], r['target']['workspaceRevision'])
            for r in review['reviews'] for m in r['members']]
if len(expected) != 33 or len(obs['observations']) != 33 or len({e[0] for e in expected}) != 33:
    raise ValueError('SCOPE')
rows = []
for (cid, ref, rev, ws), o in zip(expected, obs['observations'], strict=True):
    path = (Path.cwd() / ref).resolve()
    if not path.is_relative_to(Path.cwd().resolve()):
        raise ValueError('PATH')
    source = path.read_bytes()
    if (o['candidateId'], o['sourceRef'], o['sourceRevision'], o['targetWorkspaceRevision']) != (cid, ref, rev, ws):
        raise ValueError('ORDINAL_BINDING')
    start, end = o['startByte'], o['endByte']
    if not 0 <= start < end <= len(source) or 'sha256:' + sha(source) != rev:
        raise ValueError('SOURCE_BINDING')
    content = source[start:end]
    if sha(content) != o['contentSha256']:
        raise ValueError('CONTENT_BINDING')
    rows.append(dict(canonicalId=cid, sourceRef=ref, sourceRevision=rev, workspaceRevision=ws,
                     text=content.decode('utf-8'), sourceSpanBytes=len(content), bm25CsrScore=o['bm25']))
same_raw, same = read('wave35-rebind-same-model-v1.json')
ast_raw, ast = read('wave35-rebind-ast-v2.json')
if ast['inputSha256'] != sha(raw) or len(ast['results']) != len(rows):
    raise ValueError('AST_INPUT_BINDING')
if (same['observationSha256'] != sha(raw) or same['querySha256'] != obs['querySha256']
        or same['queryModelRevision'] != same['documentModelRevision']
        or same['queryModelRevision'] != obs['queryModelRevision'] or len(same['results']) != len(rows)):
    raise ValueError('SAME_MODEL_BINDING')
for row, v, a in zip(rows, same['results'], ast['results'], strict=True):
    if (row['canonicalId'], row['sourceRevision'], row['workspaceRevision']) != (
            v['candidateId'], v['sourceRevision'], v['workspaceRevision']):
        raise ValueError('SAME_MODEL_ORDINAL')
    if (a['candidateId'] != row['canonicalId'] or
            any(a[k] != row[k] for k in ('sourceRef', 'sourceRevision', 'workspaceRevision'))):
        raise ValueError('AST_ORDINAL')
    if a['graphObservation'] is not None:
        row['treeDiagnostic'] = a['graphObservation']
    row['eg2Diagnostic'] = dict(canonicalId=row['canonicalId'], sourceRevision=row['sourceRevision'],
        workspaceRevision=row['workspaceRevision'], contentSha256=sha(row['text'].encode()),
        inputSha256=v['inputSha256'], querySha256=same['querySha256'], qualification='DIAGNOSTIC_ONLY',
        pin=dict(modelId='onnx-community/embeddinggemma2-q8',
                 artifactManifestSha256='ddb234314f18df88f8997f1d252e2b673c14a9ced053b601af23319ea49ee996',
                 tokenizerSha256='4d777ef5bdc1aa36227abdfb77c3e49e7b9c892d16e1b6bda41c393504828be4'),
        cosines=v['cosines'])
p = project_qualified_lexical_rows_v1(rows, task['text'])
values = np.asarray(p['values'], dtype='<f4')
available = np.asarray(p['availability'], dtype=bool)
if values.shape != (33, 13) or available.shape != values.shape or not np.isfinite(values).all():
    raise ValueError('FEATURE_SHAPE')
masks = np.asarray([sum(int(b) << i for i, b in enumerate(row)) for row in available], dtype='<u2')
bits = available.reshape(-1).tolist()
packed = pack_bits_lsb0_v1(bits)
if any(unpack_bit_lsb0_v1(packed, i, len(bits)) != b for i, b in enumerate(bits)):
    raise ValueError('BITMAP_PARITY')
ordinal = sha(json.dumps(expected, separators=(',', ':'), ensure_ascii=False).encode())
schema = pa.schema([('ordinal', pa.int64()), ('canonical_id', pa.string()), ('source_revision', pa.string()),
    ('workspace_revision', pa.string()), ('feature_mask_u16', pa.uint16()),
    ('rank_features_13d', pa.list_(pa.float32(), 13))], metadata={
    b'atlas.rank_schema_sha256': p['featureSchemaSha256'].encode(), b'atlas.endianness': b'LITTLE_ENDIAN',
    b'atlas.bit_order': b'LSB0', b'atlas.query_sha256': obs['querySha256'].encode(),
    b'atlas.ordinal_checksum': ordinal.encode()})
batch = pa.RecordBatch.from_arrays([pa.array(range(33)), pa.array([r[0] for r in expected]),
    pa.array([r[2] for r in expected]), pa.array([r[3] for r in expected]), pa.array(masks, type=pa.uint16()),
    pa.FixedSizeListArray.from_arrays(pa.array(values.reshape(-1)), 13)], schema=schema)
sink = pa.BufferOutputStream()
with ipc.new_stream(sink, schema) as writer:
    writer.write_batch(batch)
wire = sink.getvalue().to_pybytes()
back = ipc.open_stream(wire).read_next_batch()
actual = back.column('rank_features_13d').values.to_numpy(zero_copy_only=False).reshape(33, 13)
if not np.array_equal(actual.view('<u4'), values.view('<u4')) or not np.array_equal(back.column('feature_mask_u16').to_numpy(), masks):
    raise ValueError('ARROW_PARITY')
padded = torch.zeros((33, 16), dtype=torch.float32, device='cpu')
padded[:, :13] = torch.from_numpy(actual.copy())
if bool(padded[:, 13:].any()) or not torch.equal(padded[:, :13], torch.from_numpy(values)):
    raise ValueError('ATEN_PARITY')
report = dict(schema='atlas.wave35.rebind-features.v3', rows=33, querySha256=obs['querySha256'],
    observationSha256=sha(raw), ordinalChecksum=ordinal, featureSchemaSha256=p['featureSchemaSha256'],
    featureNames=p['featureNames'], availableCounts=available.sum(axis=0).tolist(),
    masks=[f'0x{int(m):04x}' for m in masks], arrowSha256=sha(wire), arrowBytes=len(wire),
    arrowParity=True, atenCpuParity=True, workspaceAdmission=False, productionAdmission=False,
    writesPerformed=False, sameModelSha256=sha(same_raw), astSha256=sha(ast_raw), qualification='CPU_SAME_MODEL_DIAGNOSTIC_ONLY',
    excluded=['CANONICAL_TRT_COMPATIBILITY_UNPROVEN', 'GRAPH_ADMISSION_UNPROVEN'])
for name, data in [('wave35-rebind-features-v3.arrow', wire),
                   ('wave35-rebind-features-v3.json', (json.dumps(report, indent=2) + '\n').encode())]:
    with (root / name).open('xb') as f:
        f.write(data)
print(json.dumps({k: report[k] for k in ('rows', 'availableCounts', 'arrowParity', 'atenCpuParity')}))
