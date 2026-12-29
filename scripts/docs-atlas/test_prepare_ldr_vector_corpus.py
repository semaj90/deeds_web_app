from pathlib import Path
import sys
import unittest
from unittest.mock import patch
import io
import json
import importlib.util

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(Path(__file__).resolve().parent))

MODULE_PATH = Path(__file__).with_name("prepare-ldr-vector-corpus.py")
MODULE_SPEC = importlib.util.spec_from_file_location("prepare_ldr_vector_corpus", MODULE_PATH)
MODULE = importlib.util.module_from_spec(MODULE_SPEC)
assert MODULE_SPEC is not None and MODULE_SPEC.loader is not None
MODULE_SPEC.loader.exec_module(MODULE)
build_chunk_rows = MODULE.build_chunk_rows
load_verified_captures = MODULE.load_verified_captures


class PrepareLdrVectorCorpusTests(unittest.TestCase):
    def test_wrong_worker_or_input_is_not_staged(self):
        health = dict(MODULE.CPU_PINS, instance_id="test", provider_mode="cpu", providers=["CPUExecutionProvider"])
        response = dict(health, execution_providers=health["providers"], tokenizer_sha256=MODULE.TOKENIZER,
                        truncated_count=0, input_sha256=[MODULE._sha((MODULE.PREFIX+"test").encode())],
                        embeddings={"768": [[1.] + [0.] * 767]})
        for change in ({"worker_source_sha256": "0"*64}, {"input_sha256": []}, {"truncated_count": 1},
                       {"embeddings": {"768": [[2.] * 768]}}):
            replies = [io.BytesIO(json.dumps(obj).encode()) for obj in (health, response | change)]
            with patch.object(MODULE.urllib.request, "urlopen", side_effect=replies), self.assertRaises(ValueError):
                MODULE.embed_eg2_sidecar_768(["test"], base_url="http://127.0.0.1:8094", model="embeddinggemma2")

    def test_capture_metadata_cannot_switch_fetcher(self):
        original = MODULE.json.loads
        def tamper(text):
            obj = original(text)
            if obj.get("schema") == "atlas.okf.ldr.capture.v1":
                obj["fetcher"] = "BEAUTIFULSOUP_HTTP"
            return obj
        with patch.object(MODULE.json, "loads", side_effect=tamper), self.assertRaisesRegex(ValueError, "CAPTURE_METADATA_INVALID"):
            load_verified_captures(["docs/.okf/ldr/manifest-ebab0307-97e2-4026-ab7e-6d08db44499b.json"], "FIRECRAWL_V2")

    def test_verified_firecrawl_captures_build_external_chunk_proposals(self):
        manifests = [
            "docs/.okf/ldr/manifest-ebab0307-97e2-4026-ab7e-6d08db44499b.json",
            "docs/.okf/ldr/manifest-76839544-4775-496e-9102-846ff58d3368.json",
        ]
        captures = load_verified_captures(manifests, "FIRECRAWL_V2")
        rows = build_chunk_rows(captures, maximum_chars=1200, overlap_chars=100)

        self.assertEqual(len(captures), 4)
        self.assertGreater(len(rows), 4)
        self.assertTrue(all(row["canonicalAuthority"] is False for row in rows))
        self.assertTrue(all(row["embedding"] is None for row in rows))
        self.assertTrue(all(row["page"]["sourceEvidenceRevision"].startswith("sha256:") for row in rows))
        self.assertTrue(all(row["chunk"]["start_byte"] < row["chunk"]["end_byte"] for row in rows))

    def test_verified_beautifulsoup_captures_are_a_distinct_capture_cohort(self):
        captures = load_verified_captures(
            ["docs/.okf/ldr/manifest-76839544-4775-496e-9102-846ff58d3368.json"],
            "BEAUTIFULSOUP_HTTP",
        )
        self.assertEqual(len(captures), 4)
        self.assertTrue(all(capture["metadata"]["fetcher"] == "BEAUTIFULSOUP_HTTP" for capture in captures))

    def test_chunk_window_validation_fails_closed(self):
        captures = load_verified_captures(
            ["docs/.okf/ldr/manifest-ebab0307-97e2-4026-ab7e-6d08db44499b.json"],
            "FIRECRAWL_V2",
        )
        with self.assertRaisesRegex(ValueError, "INVALID_CHUNK_WINDOW"):
            build_chunk_rows(captures, maximum_chars=0, overlap_chars=0)

    def test_embed_eg2_sidecar_fails_closed_on_wrong_model_or_dim(self):
        import io
        import json
        from unittest.mock import patch

        class _FakeResp(io.BytesIO):
            def __enter__(self): return self
            def __exit__(self, *args): self.close()

        bad_model = _FakeResp(json.dumps({
            "model_id": "ornith-1.5-9b",
            "embeddings": {"768": [[0.1] * 768]},
        }).encode("utf-8"))
        with patch("urllib.request.urlopen", return_value=bad_model):
            with self.assertRaisesRegex(ValueError, "EG2_HEALTH_PIN_MISMATCH|EG2_MODEL_ID_REJECTED"):
                MODULE.embed_eg2_sidecar_768(["test"], base_url="http://127.0.0.1:8094", model="embeddinggemma2")

        bad_dim = _FakeResp(json.dumps({
            "model_id": "onnx-community/embeddinggemma2-q8",
            "embeddings": {"768": [[0.1] * 384]},
        }).encode("utf-8"))
        with patch("urllib.request.urlopen", return_value=bad_dim):
            with self.assertRaisesRegex(ValueError, "EG2_HEALTH_PIN_MISMATCH|EMBEDDING_VECTOR_INVALID"):
                MODULE.embed_eg2_sidecar_768(["test"], base_url="http://127.0.0.1:8094", model="embeddinggemma2")

    def test_embed_eg2_cpu_8094_batch_cap_and_endpoint_isolation(self):
        import inspect

        self.assertEqual(inspect.signature(MODULE.embed_eg2_sidecar_768).parameters["batch_size"].default, 4)
        for bad_url, bad_batch in (
            ("http://127.0.0.1:8094", 5),
            ("http://127.0.0.1:8094", 0),
            ("http://127.0.0.1:18094", 4),
        ):
            with self.assertRaisesRegex(ValueError, "EG2_CPU_ENDPOINT_OR_BATCH_INVALID"):
                MODULE.embed_eg2_sidecar_768(["test"], base_url=bad_url, model="embeddinggemma2", batch_size=bad_batch)

        health = dict(MODULE.CPU_PINS, instance_id="inst-1", provider_mode="cpu", providers=["CPUExecutionProvider"])
        texts = [f"chunk-{i}" for i in range(5)]
        seen_sizes = []

        def _fake_urlopen(req, timeout=0):
            url = req if isinstance(req, str) else req.full_url
            if url.endswith("/health"):
                return io.BytesIO(json.dumps(health).encode("utf-8"))
            body = json.loads(req.data.decode("utf-8"))
            batch = body["texts"]
            seen_sizes.append(len(batch))
            resp = dict(
                health,
                execution_providers=health["providers"],
                tokenizer_sha256=MODULE.TOKENIZER,
                truncated_count=0,
                input_sha256=[MODULE._sha(t.encode("utf-8")) for t in batch],
                embeddings={"768": [[1.0] + [0.0] * 767 for _ in batch]},
            )
            return io.BytesIO(json.dumps(resp).encode("utf-8"))

        with patch.object(MODULE.urllib.request, "urlopen", side_effect=_fake_urlopen):
            vecs, lineage = MODULE.embed_eg2_sidecar_768(texts, base_url="http://127.0.0.1:8094", model="embeddinggemma2")
        self.assertEqual(seen_sizes, [4, 1])
        self.assertEqual(len(vecs), 5)
        self.assertEqual(lineage["representation_id"], "embeddinggemma2-q8-challenger")


if __name__ == "__main__":
    unittest.main()
