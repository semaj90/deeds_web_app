"""CPU-only fixture showing identity-aligned EG2/MRL topology -> Arrow/ARPC buffers.

This example uses synthetic vectors and fixture identities. It is not a PostgreSQL
reader, an admitted source snapshot, a canonical feature-label producer, or a writer.
PostgreSQL/Go own identity and evidence in production; this module demonstrates only
the typed numerical batch Python would return for a caller-owned identity map.

Run from the repository root as a module:
    py -3.13 -m python.atlas_compute.parent_atlas_topology_arrow_fixture_example_v1
"""

from __future__ import annotations

import base64
from hashlib import sha256
import json
from typing import Any

import numpy as np
import pyarrow as pa
import torch
import torch.nn.functional as F

from python.atlas_compute.unsupervised_topology_tang_pipeline_v1 import (
    run_som_4d_topology_pass_v1,
)
from python.atlas_graph_runtime.duckdb_bytea_rpc_packet_v1 import (
    decode_rpc_packet_v1,
    encode_rpc_packet_v1,
)
from python.atlas_graph_runtime.eg2_mrl_latent_sparse_mlp_bridge_v1 import (
    MRL_DIMS_V1,
    pack_vectors_bytea_v1,
    slice_and_normalize_mrl_all_v1,
    unpack_vectors_bytea_v1,
)
from python.atlas_graph_runtime.pg18_arrow_ipc_roundtrip_v1 import (
    build_lsb0_bitmask_bytes_v1,
)
from python.atlas_graph_runtime.step1_ast_obo_nibble_rpc_v1 import (
    pack_nibbles_v1,
    unpack_nibbles_v1,
)


