import pytest

from python.atlas_graph_runtime.chunk_sort_key_helpers_v1 import (
    SORT_KEY_FIELDS_V1,
    code_identifier_tokens_v1,
    encode_sortable_records_u64be_v1,
    is_runnable_key_v1,
    language_code_v1,
    length_bucket_v1,
    pack_sort_key_v1,
    pack_sortable_record_u64_v1,
    unpack_sort_key_v1,
    unpack_sortable_record_u64_v1,
)
from python.atlas_graph_runtime.step1_ast_obo_nibble_rpc_v1 import pack_nibbles_v1, unpack_nibbles_v1

EXAMPLE = dict(priority=1, domain=3, language=2, kind=4, length=5, obo_count=2)


def test_example_key_and_round_trip():
    key = pack_sort_key_v1(**EXAMPLE)
    assert (key, hex(key)) == (1254482, "0x132452")
    assert unpack_sort_key_v1(key) == EXAMPLE
    nibbles = [EXAMPLE[name] for name in SORT_KEY_FIELDS_V1]
    assert unpack_nibbles_v1(pack_nibbles_v1(nibbles), 6) == nibbles


def test_integer_order_matches_field_order():
    low = pack_sort_key_v1(**{**EXAMPLE, "priority": 1, "domain": 15})
    high = pack_sort_key_v1(**{**EXAMPLE, "priority": 2, "domain": 0})
    assert low < high


def test_u64_sortable_record_roundtrip_stable_ties_and_big_endian_order():
    key = pack_sort_key_v1(**EXAMPLE)
    record = pack_sortable_record_u64_v1(key, 17)
    assert unpack_sortable_record_u64_v1(record) == (key, 17)
    payload = encode_sortable_records_u64be_v1([(key, 9), (key, 2), (key - 1, 99)])
    decoded = [int.from_bytes(payload[i:i + 8], "big") for i in range(0, len(payload), 8)]
    assert [unpack_sortable_record_u64_v1(value) for value in decoded] == [(key - 1, 99), (key, 2), (key, 9)]


def test_u64_sortable_record_rejects_duplicate_ordinals_and_invalid_inputs():
    with pytest.raises(ValueError, match="DUPLICATE_SOURCE_ORDINAL"):
        encode_sortable_records_u64be_v1([(1, 4), (2, 4)])
    with pytest.raises(ValueError, match="SOURCE_ORDINAL_OUT_OF_RANGE"):
        pack_sortable_record_u64_v1(1, 0x1_0000_0000)
    with pytest.raises(ValueError, match="SORT_KEY_OUT_OF_RANGE"):
        pack_sortable_record_u64_v1(0x1000000, 1)


@pytest.mark.parametrize("bad", [-1, 16, True, 1.0])
def test_rejects_invalid_fields(bad):
    with pytest.raises(ValueError):
        pack_sort_key_v1(**{**EXAMPLE, "domain": bad})


def test_unset_priority_is_not_runnable():
    assert not is_runnable_key_v1(pack_sort_key_v1(**{**EXAMPLE, "priority": 0}))


def test_dictionaries_keep_unresolved_distinct_from_other():
    assert (language_code_v1(None), language_code_v1("TS"), language_code_v1("cobol")) == (0, 1, 15)
    assert [length_bucket_v1(n) for n in (None, 1, 64, 65, 512, 513, 802, 1025)] == [0, 1, 1, 2, 8, 9, 9, 10]


@pytest.mark.parametrize(
    "identifier,expected",
    [
        ("runtimeLeaseManager", ["runtime", "lease", "manager"]),
        ("GPUExecutionProvider", ["gpu", "execution", "provider"]),
        ("validate_gpu_lease_v1", ["validate", "gpu", "lease", "v1"]),
        ("this.getRuntime", ["this", "get", "runtime"]),
        ("QdrantMRLPointStruct", ["qdrant", "mrl", "point", "struct"]),
        ("EG2WorkerClient", ["eg2", "worker", "client"]),
        ("Evidence3DModal", ["evidence", "3d", "modal"]),
        ("HNSWIndex768d", ["hnsw", "index", "768d"]),
        ("getRuntimeDBs", ["get", "runtime", "dbs"]),
        ("IDs", ["ids"]),
        ("i18n", ["i18n"]),
        ("sha256Hex", ["sha256", "hex"]),
        ("base64Encode", ["base64", "encode"]),
        ("toUTF8Bytes", ["to", "utf8", "bytes"]),
        ("HTTPServer", ["http", "server"]),
        ("embeddingGemma2Onnx", ["embedding", "gemma2", "onnx"]),
        ("__init__", ["init"]),
    ],
)
def test_identifier_tokens(identifier, expected):
    assert code_identifier_tokens_v1(identifier) == expected
