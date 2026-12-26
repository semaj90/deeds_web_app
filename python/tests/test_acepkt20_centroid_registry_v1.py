from __future__ import annotations

import pytest

from python.atlas_compute.acepkt20_centroid_registry_v1 import (
    bind_centroid_for_cache_use_v1,
    verify_centroid_owners_present_v1,
)


def test_acepkt20_recovers_all_three_centroid_owners_and_enforces_cache_bindings() -> None:
    recovery = verify_centroid_owners_present_v1()
    assert recovery["allOwnersVerified"] is True
    assert set(recovery["owners"].keys()) == {"som", "kmeans", "emeans"}
    for info in recovery["owners"].values():
        assert info["exists"] is True
        assert info["missingSymbols"] == []
        assert str(info["fileSha256"]).startswith("sha256:")

    desc = bind_centroid_for_cache_use_v1(
        family="som",
        centroid_id="som20x20:cell_4_12",
        model_revision="google/embeddinggemma-2@eg2-trt-rtx-v1",
        dimension=768,
        topology_revision="sha256:" + "1" * 64,
        artifact_checksum="sha256:" + "2" * 64,
    )
    assert desc["utf8Bytes"] <= 4096
    assert desc["containsRawVectors"] is False
    assert desc["canonicalAuthority"] is False
    assert desc["writesPerformed"] is False

    # Fail closed on missing topology revision or raw vectors
    with pytest.raises(ValueError, match="CENTROID_BINDING_INVALID_SHA256:topology_revision"):
        bind_centroid_for_cache_use_v1(
            family="kmeans",
            centroid_id="km:0",
            model_revision="google/embeddinggemma-2",
            dimension=768,
            topology_revision="not-a-sha",
            artifact_checksum="sha256:" + "2" * 64,
        )
    with pytest.raises(ValueError, match="CENTROID_DESCRIPTOR_FORBIDDEN_FIELD:vector"):
        bind_centroid_for_cache_use_v1(
            family="emeans",
            centroid_id="em:0",
            model_revision="google/embeddinggemma-2",
            dimension=768,
            topology_revision="sha256:" + "1" * 64,
            artifact_checksum="sha256:" + "2" * 64,
            extra_metadata={"vector": [0.1, 0.2]},
        )
