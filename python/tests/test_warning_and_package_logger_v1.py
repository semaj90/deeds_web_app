from __future__ import annotations

import warnings

from python.atlas_graph_runtime.warning_and_package_logger_v1 import (
    capture_and_structure_warnings_v1,
    parse_pip_check_output_v1,
)


def test_capture_and_structure_warnings_deduplicates_and_classifies() -> None:
    with capture_and_structure_warnings_v1() as rep:
        warnings.warn_explicit(
            "Please use `import python_multipart` instead.",
            PendingDeprecationWarning,
            "starlette/formparsers.py",
            10,
        )
        warnings.warn_explicit(
            "Please use `import python_multipart` instead.",
            PendingDeprecationWarning,
            "starlette/formparsers.py",
            10,
        )
        warnings.warn_explicit(
            "builtin type SwigPyPacked has no __module__ attribute",
            DeprecationWarning,
            "<frozen importlib._bootstrap>",
            488,
        )
        warnings.warn_explicit(
            "Sparse CSR tensor support is in beta state.",
            UserWarning,
            "SparseCsrTensorImpl.cpp",
            55,
        )

    assert rep["totalCaptured"] == 4
    assert rep["uniqueCount"] == 3
    by_cls = {w["classification"]: w for w in rep["warnings"]}
    assert by_cls["OUTDATED_PACKAGE_DEPRECATION"]["count"] == 2
    assert by_cls["NATIVE_SWIG_PY313_ABI_NOTICE"]["count"] == 1
    assert by_cls["PYTORCH_CSR_BETA_NOTICE"]["count"] == 1


def test_parse_pip_check_output_extracts_conflicts_and_invalid_dists() -> None:
    sample_stdout = (
        "fastapi 0.104.1 has requirement anyio<4.0.0,>=3.7.1, but you have anyio 4.15.1.\n"
        "sentence-transformers 5.0.0 has requirement transformers<5.0.0,>=4.41.0, but you have transformers 5.5.0.\n"
    )
    sample_stderr = (
        "WARNING: Ignoring invalid distribution ~ (C:\\Users\\james\\AppData\\Roaming\\Python\\Python313\\site-packages)\n"
    )
    parsed = parse_pip_check_output_v1(sample_stdout, sample_stderr)
    assert parsed["conflictCount"] == 2
    assert parsed["invalidDistributionCount"] == 1
    assert parsed["conflicts"][0]["package"] == "fastapi"
    assert parsed["conflicts"][1]["conflictingInstalled"] == "transformers 5.5.0"
    assert parsed["invalidDistributions"][0]["distribution"] == "~"
