"""Diagnostic projection of independently source-checked lexical rows to the existing rank ABI."""
import math
import hashlib
import re

from atlas_graph_runtime.tree_node_ppr_hmm_multihead_ranker_v1 import (
    ATLAS_RANK_FEATURE_NAMES_V1, ATLAS_RANK_FEATURE_SCHEMA_REVISION_V1, HMM_STATES_V1,
    atlas_rank_feature_schema_sha256_v1, assemble_13d_candidate_feature_batch_v1, plan_weighted_user_query_v1,
    update_cognitive_hmm_belief_posterior_v1,
)
from atlas_graph_runtime.eg2_obo_byte_ngram_8k_upsert_pipeline_v1 import score_byte_ngrams_csr_torch_v1


def project_qualified_lexical_rows_v1(rows, query):
    """Only for a bounded, already source-checked cohort. No serving admission is granted."""
    if not isinstance(query, str) or not query or not 1 <= len(rows) <= 256:
        raise ValueError("RANK_PROJECTION_SCOPE_INVALID")
    keys = [(r['canonicalId'], r['sourceRevision'], r['workspaceRevision']) for r in rows]
    if (any(not all(isinstance(v, str) and v for v in key) for key in keys)
            or len({key[0] for key in keys}) != len(keys)
            or len({key[2] for key in keys}) != 1):
        raise ValueError("RANK_PROJECTION_IDENTITY_INVALID")
    scores = [r['bm25CsrScore'] for r in rows]
    if any(isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(v) or v < 0 for v in scores):
        raise ValueError("RANK_PROJECTION_BM25_INVALID")
    if any(not isinstance(r['text'], str) or not r['text'] for r in rows):
        raise ValueError("RANK_PROJECTION_TEXT_INVALID")
    ngram = score_byte_ngrams_csr_torch_v1([r['text'] for r in rows], query, prefer_cuda=False)['scores']
    weighted_terms = plan_weighted_user_query_v1(query)['weightedTerms']
    if any('treeRankDiagnostic' in row for row in rows):
        raise ValueError('RANK_PROJECTION_TREE_SCORE_SUPPLIED')
    tree_scores = {}
    if any(row.get('treeDiagnostic') for row in rows):
        from atlas_compute.readonly_tree_rank_observation_v1 import observe_tree_rank_v1
        tree_scores = observe_tree_rank_v1(rows, query)
    maximum = max(scores)
    projected = []
    diagnostic_proxies = []
    for i, row in enumerate(rows):
        values = {name: None for name in ATLAS_RANK_FEATURE_NAMES_V1}
        # Cohort-relative scaling of the CSR scorer only, never a PG/FTS score.
        values['bm25_csr_norm'] = scores[i] / maximum if maximum > 0 else 0.0
        values['byte_ngram_csr_norm'] = float(ngram[i])
        tree = tree_scores.get(row['canonicalId'])
        if tree is not None:
            if not isinstance(tree, dict) or tree.get('qualification') != 'OBSERVED_ONLY':
                raise ValueError('RANK_PROJECTION_TREE_BINDING_INVALID')
            for key, feature in (('ppr', 'ppr_score'), ('sageCos', 'tree_graphsage_cos')):
                value = tree.get(key)
                if value is not None:
                    if type(value) not in (int, float) or not math.isfinite(value) or not -1.000001 <= value <= 1.000001:
                        raise ValueError('RANK_PROJECTION_TREE_SCORE_INVALID')
                    values[feature] = value
        graph = row.get('treeDiagnostic')
        if graph and graph.get('candidateSpan') is not None:
            # Same depth scaling as the existing tree encoder (depth / 16).
            # Only a declaration enclosing the complete candidate qualifies.
            if (graph.get('qualification') != 'OBSERVED_ONLY' or
                    any(graph.get(k) != row.get(k) for k in ('sourceRef', 'sourceRevision', 'workspaceRevision'))):
                raise ValueError('RANK_PROJECTION_DEPTH_BINDING_INVALID')
            span = graph['candidateSpan']
            if (not isinstance(span, dict) or type(span.get('startByte')) is not int
                    or type(span.get('endByte')) is not int or not 0 <= span['startByte'] < span['endByte']):
                raise ValueError('RANK_PROJECTION_DEPTH_BINDING_INVALID')
            declarations = [n for n in graph['nodes'] if not n.get('contextOnly')
                and n.get('node_type') in ('class', 'interface', 'method', 'function', 'struct', 'enum', 'trait')
                and n['byte_start'] <= span['startByte'] and n['byte_end'] >= span['endByte']]
            if declarations:
                if any(type(n.get('depth')) is not int or not 0 < n['depth'] <= 128 for n in declarations):
                    raise ValueError('RANK_PROJECTION_DEPTH_BINDING_INVALID')
                values['ast_depth_norm'] = min(1.0, max(n['depth'] for n in declarations) / 16.0)
        obo = row.get('oboDiagnostic')
        if obo is not None:
            if (not isinstance(obo, dict) or obo.get('qualification') != 'PROPOSAL_ONLY'
                    or obo.get('canonicalAuthority') is not False
                    or any(obo.get(k) != row[k] for k in ('canonicalId', 'sourceRevision', 'workspaceRevision'))):
                raise ValueError('RANK_PROJECTION_OBO_BINDING_INVALID')
            score = obo.get('score')
            if score is not None:
                if type(score) not in (int, float) or not math.isfinite(score) or not 0 <= score <= 1:
                    raise ValueError('RANK_PROJECTION_OBO_SCORE_INVALID')
                values['obo_overlap'] = score
        eg2 = row.get('eg2Diagnostic')
        if eg2 is not None:
            names = [f'eg2_{dim}_cos' for dim in (768, 512, 256, 128)]
            source_ref = row.get('sourceRef')
            pin = eg2.get('pin') if isinstance(eg2, dict) else None
            expected_input = f"title: {source_ref} | text: {row['text'].strip()}" if isinstance(source_ref, str) and source_ref else None
            if (not isinstance(eg2, dict) or eg2.get('qualification') != 'DIAGNOSTIC_ONLY'
                    or eg2.get('querySha256') != hashlib.sha256(query.encode('utf-8')).hexdigest()
                    or eg2.get('contentSha256') != hashlib.sha256(row['text'].encode('utf-8')).hexdigest()
                    or any(eg2.get(k) != row.get(k) for k in ('canonicalId', 'sourceRevision', 'workspaceRevision'))
                    or expected_input is None or eg2.get('inputSha256') != hashlib.sha256(expected_input.encode('utf-8')).hexdigest()
                    or not isinstance(pin, dict) or not isinstance(pin.get('modelId'), str) or not pin['modelId']
                    or any(not isinstance(pin.get(k), str) or len(pin[k]) != 64
                           or any(c not in '0123456789abcdef' for c in pin[k])
                           for k in ('artifactManifestSha256', 'tokenizerSha256'))
                    or not isinstance(eg2.get('cosines'), dict) or set(eg2['cosines']) != set(names)):
                raise ValueError('RANK_PROJECTION_EG2_BINDING_INVALID')
            for name in names:
                value = eg2['cosines'][name]
                if type(value) not in (int, float) or not math.isfinite(value) or not -1.000001 <= value <= 1.000001:
                    raise ValueError('RANK_PROJECTION_EG2_SCORE_INVALID')
                values[name] = value
        hit = row.get('explicitSymbolHit')
        if hit is not None:
            if type(hit) not in (int, float) or hit not in (0, 1):
                raise ValueError('RANK_PROJECTION_SYMBOL_INVALID')
            if hit == 1:
                evidence = row.get('symbolObservation')
                if (not isinstance(evidence, dict) or any(evidence.get(k) != row.get(k)
                        for k in ('canonicalId', 'sourceRef', 'sourceRevision', 'workspaceRevision'))
                        or not isinstance(evidence.get('symbolVersionId'), str) or not evidence['symbolVersionId']
                        or not isinstance(evidence.get('qualifiedName'), str) or not evidence['qualifiedName']
                        or not isinstance(evidence.get('sourceSpanSha256'), str)
                        or not re.fullmatch(r'[a-f0-9]{64}', evidence['sourceSpanSha256'])):
                    raise ValueError('RANK_PROJECTION_SYMBOL_BINDING_INVALID')
                name = re.split(r'::|[.#]', evidence['qualifiedName'])[-1]
                terms = re.findall(r'[\w$]+(?:(?:\.|::|#)[\w$]+)*', query)
                if not name or not any(t in (name, evidence['qualifiedName']) for t in terms):
                    raise ValueError('RANK_PROJECTION_SYMBOL_BINDING_INVALID')
            values['explicit_symbol_hit'] = float(hit)
        depth = row.get('frozenLineDepthObservation')
        if depth is not None:
            if (not isinstance(depth, dict) or depth.get('recipe') != 'frozen-eg2-contextual-ranker-line-start-over-400-v1'
                    or type(depth.get('lineStart')) is not int or depth['lineStart'] < 1
                    or depth.get('qualification') != 'DIAGNOSTIC_PROXY'):
                raise ValueError('RANK_PROJECTION_DEPTH_INVALID')
            expected = min(1.0, depth['lineStart'] / 400.0)
            if 'value' in depth and (type(depth['value']) not in (int, float)
                    or not math.isfinite(depth['value']) or abs(depth['value'] - expected) > 1e-9):
                raise ValueError('RANK_PROJECTION_DEPTH_INVALID')
            # A line position is not a parser nesting depth. Preserve the
            # historical diagnostic without admitting it into the 13D mask.
            diagnostic_proxies.append({'canonicalId': row['canonicalId'],
                'feature': 'ast_depth_norm', 'value': expected, 'recipe': depth['recipe'],
                'qualification': 'DIAGNOSTIC_PROXY'})
        # Match the existing contextual replay's weighted-term substring rule.
        lower_text = row['text'].lower()
        values['user_term_weight_norm'] = min(1.0, sum(float(t['weight']) for t in weighted_terms if t['term'] in lower_text) / 6.0)
        # Normalized text may differ from the original UTF-8 source span.
        # Only the source reader's explicit byte length can supply this feature.
        span_bytes = row.get('sourceSpanBytes')
        if span_bytes is not None:
            if type(span_bytes) is not int or span_bytes <= 0:
                raise ValueError('RANK_PROJECTION_SPAN_INVALID')
            values['byte_span_log_norm'] = min(1.0, math.log1p(span_bytes) / 10.0)
        projected.append(values)
    values, masks = assemble_13d_candidate_feature_batch_v1(projected)
    identities = [dict(canonicalId=key[0], sourceRevision=key[1], workspaceRevision=key[2]) for key in keys]
    return {'featureNames': list(ATLAS_RANK_FEATURE_NAMES_V1), 'featureSchemaRevision': ATLAS_RANK_FEATURE_SCHEMA_REVISION_V1,
            'featureSchemaSha256': atlas_rank_feature_schema_sha256_v1(), 'identities': identities, 'values': values.tolist(),
            'availability': masks.tolist(), 'diagnosticProxies': diagnostic_proxies,
            'treeRankDiagnostics': tree_scores, 'canonicalAuthority': False}


