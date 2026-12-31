"""Read-only 47 x 13 feature census: every cell gets a diagnostic value or a missing reason.

Usage (repo root): py -3.13 scripts/atlas/live47-ast-bm25-feature-census-v1.py
"""
import collections, hashlib, json, math, pathlib, re, sys

sys.path[:0] = ['python', '.']
from tree_sitter_language_pack import get_parser
from atlas_graph_runtime.tree_node_ppr_hmm_multihead_ranker_v1 import ATLAS_RANK_FEATURE_NAMES_V1, plan_weighted_user_query_v1
from atlas_graph_runtime.eg2_obo_byte_ngram_8k_upsert_pipeline_v1 import score_byte_ngrams_csr_torch_v1

T = '01817e6c4d6de892'
paths = {
    'chain': f'.tmp/atlas/task-evidence-chain-parent-atlas-retrieval-fusion-reachability_{T}.json',
    'symbols': f'.tmp/atlas/task-evidence-symbols-bm25-{T}.json',
    'pgBm25': f'.tmp/atlas/task-evidence-pg-bm25-v2-{T}.json',
    'astDepth': f'.tmp/atlas/task-evidence-ast-depth-{T}.json',
}
raw = {k: pathlib.Path(v).read_bytes() for k, v in paths.items()}
data = {k: json.loads(v) for k, v in raw.items()}
query = data['chain']['query']
cos = {n['chunkRowId']: n['cosineToTask'] for n in data['chain']['nodes'].values()}
pg = {r['chunkRowId']: r for r in data['pgBm25']['rows']}
depth = {r['chunkRowId']: r for r in data['astDepth']['rows']}
rows = data['symbols']['rows']
ids = [r['chunkRowId'] for r in rows]

sources = {r['sourceRef']: pathlib.Path(r['sourceRef']).read_bytes() for r in rows}
for r in rows:
    if 'sha256:' + hashlib.sha256(sources[r['sourceRef']]).hexdigest() != r['sourceRevision']:
        sys.exit(f"SOURCE_DRIFT {r['sourceRef']}")
texts = [sources[r['sourceRef']][r['startByte']:r['endByte']].decode('utf-8') for r in rows]
ngram = score_byte_ngrams_csr_torch_v1(texts, query, prefer_cuda=False)['scores']
weighted = plan_weighted_user_query_v1(query)['weightedTerms']

MISSING = {
    'eg2_512_cos': 'NOT_COMPUTED_NO_STORED_QUERY_VECTOR', 'eg2_256_cos': 'NOT_COMPUTED_NO_STORED_QUERY_VECTOR',
    'eg2_128_cos': 'NOT_COMPUTED_NO_STORED_QUERY_VECTOR',
    'bm25_csr_norm': 'CSR_SCORER_NOT_RUN_PARADEDB_SCORE_IS_NOT_THIS_FEATURE',
    'obo_overlap': 'NO_QUALIFIED_OBO_OBSERVATION', 'tree_graphsage_cos': 'NO_QUALIFIED_GRAPH',
    'ppr_score': 'NO_QUALIFIED_GRAPH', 'explicit_symbol_hit': 'NO_SYMBOL_VERSION_FOR_WORKSPACE',
}
cells = []
for i, r in enumerate(rows):
    cid = r['chunkRowId']
    lower = texts[i].lower()
    values = {
        'eg2_768_cos': (cos[cid], 'chain q8 CPU query vs TRT-RTX corpus, parity unproven'),
        'byte_ngram_csr_norm': (float(ngram[i]), 'score_byte_ngrams_csr_torch_v1 CPU'),
        'user_term_weight_norm': (min(1.0, sum(float(t['weight']) for t in weighted if t['term'] in lower) / 6.0),
                                  'plan_weighted_user_query_v1 substring rule'),
        'byte_span_log_norm': (min(1.0, math.log1p(r['endByte'] - r['startByte']) / 10.0), 'log1p(span bytes)/10'),
    }
    if depth[cid]['astDepthNorm'] is not None:
        values['ast_depth_norm'] = (depth[cid]['astDepthNorm'], 'tree-sitter enclosing declaration depth/16')
    mask, out = 0, []
    for bit, name in enumerate(ATLAS_RANK_FEATURE_NAMES_V1):
        if name in values:
            mask |= 1 << bit
            out.append({'ordinal': bit, 'feature': name, 'value': values[name][0], 'producer': values[name][1],
                        'qualification': 'DIAGNOSTIC_ONLY'})
        else:
            reason = MISSING.get(name) or depth[cid]['reason']
            out.append({'ordinal': bit, 'feature': name, 'value': None, 'missingReason': reason})
    cells.append({'candidateOrdinal': i, 'chunkRowId': cid, 'sourceRef': r['sourceRef'],
                  'sourceRevision': r['sourceRevision'], 'diagnosticMaskLsb0': mask,
                  'paradedbBm25': pg[cid]['pgBm25'], 'cells': out})

