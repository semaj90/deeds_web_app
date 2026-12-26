import json

import numpy as np
import pytest

import atlas_keyframe_analysis_v1 as analysis
import atlas_keyframe_pii_v1 as pii
from atlas_transcript_keyframe_align_v1 import align


def word(text, x, y):
    return {"text": text, "conf": 90.0, "bboxXYWH": [x * 3, y * 3, 30, 15]}


def frame():
    return {
        "framePtsMs": 500,
        "imageSize": [200, 100],
        "fullFrameOcr": {"raw": [], "enhanced": [word("Call", 0, 80), word("(555)", 20, 80), word("123-4567", 40, 80)]},
        "boxes": [
            {"classLabel": "person", "bboxXYXY": [10, 10, 30, 60], "ocr": {"raw": [], "enhanced": []}},
            {"classLabel": "chair", "bboxXYXY": [100, 10, 180, 60], "ocr": {"raw": [word("a@b.co", 5, 5)], "enhanced": []}},
        ],
    }


def test_ocr_scale_matches_the_analysis_owner():
    assert pii.OCR_UPSCALE == analysis.OCR_UPSCALE


def test_redacts_people_and_pii_words_and_leaves_the_original_alone():
    rgb = np.full((100, 200, 3), 200, np.uint8)
    out, receipt = pii.redact_frame(rgb, frame(), pad_fraction=0.0)
    assert (rgb == 200).all()
    assert (out[10:60, 10:30] == 0).all()           # person box
    assert (out[80:85, 40:50] == 0).all()           # second half of the split phone number
    assert (out[15:20, 105:115] == 0).all()         # email found in box OCR, offset by the crop origin
    assert (out[10:60, 150:180] == 200).all()       # the chair itself is not PII
    assert (out[80:85, 0:10] == 200).all()          # the word "Call" stays
    assert receipt["status"] == "NEEDS_HUMAN_REVIEW"
    assert "123-4567" not in json.dumps(receipt)


def test_detections_override_the_truncated_box_list():
    f = frame()
    f["detections"] = [{"classLabel": "car", "bboxXYXY": [0, 0, 5, 5]}]
    assert [r["kind"] for r in pii.find_regions(f, ("person", "vehicle"))] == ["vehicle"]


def test_providers_are_selectable_and_unknown_names_fail():
    extra = [{"kind": "face", "bboxXYXY": [1, 1, 2, 2], "source": "reviewer"}]
    assert [r["kind"] for r in pii.find_regions(frame(), ("person",), extra)] == ["person", "face"]
    with pytest.raises(ValueError, match="UNKNOWN_PII_PROVIDER"):
        pii.find_regions(frame(), ("faces",))


def test_scrubs_text_in_frames_and_aligned_rows():
    scrubbed = json.dumps(pii.scrub_frame(frame()))
    assert "123-4567" not in scrubbed and "a@b.co" not in scrubbed and "Call" in scrubbed
    rows = align([{"id": "s1", "start_ms": 0, "end_ms": 1000, "text": "SSN 123-45-6789, mail a@b.co"}], [frame()])
    safe = pii.scrub_aligned(rows)[0]
    assert safe["transcriptText"] == "SSN [SSN], mail [EMAIL]"
    assert safe["keyframes"][0]["onScreenText"] == "Call [PHONE]"


def test_receipt_says_when_only_the_truncated_box_list_was_available():
    rgb = np.zeros((100, 200, 3), np.uint8)
    assert pii.redact_frame(rgb, frame())[1]["detectionList"] == "TOP_BOXES_ONLY"
    full = {**frame(), "detections": []}
    assert pii.redact_frame(rgb, full)[1]["detectionList"] == "FULL"