def run_fixture_example_v1(rows: int = 8, seed: int = 41) -> dict[str, Any]:
    if rows < 4:
        raise ValueError("FIXTURE_ROWS_MUST_BE_AT_LEAST_4")

    # Synthetic data only. The database identity map is represented separately below.
    rng = np.random.default_rng(seed)
    vectors_768 = rng.normal(size=(rows, 768)).astype(np.float32)
    mrl = slice_and_normalize_mrl_all_v1(vectors_768)
    topology = run_som_4d_topology_pass_v1(
        mrl[768],
        k=min(4, rows),
        grid_rows=20,
        grid_columns=20,
        som_epochs=2,
        qualities=[0.8 if i % 2 == 0 else None for i in range(rows)],
    )

    # This is an explicit fixture ordinal map, never a substitute for an admitted one.
    source_bytes = [f"fixture source row {i}\n".encode("utf-8") for i in range(rows)]
    source_revisions = ["sha256:" + sha256(value).hexdigest() for value in source_bytes]
    identity_rows = [
        {
            "candidateOrdinal": i,
            "candidateId": f"fixture:candidate:{i}",
            "sourceRef": f"fixture/src/{i}.py",
            "sourceRevision": source_revisions[i],
            "featureLabelRef": f"fixture:feature-label:{i}",
            "featureLabelRevision": "fixture-feature-label-registry-v1",
        }
        for i in range(rows)
    ]
    identity_json = json.dumps(identity_rows, sort_keys=True, separators=(",", ":")).encode("utf-8")
    ordinal_map_sha256 = "sha256:" + sha256(identity_json).hexdigest()
    workspace_revision = "sha256:" + sha256(b"parent-atlas-topology-fixture-workspace-v1").hexdigest()

    # ATen CPU reference: per-row cosine to the batch mean; never an all-pairs matrix.
    x = torch.from_numpy(np.ascontiguousarray(mrl[768])).to(device="cpu", dtype=torch.float32)
    query = F.normalize(x.mean(dim=0, keepdim=True), p=2, dim=1)
    tensor_scores = (F.normalize(x, p=2, dim=1) @ query.T).squeeze(1).numpy()
    if not np.isfinite(tensor_scores).all():
        raise ValueError("ATEN_CPU_SCORE_NONFINITE")

    by_ordinal = {row["ordinal"]: row for row in topology["topology4d"]}
    if set(by_ordinal) != set(range(rows)):
        raise ValueError("TOPOLOGY_ORDINAL_SET_MISMATCH")
    quality_values = [by_ordinal[i]["coord4d"][3] for i in range(rows)]
    quality_present = [i for i, value in enumerate(quality_values) if value is not None]
    quality_mask = build_lsb0_bitmask_bytes_v1(quality_present, rows)

    kmeans_labels = [int(by_ordinal[i]["kmeansCluster"]) for i in range(rows)]
    if any(value > 15 for value in kmeans_labels):
        raise ValueError("KMEANS_LABEL_DOES_NOT_FIT_NIBBLE")
    kmeans_nibbles = pack_nibbles_v1(kmeans_labels)
    if unpack_nibbles_v1(kmeans_nibbles, rows) != kmeans_labels:
        raise ValueError("KMEANS_NIBBLE_ROUNDTRIP_MISMATCH")

    # Separate row identity from packed vector bytes; ordinals and checksum bind order.
    vector_buffers: dict[str, bytes] = {}
    vector_buffer_receipts: dict[str, dict[str, Any]] = {}
    for dim in MRL_DIMS_V1:
        use_fp16 = dim != 768
        blob = pack_vectors_bytea_v1(mrl[dim], use_fp16=use_fp16)
        restored = unpack_vectors_bytea_v1(blob)
        tolerance = 1e-3 if use_fp16 else 0.0
        if not np.allclose(restored, mrl[dim], atol=tolerance, rtol=tolerance):
            raise ValueError(f"MRL_BYTEA_ROUNDTRIP_MISMATCH:{dim}")
        # HEX and Base64 are only explicit text encodings of the same bytea payload.
        if bytes.fromhex(blob.hex()) != blob or base64.b64decode(base64.b64encode(blob)) != blob:
            raise ValueError(f"MRL_BYTEA_TEXT_ENCODING_MISMATCH:{dim}")
        vector_buffers[str(dim)] = blob
        vector_buffer_receipts[str(dim)] = {
            "rows": rows,
            "dimensions": dim,
            "storageDtype": "float32" if not use_fp16 else "float16",
            "sha256": "sha256:" + sha256(blob).hexdigest(),
            "byteLength": len(blob),
        }

    table_columns: dict[str, Any] = {
        "candidate_ordinal": pa.array(range(rows), type=pa.uint32()),
        "candidate_id": pa.array([row["candidateId"] for row in identity_rows], type=pa.string()),
        "source_ref": pa.array([row["sourceRef"] for row in identity_rows], type=pa.string()),
        "source_revision": pa.array(source_revisions, type=pa.string()),
        "workspace_revision": pa.array([workspace_revision] * rows, type=pa.string()),
        "feature_label_ref": pa.array([row["featureLabelRef"] for row in identity_rows], type=pa.string()),
        "feature_label_revision": pa.array([row["featureLabelRevision"] for row in identity_rows], type=pa.string()),
        "kmeans_cluster": pa.array(kmeans_labels, type=pa.uint8()),
        "som_row": pa.array([by_ordinal[i]["somRow"] for i in range(rows)], type=pa.int16()),
        "som_col": pa.array([by_ordinal[i]["somCol"] for i in range(rows)], type=pa.int16()),
        "topology_coord0": pa.array([by_ordinal[i]["coord4d"][0] for i in range(rows)], type=pa.float32()),
        "topology_coord1": pa.array([by_ordinal[i]["coord4d"][1] for i in range(rows)], type=pa.float32()),
        "topology_coord2": pa.array([by_ordinal[i]["coord4d"][2] for i in range(rows)], type=pa.float32()),
        "topology_quality": pa.array(quality_values, type=pa.float32()),
        "topology_quality_present": pa.array([i in set(quality_present) for i in range(rows)], type=pa.bool_()),
        "aten_cosine_to_batch_mean": pa.array(tensor_scores, type=pa.float32()),
    }
    for dim in MRL_DIMS_V1:
        fixed_list_type = pa.list_(pa.float32(), list_size=dim)
        table_columns[f"mrl_{dim}"] = pa.array(mrl[dim].tolist(), type=fixed_list_type)
    table = pa.table(table_columns)

    sink = pa.BufferOutputStream()
    with pa.ipc.new_stream(sink, table.schema) as writer:
        writer.write_table(table)
    arrow_ipc = sink.getvalue().to_pybytes()
    arrow_sha256 = "sha256:" + sha256(arrow_ipc).hexdigest()
    restored_table = pa.ipc.open_stream(pa.py_buffer(arrow_ipc)).read_all()
    if restored_table["candidate_ordinal"].to_pylist() != list(range(rows)):
        raise ValueError("ARROW_ORDINAL_ROUNDTRIP_MISMATCH")
    if restored_table["candidate_id"].to_pylist() != [row["candidateId"] for row in identity_rows]:
        raise ValueError("ARROW_IDENTITY_ROUNDTRIP_MISMATCH")

    packet_metadata = {
        "schema": "atlas.topology-arrow-cpu-fixture.v1",
        "fixtureOnly": True,
        "canonicalAuthority": False,
        "writesPerformed": False,
        "workspaceRevision": workspace_revision,
        "ordinalMapSha256": ordinal_map_sha256,
        "arrowIpcSha256": arrow_sha256,
        "candidateCount": rows,
        "mrlDimensions": list(MRL_DIMS_V1),
        "mrlBytea": vector_buffer_receipts,
        "qualityAvailabilityBitsetHex": quality_mask.hex(),
        "kmeansLabelNibblesHex": kmeans_nibbles.hex(),
        "somGrid": [20, 20],
        "occupiedSomCells": topology["occupiedSomCells"],
        "topologyCoordinatesPerRow": 4,
        "scoreMetric": "cosine_to_fixture_batch_mean",
        "scoreDevice": str(x.device),
    }
    rpc_packet = encode_rpc_packet_v1(packet_metadata, compression="zlib")
    if decode_rpc_packet_v1(rpc_packet) != packet_metadata:
        raise ValueError("ARPC_METADATA_ROUNDTRIP_MISMATCH")

    return {
        "schema": "atlas.topology-arrow-cpu-fixture-receipt.v1",
        "fixtureOnly": True,
        "canonicalAuthority": False,
        "writesPerformed": False,
        "candidateCount": rows,
        "dimensions": 768,
        "mrlDimensions": list(MRL_DIMS_V1),
        "somGrid": [20, 20],
        "occupiedSomCells": topology["occupiedSomCells"],
        "topologyCoordinatesPerRow": 4,
        "arrowRows": restored_table.num_rows,
        "arrowColumns": restored_table.num_columns,
        "arrowIpcSha256": arrow_sha256,
        "ordinalMapSha256": ordinal_map_sha256,
        "rpcPacketSha256": "sha256:" + sha256(rpc_packet).hexdigest(),
        "rpcPacketBytes": len(rpc_packet),
        "qualityAvailabilityBitsetHex": quality_mask.hex(),
        "kmeansLabelNibblesHex": kmeans_nibbles.hex(),
        "scoreDevice": str(x.device),
        "scoreMetric": "cosine_to_fixture_batch_mean",
    }


if __name__ == "__main__":
    print(json.dumps(run_fixture_example_v1(), sort_keys=True, indent=2))
