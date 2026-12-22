"""CPU-only Arrow/ATen replay of the source-bound Wave 35 diagnostic."""
import hashlib
import json
from pathlib import Path

import numpy as np
import pyarrow as pa
import pyarrow.ipc as ipc
import torch

from atlas_graph_runtime.tree_node_ppr_hmm_multihead_ranker_v1 import atlas_rank_feature_schema_sha256_v1
from atlas_graph_runtime.packed_feature_block_v1 import pack_bits_lsb0_v1, unpack_bit_lsb0_v1

root = Path(".tmp/review")
raw = (root / "wave35-eg2-query-diagnostic-v1.json").read_bytes()
report = json.loads(raw)
p = report["projection"]
values = np.asarray(p["values"], dtype="<f4")
available = np.asarray(p["availability"], dtype=bool)
assert values.shape == available.shape == (64, 13)
assert np.isfinite(values).all()
masks = np.asarray([sum(int(b) << i for i, b in enumerate(row)) for row in available], dtype="<u2")
assert all(int(m) < (1 << 13) for m in masks)
schema = pa.schema([
    ("ordinal", pa.int64()), ("canonical_id", pa.string()),
    ("source_revision", pa.string()), ("workspace_revision", pa.string()),
    ("feature_mask_u16", pa.uint16()), ("rank_features_13d", pa.list_(pa.float32(), 13)),
], metadata={b"atlas.rank_schema_sha256": atlas_rank_feature_schema_sha256_v1().encode(),
             b"atlas.endianness": b"LITTLE_ENDIAN", b"atlas.bit_order": b"LSB0",
             b"atlas.canonical_authority": b"false"})
ids = p["identities"]
batch = pa.RecordBatch.from_arrays([
    pa.array(range(64), type=pa.int64()), pa.array([r["canonicalId"] for r in ids]),
    pa.array([r["sourceRevision"] for r in ids]), pa.array([r["workspaceRevision"] for r in ids]),
    pa.array(masks, type=pa.uint16()),
    pa.FixedSizeListArray.from_arrays(pa.array(values.reshape(-1), type=pa.float32()), 13),
], schema=schema)
sink = pa.BufferOutputStream()
with ipc.new_stream(sink, schema) as writer:
    writer.write_batch(batch)
data = sink.getvalue().to_pybytes()
(root / "wave35-query-features-v1.arrow").write_bytes(data)
back = ipc.open_stream(data).read_next_batch()
read_values = back.column("rank_features_13d").values.to_numpy(zero_copy_only=False).reshape(64, 13)
read_masks = back.column("feature_mask_u16").to_numpy(zero_copy_only=False)
assert np.array_equal(values.view("<u4"), read_values.view("<u4"))
assert np.array_equal(masks, read_masks)
bits = [bool(int(masks[i]) & (1 << j)) for i in range(64) for j in range(13)]
packed = pack_bits_lsb0_v1(bits)
assert all(unpack_bit_lsb0_v1(packed, i, len(bits)) == b for i, b in enumerate(bits))
tensor = torch.from_numpy(read_values.copy())
padded = torch.zeros((64, 16), dtype=torch.float32, device="cpu")
padded[:, :13] = tensor
assert torch.equal(padded[:, :13], tensor) and not bool(padded[:, 13:].any())
out = {"schema": "atlas.wave35.query-arrow-cpu.v1", "inputSha256": hashlib.sha256(raw).hexdigest(),
       "ipcSha256": hashlib.sha256(data).hexdigest(), "ipcBytes": len(data),
       "rows": 64, "availableCells": int(available.sum()), "totalCells": 832,
       "maskHex": sorted({f"0x{int(m):04x}" for m in masks}), "packedAvailabilitySha256": hashlib.sha256(packed).hexdigest(),
       "bitRoundtrip": True, "cpuTensorExact": True, "paddingZero": True,
       "qualification": report["qualification"], "productionAdmission": False}
(root / "wave35-query-arrow-cpu-v1.json").write_text(json.dumps(out, indent=2) + "\n", encoding="utf-8")
print(json.dumps(out))
