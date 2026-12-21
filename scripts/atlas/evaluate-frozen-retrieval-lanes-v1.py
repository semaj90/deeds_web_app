"""Compare existing frozen lexical/structural nominations on CPU. Fixture evidence only."""
import argparse
import hashlib
import json
import math
from pathlib import Path
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'python'))
sys.path.insert(0, str(ROOT))
from atlas_graph_runtime.real_graph_sage_fusion_v3 import compare_retrieval_lanes_v1


def sha(data):
    return hashlib.sha256(data).hexdigest()


LANES = {'bm25': 'lexical', 'symbol': 'structural'}
METRICS = {'mrr': 'reciprocalRank', 'recallAtKSplitTotal': 'recall', 'ndcgAtK': 'ndcg',
           'precisionAtK': 'precision', 'mapAtKSplitTotal': 'averagePrecision'}


def compare_fixture(result, candidates, queries, digest):
    ordinals = [{'ordinal': c['candidateOrdinal'], **{k: c[k] for k in
                ('candidateId', 'sourceRef', 'sourceRevision', 'workspaceRevision')}} for c in candidates]
    checksum = sha(json.dumps(ordinals, sort_keys=True, ensure_ascii=False, separators=(',', ':')).encode())
    sources = {c['candidateId']: c['sourceRef'] for c in candidates}
    if (len(sources) != len(candidates) or result['ordinalMapChecksum'] != checksum
            or any(c['candidateOrdinal'] != i or c['workspaceRevision'] != result['workspaceRevision']
                   for i, c in enumerate(candidates))):
        raise ValueError('FROZEN_ORDINAL_MAP_MISMATCH')
    ids = [q['caseId'] for q in queries]
    if len(set(ids)) != len(ids) or ids != [r['caseId'] for r in result['queries']]:
        raise ValueError('FROZEN_QUERY_ORDER_MISMATCH')
    rows, expected, no_answer = [], [], []
    for q, row in zip(queries, result['queries'], strict=True):
        positives, negatives = q['positiveCandidateIds'], q.get('hardNegativeCandidateIds', [])
        if (q['fixtureOnly'] is not True or q['relevanceLabelStatus'] != 'NOT_A_REVIEWED_GOLDEN_LABEL'
                or q['labelBasis'] != 'MANUAL_FIXTURE_EXPECTATION'
                or q['expectedOutcome'] != ('ANSWER_FOUND' if positives else 'NO_ANSWER')
                or row['expectedOutcome'] != q['expectedOutcome']
                or len(set(positives + negatives)) != len(positives + negatives)
                or not set(positives + negatives) <= sources.keys()):
            raise ValueError('FROZEN_JUDGMENTS_INVALID')
        rankings = {}
        for lane, key in LANES.items():
            item = row[key]
            ranked, count = item['rankedCandidateIdsAt10'], item['nominationCount']
            if (type(count) is not int or not 0 <= count <= len(candidates)
                    or not isinstance(ranked, list) or len(ranked) != min(10, count)
                    or len(set(ranked)) != len(ranked) or not set(ranked) <= sources.keys()
                    or ranked[:5] != item['topCandidateIds']):
                raise ValueError('FROZEN_RANKING_MISMATCH')
            rankings[lane] = ranked
        if not positives:
            no_answer.append({'queryId': q['caseId'], 'nominationsAt10': rankings,
                              'empty': {name: not values for name, values in rankings.items()}})
            continue
        expected.append(row)
        rows.append({'queryId': q['caseId'], 'stratum': q.get('stratum'),
                     'judgments': {i: int(i in positives) for i in positives + negatives},
                     'positiveSourceRefs': sorted({sources[i] for i in positives}),
                     'fixtureOnly': True, 'fixtureManifestSha256': digest, 'lanes': rankings})
    report = compare_retrieval_lanes_v1(rows, baseline_lane='bm25', challenger_lane='symbol',
                                        fixture_manifest_sha256=digest)
    for actual, node in zip(report['queries'], expected, strict=True):
        for lane, key in LANES.items():
            for metric, field in METRICS.items():
                if not math.isclose(actual['lanes'][lane]['metrics'][metric],
                                    node[key]['binaryMetricsAt10'][field], rel_tol=0, abs_tol=5.01e-7):
                    raise ValueError(f"FROZEN_METRIC_MISMATCH:{node['caseId']}:{lane}:{metric}")
    report.update({'manifestSha256': digest, 'workspaceRevision': result['workspaceRevision'],
                   'ordinalMapChecksum': checksum, 'candidateCount': len(candidates),
                   'metricParityChecks': len(rows) * len(LANES) * len(METRICS),
                   'labelStatus': 'MANUAL_FIXTURE_NOT_REVIEWED', 'excludedNoAnswerQueries': len(no_answer),
                   'noAnswerDiagnostics': no_answer, 'trainingEligible': False, 'writesPerformed': False})
    return report


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--release', required=True)
    parser.add_argument('--report-manifest-sha256', required=True)
    parser.add_argument('--output', required=True)
    args = parser.parse_args()
    release = (ROOT / args.release).resolve()
    release.relative_to(ROOT / 'frozen_corpus')
    output = (ROOT / args.output).resolve()
    output.relative_to(ROOT / '.tmp/review')
    manifest_bytes = (release / 'manifest.json').read_bytes()
    if sha(manifest_bytes) != args.report_manifest_sha256:
        raise ValueError('FROZEN_MANIFEST_PIN_MISMATCH')
    manifest = json.loads(manifest_bytes)
    artifacts = {}
    for name in ('queries.jsonl', 'candidates.jsonl', 'relations.jsonl'):
        data = (release / name).read_bytes()
        if sha(data) != manifest['artifacts'][name]['sha256']:
            raise ValueError('FROZEN_ARTIFACT_MISMATCH:' + name)
        if name != 'relations.jsonl':
            artifacts[name] = [json.loads(line) for line in data.splitlines()]
    result = json.loads(subprocess.check_output(['node', 'scripts/atlas/evaluate-frozen-symbol-lexical-structural-v1.mjs',
        '--release=' + str(release)], cwd=ROOT, text=True, encoding='utf8'))
    if (result['releaseManifestSha256'] != args.report_manifest_sha256
            or result['workspaceRevision'] != manifest['workspaceRevision']):
        raise ValueError('EVALUATOR_MANIFEST_MISMATCH')
    report = compare_fixture(result, artifacts['candidates.jsonl'], artifacts['queries.jsonl'],
                             args.report_manifest_sha256)
    output.parent.mkdir(parents=True, exist_ok=True)
    with output.open('x', encoding='utf8') as f:
        json.dump(report, f, indent=2, allow_nan=False)
        f.write('\n')
    print(json.dumps({'output': str(output), 'summary': report['summary'], 'sourceNdcgDelta': report['sourceNdcgDelta']}))


if __name__ == '__main__':
    main()
