import json
from pathlib import Path
from atlas_graph_runtime.packed_feature_block_v1 import (
    encode_packed_feature_block_v1, decode_packed_feature_block_v1,
)

root = Path(".tmp/atlas/wave35-arpc-v1")
rows = json.loads((root / "input.json").read_text(encoding="utf-8"))
for row in rows:
    bits = [bool(row["mask"] & (1 << i)) for i in range(13)]
    blob = encode_packed_feature_block_v1(feature_map_rev=1, candidate_count=1,
                                         feature_count=13, bits=bits, nibbles=[])
    decoded = decode_packed_feature_block_v1(blob, expected_feature_map_rev=1)
    assert decoded.candidate_count == 1 and decoded.feature_count == 13
    (root / f'{row["ordinal"]}.pfb').write_bytes(blob)
print("PFB1 diagnostic rows", len(rows))