def summarize_readonly_rank_observations_v1(values, masks):
    """Describe measured lexical evidence and missing lanes without imputing scores.

    Entropy is over normalized nonnegative BM25 mass, not calibrated relevance.
    An empty or all-zero distribution has no defined entropy.
    """
    index = ATLAS_RANK_FEATURE_NAMES_V1.index('bm25_csr_norm')
    scores = sorted((float(row[index]) for row, mask in zip(values, masks, strict=True) if mask[index]), reverse=True)
    if any(not 0 <= score <= 1 for score in scores):
        raise ValueError('RANK_ROUTING_LEXICAL_SCORE_INVALID')
    mass = sum(scores)
    entropy = None
    if len(scores) > 1 and mass > 0:
        entropy = min(1.0, max(0.0, -sum((score / mass) * math.log(score / mass)
                                         for score in scores if score > 0) / math.log(len(scores))))
    return {
        'schema': 'atlas.readonly-rank-observations.v1',
        'scoreOwner': 'bm25_csr_norm',
        'measuredCount': len(scores),
        'topMargin': scores[0] - scores[1] if len(scores) > 1 else None,
        'scoreMassEntropyNorm': entropy,
        'missingFeatureCounts': {name: sum(not mask[i] for mask in masks)
                                 for i, name in enumerate(ATLAS_RANK_FEATURE_NAMES_V1)},
        'calibratedRelevance': False,
    }


