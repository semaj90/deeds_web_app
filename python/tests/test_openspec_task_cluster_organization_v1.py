import hashlib
import importlib.util
from pathlib import Path

import pytest


ROOT = Path(__file__).resolve().parents[2]


def load_script(name):
    spec = importlib.util.spec_from_file_location(name, ROOT / 'scripts' / 'atlas' / f'{name}.py')
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


organizer = load_script('organize-openspec-task-clusters-v1')
classifier = load_script('classify-openspec-cluster-canary-v1')


def test_source_verification_rejects_stale_and_traversal(tmp_path):
    source = b'- [ ] Verify PostgreSQL index\r\n'
    (tmp_path / 'tasks.md').write_bytes(source)
    row = dict(sourceRef='tasks.md', sourceSha256='sha256:' + hashlib.sha256(source).hexdigest(),
               line=1, text='Verify PostgreSQL index')
    classifier.verify_source(row, tmp_path)
    with pytest.raises(ValueError, match='SOURCE_REVISION_STALE'):
        classifier.verify_source(row | {'sourceSha256': 'sha256:' + '0' * 64}, tmp_path)
    with pytest.raises(ValueError, match='SOURCE_PATH_UNQUALIFIED'):
        classifier.verify_source(row | {'sourceRef': '../outside.md'}, tmp_path)


def test_clusters_preserve_identity_and_reject_duplicate_ids():
    rows = [dict(taskId=f'task:{i}', taskRevision=f'rev:{i}', sourceRef='tasks.md',
                 sourceSha256='sha256:' + 'a' * 64, scope='repo:deeds', status='OPEN',
                 proposedDomains=[domain], text=text)
            for i, (domain, text) in enumerate([
                ('database', 'PostgreSQL index migration'), ('database', 'PostgreSQL foreign key'),
                ('gpu', 'CUDA GPU memory lease'), ('gpu', 'CUDA GPU kernel profiling')])]
    assignments, summary = organizer.organize(rows, 2)
    assert {r['taskId'] for r in assignments} == {r['taskId'] for r in rows}
    assert not summary['canonicalAuthority'] and not summary['databaseWrites']
    assert organizer.organize(list(reversed(rows)), 2)[0] == assignments
    with pytest.raises(ValueError, match='DUPLICATE_TASK_ID'):
        organizer.organize(rows + [rows[0]], 2)


def test_source_line_rejects_changed_text(tmp_path):
    source = b'- [x] Actual task\n'
    (tmp_path / 'tasks.md').write_bytes(source)
    row = dict(sourceRef='tasks.md', sourceSha256='sha256:' + hashlib.sha256(source).hexdigest(),
               line=1, text='Different task')
    with pytest.raises(ValueError, match='TASK_LINE_MISMATCH'):
        classifier.verify_source(row, tmp_path)
