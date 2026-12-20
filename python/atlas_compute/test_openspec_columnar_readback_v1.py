import hashlib
import json
import tempfile
import unittest
from pathlib import Path

import pyarrow as pa
import pyarrow.parquet as pq

from atlas_compute.openspec_columnar_readback_v1 import verify_columnar


def sha(data):
    return hashlib.sha256(data).hexdigest()


class ColumnarReadbackTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        root = Path(self.temp.name)
        self.source, self.parquet, self.receipt = (root / n for n in ('source.ndjson', 'data.parquet', 'receipt.json'))
        vocab = list('abcdefghi')
        scores = {lane: {'rawCosine': 1.0, 'adjustedScore': 1.0, 'repulsionPenalty': 0.0}
                  for lane in ('emeans', 'kmeans')}
        original = {'taskId': 't', 'taskRevision': 'r', 'sourceSha256': 's',
                    'proposedDomains': ['a'], 'cluster_id': 'em:01', 'kmeans_cluster_id': 'km:01',
                    'domain_scores': scores}
        raw = (json.dumps(original) + '\n').encode()
        self.source.write_bytes(raw)
        ordinal = sha(json.dumps([['t', 'r', 's']], separators=(',', ':')).encode())
        row = {'ordinal': 0, 'task_id': 't', 'task_revision': 'r', 'source_sha256': 's',
               'domain_signature': [1] + [0] * 8, 'active': True, 'emeans_cluster': 1, 'kmeans_cluster': 1}
        row.update({f'{lane}_{key}': val for lane, fields in scores.items() for key, val in fields.items()})
        table = pa.Table.from_pylist([row]).replace_schema_metadata(
            {b'ordinalMapSha256': ordinal.encode(), b'vocabulary': json.dumps(vocab).encode()})
        pq.write_table(table, self.parquet)
        self.receipt.write_text(json.dumps({'schema': 'atlas.typed-domain-columnar-bench.v1',
            'canonical_authority': False, 'source_ndjson_sha256': sha(raw), 'ordinal_map_sha256': ordinal,
            'rows': 1, 'active': 1, 'results': [{'sha256': sha(self.parquet.read_bytes())}]}), encoding='utf8')
        self.pin = sha(self.receipt.read_bytes())

    def verify(self, selected, pin=None):
        return verify_columnar(self.parquet, self.receipt, pin or self.pin, self.source, selected)

    def test_valid(self):
        self.assertEqual(self.verify(['t'])['selected']['t']['emeansCluster'], 1)

    def test_bad_pin(self):
        with self.assertRaisesRegex(ValueError, 'RECEIPT_CHECKSUM'):
            self.verify(['t'], '0' * 64)

    def test_duplicate_and_unknown(self):
        for selection in (['t', 't'], ['other']):
            with self.assertRaises(ValueError):
                self.verify(selection)

    def test_changed_source(self):
        self.source.write_bytes(self.source.read_bytes() + b' ')
        with self.assertRaisesRegex(ValueError, 'SOURCE_CHECKSUM'):
            self.verify(['t'])

    def test_changed_payload(self):
        self.parquet.write_bytes(self.parquet.read_bytes() + b' ')
        with self.assertRaisesRegex(ValueError, 'PAYLOAD_CHECKSUM'):
            self.verify(['t'])


if __name__ == '__main__':
    unittest.main()
