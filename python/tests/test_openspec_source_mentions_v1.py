from types import SimpleNamespace

from parent_atlas_ontology.openspec_source_mentions_v1 import mention_index, sha, source_mentions


def test_mentions_require_matching_source_and_block_bytes(tmp_path):
    path = tmp_path / 'tasks.md'
    block = '- [ ] Réviser retrieval\r\n  verify graph\r'
    raw = ('# Tasks\r\n' + block + '\r\n').encode()
    path.write_bytes(raw)
    normalized = '\n'.join(line.rstrip() for line in block.split('\n'))
    packet = {'sourceRef': 'tasks.md', 'sourceFileSha256': sha(raw),
              'topOpenTasks': [{'line': 2, 'taskKey': 't:2', 'blockHash': sha(normalized.encode())}]}
    index = mention_index([SimpleNamespace(name='retrieval', id='A:retrieval', synonyms=[]),
                           SimpleNamespace(name='graph', id='A:graph', synonyms=[])])
    mentions = source_mentions(tmp_path, packet, index)
    assert [m['conceptId'] for m in mentions] == ['A:retrieval', 'A:graph']
    assert all(raw[m['start']:m['end']].decode() == m['surface'] for m in mentions)
    packet['sourceFileSha256'] = 'stale'
    assert source_mentions(tmp_path, packet, index) == []
    packet['sourceFileSha256'] = sha(raw)
    packet['topOpenTasks'][0]['blockHash'] = 'stale'
    assert source_mentions(tmp_path, packet, index) == []


def test_ambiguous_names_and_outside_root_are_excluded(tmp_path):
    terms = [SimpleNamespace(name='graph', id=i, synonyms=[]) for i in ('A:1', 'B:2')]
    index = mention_index(terms)
    assert index[1] is None
    assert source_mentions(tmp_path, {'sourceRef': '../tasks.md'}, index) == []