def observe_readonly_rank_routing_v1(projection, *, previous_posterior=None):
    """Advisory update from aligned observations. Execution remains with the FSM."""
    identities = projection.get('identities')
    if not isinstance(identities, list) or not 1 <= len(identities) <= 256:
        raise ValueError('RANK_ROUTING_SCOPE_INVALID')
    if (projection.get('featureNames') != list(ATLAS_RANK_FEATURE_NAMES_V1)
            or projection.get('featureSchemaRevision') != ATLAS_RANK_FEATURE_SCHEMA_REVISION_V1
            or projection.get('featureSchemaSha256') != atlas_rank_feature_schema_sha256_v1()):
        raise ValueError('RANK_ROUTING_ABI_INVALID')
    values, masks = projection.get('values'), projection.get('availability')
    if (not isinstance(values, list) or not isinstance(masks, list)
            or len(values) != len(identities) or len(masks) != len(identities)
            or any(not isinstance(row, list) or len(row) != 13 for row in values + masks)):
        raise ValueError('RANK_ROUTING_ALIGNMENT_INVALID')
    if any(type(v) is not bool for row in masks for v in row):
        raise ValueError('RANK_ROUTING_MASK_INVALID')
    if any(isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(v)
           for row in values for v in row):
        raise ValueError('RANK_ROUTING_VALUE_INVALID')
    symbol_idx = ATLAS_RANK_FEATURE_NAMES_V1.index('explicit_symbol_hit')
    if any(mask[symbol_idx] and row[symbol_idx] not in (0, 1) for row, mask in zip(values, masks)):
        raise ValueError('RANK_ROUTING_SYMBOL_INVALID')
    prior = None
    if previous_posterior is not None:
        if not isinstance(previous_posterior, dict) or set(previous_posterior) != set(HMM_STATES_V1):
            raise ValueError('RANK_ROUTING_PRIOR_INVALID')
        prior = [previous_posterior[state] for state in HMM_STATES_V1]
    # Workspace authority is unproven. Keep this unknown for cognitive inference;
    # the independent FSM still refuses mutations without a grant.
    observations = summarize_readonly_rank_observations_v1(values, masks)
    belief = update_cognitive_hmm_belief_posterior_v1(prior, {
        'separate_execution_policy': True,
        'rank_observation_policy': 'lexical-ambiguity-diagnostic-v1',
        'rank_observations': observations,
        'grant_authorized': False,
        'revision_valid': None,
        'candidate_count': len(identities),
        'exact_symbol_hit': any(mask[symbol_idx] and row[symbol_idx] == 1
                                for row, mask in zip(values, masks)),
        'evidence_sufficient': False,
    })
    return {**belief, 'rankObservations': observations}


