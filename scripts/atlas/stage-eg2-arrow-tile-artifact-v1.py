"""Stage frozen 6,524 x 768 EG2 NPY matrix to Arrow IPC tile artifact schema for :8098.

Preserves proposal-only experimental scope (no fabricated source_ref/packetKey).
Verifies all 6,524 candidate_ordinals, row order, and 3,072-byte float32 vector parity.
"""
from __future__ import annotations

import hashlib
import json
from pathlib import Path

import numpy as np
import pyarrow as pa
import pyarrow.ipc as ipc

ROOT = Path(__file__).resolve().parents[2]
SRC_MATRIX = ROOT / ".tmp/atlas/pass6-eg2-cpu-2026-12-01/eg2-768-document.npy"
CROSSWALK = ROOT / ".tmp/atlas/pass8-ordinal-crosswalk-2026-12-02/ordinal-crosswalk.jsonl"
EXPECTED_MATRIX_SHA256 = "94179fbb0819db81d193c498578e0fb40514a30b3aa9e7e3a089eb0ec01d2311"
TILE_ROWS = 64


def _sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for block in iter(lambda: f.read(1024 * 1024), b""):
            h.update(block)
    return h.hexdigest()


def main() -> None:
    matrix_sha = _sha256_file(SRC_MATRIX)
    if matrix_sha != EXPECTED_MATRIX_SHA256:
        raise RuntimeError(f"EG2_MATRIX_SHA256_MISMATCH:{matrix_sha}")

    x = np.asarray(np.load(SRC_MATRIX, mmap_mode="r"), dtype=np.float32)
    if x.shape != (6524, 768) or x.dtype != np.float32:
        raise RuntimeError(f"UNEXPECTED_MATRIX_SHAPE:{x.shape}:{x.dtype}")

    crosswalk_rows = [json.loads(line) for line in CROSSWALK.read_text(encoding="utf-8").splitlines() if line.strip()]
    if len(crosswalk_rows) != x.shape[0]:
        raise RuntimeError(f"CROSSWALK_LENGTH_MISMATCH:{len(crosswalk_rows)}")

    ordinals = [int(row["candidate_ordinal"]) for row in crosswalk_rows]
    if ordinals != list(range(x.shape[0])):
        raise RuntimeError("CANDIDATE_ORDINAL_ORDER_MISMATCH")

    tile_indices = [ord_val // TILE_ROWS for ord_val in ordinals]
    dims = [768] * x.shape[0]
    blobs = [np.ascontiguousarray(x[i], dtype="<f4").tobytes() for i in range(x.shape[0])]

    table = pa.table(
        {
            "candidate_ordinal": pa.array(ordinals, type=pa.uint32()),
            "tile_index": pa.array(tile_indices, type=pa.int32()),
            "vector_dimensions": pa.array(dims, type=pa.int32()),
            "vector_f32": pa.array(blobs, type=pa.binary(768 * 4)),
        }
    )

    out_arrow = ROOT / ".tmp" / "atlas" / "eg2-6524-768-experimental.arrow"
    out_arrow.parent.mkdir(parents=True, exist_ok=True)
    with ipc.new_file(out_arrow, table.schema) as writer:
        writer.write_table(table)

    # Independent readback & byte-for-byte vector parity check
    with ipc.open_file(out_arrow) as reader:
        readback = reader.read_all()
    if readback.num_rows != x.shape[0]:
        raise RuntimeError("ARROW_READBACK_ROW_COUNT_MISMATCH")
    rb_blobs = readback.column("vector_f32").to_pylist()
    rb_matrix = np.vstack([np.frombuffer(b, dtype="<f4") for b in rb_blobs])
    if not np.array_equal(rb_matrix, x):
        raise RuntimeError("ARROW_READBACK_VECTOR_BYTE_MISMATCH")

    arrow_sha = _sha256_file(out_arrow)
    receipt = {
        "schema": "atlas.eg2-arrow-tile-parity-receipt.v1",
        "status": "CPU_PROVEN",
        "authority": "PROPOSAL_ONLY",
        "canonicalAuthority": False,
        "productionSourceBinding": "UNPROVEN",
        "writesPerformed": False,
        "sourceMatrixPath": str(SRC_MATRIX.relative_to(ROOT).as_posix()),
        "sourceMatrixSha256": matrix_sha,
        "arrowArtifactPath": str(out_arrow.relative_to(ROOT).as_posix()),
        "arrowArtifactSha256": arrow_sha,
        "rowCount": int(readback.num_rows),
        "vectorDimensions": 768,
        "byteExactParity": True,
        "schemaFields": [f"{f.name}:{f.type}" for f in readback.schema],
    }
    out_receipt = ROOT / ".tmp" / "atlas" / "eg2-arrow-tile-parity-receipt-v1.json"
    out_receipt.write_text(json.dumps(receipt, indent=2), encoding="utf-8")
    print(json.dumps({"status": receipt["status"], "arrowArtifactSha256": arrow_sha, "rowCount": receipt["rowCount"]}, indent=2))


if __name__ == "__main__":
    main()
