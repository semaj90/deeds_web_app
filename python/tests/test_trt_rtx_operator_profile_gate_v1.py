from __future__ import annotations

import importlib.util
from pathlib import Path


SCRIPT = Path(__file__).resolve().parents[2] / "scripts" / "atlas" / "benchmark-trt-rtx-parity-v1.py"
SPEC = importlib.util.spec_from_file_location("benchmark_trt_rtx_parity_v1", SCRIPT)
assert SPEC is not None and SPEC.loader is not None
BENCHMARK = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(BENCHMARK)

RTX = "NvTensorRTRTXExecutionProvider"


def node(provider: str | None) -> dict:
    return {"cat": "Node", "args": {"provider": provider}}


def test_complete_cpu_placement_is_not_gpu_proof() -> None:
    evidence = BENCHMARK.classify_operator_placement(
        [node("CPUExecutionProvider") for _ in range(1066)], RTX
    )
    assert evidence["status"] == "CPU_ONLY"
    assert evidence["cpuNodeEvents"] == 1066
    assert evidence["requestedProviderNodeEvents"] == 0
    assert evidence["gpuExecutionProven"] is False


def test_partial_gpu_placement_is_not_gpu_only_proof() -> None:
    evidence = BENCHMARK.classify_operator_placement(
        [node(RTX), node("CPUExecutionProvider")], RTX
    )
    assert evidence["status"] == "PARTIAL_OR_MIXED_PROVIDER"
    assert evidence["gpuExecutionProven"] is False


def test_actual_requested_provider_node_execution_is_proven() -> None:
    # ORT may list CPU as a session provider even when every profiled node ran on RTX.
    evidence = BENCHMARK.classify_operator_placement([node(RTX)], RTX)
    assert evidence["status"] == "REQUESTED_PROVIDER_ONLY"
    assert evidence["requestedProviderNodeEvents"] == 1
    assert evidence["cpuNodeEvents"] == 0
    assert evidence["gpuExecutionProven"] is True


def test_missing_or_unattributed_node_events_fail_closed() -> None:
    assert BENCHMARK.classify_operator_placement([], RTX)["gpuExecutionProven"] is False
    evidence = BENCHMARK.classify_operator_placement([node(None)], RTX)
    assert evidence["status"] == "UNATTRIBUTED_NODE_EVENTS"
    assert evidence["gpuExecutionProven"] is False
