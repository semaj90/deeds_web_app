from __future__ import annotations

import importlib.util
from pathlib import Path
import pytest

SCRIPT_PATH = Path(__file__).resolve().parents[2] / "scripts/atlas/upsert-wave48-pg18-pdf-to-postgres-v1.py"
SPEC = importlib.util.spec_from_file_location("upsert_wave48_pg18_pdf_to_postgres_v1", SCRIPT_PATH)
assert SPEC and SPEC.loader
mod = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(mod)


def test_refuses_apply_without_authorization() -> None:
    with pytest.raises(PermissionError, match="PG18_PDF_UPSERT_UNAUTHORIZED"):
        mod.run_upsert_v1(dsn="postgresql://unused", apply=True, authorized=False)


def test_loads_and_verifies_5881_wave48_pg18_rows() -> None:
    page_meta, rows = mod.load_verified_wave48_payloads_v1()
    assert page_meta["product"] == "PostgreSQL"
    assert page_meta["product_version"] == "18.4"
    assert page_meta["source_authority"] == "OFFICIAL"
    assert len(rows) == 5881
    assert len({r["chunk_id"] for r in rows}) == 5881
    assert len({r["evidence_revision"] for r in rows}) == 5881
