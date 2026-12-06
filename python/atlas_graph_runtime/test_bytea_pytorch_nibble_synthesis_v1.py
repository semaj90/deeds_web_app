import numpy as np
import pytest
import torch

from python.atlas_graph_runtime.eg2_mrl_latent_sparse_mlp_bridge_v1 import (
    pack_nibble_bitset_bytea_v1,
    pack_vectors_bytea_v1,
    unpack_nibble_bitset_torch_v1,
    unpack_vectors_bytea_torch_v1,
    unpack_vectors_bytea_v1,
)


def test_lb21_bytea_torch_frombuffer_parity() -> None:
    rng = np.random.default_rng(7)
    vecs = rng.normal(size=(4, 64)).astype(np.float32)
    blob = pack_vectors_bytea_v1(vecs, use_fp16=True)
    np_out = unpack_vectors_bytea_v1(blob)
    pt_out = unpack_vectors_bytea_torch_v1(blob)
    assert pt_out.dtype == torch.float32
    assert pt_out.shape == (4, 64)
    assert np.allclose(pt_out.numpy(), np_out, atol=1e-6)


def test_pnb1_nibble_bitset_roundtrip_and_fail_closed() -> None:
    nibbles = [0, 15, 7, 3, 12, 9, 5]  # odd count checks zeroed high nibble
    flags = [True, False, True, True, False, False, True, False, True]  # 9 bits checks zeroed tail bits
    blob = pack_nibble_bitset_bytea_v1(nibbles, flags)
    decoded = unpack_nibble_bitset_torch_v1(blob)

    assert decoded["canonicalAuthority"] is False
    assert decoded["nibbles"].dtype == torch.uint8
    assert decoded["nibbles"].tolist() == nibbles
    assert decoded["flags"].dtype == torch.bool
    assert decoded["flags"].tolist() == flags
    assert len(decoded["sha256"]) == 64

    # Corrupt one byte in body -> must fail closed on SHA-256 mismatch
    corrupted = bytearray(blob)
    corrupted[-1] ^= 0x01
    with pytest.raises(ValueError, match="PNB1_SHA256_MISMATCH"):
        unpack_nibble_bitset_torch_v1(bytes(corrupted))
