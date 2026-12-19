import copy
import json
import unittest

from atlas_graph_runtime.frozen_learning_views_v1 import (
    _sha256_json, project_frozen_learning_views_v1, score_selection_v1,
)


def corpus():
    splits = {}
    for split in ("train", "val", "held_out"):
        splits[split] = [{"queryId": split, "queryText": "Find evidence", "bundleChecksum": "sha256:" + "a" * 64,
                          "candidateContext": [{"chunkId": split, "sourceRef": split + ".py", "sourceRevision": "r1", "text": split + " actual quote"}],
                          "expectedChunkId": split, "expectedGrade": 3, "expectedQuote": "actual"}]
    return {"schema": "atlas.gepa-frozen-corpus.v1", "canonicalAuthority": False,
            "writesPerformed": False, "hiddenStatePersisted": False, "splits": splits,
            "counts": {k: 1 for k in splits}, "corpusChecksum": _sha256_json(splits)}


def project(c):
    return project_frozen_learning_views_v1(c, expected_corpus_checksum=c["corpusChecksum"])


def rehash(c):
    c["corpusChecksum"] = _sha256_json(c["splits"])
    return c


class TestFrozenLearningViews(unittest.TestCase):
    def test_same_targets_and_splits(self):
        c = corpus()
        before = copy.deepcopy(c)
        v = project(c)
        self.assertEqual(c, before)
        self.assertEqual(v, project(c))
        self.assertFalse(v["trainingEligible"])
        self.assertFalse(v["promotionAllowed"])
        for split in c["splits"]:
            s, g = v["sft"][split][0], v["gepa"][split][0]
            self.assertEqual(s["completion"][0]["content"], g["expected_selection_json"])
            self.assertNotIn("expectedChunkId", g["request_json"])
            self.assertNotIn("expectedGrade", s["prompt"][0]["content"])
            self.assertEqual(v["queryIds"][split], [split])

    def test_checksum_tamper(self):
        c = corpus()
        c["splits"]["train"][0]["queryText"] = "changed"
        with self.assertRaisesRegex(ValueError, "CHECKSUM_MISMATCH"):
            project(c)

    def test_distractor_cross_split_leakage(self):
        c = corpus()
        c["splits"]["held_out"][0]["candidateContext"].append(c["splits"]["train"][0]["candidateContext"][0])
        with self.assertRaisesRegex(ValueError, "SOURCE_LEAKAGE"):
            project(rehash(c))

    def test_invalid_quote(self):
        c = corpus()
        c["splits"]["train"][0]["expectedQuote"] = "invented"
        with self.assertRaisesRegex(ValueError, "GOLD_QUOTE"):
            project(rehash(c))

    def test_aliased_chunk_content_cannot_cross_splits(self):
        c = corpus()
        c["splits"]["held_out"][0]["candidateContext"][0]["text"] = c["splits"]["train"][0]["candidateContext"][0]["text"]
        with self.assertRaisesRegex(ValueError, "CONTENT_LEAKAGE"):
            project(rehash(c))

    def test_zero_grade_abstention(self):
        c = corpus()
        c["splits"]["train"][0]["expectedGrade"] = 0
        v = project(rehash(c))
        self.assertEqual(json.loads(v["gepa"]["train"][0]["expected_selection_json"]), {"chunkId": None, "quote": ""})

    def test_metric(self):
        target = '{"chunkId":"a","quote":"exact"}'
        self.assertEqual(score_selection_v1(target, target), 1.0)
        self.assertEqual(score_selection_v1(target, '{"chunkId":"b","quote":"exact"}'), 0.0)
        self.assertEqual(score_selection_v1(target, 'not json'), 0.0)

    def test_duplicate_query(self):
        c = corpus()
        c["splits"]["held_out"][0]["queryId"] = "train"
        with self.assertRaisesRegex(ValueError, "QUERY_ID_INVALID_OR_DUPLICATE"):
            project(rehash(c))

    def test_fixture_cannot_enable_training(self):
        c = corpus()
        c.update(fixtureOnly=True, trainingEligible=True, productionAdmission=True)
        self.assertFalse(project(c)["trainingEligible"])


if __name__ == "__main__":
    unittest.main()
