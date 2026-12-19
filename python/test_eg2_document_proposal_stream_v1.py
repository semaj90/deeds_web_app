from types import SimpleNamespace
from unittest.mock import patch

import numpy as np
import pytest

from atlas_okf_docs_pipeline import iter_eg2_document_proposals_v1


def chunk(i):
    return SimpleNamespace(chunk_id=f"chunk-{i}", source_id="source",
                           source_revision="rev", document_checksum="digest", chunk_evidence_revision="evidence",
                           start_byte=0, end_byte=4,
                           start_char=0, end_char=4, text="text")


def test_stream_is_bounded_and_pinned():
    consumed = []
    def chunks():
        for i in range(5):
            consumed.append(i)
            yield chunk(i)
    def embed(manifest, texts, **kwargs):
        return np.ones((len(texts), 768), dtype=np.float32), {
            "artifact_manifest_sha256": "a" * 64, "tokenizer_sha256": "b" * 64,
            "input_sha256": [f"{i:064x}" for i in range(len(texts))]}
    with patch("atlas_okf_docs_pipeline._embed_manifest_texts_v1", side_effect=embed):
        stream = iter_eg2_document_proposals_v1(
            SimpleNamespace(embedding_backend="EG2_ONNX"), chunks(),
            expected_artifact_sha256="a" * 64, expected_tokenizer_sha256="b" * 64)
        rows, vectors = next(stream)
        assert consumed == [0, 1, 2, 3]
        assert vectors.shape == (4, 768)
        assert not rows[0]["projection_admitted"]
        assert next(stream)[0][0]["stream_ordinal"] == 4
        with pytest.raises(StopIteration):
            next(stream)


def test_stream_refuses_changed_worker_identity():
    with patch("atlas_okf_docs_pipeline._embed_manifest_texts_v1", return_value=(
        np.ones((1, 768), dtype=np.float32),
        {"artifact_manifest_sha256": "c" * 64, "tokenizer_sha256": "b" * 64})):
        stream = iter_eg2_document_proposals_v1(
            SimpleNamespace(embedding_backend="EG2_ONNX"), [chunk(0)],
            expected_artifact_sha256="a" * 64, expected_tokenizer_sha256="b" * 64)
        with pytest.raises(ValueError, match="FINGERPRINT_MISMATCH"):
            next(stream)


def test_stream_requires_per_row_prepared_input_digests():
    with patch("atlas_okf_docs_pipeline._embed_manifest_texts_v1", return_value=(
        np.ones((1, 768), dtype=np.float32),
        {"artifact_manifest_sha256": "a" * 64, "tokenizer_sha256": "b" * 64,
         "input_sha256": []})):
        stream = iter_eg2_document_proposals_v1(
            SimpleNamespace(embedding_backend="EG2_ONNX"), [chunk(0)],
            expected_artifact_sha256="a" * 64, expected_tokenizer_sha256="b" * 64)
        with pytest.raises(ValueError, match="INPUT_DIGESTS_REQUIRED"):
            next(stream)


def test_stream_rejects_incorrect_utf8_byte_span_before_embedding():
    invalid = chunk(0)
    invalid.text = "é"
    with patch("atlas_okf_docs_pipeline._embed_manifest_texts_v1") as embed:
        stream = iter_eg2_document_proposals_v1(
            SimpleNamespace(embedding_backend="EG2_ONNX"), [invalid],
            expected_artifact_sha256="a" * 64, expected_tokenizer_sha256="b" * 64)
        with pytest.raises(ValueError, match="CHUNK_LINEAGE_INVALID"):
            next(stream)
        embed.assert_not_called()
