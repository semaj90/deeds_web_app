"""Deterministic 2-bit-per-cell triangle admission bitset CPU oracle (4 cells/byte, LSB-first).

Cell encoding (2 bits per grid cell, matching the Parent Atlas SIMD/cuTile geometry kernel ABI):
  0b00 (0): neither triangle admitted
  0b01 (1): triangle ABC admitted
  0b10 (2): triangle BCD admitted
  0b11 (3): both ABC and BCD admitted

4 cells are packed per uint8 byte (cell k at bit offset (k % 4) * 2), with unused tail bits zeroed.
Serves as the bit-exact CPU oracle for future C++ AVX2/AVX-512, WASM SIMD, CUDA SIMT, and cuTile kernels.
"""
from __future__ import annotations

import numpy as np

TRIANGLE_ADMISSION_BITSET_REVISION_V1 = "atlas-triangle-admission-bitset-v1"
ADMIT_NONE = 0
ADMIT_ABC = 1
ADMIT_BCD = 2
ADMIT_BOTH = 3


def pack_triangle_admission_bitset_v1(cell_codes: np.ndarray) -> bytes:
    """Pack a 1-D or 2-D uint8 array of values in {0, 1, 2, 3} into 4 cells/byte (LSB-first, zeroed tail)."""
    flat = np.asarray(cell_codes, dtype=np.uint8).reshape(-1)
    if flat.size > 0 and int(flat.max()) > 3:
        raise ValueError("TRIANGLE_ADMISSION_CODE_OUT_OF_RANGE")
    n_bytes = (flat.size + 3) // 4
    padded = np.zeros(n_bytes * 4, dtype=np.uint8)
    padded[: flat.size] = flat
    grouped = padded.reshape(n_bytes, 4)
    packed = (
        grouped[:, 0]
        | (grouped[:, 1] << 2)
        | (grouped[:, 2] << 4)
        | (grouped[:, 3] << 6)
    ).astype(np.uint8)
    return packed.tobytes()


def unpack_triangle_admission_bitset_v1(packed: bytes | np.ndarray, cell_count: int) -> np.ndarray:
    """Unpack 4 cells/byte (LSB-first) back into a 1-D uint8 array of length `cell_count`."""
    if cell_count < 0:
        raise ValueError("TRIANGLE_ADMISSION_NEGATIVE_CELL_COUNT")
    buf = np.frombuffer(packed, dtype=np.uint8) if isinstance(packed, (bytes, bytearray)) else np.asarray(packed, dtype=np.uint8)
    expected_bytes = (cell_count + 3) // 4
    if buf.size != expected_bytes:
        raise ValueError(f"TRIANGLE_ADMISSION_BYTE_LENGTH_MISMATCH:{buf.size}!={expected_bytes}")
    if cell_count == 0:
        return np.zeros((0,), dtype=np.uint8)
    # Fail closed if unused tail bits in the final byte are non-zero
    rem = cell_count % 4
    if rem != 0:
        tail_mask = (0xFF << (rem * 2)) & 0xFF
        if int(buf[-1]) & tail_mask:
            raise ValueError("TRIANGLE_ADMISSION_NONZERO_TAIL_BITS")
    out = np.empty(expected_bytes * 4, dtype=np.uint8)
    out[0::4] = buf & 0x03
    out[1::4] = (buf >> 2) & 0x03
    out[2::4] = (buf >> 4) & 0x03
    out[3::4] = (buf >> 6) & 0x03
    return out[:cell_count]


