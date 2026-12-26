"""Replay extended frozen diagnostic features through Arrow and ATen on CPU."""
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
raw = (BASE / run_name('wave48-parser-ppr-diagnostic-v2.json')).read_bytes()
report = json.loads(raw)
base = json.loads((BASE / 'wave48-frozen-feature-diagnostic-v4.json').read_bytes())
if report['inputSha256'] != sha((BASE / run_name('wave48-obo-feature-diagnostic-v1.json')).read_bytes()):
    raise ValueError('INPUT_BINDING')
rows = report['observations']
if len(rows) != 64 or any(any(r[k] != b[k] for k in ('candidateId', 'querySha256', 'sourceRevision', 'ordinalEpoch'))
                          for r, b in zip(rows, base['rows'], strict=True)):
    raise ValueError('ROW_BINDING')
values = np.asarray([r['values'] for r in rows], dtype='<f4')
masks = np.asarray([r['maskU16'] for r in rows], dtype='<u2')
if values.shape != (64, 13) or not np.isfinite(values).all() or np.any(masks & 0xe000):
    raise ValueError('ABI')
schema = pa.schema([('candidate_id', pa.string()), ('query_sha256', pa.string()), ('source_revision', pa.string()),
                    ('feature_mask_u16', pa.uint16()), ('rank_features_13d', pa.list_(pa.float32(), 13))],
                   metadata={b'atlas.rank_schema_sha256': base['featureSchemaSha256'].encode(), b'atlas.bit_order': b'LSB0',
                             b'atlas.endianness': b'LITTLE_ENDIAN', b'atlas.ordinal_epoch': base['ordinalEpoch'].encode(),
                             b'atlas.workspace_authority': b'UNPROVEN', b'atlas.diagnostic_sha256': sha(raw).encode()})
batch = pa.RecordBatch.from_arrays([pa.array([r['candidateId'] for r in rows]), pa.array([r['querySha256'] for r in rows]),
    pa.array([r['sourceRevision'] for r in rows]), pa.array(masks, type=pa.uint16()),
    pa.FixedSizeListArray.from_arrays(pa.array(values.reshape(-1)), 13)], schema=schema)
sink = pa.BufferOutputStream()
with ipc.new_stream(sink, schema) as writer:
    writer.write_batch(batch)
wire = sink.getvalue().to_pybytes()
back = ipc.open_stream(wire).read_next_batch()
actual = back.column('rank_features_13d').values.to_numpy(zero_copy_only=False).reshape(64, 13)
if not np.array_equal(actual.view('<u4'), values.view('<u4')) or not np.array_equal(back.column('feature_mask_u16').to_numpy(), masks):
    raise ValueError('ARROW_PARITY')
padded = torch.zeros((64, 16), dtype=torch.float32, device='cpu')
padded[:, :13] = torch.from_numpy(actual.copy())
if bool(padded[:, 13:].any()) or not torch.equal(padded[:, :13], torch.from_numpy(values)):
    raise ValueError('ATEN_PARITY')
result = {'schema': 'atlas.wave48.extended-arrow-replay.v1', 'inputSha256': sha(raw), 'arrowSha256': sha(wire),
          'rows': 64, 'availableCells': sum(int(m).bit_count() for m in masks),
          'maskHistogram': {f'0x{int(m):04x}': int((masks == m).sum()) for m in np.unique(masks)},
          'arrowCpuBitExact': True, 'canonicalAuthority': False, 'productionAdmission': False, 'trainingEligible': False}
with (BASE / run_name('wave48-extended-arrow-v1.arrow')).open('xb') as f:
    f.write(wire)
with (BASE / run_name('wave48-extended-arrow-replay-v1.json')).open('x', encoding='utf8') as f:
    json.dump(result, f, indent=2); f.write('\n')
print(json.dumps(result))
