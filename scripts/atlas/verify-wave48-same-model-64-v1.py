"""Independent readback of the Wave 48 Arrow diagnostic and bit masks."""
import hashlib
import json
import os
from pathlib import Path
os.environ['CUDA_VISIBLE_DEVICES'] = ''
import numpy as np
import pyarrow.ipc as ipc

root = Path(__file__).resolve().parents[2] / '.tmp/review'
sha = lambda b: hashlib.sha256(b).hexdigest()
read = lambda n: (root/n).read_bytes()
receipt = json.loads(read('wave48-same-model-features-v1.json'))
observations = read('wave48-same-model-64-v1.json')
obs = json.loads(observations)
wire = read('wave48-same-model-64.arrow')
source = json.loads(read('wave35-query-feature-proposal-v2-source-bound.json'))
if (sha(observations) != receipt['observationSha256'] or sha(wire) != receipt['arrowSha256']
    or obs['modelRevision'] != receipt['modelRevision'] or obs['queryVectorSha256'] != receipt['queryVectorSha256']):
    raise ValueError('RECEIPT_BINDING')
table = ipc.open_stream(wire).read_all()
metadata = table.schema.metadata
if (metadata[b'atlas.endianness'] != b'LITTLE_ENDIAN' or metadata[b'atlas.bit_order'] != b'LSB0'
    or metadata[b'atlas.ordinal_checksum'].decode() != receipt['ordinalChecksum']):
    raise ValueError('WIRE_METADATA')
data = table.to_pydict()
if len(data['canonical_id']) != 64 or len(set(data['canonical_id'])) != 64:
    raise ValueError('IDENTITY_COUNT')
for i, (cid, mask, values) in enumerate(zip(data['canonical_id'],data['feature_mask_u16'],data['rank_features_13d'])):
    original = source['rows'][i]
    if (data['ordinal'][i] != i or cid != original['canonicalId'] or mask & ~0x1fff
        or len(values) != 13 or not np.isfinite(values).all()):
        raise ValueError('ROW_INVALID')
    # A valid numerical zero is permitted when its bit is set.
    if mask != original['featureMaskU16']:
        raise ValueError('MASK_DRIFT')
report = {'schema':'atlas.wave48.same-model-readback.v1','rows':64,'arrowSha256':sha(wire),
    'featureMasksVerified':64,'modelRevision':receipt['modelRevision'],
    'canonicalAuthority':False,'productionAdmission':False,'trainingEligible':False}
with (root/'wave48-same-model-readback-v1.json').open('x',encoding='utf8') as f: json.dump(report,f,indent=2)
print(json.dumps(report))
