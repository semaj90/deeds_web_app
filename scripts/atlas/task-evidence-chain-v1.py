"""Read-only prototype: one kanban task -> linked list of code evidence tuples (diagnostic only).

Semantic candidates (EG2 cosine) and lexical candidates (ParadeDB BM25) are unioned; an ij cosine
matrix, its top eigenvalues and a nearest-neighbour chain are written to .tmp. No database writes.
Usage: py -3.13 scripts/atlas/task-evidence-chain-v1.py [--task-id ID] [--k 24]
"""
import argparse, datetime, importlib.util, json, pathlib, re, subprocess, sys, urllib.request
import numpy as np

ROOT = pathlib.Path(__file__).resolve().parents[2]
WS = 'sha256:b2f3f976a261ce0a949c7cc00ebd92ac476b0a0952ca5c420138a9111cdc6f3f'
REP = 'semantic_768_eg2_trt_rtx_v1'
CHANGE = 'openspec/changes/parent-atlas-retrieval-fusion-reachability/'

ap = argparse.ArgumentParser()
ap.add_argument('--task-id')
ap.add_argument('--k', type=int, default=24, choices=range(4, 65), metavar='4..64')
args = ap.parse_args()


def sql(text):
    """One read-only psql call; returns the JSON rows of the last statement."""
    p = subprocess.run(
        ['docker', 'exec', '-i', '-e', 'PGOPTIONS=-c default_transaction_read_only=on -c statement_timeout=120000',
         'legal-ai-postgres', 'psql', '-U', 'legal_admin', '-d', 'legal_ai_db', '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1'],
        input=text.encode(), capture_output=True)
    if p.returncode:
        sys.exit(p.stderr.decode()[-800:])
    return [json.loads(line) for line in p.stdout.decode().splitlines() if line.startswith('{')]


def quote(s):
    assert '$q7$' not in s
    return f'$q7${s}$q7$'


where = f"task_id = {quote(args.task_id)}" if args.task_id else (
    f"EXISTS (SELECT 1 FROM jsonb_array_elements_text(to_jsonb(source_refs)) r WHERE r LIKE '{CHANGE}tasks.md#L%')")
tasks = sql(f"SELECT row_to_json(t) FROM (SELECT task_id, feature_label, to_jsonb(source_refs) refs FROM kanban_tasks "
            f"WHERE {where} ORDER BY task_id LIMIT 1) t;")
if not tasks:
    sys.exit('TASK_NOT_FOUND')
task = tasks[0]

parts = [task.get('feature_label') or '']
for ref in task['refs'] or []:
    path, _, line = ref.partition('#L')
    f = (ROOT / path).resolve()
    if line.isdigit() and f.is_relative_to(ROOT) and f.suffix == '.md' and f.is_file():
        lines = f.read_text(encoding='utf-8', errors='replace').splitlines()
        parts.append(' '.join(lines[int(line) - 1:int(line) + 3]))
query = re.sub(r'\s+', ' ', ' '.join(parts)).strip()[:1500]
if not query:
    sys.exit('TASK_HAS_NO_TEXT')

req = urllib.request.Request('http://127.0.0.1:8094/embed', json.dumps(
    {'texts': [f'task: code retrieval | query: {query}'], 'dims': [768]}).encode(), {'Content-Type': 'application/json'})
reply = json.loads(urllib.request.urlopen(req, timeout=120).read())


def find_vector(node):
    if isinstance(node, list):
        if len(node) == 768 and all(isinstance(v, (int, float)) for v in node):
            return node
        node = dict(enumerate(node))
    if isinstance(node, dict):
        for v in node.values():
            found = find_vector(v)
            if found:
                return found
    return None


qv = find_vector(reply)
if not qv:
    sys.exit(f'NO_768_VECTOR_IN_REPLY keys={list(reply)}')
qlit = '[' + ','.join(f'{v:.8g}' for v in qv) + ']'
join = (f"FROM codebase_chunk_index c JOIN codebase_chunk_eg2_embeddings e ON e.source_id = c.id "
        f"AND e.representation_id = '{REP}' AND e.embedding_fp32 IS NOT NULL "
        f"WHERE c.workspace_revision = '{WS}' AND c.source_ref NOT LIKE '%.md'")
semantic = sql(f"SET hnsw.ef_search = 400; SET hnsw.iterative_scan = relaxed_order;\n"
               f"SELECT row_to_json(t) FROM (SELECT c.id::text id {join} "
               f"ORDER BY e.embedding <=> '{qlit}'::halfvec(768) LIMIT {args.k}) t;")
words = ' '.join(sorted(set(re.findall(r'[A-Za-z_][A-Za-z0-9_]{3,}', query))))[:600]
lexical = sql(f"SELECT row_to_json(t) FROM (SELECT c.id::text id, paradedb.score(c.id) bm25 {join} "
              f"AND c.content ||| {quote(words)} ORDER BY paradedb.score(c.id) DESC LIMIT {args.k}) t;")
ids = list(dict.fromkeys([r['id'] for r in semantic] + [r['id'] for r in lexical]))
if len(ids) < 4:
    sys.exit('TOO_FEW_CANDIDATES')

