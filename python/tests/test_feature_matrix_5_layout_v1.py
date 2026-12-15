import pyarrow as pa
import pytest
from atlas_graph_runtime.feature_matrix_5_layout_v1 import (
    feature_matrix_5_metadata_v1, validate_feature_matrix_5_layout_v1,
)


def test_layout_rejects_missing_and_reordered_columns():
    metadata = feature_matrix_5_metadata_v1()
    fields = [("features", pa.list_(pa.float32(), 5)), ("presence_mask", pa.list_(pa.uint8(), 5))]
    validate_feature_matrix_5_layout_v1(pa.schema(fields, metadata=metadata))
    with pytest.raises(ValueError, match="LAYOUT_UNQUALIFIED"):
        validate_feature_matrix_5_layout_v1(pa.schema([("features", pa.list_(pa.float64(), 5)), fields[1]], metadata=metadata))
    with pytest.raises(ValueError, match="LAYOUT_UNQUALIFIED"):
        validate_feature_matrix_5_layout_v1(pa.schema([]))
    metadata[b"atlas.feature_columns"] = b'["authority_norm","domain_fit","ast_signal","entropy_norm","execution_utility"]'
    with pytest.raises(ValueError, match="LAYOUT_UNQUALIFIED"):
        validate_feature_matrix_5_layout_v1(pa.schema([], metadata=metadata))
