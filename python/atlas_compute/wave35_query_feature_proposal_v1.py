"""Read-only query feature proposal helpers. These never authorize persistence."""
import hashlib
import json
import math


def digest_bytes(raw):
    return hashlib.sha256(raw).hexdigest()


def canonical_digest(value):
    return digest_bytes(json.dumps(value, sort_keys=True, separators=(",", ":"),
                                   ensure_ascii=False, allow_nan=False).encode("utf-8"))


def propose_row(*, ordinal, canonical_id, source_ref, content_sha256, source_revision, workspace_revision,
                membership, values, mask, names, identity):
    if len(names) != 13 or len(set(names)) != 13 or len(values) != 13 or not 0 <= mask <= 0x1fff:
        raise ValueError("FEATURE_LAYOUT_INVALID")
    if (membership["canonicalId"] != canonical_id or membership["status"] != "EXACT_MEMBERSHIP_CANDIDATE"
            or len(membership["qualifiedPacketKeys"]) != 1):
        raise ValueError("PACKET_MEMBERSHIP_INVALID")
    if not all(isinstance(x, str) and x for x in
               (canonical_id, source_ref, content_sha256, source_revision, workspace_revision)):
        raise ValueError("SOURCE_IDENTITY_MISSING")
    if not all(math.isfinite(float(x)) for x in values):
        raise ValueError("NONFINITE_FEATURE")
    observations = {name: float(values[i]) if mask & (1 << i) else None
                    for i, name in enumerate(names)}
    row = {"ordinal": ordinal, "canonicalId": canonical_id, "sourceRef": source_ref,
           "contentSha256": content_sha256,
           "packetKey": membership["qualifiedPacketKeys"][0],
           "sourceRevision": source_revision, "workspaceRevision": workspace_revision,
           "featureMaskU16": mask, "observations": observations}
    row["inputDigest"] = canonical_digest({"identity": identity, "row": row})
    return row
