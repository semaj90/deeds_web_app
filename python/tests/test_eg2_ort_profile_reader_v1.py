import json
from pathlib import Path

from python.atlas_graph_runtime.eg2_ort_profile_reader_v1 import read_ort_profile_v1

TRT = "NvTensorRTRTXExecutionProvider"
CPU = "CPUExecutionProvider"


def _write(tmp_path: Path, events) -> Path:
    p = tmp_path / "prof.json"
    p.write_text(json.dumps(events), encoding="utf-8")
    return p


def _node(provider, name="op"):
    return {"cat": "Node", "name": name, "args": {"provider": provider}}


def test_missing_file_is_empty_not_proof(tmp_path):
    r = read_ort_profile_v1(tmp_path / "absent.json")
    assert r["status"] == "PROFILE_EMPTY"
    assert r["gpuExecutionProven"] is False


def test_zero_byte_file_is_empty_not_proof(tmp_path):
    p = tmp_path / "prof.json"
    p.write_bytes(b"")
    r = read_ort_profile_v1(p)
    assert r["status"] == "PROFILE_EMPTY"
    assert r["gpuExecutionProven"] is False


def test_invalid_json_is_rejected(tmp_path):
    p = tmp_path / "prof.json"
    p.write_text("{not json", encoding="utf-8")
    assert read_ort_profile_v1(p)["status"] == "PROFILE_INVALID"


def test_non_array_root_is_rejected(tmp_path):
    p = _write(tmp_path, {"cat": "Node"})
    assert read_ort_profile_v1(p)["status"] == "PROFILE_INVALID"


def test_all_trt_rtx_nodes_prove_gpu_placement(tmp_path):
    p = _write(tmp_path, [_node(TRT), _node(TRT), {"cat": "Session", "name": "x"}])
    r = read_ort_profile_v1(p)
    assert r["status"] == "GPU_PLACEMENT_PROVEN"
    assert r["gpuExecutionProven"] is True
    assert r["providerNodeEventCounts"] == {TRT: 2}


def test_cpu_node_blocks_proof(tmp_path):
    p = _write(tmp_path, [_node(TRT), _node(CPU)])
    r = read_ort_profile_v1(p)
    assert r["status"] == "MIXED_PLACEMENT"
    assert r["gpuExecutionProven"] is False


def test_cpu_only_is_not_gpu_proof(tmp_path):
    p = _write(tmp_path, [_node(CPU)])
    r = read_ort_profile_v1(p)
    assert r["status"] == "CPU_ONLY_OR_UNATTRIBUTED"
    assert r["gpuExecutionProven"] is False


def test_unattributed_node_blocks_proof(tmp_path):
    p = _write(tmp_path, [_node(TRT), {"cat": "Node", "name": "op", "args": {}}])
    r = read_ort_profile_v1(p)
    assert r["gpuExecutionProven"] is False
    assert r["unattributedNodeEvents"] == 1


def test_no_node_events_is_not_proof(tmp_path):
    p = _write(tmp_path, [{"cat": "Session", "name": "init"}])
    r = read_ort_profile_v1(p)
    assert r["status"] == "NO_NODE_EVENTS"
    assert r["gpuExecutionProven"] is False
