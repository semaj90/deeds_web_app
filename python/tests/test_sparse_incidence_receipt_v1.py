import hashlib
import unittest

import numpy as np

from atlas_compute.sparse_relations import _binary_incidence_checksum


class SparseIncidenceReceiptTest(unittest.TestCase):
    def test_matches_dense_row_major_uint8(self):
        for rows, cols, pairs in [
            (0, 0, []), (3, 0, []), (3, 5, [(0, 0), (0, 4), (2, 1)]),
            (300, 400, [(0, 0), (175, 399), (299, 399)]),
        ]:
            dense = np.zeros((rows, cols), dtype=np.uint8)
            for row, col in pairs:
                dense[row, col] = 1
            self.assertEqual(_binary_incidence_checksum(rows, cols, pairs),
                             hashlib.sha256(dense.tobytes()).hexdigest())

    def test_empty_support_and_explicit_zero_softmax(self):
        try:
            import torch
        except ImportError:
            self.skipTest("PyTorch unavailable")
        from atlas_compute.sparse_relations import sparse_relation_softmax
        indices = torch.tensor([[0, 0, 2], [0, 2, 1]])
        values = torch.tensor([0.0, 0.0, 0.0])
        logits = torch.sparse_coo_tensor(indices, values, (4, 3)).coalesce()
        for dim in (0, 1):
            output, receipt = sparse_relation_softmax(logits, dim=dim)
            self.assertEqual(output._nnz(), 3)
            self.assertLess(receipt.max_row_sum_error, 1e-6)
            expected = torch.sparse.softmax(logits, dim=dim).to_dense()
            torch.testing.assert_close(output.to_dense(), expected)


if __name__ == "__main__":
    unittest.main()
