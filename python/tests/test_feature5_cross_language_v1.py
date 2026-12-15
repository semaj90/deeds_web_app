import json
import os
from pathlib import Path
import subprocess

import numpy as np
import pyarrow as pa
import pyarrow.ipc as ipc

from atlas_graph_runtime.feature_matrix_5_layout_v1 import (
    FEATURE_MATRIX_5_COLUMNS, feature_matrix_5_metadata_v1,
)
from atlas_graph_runtime.feature_matrix_mlp_challenger_v1 import load_arrow_feature_tensors_v1
from atlas_graph_runtime.duckdb_bytea_rpc_packet_v1 import query_duckdb_arrow_bytea_alignment_v1


def test_typescript_arrow_duckdb_aten_all_masks(tmp_path):
    root = Path(__file__).resolve().parents[2]
    env = {**os.environ, "CUDA_VISIBLE_DEVICES": ""}
    raw = subprocess.check_output(
        [str(root / "node_modules/.bin/tsx.cmd"), "scripts/atlas/emit-feature5-parity-fixture-v1.mts"],
        cwd=root, env=env, text=True, encoding="utf8", shell=True,
    )
    rows = json.loads(raw)
    assert len(rows) == 32
    assert all(row["feature_names"] == list(FEATURE_MATRIX_5_COLUMNS) for row in rows)
    schema = pa.schema([
        ("chunk_id", pa.string()), ("source_ref", pa.string()), ("source_revision", pa.string()),
        ("chunk_sha256", pa.string()), ("features", pa.list_(pa.float32(), 5)),
        ("presence_mask", pa.list_(pa.uint8(), 5)),
    ], metadata=feature_matrix_5_metadata_v1())
    table = pa.Table.from_pydict({
        "chunk_id": [r["packet_key"] for r in rows], "source_ref": [f"fixture://{i}" for i in range(32)],
        "source_revision": ["fixture"] * 32, "chunk_sha256": ["0" * 64] * 32,
        "features": [r["features"] for r in rows], "presence_mask": [r["presence_mask"] for r in rows],
    }, schema=schema)
    path = tmp_path / "feature5.arrow"
    with ipc.new_file(str(path), schema) as writer:
        writer.write_table(table)
    loaded = load_arrow_feature_tensors_v1(path)
    expected = np.array([r["features"] for r in rows], dtype=np.float32)
    masks = np.array([r["presence_mask"] for r in rows], dtype=np.float32)
    np.testing.assert_array_equal(loaded["features"], expected)
    np.testing.assert_array_equal(loaded["presence_mask"], masks)
    assert [r["lsb0_mask"] for r in rows] == list(range(32))
    # Isolate ATen from the Arrow/DuckDB process to avoid Windows DLL collisions.
    code = "import json,sys,torch; x=torch.tensor(json.load(sys.stdin),dtype=torch.float32); print(json.dumps(x.tolist()))"
    result = subprocess.run(["py", "-3.13", "-c", code], input=json.dumps(loaded["features"].tolist()),
                            capture_output=True, text=True, check=True, env=env)
    np.testing.assert_array_equal(np.array(json.loads(result.stdout), dtype=np.float32), expected)
    assert query_duckdb_arrow_bytea_alignment_v1(path, limit=32)["alignedRowCount"] == 32
