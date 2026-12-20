import hashlib
import pytest

from atlas_compute.readonly_obo_rank_observation_v1 import observe_obo_rank_overlap_v1, observe_obo_rank_snapshots_v1


def test_source_bound_overlap_and_missing_query(tmp_path):
    path = tmp_path / 'test.obo'
    path.write_bytes('[Term]\nid: ATLASDOM:cache\nname: Caching\n\n[Term]\nid: ATLASDOM:graph\nname: Graph\n'.encode())
    digest = hashlib.sha256(path.read_bytes()).hexdigest()
    row = dict(canonicalId='c', sourceRevision='s', workspaceRevision='w', text='Caching and graph')
    result = observe_obo_rank_overlap_v1([row], 'Caching', path, digest)[0]
    assert result['score'] == 1 and result['sharedTermIds'] == ['ATLASDOM:cache']
    span = result['termSpanRefs'][0]
    assert span['spanSha256'] == 'sha256:' + hashlib.sha256(path.read_bytes()[span['startByte']:span['endByte']]).hexdigest()
    assert result['canonicalAuthority'] is False
    assert observe_obo_rank_overlap_v1([row], 'zzzzzz', path, digest)[0]['score'] is None
    with pytest.raises(ValueError, match='REVISION_MISMATCH'):
        observe_obo_rank_overlap_v1([row], 'Caching', path, '0' * 64)


def test_multiple_vocabulary_snapshots_preserve_revision_and_union(tmp_path):
    snapshots = []
    for i, name in enumerate(('Caching', 'HNSW')):
        path = tmp_path / f'{i}.obo'
        path.write_text(f'[Term]\nid: TEST:{i}\nname: {name}\n', encoding='utf-8')
        snapshots.append(dict(path=path, sha256=hashlib.sha256(path.read_bytes()).hexdigest()))
    row = dict(canonicalId='c', sourceRevision='s', workspaceRevision='w', text='HNSW')
    result = observe_obo_rank_snapshots_v1([row], 'Caching HNSW', snapshots)[0]
    assert result['score'] == 0.5 and result['sharedTermIds'] == ['TEST:1']
    assert len(result['ontologyRevisions']) == 2
