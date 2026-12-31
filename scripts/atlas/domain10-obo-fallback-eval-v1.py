"""Read-only, DEV split only: if the intent domain is general or a language, use the single matched ATLASDOM term.

Usage (repo root): py -3.13 scripts/atlas/domain10-obo-fallback-eval-v1.py IN.json OUT.json
"""
import collections, hashlib, json, sys

in_path, out_path = sys.argv[1:3]
raw = open(in_path, 'rb').read()
rows = [r for r in json.loads(raw)['rows'] if r['split'].upper() == 'DEV']


def fallback(intent):
    guess = intent['domain_candidates'][0]['concept_id']
    if guess != 'ATLASDOM:general' and not guess.startswith('ATLASLANG:'):
        return guess
    matched = {t.split('.')[0] for t in intent['obo_taxonomy_proposal']['matchedTermIds'] if t.startswith('ATLASDOM:')}
    matched.discard('ATLASDOM:general')
    # Two or more different domains: no rule for choosing, so keep the original guess.
    return matched.pop() if len(matched) == 1 else guess


out = []
for r in rows:
    before = r['step1QueryIntent']['domain_candidates'][0]['concept_id']
    out.append({'queryId': r['queryId'], 'expected': r['expectedDomain'], 'before': before,
                'after': fallback(r['step1QueryIntent'])})


def score(key):
    scored = [r for r in out if r['expected'] != 'ABSTAIN']
    return {'correct': sum(r[key] == r['expected'] for r in scored),
            'general': sum(r[key] == 'ATLASDOM:general' for r in scored), 'of': len(scored)}


result = {'schema': 'atlas.domain10-obo-fallback-eval.v1', 'status': 'DIAGNOSTIC_ONLY', 'split': 'DEV',
          'inputSha256': hashlib.sha256(raw).hexdigest(), 'before': score('before'), 'after': score('after'),
          'changed': [r for r in out if r['before'] != r['after']],
          'stillWrong': [r for r in out if r['after'] != r['expected'] and r['expected'] != 'ABSTAIN']}
with open(out_path, 'x', encoding='utf-8') as fh:
    json.dump(result, fh, indent=1)
print(json.dumps({k: result[k] for k in ('before', 'after')}))
for k in ('changed', 'stillWrong'):
    print(k)
    for r in result[k]:
        print('  ', r['queryId'], r['expected'], '|', r['before'], '->', r['after'])
