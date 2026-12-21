import pytest

from atlas_graph_runtime.real_graph_sage_fusion_v3 import compare_retrieval_lanes_v1


def query():
    return {'queryId': 'q1', 'reviewReceipt': 'fixture-review', 'traceReceipt': 'fixture-trace',
            'positiveSourceRefs': ['src/a'], 'judgments': {'a': 3, 'b': 1, 'c': 0},
            'lanes': {'bm25': ['c', 'b'], 'hybrid': ['unknown', 'a']}}


def test_distinct_nominations_use_full_judgments_and_count_unknowns():
    result = compare_retrieval_lanes_v1([query()], baseline_lane='bm25', challenger_lane='hybrid')
    assert result['summary']['hybrid']['unjudgedAtK'] == 1
    assert result['summary']['hybrid']['recallAtKSplitTotal'] == .5
    assert result['summary']['hybrid']['ndcgAtK'] > result['summary']['bm25']['ndcgAtK']
    assert result['sourceNdcgDelta']['ci95'] is None
    assert not result['promotionEligible']


def test_empty_lane_and_invalid_identity():
    q = query()
    q['lanes']['hybrid'] = []
    result = compare_retrieval_lanes_v1([q], baseline_lane='bm25', challenger_lane='hybrid')
    assert result['summary']['hybrid']['ndcgAtK'] == 0
    q['lanes']['hybrid'] = ['a', 'a']
    with pytest.raises(ValueError, match='IDENTITY_INVALID'):
        compare_retrieval_lanes_v1([q], baseline_lane='bm25', challenger_lane='hybrid')
    with pytest.raises(ValueError, match='PROVENANCE_INVALID'):
        compare_retrieval_lanes_v1([{**query(), 'reviewReceipt': None}], baseline_lane='bm25', challenger_lane='hybrid')


def test_fixture_pin_is_distinct_from_review_and_rank_six_is_measured():
    pin = 'a' * 64
    fixture = {'queryId': 'case', 'fixtureOnly': True, 'fixtureManifestSha256': pin,
               'judgments': {'hit': 1, 'miss': 1},
               'lanes': {'bm25': ['a', 'b', 'c', 'd', 'e', 'hit'], 'symbol': []}}
    options = dict(baseline_lane='bm25', challenger_lane='symbol')
    result = compare_retrieval_lanes_v1([fixture], **options, fixture_manifest_sha256=pin)
    assert result['fixtureOnly'] and not result['promotionEligible']
    assert result['summary']['bm25']['mrr'] == pytest.approx(1 / 6, abs=1e-6)
    assert result['summary']['bm25']['mapAtKSplitTotal'] == pytest.approx(1 / 12, abs=1e-6)
    assert result['queries'][0]['relevantLostAtK'] == ['hit']
    assert result['summary']['symbol']['emptyAnswerNominations'] == 1
    for invalid_pin in (None, 'b' * 64, 'short'):
        with pytest.raises(ValueError, match='INVALID'):
            compare_retrieval_lanes_v1([fixture], **options, fixture_manifest_sha256=invalid_pin)
    with pytest.raises(ValueError, match='PROVENANCE_INVALID'):
        compare_retrieval_lanes_v1([{**query(), 'reviewReceipt': 'MANUAL_FIXTURE_NOT_REVIEWED'}],
                                   baseline_lane='bm25', challenger_lane='hybrid')


def test_pinned_node_rankings_are_replayed_and_fail_closed_on_drift():
    import json
    from pathlib import Path
    import runpy
    import subprocess

    root = Path(__file__).resolve().parents[2]
    fixture = next((root / 'frozen_corpus/atlas-symbol-domain-fixture-v1').glob(
        'workspace-*/definition-34847c8b*-ast-314d68d*'))
    runner = runpy.run_path(str(root / 'scripts/atlas/evaluate-frozen-retrieval-lanes-v1.py'))
    digest = '8785dfb2df50d099bce661b0288836e6775f212f599474499b0a85f99d0009fb'
    result = json.loads(subprocess.check_output(['node', 'scripts/atlas/evaluate-frozen-symbol-lexical-structural-v1.mjs',
                                                '--release=' + str(fixture)], cwd=root))
    assert result['releaseManifestSha256'] == digest
    def read(name):
        return [json.loads(line) for line in (fixture / name).read_bytes().splitlines()]
    candidates, queries = read('candidates.jsonl'), read('queries.jsonl')
    compare = runner['compare_fixture']
    report = compare(result, candidates, queries, digest)
    assert report['metricParityChecks'] == 100 and len(report['noAnswerDiagnostics']) == 1
    with pytest.raises(ValueError, match='QUERY_ORDER'):
        compare(result, candidates, queries[::-1], digest)
    with pytest.raises(ValueError, match='ORDINAL_MAP'):
        compare(result, candidates[::-1], queries, digest)
    lexical = result['queries'][0]['lexical']
    lexical['binaryMetricsAt10']['recall'] = -1
    with pytest.raises(ValueError, match='METRIC_MISMATCH'):
        compare(result, candidates, queries, digest)
    lexical['rankedCandidateIdsAt10'].pop()
    with pytest.raises(ValueError, match='RANKING_MISMATCH'):
        compare(result, candidates, queries, digest)
