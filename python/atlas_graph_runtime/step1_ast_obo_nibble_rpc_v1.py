"""Step 1 AST-grep / Tree-sitter / rg + OBO Taxonomy -> Nibble Bitset + Mode-7 + ARPC RPC adapter.

Bridges structural/lexical codebase extractions (Tree-sitter, ast-grep, rg line hits,
Svelte 5 runes) into:
  1. OBO-mapped taxonomy tuples (`atlas-domain-and-language-terms-v1.obo` via
     `okf_language_lsp_term_expander_v1.py`) with `canonical_authority = False`.
  2. A baked key-value index dictionary (`kv_index`) mapping `(domain, lang, kind)` -> ordinal.
  3. Nibble-aware 4-bit INT4 packed feature bytes (`low | (high << 4)`) + `lsb0` bitmask
     matching PG18 `get_bit(bytes, i)` and `THV1`.
  4. Mode-7 2D affine coordinates + NES LOD tier assignment (`LOD_1_5` / `LOD_6_14` / `LOD_15_20`).
  5. `ARPC` MsgPack/zlib BYTEA envelope (`duckdb_bytea_rpc_packet_v1.py`) + frozen Arrow IPC
     batch (`pg18_arrow_ipc_roundtrip_v1.py`).
"""

from __future__ import annotations

import hashlib
import json
import math
import re
import struct
from dataclasses import dataclass
from typing import Any, Mapping, Sequence

from python.atlas_external_doc_hypergraph_v2 import project_mode7_affine_v2
from python.atlas_graph_runtime.duckdb_bytea_rpc_packet_v1 import (
    decode_rpc_packet_v1,
    encode_rpc_packet_v1,
)
from python.atlas_graph_runtime.okf_language_lsp_term_expander_v1 import (
    detect_file_extension_language_v1,
    load_okf_language_profiles_v1,
)
from python.atlas_graph_runtime.pg18_arrow_ipc_roundtrip_v1 import (
    FrozenFeatureBatchBundleV1,
    build_frozen_feature_batch_ipc_v1,
    build_lsb0_bitmask_bytes_v1,
)


@dataclass(frozen=True)
class Step1BakedBundleV1:
    schema: str
    workspace_revision: str
    kv_index: dict[str, int]
    nibble_bytes: bytes
    bitmask_bytes: bytes
    lod_tiers: tuple[str, ...]
    mode7_world_coords: tuple[tuple[float, float], ...]
    arpc_packet_bytes: bytes
    arrow_bundle: FrozenFeatureBatchBundleV1
    canonical_authority: bool = False
    writes_performed: bool = False


