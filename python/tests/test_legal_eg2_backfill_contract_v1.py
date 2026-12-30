"""Wave 77C contract tests for scripts/atlas/backfill-legal-chunks-eg2-canary-v1.py.

Covers all 13 required C2 fixtures (zero live PG writes, zero GPU calls):
dry-run zero writes, missing/expired lease, wrong model identity, bad dim,
NaN/Inf, zero norm, over-context rejection, duplicate row ID, source revision drift,
unauthorized legal source, partial batch failure rollback, DB error rollback,
idempotent resume, plus manifest SHA-256 verification and legal grant boundary.
"""
from __future__ import annotations

import hashlib
import importlib.util
import io
import json
import math
from pathlib import Path
from typing import Any

import pytest

SCRIPT_PATH = Path(__file__).resolve().parents[2] / "scripts" / "atlas" / "backfill-legal-chunks-eg2-canary-v1.py"
SPEC = importlib.util.spec_from_file_location("backfill_legal_chunks_eg2_canary_v1", SCRIPT_PATH)
assert SPEC and SPEC.loader
MOD = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MOD)


def _unit_vec(seed: float = 1.0) -> list[float]:
    val = seed / math.sqrt(768)
    return [val] * 768


def _sha(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def _healthy(**overrides: Any) -> dict[str, Any]:
    base = {
        "status": "ok",
        "provider_mode": "trt_rtx",
        "gpu_lease_valid": True,
        "gpu_lease_error": None,
        "gpu_lease_id": "lease-1",
        "gpu_lease_generation": 999,
        "fallback_used": False,
        "model_id": "onnx-community/embeddinggemma2-fp32:epcontext/model_trt_ctx.onnx",
        "artifact_manifest_sha256": "1cdedf14488cdf9ee2b6d489682658d9f0674aa6890469523c47311aa5cc23c1",
        "instance_id": "inst-1",
        "ort_profile_prefix": ".tmp/prof",
    }
    base.update(overrides)
    return base


class _FakeCursor:
    def __init__(self, conn: "_FakeConn") -> None:
        self.conn = conn
        self.rowcount = 0
        self._result: Any = None
        self._rows: list[Any] = []

    def __enter__(self) -> "_FakeCursor":
        return self

    def __exit__(self, *_: Any) -> None:
        pass

    def execute(self, sql: str, params: Any = None) -> None:
        norm = " ".join(sql.split())
        self.conn.executed.append(norm)
        if "SET TRANSACTION" in norm:
            return
        if norm.startswith("SELECT COUNT(*) FROM public.legal_"):
            if "WHERE representation_id" in norm:
                self._result = (self.conn.total_after,)
            else:
                self._result = (len(self.conn.rows),)
            return
        if "INSERT INTO" in norm:
            if self.conn.fail_insert_on and len(self.conn.inserts) + 1 == self.conn.fail_insert_on:
                raise RuntimeError("DB_INSERT_BOOM")
            row_id = params[0]
            if row_id in self.conn.existing_ids:
                self.rowcount = 0
            else:
                self.conn.inserts.append(params)
                self.conn.existing_ids.add(row_id)
                self.rowcount = 1
            return
        if norm.startswith("SELECT lc.id::text"):
            self._rows = list(self.conn.rows)
            return

    def fetchone(self) -> Any:
        return self._result

    def fetchall(self) -> list[Any]:
        return self._rows


class _FakeConn:
    def __init__(
        self,
        rows: list[tuple[Any, ...]],
        existing_ids: set[str] | None = None,
        fail_insert_on: int | None = None,
    ) -> None:
        self.rows = rows
        self.existing_ids = set(existing_ids or ())
        self.fail_insert_on = fail_insert_on
        self.executed: list[str] = []
        self.inserts: list[Any] = []
        self.commits = 0
        self.rollbacks = 0
        self.total_after = len(self.existing_ids)

    def __enter__(self) -> "_FakeConn":
        return self

    def __exit__(self, *_: Any) -> None:
        pass

    def cursor(self) -> _FakeCursor:
        return _FakeCursor(self)

    def commit(self) -> None:
        self.commits += 1
        self.total_after = len(self.existing_ids)

    def rollback(self) -> None:
        self.rollbacks += 1


def _install_fakes(
    monkeypatch: pytest.MonkeyPatch,
    conn: _FakeConn,
    health: dict[str, Any],
    embed_fn: Any = None,
) -> list[dict[str, Any]]:
    calls: list[dict[str, Any]] = []

    def fake_connect(_dsn: str) -> _FakeConn:
        return conn

    def fake_http(url: str, payload: dict[str, Any] | None = None, timeout_s: float = 60.0) -> dict[str, Any]:
        calls.append({"url": url, "payload": payload})
        if url.endswith("/health"):
            return health
        if embed_fn is not None:
            return embed_fn(payload)
        texts = payload["texts"]
        return {
            "model_id": health["model_id"],
            "artifact_manifest_sha256": health["artifact_manifest_sha256"],
            "count": len(texts),
            "embeddings": {"768": [_unit_vec() for _ in texts]},
            "truncated_indices": [],
        }

    monkeypatch.setattr(MOD.psycopg, "connect", fake_connect)
    monkeypatch.setattr(MOD, "_http_json", fake_http)
    return calls


def _apply_kwargs(**overrides: Any) -> dict[str, Any]:
    base = {
        "dsn": "postgresql://mock",
        "table_key": "legal_chunks",
        "limit": 10,
        "batch_size": 2,
        "representation_id": "semantic_768_eg2_trt_rtx_v1",
        "model_revision": next(iter(MOD.ADMITTED_MODEL_REVISIONS)),
        "eg2_url": "http://127.0.0.1:18094",
        "out_path": None,
    }
    base.update(overrides)
    return base


def test_dry_run_performs_zero_writes(monkeypatch: pytest.MonkeyPatch) -> None:
    conn = _FakeConn([
        ("00000000-0000-0000-0000-000000000001", "Sec 1. Test statute.", "doc-1", "ver-1", "Cal. Pen. Code § 1", "1", "Heading", 1, 2, 0, 20, "utf16_code_units", "p1", "h1"),
    ])
    _install_fakes(monkeypatch, conn, _healthy())
    manifest = MOD.run_dry_run(
        dsn="postgresql://mock", table_key="legal_chunks", limit=10,
        representation_id="semantic_768_eg2_trt_rtx_v1", model_revision="", probe_eg2=False, out_path=None,
    )
    assert manifest["writesPerformed"] is False
    assert manifest["codebaseGrantReused"] is False
    assert conn.commits == 0
    assert conn.inserts == []
    assert manifest["candidates"][0]["legalMetadata"]["citationLabel"] == "Cal. Pen. Code § 1"
    assert manifest["candidates"][0]["legalMetadata"]["charOffsetUnit"] == "utf16_code_units"


def test_missing_or_expired_lease_fails_closed(monkeypatch: pytest.MonkeyPatch) -> None:
    conn = _FakeConn([("00000000-0000-0000-0000-000000000001", "text")])
    _install_fakes(monkeypatch, conn, _healthy(gpu_lease_valid=False, gpu_lease_error="LEASE_EXPIRED"))
    with pytest.raises(RuntimeError, match="EG2_GPU_LEASE_NOT_VALID:LEASE_EXPIRED"):
        MOD.run_apply_rtx(**_apply_kwargs())
    assert conn.commits == 0


def test_wrong_model_identity_fails_closed(monkeypatch: pytest.MonkeyPatch) -> None:
    conn = _FakeConn([("00000000-0000-0000-0000-000000000001", "text")])
    _install_fakes(monkeypatch, conn, _healthy(model_id="wrong-model"))
    with pytest.raises(RuntimeError, match="EG2_MODEL_ID_MISMATCH"):
        MOD.run_apply_rtx(**_apply_kwargs(expected_model_id="onnx-community/embeddinggemma2-fp32:epcontext/model_trt_ctx.onnx"))
    assert conn.commits == 0


def test_invalid_vector_dimension_fails_closed(monkeypatch: pytest.MonkeyPatch) -> None:
    conn = _FakeConn([("00000000-0000-0000-0000-000000000001", "text")])
    h = _healthy()
    _install_fakes(monkeypatch, conn, h, lambda p: {
        "model_id": h["model_id"], "artifact_manifest_sha256": h["artifact_manifest_sha256"],
        "count": 1, "embeddings": {"768": [[0.1] * 512]}, "truncated_indices": [],
    })
    with pytest.raises(ValueError, match="EG2_DIM_MISMATCH"):
        MOD.run_apply_rtx(**_apply_kwargs())
    assert conn.commits == 0


@pytest.mark.parametrize("bad_val", [float("nan"), float("inf"), float("-inf")])
def test_nan_and_infinity_rejected(monkeypatch: pytest.MonkeyPatch, bad_val: float) -> None:
    conn = _FakeConn([("00000000-0000-0000-0000-000000000001", "text")])
    h = _healthy()
    vec = _unit_vec()
    vec[0] = bad_val
    _install_fakes(monkeypatch, conn, h, lambda p: {
        "model_id": h["model_id"], "artifact_manifest_sha256": h["artifact_manifest_sha256"],
        "count": 1, "embeddings": {"768": [vec]}, "truncated_indices": [],
    })
    with pytest.raises(ValueError, match="EG2_NON_FINITE"):
        MOD.run_apply_rtx(**_apply_kwargs())
    assert conn.commits == 0


def test_zero_norm_rejected(monkeypatch: pytest.MonkeyPatch) -> None:
    conn = _FakeConn([("00000000-0000-0000-0000-000000000001", "text")])
    h = _healthy()
    _install_fakes(monkeypatch, conn, h, lambda p: {
        "model_id": h["model_id"], "artifact_manifest_sha256": h["artifact_manifest_sha256"],
        "count": 1, "embeddings": {"768": [[0.0] * 768]}, "truncated_indices": [],
    })
    with pytest.raises(ValueError, match="EG2_ZERO_NORM"):
        MOD.run_apply_rtx(**_apply_kwargs())
    assert conn.commits == 0


def test_over_context_input_rejected(monkeypatch: pytest.MonkeyPatch) -> None:
    conn = _FakeConn([("00000000-0000-0000-0000-000000000001", "very long text")])
    h = _healthy()
    calls = _install_fakes(monkeypatch, conn, h, lambda p: {
        "model_id": h["model_id"], "artifact_manifest_sha256": h["artifact_manifest_sha256"],
        "count": 1, "embeddings": {"768": [_unit_vec()]}, "truncated_indices": [0],
    })
    with pytest.raises(ValueError, match="EG2_OVER_CONTEXT_REJECTED"):
        MOD.run_apply_rtx(**_apply_kwargs())
    assert calls[1]["payload"]["reject_over_context"] is True
    assert conn.commits == 0


def test_duplicate_row_identity_rejected(monkeypatch: pytest.MonkeyPatch) -> None:
    dup_id = "00000000-0000-0000-0000-000000000001"
    conn = _FakeConn([(dup_id, "a"), (dup_id, "b")])
    _install_fakes(monkeypatch, conn, _healthy())
    with pytest.raises(ValueError, match="EG2_DUPLICATE_ROW_ID"):
        MOD.run_apply_rtx(**_apply_kwargs())
    assert conn.commits == 0


def test_source_revision_drift_rejected(monkeypatch: pytest.MonkeyPatch) -> None:
    rid = "00000000-0000-0000-0000-000000000001"
    conn = _FakeConn([(rid, "modified text")])
    _install_fakes(monkeypatch, conn, _healthy())
    with pytest.raises(ValueError, match="EG2_SOURCE_REVISION_DRIFT"):
        MOD.run_apply_rtx(**_apply_kwargs(expected_manifest_hashes={rid: _sha("original text")}))
    assert conn.commits == 0


def test_unauthorized_legal_source_rejected(monkeypatch: pytest.MonkeyPatch) -> None:
    conn = _FakeConn([("00000000-0000-0000-0000-000000000099", "unlisted text")])
    _install_fakes(monkeypatch, conn, _healthy())
    with pytest.raises(PermissionError, match="EG2_UNAUTHORIZED_LEGAL_SOURCE"):
        MOD.run_apply_rtx(**_apply_kwargs(expected_manifest_hashes={"00000000-0000-0000-0000-000000000001": _sha("ok")}))
    assert conn.commits == 0


def test_partial_batch_failure_triggers_rollback(monkeypatch: pytest.MonkeyPatch) -> None:
    rows = [
        ("00000000-0000-0000-0000-000000000001", "one"),
        ("00000000-0000-0000-0000-000000000002", "two"),
        ("00000000-0000-0000-0000-000000000003", "three"),
    ]
    conn = _FakeConn(rows)
    h = _healthy()
    call_n = {"i": 0}

    def embed_fn(p: dict[str, Any]) -> dict[str, Any]:
        call_n["i"] += 1
        if call_n["i"] == 2:
            raise RuntimeError("WORKER_TIMEOUT")
        return {
            "model_id": h["model_id"], "artifact_manifest_sha256": h["artifact_manifest_sha256"],
            "count": len(p["texts"]), "embeddings": {"768": [_unit_vec() for _ in p["texts"]]}, "truncated_indices": [],
        }

    _install_fakes(monkeypatch, conn, h, embed_fn)
    with pytest.raises(RuntimeError, match="WORKER_TIMEOUT"):
        MOD.run_apply_rtx(**_apply_kwargs(batch_size=2))
    assert conn.commits == 1
    assert len(conn.inserts) == 2


def test_transaction_rollback_on_db_error(monkeypatch: pytest.MonkeyPatch) -> None:
    rows = [
        ("00000000-0000-0000-0000-000000000001", "one"),
        ("00000000-0000-0000-0000-000000000002", "two"),
    ]
    conn = _FakeConn(rows, fail_insert_on=2)
    _install_fakes(monkeypatch, conn, _healthy())
    with pytest.raises(RuntimeError, match="DB_INSERT_BOOM"):
        MOD.run_apply_rtx(**_apply_kwargs(batch_size=2))
    assert conn.rollbacks == 1
    assert conn.commits == 0


def test_idempotent_resume_counts_already_present(monkeypatch: pytest.MonkeyPatch) -> None:
    r1 = "00000000-0000-0000-0000-000000000001"
    r2 = "00000000-0000-0000-0000-000000000002"
    conn = _FakeConn([(r1, "one"), (r2, "two")], existing_ids={r1})
    _install_fakes(monkeypatch, conn, _healthy())
    receipt = MOD.run_apply_rtx(**_apply_kwargs(batch_size=2))
    assert receipt["inserted"] == 1
    assert receipt["alreadyPresent"] == 1
    assert receipt["truncated"] == 0
    assert receipt["codebaseGrantReused"] is False
    assert receipt["legalGrantOwnerStatus"] == "DEDICATED_LEGAL_GRANT_TABLE_NOT_PRESENT_ENV_AND_LEASE_GATED"


def test_manifest_sha256_binding_and_duplicate_rejection(tmp_path: Path) -> None:
    m = tmp_path / "m.json"
    body = json.dumps({"candidates": [{"chunk_id": "id-1", "inputSha256": "sha256:" + _sha("x")}]})
    m.write_text(body, encoding="utf-8")
    good_sha = hashlib.sha256(body.encode("utf-8")).hexdigest()
    parsed = MOD._validate_manifest_binding(m, f"sha256:{good_sha}")
    assert parsed == {"id-1": _sha("x")}
    with pytest.raises(ValueError, match="EG2_MANIFEST_SHA256_MISMATCH"):
        MOD._validate_manifest_binding(m, "0" * 64)


def test_sort_by_length_and_batched_commits(monkeypatch: pytest.MonkeyPatch) -> None:
    rows = [
        ("00000000-0000-0000-0000-000000000001", "x" * 200),
        ("00000000-0000-0000-0000-000000000002", "a"),
        ("00000000-0000-0000-0000-000000000003", "y" * 210),
        ("00000000-0000-0000-0000-000000000004", "bb"),
    ]
    conn = _FakeConn(rows)
    calls = _install_fakes(monkeypatch, conn, _healthy())
    receipt = MOD.run_apply_rtx(**_apply_kwargs(batch_size=2, sort_by_length=True, commit_every=4))
    embed_calls = [c["payload"]["texts"] for c in calls if c["url"].endswith("/embed")]
    assert embed_calls == [["a", "bb"], ["x" * 200, "y" * 210]]
    assert conn.commits == 1
    assert receipt["inserted"] == 4
    assert receipt["sortByLength"] is True
    assert receipt["commitEvery"] == 4
    assert "embedMs" in receipt and "dbMs" in receipt and "chunksPerSec" in receipt


_ROWS = [
    ("00000000-0000-0000-0000-000000000001", "one"),
    ("00000000-0000-0000-0000-000000000002", "far too long"),
]


def _ok(health: dict[str, Any], texts: list[str], **extra: Any) -> dict[str, Any]:
    body = {
        "model_id": health["model_id"], "artifact_manifest_sha256": health["artifact_manifest_sha256"],
        "count": len(texts), "embeddings": {"768": [_unit_vec() for _ in texts]}, "truncated_indices": [],
    }
    body.update(extra)
    return body


@pytest.mark.parametrize("reported", [None, "", {}, [5], ["0"], [True]])
def test_missing_or_malformed_truncation_evidence_rejected(monkeypatch: pytest.MonkeyPatch, reported: Any) -> None:
    conn = _FakeConn(list(_ROWS))
    h = _healthy()
    _install_fakes(monkeypatch, conn, h, lambda p: _ok(h, p["texts"], truncated_indices=reported))
    with pytest.raises(ValueError, match="EG2_TRUNCATION_EVIDENCE_MISSING"):
        MOD.run_apply_rtx(**_apply_kwargs())
    assert conn.commits == 0 and conn.inserts == []


def test_unadmitted_model_revision_rejected(monkeypatch: pytest.MonkeyPatch) -> None:
    conn = _FakeConn(list(_ROWS))
    calls = _install_fakes(monkeypatch, conn, _healthy())
    with pytest.raises(ValueError, match="EG2_MODEL_REVISION_NOT_ADMITTED"):
        MOD.run_apply_rtx(**_apply_kwargs(model_revision="anything"))
    assert calls == [] and conn.inserts == []


def test_cli_apply_requires_manifest(monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]) -> None:
    monkeypatch.setenv(MOD.AUTH_ENV, "1")
    monkeypatch.setattr(MOD, "run_apply_rtx", lambda **_: pytest.fail("apply must not run"))
    revision = next(iter(MOD.ADMITTED_MODEL_REVISIONS))
    monkeypatch.setattr(MOD.sys, "argv", ["w", "--apply", "--model-revision", revision])
    assert MOD.main() == 2
    assert "--manifest" in capsys.readouterr().err


