"""Export the verified diagnostic features to the existing 13D Arrow layout on CPU."""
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

BASE=Path(__file__).resolve().parents[2]/'.tmp/review'
read=lambda p:(BASE/p).read_bytes()
sha=lambda b:hashlib.sha256(b).hexdigest()
prior_raw=read(run_name('wave48-parser-depth-features-v1.json'))
mrl_raw=read(run_name('wave48-mrl-feature-diagnostic-v1.json'))
prior,mrl=json.loads(prior_raw),json.loads(mrl_raw)
proof=json.loads(read(run_name('wave48-mrl-numeric-readback-v1.json')))
base=json.loads(read('wave48-frozen-feature-diagnostic-v4.json'))
if mrl['inputSha256']!=sha(prior_raw) or proof['reportSha256']!=sha(mrl_raw) or proof['verifiedScores']!=192 or proof['maxAbsoluteError']>1e-6:
    raise ValueError('NUMERIC_PROOF')
rows=mrl['observations']
if len(rows)!=64 or any(any(a[k]!=b[k] for k in ('candidateId','querySha256','sourceRevision','ordinalEpoch'))
                        for a,b in zip(prior['rowsDiagnostic'],rows,strict=True)):
    raise ValueError('ROW_BINDING')
values=np.asarray([r['values'] for r in rows],dtype='<f4')
masks=np.asarray([r['maskU16'] for r in rows],dtype='<u2')
if values.shape!=(64,13) or not np.isfinite(values).all() or (masks & 0xe000).any():
    raise ValueError('LAYOUT')
schema=pa.schema([('candidate_id',pa.string()),('query_sha256',pa.string()),('source_revision',pa.string()),
    ('feature_mask_u16',pa.uint16()),('rank_features_13d',pa.list_(pa.float32(),13))],metadata={
    b'atlas.rank_schema_sha256':base['featureSchemaSha256'].encode(),b'atlas.bit_order':b'LSB0',
    b'atlas.endianness':b'LITTLE_ENDIAN',b'atlas.ordinal_epoch':base['ordinalEpoch'].encode(),
    b'atlas.model_manifest':mrl['modelManifest'].encode(),b'atlas.workspace_authority':b'UNPROVEN',
    b'atlas.mrl_receipt_sha256':sha(mrl_raw).encode()})
batch=pa.RecordBatch.from_arrays([pa.array([r['candidateId'] for r in rows]),pa.array([r['querySha256'] for r in rows]),
    pa.array([r['sourceRevision'] for r in rows]),pa.array(masks,type=pa.uint16()),
    pa.FixedSizeListArray.from_arrays(pa.array(values.reshape(-1)),13)],schema=schema)
sink=pa.BufferOutputStream()
with ipc.new_stream(sink,schema) as writer: writer.write_batch(batch)
wire=sink.getvalue().to_pybytes()
back=ipc.open_stream(wire).read_next_batch()
actual=back.column('rank_features_13d').values.to_numpy(zero_copy_only=False).reshape(64,13)
if not np.array_equal(actual.view('<u4'),values.view('<u4')) or not np.array_equal(back.column('feature_mask_u16').to_numpy(),masks):
    raise ValueError('ARROW')
padded=torch.zeros((64,16),dtype=torch.float32,device='cpu'); padded[:,:13]=torch.from_numpy(actual.copy())
if bool(padded[:,13:].any()) or not torch.equal(padded[:,:13],torch.from_numpy(values)):
    raise ValueError('ATEN')
receipt={'schema':'atlas.wave48.mrl-arrow-replay.v1','mrlSha256':sha(mrl_raw),'arrowSha256':sha(wire),
    'rows':64,'availableCells':sum(int(m).bit_count() for m in masks),'totalCells':832,
    'maskHistogram':{f'0x{int(m):04x}':int((masks==m).sum()) for m in np.unique(masks)},
    'arrowCpuBitExact':True,'workspaceAdmission':False,'productionAdmission':False,'trainingEligible':False}
with (BASE/run_name('wave48-mrl-features-v1.arrow')).open('xb') as f: f.write(wire)
with (BASE/run_name('wave48-mrl-arrow-replay-v1.json')).open('x',encoding='utf8') as f:
    json.dump(receipt,f,indent=2);f.write('\n')
print(json.dumps(receipt))
