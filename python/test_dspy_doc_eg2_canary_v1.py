import importlib.util
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location(
    "dspy_doc_canary", ROOT / "scripts/atlas/evaluate-dspy-doc-eg2-canary-v1.py")
canary = importlib.util.module_from_spec(spec)
spec.loader.exec_module(canary)


def test_selection_is_order_independent_and_bounded():
    pages = [{"status": "FETCHED", "canonicalUrl": f"https://dspy.ai/3.5.0/{i}/"}
             for i in range(20)]
    assert canary.select_pages_v1(pages, 8, "snapshot") == canary.select_pages_v1(pages[::-1], 8, "snapshot")
    assert len(canary.select_pages_v1(pages, 8, "snapshot")) == 8


def test_duplicate_page_identity_refused():
    page = {"status": "FETCHED", "canonicalUrl": "https://dspy.ai/3.5.0/api/"}
    with pytest.raises(ValueError, match="DUPLICATE_PAGE_URL"):
        canary.select_pages_v1([page, page], 1, "snapshot")
