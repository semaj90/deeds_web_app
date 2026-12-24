import pytest

km = pytest.importorskip("atlas_kmeans_candidates_v1")
pytest.importorskip("sklearn")

ITEMS = [{"id": i, "vector": v} for i, v in [("a", [1, 0]), ("b", [0.99, 0.05]), ("c", [0, 1]), ("d", [0.05, 0.99])]]


def run(items, k=2):
    return km.cluster_candidates(km.ClusterCandidatesRequest(items=items, k=k))


def test_groups_and_input_order_independence():
    out = run(ITEMS)
    assert [r["cluster"] for r in out["results"]] == [0, 0, 1, 1]
    assert [c["id"] for c in out["results"][0]["candidates"]] == ["b"]
    assert out["canonical_authority"] is False
    assert run(list(reversed(ITEMS))) == out


@pytest.mark.parametrize("bad", [
    ITEMS[:1] + ITEMS[:1],
    ITEMS[:1] + [{"id": "z", "vector": [0, 0]}],
    ITEMS[:1] + [{"id": "z", "vector": [1, 0, 0]}],
])
def test_rejects_unusable_input(bad):
    with pytest.raises(ValueError):
        run(bad)
