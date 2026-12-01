"""Read-only reader for the two shared corpus buckets on SeaweedFS S3, using PyArrow's filesystem.

Only `parent-atlas-corpus` and `legal-corpus` are readable. Private case evidence is refused by construction.
There is no write, delete or bucket operation here. Reads are size-bounded and can be checked against a SHA-256.
Credentials come from the caller or environment and are never returned or printed.
"""
from __future__ import annotations

import hashlib
import os
from dataclasses import dataclass

import pyarrow.fs as pafs

ALLOWED_BUCKETS = ("parent-atlas-corpus", "legal-corpus")
DEFAULT_MAX_BYTES = 32 * 1024 * 1024
DEFAULT_MAX_OBJECTS = 10_000


class CorpusReadError(ValueError):
    pass


@dataclass(frozen=True)
class CorpusObject:
    bucket: str
    key: str
    byte_length: int
    sha256: str
    data: bytes


def checked_path(bucket: str, key: str = "") -> str:
    if bucket not in ALLOWED_BUCKETS:
        raise CorpusReadError(f"BUCKET_NOT_ALLOWED:{bucket}")
    parts = [p for p in key.split("/") if p]
    if key.startswith("/") or "\\" in key or "\x00" in key or any(p in (".", "..") for p in parts):
        raise CorpusReadError("KEY_INVALID")
    return "/".join([bucket, *parts])


def s3_filesystem(env=os.environ) -> pafs.FileSystem:
    access = env.get("SEAWEED_ACCESS_KEY") or env.get("MINIO_ACCESS_KEY")
    secret = env.get("SEAWEED_SECRET_KEY") or env.get("MINIO_SECRET_KEY")
    if not access or not secret:
        raise CorpusReadError("S3_CREDENTIALS_NOT_CONFIGURED")
    return pafs.S3FileSystem(
        access_key=access,
        secret_key=secret,
        endpoint_override=env.get("ATLAS_S3_ENDPOINT", "127.0.0.1:8333"),
        scheme=env.get("ATLAS_S3_SCHEME", "http"),
        region="us-east-1",
        allow_bucket_creation=False,
        allow_bucket_deletion=False,
    )


def list_objects(fs: pafs.FileSystem, bucket: str, prefix: str = "", *, max_objects: int = DEFAULT_MAX_OBJECTS) -> list[tuple[str, int]]:
    """Sorted (key, size) pairs. Fails instead of silently returning a partial listing."""
    base = checked_path(bucket, prefix)
    found = fs.get_file_info(pafs.FileSelector(base, recursive=True, allow_not_found=True))
    files = sorted((info.path[len(bucket) + 1:], info.size) for info in found if info.type == pafs.FileType.File)
    if len(files) > max_objects:
        raise CorpusReadError(f"LISTING_TOO_LARGE:{len(files)}>{max_objects}")
    return files


def read_object(fs: pafs.FileSystem, bucket: str, key: str, *, expected_sha256: str | None = None,
                max_bytes: int = DEFAULT_MAX_BYTES) -> CorpusObject:
    path = checked_path(bucket, key)
    info = fs.get_file_info(path)
    if info.type != pafs.FileType.File:
        raise CorpusReadError("OBJECT_NOT_FOUND")
    if info.size > max_bytes:
        raise CorpusReadError(f"OBJECT_TOO_LARGE:{info.size}>{max_bytes}")
    with fs.open_input_stream(path) as stream:
        data = stream.read(max_bytes + 1)
    if len(data) != info.size:
        raise CorpusReadError("OBJECT_LENGTH_MISMATCH")
    digest = hashlib.sha256(data).hexdigest()
    if expected_sha256 is not None and expected_sha256.removeprefix("sha256:") != digest:
        raise CorpusReadError("OBJECT_SHA256_MISMATCH")
    return CorpusObject(bucket, key, len(data), digest, data)
