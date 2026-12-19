import numpy as np
import pytest

from atlas_graph_runtime.pfb1_int4_cosine_reference_v1 import (
    encode_int4_reference_v1, score_int4_reference_v1, bind_int4_reference_v1, score_bound_int4_reference_v1,
)


def test_int4_reconstruction_is_approximate_and_scoped():
    rng = np.random.default_rng(17)
    x = rng.normal(size=(12, 768)).astype(np.float32)
    packet, scales = encode_int4_reference_v1(x, feature_map_rev=7)
    scores = score_int4_reference_v1(packet, scales, x[0], feature_map_rev=7)
    exact = (x @ x[0]) / (np.linalg.norm(x, axis=1) * np.linalg.norm(x[0]))
    assert scores.shape == (12,)
    assert np.max(np.abs(scores - exact)) < 0.04
    with pytest.raises(ValueError, match="FEATURE_MAP_REV_MISMATCH"):
        score_int4_reference_v1(packet, scales, x[0], feature_map_rev=8)
    with pytest.raises(ValueError, match="SCALE_INVALID"):
        score_int4_reference_v1(packet, scales * 0, x[0], feature_map_rev=7)
    with pytest.raises(ValueError, match="QUERY_INVALID"):
        score_int4_reference_v1(packet, scales, np.zeros(768, dtype=np.float32), feature_map_rev=7)


def test_bound_reference_rejects_scale_and_identity_substitution():
    x = np.array([[1, 2, 3], [3, 1, 2]], dtype=np.float32)
    packet, scales = encode_int4_reference_v1(x, feature_map_rev=1)
    identity = dict(representation_id="diagnostic", source_revision="sha256:" + "a" * 64,
                    ordinal_map_sha256="b" * 64)
    binding = bind_int4_reference_v1(packet, scales, feature_map_rev=1, **identity)
    assert score_bound_int4_reference_v1(packet, scales, x[0], binding=binding, **identity).shape == (2,)
    with pytest.raises(ValueError, match="BINDING_MISMATCH"):
        score_bound_int4_reference_v1(packet, scales * 2, x[0], binding=binding, **identity)
    with pytest.raises(ValueError, match="BINDING_MISMATCH"):
        score_bound_int4_reference_v1(packet, scales, x[0], binding=binding,
                                     **{**identity, "ordinal_map_sha256": "c" * 64})