def compute_triangle_admission_bitset_v1(
    mask: np.ndarray,
    depth: np.ndarray,
    step: int = 2,
    jump_threshold: float = 0.08,
    camera: tuple[float, float, float, float] | None = None,
) -> dict[str, object]:
    """Compute the exact 2-bit-per-cell admission bitset matching `masked_relief_glb_v1`."""
    valid = mask.astype(bool) & np.isfinite(depth)
    if camera is not None:
        valid &= depth > 0
    m = valid[::step, ::step]
    z_raw = depth[::step, ::step].astype(np.float64)
    gh, gw = m.shape
    cells_h = max(0, gh - 1)
    cells_w = max(0, gw - 1)

    if not np.any(m) or cells_h == 0 or cells_w == 0:
        empty_codes = np.zeros((cells_h, cells_w), dtype=np.uint8)
        return {
            "revision": TRIANGLE_ADMISSION_BITSET_REVISION_V1,
            "gridShape": (gh, gw),
            "cellShape": (cells_h, cells_w),
            "cellCount": cells_h * cells_w,
            "triangleCount": 0,
            "cellCodes": empty_codes,
            "bitset": pack_triangle_admission_bitset_v1(empty_codes),
        }

    if camera is None:
        lo, hi = np.percentile(z_raw[m], [1, 99])
        z_norm = np.clip((z_raw - lo) / max(hi - lo, 1e-6), 0.0, 1.0)

    def joined(*corners: tuple[int, int]) -> bool:
        if camera is None:
            vals = [z_norm[c] for c in corners]
            return max(vals) - min(vals) <= jump_threshold
        vals = [z_raw[c] for c in corners]
        return max(vals) - min(vals) <= jump_threshold * min(vals)

    offsets = np.arange(step + 1)
    diagonal = offsets[:, None] + offsets[None, :]
    support_abc = diagonal <= step
    support_bcd = diagonal >= step

    codes = np.zeros((cells_h, cells_w), dtype=np.uint8)
    tri_count = 0
    for gy in range(cells_h):
        for gx in range(cells_w):
            cell = valid[
                gy * step : (gy + 1) * step + 1,
                gx * step : (gx + 1) * step + 1,
            ]
            code = 0
            if m[gy, gx] and m[gy, gx + 1] and m[gy + 1, gx]:
                if cell[support_abc].all() and joined((gy, gx), (gy, gx + 1), (gy + 1, gx)):
                    code |= ADMIT_ABC
                    tri_count += 1
            if m[gy, gx + 1] and m[gy + 1, gx] and m[gy + 1, gx + 1]:
                if cell[support_bcd].all() and joined((gy, gx + 1), (gy + 1, gx), (gy + 1, gx + 1)):
                    code |= ADMIT_BCD
                    tri_count += 1
            codes[gy, gx] = code

    return {
        "revision": TRIANGLE_ADMISSION_BITSET_REVISION_V1,
        "gridShape": (gh, gw),
        "cellShape": (cells_h, cells_w),
        "cellCount": cells_h * cells_w,
        "triangleCount": tri_count,
        "cellCodes": codes,
        "bitset": pack_triangle_admission_bitset_v1(codes),
    }


def compact_triangles_from_bitset_v1(
    vid_grid: np.ndarray,
    bitset: bytes,
    cell_shape: tuple[int, int],
) -> np.ndarray:
    """Deterministic prefix-sum-style compaction from packed 2-bit bitset to uint32 triangle indices."""
    cells_h, cells_w = cell_shape
    codes = unpack_triangle_admission_bitset_v1(bitset, cells_h * cells_w).reshape(cells_h, cells_w)
    counts = ((codes & ADMIT_ABC) != 0).astype(np.int32) + ((codes & ADMIT_BCD) != 0).astype(np.int32)
    offsets = np.cumsum(counts.reshape(-1)) - counts.reshape(-1)
    total_tris = int(counts.sum())
    out = np.empty((total_tris, 3), dtype=np.uint32)
    for gy in range(cells_h):
        for gx in range(cells_w):
            code = int(codes[gy, gx])
            if code == 0:
                continue
            write_at = int(offsets[gy * cells_w + gx])
            a = int(vid_grid[gy, gx])
            b = int(vid_grid[gy, gx + 1])
            c = int(vid_grid[gy + 1, gx])
            d = int(vid_grid[gy + 1, gx + 1])
            if code & ADMIT_ABC:
                out[write_at] = (a, c, b)
                write_at += 1
            if code & ADMIT_BCD:
                out[write_at] = (b, c, d)
    return out.reshape(-1)
