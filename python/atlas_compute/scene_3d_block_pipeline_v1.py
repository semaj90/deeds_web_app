#!/usr/bin/env python3
"""End-to-End Memory-Aligned 4096B Hilbert/Hamming Prefilter & 3D OBJ/FBX→GLB/SPZ SSR→CSR Pipeline.

Bridges three verified Parent Atlas contracts using zero-copy Cython-ABI-compatible
`memoryview` / `struct` layouts (no standalone `.pyx` install required; ready to compile
with Cython when approved):
  1. ACEPKT-14 64B-aligned, 4096B-blocked Hilbert-ordered Hamming sign-code index:
     - `128-bit` mode: 256 rows × 16 bytes = 4,096 bytes per block (header kept separately)
     - `768-bit` mode: 32 rows × 128 bytes = 4,096 bytes per block (96B sign code + 32B zero pad)
     - Hilbert 4D key only orders rows / names blocks (never drops candidates)
     - Hamming only prefilters; exact FP32 cosine rescores and reports `recallAtK`
  2. OBJ / FBX → GLB (glTF 2.0 binary magic `glTF`, v2) / SPZ v4 (`NGSP`, 32B header, RUB)
     asset validation & memory-budget gating aligned with:
     - `sveltekit-frontend/src/lib/splat/spz-loader.ts`
     - `sveltekit-frontend/src/lib/splat/scene-gltf-ktx2-loader-v1.ts`
     - `sveltekit-frontend/src/lib/workers/spz-decode.worker.ts`
     - `sveltekit-frontend/src/lib/splat/scene-cell-residency-v1.ts`
  3. SSR → CSR residency descriptor split:
     - SSR emits ONLY compact authorized manifest (`<= 4096` UTF-8 bytes, zero raw buffers/vectors)
     - CSR fetches L2/L3 GLB/SPZ bytes on demand inside bounded abortable budgets

Zero database writes; `canonicalAuthority: false`.
"""
from __future__ import annotations

import hashlib
import json
import math
import struct
from dataclasses import dataclass
from typing import Any, Literal, Mapping, Sequence

CYTHON_ABI_VERSION_V1 = "1.0"
BLOCK_BYTES_V1 = 4096
ROW_ALIGN_BYTES_V1 = 64
MAX_SSR_MANIFEST_BYTES_V1 = 4096
MAX_SPZ_SOURCE_BYTES_V1 = 64 * 1024 * 1024
MAX_SPZ_DECODED_BYTES_V1 = 512 * 1024 * 1024
FZSTD_MAX_WINDOW_BYTES_V1 = 1 << 25
GLB_MAGIC_LE_V1 = 0x46546C67  # b"glTF"
SPZ_MAGIC_LE_V1 = 0x5053474E  # b"NGSP"
SPZ_VERSION_V4 = 4
SPZ_HEADER_BYTES_V1 = 32
SPZ_EXT_MAX_BYTES_V1 = 4096
SPZ_EXT_ADOBE_COORDINATE_SYSTEM_V1 = 0xADBE0003
SPZ_EXT_LICHTFELD_PROVENANCE_V1 = 0x4C465001
SPZ_COORDINATE_RUB_V1 = 4


def _sha256_bytes(data: bytes | memoryview) -> str:
    return f"sha256:{hashlib.sha256(data).hexdigest()}"


def _is_finite_vec(vec: Sequence[float]) -> bool:
    return all(isinstance(x, (int, float)) and not isinstance(x, bool) and math.isfinite(float(x)) for x in vec)


def cosine_similarity_scalar_v1(a: Sequence[float], b: Sequence[float]) -> float:
    """CPU reference scalar cosine similarity with finite and zero-norm guards."""
    if len(a) != len(b) or len(a) == 0:
        raise ValueError("COSINE_DIMENSION_MISMATCH")
    if not (_is_finite_vec(a) and _is_finite_vec(b)):
        raise ValueError("COSINE_NON_FINITE_INPUT")
    dot = na = nb = 0.0
    for x, y in zip(a, b):
        fx = float(x)
        fy = float(y)
        dot += fx * fy
        na += fx * fx
        nb += fy * fy
    if na <= 1e-12 or nb <= 1e-12:
        raise ValueError("COSINE_ZERO_NORM_INPUT")
    return dot / (math.sqrt(na) * math.sqrt(nb))


