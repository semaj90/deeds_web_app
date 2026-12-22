"""Project verified cohort metadata into the existing 13D ABI without admitting scores."""
import math

from atlas_graph_runtime.tree_node_ppr_hmm_multihead_ranker_v1 import (
    ATLAS_RANK_FEATURE_NAMES_V1, assemble_13d_candidate_feature_batch_v1,
    atlas_rank_feature_schema_sha256_v1,
)


def project_lineage_span_masks_v1(report):
    if report.get('schema') != 'atlas.rank-lineage-cohort.v1' or report.get('mode') != 'READ_ONLY':
        raise ValueError('LINEAGE_REPORT_INVALID')
    rows = report.get('rows')
    if not isinstance(rows, list) or not 1 <= len(rows) <= 256:
        raise ValueError('LINEAGE_COHORT_INVALID')
    keys = [(r.get('chunk_id'), r.get('source_revision'), r.get('workspace_revision')) for r in rows]
    if (any(not all(isinstance(x, str) and x for x in key) for key in keys)
            or len(set(keys)) != len(keys) or len({key[2] for key in keys}) != 1
            or keys[0][2] != report.get('workspace')):
        raise ValueError('LINEAGE_IDENTITY_INVALID')
    candidates = []
    for row in rows:
        features = dict.fromkeys(ATLAS_RANK_FEATURE_NAMES_V1)
        size = row.get('bytes')
        if (row.get('lineage_matches') == 1 and row.get('binding_matches') == 1
                and type(size) is int and size > 0):
            features['byte_span_log_norm'] = min(1.0, math.log1p(size) / 10.0)
        candidates.append(features)
    values, masks = assemble_13d_candidate_feature_batch_v1(candidates)
    return {'schema': 'atlas.readonly-lineage-mask.v1', 'featureSchemaSha256': atlas_rank_feature_schema_sha256_v1(),
            'featureNames': list(ATLAS_RANK_FEATURE_NAMES_V1), 'workspace': report['workspace'],
            'rows': [{'chunkId': key[0], 'sourceRevision': key[1], 'workspaceRevision': key[2],
                      'featureMaskU16': sum(1 << i for i, present in enumerate(mask) if present),
                      'values': [float(v) if present else None for v, present in zip(value, mask)]}
                     for key, value, mask in zip(keys, values, masks)],
            'productionAdmission': False, 'writesPerformed': False}


if __name__ == '__main__':
    import json
    import sys
    with open(sys.argv[1], encoding='utf-8-sig') as source:
        print(json.dumps(project_lineage_span_masks_v1(json.load(source)), indent=2))
