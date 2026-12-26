"""Verify the diagnostic mask delta and wire against the original feature and parser receipts."""
import hashlib
import json
from pathlib import Path
import numpy as np
import pyarrow.ipc as ipc
sys_path_dir = str(__import__("pathlib").Path(__file__).resolve().parent)
__import__("sys").path.insert(0, sys_path_dir)
from wave48_run_names import run_name  # noqa: E402

BASE = Path(__file__).resolve().parents[2] / '.tmp/review'
read = lambda p: (BASE / p).read_bytes()
sha = lambda b: hashlib.sha256(b).hexdigest()
original = read('wave48-frozen-feature-diagnostic-v4.json')
depth_raw = read(run_name('wave48-parser-depth-diagnostic-v1.json'))
report = json.loads(read(run_name('wave48-parser-depth-features-v1.json')))
wire = read(run_name('wave48-parser-depth-features-v1.arrow'))
if (report['featureInputSha256'] != sha(original) or report['depthReceiptSha256'] != sha(depth_raw)
        or report['arrowSha256'] != sha(wire) or report['workspaceAdmission'] is not False
        or report['productionAdmission'] is not False or report['trainingEligible'] is not False):
    raise ValueError('REPORT_BINDING')
old, depth, new = json.loads(original)['rows'], json.loads(depth_raw)['observations'], report['rowsDiagnostic']
batch = ipc.open_stream(wire).read_next_batch()
wire_values = batch.column('rank_features_13d').values.to_numpy(zero_copy_only=False).reshape(64,13)
wire_masks = batch.column('feature_mask_u16').to_numpy()
for i,(a,d,b) in enumerate(zip(old,depth,new,strict=True)):
    if not a['candidateId'] == d['candidateId'] == b['candidateId'] or batch.column('candidate_id')[i].as_py()!=a['candidateId']:
        raise ValueError('IDENTITY')
    expected_mask = a['maskU16'] | (1 << 11) if d['observation'] else a['maskU16']
    expected_values = a['values'].copy()
    if d['observation']:
        expected_values[11] = d['observation']['value']
    if (b['maskU16'] != expected_mask or int(wire_masks[i]) != expected_mask
            or not np.array_equal(wire_values[i].view('<u4'),np.asarray(expected_values,dtype='<f4').view('<u4'))
            or not np.array_equal(np.asarray(b['values'],dtype='<f4'),wire_values[i])):
        raise ValueError('FEATURE_DELTA')
print(json.dumps({'rowsVerified':len(new),'availableCells':sum(int(m).bit_count() for m in wire_masks),
                  'onlyDepthChanged':True,'workspaceAdmitted':False}))
