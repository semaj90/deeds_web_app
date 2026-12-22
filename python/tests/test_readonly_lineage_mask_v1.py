import copy
import pytest

from atlas_compute.readonly_lineage_mask_v1 import project_lineage_span_masks_v1


def fixture():
    return {'schema': 'atlas.rank-lineage-cohort.v1', 'mode': 'READ_ONLY', 'workspace': 'ws',
            'rows': [{'chunk_id': 'c', 'source_revision': 's', 'workspace_revision': 'ws',
                      'bytes': 42, 'lineage_matches': 1, 'binding_matches': 1}]}


def test_span_only_and_missing_are_distinct():
    report = fixture()
    row = project_lineage_span_masks_v1(report)['rows'][0]
    assert row['featureMaskU16'] == 0x1000
    assert row['values'][:12] == [None] * 12
    report['rows'][0]['binding_matches'] = 2
    row = project_lineage_span_masks_v1(report)['rows'][0]
    assert row['featureMaskU16'] == 0 and row['values'] == [None] * 13


def test_stale_and_duplicate_identity_refused():
    report = fixture()
    report['rows'][0]['workspace_revision'] = 'old'
    with pytest.raises(ValueError, match='IDENTITY'):
        project_lineage_span_masks_v1(report)
    report = fixture()
    report['rows'].append(copy.deepcopy(report['rows'][0]))
    with pytest.raises(ValueError, match='IDENTITY'):
        project_lineage_span_masks_v1(report)
