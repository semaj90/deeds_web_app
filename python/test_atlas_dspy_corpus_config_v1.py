import json
from pathlib import Path
import unittest
import hashlib
import tempfile

from atlas_dspy_corpus_config_v1 import parse_json_no_duplicates, validate_dspy_corpus_source_v1, qualified_dspy_snapshot_version_v1


ROOT = Path(__file__).resolve().parents[1]


class DspyCorpusConfigV1Tests(unittest.TestCase):
    def test_pinned_llms_index_profile_allows_no_sitemap_only_for_index_method(self):
        config = json.loads((ROOT / ".okf/docs/dspy/corpus-3.5.0.json").read_text(encoding="utf-8"))
        self.assertEqual(validate_dspy_corpus_source_v1(config), [])
        config["captureMethod"] = "FIRECRAWL_MAP_PLUS_BEAUTIFULSOUP_HTTP"
        self.assertIn("SITEMAP_REQUIRED", validate_dspy_corpus_source_v1(config))

    def test_snapshot_version_is_bound_to_manifest_and_scope(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            digest = lambda b: "sha256:" + hashlib.sha256(b).hexdigest()
            (root / "page.md").write_bytes(b"example")
            page = {"status": "FETCHED", "canonicalUrl": "https://dspy.ai/3.5.0/api/",
                    "artifactRefs": {"normalizedText": "page.md"},
                    "normalizedTextSha256": digest(b"example")}
            pages = (json.dumps(page, ensure_ascii=False, sort_keys=True, separators=(",", ":")) + "\n").encode()
            manifest = {"versionChannel": "3.5.0", "scope": "https://dspy.ai/3.5.0/",
                        "sourceAuthority": "OFFICIAL", "pagesManifestSha256": digest(pages),
                        "canonicalAuthority": False, "admissionState": "LOCAL_UNADMITTED",
                        "pages": [page]}
            raw = json.dumps(manifest).encode()
            (root / "pages.jsonl").write_bytes(pages)
            (root / "manifest.json").write_bytes(raw)
            (root / "receipt.json").write_text(json.dumps({"manifestSha256": digest(raw),
                "filesystemSnapshotWritten": True, "datastoreWritesPerformed": False}), encoding="utf-8")
            self.assertEqual(qualified_dspy_snapshot_version_v1(root), "3.5.0")
            (root / "pages.jsonl").write_bytes(b"changed")
            with self.assertRaisesRegex(ValueError, "PAGES_DIGEST_MISMATCH"):
                qualified_dspy_snapshot_version_v1(root)

    def test_checked_in_current_and_pinned_configs_match_owner_profile(self):
        for relative_path in (
            ".okf/docs/dspy/corpus.json",
            ".okf/docs/dspy/corpus-3.4.0.json",
        ):
            with self.subTest(path=relative_path):
                config = json.loads((ROOT / relative_path).read_text(encoding="utf-8"))
                self.assertEqual(validate_dspy_corpus_source_v1(config), [])

    def test_rejects_duplicate_json_keys(self):
        with self.assertRaisesRegex(ValueError, "JSON_DUPLICATE_KEY:schema"):
            parse_json_no_duplicates('{"schema":"first","schema":"second"}')

    def test_rejects_cross_scope_urls_and_canonical_authority(self):
        config = json.loads((ROOT / ".okf/docs/dspy/corpus.json").read_text(encoding="utf-8"))
        config["discoveryIndex"] = "https://attacker.example/current/llms.txt"
        config["canonicalAuthority"] = True
        errors = validate_dspy_corpus_source_v1(config)
        self.assertIn("URL_OUTSIDE_DECLARED_SCOPE:discoveryIndex", errors)
        self.assertIn("CANONICAL_AUTHORITY_MUST_BE_FALSE", errors)

    def test_rejects_wrong_firecrawl_endpoint(self):
        config = json.loads((ROOT / ".okf/docs/dspy/corpus.json").read_text(encoding="utf-8"))
        config["firecrawlMapEndpoint"] = "https://attacker.example/v2/map"
        self.assertIn("FIRECRAWL_ENDPOINT_INVALID", validate_dspy_corpus_source_v1(config))


if __name__ == "__main__":
    unittest.main()
