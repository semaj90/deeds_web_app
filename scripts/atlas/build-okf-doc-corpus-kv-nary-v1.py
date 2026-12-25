"""Generalized OKF Documentation Corpus Stage 3-4 Pipeline (Chunk + Tree-sitter CST + API KV + N-ary Tuples).

Processes any local Markdown documentation corpus (e.g. SvelteKit 2.59.1, OAKlib 0.7.4,
DSPy, LangExtract, RFC/W3C specs) into:
  - chunks-v1.ndjson                 (EG2 <=480-token chunks with exact UTF-8 byte spans)
  - api-kv-proposals-v1.ndjson       (typed API KV knowledge cards, PROPOSAL_ONLY)
  - nary-tuple-proposals-v1.ndjson   (arity >= 5 documentation concept tuples, PROPOSAL_ONLY)
  - api-kv-receipt-v1.json           (deterministic SHA-256 receipt; canonicalAuthority: false)

Zero database writes. Uses the pinned EG2 tokenizer and tree_sitter_language_pack.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import re
from collections import Counter
from pathlib import Path
from typing import Any

from tokenizers import Tokenizer
from tree_sitter_language_pack import get_parser

ROOT = Path(__file__).resolve().parents[2]
TOKENIZER_PATH = ROOT / "models/embeddinggemma2/onnx-q8/tokenizer.json"

_HEADING_RE = re.compile(r"^(#{1,6})\s+(.+?)\s*$", re.M)
_FENCE_RE = re.compile(r"```([A-Za-z0-9_+-]*)\r?\n(.*?)```", re.S)

_LANG_ALIASES = {
    "ts": "typescript",
    "tsx": "tsx",
    "js": "javascript",
    "jsx": "javascript",
    "svelte": "svelte",
    "py": "python",
    "python": "python",
    "sh": "bash",
    "bash": "bash",
    "shell": "bash",
    "sql": "sql",
    "go": "go",
    "rust": "rust",
    "json": "json",
    "yaml": "yaml",
    "yml": "yaml",
}

_DECL_NODE_TYPES = {
    "function_declaration",
    "function_definition",
    "class_declaration",
    "class_definition",
    "interface_declaration",
    "type_alias_declaration",
    "method_definition",
    "lexical_declaration",
    "export_statement",
    "import_statement",
    "import_from_statement",
    "script_element",
    "snippet_statement",
    "each_statement",
    "if_statement",
    "style_element",
}

_SVELTE5_RUNE_RE = re.compile(r"\$(state|derived|effect|props|bindable|inspect)\b")


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def slugify_topic(text: str) -> str:
    cleaned = re.sub(r"[^a-z0-9]+", "_", text.lower()).strip("_")
    return cleaned[:48] or "reference"


def first_description(text: str, max_chars: int = 240) -> str:
    no_code = _FENCE_RE.sub(" ", text)
    flat = re.sub(r"\s+", " ", no_code).strip()
    if len(flat) <= max_chars:
        return flat
    return flat[:max_chars].rsplit(" ", 1)[0].rstrip(".,;:") + "..."


def heading_path_at_offset(headings: list[tuple[int, int, str]], char_pos: int) -> list[str]:
    stack: dict[int, str] = {}
    for pos, level, title in headings:
        if pos > char_pos:
            break
        stack = {k: v for k, v in stack.items() if k < level}
        stack[level] = title
    return [stack[k] for k in sorted(stack)]


def extract_code_cst_features_v1(text: str, default_lang: str, parsers: dict[str, Any]) -> list[dict[str, Any]]:
    """Parse fenced code blocks with Tree-sitter and emit CST symbol/declaration KV features."""
    features: list[dict[str, Any]] = []
    for match in _FENCE_RE.finditer(text):
        raw_lang = (match.group(1) or default_lang or "").strip().lower()
        ts_lang = _LANG_ALIASES.get(raw_lang, raw_lang)
        code = match.group(2).strip()
        if not code or ts_lang not in ("svelte", "typescript", "javascript", "python", "sql", "bash", "go", "rust"):
            continue
        if ts_lang not in parsers:
            try:
                parsers[ts_lang] = get_parser(ts_lang)
            except Exception:
                parsers[ts_lang] = None
        parser = parsers[ts_lang]
        if parser is None:
            continue
        code_bytes = code.encode("utf-8")
        tree = parser.parse(code_bytes)
        decls: list[dict[str, str]] = []
        cursor_nodes = list(tree.root_node.children)
        while cursor_nodes and len(decls) < 12:
            node = cursor_nodes.pop(0)
            if node.type in _DECL_NODE_TYPES:
                name_node = node.child_by_field_name("name")
                name = code_bytes[name_node.start_byte : name_node.end_byte].decode("utf-8", errors="ignore") if name_node else None
                decls.append({"nodeType": node.type, "name": name or node.type})
            elif len(node.children) <= 8:
                cursor_nodes.extend(node.children)
        runes = sorted({f"${m.group(1)}" for m in _SVELTE5_RUNE_RE.finditer(code)}) if ts_lang in ("svelte", "typescript", "javascript") else []
        features.append({
            "language": ts_lang,
            "hasSyntaxError": bool(tree.root_node.has_error),
            "rootType": tree.root_node.type,
            "declarations": decls,
            "declarationCount": len(decls),
            "svelte5Runes": runes,
            "sha256": sha256_bytes(code_bytes),
            "authority": "SYNTAX_PROPOSAL_ONLY",
        })
    return features


def process_corpus_v1(
    *,
    corpus_id: str,
    source_dir: Path,
    glob_pattern: str,
    feature_namespace: str,
    product: str,
    version: str,
    ontology_ref: str,
    default_lang: str,
    out_dir: Path,
    tokenizer_path: Path = TOKENIZER_PATH,
    max_tokens: int = 480,
    overlap_tokens: int = 64,
    overwrite: bool = False,
) -> dict[str, Any]:
    files = sorted(p for p in source_dir.rglob(glob_pattern) if p.is_file())
    if not files:
        raise ValueError(f"NO_SOURCE_FILES_MATCHED:{source_dir}:{glob_pattern}")

    tok = Tokenizer.from_file(str(tokenizer_path))
    tokenizer_sha = sha256_bytes(tokenizer_path.read_bytes())
    parsers: dict[str, Any] = {}

    out_dir.mkdir(parents=True, exist_ok=True)
    mode = "wb" if overwrite else "xb"
    chunks_path = out_dir / "chunks-v1.ndjson"
    cards_path = out_dir / "api-kv-proposals-v1.ndjson"
    tuples_path = out_dir / "nary-tuple-proposals-v1.ndjson"
    receipt_path = out_dir / "api-kv-receipt-v1.json"

    chunk_count = 0
    cst_block_count = 0
    tuple_count = 0
    label_counts: Counter[str] = Counter()
    arity_counts: Counter[int] = Counter()

    with chunks_path.open(mode) as chf, cards_path.open(mode) as cf, tuples_path.open(mode) as tf:
        for file_path in files:
            raw_bytes = file_path.read_bytes()
            file_sha = sha256_bytes(raw_bytes)
            rel_path = file_path.relative_to(ROOT).as_posix() if file_path.is_relative_to(ROOT) else file_path.as_posix()
            text = raw_bytes.decode("utf-8", errors="replace").strip()
            if not text:
                continue
            text_bytes = text.encode("utf-8")
            headings = [(m.start(), len(m.group(1)), m.group(2).strip()) for m in _HEADING_RE.finditer(text)]
            enc = tok.encode(text, add_special_tokens=False)
            if not enc.ids:
                continue

            start = 0
            while start < len(enc.ids):
                stop = min(start + max_tokens, len(enc.ids))
                a = enc.offsets[start][0]
                b = len(text) if stop == len(enc.ids) else enc.offsets[stop - 1][1]
                part = text[a:b]
                if part.strip():
                    part_bytes = part.encode("utf-8")
                    lo = len(text[:a].encode("utf-8"))
                    hi = len(text[:b].encode("utf-8"))
                    if text_bytes[lo:hi] != part_bytes:
                        raise ValueError(f"UTF8_SPAN_MISMATCH:{rel_path}")
                    part_sha = sha256_bytes(part_bytes)
                    candidate_id = sha256_bytes(
                        json.dumps([corpus_id, rel_path, file_sha, lo, hi, part_sha], separators=(",", ":")).encode()
                    )
                    hpath = heading_path_at_offset(headings, a)
                    section_title = hpath[-1] if hpath else file_path.stem
                    topic = slugify_topic(hpath[0] if hpath else file_path.stem)
                    feature_label = f"{feature_namespace}.{topic}"
                    cst_features = extract_code_cst_features_v1(part, default_lang, parsers)
                    cst_block_count += len(cst_features)

                    chunk_row = {
                        "ordinal": chunk_count,
                        "candidateId": candidate_id,
                        "corpusId": corpus_id,
                        "sourceRef": rel_path,
                        "sourceSha256": file_sha,
                        "startByte": lo,
                        "endByte": hi,
                        "tokens": stop - start,
                        "text": part,
                        "contentSha256": part_sha,
                        "authority": "PROPOSAL_ONLY",
                    }
                    chf.write((json.dumps(chunk_row, ensure_ascii=True, separators=(",", ":")) + "\n").encode("utf-8"))

                    card = {
                        "schema": "atlas.okf-doc-api-kv-card.v1",
                        "corpusId": corpus_id,
                        "candidateId": candidate_id,
                        "ordinal": chunk_count,
                        "featureLabel": feature_label,
                        "title": section_title,
                        "description": first_description(part),
                        "entityKind": "API_CODE_SECTION" if cst_features else "DOCUMENTATION_SECTION",
                        "ontologyRef": ontology_ref,
                        "runtime": {"product": product, "version": version},
                        "codeCstFeatures": cst_features,
                        "recommendationStatus": "PROPOSAL_ONLY",
                        "source": {
                            "sourceRef": rel_path,
                            "documentSha256": file_sha,
                            "sectionTitle": section_title,
                            "headingPath": hpath,
                            "startByte": lo,
                            "endByte": hi,
                            "extractionMethod": "markdown_native_text",
                            "evidenceTextSha256": part_sha,
                        },
                        "qualification": {
                            "sourceVerified": True,
                            "versionVerified": True,
                            "ontologyAdmitted": False,
                        },
                    }
                    cf.write((json.dumps(card, ensure_ascii=True, separators=(",", ":")) + "\n").encode("utf-8"))
                    label_counts[feature_label] += 1

                    # Emit N-ary documentation concept tuple (arity >= 5)
                    members = [
                        {"role": "runtime", "value": f"{product} {version}"},
                        {"role": "feature_label", "value": feature_label},
                        {"role": "ontology_ref", "value": ontology_ref},
                        {"role": "section", "value": section_title},
                        {"role": "source_chunk", "value": candidate_id},
                    ]
                    if cst_features:
                        members.insert(3, {"role": "code_language", "value": cst_features[0]["language"]})
                    tid = "doc_he_v1_" + sha256_bytes(
                        json.dumps([corpus_id, candidate_id, feature_label], separators=(",", ":")).encode()
                    )[:32]
                    tup = {
                        "hyperedgeId": tid,
                        "relation": "DOC_API_CONCEPT_BINDING" if cst_features else "DOC_CONCEPT_SECTION_BINDING",
                        "tupleOrigin": "DOCUMENTATION_CONCEPT_CANDIDATE",
                        "members": members,
                        "arity": len(members),
                        "status": "PROPOSAL_ONLY",
                        "canonicalAuthority": False,
                        "sourceDocumentSha256": file_sha,
                        "evidenceSpan": {"sourceRef": rel_path, "startByte": lo, "endByte": hi, "sha256": part_sha},
                    }
                    tf.write((json.dumps(tup, ensure_ascii=True, separators=(",", ":")) + "\n").encode("utf-8"))
                    tuple_count += 1
                    arity_counts[tup["arity"]] += 1
                    chunk_count += 1

                if stop == len(enc.ids):
                    break
                start = max(start + 1, stop - overlap_tokens)

    receipt = {
        "schema": "atlas.okf-doc-api-kv-receipt.v1",
        "corpusId": corpus_id,
        "product": product,
        "version": version,
        "featureNamespace": feature_namespace,
        "ontologyRef": ontology_ref,
        "sourceFiles": len(files),
        "tokenizerSha256": tokenizer_sha,
        "chunks": chunk_count,
        "cards": chunk_count,
        "codeCstBlocks": cst_block_count,
        "naryTuples": tuple_count,
        "arityDistribution": {str(k): v for k, v in sorted(arity_counts.items())},
        "distinctFeatureLabels": len(label_counts),
        "topFeatureLabels": dict(label_counts.most_common(12)),
        "chunksPayloadSha256": sha256_bytes(chunks_path.read_bytes()),
        "cardsPayloadSha256": sha256_bytes(cards_path.read_bytes()),
        "tuplesPayloadSha256": sha256_bytes(tuples_path.read_bytes()),
        "canonicalAuthority": False,
        "productionAdmission": False,
        "databaseWrites": False,
    }
    with receipt_path.open("w" if overwrite else "x", encoding="utf-8", newline="\n") as rf:
        json.dump(receipt, rf, indent=2)
        rf.write("\n")
    return receipt


def main() -> int:
    p = argparse.ArgumentParser(description="Build OKF doc chunks, Tree-sitter CST, API KV cards, and N-ary tuples.")
    p.add_argument("--corpus-id", required=True)
    p.add_argument("--source-dir", type=Path, required=True)
    p.add_argument("--glob", default="*.md")
    p.add_argument("--namespace", required=True)
    p.add_argument("--product", required=True)
    p.add_argument("--version", required=True)
    p.add_argument("--ontology-ref", required=True)
    p.add_argument("--code-lang", default="typescript")
    p.add_argument("--out-dir", type=Path, required=True)
    p.add_argument("--overwrite", action="store_true")
    args = p.parse_args()
    out = process_corpus_v1(
        corpus_id=args.corpus_id,
        source_dir=args.source_dir,
        glob_pattern=args.glob,
        feature_namespace=args.namespace,
        product=args.product,
        version=args.version,
        ontology_ref=args.ontology_ref,
        default_lang=args.code_lang,
        out_dir=args.out_dir,
        overwrite=args.overwrite,
    )
    print(json.dumps({k: out[k] for k in ("corpusId", "sourceFiles", "cards", "codeCstBlocks", "naryTuples", "arityDistribution", "canonicalAuthority", "databaseWrites")}, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
