from __future__ import annotations

import importlib.util
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO_ROOT / "python"))

SCRIPT_PATH = REPO_ROOT / "scripts/atlas/build-feature-label-obo-proposals-v1.py"
SPEC = importlib.util.spec_from_file_location("build_feature_label_obo_proposals_v1", SCRIPT_PATH)
assert SPEC and SPEC.loader
mod = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(mod)


def test_proposal_obo_builds_valid_stanzas_parseable_by_obo_driver(tmp_path: Path) -> None:
    from parent_atlas_ontology import obo_register_tuple_driver_v1 as drv

    obo_text, summary = mod.build_proposal_obo_v1()
    assert summary["canonicalAuthority"] is False
    assert summary["databaseWrites"] is False
    assert summary["terms"] >= 20
    assert summary["keywords"] >= 100

    out = tmp_path / "test.proposal.obo"
    out.write_text(obo_text, encoding="utf-8")
    terms, _typedefs, _sha = drv.parse_obo(out.name, repo_root=tmp_path)
    assert len(terms) == summary["terms"]
    assert "ATLASFEAT:database.postgresql.indexing.gin" in terms
    assert any(p == "is_a" and o == "ATLASDOM:database.postgresql" for p, o, _a, _b in terms["ATLASFEAT:database.postgresql.indexing.gin"].edges)


def test_keyword_matcher_routes_pg18_gin_svelte5_and_pfb1_with_bitmask() -> None:
    pg = mod.match_keywords_to_feature_labels_v1("Use GIN index with @> array containment on member_tree_node_ids")
    assert pg["hits"][0]["featureLabel"] == "database.postgresql.indexing.gin"
    assert pg["pfb1BitmaskHex"] != "0x0000000000000000"

    s5 = mod.match_keywords_to_feature_labels_v1("Refactor component to Svelte 5 $state and $derived with #snippet")
    assert s5["hits"][0]["featureLabel"] == "frontend.svelte5.runes"

    pfb = mod.match_keywords_to_feature_labels_v1("Pack PFB1 104B nibble bitset with Arrow IPC")
    assert pfb["hits"][0]["featureLabel"] == "binary.pfb1.nibble"


def test_aho_corasick_word_boundary_suppression_and_roaring64_roundtrip() -> None:
    # 'gin' must NOT false-positive inside 'engine', 'login', 'begin', or 'margin'
    false_pos = mod.match_keywords_to_feature_labels_v1("The login engine will begin rendering margin layout")
    matched_labels = {h["featureLabel"] for h in false_pos["hits"]}
    assert "database.postgresql.indexing.gin" not in matched_labels

    # Valid match round-trips through the little-endian Roaring64 array container
    hit = mod.match_keywords_to_feature_labels_v1("CREATE INDEX USING gin WITH jsonb_path_ops")
    assert hit["matcherEngine"] == "aho_corasick_word_boundary_v1"
    mask_int = int(hit["pfb1BitmaskHex"], 16)
    assert mask_int > 0
    blob = bytes.fromhex(hit["pfb1Roaring64Hex"])
    assert mod.unpack_pfb1_roaring64_container_v1(blob) == mask_int
    assert mod.unpack_pfb1_roaring64_container_v1(mod.pack_pfb1_roaring64_container_v1(0)) == 0