# Why the first pass attached no symbol.
LANG = {'ts': 'typescript', 'mts': 'typescript', 'js': 'javascript', 'mjs': 'javascript', 'py': 'python'}
classes, by_chunk = collections.Counter(), {}
for r in rows:
    if r['symbols']:
        continue
    language = LANG.get(r['sourceRef'].rsplit('.', 1)[-1])
    if not language:
        label = 'UNSUPPORTED_LANGUAGE'
    else:
        root = get_parser(language).parse(sources[r['sourceRef']]).root_node
        stack, declared = [root], False
        while stack:
            node = stack.pop()
            if node.end_byte <= r['startByte'] or node.start_byte >= r['endByte']:
                continue
            if node.start_byte >= r['startByte'] and re.search(r'(function|class|method)_(declaration|definition)$', node.type):
                declared = True
            stack.extend(node.children)
        if root.has_error:
            label = 'PARSER_ERRORS'
        elif declared:
            label = 'DECLARATION_STARTS_IN_CHUNK_BUT_MISSED'
        elif depth[r['chunkRowId']]['declaration']:
            label = 'INSIDE_DECLARATION_MISSED_BY_FIRST_PASS'
        else:
            top = [n.type for n in root.children if n.end_byte > r['startByte'] and n.start_byte < r['endByte']
                   and n.type != 'comment']
            label = 'TOP_LEVEL_' + (collections.Counter(top).most_common(1)[0][0].upper() if top else 'COMMENT_ONLY')
    classes[label] += 1
    by_chunk[r['chunkRowId']] = label

per_feature = {n: sum(c['cells'][b]['value'] is not None for c in cells) for b, n in enumerate(ATLAS_RANK_FEATURE_NAMES_V1)}
census = {
    'schema': 'atlas.live47-ast-bm25-feature-census.v1', 'status': 'DIAGNOSTIC_ONLY', 'writesPerformed': False,
    'canonicalAuthority': False, 'productionAdmission': False, 'trainingEligible': False, 'rankingScoreOverride': False,
    'workspaceRevision': data['chain']['workspaceRevision'], 'representationId': data['chain']['representationId'],
    'inputs': {k: {'path': paths[k], 'sha256': hashlib.sha256(raw[k]).hexdigest()} for k in paths},
    'orderedCandidateDigest': hashlib.sha256('\n'.join(ids).encode()).hexdigest(),
    'counts': {'cells': len(cells) * 13, 'diagnosticValues': sum(per_feature.values()), 'qualifiedValues': 0,
               'perFeature': per_feature, 'paradedbScores': sum(c['paradedbBm25'] is not None for c in cells)},
    'noSymbolClasses': dict(classes), 'noSymbolByChunk': by_chunk, 'candidates': cells,
}
with open('.tmp/review/live47-feature-census-claude-v1.json', 'x', encoding='utf-8') as fh:
    json.dump(census, fh, indent=1)
print(json.dumps(census['counts']))
print(json.dumps(census['noSymbolClasses']))
for name in ('byte_ngram_csr_norm', 'user_term_weight_norm', 'byte_span_log_norm'):
    v = [c['cells'][ATLAS_RANK_FEATURE_NAMES_V1.index(name)]['value'] for c in cells]
    print(name, round(min(v), 3), round(max(v), 3), len(set(round(x, 4) for x in v)))
