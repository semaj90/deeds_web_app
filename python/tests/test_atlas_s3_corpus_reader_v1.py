import hashlib
import sys
from pathlib import Path

import pytest

pafs = pytest.importorskip("pyarrow.fs")
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import atlas_s3_corpus_reader_v1 as reader  # noqa: E402


@pytest.fixture()
def fs(tmp_path):
    (tmp_path / "legal-corpus" / "state" / "ca").mkdir(parents=True)
    (tmp_path / "legal-corpus" / "state" / "ca" / "civ.txt").write_bytes(b"section one\n")
    return pafs.SubTreeFileSystem(tmp_path.as_posix(), pafs.LocalFileSystem())


@pytest.mark.parametrize("bucket", ["legal-evidence", "legal-library", "", "legal-corpus/../legal-evidence"])
def test_only_shared_corpus_buckets_are_readable(fs, bucket):
    with pytest.raises(reader.CorpusReadError, match="BUCKET_NOT_ALLOWED"):
        reader.list_objects(fs, bucket)


@pytest.mark.parametrize("key", ["../legal-evidence/x", "/etc/passwd", "a/./b", "a\\b", "a\x00b"])
def test_unsafe_keys_are_refused(fs, key):
    with pytest.raises(reader.CorpusReadError, match="KEY_INVALID"):
        reader.read_object(fs, "legal-corpus", key)


def test_list_and_verified_read(fs):
    assert reader.list_objects(fs, "legal-corpus", "state") == [("state/ca/civ.txt", 12)]
    digest = hashlib.sha256(b"section one\n").hexdigest()
    obj = reader.read_object(fs, "legal-corpus", "state/ca/civ.txt", expected_sha256="sha256:" + digest)
    assert (obj.sha256, obj.data) == (digest, b"section one\n")


@pytest.mark.parametrize("kwargs,error", [
    ({"expected_sha256": "0" * 64}, "SHA256_MISMATCH"),
    ({"max_bytes": 4}, "OBJECT_TOO_LARGE"),
])
def test_read_fails_closed(fs, kwargs, error):
    with pytest.raises(reader.CorpusReadError, match=error):
        reader.read_object(fs, "legal-corpus", "state/ca/civ.txt", **kwargs)


def test_missing_object_partial_listing_and_missing_credentials(fs):
    with pytest.raises(reader.CorpusReadError, match="OBJECT_NOT_FOUND"):
        reader.read_object(fs, "legal-corpus", "nope.txt")
    with pytest.raises(reader.CorpusReadError, match="LISTING_TOO_LARGE"):
        reader.list_objects(fs, "legal-corpus", max_objects=0)
    with pytest.raises(reader.CorpusReadError, match="CREDENTIALS_NOT_CONFIGURED"):
        reader.s3_filesystem({})
