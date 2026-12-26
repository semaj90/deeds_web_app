"""Read back source spans, parser ancestry and PPR independently."""
import hashlib
import json
from pathlib import Path
import networkx as nx
from tree_sitter_language_pack import get_parser
sys_path_dir = str(__import__("pathlib").Path(__file__).resolve().parent)
__import__("sys").path.insert(0, sys_path_dir)
from wave48_run_names import run_name  # noqa: E402

ROOT = Path(__file__).resolve().parents[2]
BASE = ROOT / '.tmp/review'
sha = lambda b: hashlib.sha256(b).hexdigest()
read = lambda p: (BASE / p).read_bytes()
prior_raw = read(run_name('wave48-obo-feature-diagnostic-v1.json'))
prior = json.loads(prior_raw)
raw = read(run_name('wave48-parser-ppr-diagnostic-v2.json'))
report = json.loads(raw)
base = json.loads(read('wave48-frozen-feature-diagnostic-v4.json'))
corpus = read('wave48-frozen-enriched-v4.ndjson')
if (report['inputSha256'] != sha(prior_raw) or sha(corpus) != base['corpusSha256']
        or any(report[k] is not False for k in ('canonicalAuthority', 'productionAdmission', 'trainingEligible'))):
    raise ValueError('REPORT_BINDING')
docs = {r['candidateId']: r for r in map(json.loads, corpus.splitlines())}
queries_raw = read('wave48-evaluation-cohorts-v4-queries.ndjson')
if sha(queries_raw) != base['querySha256']:
    raise ValueError('QUERY_BINDING')
queries = {r['ordinal']: r['query'].casefold() for r in map(json.loads, queries_raw.splitlines())}
parsers = {lang: get_parser(lang) for lang in ('python', 'typescript', 'tsx', 'javascript')}
available, max_error = 0, 0.0
for old, row, identity in zip(prior['observations'], report['observations'], base['rows'], strict=True):
    if any(old[k] != row[k] or row[k] != identity[k] for k in ('candidateId', 'querySha256', 'sourceRevision', 'ordinalEpoch')):
        raise ValueError('IDENTITY')
    witness = row['pprWitness']
    expected = old['maskU16'] | (256 if witness else 0)
    if row['maskU16'] != expected or old['maskU16'] & 256:
        raise ValueError('MASK')
    for i, (a, b) in enumerate(zip(old['values'], row['values'], strict=True)):
        if i != 8 or not witness:
            if a != b:
                raise ValueError('UNRELATED_FEATURE')
    if witness:
        doc = docs[row['candidateId']]
        path = (ROOT / doc['sourceRef']).resolve()
        if not path.is_relative_to(ROOT):
            raise ValueError('SOURCE_SCOPE')
        source = path.read_bytes()
        if 'sha256:' + sha(source) != row['sourceRevision']:
            raise ValueError('SOURCE_REVISION')
        lang = ('tsx' if path.suffix == '.tsx' else 'typescript' if path.suffix == '.ts' else
                'python' if path.suffix == '.py' else 'javascript')
        root = parsers[lang].parse(source).root_node
        if root.has_error:
            raise ValueError('PARSE_ERROR')
        nodes = {}
        for node in witness['nodes']:
            a, b = node['startByte'], node['endByte']
            if not 0 <= a < b <= len(source) or sha(source[a:b]) != node['sha256']:
                raise ValueError('NODE_SPAN')
            nodes[f"{node['type']}:{a}:{b}"] = node
        def resolve_node(record):
            n = root.descendant_for_byte_range(record['startByte'], record['endByte'] - 1)
            while n and (n.type, n.start_byte, n.end_byte) != (record['type'], record['startByte'], record['endByte']):
                n = n.parent
            if n is None:
                raise ValueError('PARSER_NODE_MISSING')
            return n
        parsed = {key: resolve_node(node) for key, node in nodes.items()}
        seeds = witness['seedIds']
        query = queries[identity['queryOrdinal']]
        if not seeds or any(s not in nodes or source[nodes[s]['startByte']:nodes[s]['endByte']].decode().casefold() not in query for s in seeds):
            raise ValueError('SEEDS')
        graph = nx.DiGraph(); graph.add_nodes_from(nodes)
        for a, b in witness['edges']:
            if a not in nodes or b not in nodes:
                raise ValueError('EDGE_NODE')
            x, y = nodes[a], nodes[b]
            if not y['startByte'] <= x['startByte'] < x['endByte'] <= y['endByte'] or a == b:
                raise ValueError('EDGE_SPAN')
            if parsed[a].parent != parsed[b]:
                raise ValueError('EDGE_NOT_PARSER_PARENT')
            graph.add_edge(a, b)
        p = nx.pagerank(graph, alpha=.85, personalization={s: 1 for s in seeds}, tol=1e-13, max_iter=1000)
        error = abs(p[witness['targetId']] - row['values'][8])
        if error > 1e-8:
            raise ValueError('PPR_SCORE')
        max_error = max(max_error, error)
    available += expected.bit_count()
if available != report['availableCells']:
    raise ValueError('COUNT')
print(json.dumps({'rowsVerified': len(report['observations']), 'availableCells': available,
                  'maxNetworkxError': max_error, 'reportSha256': sha(raw), 'productionAdmission': False}))