idlist = ','.join(f"'{i}'::uuid" for i in ids)
rows = sql(f"""SELECT row_to_json(t) FROM (SELECT c.id::text id, c.source_ref, c.source_revision, c.symbol, c.kind,
  c.line_start, c.line_end, c.content, e.embedding_fp32::text vec,
  EXISTS (SELECT 1 FROM atlas_packet_chunk_lineage l WHERE l.chunk_row_id = c.id AND l.revision_status = 'PROVEN') proven_lineage
  {join} AND c.id IN ({idlist})) t;""")
by_id = {r['id']: r for r in rows}
rows = [by_id[i] for i in ids]

x = np.array([np.fromstring(r['vec'][1:-1], sep=',') for r in rows])
x /= np.linalg.norm(x, axis=1, keepdims=True)
q = np.asarray(qv, dtype=np.float64)
q /= np.linalg.norm(q)
cos_q = x @ q
cos_ij = x @ x.T
cos_ij = (cos_ij + cos_ij.T) / 2

spec = importlib.util.spec_from_file_location('spectral', ROOT / 'python/atlas_compute/spectral.py')
spectral = importlib.util.module_from_spec(spec)
sys.modules['spectral'] = spectral
spec.loader.exec_module(spectral)
vectors, receipt = spectral.symmetric_eigenspace(cos_ij, component_count=4)
values = np.array(receipt.eigenvalues)
coords = vectors[:, :2] * np.sqrt(np.maximum(values[:2], 0))

# Chain: start at the best query match, then always the most similar unvisited chunk.
order = [int(np.argmax(cos_q))]
while len(order) < len(rows):
    scores = cos_ij[order[-1]].copy()
    scores[order] = -np.inf
    order.append(int(np.argmax(scores)))

lex = {r['id']: (n + 1, r['bm25']) for n, r in enumerate(lexical)}
sem = {r['id']: n + 1 for n, r in enumerate(semantic)}
terms = {w.lower() for w in words.split()}
key = lambda n: f"{task['task_id']}#{n}"
nodes, inverted = {}, {'term': {}, 'source_ref': {}, 'symbol': {}}
for n, i in enumerate(order):
    r = rows[i]
    hits = sorted(terms & {w.lower() for w in re.findall(r'[A-Za-z_][A-Za-z0-9_]{3,}', r['content'])})
    nodes[key(n)] = {
        'prev': key(n - 1) if n else None, 'next': key(n + 1) if n + 1 < len(order) else None,
        'cosineToNext': round(float(cos_ij[i, order[n + 1]]), 4) if n + 1 < len(order) else None,
        'chunkRowId': r['id'], 'sourceRef': r['source_ref'], 'sourceRevision': r['source_revision'],
        'lines': [r['line_start'], r['line_end']], 'symbol': r['symbol'], 'kind': r['kind'],
        'cosineToTask': round(float(cos_q[i]), 4), 'semanticRank': sem.get(r['id']),
        'bm25Rank': lex.get(r['id'], (None, None))[0], 'bm25Score': lex.get(r['id'], (None, None))[1],
        'lyWords': [w for w in hits if w.endswith('ly')], 'termHits': hits[:40],
        'xy': [round(float(v), 4) for v in coords[i]], 'provenLineage': r['proven_lineage'],
    }
    for t in hits:
        inverted['term'].setdefault(t, []).append(key(n))
    inverted['source_ref'].setdefault(r['source_ref'], []).append(key(n))
    if r['symbol']:
        inverted['symbol'].setdefault(r['symbol'], []).append(key(n))

out = ROOT / '.tmp/atlas' / f"task-evidence-chain-{re.sub(r'[^A-Za-z0-9_-]', '_', task['task_id'])[:80]}.json"
if out.exists():
    sys.exit(f'OUTPUT_EXISTS {out}')
out.write_text(json.dumps({
    'schema': 'atlas.task-evidence-chain.v1', 'status': 'DIAGNOSTIC_ONLY', 'writesPerformed': False,
    'canonicalAuthority': False, 'createdAt': datetime.datetime.now(datetime.timezone.utc).isoformat(),
    'taskId': task['task_id'], 'query': query, 'workspaceRevision': WS, 'representationId': REP,
    'queryEmbedder': 'eg2 q8 CPU :8094 (parity with TRT-RTX corpus vectors unproven)',
    'head': key(0), 'nodes': nodes, 'inverted': inverted,
    'spectral': receipt.to_dict(), 'cosineMatrixOrder': [key(n) for n in range(len(order))],
    'cosineMatrix': np.round(cos_ij[np.ix_(order, order)], 4).tolist(),
}, indent=1), encoding='utf-8')
both = sum(1 for i in ids if i in sem and i in lex)
print(f"task {task['task_id']}\nnodes {len(nodes)} (semantic {len(semantic)}, bm25 {len(lexical)}, both {both})")
print('proven lineage', sum(r['proven_lineage'] for r in rows), '/', len(rows))
print('eigenvalues', [round(float(v), 3) for v in values], 'gap', receipt.spectral_gap)
for n in range(min(8, len(order))):
    v = nodes[key(n)]
    print(n, v['cosineToTask'], v['semanticRank'], v['bm25Rank'], v['sourceRef'], v['symbol'])
print(out)