def encode_sign_code_bytes_v1(vec: Sequence[float], mode: Literal["128bit", "768bit"]) -> bytes:
    """Encode an FP32 vector into a packed LSB0 sign code row (16B or 128B zero-padded)."""
    if not _is_finite_vec(vec):
        raise ValueError("SIGN_CODE_NON_FINITE_INPUT")
    if mode == "128bit":
        if len(vec) < 128:
            raise ValueError(f"SIGN_CODE_128_NEEDS_128_DIMS:{len(vec)}")
        out = bytearray(16)
        for i in range(128):
            if float(vec[i]) >= 0.0:
                out[i >> 3] |= 1 << (i & 7)
        return bytes(out)
    if mode == "768bit":
        if len(vec) != 768:
            raise ValueError(f"SIGN_CODE_768_NEEDS_768_DIMS:{len(vec)}")
        out = bytearray(128)  # 96 bytes active + 32 bytes trailing zero pad -> 64B-aligned 128B row
        for i in range(768):
            if float(vec[i]) >= 0.0:
                out[i >> 3] |= 1 << (i & 7)
        return bytes(out)
    raise ValueError(f"UNSUPPORTED_SIGN_CODE_MODE:{mode}")


def _popcount_xor_scalar(a: memoryview, b: memoryview) -> int:
    """Scalar oracle Hamming distance matching AVX2/AVX-512 VPOPCNTDQ output bit-for-bit."""
    if len(a) != len(b):
        raise ValueError("HAMMING_ROW_LEN_MISMATCH")
    dist = 0
    for x, y in zip(a, b):
        dist += (x ^ y).bit_count()
    return dist


@dataclass(frozen=True)
class AlignedHammingBlockV1:
    """Separate header + strictly 4096-byte payload block (zero-copy friendly)."""

    mode: Literal["128bit", "768bit"]
    block_index: int
    row_stride_bytes: int
    rows_per_block: int
    active_rows: int
    ordered_candidate_ids: tuple[str, ...]
    hilbert_keys: tuple[int, ...]
    payload_4096: bytes
    header_sha256: str
    payload_sha256: str
    cython_abi_version: str = CYTHON_ABI_VERSION_V1


def pack_hilbert_hamming_blocks_v1(
    entries: Sequence[Mapping[str, Any]],
    *,
    mode: Literal["128bit", "768bit"] = "128bit",
) -> list[AlignedHammingBlockV1]:
    """Order candidates by Hilbert key (never drops any) and pack into 4096B aligned blocks.

    Each entry must have `id: str`, `hilbert_key: int`, and `vector: Sequence[float]`.
    Headers remain separate from the 4096B payload blocks so SIMD/AVX-512 loads stay aligned.
    """
    row_stride = 16 if mode == "128bit" else 128 if mode == "768bit" else 0
    if row_stride == 0:
        raise ValueError(f"UNSUPPORTED_SIGN_CODE_MODE:{mode}")
    rows_per_block = BLOCK_BYTES_V1 // row_stride  # 256 for 128bit, 32 for 768bit
    assert rows_per_block * row_stride == BLOCK_BYTES_V1

    # Hilbert key ONLY orders rows and names blocks; never drops candidates.
    ordered = sorted(entries, key=lambda e: (int(e["hilbert_key"]), str(e["id"])))
    if not ordered:
        return []

    blocks: list[AlignedHammingBlockV1] = []
    for b_idx in range(0, len(ordered), rows_per_block):
        chunk = ordered[b_idx : b_idx + rows_per_block]
        buf = bytearray(BLOCK_BYTES_V1)  # zero-padded tail rows
        ids: list[str] = []
        hkeys: list[int] = []
        for r_idx, item in enumerate(chunk):
            code = encode_sign_code_bytes_v1(item["vector"], mode)
            off = r_idx * row_stride
            buf[off : off + row_stride] = code
            ids.append(str(item["id"]))
            hkeys.append(int(item["hilbert_key"]))
        payload = bytes(buf)
        p_sha = _sha256_bytes(payload)
        h_obj = {
            "mode": mode,
            "blockIndex": b_idx // rows_per_block,
            "rowStrideBytes": row_stride,
            "rowsPerBlock": rows_per_block,
            "activeRows": len(chunk),
            "orderedCandidateIds": ids,
            "payloadSha256": p_sha,
        }
        h_sha = _sha256_bytes(json.dumps(h_obj, sort_keys=True, separators=(",", ":")).encode("utf-8"))
        blocks.append(
            AlignedHammingBlockV1(
                mode=mode,
                block_index=b_idx // rows_per_block,
                row_stride_bytes=row_stride,
                rows_per_block=rows_per_block,
                active_rows=len(chunk),
                ordered_candidate_ids=tuple(ids),
                hilbert_keys=tuple(hkeys),
                payload_4096=payload,
                header_sha256=h_sha,
                payload_sha256=p_sha,
            )
        )
    return blocks


