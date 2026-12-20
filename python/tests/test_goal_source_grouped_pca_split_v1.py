import importlib.util
import json
from pathlib import Path

import numpy as np
import pytest

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location('grouped_pca', ROOT / 'scripts/atlas/evaluate-frozen-eg2-pca-svd-v1.py')
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


def fixture_payload():
    refs = [f'src/file-{i // 4}.ts' for i in range(1200)]
    ids = [f'id-{i}' for i in range(len(refs))]
    digest = module.sha(json.dumps(refs, ensure_ascii=False, separators=(',', ':')).encode())
    return {'refs': refs, 'ids': ids, 'sourceMapSha256': digest, 'workspace': 'historical'}, ids


def test_split_is_deterministic_and_source_disjoint():
    payload, ids = fixture_payload()
    train, held, split = module.source_grouped_split(payload, ids, np.random.default_rng(42))
    again = module.source_grouped_split(payload, ids, np.random.default_rng(42))
    assert np.array_equal(train, again[0]) and np.array_equal(held, again[1])
    assert not ({payload['refs'][i] for i in train} & {payload['refs'][i] for i in held})
    assert split['overlappingFiles'] == 0 and len(held) == 256


def test_rejects_substituted_source_map_and_ordinals():
    payload, ids = fixture_payload()
    payload['refs'][0] = 'other.ts'
    with pytest.raises(ValueError, match='SOURCE_MAP_IDENTITY_MISMATCH'):
        module.source_grouped_split(payload, ids, np.random.default_rng(42))
    payload, ids = fixture_payload()
    with pytest.raises(ValueError, match='SOURCE_MAP_IDENTITY_MISMATCH'):
        module.source_grouped_split(payload, ids[::-1], np.random.default_rng(42))
