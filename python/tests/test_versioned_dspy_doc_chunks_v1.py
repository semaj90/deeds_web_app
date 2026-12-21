import hashlib
import importlib.util
from pathlib import Path

import pytest

SCRIPT = Path(__file__).resolve().parents[2] / "scripts/atlas/build-versioned-dspy-doc-chunk-proposals-v1.py"
spec = importlib.util.spec_from_file_location("versioned_dspy_chunks", SCRIPT)
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


def test_version_scope():
    assert module.scoped_url("https://dspy.ai/3.5.0/api/")
    assert not module.scoped_url("https://dspy.ai/3.4.1/api/")
    assert not module.scoped_url("https://dspy.ai.evil.example/3.5.0/")
    assert not module.scoped_url("https://dspy.ai/3.5.01/")


def test_exact_utf8_artifact_and_rejection(tmp_path):
    data = "# Référence\n\n```python\ndef f():\n    return 'é'\n```".encode()
    (tmp_path / "page.txt").write_bytes(data)
    page = {
        "status": "FETCHED", "canonicalUrl": "https://dspy.ai/3.5.0/api/",
        "resolvedUrl": "https://dspy.ai/3.5.0/api/",
        "artifactRefs": {"normalizedText": "page.txt"},
        "normalizedTextSha256": module.digest(data), "rawHtmlSha256": "sha256:" + "0" * 64,
    }
    chunks = list(module.page_chunks(tmp_path, page, "test"))
    assert chunks
    for row in chunks:
        chunk = row["chunk"]
        assert data[chunk["start_byte"]:chunk["end_byte"]] == chunk["text"].encode()
        assert chunk["document_checksum"] == hashlib.sha256(data).hexdigest()
        assert not row["trainingEligible"]
    (tmp_path / "page.txt").write_bytes(data + b"x")
    with pytest.raises(ValueError, match="HASH_MISMATCH"):
        list(module.page_chunks(tmp_path, page, "test"))


def test_reject_redirect_and_path_escape(tmp_path):
    page = {"status": "FETCHED", "canonicalUrl": "https://dspy.ai/3.5.0/",
            "resolvedUrl": "https://dspy.ai/latest/"}
    with pytest.raises(ValueError, match="VERSION_SCOPE"):
        list(module.page_chunks(tmp_path, page, "test"))
    page["resolvedUrl"] = page["canonicalUrl"]
    page["artifactRefs"] = {"normalizedText": "../outside.txt"}
    with pytest.raises(ValueError, match="PATH_ESCAPE"):
        list(module.page_chunks(tmp_path, page, "test"))
