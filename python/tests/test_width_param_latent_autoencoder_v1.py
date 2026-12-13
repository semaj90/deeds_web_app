import numpy as np
import pytest

from atlas_compute.width_param_latent_autoencoder_v1 import (
    WidthParamAutoencoder, WidthParamConfig, dequantize_int8, mrl_prefix,
    quantize_int8, quantized_matrix_checksum, train_width_param,
)


def _data(n=64, seed=1):
    rng = np.random.default_rng(seed)
    v = rng.standard_normal((n, 768)).astype(np.float32)
    return v / np.linalg.norm(v, axis=1, keepdims=True)


def test_prefix_is_normalized_and_rejects_bad_input():
    p = mrl_prefix(_data(), 256)
    assert p.shape == (64, 256)
    assert np.allclose(np.linalg.norm(p, axis=1), 1.0, atol=1e-5)
    with pytest.raises(ValueError, match="UNSUPPORTED_MRL_WIDTH"):
        mrl_prefix(_data(), 384)
    with pytest.raises(ValueError, match="N_X_768"):
        mrl_prefix(_data()[:, :512], 256)
    z = _data(); z[3, :128] = 0.0
    with pytest.raises(ValueError, match="ZERO_NORM"):
        mrl_prefix(z, 128)
    bad = _data(); bad[0, 0] = np.nan
    with pytest.raises(ValueError):
        mrl_prefix(bad, 512)


def test_int8_roundtrip_preserves_direction():
    p = mrl_prefix(_data(), 512)
    codes, scales = quantize_int8(p)
    assert codes.dtype == np.int8 and codes.min() >= -127
    back = dequantize_int8(codes, scales)
    cos = (back * p).sum(axis=1)
    assert cos.min() > 0.999


def test_checksum_is_deterministic_and_content_bound():
    c, s = quantize_int8(mrl_prefix(_data(), 256))
    assert quantized_matrix_checksum(c, s) == quantized_matrix_checksum(c.copy(), s.copy())
    c2 = c.copy(); c2[0, 0] ^= 1
    assert quantized_matrix_checksum(c2, s) != quantized_matrix_checksum(c, s)


def test_model_shapes_and_nesting():
    import torch
    m = WidthParamAutoencoder(WidthParamConfig(input_width=256))
    out = m(torch.randn(8, 256))
    assert out["latent_128"].shape == (8, 128) and out["latent_64"].shape == (8, 64)
    assert torch.allclose(out["latent_128"].norm(dim=1), torch.ones(8), atol=1e-4)
    with pytest.raises(ValueError, match="INPUT_WIDTH_MISMATCH"):
        m.encode(torch.randn(8, 512))
    assert m.canonical_authority is False


def test_config_rejects_unsupported_width():
    with pytest.raises(ValueError):
        WidthParamConfig(input_width=768)


def test_training_smoke_reduces_loss_and_is_non_canonical():
    c, s = quantize_int8(mrl_prefix(_data(256), 128))
    r = train_width_param(c, s, WidthParamConfig(input_width=128), epochs=8)
    assert r["lastLoss"] < r["firstLoss"]
    assert r["canonicalAuthority"] is False and r["writesPerformed"] is False
    assert r["architectureRevision"] == "atlas.latent-ae.mrl128-int8-challenger.v1"
    with pytest.raises(ValueError, match="CODES_WIDTH_MISMATCH"):
        train_width_param(c, s, WidthParamConfig(input_width=256))
