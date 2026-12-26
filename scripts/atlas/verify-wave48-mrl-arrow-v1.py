import hashlib
import json
from pathlib import Path
import numpy as np
import pyarrow.ipc as ipc
sys_path_dir = str(__import__("pathlib").Path(__file__).resolve().parent)
__import__("sys").path.insert(0, sys_path_dir)
from wave48_run_names import run_name  # noqa: E402

BASE=Path(__file__).resolve().parents[2]/'.tmp/review'
read=lambda p:(BASE/p).read_bytes()
sha=lambda b:hashlib.sha256(b).hexdigest()
raw=read(run_name('wave48-mrl-feature-diagnostic-v1.json'))
rows=json.loads(raw)['observations']
receipt=json.loads(read(run_name('wave48-mrl-arrow-replay-v1.json')))
wire=read(run_name('wave48-mrl-features-v1.arrow'))
batch=ipc.open_stream(wire).read_next_batch()
if receipt['mrlSha256']!=sha(raw) or receipt['arrowSha256']!=sha(wire) or batch.num_rows!=64 or len(rows)!=64:
    raise ValueError('WIRE_BINDING')
values=batch.column('rank_features_13d').values.to_numpy(zero_copy_only=False).reshape(64,13)
masks=batch.column('feature_mask_u16').to_numpy()
for i,r in enumerate(rows):
    if (batch.column('candidate_id')[i].as_py()!=r['candidateId'] or
        batch.column('query_sha256')[i].as_py()!=r['querySha256'] or
        batch.column('source_revision')[i].as_py()!=r['sourceRevision'] or int(masks[i])!=r['maskU16'] or
        not np.array_equal(values[i].view('<u4'),np.asarray(r['values'],dtype='<f4').view('<u4'))):
        raise ValueError('ROW_WIRE_MISMATCH')
if sum(int(m).bit_count() for m in masks)!=receipt['availableCells']:
    raise ValueError('COUNT')
print(json.dumps({'verifiedRows':len(rows),'availableCells':receipt['availableCells'],'workspaceAdmitted':False}))
