"""Offline DSPy contract probe on a bounded canonical chunk readback from stdin."""
import hashlib
import json
import sys

from dspy.utils import DummyLM
from parent_atlas_ontology.dspy_memory_conflict_judge_v1 import (
    build_dspy_memory_conflict_predictor_v1, judge_source_bound_memory_conflict_v1,
)

row = json.load(sys.stdin)
text = row["text"].encode("utf-8")
if not text or len(text) > 8192 or hashlib.sha256(text).hexdigest() != row["chunk_checksum"]:
    raise ValueError("CANONICAL_CHUNK_CHECKSUM_MISMATCH")
span = {"chunk_id": row["chunk_id"], "evidence_revision": row["evidence_revision"],
        "start_byte": 0, "end_byte": len(text), "text_sha256": row["chunk_checksum"]}
eid = f'{row["chunk_id"]}:{row["evidence_revision"]}:0:{len(text)}'
output = {"verdict": "CONSISTENT", "supporting_evidence_ids": [eid],
          "rationale": "Both identical claims refer to the same source passage."}
lm = DummyLM([{"judgment_json": json.dumps(output)}])
args = dict(existing_id="source-passage", proposed_id="comparison-passage",
            revision_context=row["source_revision"], existing_claim=row["text"], proposed_claim=row["text"],
            scope_authorized=True, canonical_chunks={row["chunk_id"]: row}, evidence_spans=[span],
            predictor=build_dspy_memory_conflict_predictor_v1(), lm=lm)
receipt = judge_source_bound_memory_conflict_v1(**args)
try:
    judge_source_bound_memory_conflict_v1(**{**args, "scope_authorized": False})
    raise AssertionError("UNAUTHORIZED_SCOPE_ACCEPTED")
except ValueError as error:
    if str(error) != "CONFLICT_SOURCE_SCOPE_UNQUALIFIED":
        raise
print(json.dumps({"mode": "OFFLINE_DSPY_DUMMY_LM", "verdict": receipt["proposal"]["judgment"]["verdict"],
                  "receiptSha256": receipt["checksumSha256"], "modelCalls": len(lm.history),
                  "unauthorizedScopeRejected": True, "canonicalAuthority": False,
                  "writesPerformed": False}))
