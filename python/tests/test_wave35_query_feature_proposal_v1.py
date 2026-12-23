import pytest
from atlas_compute.wave35_query_feature_proposal_v1 import propose_row


def fixture():
    return dict(ordinal=0, canonical_id="chunk", source_ref="file.ts", content_sha256="abc",
                source_revision="source", workspace_revision="workspace",
                membership={"canonicalId": "chunk", "status": "EXACT_MEMBERSHIP_CANDIDATE",
                            "qualifiedPacketKeys": ["packet"]},
                values=[0.0] * 13, mask=1, names=[str(i) for i in range(13)], identity={"query": "q"})


def test_valid_zero_is_distinct_from_missing():
    row = propose_row(**fixture())
    assert row["observations"]["0"] == 0
    assert row["observations"]["1"] is None


@pytest.mark.parametrize("change", ["membership", "mask", "nan", "source"])
def test_refusal(change):
    args = fixture()
    if change == "membership":
        args["membership"]["qualifiedPacketKeys"] = ["a", "b"]
    elif change == "mask":
        args["mask"] = 0x2000
    elif change == "nan":
        args["values"][0] = float("nan")
    else:
        args["source_ref"] = ""
    with pytest.raises(ValueError):
        propose_row(**args)


def test_digest_binds_query_and_ordinal():
    args = fixture()
    first = propose_row(**args)["inputDigest"]
    args["identity"]["query"] = "other"
    assert propose_row(**args)["inputDigest"] != first
    args["identity"]["query"] = "q"
    args["ordinal"] = 1
    assert propose_row(**args)["inputDigest"] != first
