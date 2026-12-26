"""Per-lane scores for the ACEPKT-17 canary, read from the graded checklist. Writes nothing.

PROPOSAL_ONLY diagnosis, not a quality gate. Relevance is per file: a file takes the
highest grade of any of its windows in the checklist. Ranks come from the source lists,
not from the pool's laneRanks (those lost some best lexical ranks).

Lane completeness:
  lexical_v2       top 10 chunks per task
  fused_bm25_eg2   top 5 files per task
  bm25, eg2        only files that reached the fused top 5; other positions are UNKNOWN
"""
import argparse
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
REVIEW = ROOT / '.tmp' / 'review'
GRADE = re.compile(r'^grade:[ \t]*(\S*)[ \t]*<!-- (\d+) ([0-9a-f]{12}) -->', re.M)


def load(path):
    return [json.loads(line) for line in path.read_text(encoding='utf-8').splitlines() if line.strip()]


def same_file(a, b):
    return a == b or a == 'sveltekit-frontend/' + b or b == 'sveltekit-frontend/' + a


def score(ranked, grades, k):
    """ranked: {rank: sourceRef}. A rank absent from the mapping is unknown, not a miss."""
    out = {'relevant': 0, 'direct': 0, 'irrelevant': 0, 'unjudged': 0, 'unknown': 0}
    for rank in range(1, k + 1):
        ref = ranked.get(rank)
        if ref is None:
            out['unknown'] += 1
            continue
        grade = next((g for f, g in grades.items() if same_file(f, ref)), None)
        if grade is None:
            out['unjudged'] += 1
        elif grade == 0:
            out['irrelevant'] += 1
        else:
            out['relevant'] += 1
            out['direct'] += grade == 2
    return out


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--sheet', type=Path, default=REVIEW / 'acepkt17-canary-merged-checklist-v1.md')
    args = parser.parse_args()
    found = GRADE.findall(args.sheet.read_text(encoding='utf-8'))
    bad = [g for g, _, _ in found if g not in ('', '0', '1', '2')]
    if bad:
        raise SystemExit(f'INVALID_GRADE: {bad[:3]}; use 0, 1, 2 or blank')
    typed = {(int(i), digest): int(g) for g, i, digest in found if g}

    pool = load(REVIEW / 'acepkt17-canary-merged-pool-v1.jsonl')
    lexical = {r['taskGroupId']: r['candidates'] for r in load(ROOT / 'docs/reports/reviewed-task-eval-set-v2.jsonl')}
    fused = {g['taskGroupId']: g['candidates'] for g in json.loads(
        (REVIEW / 'acepkt17-fused-bm25-eg2-pool-v1.json').read_text(encoding='utf-8'))['groups']}

    groups = []
    for index, row in enumerate(pool, 1):
        grades, controls, graded = {}, {}, 0
        for cand in row['candidates']:
            grade = typed.get((index, cand['spanSha256'][:12]))
            if grade is None:
                continue
            graded += 1
            ref = cand['sourceRef']
            grades[ref] = max(grade, grades.get(ref, 0))
            if cand.get('control'):
                controls[ref] = grade
        task = row['taskGroupId']
        files = fused.get(task, [])
        lanes = {
            'lexical_v2': {i: c['sourceRef'] for i, c in enumerate(lexical[task], 1)},
            'fused_bm25_eg2': {i: c['sourceRef'] for i, c in enumerate(files, 1)},
            'bm25': {c['bm25Rank']: c['sourceRef'] for c in files if c.get('bm25Rank')},
            'eg2': {c['eg2Rank']: c['sourceRef'] for c in files if c.get('eg2Rank')},
        }
        groups.append({
            'group': row['canaryGroupNumber'], 'taskGroupId': task,
            'graded': graded, 'candidates': len(row['candidates']),
            'controlGrades': controls,
            'lanes': {name: {f'at{k}': score(ranked, grades, k) for k in (3, 5)}
                      for name, ranked in lanes.items()},
        })
    print(json.dumps({'status': 'PROPOSAL_ONLY_DIAGNOSTIC', 'graded': len(typed),
                      'candidates': sum(g['candidates'] for g in groups), 'groups': groups}, indent=1))


if __name__ == '__main__':
    main()
