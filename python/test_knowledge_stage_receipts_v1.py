import pytest

from atlas_okf_docs_pipeline import build_knowledge_stage_receipts_v1


def test_stage_receipts_bind_revisions_and_observations():
    def build(count=2, workspace="ws"):
        return build_knowledge_stage_receipts_v1(
            manifest_revision="manifest", workspace_revision=workspace, producer_revision="producer",
            stages={"chunking": {"status": "PROVEN", "chunks": count}},
        )[0]

    receipt = build()
    assert receipt == build()
    assert receipt["receipt_checksum"] != build(3)["receipt_checksum"]
    assert receipt["receipt_checksum"] != build(workspace="other")["receipt_checksum"]
    assert receipt["canonical_authority"] is False
    assert receipt["cache_reuse_authorized"] is False


def test_stage_receipts_reject_missing_identity_and_unknown_status():
    with pytest.raises(ValueError, match="IDENTITY_REQUIRED"):
        build_knowledge_stage_receipts_v1(
            manifest_revision="", workspace_revision="ws", producer_revision="p", stages={})
    with pytest.raises(ValueError, match="STATUS_INVALID"):
        build_knowledge_stage_receipts_v1(
            manifest_revision="m", workspace_revision="ws", producer_revision="p",
            stages={"projection": {"status": "CACHED"}})
