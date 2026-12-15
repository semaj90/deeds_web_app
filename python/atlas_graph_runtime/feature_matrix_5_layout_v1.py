"""Named layout binding shared by Arrow feature-matrix producers and consumers."""
import json
import hashlib
from pathlib import Path

FEATURE_MATRIX_5_COLUMNS = ("entropy_norm", "ast_signal", "domain_fit", "authority_norm", "execution_utility")
FEATURE_MATRIX_5_LAYOUT = "atlas.feature-matrix-5.entropy-first.v2"


def feature_matrix_5_metadata_v1() -> dict[bytes, bytes]:
    return {
        b"atlas.layout_revision": FEATURE_MATRIX_5_LAYOUT.encode(),
        b"atlas.feature_columns": json.dumps(FEATURE_MATRIX_5_COLUMNS, separators=(",", ":")).encode(),
        b"atlas.mask_semantics": b"1=present;0=missing;lsb0",
    }


def validate_feature_matrix_5_layout_v1(schema) -> None:
    import pyarrow as pa

    metadata = schema.metadata or {}
    expected = feature_matrix_5_metadata_v1()
    if any(metadata.get(key) != value for key, value in expected.items()):
        raise ValueError("FEATURE_MATRIX_5_LAYOUT_UNQUALIFIED")
    for name, element_type in (("features", pa.float32()), ("presence_mask", pa.uint8())):
        if name not in schema.names or schema.field(name).type != pa.list_(element_type, 5):
            raise ValueError("FEATURE_MATRIX_5_LAYOUT_UNQUALIFIED")


def validate_feature_matrix_5_artifact_v1(schema, path: str | Path) -> str:
    if schema.metadata:
        validate_feature_matrix_5_layout_v1(schema)
        return "NAMED_LAYOUT"
    # The historical artifact predates embedded metadata. Only its exact bytes
    # and the corresponding existing producer receipt can identify that layout.
    root = Path(__file__).resolve().parents[2]
    receipt = json.loads((root / "docs/reports/feature-matrix-5-receipt-v1.json").read_text(encoding="utf8"))
    expected = list(FEATURE_MATRIX_5_COLUMNS)
    digest = hashlib.sha256(Path(path).read_bytes()).hexdigest()
    if receipt.get("featureColumns") != expected or receipt.get("arrowSha256") != f"sha256:{digest}":
        raise ValueError("FEATURE_MATRIX_5_LAYOUT_UNQUALIFIED")
    return "HISTORICAL_RECEIPT_BOUND"