def prefilter_and_exact_rescore_v1(
    query_vec: Sequence[float],
    blocks: Sequence[AlignedHammingBlockV1],
    vectors_by_id: Mapping[str, Sequence[float]],
    *,
    max_hamming_dist: int,
    top_k: int = 5,
) -> dict[str, Any]:
    """Hamming prefilter across 4096B blocks + exact FP32 cosine rescore with recall@k oracle."""
    if not blocks:
        return {
            "schema": "atlas.acepkt14-hilbert-hamming-rescore.v1",
            "mode": None,
            "totalCandidates": 0,
            "hammingSurvivors": 0,
            "topK": [],
            "recallAtK": 1.0,
            "canonicalAuthority": False,
        }
    mode = blocks[0].mode
    q_code = memoryview(encode_sign_code_bytes_v1(query_vec, mode))
    survivors: list[tuple[str, int]] = []
    total = 0

    for blk in blocks:
        if len(blk.payload_4096) != BLOCK_BYTES_V1:
            raise ValueError("BLOCK_NOT_4096_BYTES")
        mv = memoryview(blk.payload_4096)
        for r_idx in range(blk.active_rows):
            total += 1
            off = r_idx * blk.row_stride_bytes
            row_mv = mv[off : off + blk.row_stride_bytes]
            dist = _popcount_xor_scalar(q_code, row_mv)
            if dist <= max_hamming_dist:
                survivors.append((blk.ordered_candidate_ids[r_idx], dist))

    # Exact FP32 cosine rescoring on Hamming survivors only
    rescored = []
    for cid, hdist in survivors:
        cos = cosine_similarity_scalar_v1(query_vec, vectors_by_id[cid])
        rescored.append({"id": cid, "hammingDistance": hdist, "cosine": round(cos, 6)})
    rescored.sort(key=lambda r: (-r["cosine"], r["hammingDistance"], r["id"]))
    top_pred = rescored[:top_k]

    # Exact brute-force oracle for Recall@K verification
    oracle = sorted(
        ((cid, cosine_similarity_scalar_v1(query_vec, vec)) for cid, vec in vectors_by_id.items()),
        key=lambda x: (-x[1], x[0]),
    )[:top_k]
    oracle_ids = {cid for cid, _ in oracle}
    pred_ids = {r["id"] for r in top_pred}
    recall = len(oracle_ids & pred_ids) / max(len(oracle_ids), 1)

    return {
        "schema": "atlas.acepkt14-hilbert-hamming-rescore.v1",
        "mode": mode,
        "blockBytes": BLOCK_BYTES_V1,
        "rowAlignBytes": ROW_ALIGN_BYTES_V1,
        "totalCandidates": total,
        "hammingSurvivors": len(survivors),
        "topK": top_pred,
        "oracleTopKIds": [cid for cid, _ in oracle],
        "recallAtK": round(recall, 4),
        "backendDispatched": "cpu_scalar_oracle_cython_abi",
        "canonicalAuthority": False,
    }


def validate_glb_bytes_v1(data: bytes) -> dict[str, Any]:
    """Validate glTF 2.0 binary (GLB) header magic, version=2, and exact byte length."""
    if len(data) < 12:
        raise ValueError("GLB_HEADER_TRUNCATED")
    magic, version, length = struct.unpack_from("<III", data, 0)
    if magic != GLB_MAGIC_LE_V1:
        raise ValueError("GLB_BAD_MAGIC")
    if version != 2:
        raise ValueError(f"GLB_UNSUPPORTED_VERSION:{version}")
    if length != len(data):
        raise ValueError(f"GLB_LENGTH_MISMATCH:header={length}:actual={len(data)}")
    return {"format": "glb", "version": 2, "byteLength": len(data), "sha256": _sha256_bytes(data)}


def _check_spz_extensions_v1(data: bytes, end: int) -> None:
    """Walk [u32 type][u32 length][payload] records up to the TOC; same rules as `spz-loader.ts`."""

    def fail(why: str) -> None:
        raise ValueError(f"SPZ_EXTENSIONS_UNSUPPORTED:{why}")

    if end <= SPZ_HEADER_BYTES_V1 or end > len(data) or end - SPZ_HEADER_BYTES_V1 > SPZ_EXT_MAX_BYTES_V1:
        fail(f"extension area ends at {end}")
    seen: set[int] = set()
    at = SPZ_HEADER_BYTES_V1
    while at < end:
        if at + 8 > end:
            fail("truncated record header")
        kind, length = struct.unpack_from("<II", data, at)
        if length > end - at - 8:
            fail("truncated record payload")
        if kind in seen:
            fail(f"duplicate record 0x{kind:x}")
        seen.add(kind)
        if kind == SPZ_EXT_ADOBE_COORDINATE_SYSTEM_V1:
            if length != 4 or struct.unpack_from("<I", data, at + 8)[0] != SPZ_COORDINATE_RUB_V1:
                fail("coordinate system is not RUB")
        elif kind != SPZ_EXT_LICHTFELD_PROVENANCE_V1:
            fail(f"unknown record 0x{kind:x}")
        at += 8 + length


