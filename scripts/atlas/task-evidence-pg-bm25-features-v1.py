"""Read-only: ParadeDB BM25 for every task-evidence chunk, plus symbol-feature eligibility.

Usage (repo root): py -3.13 scripts/atlas/task-evidence-pg-bm25-features-v1.py CHAIN.json SYMBOLS.json OUT.json
"""
import json, re, subprocess, sys, uuid

chain_path, symbols_path, out_path = sys.argv[1:4]
chain = json.load(open(chain_path, encoding='utf-8'))
sym = json.load(open(symbols_path, encoding='utf-8'))
ws, rep, query = chain['workspaceRevision'], chain['representationId'], chain['query']
if not re.fullmatch(r'sha256:[0-9a-f]{64}', ws) or not re.fullmatch(r'[A-Za-z0-9_]+', rep):
    sys.exit('BAD_REVISION_OR_REPRESENTATION')
# Same query construction and corpus filter as task-evidence-chain-v1.py.
words = ' '.join(sorted(set(re.findall(r'[A-Za-z_][A-Za-z0-9_]{3,}', query))))[:600]
ids = ','.join(f"'{uuid.UUID(r['chunkRowId'])}'::uuid" for r in sym['rows'])
tag = 'q' + uuid.uuid4().hex[:8]
# The ID filter goes outside the scoring query: inside it, every score came out 2.0 lower.
sql = (f"WITH m AS MATERIALIZED (SELECT c.id, paradedb.score(c.id) bm25 FROM codebase_chunk_index c "
       f"JOIN codebase_chunk_eg2_embeddings e ON e.source_id = c.id AND e.representation_id = '{rep}' "
       f"AND e.embedding_fp32 IS NOT NULL WHERE c.workspace_revision = '{ws}' AND c.source_ref NOT LIKE '%.md' "
       f"AND c.content ||| ${tag}${words}${tag}$) "
       f"SELECT row_to_json(t) FROM (SELECT id::text id, bm25 FROM m WHERE id IN ({ids})) t;")
p = subprocess.run(['docker', 'exec', '-i', '-e',
                    'PGOPTIONS=-c default_transaction_read_only=on -c statement_timeout=120000',
                    'legal-ai-postgres', 'psql', '-U', 'legal_admin', '-d', 'legal_ai_db', '-X', '-q', '-At',
                    '-v', 'ON_ERROR_STOP=1'], input=sql.encode(), capture_output=True)
if p.returncode:
    sys.exit(p.stderr.decode()[-800:])
scores = {r['id']: r['bm25'] for r in map(json.loads, (l for l in p.stdout.decode().splitlines() if l.startswith('{')))}

stored = {n['chunkRowId']: n['bm25Score'] for n in chain['nodes'].values() if n['bm25Score'] is not None}
drift = [abs(scores.get(i, float('inf')) - v) for i, v in stored.items()]
terms = set(re.findall(r'[\w$]+', query))
rows = []
for r in sym['rows']:
    enclosing = [s for s in r['symbols']
                 if s['kind'] in ('FUNCTION', 'CLASS', 'INTERFACE')
                 and s['startByte'] <= r['startByte'] and s['endByte'] >= r['endByte']]
    rows.append({'chunkRowId': r['chunkRowId'], 'sourceRef': r['sourceRef'], 'sourceRevision': r['sourceRevision'],
                 'pgBm25': scores.get(r['chunkRowId']),
                 # Name match only: the rank ABI needs a symbolVersionId before this may count as a hit.
                 'symbolNameInQuery': sorted({s['name'] for s in r['symbols'] if s['name'] in terms}),
                 'enclosingDeclarations': [s['name'] for s in enclosing]})
counts = {'chunks': len(rows), 'pgBm25': sum(r['pgBm25'] is not None for r in rows),
          'storedScoresCompared': len(stored), 'storedScoreMaxDrift': max(drift, default=None),
          'symbolNameInQuery': sum(bool(r['symbolNameInQuery']) for r in rows),
          'enclosedByDeclaration': sum(bool(r['enclosingDeclarations']) for r in rows)}
with open(out_path, 'x', encoding='utf-8') as fh:
    json.dump({'schema': 'atlas.task-evidence-pg-bm25.v1', 'status': 'DIAGNOSTIC_ONLY', 'writesPerformed': False,
               'taskId': chain['taskId'], 'workspaceRevision': ws, 'counts': counts, 'rows': rows}, fh, indent=1)
print(json.dumps(counts))
for r in rows:
    if r['symbolNameInQuery']:
        print('name match', r['sourceRef'], r['symbolNameInQuery'])
