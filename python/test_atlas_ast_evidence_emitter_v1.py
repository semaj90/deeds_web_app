import json
import hashlib
import unittest

import miniforge_nlp_sidecar as sidecar
from atlas_ast_evidence_emitter_v1 import emit_ast_evidence, to_ndjson

SRC = ('// é \U0001F600\r\nexport async function f() { return 1; }\r\n'
       'export interface Shape { a: number }\r\nconst U = z.object({});\r\n')


class EmitterTests(unittest.TestCase):
    def setUp(self):
        self.raw = SRC.encode("utf-8")
        self.features = sidecar._code_features_ast_grep(SRC, "typescript")

    def test_spans_read_back_exactly_with_crlf_and_non_ascii(self):
        ok, refused = emit_ast_evidence(source_ref="a.ts", source_bytes=self.raw, features=self.features,
                                        parser_revision="ast-grep-py@0.45.3", domain_label="graph")
        self.assertTrue(ok)
        for p in ok:
            body = self.raw[p.byte_start:p.byte_end].decode("utf-8")
            self.assertIn(p.symbol_name, body)
            self.assertEqual(p.source_sha256, hashlib.sha256(self.raw).hexdigest())
            self.assertEqual(p.domain_proposal, "ATLASDOM:graph")
            self.assertEqual(p.ontology_revision_status, "NOT_PROVIDED")
            self.assertIsNone(p.ontology_revision)
            self.assertFalse(p.canonical_authority)

    def test_changed_source_is_refused_not_guessed(self):
        other = SRC.replace("return 1", "return 2").encode()
        ok, refused = emit_ast_evidence(source_ref="a.ts", source_bytes=other, features=self.features,
                                        parser_revision="r")
        self.assertTrue(any(r["reason"] in ("SPAN_READBACK_FAILED", "NATIVE_SPAN_READBACK_MISMATCH") for r in refused))

    def test_ndjson_round_trips_and_proposal_only_labels_get_no_domain(self):
        ok, _ = emit_ast_evidence(source_ref="a.ts", source_bytes=self.raw, features=self.features,
                                  parser_revision="r", domain_label="workflow", ontology_revision="sha256:" + "a" * 64)
        lines = to_ndjson(ok).splitlines()
        self.assertEqual(len(lines), len(ok))
        rec = json.loads(lines[0])
        self.assertIsNone(rec["domain_proposal"])
        self.assertEqual(rec["ontology_revision_status"], "PROVIDED")

    def test_features_carry_native_utf8_byte_spans(self):
        spans = [f for f in self.features if f.byteStart is not None]
        self.assertEqual(len(spans), len(self.features))
        for f in spans:
            self.assertEqual(self.raw[f.byteStart:f.byteEnd].decode("utf-8"), f.rawText)



class OboEvidenceTests(unittest.TestCase):
    def test_reviewed_taxonomy_edges_read_back_exactly(self):
        from atlas_ast_evidence_emitter_v1 import emit_obo_edge_evidence
        rel = ".okf/ontologies/atlas-domain-taxonomy-v1.obo"
        ok, refused = emit_obo_edge_evidence(rel)
        self.assertEqual(refused, [])
        self.assertTrue(ok)
        from parent_atlas_ontology import obo_register_tuple_driver_v1 as drv
        raw = (drv.REPO_ROOT / rel).read_bytes()
        for p in ok:
            self.assertEqual(p.source_sha256, hashlib.sha256(raw).hexdigest())
            self.assertEqual(p.ontology_revision, "sha256:" + p.source_sha256)
            self.assertIn(p.symbol_name.split()[-1], raw[p.byte_start:p.byte_end].decode("utf-8"))
            self.assertFalse(p.canonical_authority)


if __name__ == "__main__":
    unittest.main()