def observe_readonly_graph_routing_v1(observation):
    """Route proposal-only graph evidence without asserting source admission or grants."""
    if (not isinstance(observation, dict) or observation.get('status') != 'ADVISORY_ONLY'
            or observation.get('canonicalAuthority') is not False
            or observation.get('executionAuthorized') is not False):
        raise ValueError('GRAPH_ROUTING_AUTHORITY_INVALID')
    count = observation.get('candidateCount')
    if type(count) is not int or not 0 <= count <= 256:
        raise ValueError('GRAPH_ROUTING_COUNT_INVALID')
    return update_cognitive_hmm_belief_posterior_v1(None, {
        'separate_execution_policy': True, 'grant_authorized': False,
        'revision_valid': None, 'candidate_count': count,
        'exact_symbol_hit': False, 'evidence_sufficient': False,
    })


if __name__ == '__main__':
    import json
    import sys
    payload = json.load(sys.stdin)
    if payload.get('oboSnapshot'):
        from atlas_compute.readonly_obo_rank_observation_v1 import observe_obo_rank_snapshots_v1
        snapshot = payload['oboSnapshot']
        observations = observe_obo_rank_snapshots_v1(payload['rows'], payload['query'],
            snapshot if isinstance(snapshot, list) else [snapshot])
        for row, observation in zip(payload['rows'], observations):
            row['oboDiagnostic'] = observation
    if payload.get('treeObservations'):
        tree_observations = payload['treeObservations']
        if not isinstance(tree_observations, dict) or set(tree_observations) - {r['canonicalId'] for r in payload['rows']}:
            raise ValueError('RANK_PROJECTION_TREE_IDENTITY_INVALID')
        for row in payload['rows']:
            row['treeDiagnostic'] = tree_observations.get(row['canonicalId'])
    projection = project_qualified_lexical_rows_v1(payload['rows'], payload['query'])
    if payload.get('oboSnapshot'):
        projection['oboDiagnostics'] = observations
    projection['routingDiagnostic'] = observe_readonly_rank_routing_v1(projection)
    if 'graphObservation' in payload:
        projection['graphRoutingDiagnostic'] = observe_readonly_graph_routing_v1(payload['graphObservation'])
    print(json.dumps(projection, allow_nan=False))