def pack_nibbles_v1(values_0_to_15: Sequence[int]) -> bytes:
    """Pack pairs of 4-bit integers (0..15) into bytes: low nibble = even idx, high nibble = odd idx."""
    out = bytearray((len(values_0_to_15) + 1) // 2)
    for idx, val in enumerate(values_0_to_15):
        if val < 0 or val > 15:
            raise ValueError(f"NIBBLE_OUT_OF_RANGE:{val}")
        if (idx & 1) == 0:
            out[idx >> 1] |= val & 0x0F
        else:
            out[idx >> 1] |= (val & 0x0F) << 4
    return bytes(out)


def unpack_nibbles_v1(packed: bytes, count: int) -> list[int]:
    """Unpack `count` 4-bit nibbles from packed bytes."""
    if count < 0 or len(packed) < (count + 1) // 2:
        raise ValueError("NIBBLE_BUFFER_UNDERSIZED")
    out: list[int] = []
    for idx in range(count):
        b = packed[idx >> 1]
        out.append((b & 0x0F) if (idx & 1) == 0 else ((b >> 4) & 0x0F))
    return out


def assign_nes_lod_tier_v1(score: float) -> str:
    """Map normalized relevance score [0, 1] to NES LOD tier group."""
    if score >= 0.75:
        return "LOD_1_5"
    if score >= 0.40:
        return "LOD_6_14"
    return "LOD_15_20"


def _stable_batch_dictionary_v1(extractions: Sequence[Mapping[str, Any]], profiles: Mapping[str, Any]) -> dict[str, int]:
    """Deterministic cohort-local proposal ordinals; not a frozen cross-cohort dictionary."""
    keys = set()
    for rec in extractions:
        source_ref = str(rec.get("source_ref") or "").strip()
        domain_id = str(rec.get("domain_id") or "ATLASDOM:general").strip()
        symbol_kind = str(rec.get("symbol_kind") or "symbol").strip()
        language = detect_file_extension_language_v1(source_ref, profiles).get("language") or "unknown"
        keys.add(f"{domain_id}|ATLASLANG:{language}|{symbol_kind}")
    return {key: ordinal for ordinal, key in enumerate(sorted(keys))}


def _dictionary_checksum_v1(dictionary: Mapping[str, int]) -> str:
    payload = json.dumps(sorted(dictionary.items(), key=lambda item: item[1]), separators=(",", ":"), ensure_ascii=True).encode()
    return hashlib.sha256(payload).hexdigest()


def build_step1_obo_nibble_rpc_bundle_v1(
    *,
    extractions: Sequence[Mapping[str, Any]],
    workspace_revision: str,
    mode7_affine: Sequence[float] = (1.0, 0.0, 0.0, 0.0, 1.0, 0.0),
    compression: str = "zlib",
) -> Step1BakedBundleV1:
    """Bake AST-grep/Tree-sitter/rg extractions + OBO terms into nibble/bitmask/Mode-7/ARPC/Arrow."""
    if not workspace_revision.strip():
        raise ValueError("WORKSPACE_REVISION_REQUIRED")
    if not re.fullmatch(r"sha256:[0-9a-f]{64}", workspace_revision):
        raise ValueError("WORKSPACE_REVISION_INVALID")
    if not extractions:
        raise ValueError("STEP1_EXTRACTIONS_EMPTY")

    profiles = load_okf_language_profiles_v1()
    kv_index = _stable_batch_dictionary_v1(extractions, profiles)
    # Arrow v1 exposes one uint64 word. Never modulo IDs into a colliding bit.
    if len(kv_index) > 63:
        raise ValueError("STEP1_PRESENCE_MASK_WORD_REQUIRED")
    dictionary_sha256 = _dictionary_checksum_v1(kv_index)
    nibbles: list[int] = []
    active_ordinals: list[int] = []
    lod_tiers: list[str] = []
    mode7_coords: list[tuple[float, float]] = []
    arrow_rows: list[dict[str, Any]] = []
    baked_tuples: list[dict[str, Any]] = []

    for ordinal, rec in enumerate(extractions):
        source_ref = str(rec.get("source_ref") or "").strip()
        symbol_name = str(rec.get("symbol_name") or "").strip()
        symbol_kind = str(rec.get("symbol_kind") or "symbol").strip()
        domain_id = str(rec.get("domain_id") or "ATLASDOM:general").strip()
        source_bytes = rec.get("source_bytes")
        start_byte = int(rec.get("start_byte", 0))
        end_byte = int(rec.get("end_byte", 0))
        score = max(0.0, min(1.0, float(rec.get("score", 0.5))))

        if not source_ref or not symbol_name:
            raise ValueError(f"STEP1_IDENTITY_MISSING:ordinal={ordinal}")
        if not isinstance(source_bytes, (bytes, bytearray)):
            raise ValueError(f"STEP1_SOURCE_BYTES_REQUIRED:ordinal={ordinal}")
        if start_byte < 0 or end_byte <= start_byte or end_byte > len(source_bytes):
            raise ValueError(f"STEP1_UTF8_SPAN_INVALID:ordinal={ordinal}")
        source_span = bytes(source_bytes[start_byte:end_byte])
        source_span.decode("utf-8", errors="strict")
        chunk_sha256 = str(rec.get("chunk_sha256") or "").strip()
        if not re.fullmatch(r"[0-9a-f]{64}", chunk_sha256) or hashlib.sha256(source_span).hexdigest() != chunk_sha256:
            raise ValueError(f"STEP1_CHUNK_HASH_MISMATCH:ordinal={ordinal}")

        source_revision = str(rec.get("source_revision") or "").strip()
        task_id = str(rec.get("task_id") or "").strip()
        candidate_uuid = str(rec.get("candidate_uuid") or "").strip()
        input_text = rec.get("embedding_input")
        input_sha256 = str(rec.get("input_sha256") or "").strip()
        representation_id = str(rec.get("representation_id") or "").strip()
        model_revision = str(rec.get("model_revision") or "").strip()
        embedding = rec.get("embedding")
        if not re.fullmatch(r"sha256:[0-9a-f]{64}", source_revision):
            raise ValueError(f"STEP1_SOURCE_REVISION_REQUIRED:ordinal={ordinal}")
        if not task_id:
            raise ValueError(f"STEP1_TASK_ID_REQUIRED:ordinal={ordinal}")
        if not re.fullmatch(r"[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}", candidate_uuid):
            raise ValueError(f"STEP1_CANDIDATE_UUID_REQUIRED:ordinal={ordinal}")
        if not isinstance(input_text, str) or not re.fullmatch(r"[0-9a-f]{64}", input_sha256) or hashlib.sha256(input_text.encode("utf-8")).hexdigest() != input_sha256:
            raise ValueError(f"STEP1_EMBEDDING_INPUT_DIGEST_MISMATCH:ordinal={ordinal}")
        if representation_id != "semantic_768_eg2_trt_rtx_v1" or not model_revision:
            raise ValueError(f"STEP1_EG2_MODEL_IDENTITY_REQUIRED:ordinal={ordinal}")
        if not isinstance(embedding, Sequence) or isinstance(embedding, (str, bytes, bytearray)) or len(embedding) != 768:
            raise ValueError(f"STEP1_EG2_EMBEDDING_768_REQUIRED:ordinal={ordinal}")
        vector = [float(x) for x in embedding]
        if not all(math.isfinite(x) for x in vector):
            raise ValueError(f"STEP1_EMBEDDING_NON_FINITE:ordinal={ordinal}")
        if not math.isclose(math.sqrt(sum(x * x for x in vector)), 1.0, rel_tol=1e-3, abs_tol=1e-3):
            raise ValueError(f"STEP1_EMBEDDING_NOT_NORMALIZED:ordinal={ordinal}")

        lang_info = detect_file_extension_language_v1(source_ref, profiles)
        lang_id = f"ATLASLANG:{lang_info.get('language') or 'unknown'}"
        kv_key = f"{domain_id}|{lang_id}|{symbol_kind}"
        if kv_key not in kv_index:
            raise ValueError(f"STEP1_DICTIONARY_KEY_MISSING:ordinal={ordinal}")

        # Quantize score [0, 1] -> 4-bit nibble [0..15]
        nibbles.append(min(15, max(0, int(round(score * 15.0)))))
        if bool(rec.get("active", True)):
            active_ordinals.append(ordinal)

        lod_tier = assign_nes_lod_tier_v1(score)
        lod_tiers.append(lod_tier)

        u = float(rec.get("tile_u", ordinal % 16))
        v = float(rec.get("tile_v", ordinal // 16))
        wx, wy = project_mode7_affine_v2(mode7_affine, u, v)
        mode7_coords.append((wx, wy))

        presence_mask = 1 << kv_index[kv_key]
        if presence_mask >= (1 << 63):
            raise ValueError(f"STEP1_PRESENCE_MASK_SINGLE_WORD_OVERFLOW:ordinal={ordinal}")
        embedding_sha256 = hashlib.sha256(struct.pack("<768f", *vector)).hexdigest()
        arrow_rows.append(
            {
                "candidate_uuid": candidate_uuid,
                "source_revision": source_revision,
                "task_id": task_id,
                "presence_mask": presence_mask,
                "feature_score": score,
                "embedding": vector,
            }
        )
        baked_tuples.append(
            {
                "ordinal": ordinal,
                "kv_id": kv_index[kv_key],
                "source_ref": source_ref,
                "symbol_name": symbol_name,
                "lang_id": lang_id,
                "domain_id": domain_id,
                "candidate_uuid": candidate_uuid,
                "source_revision": source_revision,
                "workspace_revision": workspace_revision,
                "task_id": task_id,
                "chunk_sha256": chunk_sha256,
                "input_sha256": input_sha256,
                "representation_id": representation_id,
                "model_revision": model_revision,
                "embedding_sha256_fp32_le": embedding_sha256,
                "feature_presence_words": [presence_mask],
                "lod_tier": lod_tier,
                "mode7_xy": [wx, wy],
                "admission_state": "PROPOSAL_ONLY",
            }
        )

    nibble_bytes = pack_nibbles_v1(nibbles)
    bitmask_bytes = build_lsb0_bitmask_bytes_v1(active_ordinals, len(extractions))
    arrow_bundle = build_frozen_feature_batch_ipc_v1(
        rows=arrow_rows,
        workspace_revision=workspace_revision,
        active_ordinals=active_ordinals,
    )

    arpc_packet_bytes = encode_rpc_packet_v1(
        {
            "schema": "atlas.step1-obo-nibble-rpc.v1",
            "workspace_revision": workspace_revision,
            "snapshot_checksum": arrow_bundle.snapshot_checksum,
            "kv_index": kv_index,
            "dictionary_sha256": dictionary_sha256,
            "dictionary_scope": "COHORT_LOCAL_PROPOSAL_NOT_FROZEN_CROSS_COHORT",
            "nibble_hex": nibble_bytes.hex(),
            "bitmask_hex": bitmask_bytes.hex(),
            "tuples": baked_tuples,
            "canonical_authority": False,
        },
        compression=compression,
    )

    return Step1BakedBundleV1(
        schema="atlas.step1-obo-nibble-rpc.v1",
        workspace_revision=workspace_revision,
        kv_index=kv_index,
        nibble_bytes=nibble_bytes,
        bitmask_bytes=bitmask_bytes,
        lod_tiers=tuple(lod_tiers),
        mode7_world_coords=tuple(mode7_coords),
        arpc_packet_bytes=arpc_packet_bytes,
        arrow_bundle=arrow_bundle,
    )
