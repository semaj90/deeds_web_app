"""Exercise existing PFB1 and ARPC codecs on the diagnostic feature sample."""
import hashlib
import json
from pathlib import Path
import sys

root = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(root))
sys.path.insert(0, str(root / 'python'))
from atlas_graph_runtime.packed_feature_block_v1 import (
    encode_packed_feature_block_v1, decode_packed_feature_block_v1, pack_bits_lsb0_v1,
)
from atlas_graph_runtime.duckdb_bytea_rpc_packet_v1 import encode_rpc_packet_v1, decode_rpc_packet_v1

sha = lambda b: hashlib.sha256(b).hexdigest()
base = root / '.tmp/review'
raw = (base / 'wave48-frozen-feature-diagnostic-v4.json').read_bytes()
obs = json.loads(raw)
rows = obs['rows']
bits = [bool(r['maskU16'] & (1 << i)) for r in rows for i in range(13)]
# PFB1 carries presence only here. No implicit FP32-to-nibble quantization.
packed = encode_packed_feature_block_v1(feature_map_rev=1, candidate_count=len(rows),
    feature_count=13, bits=bits, nibbles=[])
decoded = decode_packed_feature_block_v1(packed, expected_feature_map_rev=1)
if decoded.mask_bytes != pack_bits_lsb0_v1(bits) or decoded.nibble_count != 0:
    raise ValueError('PFB1_PARITY')
payload = {'schema':'atlas.frozen-feature-wire-diagnostic.v1','observation_sha256':sha(raw),
    'ordinal_epoch':obs['ordinalEpoch'],'feature_schema_sha256':obs['featureSchemaSha256'],
    'pfb1_sha256':sha(packed),'rows':[{'candidate_id':r['candidateId'],
        'query_sha256':r['querySha256'],'mask_u16':r['maskU16']} for r in rows],
    'canonical_authority':False}
checks = {}
for codec in ('none','zlib'):
    wire = encode_rpc_packet_v1(payload, compression=codec, require_msgpack=True)
    if decode_rpc_packet_v1(wire) != payload:
        raise ValueError('ARPC_PARITY')
    corrupted = bytearray(wire)
    corrupted[-1] ^= 1
    try:
        decode_rpc_packet_v1(bytes(corrupted))
    except ValueError:
        pass
    else:
        raise ValueError('ARPC_TAMPER_ACCEPTED')
    with (base / ('wave48-frozen-arpc-' + codec + '-v1.bin')).open('xb') as out:
        out.write(wire)
    checks[codec] = {'sha256':sha(wire),'bytes':len(wire),'tamperRejected':True}
with (base / 'wave48-frozen-pfb1-v1.bin').open('xb') as out:
    out.write(packed)
report = {'schema':'atlas.frozen-binary-diagnostic.v1','observationSha256':sha(raw),
    'pfb1Sha256':sha(packed),'pfb1Bytes':len(packed),'arpc':checks,'cpuCodecParity':True,
    'nativeSimdParity':'NOT_TESTED','canonicalAuthority':False,'productionAdmission':False}
with (base / 'wave48-frozen-binary-diagnostic-v1.json').open('x',encoding='utf8') as out:
    json.dump(report,out,indent=2)
print(json.dumps(report))
