"""Check diagnostic feature observations through Arrow and CPU ATen without granting authority."""
import hashlib
import json
from pathlib import Path
import sys
import numpy as np
import pyarrow as pa
import pyarrow.ipc as ipc
import torch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'python'))
sys.path.insert(0, str(ROOT))
from atlas_graph_runtime.tree_node_ppr_hmm_multihead_ranker_v1 import (
    ATLAS_RANK_FEATURE_NAMES_V1, atlas_rank_feature_schema_sha256_v1,
)

def sha(data):
    return hashlib.sha256(data).hexdigest()

base = ROOT / '.tmp/review'
read = lambda name: (base / name).read_bytes()
raw = read('wave48-frozen-feature-diagnostic-v4.json')
obs = json.loads(raw)
corpus = read('wave48-frozen-enriched-v4.ndjson')
queries = read('wave48-evaluation-cohorts-v4-queries.ndjson')
dense = json.loads(read('wave48-frozen-eg2-diagnostic-v2.json'))
if (sha(corpus) != obs['corpusSha256'] or sha(queries) != obs['querySha256']
        or obs['featureNames'] != list(ATLAS_RANK_FEATURE_NAMES_V1)
        or obs['featureSchemaSha256'] != atlas_rank_feature_schema_sha256_v1()):
    raise ValueError('INPUT_BINDING')
documents = {r['candidateId']: r for r in map(json.loads, corpus.splitlines())}
questions = {r['ordinal']: r for r in map(json.loads, queries.splitlines())}
rows = obs['rows']
if len(rows) != 64:
    raise ValueError('ROW_COUNT')
values = np.asarray([r['values'] for r in rows], dtype='<f4')
masks = np.asarray([r['maskU16'] for r in rows], dtype='<u2')
if values.shape != (64, 13) or not np.isfinite(values).all() or (masks & 0xe000).any():
    raise ValueError('FEATURE_LAYOUT')
for r, mask in zip(rows, masks, strict=True):
    doc, query = documents[r['candidateId']], questions[r['queryOrdinal']]
    if (doc['sourceRevision'] != r['sourceRevision']
            or doc['ordinal'] != r['candidateOrdinal'] or doc['contentSha256'] != r['contentSha256']
            or not all(len(r[k]) == 64 for k in ('queryVectorSha256','documentVectorSha256'))
            or sha(query['query'].encode()) != r['querySha256']
            or r['ordinalEpoch'] != obs.get('ordinalEpoch', dense['ordinalEpoch'])
            or r['available'] != [name for i, name in enumerate(ATLAS_RANK_FEATURE_NAMES_V1) if int(mask) & (1 << i)]):
        raise ValueError('ROW_BINDING')
available = (masks[:, None] & (1 << np.arange(13))) != 0
if (values[~available] != 0).any():
    raise ValueError('MISSING_WIRE_PLACEHOLDER')
schema = pa.schema([
    ('candidate_id', pa.string()), ('query_sha256', pa.string()), ('source_revision', pa.string()),
    ('feature_mask_u16', pa.uint16()), ('rank_features_13d', pa.list_(pa.float32(), 13)),
], metadata={
    b'atlas.rank_schema_sha256': obs['featureSchemaSha256'].encode(),
    b'atlas.bit_order': b'LSB0', b'atlas.endianness': b'LITTLE_ENDIAN',
    b'atlas.ordinal_epoch': dense['ordinalEpoch'].encode(),
    b'atlas.model_manifest': dense['modelManifest'].encode(),
    b'atlas.workspace_authority': b'UNPROVEN',
})
batch = pa.RecordBatch.from_arrays([
    pa.array([r['candidateId'] for r in rows]), pa.array([r['querySha256'] for r in rows]),
    pa.array([r['sourceRevision'] for r in rows]), pa.array(masks, type=pa.uint16()),
    pa.FixedSizeListArray.from_arrays(pa.array(values.reshape(-1)), 13),
], schema=schema)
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
wire_path = base / 'wave48-frozen-query-features-v2.arrow'
with wire_path.open('xb') as out:
    out.write(wire)
report = {'schema':'atlas.frozen-query-feature-wire.v1', 'observationSha256':sha(raw),
          'arrowSha256':sha(wire), 'rows':64, 'availableCells':int(available.sum()),
          'maskHistogram':{f'0x{int(m):04x}':int((masks == m).sum()) for m in np.unique(masks)},
          'arrowCpuBitExact':True, 'workspaceAuthority':'UNPROVEN', 'canonicalAuthority':False,
          'productionAdmission':False, 'trainingEligible':False}
with (base / 'wave48-frozen-query-feature-wire-v2.json').open('x', encoding='utf8') as out:
    json.dump(report, out, indent=2)
print(json.dumps(report))
