import json
import struct
import unittest

import numpy as np
from python.atlas_masked_relief_proposal_v1 import compile_relief, encode_glb


class MaskedReliefProposalTest(unittest.TestCase):
    def fixture(self):
        return np.zeros((17,17,3),dtype=np.uint8), np.ones((17,17),dtype=bool), np.zeros((17,17))

    def test_lods_and_glb_header(self):
        rgb, mask, depth = self.fixture()
        counts = []
        for stride in (2,4,8):
            result = compile_relief(rgb, mask, depth, stride)
            counts.append(len(result[3]))
            data = encode_glb(*result)
            magic, version, size = struct.unpack_from("<4sII",data)
            self.assertEqual((magic,version,size),(b"glTF",2,len(data)))
            length = struct.unpack_from("<I",data,12)[0]
            doc = json.loads(data[20:20+length])
            self.assertEqual(doc["nodes"][0]["extras"]["coordinateFrame"],"image_relief_local")
            self.assertTrue(np.allclose(result[1][:,2],1))
        self.assertEqual(counts,[128,32,8])

    def test_mask_hole(self):
        rgb, mask, depth = self.fixture()
        mask[1,1] = False
        result = compile_relief(rgb, mask, depth, 2)
        self.assertEqual(len(result[3]),126)

    def test_depth_cliff(self):
        rgb, mask, depth = self.fixture()
        depth[:,8:] = 1
        result = compile_relief(rgb, mask, depth, 2)
        self.assertEqual(len(result[3]),112)

    def test_bad_alignment(self):
        rgb, mask, depth = self.fixture()
        with self.assertRaises(ValueError):
            compile_relief(rgb, mask[:-1], depth)

    def test_empty_mask(self):
        rgb, mask, depth = self.fixture()
        mask[:]=False
        with self.assertRaises(ValueError):
            compile_relief(rgb, mask, depth)


if __name__ == "__main__":
    unittest.main()