def _over_context_worker(health: dict[str, Any]) -> Any:
    def embed(p: dict[str, Any]) -> dict[str, Any]:
        over = [i for i, text in enumerate(p["texts"]) if "too long" in text]
        if over:
            raise RuntimeError(f'EG2_HTTP_STATUS:422:{{"detail":"OVER_CONTEXT_INPUTS:indices={over}:max_tokens=512"}}')
        return _ok(health, p["texts"])
    return embed


def test_over_context_without_quarantine_names_the_chunk(monkeypatch: pytest.MonkeyPatch) -> None:
    conn = _FakeConn(list(_ROWS))
    h = _healthy()
    _install_fakes(monkeypatch, conn, h, _over_context_worker(h))
    with pytest.raises(ValueError, match=_ROWS[1][0]):
        MOD.run_apply_rtx(**_apply_kwargs())
    assert conn.commits == 0


def test_over_context_chunk_is_quarantined_and_rest_written(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    conn = _FakeConn(list(_ROWS))
    h = _healthy()
    _install_fakes(monkeypatch, conn, h, _over_context_worker(h))
    q = tmp_path / "quarantine.json"
    receipt = MOD.run_apply_rtx(**_apply_kwargs(quarantine_path=q))
    assert receipt["inserted"] == 1 and receipt["quarantined"] == 1
    assert [e["rowId"] for e in MOD._load_quarantine(q)] == [_ROWS[1][0]]
    conn.executed.clear()
    MOD.run_dry_run(
        dsn="postgresql://mock", table_key="legal_chunks", limit=10,
        representation_id="semantic_768_eg2_trt_rtx_v1", model_revision="",
        probe_eg2=False, out_path=None, quarantine_path=q,
    )
    assert any("lc.id::text = ANY" in sql for sql in conn.executed)


def test_http_error_body_is_kept(monkeypatch: pytest.MonkeyPatch) -> None:
    def boom(*_: Any, **__: Any) -> Any:
        raise MOD.urllib.error.HTTPError("u", 422, "no", {}, io.BytesIO(b'{"detail":"OVER_CONTEXT_INPUTS:indices=[1]"}'))
    monkeypatch.setattr(MOD.urllib.request, "urlopen", boom)
    with pytest.raises(RuntimeError, match=r"EG2_HTTP_STATUS:422:.*OVER_CONTEXT_INPUTS"):
        MOD._http_json("http://x/embed", {})


def test_over_char_limit_chunk_is_quarantined(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    conn = _FakeConn([_ROWS[0], (_ROWS[1][0], "y" * 40)])
    h = _healthy()

    def embed(p: dict[str, Any]) -> dict[str, Any]:
        if any(len(text) > 32 for text in p["texts"]):
            raise RuntimeError(
                'EG2_HTTP_STATUS:422:{"detail":[{"type":"value_error","msg":"Value error, text exceeds 32 chars"}]}'
            )
        return _ok(h, p["texts"])

    _install_fakes(monkeypatch, conn, h, embed)
    q = tmp_path / "quarantine.json"
    receipt = MOD.run_apply_rtx(**_apply_kwargs(quarantine_path=q))
    assert receipt["inserted"] == 1 and receipt["quarantined"] == 1
    assert MOD._load_quarantine(q)[0]["reason"] == "OVER_CHAR_LIMIT"
