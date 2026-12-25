from __future__ import annotations

import importlib.util
import json
from pathlib import Path

SCRIPT_PATH = Path(__file__).resolve().parents[2] / "scripts/atlas/build-okf-doc-corpus-kv-nary-v1.py"
SPEC = importlib.util.spec_from_file_location("build_okf_doc_corpus_kv_nary_v1", SCRIPT_PATH)
assert SPEC and SPEC.loader
mod = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(mod)


def test_process_markdown_corpus_emits_verified_spans_cst_cards_and_nary_tuples(tmp_path: Path) -> None:
    src = tmp_path / "docs"
    src.mkdir()
    (src / "routing.md").write_text(
        "# Routing\n\n## Load Functions\n\nLoad data on the server.\n\n```ts\nexport function load() {\n  return { ok: true };\n}\n```\n",
        encoding="utf-8",
    )
    out = tmp_path / "out"
    receipt = mod.process_corpus_v1(
        corpus_id="test-sveltekit",
        source_dir=src,
        glob_pattern="*.md",
        feature_namespace="frontend.sveltekit",
        product="SvelteKit",
        version="2.59.1",
        ontology_ref="ATLASDOM:frontend.sveltekit",
        default_lang="typescript",
        out_dir=out,
    )
    assert receipt["canonicalAuthority"] is False
    assert receipt["databaseWrites"] is False
    assert receipt["cards"] >= 1
    assert receipt["codeCstBlocks"] == 1
    assert receipt["naryTuples"] >= 1
    cards = [json.loads(l) for l in (out / "api-kv-proposals-v1.ndjson").read_text(encoding="utf-8").splitlines()]
    assert cards[0]["featureLabel"] == "frontend.sveltekit.routing"
    assert cards[0]["codeCstFeatures"][0]["language"] == "typescript"
    tuples = [json.loads(l) for l in (out / "nary-tuple-proposals-v1.ndjson").read_text(encoding="utf-8").splitlines()]
    assert tuples[0]["arity"] == 6
    assert tuples[0]["status"] == "PROPOSAL_ONLY"


def test_svelte5_native_treesitter_cst_parses_runes_and_snippets(tmp_path: Path) -> None:
    src = tmp_path / "svelte5"
    src.mkdir()
    (src / "counter.md").write_text(
        "# Svelte 5 Runes\n\n```svelte\n<script lang=\"ts\">\nlet count = $state(0);\nlet doubled = $derived(count * 2);\nlet { title } = $props();\n</script>\n{#snippet badge(t)}<span>{t}</span>{/snippet}\n<button onclick={() => count++}>{@render badge(title)} {doubled}</button>\n```\n",
        encoding="utf-8",
    )
    out = tmp_path / "out_s5"
    receipt = mod.process_corpus_v1(
        corpus_id="test-svelte5",
        source_dir=src,
        glob_pattern="*.md",
        feature_namespace="frontend.svelte5",
        product="Svelte",
        version="5.53.3",
        ontology_ref="ATLASDOM:frontend.sveltekit",
        default_lang="svelte",
        out_dir=out,
    )
    assert receipt["codeCstBlocks"] == 1
    card = json.loads((out / "api-kv-proposals-v1.ndjson").read_text(encoding="utf-8").splitlines()[0])
    cst = card["codeCstFeatures"][0]
    assert cst["language"] == "svelte"
    assert cst["hasSyntaxError"] is False
    assert cst["rootType"] == "document"
    assert {"nodeType": "snippet_statement", "name": "snippet_statement"} in cst["declarations"]
    assert cst["svelte5Runes"] == ["$derived", "$props", "$state"]
