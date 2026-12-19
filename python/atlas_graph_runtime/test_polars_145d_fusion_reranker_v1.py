import unittest
import numpy as np
import polars as pl

from python.atlas_graph_runtime.polars_145d_fusion_reranker_v1 import (
    assemble_fusion_145d_polars_v1,
    benchmark_graphsage_vs_gatv2_145d_v1,
    fit_spherical_kmeans_shards_v1,
    route_query_to_kmeans_shards_v1,
    train_and_eval_xgboost_145d_challenger_v1,
)


def _make_synthetic_frames(n: int = 40):
    rng = np.random.default_rng(123)
    ids = [f"cand-{i:03d}" for i in range(n)]
    labels = {cid: int(i % 4 == 0) for i, cid in enumerate(ids)}

    pfb1 = np.zeros((n, 13), dtype=np.float32)
    ae = rng.normal(0, 0.3, size=(n, 64)).astype(np.float32)
    ctx = rng.normal(0, 0.2, size=(n, 4)).astype(np.float32)
    sage = rng.normal(0, 0.3, size=(n, 64)).astype(np.float32)
    gatv2 = rng.normal(0, 0.3, size=(n, 64)).astype(np.float32)

    for i, cid in enumerate(ids):
        if labels[cid] == 1:
            pfb1[i, 0] = 1.0  # symbol exact match signal
            gatv2[i, 0] = 2.0  # query-conditioned attention boost

    pfb1_df = pl.DataFrame({"candidate_id": ids, "ordinal": list(range(n)), "pfb1_13": pfb1.tolist()})
    ae_df = pl.DataFrame({"candidate_id": ids, "ae_64": ae.tolist()})
    ctx_df = pl.DataFrame({"candidate_id": ids, "context_4": ctx.tolist()})
    sage_df = pl.DataFrame({"candidate_id": ids, "graph_recipe": ["GraphSAGE64"] * n, "graph_64": sage.tolist()})
    gat_df = pl.DataFrame({"candidate_id": ids, "graph_recipe": ["GATv2-64"] * n, "graph_64": gatv2.tolist()})
    return ids, labels, pfb1_df, ae_df, ctx_df, sage_df, gat_df


class TestPolars145DFusionReranker(unittest.TestCase):
    def test_polars_145d_assembly_and_recipe_guard(self):
        ids, _, pfb1_df, ae_df, ctx_df, sage_df, gat_df = _make_synthetic_frames(20)
        res = assemble_fusion_145d_polars_v1(pfb1_df, sage_df, ae_df, ctx_df, graph_recipe="GraphSAGE64")
        self.assertEqual(res["shape"], [20, 145])
        self.assertEqual(res["canonicalAuthority"], False)
        self.assertTrue(res["matrixSha256"].startswith("sha256:"))

        with self.assertRaisesRegex(ValueError, "GRAPH_RECIPE_MISMATCH"):
            assemble_fusion_145d_polars_v1(pfb1_df, gat_df, ae_df, ctx_df, graph_recipe="GraphSAGE64")

    def test_held_out_leakage_refused_and_benchmark_runs(self):
        ids, labels, pfb1_df, ae_df, ctx_df, sage_df, gat_df = _make_synthetic_frames(40)
        train_ids = ids[:28]
        eval_ids = ids[28:]

        bench = benchmark_graphsage_vs_gatv2_145d_v1(
            pfb1_df, ae_df, ctx_df, sage_df, gat_df, labels, train_ids, eval_ids
        )
        self.assertEqual(bench["status"], "CHALLENGER_ONLY")
        self.assertEqual(bench["canonicalAuthority"], False)
        self.assertGreaterEqual(bench["results"]["GATv2-64"]["mrr"], 0.5)

        tr = assemble_fusion_145d_polars_v1(
            pfb1_df.filter(pl.col("candidate_id").is_in(train_ids)),
            sage_df, ae_df, ctx_df, graph_recipe="GraphSAGE64",
        )
        y = np.array([labels[c] for c in tr["candidateIds"]], dtype=np.int32)
        with self.assertRaisesRegex(ValueError, "HELD_OUT_LEAKAGE_DETECTED"):
            train_and_eval_xgboost_145d_challenger_v1(
                tr["matrix"], y, tr["candidateIds"],
                tr["matrix"], y, tr["candidateIds"],
            )

    def test_spherical_kmeans_coarse_shard_routing(self):
        rng = np.random.default_rng(7)
        c0 = rng.normal(loc=[3.0, 0.0, 0.0, 0.0], scale=0.1, size=(12, 4)).astype(np.float32)
        c1 = rng.normal(loc=[0.0, 3.0, 0.0, 0.0], scale=0.1, size=(12, 4)).astype(np.float32)
        vecs = np.vstack([c0, c1])
        fitted = fit_spherical_kmeans_shards_v1(vecs, num_clusters=2)
        self.assertEqual(fitted["canonicalAuthority"], False)
        self.assertEqual(fitted["retrievalVote"], False)
        self.assertEqual(fitted["centroids"].shape, (2, 4))

        probe = route_query_to_kmeans_shards_v1(
            np.array([1.0, 0.2, 0.0, 0.0], dtype=np.float32),
            fitted["centroids"],
            probe_clusters=2,
        )
        self.assertEqual(probe["canonicalAuthority"], False)
        self.assertEqual(probe["retrievalVote"], False)
        self.assertEqual(len(probe["clusterIds"]), 2)
        self.assertEqual(probe["clusterIds"][0], fitted["assignments"][0])

    def test_spherical_kmeans_plus_plus_is_deterministic(self):
        vectors = np.random.default_rng(42).normal(size=(32, 8)).astype(np.float32)
        a = fit_spherical_kmeans_shards_v1(vectors, num_clusters=4, initialization="kmeans++")
        b = fit_spherical_kmeans_shards_v1(vectors, num_clusters=4, initialization="kmeans++")
        np.testing.assert_array_equal(a["assignments"], b["assignments"])
        np.testing.assert_allclose(np.linalg.norm(a["centroids"], axis=1), 1, atol=1e-6)
        with self.assertRaisesRegex(ValueError, "INITIALIZATION_UNSUPPORTED"):
            fit_spherical_kmeans_shards_v1(vectors, initialization="unknown")


if __name__ == "__main__":
    unittest.main()
