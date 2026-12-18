import json
import re
import hashlib
from pathlib import Path
from urllib.parse import urlparse


def qualified_dspy_snapshot_version_v1(snapshot):
    """Bind a local snapshot to its pinned version before minting chunk identities."""
    root = Path(snapshot).resolve()
    manifest_bytes = (root / "manifest.json").read_bytes()
    manifest = parse_json_no_duplicates(manifest_bytes)
    receipt = parse_json_no_duplicates((root / "receipt.json").read_bytes())
    digest = lambda data: "sha256:" + hashlib.sha256(data).hexdigest()
    version = manifest.get("versionChannel")
    if not isinstance(version, str) or not re.fullmatch(r"\d+\.\d+\.\d+", version):
        raise ValueError("DSPY_SNAPSHOT_VERSION_NOT_PINNED")
    scope = f"https://dspy.ai/{version}/"
    if manifest.get("scope") != scope or manifest.get("sourceAuthority") != "OFFICIAL":
        raise ValueError("DSPY_SNAPSHOT_SCOPE_MISMATCH")
    if receipt.get("manifestSha256") != digest(manifest_bytes):
        raise ValueError("DSPY_SNAPSHOT_MANIFEST_DIGEST_MISMATCH")
    if receipt.get("filesystemSnapshotWritten") is not True or receipt.get("datastoreWritesPerformed") is not False:
        raise ValueError("DSPY_SNAPSHOT_RECEIPT_SCOPE_INVALID")
    if manifest.get("canonicalAuthority") is not False or manifest.get("admissionState") != "LOCAL_UNADMITTED":
        raise ValueError("DSPY_SNAPSHOT_AUTHORITY_INVALID")
    pages_bytes = (root / "pages.jsonl").read_bytes()
    if manifest.get("pagesManifestSha256") != digest(pages_bytes):
        raise ValueError("DSPY_SNAPSHOT_PAGES_DIGEST_MISMATCH")
    expected_pages = b"".join(
        (json.dumps(page, ensure_ascii=False, sort_keys=True, separators=(",", ":")) + "\n").encode("utf-8")
        for page in manifest.get("pages", [])
    )
    if pages_bytes != expected_pages:
        raise ValueError("DSPY_SNAPSHOT_PAGE_RECORDS_MISMATCH")
    for page in manifest.get("pages", []):
        if page.get("status") != "FETCHED":
            continue
        if not page.get("canonicalUrl", "").startswith(scope):
            raise ValueError("DSPY_SNAPSHOT_PAGE_SCOPE_MISMATCH")
        ref = Path(page["artifactRefs"]["normalizedText"])
        artifact = (root / ref).resolve()
        if ref.is_absolute() or ".." in ref.parts or not artifact.is_relative_to(root):
            raise ValueError("DSPY_SNAPSHOT_PAGE_PATH_INVALID")
        if not artifact.is_file() or digest(artifact.read_bytes()) != page.get("normalizedTextSha256"):
            raise ValueError("DSPY_SNAPSHOT_PAGE_DIGEST_MISMATCH")
    return version


def reject_duplicate_json_pairs(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError(f"JSON_DUPLICATE_KEY:{key}")
        result[key] = value
    return result


def parse_json_no_duplicates(text):
    return json.loads(text, object_pairs_hook=reject_duplicate_json_pairs)


def validate_dspy_corpus_source_v1(config):
    errors = []
    if not isinstance(config, dict):
        return ["CONFIG_NOT_OBJECT"]

    required_strings = (
        "corpusId",
        "authority",
        "scopePrefix",
        "discoveryIndex",
        "firecrawlMapEndpoint",
        "versionChannel",
    )
    for field in required_strings:
        if not isinstance(config.get(field), str) or not config[field].strip():
            errors.append(f"REQUIRED_NONEMPTY_STRING:{field}")

    if config.get("schema") != "atlas.local-doc-corpus-source.v1":
        errors.append("SCHEMA_ID_INVALID")
    if config.get("canonicalAuthority") is not False:
        errors.append("CANONICAL_AUTHORITY_MUST_BE_FALSE")
    if config.get("datastoreWritesPerformed") is not False:
        errors.append("DATASTORE_WRITES_MUST_BE_FALSE")
    if isinstance(config.get("corpusId"), str) and not re.fullmatch(r"[a-z0-9]+(?:[.-][a-z0-9]+)*", config["corpusId"]):
        errors.append("CORPUS_ID_INVALID")
    if config.get("sourceAuthority") != "OFFICIAL":
        errors.append("SOURCE_AUTHORITY_INVALID")
    method = config.get("captureMethod")
    if method not in ("FIRECRAWL_MAP_PLUS_BEAUTIFULSOUP_HTTP", "LLMS_INDEX_PLUS_BEAUTIFULSOUP_HTTP"):
        errors.append("CAPTURE_METHOD_INVALID")
    if method == "FIRECRAWL_MAP_PLUS_BEAUTIFULSOUP_HTTP" and not isinstance(config.get("sitemap"), str):
        errors.append("SITEMAP_REQUIRED")
    if config.get("storage") != "LOCAL_IMMUTABLE_SNAPSHOT":
        errors.append("STORAGE_POLICY_INVALID")
    if config.get("admissionState") != "LOCAL_UNADMITTED":
        errors.append("ADMISSION_STATE_INVALID")

    authority = config.get("authority")
    prefix = config.get("scopePrefix")
    authority_parts = urlparse(authority) if isinstance(authority, str) else None
    if not authority_parts or authority_parts.scheme != "https" or not authority_parts.netloc or authority_parts.path not in ("", "/") or authority_parts.query or authority_parts.fragment:
        errors.append("AUTHORITY_URL_INVALID")
    if isinstance(prefix, str) and (not prefix.startswith("/") or not prefix.endswith("/") or "?" in prefix or "#" in prefix or ".." in prefix):
        errors.append("SCOPE_PREFIX_INVALID")

    if authority_parts and authority_parts.netloc and isinstance(prefix, str):
        for field in ("discoveryIndex", "sitemap"):
            value = config.get(field)
            if field == "sitemap" and value is None and method == "LLMS_INDEX_PLUS_BEAUTIFULSOUP_HTTP":
                continue
            parts = urlparse(value) if isinstance(value, str) else None
            if not parts or parts.scheme != "https" or parts.netloc != authority_parts.netloc or not parts.path.startswith(prefix) or parts.query or parts.fragment:
                errors.append(f"URL_OUTSIDE_DECLARED_SCOPE:{field}")

    endpoint = config.get("firecrawlMapEndpoint")
    endpoint_parts = urlparse(endpoint) if isinstance(endpoint, str) else None
    if not endpoint_parts or endpoint_parts.scheme != "https" or endpoint_parts.netloc != "api.firecrawl.dev" or endpoint_parts.path != "/v2/map" or endpoint_parts.query or endpoint_parts.fragment:
        errors.append("FIRECRAWL_ENDPOINT_INVALID")

    return errors