def validate_spz_v4_header_v1(
    data: bytes,
    *,
    max_source_bytes: int = MAX_SPZ_SOURCE_BYTES_V1,
    max_decoded_bytes: int = MAX_SPZ_DECODED_BYTES_V1,
) -> dict[str, Any]:
    """Fail-closed SPZ v4 header & budget check matching `spz-loader.ts` (NGSP, 32B header, RUB)."""
    if len(data) > max_source_bytes:
        raise ValueError(f"SPZ_SOURCE_OVER_BUDGET:{len(data)}")
    if len(data) < SPZ_HEADER_BYTES_V1:
        raise ValueError("SPZ_HEADER_TRUNCATED")
    magic, version, num_points, sh_degree, fractional_bits, flags = struct.unpack_from("<IIIBBB", data, 0)
    if magic != SPZ_MAGIC_LE_V1:
        raise ValueError("SPZ_BAD_MAGIC")
    if version != SPZ_VERSION_V4:
        raise ValueError(f"SPZ_UNSUPPORTED_VERSION:{version}")
    if flags & 0x2:
        _check_spz_extensions_v1(data, struct.unpack_from("<I", data, 16)[0])
    sh_coeffs = (sh_degree + 1) ** 2 - 1
    # positions(12B) + alphas(4B) + colors(12B) + scales(12B) + rotations(16B) + sh(sh_coeffs*12B)
    estimated_decoded_bytes = num_points * (56 + sh_coeffs * 12)
    if estimated_decoded_bytes > max_decoded_bytes:
        raise ValueError(f"SPZ_DECODED_OVER_BUDGET:{estimated_decoded_bytes}")
    return {
        "format": "spz_v4",
        "version": 4,
        "coordinateSystem": "RUB",
        "numPoints": num_points,
        "shDegree": sh_degree,
        "shCoeffs": sh_coeffs,
        "fractionalBits": fractional_bits,
        "antialiased": bool(flags & 0x1),
        "byteLength": len(data),
        "estimatedDecodedBytes": estimated_decoded_bytes,
        "maxZstdWindowBytes": FZSTD_MAX_WINDOW_BYTES_V1,
        "sha256": _sha256_bytes(data),
    }


def build_ssr_to_csr_3d_manifest_v1(
    *,
    asset_id: str,
    source_format: Literal["obj", "fbx", "blender_py"],
    source_sha256: str,
    artifact_meta: Mapping[str, Any],
    artifact_uri: str,
    pixel_ratio_calibrated: bool,
    landmark_matches: int = 0,
    estimated_focal_mm: float | None = None,
) -> dict[str, Any]:
    """Emit a compact SSR manifest (`<= 4096B`) for on-demand CSR Three.js / WebGPU decode."""
    if source_format not in ("obj", "fbx", "blender_py"):
        raise ValueError(f"UNSUPPORTED_3D_SOURCE_FORMAT:{source_format}")
    if artifact_meta.get("format") not in ("glb", "spz_v4"):
        raise ValueError(f"UNSUPPORTED_3D_TARGET_FORMAT:{artifact_meta.get('format')}")
    manifest: dict[str, Any] = {
        "schema": "atlas.3d-ssr-to-csr-manifest.v1",
        "canonicalAuthority": False,
        "assetId": asset_id,
        "sourceFormat": source_format,
        "sourceSha256": source_sha256,
        "targetFormat": artifact_meta["format"],
        "artifactSha256": artifact_meta["sha256"],
        "artifactBytes": artifact_meta["byteLength"],
        "csrFetchUri": artifact_uri,
        "csrWorkerOwner": (
            "sveltekit-frontend/src/lib/workers/spz-decode.worker.ts"
            if artifact_meta["format"] == "spz_v4"
            else "sveltekit-frontend/src/lib/splat/scene-gltf-ktx2-loader-v1.ts"
        ),
        "residencyOwner": "sveltekit-frontend/src/lib/splat/scene-cell-residency-v1.ts",
        "calibration": {
            "pixelRatioCalibrated": bool(pixel_ratio_calibrated),
            "landmarkMatches": int(landmark_matches),
            "estimatedFocalMm": round(float(estimated_focal_mm), 2) if estimated_focal_mm is not None else None,
        },
        "ssrCarriesRawBuffers": False,
    }
    raw = json.dumps(manifest, sort_keys=True, separators=(",", ":")).encode("utf-8")
    if len(raw) > MAX_SSR_MANIFEST_BYTES_V1:
        raise ValueError(f"SSR_3D_MANIFEST_EXCEEDS_4096_BYTES:{len(raw)}")
    manifest["manifestUtf8Bytes"] = len(raw)
    manifest["manifestSha256"] = _sha256_bytes(raw)
    return manifest
