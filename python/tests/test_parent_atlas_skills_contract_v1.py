import ast
import asyncio
import importlib
import pathlib
import sys
from typing import Any, Mapping

REPO_ROOT = pathlib.Path(__file__).resolve().parents[2]
SKILLS_ROOT = REPO_ROOT / ".parent-atlas" / "skills"

SKILL_SPECS = [
    ("semantic-search", "semantic_search", "RETRIEVE"),
    ("graph-evidence", "graph_evidence", "GRAPH_EVIDENCE"),
    ("claim-verifier", "claim_verifier", "VERIFY_CLAIM"),
    ("file-repair", "file_repair", "PROPOSE_PATCH"),
    ("compile-prefill", "compile_prefill", "COMPILE_PREFILL"),
    ("spawn-subtask", "spawn_subtask", "SPAWN_SUBTASK"),
]

FORBIDDEN_IMPORTS = {
    "qdrant_client",
    "psycopg",
    "psycopg2",
    "neo4j",
    "redis",
    "valkey",
    "sqlalchemy",
    "httpx",
    "requests",
    "urllib",
    "subprocess",
}


class _RecordingBridge:
    def __init__(self) -> None:
        self.calls: list[tuple[str, dict[str, Any]]] = []

    async def request(self, kind: str, payload: Mapping[str, Any]) -> Mapping[str, Any]:
        entry = (kind, dict(payload))
        self.calls.append(entry)
        return {"status": "COMPLETED", "kind": kind, "canonicalAuthority": False}


def test_every_skill_imports_and_emits_only_declared_host_request() -> None:
    async def _run() -> None:
        for dir_name, mod_name, expected_kind in SKILL_SPECS:
            src_dir = str(SKILLS_ROOT / dir_name / "src")
            sys.path.insert(0, src_dir)
            try:
                sys.modules.pop(mod_name, None)
                mod = importlib.import_module(mod_name)
                bridge = _RecordingBridge()
                mod.configure(bridge)

                if mod_name == "semantic_search":
                    await mod.run("ActionPopup runes", k=16)
                elif mod_name == "graph_evidence":
                    await mod.run(canonical_ids=["chunk-1"], max_hops=2)
                elif mod_name == "claim_verifier":
                    await mod.run(claim="No canonical writes", evidence_refs=["src/a.ts"])
                elif mod_name == "file_repair":
                    await mod.run(failure={"code": "TS2322"}, claims=[{"status": "SUPPORTED"}], target_path="src/a.ts")
                elif mod_name == "compile_prefill":
                    await mod.run(
                        context_manifest_checksum="a" * 64,
                        model_revision="ornith-1.5-9b",
                        prompt_template_revision="tpl-v1",
                        evidence_revisions=["ev-1"],
                        cache_identity="cache-1",
                    )
                elif mod_name == "spawn_subtask":
                    await mod.run(
                        objective="Verify AST span",
                        parent_dag_node_id="retrieve",
                        proposed_lane="ast",
                        evidence_refs=["src/a.ts"],
                    )

                assert len(bridge.calls) == 1
                kind, payload = bridge.calls[0]
                assert kind == expected_kind
                assert payload.get("canonicalWritesRequested") is False
            finally:
                if src_dir in sys.path:
                    sys.path.remove(src_dir)

    asyncio.run(_run())


def test_skills_do_not_import_service_clients_or_duplicate_runtime_owners() -> None:
    for py_file in SKILLS_ROOT.glob("*/src/*/*.py"):
        tree = ast.parse(py_file.read_text(encoding="utf-8"), filename=str(py_file))
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                for alias in node.names:
                    top = alias.name.split(".")[0]
                    assert top not in FORBIDDEN_IMPORTS, f"{py_file} imports forbidden {top}"
            elif isinstance(node, ast.ImportFrom) and node.module:
                top = node.module.split(".")[0]
                assert top not in FORBIDDEN_IMPORTS, f"{py_file} imports forbidden {top}"
