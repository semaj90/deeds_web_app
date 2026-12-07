"""Offline stdlib contract tests; no services, CUDA or training required."""
import copy
import hashlib
import json
from dataclasses import replace
from pathlib import Path
import unittest
from atlas_compute.ranking_alignment_v1 import align_rows, build_ranking_dataset_manifest_v1, build_split_manifest_v1, manifest_digest, split_by_query

def row(q, key):
    return {
        "qid": q, "packet_key": key, "label": 1.0,
        "source_revision": "sr1", "workspace_revision": "wr1",
        "representation_revision": "rr1", "revision_status": "PROVEN",
        "semantic_similarity": 0.7,
    }

class RankingAlignmentTests(unittest.TestCase):
    def test_fixture_jsonl_is_synthetic_and_query_groups_stay_grouped(self):
        path = Path(__file__).parent / "fixtures" / "ranking_dataset_v1.jsonl"
        rows = [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]
        self.assertEqual(len(rows), 6)
        self.assertTrue(all(r["provenance_scope"] == "fixture_only" for r in rows))
        self.assertTrue(all(r["label_origin"] == "synthetic_fixture" for r in rows))
        aligned = align_rows(rows)
        partitions = split_by_query(aligned)
        query_sets = [set(r.qid for r in partition) for partition in partitions]
        self.assertFalse(query_sets[0] & query_sets[1] | query_sets[0] & query_sets[2] | query_sets[1] & query_sets[2])
        self.assertEqual(manifest_digest(aligned), manifest_digest(align_rows(reversed(rows))))

    def test_missing_label_rejected(self):
        r = row("q", "a")
        del r["label"]
        with self.assertRaisesRegex(ValueError, "LABEL_MISSING"):
            align_rows([r])

    def test_nonfinite_label_rejected(self):
        r = row("q", "a")
        r["label"] = float("nan")
        with self.assertRaisesRegex(ValueError, "LABEL_NONFINITE"):
            align_rows([r])

    def test_nonfinite_feature_rejected(self):
        r = row("q", "a")
        r["fts_score"] = float("inf")
        with self.assertRaisesRegex(ValueError, "FEATURE_NONFINITE:fts_score"):
            align_rows([r])

    def test_missing_feature_stays_masked(self):
        aligned = align_rows([row("q", "a")])[0]
        feature_index = ("exact_symbol_match", "fts_score", "semantic_similarity", "pagerank", "graph_distance", "hyperedge_overlap", "domain_confidence", "source_authority").index("pagerank")
        self.assertTrue(aligned.missing[feature_index])
        self.assertEqual(aligned.values[feature_index], 0.0)

    def test_alias_duplicate_of_same_canonical_candidate_rejected(self):
        first = row("q", "canonical-packet")
        alias = copy.deepcopy(first)
        alias["source_alias"] = "legacy-file-path-alias"
        with self.assertRaisesRegex(ValueError, "DUPLICATE"):
            align_rows([first, alias])

    def test_disconnected_graph_fact_cannot_supply_numeric_features(self):
        r = row("q", "a")
        r.update(graph_evidence_status="DISCONNECTED", graph_distance=0.0, hyperedge_overlap=1.0)
        with self.assertRaisesRegex(ValueError, "GRAPH_EVIDENCE_NOT_QUALIFIED"):
            align_rows([r])

    def test_equal_feature_and_label_rows_have_stable_identity_tie_order(self):
        rows = [row("q", "tie-b"), row("q", "tie-a")]
        aligned = align_rows(rows)
        self.assertEqual([r.candidate_key for r in aligned], ["tie-a", "tie-b"])
        self.assertEqual(manifest_digest(aligned), manifest_digest(align_rows(reversed(rows))))

    def test_stable_order_and_digest(self):
        a = align_rows([row("q2","b"), row("q1","a")])
        b = align_rows([row("q1","a"), row("q2","b")])
        self.assertEqual(a, b)
        self.assertEqual(manifest_digest(a), manifest_digest(b))

    def test_stale_rejected(self):
        r = row("q","a")
        r["revision_status"] = "STALE"
        with self.assertRaisesRegex(ValueError, "NOT_PROVEN"):
            align_rows([r])

    def test_duplicate_rejected(self):
        with self.assertRaisesRegex(ValueError, "DUPLICATE"):
            align_rows([row("q","a"), row("q","a")])

    def test_query_groups_disjoint(self):
        rows = align_rows([row(f"q{i}",f"q{i}-k{j}") for i in range(10) for j in range(2)])
        groups = split_by_query(rows)
        qsets = [set(r.qid for r in s) for s in groups]
        self.assertFalse(qsets[0] & qsets[1] | qsets[0] & qsets[2] | qsets[1] & qsets[2])
        self.assertEqual(sum(len(x) for x in groups), 20)

    def test_cross_query_candidate_revision_aliases_stay_in_one_split(self):
        first = row("q1", "canonical-packet")
        second = row("q2", "canonical-packet")
        second["source_revision"] = "sr2"
        aligned = align_rows([first, second] + [row(f"q{i}", f"unique-{i}") for i in range(3, 7)])
        partitions = split_by_query(aligned, seed=7)
        memberships = [
            {r.candidate_key for r in partition}
            for partition in partitions
        ]
        self.assertEqual(sum("canonical-packet" in group for group in memberships), 1)
        self.assertEqual(len({r.qid for r in partitions[0] if r.candidate_key == "canonical-packet"} | {r.qid for r in partitions[1] if r.candidate_key == "canonical-packet"} | {r.qid for r in partitions[2] if r.candidate_key == "canonical-packet"}), 2)

    def test_source_families_stay_in_one_split_when_required(self):
        source_rows = []
        for family_index in range(3):
            for query_index in range(2):
                qid = f"family-{family_index}-q{query_index}"
                for candidate_index in range(2):
                    item = row(qid, f"{qid}-p{candidate_index}")
                    item["source_family"] = f"fixture-family-{family_index}"
                    source_rows.append(item)

        aligned = align_rows(source_rows)
        partitions = split_by_query(aligned, seed=11, require_source_family_isolation=True)
        family_partitions = {
            family: [index for index, partition in enumerate(partitions) if any(r.source_family == family for r in partition)]
            for family in {r.source_family for r in aligned}
        }
        self.assertTrue(all(len(indices) == 1 for indices in family_partitions.values()))

    def test_source_family_isolation_rejects_missing_family(self):
        aligned = align_rows([row(f"q{i}", f"p{i}") for i in range(3)])
        with self.assertRaisesRegex(ValueError, "RANK_SOURCE_FAMILY_REQUIRED"):
            split_by_query(aligned, require_source_family_isolation=True)

    def test_split_manifest_is_deterministic_and_explicitly_unadmitted(self):
        source_rows = []
        for family_index in range(3):
            for query_index in range(2):
                qid = f"manifest-family-{family_index}-q{query_index}"
                for candidate_index in range(2):
                    item = row(qid, f"{qid}-p{candidate_index}")
                    item["source_family"] = f"fixture-family-{family_index}"
                    source_rows.append(item)

        def receipt(items):
            aligned = align_rows(items)
            partitions = split_by_query(aligned, seed=29, require_source_family_isolation=True)
            return build_split_manifest_v1(aligned, partitions, seed=29, source_family_isolation=True)

        first = receipt(source_rows)
        second = receipt(reversed(source_rows))
        self.assertEqual(first, second)
        self.assertEqual(first["canonical_admission"], "NOT_PROVEN")
        self.assertEqual(first["source_family_identity_status"], "UNVERIFIED_CALLER_INPUT")
        self.assertEqual(len(first["manifest_sha256"]), 64)

    def test_split_manifest_rejects_source_family_leakage(self):
        source_rows = []
        for qid, family in (("q-a1", "family-a"), ("q-a2", "family-a"), ("q-b", "family-b"), ("q-c", "family-c")):
            item = row(qid, f"candidate-{qid}")
            item["source_family"] = family
            source_rows.append(item)
        aligned = align_rows(source_rows)
        partitions = ((aligned[0],), (aligned[1],), tuple(aligned[2:]))
        with self.assertRaisesRegex(ValueError, "RANK_SPLIT_SOURCE_FAMILY_LEAKAGE"):
            build_split_manifest_v1(aligned, partitions, seed=7, source_family_isolation=True)

    def test_split_manifest_rejects_missing_rows(self):
        aligned = align_rows([row(f"q{i}", f"p{i}") for i in range(4)])
        with self.assertRaisesRegex(ValueError, "RANK_SPLIT_PARTITION_COVERAGE"):
            build_split_manifest_v1(aligned, ((aligned[0],), (aligned[1],), (aligned[2],)), seed=7, source_family_isolation=False)

    def test_split_manifest_rejects_row_content_changed_after_alignment(self):
        aligned = align_rows([row(f"q{i}", f"p{i}") for i in range(4)])
        changed = replace(aligned[0], label=0.0)
        partitions = ((changed,), (aligned[1],), tuple(aligned[2:]))
        with self.assertRaisesRegex(ValueError, "RANK_SPLIT_ROW_CONTENT_MISMATCH"):
            build_split_manifest_v1(aligned, partitions, seed=7, source_family_isolation=False)

    def test_dataset_manifest_binds_schema_revisions_splits_and_stays_unadmitted(self):
        source_rows = []
        for family_index in range(3):
            for query_index in range(2):
                qid = f"dataset-family-{family_index}-q{query_index}"
                for candidate_index in range(2):
                    item = row(qid, f"{qid}-p{candidate_index}")
                    item["source_family"] = f"fixture-family-{family_index}"
                    source_rows.append(item)
        aligned = align_rows(source_rows)
        partitions = split_by_query(aligned, seed=31, require_source_family_isolation=True)
        manifest = build_ranking_dataset_manifest_v1(
            aligned,
            partitions,
            seed=31,
            source_family_isolation=True,
            exclusion_counts={"rejected_before_alignment": 0},
        )

        self.assertEqual(manifest["schema"], "atlas.ranking-dataset-manifest.v1")
        self.assertEqual(manifest["canonical_admission"], "NOT_PROVEN")
        self.assertEqual(manifest["provenance"]["source_binding_status"], "UNVERIFIED_CALLER_INPUT")
        self.assertEqual(manifest["exclusion_counts"], {"rejected_before_alignment": 0})
        self.assertIsNone(manifest["artifact_path"])
        self.assertFalse(manifest["artifact_written"])
        self.assertEqual(len(manifest["candidate_revision_records"]), len(aligned))
        checksum_payload = {key: value for key, value in manifest.items() if key != "manifest_sha256"}
        expected_checksum = hashlib.sha256(json.dumps(checksum_payload, sort_keys=True, separators=(",", ":")).encode("utf-8")).hexdigest()
        self.assertEqual(manifest["manifest_sha256"], expected_checksum)

    def test_dataset_manifest_rejects_invalid_exclusion_counts(self):
        aligned = align_rows([row(f"q{i}", f"p{i}") for i in range(3)])
        partitions = tuple((candidate,) for candidate in aligned)
        with self.assertRaisesRegex(ValueError, "RANK_EXCLUSION_COUNT_INVALID"):
            build_ranking_dataset_manifest_v1(
                aligned,
                partitions,
                seed=7,
                source_family_isolation=False,
                exclusion_counts={"invalid": -1},
            )

if __name__ == "__main__":
    unittest.main()
