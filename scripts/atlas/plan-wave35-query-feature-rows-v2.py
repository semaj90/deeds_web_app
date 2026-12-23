"""Stage query-scoped feature proposals locally. No database connections or writes to stores."""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "python"))
from atlas_compute.wave35_query_feature_proposal_v1 import digest_bytes, canonical_digest, propose_row
import pyarrow.ipc as ipc

root = Path(".tmp/review")


def read(name):
    raw = (root / name).read_bytes()
    return raw, json.loads(raw.decode("utf-8-sig"))


def main():
    _, receipt = read("wave35-same-model-features-v1.json")
    _, checked = read("wave35-same-model-features-readback-v1.json")
    membership_raw, membership = read("wave35-frozen-packet-membership-v1.json")
    cohort_raw, cohort = read("lineage-query-replay-v10.json")
    _, catalog = read("wave35-schema-gaps-v4.json")
    wire = (root / "wave35-same-model-features-v1.arrow").read_bytes()
    if (digest_bytes(wire) != receipt["arrowSha256"] or checked["arrowSha256"] != receipt["arrowSha256"]
            or digest_bytes(cohort_raw) != receipt["cohortSha256"]
            or not checked["sameModelIdentityVerified"] or not checked["lexicalAndStructuralArithmeticVerified"]
            or membership["readOnly"] is not True or membership["writesPerformed"] is not False
            or catalog["mode"] != "READ_ONLY" or not catalog["migration"]["catalogColumnsPresent"]
            or not catalog["migration"]["catalogConstraintPresent"]):
        raise ValueError("INPUT_RECEIPT_INVALID")
    batch = ipc.open_stream(wire).read_next_batch()
    meta = batch.schema.metadata
    for key, expected in {
        "atlas.query_sha256": receipt["querySha256"],
        "atlas.query_vector_sha256": receipt["queryVectorSha256"],
        "atlas.query_model_revision": receipt["modelRevision"],
        "atlas.document_model_revision": receipt["modelRevision"],
        "atlas.ordinal_checksum": receipt["ordinalChecksum"],
        "atlas.rank_schema_sha256": receipt["featureSchemaSha256"],
        "atlas.endianness": "LITTLE_ENDIAN", "atlas.bit_order": "LSB0",
    }.items():
        if meta[key.encode()].decode() != expected:
            raise ValueError("ARROW_IDENTITY_MISMATCH:" + key)
    members = sorted(cohort["corpusManifest"], key=lambda m: m["ordinal"])
    bindings = membership["results"]
    if len(members) != 64 or len(bindings) != 64 or batch.num_rows != 64:
        raise ValueError("COHORT_SIZE_INVALID")
    identity = {k: receipt[k] for k in ("querySha256", "queryVectorSha256", "modelRevision",
                "ordinalChecksum", "featureSchemaSha256", "arrowSha256")}
    identity["membershipReceiptSha256"] = digest_bytes(membership_raw)
    identity["producer"] = "atlas.wave35.query-feature-proposal.v1"
    revision = "sha256:" + canonical_digest(identity)
    data = batch.to_pydict()
    rows = []
    for i, member in enumerate(members):
        if (data["ordinal"][i] != i or member["ordinal"] != i or bindings[i]["rowId"] != member["rowId"]
                or data["canonical_id"][i] != member["canonicalId"]
                or data["source_revision"][i] != member["sourceRevision"]
                or data["workspace_revision"][i] != member["workspaceRevision"]):
            raise ValueError("ROW_IDENTITY_MISMATCH")
        rows.append(propose_row(ordinal=i, canonical_id=member["canonicalId"],
                    source_ref=member["sourceRef"], content_sha256=member["contentSha256"],
                    source_revision=member["sourceRevision"], workspace_revision=member["workspaceRevision"],
                    membership=bindings[i], values=data["rank_features_13d"][i],
                    mask=data["feature_mask_u16"][i], names=receipt["featureNames"], identity=identity))
    report = {"schema": "atlas.wave35.query-feature-proposal.v2", "status": "PROPOSAL_ONLY",
              "featureRevision": revision, "identity": identity, "featureNames": receipt["featureNames"],
              "target": catalog["queryFeatureOwner"], "rows": rows,
              "blockers": ["STATIC_PROJECTION_BINDINGS_MISSING", "CANONICAL_DOCUMENT_VECTORS_UNVERIFIED",
                           "WRITE_AUTHORIZATION_MISSING"], "writesPerformed": False,
              "canonicalAuthority": False, "productionAdmission": False, "trainingEligible": False}
    with (root / "wave35-query-feature-proposal-v2-source-bound.json").open("x", encoding="utf-8") as f:
        json.dump(report, f, indent=2, allow_nan=False)
        f.write("\n")
    print(json.dumps({"rows": len(rows), "featureRevision": revision, "status": report["status"]}))


if __name__ == "__main__":
    main()
