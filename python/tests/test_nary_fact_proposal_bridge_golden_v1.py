"""Golden cross-language check: checksum produced by the TypeScript producer must equal Python's recompute."""
import copy, json, pathlib, unittest
from atlas_compute.concept_tile_bridge_v1 import parse_proposal, proposal_checksum, project_candidates

FIX = json.loads((pathlib.Path(__file__).parent / "fixtures" / "nary_fact_proposal_golden_v1.json").read_text(encoding="utf-8"))
PROPOSAL = FIX["proposal"]

class GoldenTests(unittest.TestCase):
    def test_checksum_matches_typescript(self):
        self.assertEqual(proposal_checksum(PROPOSAL), PROPOSAL["proposalChecksum"])
    def test_parse_admitted(self):
        b = parse_proposal(PROPOSAL, graph_revision=PROPOSAL["graphRevision"], packet_key="packet:golden1")
        self.assertEqual(b.fact_id, "nary:" + PROPOSAL["proposalChecksum"])
        self.assertEqual(len(b.participant_ids), 3)
    def test_tampered_rejected(self):
        p = copy.deepcopy(PROPOSAL); p["predicate"] = "OTHER"
        with self.assertRaisesRegex(ValueError, "CHECKSUM_MISMATCH"):
            parse_proposal(p, graph_revision=p["graphRevision"], packet_key="packet:golden1")
    def test_not_admitted_rejected(self):
        p = copy.deepcopy(PROPOSAL); p["admission"] = "PROPOSED"; p["proposalChecksum"] = proposal_checksum(p)
        with self.assertRaisesRegex(ValueError, "NOT_ADMITTED"):
            parse_proposal(p, graph_revision=p["graphRevision"], packet_key="packet:golden1")
    def test_project_candidates_accepts_proposal(self):
        c = dict(packet_key="packet:golden1", source_revision="s", workspace_revision="w", graph_revision=PROPOSAL["graphRevision"],
                 representation_revision="r", domain_taxonomy_revision="d", feature_schema_revision="f",
                 revision_status="PROVEN", semantic_score=.8, domain_alignment=.6, nary_fact_proposals=[PROPOSAL])
        self.assertEqual(project_candidates([c]).valid_rows, (1, 0, 0, 0))
if __name__ == "__main__": unittest.main()
