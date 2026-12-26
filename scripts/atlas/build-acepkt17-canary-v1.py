"""Six-task judgment pool from the v2 lexical set plus the fused BM25+EG2 pool. PROPOSAL_ONLY.

Candidate order is a neutral pooling order, NOT a retrieval ranking: compute lane
metrics from each candidate's laneRanks, and never from controls.
"""
import collections, importlib.util, json, re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location('v2', ROOT / 'scripts/atlas/build-reviewed-task-eval-set-v2.py')
v2 = importlib.util.module_from_spec(spec); spec.loader.exec_module(v2)
REVIEW = ROOT / '.tmp/review'
PICK = [5, 9, 13, 26, 30, 33]
CONTROLS = {13: ['rrf-fuse.ts', 'search-runtime.ts']}
load = lambda p: [json.loads(l) for l in p.read_text(encoding='utf-8').splitlines() if l.strip()]
rows = load(v2.OUT)
fused = {g['taskGroupId']: g['candidates'] for g in
         json.loads((REVIEW / 'acepkt17-fused-bm25-eg2-pool-v1.json').read_text(encoding='utf-8'))['groups']}
tracked = [r for r, _, _ in v2.corpus()]
full = lambda ref: ref if ref in tracked else 'sveltekit-frontend/' + ref

def window(ref, terms):
    lines = (ROOT / ref).read_bytes().decode('utf-8', errors='replace').splitlines()
    lo = max(range(0, max(1, len(lines) - 10), v2.STEP),
             key=lambda i: len(set(v2.tokens('\n'.join(lines[i:i + v2.WINDOW]))) & terms))
    hi = min(lo + v2.WINDOW, len(lines))
    span = v2.sha('\n'.join(lines[lo:hi]).encode('utf-8'))
    return {'chunkId': f'window:{ref}:{lo + 1}-{hi}:{span[:12]}', 'sourceRef': ref, 'startLine': lo + 1,
            'endLine': hi, 'spanSha256': span, 'relevanceLabel': None, 'citationVerified': None}

out, sheet, audit = [], ['# ACEPKT-17 canary checklist (PROPOSAL_ONLY)', '',
    'Grade each: `2` directly answers, `1` partly relevant, `0` irrelevant. Blank = unsure.', ''], []
for index, number in enumerate(PICK, 1):
    row = rows[number - 1]
    terms = set(v2.tokens(row['queryText']))
    mine = [{**c, 'laneRanks': {'lexical_v2': i}} for i, c in enumerate(row['candidates'], 1)]
    theirs = []
    for c in fused.get(row['taskGroupId'], []):
        ref = full(c['sourceRef'])
        if ref in tracked:
            theirs.append((ref, {k: c[k] for k in ('bm25Rank', 'eg2Rank') if c.get(k) is not None}))
    pool, seen = [], {}
    for ref, ranks in theirs:  # fused code hits are file-level: the window is chosen here
        if ref not in seen and len(seen) < 5:
            seen[ref] = {**window(ref, terms), 'laneRanks': ranks, 'windowSelectedByBuilder': True}
            pool.append(seen[ref])
    for c in mine:
        if c['sourceRef'] in seen:
            ranks = seen[c['sourceRef']]['laneRanks']  # keep the best rank per lane
            for lane, rank in c['laneRanks'].items():
                ranks[lane] = min(rank, ranks.get(lane, rank))
        elif len(pool) < 12:
            pool.append(c)
    controls = []
    for name in CONTROLS.get(number, []):
        refs = [r for r in tracked if r.endswith('/' + name)]
        controls.append({'name': name, 'paths': refs,
                         'alreadyRetrieved': [r for r in refs if any(c['sourceRef'] == r for c in pool)]})
        for ref in refs[:2]:
            if not any(c['sourceRef'] == ref for c in pool):
                pool.append({**window(ref, terms), 'laneRanks': {}, 'control': True})
    pool.sort(key=lambda c: c['spanSha256'])
    out.append({**row, 'canaryGroupNumber': number, 'candidates': pool})
    files = collections.Counter(c['sourceRef'] for c in pool)
    audit.append({'group': number, 'taskGroupId': row['taskGroupId'], 'candidates': len(pool),
                  'uniqueFiles': len(files), 'hhi': round(sum((n / len(pool)) ** 2 for n in files.values()), 4),
                  'fusedCodeFiles': len({r for r, _ in theirs}), 'controls': controls})
    sheet += [f"## {index}. {row['taskGroupId']} (group {number}, {row['split']})", '', f"> {row['queryText']}", '']
    for letter, c in zip('ABCDEFGHIJKLMNOP', pool):
        lines = (ROOT / c['sourceRef']).read_bytes().decode('utf-8', errors='replace').splitlines()
        lo, hi = c['startLine'] - 1, c['endLine']
        best = max(range(lo, max(lo + 1, hi - 11)),
                   key=lambda i: len(set(v2.tokens('\n'.join(lines[i:i + 12]))) & terms))
        snippet = '\n'.join(t[:140] for t in lines[best:min(best + 12, hi)]).replace('~~~', '~ ~ ~')
        sheet += [f"**{letter}** `{c['sourceRef']}:{c['startLine']}-{c['endLine']}`", '', '~~~', snippet, '~~~', '',
                  f"grade:  <!-- {index} {c['spanSha256'][:12]} -->", '']
for name, text in (('acepkt17-canary-merged-pool-v1.jsonl', ''.join(json.dumps(r) + '\n' for r in out)),
                   ('acepkt17-canary-merged-checklist-v1.md', '\n'.join(sheet) + '\n'),
                   ('acepkt17-canary-merged-audit-v1.json', json.dumps(audit, indent=1) + '\n')):
    with (REVIEW / name).open('x', encoding='utf-8') as f:
        f.write(text)
for a in audit:
    print(a['group'], a['candidates'], 'cands', a['uniqueFiles'], 'files hhi', a['hhi'], 'fused code', a['fusedCodeFiles'],
          [(c['name'], len(c['paths']), 'retrieved' if c['alreadyRetrieved'] else 'MISSED') for c in a['controls']])
print('total', sum(a['candidates'] for a in audit))
