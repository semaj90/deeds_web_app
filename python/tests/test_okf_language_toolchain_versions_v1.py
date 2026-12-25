from __future__ import annotations

from pathlib import Path
import yaml

REPO_ROOT = Path(__file__).resolve().parents[2]
LANG_DIR = REPO_ROOT / ".okf/languages"

CORE_PROFILES = ("sql.yaml", "typescript.yaml", "python.yaml", "go.yaml")


def test_core_okf_language_profiles_have_schema_v1_and_resolved_toolchains() -> None:
    for filename in CORE_PROFILES:
        data = yaml.safe_load((LANG_DIR / filename).read_text(encoding="utf-8"))
        assert data["version"] == 1, f"{filename} must keep OKF schema version: 1"
        assert isinstance(data.get("feature_namespace"), str) and data["feature_namespace"]
        tc = data.get("toolchain_versions")
        assert isinstance(tc, dict) and tc, f"{filename} missing toolchain_versions"
        for tool, meta in tc.items():
            assert isinstance(meta, dict), f"{filename}:{tool} must be a mapping"
            assert meta.get("resolved_version"), f"{filename}:{tool} missing resolved_version"
            assert meta.get("verification_status") == "verified_readonly"


def test_sql_profile_pins_postgresql_18_and_pgvector_and_paradedb() -> None:
    data = yaml.safe_load((LANG_DIR / "sql.yaml").read_text(encoding="utf-8"))
    pg = data["toolchain_versions"]["postgresql"]
    assert pg["declared_major"] == 18
    assert pg["resolved_version"].startswith("18.")
    assert "vector" in pg["extensions"]
    assert "pg_search" in pg["extensions"]
    assert len(data["documentation"]["source_sha256"]) == 64


def test_product_stack_catalog_owner_paths_exist() -> None:
    catalog_path = REPO_ROOT / ".okf/corpora/product-stack-catalog-v1.yaml"
    data = yaml.safe_load(catalog_path.read_text(encoding="utf-8"))
    assert data["canonical_authority"] is False
    products = data["products"]
    assert len(products) >= 12
    ids = [p["id"] for p in products]
    assert len(ids) == len(set(ids)), "duplicate product IDs"
    for p in products:
        if p["owner_path"] is not None:
            assert (REPO_ROOT / p["owner_path"]).exists(), f"missing owner_path: {p['owner_path']}"
        for extra in p.get("companion_paths", []):
            assert (REPO_ROOT / extra).exists(), f"missing companion_path: {extra}"


def test_corpus_wiki_workboard_verifies_all_paths_and_renders() -> None:
    import importlib.util
    script = REPO_ROOT / "scripts/atlas/build-okf-corpus-wiki-workboard-v1.py"
    spec = importlib.util.spec_from_file_location("build_okf_corpus_wiki_workboard_v1", script)
    assert spec and spec.loader
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    md, summary = mod.verify_and_render_workboard_v1()
    assert summary["canonicalAuthority"] is False
    assert summary["totalEntries"] >= 20
    assert "PostgreSQL 18.4" in md
    assert "RFC 9110" in md
    assert "W3C WebGPU" in md


def test_master_sidecar_toc_yaml_and_paths_valid() -> None:
    toc_path = REPO_ROOT / ".okf/corpora/master-sidecar-toc-v1.yaml"
    data = yaml.safe_load(toc_path.read_text(encoding="utf-8"))
    assert data["canonical_authority"] is False
    assert len(data["sidecars"]) >= 11
    for key, rel in (data.get("binary_and_schema_alignment") or {}).items():
        assert (REPO_ROOT / rel).exists(), f"missing alignment path for {key}: {rel}"
