"""Merge verified parser observations into a diagnostic 13D Arrow/CPU replay."""
import hashlib
import json
from pathlib import Path
import numpy as np
import pyarrow as pa
import pyarrow.ipc as ipc
import torch
sys_path_dir = str(__import__("pathlib").Path(__file__).resolve().parent)
__import__("sys").path.insert(0, sys_path_dir)
from wave48_run_names import run_name  # noqa: E402

BASE = Path(__file__).resolve().parents[2] / '.tmp/review'
sha = lambda b: hashlib.sha256(b).hexdigest()
read = lambda p: (BASE / p).read_bytes()
raw = read('wave48-frozen-feature-diagnostic-v4.json')
depth_raw = read(run_name('wave48-parser-depth-diagnostic-v1.json'))
features, depth = json.loads(raw), json.loads(depth_raw)
if depth['featureInputSha256'] != sha(raw) or depth['corpusSha256'] != features['corpusSha256']:
    raise ValueError('INPUT_BINDING')
if features['featureNames'][11] != 'ast_depth_norm' or len(depth['observations']) != len(features['rows']):
    raise ValueError('ABI')
rows = []
for row, obs in zip(features['rows'], depth['observations'], strict=True):
    if any(row[k] != obs[k] for k in ('candidateId','sourceRevision','querySha256','ordinalEpoch')) or row['maskU16'] != obs['previousMaskU16']:
        raise ValueError('ROW_BINDING')
    values, mask = list(row['values']), row['maskU16']
    if obs['observation']:
        if mask & (1 << 11):
            raise ValueError('DEPTH_ALREADY_PRESENT')
        values[11] = obs['observation']['value']
        mask |= 1 << 11
    if mask != obs['proposedMaskU16'] or mask & 0xe000:
        raise ValueError('MASK')
    rows.append({**row, 'values': values, 'maskU16': mask,
                 'available': [n for i,n in enumerate(features['featureNames']) if mask & (1 << i)]})
values = np.asarray([r['values'] for r in rows], dtype='<f4')
masks = np.asarray([r['maskU16'] for r in rows], dtype='<u2')
if values.shape != (64,13) or not np.isfinite(values).all():
    raise ValueError('VALUES')
schema = pa.schema([('candidate_id',pa.string()),('query_sha256',pa.string()),('source_revision',pa.string()),
    ('feature_mask_u16',pa.uint16()),('rank_features_13d',pa.list_(pa.float32(),13))], metadata={
    b'atlas.rank_schema_sha256':features['featureSchemaSha256'].encode(), b'atlas.bit_order':b'LSB0',
    b'atlas.endianness':b'LITTLE_ENDIAN', b'atlas.ordinal_epoch':features['ordinalEpoch'].encode(),
    b'atlas.workspace_authority':b'UNPROVEN', b'atlas.depth_receipt_sha256':sha(depth_raw).encode()})
batch = pa.RecordBatch.from_arrays([pa.array([r['candidateId'] for r in rows]),pa.array([r['querySha256'] for r in rows]),
    pa.array([r['sourceRevision'] for r in rows]),pa.array(masks,type=pa.uint16()),
    pa.FixedSizeListArray.from_arrays(pa.array(values.reshape(-1)),13)],schema=schema)
sink = pa.BufferOutputStream()
with ipc.new_stream(sink,schema) as writer:
    writer.write_batch(batch)
wire = sink.getvalue().to_pybytes()
back = ipc.open_stream(wire).read_next_batch()
actual = back.column('rank_features_13d').values.to_numpy(zero_copy_only=False).reshape(64,13)
if not np.array_equal(actual.view('<u4'),values.view('<u4')) or not np.array_equal(back.column('feature_mask_u16').to_numpy(),masks):
    raise ValueError('ARROW_PARITY')
padded = torch.zeros((64,16),dtype=torch.float32,device='cpu')
padded[:,:13] = torch.from_numpy(actual.copy())
if bool(padded[:,13:].any()) or not torch.equal(padded[:,:13],torch.from_numpy(values)):
    raise ValueError('ATEN_PARITY')
report = {'schema':'atlas.wave48.parser-depth-feature-replay.v1','featureInputSha256':sha(raw),
          'depthReceiptSha256':sha(depth_raw),'arrowSha256':sha(wire),'rows':64,
          'previousAvailableCells':sum(r['maskU16'].bit_count() for r in features['rows']),
          'proposedAvailableCells':sum(int(m).bit_count() for m in masks), 'totalCells':64*13,
          'maskHistogram':{f'0x{int(m):04x}':int((masks==m).sum()) for m in np.unique(masks)},
          'arrowCpuBitExact':True,'workspaceAdmission':False,'canonicalAuthority':False,
          'productionAdmission':False,'trainingEligible':False,'rowsDiagnostic':rows}
with (BASE/run_name('wave48-parser-depth-features-v1.arrow')).open('xb') as out:
    out.write(wire)
with (BASE/run_name('wave48-parser-depth-features-v1.json')).open('x',encoding='utf8') as out:
    json.dump(report,out,indent=2);out.write('\n')
print(json.dumps({k:v for k,v in report.items() if k!='rowsDiagnostic'}))
