import hashlib
import json
from pathlib import Path
from atlas_graph_runtime.duckdb_bytea_rpc_packet_v1 import decode_rpc_packet_v1
from atlas_graph_runtime.packed_feature_block_v1 import decode_packed_feature_block_v1, unpack_bit_lsb0_v1

root = Path(".tmp/atlas/wave35-arpc-v1")
rows = json.loads((root / "input.json").read_text(encoding="utf-8"))
assert len(rows) == 64
digests = []
for r in rows:
    ordinal = r["ordinal"]
    packet = (root / f"{ordinal}.arpc").read_bytes()
    data = decode_rpc_packet_v1(packet, max_body_bytes=65536)
    assert data["candidateOrdinal"] == ordinal
    for key, field in [("chunkId","canonicalId"),("sourceRef","sourceRef"),
                       ("sourceRevision","sourceRevision"),("workspaceRevision","workspaceRevision"),
                       ("chunkSha256","contentSha256")]:
        assert data[key] == r[field], (ordinal, key)
    block = decode_packed_feature_block_v1((root / f"{ordinal}.pfb").read_bytes(), expected_feature_map_rev=1)
    assert all(unpack_bit_lsb0_v1(block.mask_bytes, i, 13) == ((r["mask"] >> i) & 1) for i in range(13))
    digests.append(hashlib.sha256(packet).hexdigest())
out = {"schema":"atlas.wave35.arpc-readback.v1", "rows":len(rows), "packetDigests":digests,
       "identityAndMaskVerified":True, "canonicalAuthority":False, "productionAdmission":False}
(root / "readback.json").write_text(json.dumps(out,indent=2)+"\n",encoding="utf-8")
print("Verified Go ARPC and PFB1",len(rows))
