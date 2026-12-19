"""Diagnostic projection of independently source-checked lexical rows to the existing rank ABI."""
import math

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
    maximum = max(scores)
    projected = []
    for i, row in enumerate(rows):
        values = {name: None for name in ATLAS_RANK_FEATURE_NAMES_V1}
        # Cohort-relative scaling of the CSR scorer only, never a PG/FTS score.
        values['bm25_csr_norm'] = scores[i] / maximum if maximum > 0 else 0.0
        values['byte_ngram_csr_norm'] = float(ngram[i])
        hit = row.get('explicitSymbolHit')
        if hit is not None:
            if type(hit) not in (int, float) or hit not in (0, 1):
                raise ValueError('RANK_PROJECTION_SYMBOL_INVALID')
            values['explicit_symbol_hit'] = float(hit)
        # Match the existing contextual replay's weighted-term substring rule.
        lower_text = row['text'].lower()
        values['user_term_weight_norm'] = min(1.0, sum(float(t['weight']) for t in weighted_terms if t['term'] in lower_text) / 6.0)
        span_bytes = row.get('sourceSpanBytes', len(row['text'].encode('utf-8')))
        if type(span_bytes) is not int or span_bytes <= 0:
            raise ValueError('RANK_PROJECTION_SPAN_INVALID')
        values['byte_span_log_norm'] = min(1.0, math.log1p(span_bytes) / 10.0)
        projected.append(values)
    values, masks = assemble_13d_candidate_feature_batch_v1(projected)
    identities = [dict(canonicalId=key[0], sourceRevision=key[1], workspaceRevision=key[2]) for key in keys]
    return {'featureNames': list(ATLAS_RANK_FEATURE_NAMES_V1), 'featureSchemaRevision': ATLAS_RANK_FEATURE_SCHEMA_REVISION_V1,
            'featureSchemaSha256': atlas_rank_feature_schema_sha256_v1(), 'identities': identities, 'values': values.tolist(),
            'availability': masks.tolist(), 'canonicalAuthority': False}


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
    return update_cognitive_hmm_belief_posterior_v1(prior, {
        'separate_execution_policy': True,
        'grant_authorized': False,
        'revision_valid': None,
        'candidate_count': len(identities),
        'exact_symbol_hit': any(mask[symbol_idx] and row[symbol_idx] == 1
                                for row, mask in zip(values, masks)),
        'evidence_sufficient': False,
    })


if __name__ == '__main__':
    import json
    import sys
    payload = json.load(sys.stdin)
    projection = project_qualified_lexical_rows_v1(payload['rows'], payload['query'])
    projection['routingDiagnostic'] = observe_readonly_rank_routing_v1(projection)
    print(json.dumps(projection, allow_nan=False))
