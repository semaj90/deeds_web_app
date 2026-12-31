from __future__ import annotations

import copy
import json
import math
from pathlib import Path

import pytest
from pydantic import TypeAdapter, ValidationError

from atlas_contract_parity.multimodal_review_v1 import MultimodalReviewEnvelopeV1

FIXTURES = json.loads((Path(__file__).parent / "fixtures" / "multimodal_review_envelopes_v1.json").read_text(encoding="utf-8"))
ADAPTER = TypeAdapter(MultimodalReviewEnvelopeV1)


def test_shared_ts_python_fixtures_validate_in_all_three_lanes() -> None:
    parsed = [ADAPTER.validate_python(item) for item in FIXTURES]
    assert [item.lane for item in parsed] == ["recommendation", "image_observation", "temporal_observation"]
    assert all(item.trainingEligible is False and item.taskCompletionChanged is False for item in parsed)


@pytest.mark.parametrize(
    ("mutate", "code"),
    [
        (lambda item: item["source"].pop("sourceSha256"), "sourceSha256"),
        (lambda item: item["payload"]["citedSpans"][0].update(endByte=12), "BYTE_SPAN_MUST_BE_NONEMPTY"),
        (lambda item: item["payload"]["citedSpans"][0].update(sourceRevision="older-revision"), "CITATION_SOURCE_BINDING_STALE"),
        (lambda item: item.update(lane="image_observation"), "payload"),
        (lambda item: item.update(authority="INTERACTION_TELEMETRY"), "authority"),
        (lambda item: item.update(trainingEligible=True), "trainingEligible"),
    ],
)
def test_invalid_review_envelopes_are_rejected(mutate, code: str) -> None:
    item = copy.deepcopy(FIXTURES[0])
    mutate(item)
    with pytest.raises(ValidationError, match=code):
        ADAPTER.validate_python(item)


def test_nonfinite_score_and_stale_or_bad_media_ranges_are_rejected() -> None:
    item = copy.deepcopy(FIXTURES[0])
    item["producerScore"] = math.nan
    with pytest.raises(ValidationError):
        ADAPTER.validate_python(item)

    stale = copy.deepcopy(FIXTURES[0])
    stale["source"]["sourceRevision"] = ""
    with pytest.raises(ValidationError):
        ADAPTER.validate_python(stale)

    outside = copy.deepcopy(FIXTURES[1])
    outside["payload"]["box"]["x"] = 600
    with pytest.raises(ValidationError, match="BOX_OUTSIDE_IMAGE_BOUNDS"):
        ADAPTER.validate_python(outside)

    cross_source = copy.deepcopy(FIXTURES[1])
    cross_source["payload"]["mediaSha256"] = "sha256:" + "e" * 64
    with pytest.raises(ValidationError, match="MEDIA_BINDING_MUST_MATCH_REVIEWED_SOURCE"):
        ADAPTER.validate_python(cross_source)

    reversed_interval = copy.deepcopy(FIXTURES[2])
    reversed_interval["payload"]["endMs"] = reversed_interval["payload"]["startMs"]
    with pytest.raises(ValidationError, match="TIME_RANGE_MUST_BE_NONEMPTY"):
        ADAPTER.validate_python(reversed_interval)

    reversed_frames = copy.deepcopy(FIXTURES[2])
    reversed_frames["payload"]["endFrame"] = reversed_frames["payload"]["startFrame"] - 1
    with pytest.raises(ValidationError, match="FRAME_RANGE_REVERSED"):
        ADAPTER.validate_python(reversed_frames)
