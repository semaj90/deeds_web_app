"""Bounded source-only PPR diagnostics over actual Tree-sitter containment edges."""
import hashlib
import json
from pathlib import Path
import re
import sys
from tree_sitter_language_pack import get_parser

ROOT = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(ROOT / 'python'), str(ROOT)]
from atlas_graph_runtime.tree_node_ppr_hmm_multihead_ranker_v1 import personalized_pagerank_topk_v1
from atlas_compute.frozen_ast_depth_observation_v1 import DECLARATIONS
import networkx as nx
sys_path_dir = str(__import__("pathlib").Path(__file__).resolve().parent)
__import__("sys").path.insert(0, sys_path_dir)
from wave48_run_names import run_name  # noqa: E402

BASE = ROOT / '.tmp/review'
sha = lambda b: hashlib.sha256(b).hexdigest()
read = lambda name: (BASE / name).read_bytes()
prior_raw = read(run_name('wave48-obo-feature-diagnostic-v1.json'))
prior = json.loads(prior_raw)
base = json.loads(read('wave48-frozen-feature-diagnostic-v4.json'))
corpus_raw = read('wave48-frozen-enriched-v4.ndjson')
queries_raw = read('wave48-evaluation-cohorts-v4-queries.ndjson')
depth = json.loads(read(run_name('wave48-parser-depth-diagnostic-v1.json')))
if sha(corpus_raw) != base['corpusSha256'] or sha(queries_raw) != base['querySha256']:
    raise ValueError('FROZEN_BINDING')
docs = {r['candidateId']: r for r in map(json.loads, corpus_raw.splitlines())}
queries = {r['ordinal']: r['query'] for r in map(json.loads, queries_raw.splitlines())}
parsers = {k: get_parser(k) for k in DECLARATIONS}
result = []
for row, identity, d in zip(prior['observations'], base['rows'], depth['observations'], strict=True):
    if any(row[k] != identity[k] or row[k] != d[k] for k in ('candidateId', 'sourceRevision', 'querySha256', 'ordinalEpoch')):
        raise ValueError('ROW_BINDING')
    doc = docs[row['candidateId']]
    query = queries[identity['queryOrdinal']]
    if sha(query.encode()) != row['querySha256'] or sha(doc['text'].encode()) != identity['contentSha256']:
        raise ValueError('QUERY_OR_CHUNK_DRIFT')
    values, mask = list(row['values']), row['maskU16']
    witness, reason = None, 'NO_VERIFIED_DECLARATION'
    obs = d['observation']
    if obs:
        path = (ROOT / doc['sourceRef']).resolve()
        if not path.is_relative_to(ROOT):
            raise ValueError('SOURCE_SCOPE')
        source = path.read_bytes()
        if 'sha256:' + sha(source) != doc['sourceRevision'] or sha(source[obs['startByte']:obs['endByte']]) != obs['nodeSpanSha256']:
            raise ValueError('SOURCE_DRIFT')
        lang = ('tsx' if path.suffix == '.tsx' else 'typescript' if path.suffix == '.ts' else
                'python' if path.suffix == '.py' else 'javascript')
        root = parsers[lang].parse(source).root_node
        if root.has_error:
            raise ValueError('PARSE_ERROR')
        target = root.descendant_for_byte_range(obs['startByte'], obs['endByte'] - 1)
        while target and (target.start_byte, target.end_byte, target.type) != (obs['startByte'], obs['endByte'], obs['nodeType']):
            target = target.parent
        if not target:
            raise ValueError('DECLARATION_DRIFT')
        query_words = set(re.findall(r'[\w$]+', query.casefold()))
        key = lambda n: f'{n.type}:{n.start_byte}:{n.end_byte}'
        selected, edges, weights = {key(target): target}, set(), {}
        stack, visited = [target], 0
        while stack and visited < 8192 and len(weights) < 32:
            original = stack.pop(); cur = original; visited += 1
            stack.extend(reversed(original.children))
            if cur.type in ('identifier', 'property_identifier', 'type_identifier'):
                word = source[cur.start_byte:cur.end_byte].decode().casefold()
                if len(word) >= 4 and word in query_words:
                    seed = cur
                    path_nodes, path_edges = {}, set()
                    while cur and key(cur) != key(target) and len(path_nodes) < 128:
                        path_nodes[key(cur)] = cur
                        parent = cur.parent
                        if parent:
                            path_edges.add((key(cur), key(parent)))
                        cur = parent
                    if cur and key(cur) == key(target):
                        selected.update(path_nodes); edges.update(path_edges); weights[key(seed)] = 1.0
        if not weights:
            reason = 'NO_EXACT_QUERY_IDENTIFIER_SEED'
        else:
            ids = sorted(selected)
            edges = sorted(edges)
            scores = personalized_pagerank_topk_v1(ids, edges, weights, iters=200, top_k=len(ids))
            graph = nx.DiGraph(); graph.add_nodes_from(ids); graph.add_edges_from(edges)
            oracle = nx.pagerank(graph, alpha=.85, personalization=weights, tol=1e-13, max_iter=1000)
            error = max(abs(s['pprScore'] - oracle[s['nodeId']]) for s in scores)
            if error > 1e-8:
                raise ValueError('PPR_PARITY')
            score = next(s['pprScore'] for s in scores if s['nodeId'] == key(target))
            if mask & (1 << 8):
                raise ValueError('PPR_ALREADY_PRESENT')
            values[8] = score; mask |= 1 << 8
            witness = {'nodes': [{'type': n.type, 'startByte': n.start_byte, 'endByte': n.end_byte,
                        'sha256': sha(source[n.start_byte:n.end_byte])} for n in (selected[k] for k in ids)],
                       'edges': edges, 'seedIds': sorted(weights), 'targetId': key(target), 'networkxMaxAbsError': error,
                       'score': score, 'recipe': 'source-parser-identifier-ancestry-ppr-v2'}
            reason = None
    result.append({**row, 'maskU16': mask, 'values': values, 'pprWitness': witness, 'pprUnavailableReason': reason})
report = {'schema': 'atlas.wave48.parser-ppr-diagnostic.v1', 'inputSha256': sha(prior_raw),
          'observations': result, 'availableCells': sum(r['maskU16'].bit_count() for r in result),
          'canonicalAuthority': False, 'productionAdmission': False, 'trainingEligible': False}
with (BASE / run_name('wave48-parser-ppr-diagnostic-v2.json')).open('x', encoding='utf8') as f:
    json.dump(report, f, indent=2, allow_nan=False); f.write('\n')
print(json.dumps({'rows': len(result), 'pprAvailable': sum(r['pprWitness'] is not None for r in result),
                  'availableCells': report['availableCells']}))
