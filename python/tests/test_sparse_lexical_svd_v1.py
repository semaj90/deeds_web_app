import numpy as np
import pytest
from scipy import sparse

from atlas_compute.sparse_lexical_svd_v1 import lexical_svd_projection_v1


def test_query_uses_frozen_vocabulary_and_basis():
    x = sparse.csr_matrix([[3, 1, 0], [2, 1, 0], [0, 0, 4], [0, 1, 3]])
    result = lexical_svd_projection_v1(x, ["a", "b", "c"], ["a", "a", "b"], rank=2)
    docs = x @ result["components"].T
    q = np.array([2, 1, 0]) @ result["components"].T
    expected = (docs @ q) / (np.linalg.norm(docs, axis=1) * np.linalg.norm(q))
    np.testing.assert_allclose(result["scores"], expected)
    assert result["queryAvailable"]
    assert not lexical_svd_projection_v1(x, ["a", "b", "c"], ["unknown"], rank=2)["queryAvailable"]
    with pytest.raises(ValueError, match="VOCABULARY"):
        lexical_svd_projection_v1(x, ["a", "a", "c"], ["a"], rank=2)
