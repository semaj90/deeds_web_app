"""Revisioned external-document knowledge fabric for Parent Atlas.

This module intentionally keeps external docs non-canonical. It provides bounded
fetch/normalize/classify/POS/tuple/chunk/embed/low-rank stages whose outputs carry
source revisions and checksums. Qdrant, PageRank, KMeans, SOM and Tang-inspired
sampling are derived retrieval signals; exact source content remains the evidence
promotion boundary.

Network calls are explicit and injectable so unit tests can remain offline.
"""

from __future__ import annotations

from dataclasses import asdict, dataclass
from hashlib import sha256
import json
import math
from pathlib import PurePosixPath
import re
from typing import Any, Callable, Iterable, Mapping, Sequence
from urllib.parse import urljoin, urlparse
from urllib.request import HTTPRedirectHandler, Request, build_opener, urlopen

try:
    from atlas_public_url_guard_v1 import open_public_url
except ModuleNotFoundError:  # imported as python.atlas_external_docs
    from python.atlas_public_url_guard_v1 import open_public_url

Json = dict[str, Any]


def _require_numpy() -> Any:
    try:
        import numpy as np
    except ImportError as error:
        raise RuntimeError("NUMPY_REQUIRED_FOR_NUMERIC_EXTERNAL_DOC_OPERATION") from error
    return np


def _sha(text: str | bytes) -> str:
    payload = text if isinstance(text, bytes) else text.encode("utf-8")
    return sha256(payload).hexdigest()


def _stable_json(value: Any) -> str:
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def _normalize_ws(text: str) -> str:
    """Collapse runs of spaces/tabs and normalize newlines, EXCEPT inside fenced code blocks.

    A line starting with three backticks opens/closes a fence; fenced lines keep their indentation byte-for-byte, so the
    function is idempotent on text produced by ``extract_structured_text``: the stored page text is the same text the chunk
    byte spans and the page content hash address (EXTERNAL_DOC_CHUNK_TEXT_INDENTATION_FIDELITY). An unterminated fence
    protects the remainder of the text.
    """
    out: list[str] = []
    in_fence = False
    for line in re.sub(r"\r\n?", "\n", text).split("\n"):
        if line.startswith("```"):
            in_fence = not in_fence
            out.append(line)
        elif in_fence:
            out.append(line)
        else:
            out.append(re.sub(r"[ \t]+", " ", line))
    return "\n".join(out).strip()


@dataclass(frozen=True)
class FetchResult:
    fetcher: str
    url: str
    resolved_url: str
    title: str
    markdown: str
    raw_checksum: str
    normalized_checksum: str
    outgoing_urls: tuple[str, ...]
    metadata: Mapping[str, Any]

    def to_dict(self) -> Json:
        result = asdict(self)
        result["canonical_authority"] = False
        return result


@dataclass(frozen=True)
class ChunkRecord:
    chunk_id: str
    source_id: str
    source_revision: str
    source_url: str
    document_checksum: str
    ordinal: int
    heading_path: tuple[str, ...]
    start_char: int
    end_char: int
    text: str
    domain_class: str
    ontology_classes: tuple[str, ...]
    lexical_tokens: tuple[Json, ...]
    ontology_tuples: tuple[Json, ...]
    # DocCoordinateV1 | None, kept as `Any` here (not a hard import) so this
    # module's existing dataclass-only callers are unaffected -- optional,
    # additive, per parent-atlas-versioned-doc-intelligence DOC-02. None for
    # any caller that hasn't been updated to pass a manifest-source-derived
    # DocCoordinateV1 yet; such chunks simply carry no version qualifier.
    doc_coordinate: Any = None
    # DOC-05: design.md's ExternalDocChunkV1.codeBlocks / .apiSignatures.
    # Deterministic regex extraction from this chunk's own text -- never LLM-
    # derived (design.md's governing principle: "never let an LLM invent
    # structure a parser can extract exactly"). Default empty tuples so every
    # existing caller/fixture that doesn't pass them is unaffected.
    code_blocks: tuple[Json, ...] = ()
    api_signatures: tuple[str, ...] = ()
    # DOC-05 byte-safe span alignment (operator direction): start_char/end_char
    # are character offsets into the normalized text -- NOT safe as the
    # authoritative evidence span for non-ASCII content, and inconsistent with
    # this repo's other canonical chunk contract (CanonicalChunkV1 in
    # parent-atlas-canonical-directory-ingestion-fabric/design.md, which uses
    # startByte/endByte over exact UTF-8 bytes). start_byte/end_byte are now
    # the authoritative span (UTF-8 byte offsets into the normalized text,
    # encoded); start_char/end_char remain as secondary, diagnostic-only
    # convenience fields -- never the identity/evidence-span authority.
    # Defaulted to 0 (not required) so the three existing direct ChunkRecord(...)
    # test fixtures that predate this field are unaffected; chunk_document()
    # (the real production constructor) always populates real values.
    start_byte: int = 0
    end_byte: int = 0
    # EXTERNAL_DOC_CHUNK_EVIDENCE_IDENTITY_01: chunk-grain evidence identity (ExternalDocChunkEvidenceV1), distinct
    # from the PARENT page coordinate carried in ``doc_coordinate``. None when no page coordinate was supplied.
    chunk_evidence_revision: str | None = None

    def to_dict(self) -> Json:
        result = asdict(self)
        result["chunk_checksum"] = _sha(self.text)
        result["canonical_authority"] = False
        if self.doc_coordinate is not None:
            result["doc_coordinate"] = self.doc_coordinate.to_json_dict()
        return result


DOMAIN_RULES: tuple[tuple[str, re.Pattern[str]], ...] = (
    ("gpu", re.compile(r"\b(cuda|cuvs|cugraph|cusparse|gpu|webgpu|wgsl|gpu(?:adapter|device|buffer|queryset|commandencoder|(?:compute|render)pass(?:descriptor|timestampwrites|encoder))|tensor core|triton|cutlass)\b", re.I)),
    ("graph", re.compile(r"\b(pagerank|personalized pagerank|ppr|graph|hypergraph|n-ary|edge|node)\b", re.I)),
    ("retrieval", re.compile(r"\b(qdrant|embedding|retrieval|rerank|hnsw|cagra|knn|vector search|hybrid search)\b", re.I)),
    ("training", re.compile(r"\b(qlora|lora|training|fine[- ]?tun|gradient|optimizer|adapter)\b", re.I)),
    ("model_runtime", re.compile(r"\b(llama-server|inference|decode|prefill|kv cache|model runtime)\b", re.I)),
    ("database", re.compile(r"\b(postgres|database|sql|schema|transaction|qdrant)\b", re.I)),
    ("cache", re.compile(r"\b(redis|valkey|cache|residency|evict)\b", re.I)),
    ("protocol", re.compile(r"\b(mcp|acp|a2a|grpc|protobuf|ipc|arrow)\b", re.I)),
    ("testing", re.compile(r"\b(test(?:ing)?|validator|assert|benchmark|parity|receipt)\b", re.I)),
    ("error_fixing", re.compile(r"\b(error|failure|debug|repair|rollback|diagnostic)\b", re.I)),
    ("api", re.compile(r"\b(api|endpoint|request|response|sdk)\b", re.I)),
)

ONTOLOGY_RULES: tuple[tuple[str, re.Pattern[str]], ...] = (
    ("API", re.compile(r"\bapi\b", re.I)),
    ("ENDPOINT", re.compile(r"\b(endpoint|route|url)\b", re.I)),
    ("FUNCTION", re.compile(r"\b(function|method|callable)\b", re.I)),
    ("TYPE", re.compile(r"\b(type|schema|interface|struct)\b", re.I)),
    ("ALGORITHM", re.compile(r"\b(algorithm|pagerank|ppr|kmeans|som|svd|knn|cagra|hnsw)\b", re.I)),
    ("MODEL", re.compile(r"\b(model|llm|embedding model|reranker)\b", re.I)),
    ("TRAINING", re.compile(r"\b(training|qlora|lora|fine[- ]?tuning)\b", re.I)),
    ("RETRIEVAL", re.compile(r"\b(retrieval|search|rerank|query)\b", re.I)),
    ("GRAPH", re.compile(r"\b(graph|node|edge|pagerank|community)\b", re.I)),
    ("RELATIONSHIP", re.compile(r"\b(relationship|relation|hyperedge|n-ary|participant)\b", re.I)),
    ("STORAGE", re.compile(r"\b(database|storage|qdrant|postgres|redis|valkey)\b", re.I)),
    ("PROTOCOL", re.compile(r"\b(mcp|acp|a2a|grpc|ipc|protobuf)\b", re.I)),
    ("TEST", re.compile(r"\b(test|validation|validator|benchmark)\b", re.I)),
    ("METRIC", re.compile(r"\b(metric|recall|precision|mrr|ndcg|latency|throughput)\b", re.I)),
    ("TOOL", re.compile(r"\b(tool|cli|sdk|library)\b", re.I)),
    ("WORKFLOW", re.compile(r"\b(workflow|dag|pipeline|stage|lane)\b", re.I)),
)


def classify_domain(title: str, text: str) -> str:
    haystack = f"{title}\n{text}"
    scored: list[tuple[int, int, str]] = []
    for order, (label, pattern) in enumerate(DOMAIN_RULES):
        count = len(pattern.findall(haystack))
        if count:
            scored.append((count, -order, label))
    return max(scored)[2] if scored else "documentation"


def classify_ontology(text: str) -> tuple[str, ...]:
    labels = [label for label, pattern in ONTOLOGY_RULES if pattern.search(text)]
    return tuple(labels or ["CONCEPT"])


_FENCED_CODE_BLOCK_RE = re.compile(r"```([a-zA-Z0-9+#]*)\n(.*?)\n```", re.DOTALL)

# Signature-like lines: function/method defs across common doc languages, class/
# type/interface/struct/enum declarations, and SQL DDL. Matched line-by-line
# (re.MULTILINE) against the chunk's own text, deterministic and source-grounded
# -- no LLM involved (design.md's governing principle for DOC-05/DocumentationFactV1).
_API_SIGNATURE_LINE_RES: tuple[re.Pattern[str], ...] = (
    re.compile(r"^\s*(?:async\s+)?(?:def|function|fn|func)\s+\w[\w.]*\s*\([^)]*\)[^\n{;]*", re.M),
    re.compile(r"^\s*(?:public\s+|private\s+|export\s+)*(?:class|interface|struct|enum|trait)\s+\w[\w<>,\s]*", re.M),
    re.compile(r"^\s*type\s+\w+\s*=", re.M),
    re.compile(r"^\s*(?:CREATE|ALTER|DROP)\s+(?:TABLE|INDEX|FUNCTION|TYPE|VIEW)\s+\S+", re.I | re.M),
)

# Inline backtick spans that look like a call/signature (contain parens) --
# `foo(bar)` or `cutile.tile_load(ptr, shape)`, produced by extract_structured_text()'s
# inline <code> handling.
_INLINE_CODE_CALL_RE = re.compile(r"`([\w][\w.]*\([^`\n]*\))`")
# Not anchored to line start: reference pages (e.g. PostgreSQL) can render several overloads
# on one line ("f ( ... json ) -> t f ( ... jsonb ) -> t"), and a ^ anchor kept only the first.
_SQL_FUNCTION_TABLE_SIGNATURE_RE = re.compile(
    r"(?<![\w])([a-zA-Z_]\w*[ \t]+\((?:[^()\n]|\[[^\]\n]*\])*\))(?=[ \t]*→)", re.M
)


def extract_code_blocks_and_signatures(text: str) -> tuple[tuple[Json, ...], tuple[str, ...]]:
    """Deterministic regex extraction of fenced code blocks and API-signature-like
    lines from already-chunked text (DOC-05: design.md's ExternalDocChunkV1
    codeBlocks/apiSignatures). Operates on a single chunk's text -- called once
    per chunk inside chunk_document(), not on the whole document, so results stay
    scoped to that chunk's own evidence span."""
    code_blocks = tuple(
        {"language": (language or None), "code": code}
        for language, code in _FENCED_CODE_BLOCK_RE.findall(text)
    )
    signatures: list[str] = []
    seen: set[str] = set()
    for pattern in _API_SIGNATURE_LINE_RES:
        for match in pattern.finditer(text):
            candidate = match.group(0).strip()
            if candidate and candidate not in seen:
                seen.add(candidate)
                signatures.append(candidate)
    for match in _INLINE_CODE_CALL_RE.finditer(text):
        candidate = match.group(1).strip()
        if candidate and candidate not in seen:
            seen.add(candidate)
            signatures.append(candidate)
    for match in _SQL_FUNCTION_TABLE_SIGNATURE_RE.finditer(text):
        candidate = match.group(1)
        if candidate not in seen:
            seen.add(candidate)
            signatures.append(candidate)
    return code_blocks, tuple(signatures)


def fetch_firecrawl_v2(url: str, *, api_key: str, timeout_seconds: int = 60) -> FetchResult:
    body = json.dumps({"url": url, "formats": ["markdown"], "onlyMainContent": True}).encode("utf-8")
    request = Request(
        "https://api.firecrawl.dev/v2/scrape",
        data=body,
        headers={"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"},
        method="POST",
    )
    with urlopen(request, timeout=timeout_seconds) as response:  # noqa: S310 - caller controls allowlist
        raw = response.read()
    payload = json.loads(raw)
    data = payload.get("data", payload)
    markdown = _normalize_ws(str(data.get("markdown") or ""))
    metadata = data.get("metadata") or {}
    resolved = str(metadata.get("sourceURL") or metadata.get("url") or url)
    if not markdown:
        raise ValueError("FIRECRAWL_EMPTY_MARKDOWN")
    return FetchResult(
        fetcher="FIRECRAWL_V2",
        url=url,
        resolved_url=resolved,
        title=str(metadata.get("title") or urlparse(resolved).netloc),
        markdown=markdown,
        raw_checksum=_sha(raw),
        normalized_checksum=_sha(markdown),
        outgoing_urls=tuple(),
        metadata=metadata,
    )


_CODE_LANGUAGE_RE = re.compile(r"(?:language|lang|highlight)-([a-zA-Z0-9+#]+)")
# GitHub wraps rendered code as ``<div class="highlight highlight-source-sql">``; the language is the part after
# ``source-`` (the generic pattern above would report the literal word "source").
_GITHUB_HIGHLIGHT_SOURCE_RE = re.compile(r"^highlight-source-([a-zA-Z0-9+#]+)")
# Syntax highlighters that emit one element per source line, sometimes with no newline text node between lines.
_CODE_LINE_CLASSES = frozenset({"line", "code-line", "token-line", "highlight-line", "cm-line"})


def _detect_code_language(tag: Any) -> str | None:
    """Best-effort language detection from Sphinx/Pygments/MkDocs/Docusaurus-style
    ``class="language-python"`` / ``class="lang-cpp"`` / ``class="highlight-sql"``
    conventions, checked on the tag itself and its immediate ancestors."""
    node = tag
    for _ in range(4):
        if node is None:
            break
        language_label = node.find(class_="language-id") if hasattr(node, "find") else None
        if language_label is not None:
            declared = language_label.get_text(strip=True)
            if re.fullmatch(r"[a-zA-Z0-9+#]+", declared):
                return declared.lower()
        # Some sites (e.g. trpc.io) mark the language with a bare attribute: <pre language=bash title=shell>.
        for attribute in ("language", "data-language", "data-lang"):
            declared = node.get(attribute)
            if isinstance(declared, str) and re.fullmatch(r"[a-zA-Z0-9+#]+", declared.strip()):
                return declared.strip().lower()
        for cls in node.get("class") or []:
            github = _GITHUB_HIGHLIGHT_SOURCE_RE.match(str(cls))
            if github:
                return github.group(1).lower()
            match = _CODE_LANGUAGE_RE.match(str(cls))
            if match:
                return match.group(1).lower()
        node = getattr(node, "parent", None)
    return None


def _code_block_text(node: Any) -> str:
    """Source text of a ``<pre>``/``<code>`` subtree.

    A newline exists in the result only where the source has one: a literal newline in a text node, a ``<br>``, or a
    boundary between per-line highlighter elements (``class="line"`` and friends) that have no newline text between
    them. Styling ``<span>`` elements inside one logical line are concatenated with NO separator. (The previous
    ``get_text("\\n")`` put a newline between every text node, so ``<span>hnsw</span><span>.</span><span>iterative_scan</span>``
    became three lines and exact API tokens like ``hnsw.iterative_scan`` were destroyed.)
    """
    from bs4.element import NavigableString, PreformattedString, Tag

    parts: list[str] = []
    tail = ""  # last emitted character

    def emit(value: str) -> None:
        nonlocal tail
        if value:
            parts.append(value)
            tail = value[-1]

    def walk(current: Any) -> None:
        for child in current.children:
            if isinstance(child, PreformattedString):  # comments, CDATA, doctype
                continue
            if isinstance(child, NavigableString):
                emit(str(child))
            elif isinstance(child, Tag):
                if child.name == "br":
                    emit("\n")
                    continue
                if _CODE_LINE_CLASSES.intersection(child.get("class") or []) and parts and tail != "\n":
                    emit("\n")
                walk(child)

    walk(node)
    return "".join(parts)


def extract_structured_text(raw_html: bytes | str, *, base_url: str) -> tuple[str, str, tuple[str, ...]]:
    """Convert HTML into pseudo-markdown text that preserves the structure a
    downstream chunker/extractor needs (DOC-04): heading levels become ``#``-prefixed
    lines matching ``_heading_sections()``'s existing regex, ``<pre>``/``<code>``
    blocks become fenced code blocks with detected language, ``<table>`` rows become
    a pipe-delimited serialization, and inline ``<code>`` spans keep their backticks.

    Pure function -- no network I/O -- so it is unit-testable without a live fetch.
    Returns ``(title, structured_text, outgoing_urls)``.
    """
    try:
        from bs4 import BeautifulSoup
    except ImportError as exc:  # pragma: no cover - environment dependent
        raise RuntimeError("beautifulsoup4 is required for BEAUTIFULSOUP_HTTP") from exc

    # lxml closes omitted </li>, </tr> and </td> tags. html.parser nests them instead, so every table
    # cell repeats all later cells (a 4.5 MB minified spec page became 39M characters).
    soup = BeautifulSoup(raw_html, "lxml")
    for tag in soup(["script", "style", "noscript", "svg"]):
        tag.decompose()
    title = soup.title.get_text(" ", strip=True) if soup.title else urlparse(base_url).netloc
    main = soup.find("article") or soup.find("main") or soup.body or soup
    for control in main.select("button, nav, .pagination-nav, .theme-doc-toc-mobile, .theme-doc-toc-desktop, .theme-edit-this-page"):
        control.decompose()

    # Extract <pre> code blocks first (before flattening) so their content is
    # replaced in-place with a fenced block instead of being flattened into
    # plain paragraph text and instead of being double-counted by any later
    # inline <code> handling. Fenced content is swapped for a single-line
    # placeholder (not the fence text itself) because the final _normalize_ws()
    # pass collapses runs of spaces/tabs -- inserting the fence directly here
    # would destroy Python-significant indentation inside the code. The real
    # fence text is substituted back in after normalization, verbatim.
    code_fences: list[str] = []
    for pre in main.find_all("pre"):
        # UI controls rendered inside a code block (e.g. a "Copy" button) are never source code.
        for control in pre.find_all("button"):
            control.decompose()
        code_tag = pre.find("code")
        language = _detect_code_language(code_tag) or _detect_code_language(pre)
        code_text = _code_block_text(code_tag or pre).strip("\n")
        fence = f"```{language or ''}\n{code_text}\n```"
        placeholder = f"\x00CODEBLOCK{len(code_fences)}\x00"
        code_fences.append(fence)
        pre.replace_with(f"\n{placeholder}\n")

    # Tables -> a simple pipe-delimited serialization (header row from <th>,
    # data rows from <td>), one row per line, so DOC-05's chunk-level
    # apiSignatures/parameter-table extraction has line-addressable structure
    # instead of table cells silently concatenated into one run-on sentence.
    for table in main.find_all("table"):
        rows: list[str] = []
        for row in table.find_all("tr"):
            cells = row.find_all(["th", "td"])
            if not cells:
                continue
            rows.append(" | ".join(_normalize_ws(cell.get_text(" ", strip=True)) for cell in cells))
        table.replace_with("\n" + "\n".join(rows) + "\n" if rows else "")

    # Headings -> "#"-prefixed lines matching _heading_sections()'s regex
    # (^(#{1,6})\s+(.+?)\s*$), replacing the tag (removing its children from
    # the tree) so its own text is never also flattened as a plain paragraph.
    for level in range(1, 7):
        for heading in main.find_all(f"h{level}"):
            heading_text = _normalize_ws(heading.get_text(" ", strip=True))
            if heading_text:
                heading.replace_with(f"\n{'#' * level} {heading_text}\n")
            else:
                heading.decompose()

    # Remaining inline <code> spans (pre/code already extracted above) keep
    # their backtick markers so DOC-05's apiSignatures regex can still find
    # `functionName()`-shaped inline references outside of a fenced block.
    for code in main.find_all("code"):
        code_text = code.get_text()
        code.replace_with(f"`{code_text}`" if code_text.strip() else "")

    text = _normalize_ws(main.get_text("\n", strip=True))
    for index, fence in enumerate(code_fences):
        text = text.replace(f"\x00CODEBLOCK{index}\x00", fence)
    urls: set[str] = set()
    for anchor in soup.find_all("a", href=True):
        target = urljoin(base_url, str(anchor.get("href")))
        parsed = urlparse(target)
        if parsed.scheme in {"http", "https"}:
            urls.add(target.split("#", 1)[0])
    return title, text, tuple(sorted(urls))


def fetch_beautifulsoup(url: str, *, timeout_seconds: int = 30, user_agent: str = "Parent-Atlas-OKF/1.0") -> FetchResult:
    request = Request(url, headers={"User-Agent": user_agent})
    with open_public_url(request, timeout=timeout_seconds) as response:
        raw = response.read()
        resolved = response.geturl()
    title, text, outgoing_urls = extract_structured_text(raw, base_url=resolved)
    if not text:
        raise ValueError("BEAUTIFULSOUP_EMPTY_TEXT")
    try:
        from importlib.metadata import version as package_version
        parser_version = package_version("beautifulsoup4")
    except Exception:  # pragma: no cover - package metadata can be unavailable in source-only tests
        parser_version = "unknown"
    return FetchResult(
        fetcher="BEAUTIFULSOUP_HTTP",
        url=url,
        resolved_url=resolved,
        title=title,
        markdown=text,
        raw_checksum=_sha(raw),
        normalized_checksum=_sha(_normalize_ws(text)),
        outgoing_urls=outgoing_urls,
        metadata={"parser": "lxml", "parserVersion": parser_version, "structured": True},
    )


def fetch_direct_markdown(url: str, *, timeout_seconds: int = 30) -> FetchResult:
    """Capture a pinned HTTPS Markdown page and retain its original UTF-8 bytes."""
    if urlparse(url).scheme != "https":
        raise ValueError("DIRECT_MARKDOWN_HTTPS_REQUIRED")

    class NoRedirect(HTTPRedirectHandler):
        def redirect_request(self, req, fp, code, msg, headers, newurl):
            return None

    byte_limit = 2 * 1024 * 1024
    request = Request(url, headers={"User-Agent": "Parent-Atlas-OKF/1.0"})
    with build_opener(NoRedirect()).open(request, timeout=timeout_seconds) as response:
        if response.headers.get_content_type() not in {"text/plain", "text/markdown", "text/x-markdown"}:
            raise ValueError("DIRECT_MARKDOWN_CONTENT_TYPE_INVALID")
        raw = response.read(byte_limit + 1)
    if len(raw) > byte_limit:
        raise ValueError("DIRECT_MARKDOWN_BYTE_LIMIT_EXCEEDED")
    markdown = raw.decode("utf-8", errors="strict")
    normalized = _normalize_ws(markdown)
    if not normalized:
        raise ValueError("DIRECT_MARKDOWN_EMPTY")
    title = re.search(r"^title:[ \t]+([^\r\n]+)", markdown, re.M) if markdown.startswith("---\n") else None
    return FetchResult(
        fetcher="DIRECT_MARKDOWN",
        url=url,
        resolved_url=url,
        title=title.group(1) if title else PurePosixPath(urlparse(url).path).name,
        markdown=markdown,
        raw_checksum=_sha(raw),
        normalized_checksum=_sha(normalized),
        outgoing_urls=(),
        metadata={"parserRevision": "direct-markdown-utf8-v1"},
    )


def enforce_allowed_domain(url: str, allowed_domains: Sequence[str]) -> None:
    hostname = (urlparse(url).hostname or "").lower()
    allowed = {domain.lower().lstrip(".") for domain in allowed_domains}
    if not hostname or not any(hostname == domain or hostname.endswith(f".{domain}") for domain in allowed):
        raise ValueError(f"EXTERNAL_DOC_DOMAIN_NOT_ALLOWED:{hostname}")


def validate_okf_output_namespace(value: str) -> None:
    """Shared with atlas_okf_docs_pipeline.py's manifest loader and
    atlas_doc_manifest.py's Pydantic layer (DOC-01) -- kept here, not
    duplicated, so both validate identically."""
    normalized = value.replace("\\", "/")
    if not re.fullmatch(r"docs/\.okf/[A-Za-z0-9_./-]+", normalized):
        raise ValueError(f"INVALID_OKF_OUTPUT_NAMESPACE:{value}")
    if ".." in PurePosixPath(normalized).parts:
        raise ValueError(f"INVALID_OKF_OUTPUT_NAMESPACE:{value}")


def stanza_observations(text: str, *, pipeline: Any, model_revision: str) -> tuple[tuple[Json, ...], tuple[Json, ...]]:
    """Produce POS/dependency observations plus conservative dependency tuples.

    The tuples are nominations only. A predicate with subject/object/oblique
    participants becomes an N-ary tuple when at least two participants exist.
    """
    doc = pipeline(text)
    tokens: list[Json] = []
    tuples: list[Json] = []
    search_from = 0
    for sentence_index, sentence in enumerate(doc.sentences):
        words = list(sentence.words)
        by_id = {int(word.id): word for word in words if isinstance(word.id, int)}
        spans_by_id: dict[int, tuple[int, int]] = {}
        child_by_head: dict[int, list[Any]] = {}
        for word in words:
            if isinstance(word.head, int):
                child_by_head.setdefault(word.head, []).append(word)

        for word in words:
            token_text = str(word.text)
            start = getattr(word, "start_char", None)
            end = getattr(word, "end_char", None)
            if start is None or end is None:
                start = text.find(token_text, search_from)
                if start < 0:
                    start = search_from
                end = start + len(token_text)
                search_from = end
            start = int(start)
            end = int(end)
            spans_by_id[int(word.id)] = (start, end)
            tokens.append({
                "token_id": f"tok:{sentence_index}:{word.id}",
                "text": token_text,
                "lemma": getattr(word, "lemma", None),
                "upos": getattr(word, "upos", None),
                "xpos": getattr(word, "xpos", None),
                "morphology": getattr(word, "feats", None),
                "dependency_relation": getattr(word, "deprel", None),
                "head_token_index": int(word.head) if isinstance(word.head, int) and word.head > 0 else None,
                "start_char": start,
                "end_char": end,
                "producer": "STANZA",
                "producer_revision": "stanza-pos-depparse-v1",
                "model_revision": model_revision,
                "canonical_authority": False,
            })

        for predicate in words:
            if getattr(predicate, "upos", None) not in {"VERB", "AUX"}:
                continue
            participants: list[Json] = []
            for child in child_by_head.get(int(predicate.id), []):
                dep = str(getattr(child, "deprel", ""))
                if not (dep.startswith("nsubj") or dep in {"obj", "iobj"} or dep.startswith("obl")):
                    continue
                role = "subject" if dep.startswith("nsubj") else ("object" if dep in {"obj", "iobj"} else dep)
                participant_span = spans_by_id.get(int(child.id))
                participants.append({
                    "role": role,
                    "text": str(child.text),
                    "normalized_text": str(getattr(child, "lemma", None) or child.text).lower(),
                    "ontology_class": "CONCEPT",
                    "start_char": participant_span[0] if participant_span is not None else None,
                    "end_char": participant_span[1] if participant_span is not None else None,
                })
            if len(participants) >= 2:
                predicate_span = spans_by_id.get(int(predicate.id))
                participant_spans = [
                    spans_by_id[int(child.id)]
                    for child in child_by_head.get(int(predicate.id), [])
                    if int(child.id) in spans_by_id
                    and (str(getattr(child, "deprel", "")).startswith("nsubj")
                         or str(getattr(child, "deprel", "")) in {"obj", "iobj"}
                         or str(getattr(child, "deprel", "")).startswith("obl"))
                ]
                evidence_spans = [*participant_spans]
                if predicate_span is not None:
                    evidence_spans.append(predicate_span)
                evidence_start = min((span[0] for span in evidence_spans), default=None)
                evidence_end = max((span[1] for span in evidence_spans), default=None)
                tuples.append({
                    "schema": "atlas.external-doc-ontology-tuple.v1",
                    "tuple_id": f"tuple:{sentence_index}:{predicate.id}",
                    "predicate": str(predicate.text),
                    "predicate_lemma": getattr(predicate, "lemma", None),
                    "subject_candidates": [
                        dict(participant) for participant in participants
                        if participant.get("role") == "subject"
                    ],
                    "object_candidates": [
                        dict(participant) for participant in participants
                        if participant.get("role") == "object"
                    ],
                    "predicate_span_chars": list(predicate_span) if predicate_span is not None else None,
                    "evidence_span_chars": [evidence_start, evidence_end]
                    if evidence_start is not None and evidence_end is not None and evidence_end > evidence_start
                    else None,
                    "participants": participants,
                    "degree": len(participants),
                    "extraction_method": "STANZA_DEPENDENCY",
                    "producer_revision": "stanza-pos-depparse-v1",
                    "extractor_version": "stanza-pos-depparse-v1",
                    "model_revision": model_revision,
                    "evidence_span_refs": [f"sentence:{sentence_index}"],
                    "confidence": 1.0,
                    "status": "PROPOSED",
                    "canonical_authority": False,
                })
    return tuple(tokens), tuple(tuples)


def _heading_sections(text: str) -> list[tuple[tuple[str, ...], int, int, str]]:
    lines = text.splitlines(keepends=True)
    heading_stack: list[str] = []
    sections: list[tuple[tuple[str, ...], int, int, str]] = []
    offset = 0
    section_start = 0
    section_heading: tuple[str, ...] = tuple()
    buffer: list[str] = []
    # DOC-04/DOC-05 interaction fix: extract_structured_text() now emits real
    # fenced code blocks into this same text, and a Python/shell/YAML "# comment"
    # line at column 0 inside one matches the heading regex below just as well as
    # a real heading -- without this guard, a code comment silently splits (and
    # corrupts the heading_stack of) what should be one contiguous code fence.
    in_fence = False
    for line in lines:
        stripped = line.rstrip("\n")
        if stripped.lstrip().startswith("```"):
            in_fence = not in_fence
            buffer.append(line)
            offset += len(line)
            continue
        match = None if in_fence else re.match(r"^(#{1,6})\s+(.+?)\s*$", stripped)
        if match:
            if buffer:
                raw_body = "".join(buffer)
                leading_trim = len(raw_body) - len(raw_body.lstrip())
                body = raw_body.strip()
                if body:
                    sections.append((section_heading, section_start + leading_trim, offset, body))
            level = len(match.group(1))
            heading_stack = heading_stack[: level - 1] + [match.group(2).strip()]
            section_heading = tuple(heading_stack)
            section_start = offset + len(line)
            buffer = []
        else:
            buffer.append(line)
        offset += len(line)
    if buffer:
        raw_body = "".join(buffer)
        leading_trim = len(raw_body) - len(raw_body.lstrip())
        body = raw_body.strip()
        if body:
            sections.append((section_heading, section_start + leading_trim, len(text), body))
    return sections or [(tuple(), 0, len(text), text)]


def chunk_document(
    *,
    source_id: str,
    source_revision: str,
    source_url: str,
    title: str,
    text: str,
    maximum_chars: int = 3000,
    overlap_chars: int = 300,
    nlp: Callable[[str], tuple[tuple[Json, ...], tuple[Json, ...]]] | None = None,
    doc_coordinate: Any = None,
    chunk_identity_version: str = "V1",
    text_is_normalized: bool = False,
) -> tuple[ChunkRecord, ...]:
    if maximum_chars <= 0 or overlap_chars < 0 or overlap_chars >= maximum_chars:
        raise ValueError("INVALID_CHUNK_WINDOW")
    if chunk_identity_version not in {"V1", "V2"}:
        raise ValueError("UNSUPPORTED_DOC_CHUNK_IDENTITY_VERSION")
    if chunk_identity_version == "V2" and (
        doc_coordinate is None
        or not getattr(doc_coordinate, "provider", None)
        or not getattr(doc_coordinate, "product", None)
        or not getattr(doc_coordinate, "product_version", None)
    ):
        raise ValueError("DOC_CHUNK_IDENTITY_V2_REQUIRES_VERSIONED_COORDINATE")
    from atlas_doc_coordinate import (  # local: keeps this module importable without pydantic
        chunk_evidence_revision,
        external_doc_chunk_id_v2,
    )

    # Versioned snapshot readers may already hold the exact normalized artifact
    # addressed by the coordinate. Never normalize those bytes a second time.
    normalized = text if text_is_normalized else _normalize_ws(text)
    document_checksum = _sha(normalized)
    if doc_coordinate is not None and doc_coordinate.content_hash != document_checksum:
        # The byte spans below address `normalized`; a page coordinate hashed over different text would mis-bind them.
        raise ValueError("DOC_COORDINATE_CONTENT_HASH_MISMATCH")
    domain = classify_domain(title, normalized)
    chunks: list[ChunkRecord] = []
    ordinal = 0
    for heading_path, section_start, _section_end, body in _heading_sections(normalized):
        cursor = 0
        while cursor < len(body):
            end = min(len(body), cursor + maximum_chars)
            if end < len(body):
                boundary = body.rfind("\n", cursor, end)
                if boundary <= cursor:
                    boundary = body.rfind(". ", cursor, end)
                    if boundary > cursor:
                        boundary += 1
                if boundary > cursor + maximum_chars // 3:
                    end = boundary
            raw_slice = body[cursor:end]
            chunk_text = raw_slice.strip()
            if chunk_text:
                lexical, tuples = nlp(chunk_text) if nlp else (tuple(), tuple())
                # Bug fix (found live, adversarial fixture reproduced it): the
                # old `absolute_start = section_start + cursor` pointed at the
                # PRE-strip cursor, so whenever raw_slice had leading
                # whitespace (common -- the overlap-window cursor frequently
                # lands mid-whitespace), start_char pointed one or more
                # characters before chunk_text's real position, and
                # normalized[start_char:end_char] != chunk_text. Account for
                # .strip()'s leading trim explicitly instead of assuming cursor
                # already points at chunk_text's first real character.
                leading_trim = len(raw_slice) - len(raw_slice.lstrip())
                absolute_start = max(0, section_start + cursor + leading_trim)
                absolute_end = absolute_start + len(chunk_text)
                # DOC-05 byte-safe span (authoritative): UTF-8 byte offsets of
                # the same span, derived from prefix byte-lengths -- exact by
                # construction, since UTF-8 encoding is prefix-consistent
                # (encoding a string prefix always yields a byte prefix, and
                # codepoint boundaries always land on byte boundaries).
                start_byte = len(normalized[:absolute_start].encode("utf-8"))
                end_byte = start_byte + len(chunk_text.encode("utf-8"))
                # The PAGE coordinate is carried unchanged into every child chunk (heading/section stays chunk
                # metadata in heading_path); the chunk's own identity is its span + bytes under that page revision.
                chunk_evidence = None
                if doc_coordinate is not None:
                    chunk_evidence = chunk_evidence_revision(
                        page_evidence_revision=doc_coordinate.evidence_revision, ordinal=ordinal,
                        start_byte=start_byte, end_byte=end_byte, chunk_checksum=_sha(chunk_text),
                    )
                if chunk_identity_version == "V2":
                    # V2 prevents identical text at two explicitly versioned page coordinates from
                    # colliding with the global chunk_id unique constraint. V1 remains byte-for-byte stable.
                    chunk_id = external_doc_chunk_id_v2(
                        source_id=source_id,
                        chunk_evidence_revision=chunk_evidence,
                    )
                else:
                    chunk_id = f"doc:{source_id}:{document_checksum[:16]}:{ordinal}"
                # Bind extractor-local character offsets to this exact chunk and
                # its page byte coordinates. These remain proposals: lexical NLP
                # cannot supply canonical ontology IDs or graph admission.
                evidence_tuples: list[Json] = []
                for tuple_value in tuples:
                    relation = dict(tuple_value)
                    relation["tuple_id"] = f"{chunk_id}:{relation.get('tuple_id', 'tuple:unknown')}"
                    char_span = relation.get("evidence_span_chars")
                    if (
                        isinstance(char_span, list) and len(char_span) == 2
                        and isinstance(char_span[0], int) and isinstance(char_span[1], int)
                        and 0 <= char_span[0] < char_span[1] <= len(chunk_text)
                    ):
                        local_start, local_end = char_span
                        evidence_text = chunk_text[local_start:local_end]
                        evidence_start_byte = start_byte + len(chunk_text[:local_start].encode("utf-8"))
                        evidence_end_byte = evidence_start_byte + len(evidence_text.encode("utf-8"))
                        relation["evidence_binding"] = {
                            "source_ref": source_id,
                            "source_url": source_url,
                            "source_revision": source_revision,
                            "document_checksum": document_checksum,
                            "chunk_id": chunk_id,
                            "chunk_evidence_revision": chunk_evidence,
                            "coordinate_space": "NORMALIZED_DOCUMENT_UTF8_BYTES",
                            "start_byte": evidence_start_byte,
                            "end_byte": evidence_end_byte,
                            "evidence_text": evidence_text,
                            "evidence_checksum": _sha(evidence_text),
                            "producer_revision": relation.get("producer_revision"),
                            "model_revision": relation.get("model_revision"),
                            "ontology_ids": [],
                            "admission_state": "PROPOSAL_ONLY",
                            "canonical_authority": False,
                        }
                    else:
                        relation["evidence_binding"] = None
                        relation["admission_state"] = "UNBOUND_EVIDENCE"
                        relation["canonical_authority"] = False
                    evidence_tuples.append(relation)
                code_blocks, api_signatures = extract_code_blocks_and_signatures(chunk_text)
                chunks.append(ChunkRecord(
                    chunk_id=chunk_id,
                    source_id=source_id,
                    source_revision=source_revision,
                    source_url=source_url,
                    document_checksum=document_checksum,
                    ordinal=ordinal,
                    heading_path=heading_path,
                    start_char=absolute_start,
                    end_char=absolute_end,
                    text=chunk_text,
                    domain_class=domain,
                    ontology_classes=classify_ontology(chunk_text),
                    lexical_tokens=lexical,
                    ontology_tuples=tuple(evidence_tuples),
                    doc_coordinate=doc_coordinate,
                    code_blocks=code_blocks,
                    api_signatures=api_signatures,
                    start_byte=start_byte,
                    end_byte=end_byte,
                    chunk_evidence_revision=chunk_evidence,
                ))
                ordinal += 1
            if end >= len(body):
                break
            cursor = max(cursor + 1, end - overlap_chars)
    return tuple(chunks)


def embed_llama_server_768(
    texts: Sequence[str],
    *,
    base_url: str = "http://127.0.0.1:8081",
    model: str = "embeddinggemma-300m-f16.gguf",
    timeout_seconds: int = 60,
    max_chars_per_request: int = 1500,
) -> np.ndarray:
    """Embed through llama-server and fail closed on missing/wrong dimensions.

    The repo has recorded a prior physical-batch boundary on port 8081, so this
    caller deliberately keeps requests bounded and never substitutes zero vectors.
    """
    np = _require_numpy()
    vectors: list[np.ndarray] = []
    for text in texts:
        bounded = text[:max_chars_per_request]
        body = json.dumps({"model": model, "input": bounded}).encode("utf-8")
        request = Request(
            f"{base_url.rstrip('/')}/v1/embeddings",
            data=body,
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        with urlopen(request, timeout=timeout_seconds) as response:  # noqa: S310 - local configured endpoint
            payload = json.loads(response.read())
        data = payload.get("data") or []
        if not data or "embedding" not in data[0]:
            raise RuntimeError("EMBEDDING_RESPONSE_MISSING_VECTOR")
        vector = np.asarray(data[0]["embedding"], dtype=np.float32)
        if vector.shape != (768,) or not np.isfinite(vector).all():
            raise RuntimeError(f"EMBEDDING_VECTOR_INVALID:{vector.shape}")
        vectors.append(vector)
    return np.ascontiguousarray(np.stack(vectors), dtype=np.float32)


def low_rank_sample_query_features(matrix: np.ndarray, *, rank: int = 64) -> tuple[np.ndarray, Json]:
    """Compute deterministic SVD low-rank row masses for Tang-inspired nomination.

    This is not Tang's full recommendation algorithm. It implements the reusable
    l2 sample/query idea over a bounded low-rank approximation. The returned
    probabilities nominate candidates only and carry no canonical authority.
    """
    np = _require_numpy()
    source = np.asarray(matrix, dtype=np.float32)
    if source.ndim != 2 or source.shape[0] == 0 or source.shape[1] == 0:
        raise ValueError("matrix must be non-empty rank-2")
    if not np.isfinite(source).all():
        raise ValueError("matrix contains non-finite values")
    k = min(int(rank), source.shape[0], source.shape[1])
    if k <= 0:
        raise ValueError("rank must be positive")
    u, s, vt = np.linalg.svd(source.astype(np.float64), full_matrices=False)
    approx = (u[:, :k] * s[:k]) @ vt[:k, :]
    row_mass = np.sum(approx * approx, axis=1, dtype=np.float64)
    total = float(row_mass.sum())
    probabilities = np.full(source.shape[0], 1.0 / source.shape[0], dtype=np.float64) if total <= 0 else row_mass / total
    receipt = {
        "schema": "atlas.low-rank-sample-query-receipt.v1",
        "rows": int(source.shape[0]),
        "dimensions": int(source.shape[1]),
        "rank": k,
        "singular_values_checksum": _sha(np.ascontiguousarray(s[:k]).tobytes()),
        "probabilities_checksum": _sha(np.ascontiguousarray(probabilities).tobytes()),
        "frobenius_residual": float(np.linalg.norm(source.astype(np.float64) - approx)),
        "canonical_authority": False,
    }
    return probabilities.astype(np.float32), receipt


def deterministic_pagerank(
    node_ids: Sequence[str],
    edges: Sequence[tuple[str, str]],
    *,
    alpha: float = 0.85,
    max_iter: int = 100,
    tolerance: float = 1e-9,
) -> tuple[dict[str, float], Json]:
    """Small deterministic CPU PageRank oracle for documentation-link graphs."""
    if not node_ids:
        return {}, {"schema": "atlas.external-doc-pagerank-receipt.v1", "rows": 0, "canonical_authority": False}
    np = _require_numpy()
    if not (0.0 < alpha < 1.0):
        raise ValueError("alpha must be between 0 and 1")
    ordered = list(dict.fromkeys(node_ids))
    index = {node: i for i, node in enumerate(ordered)}
    n = len(ordered)
    outgoing: list[list[int]] = [[] for _ in range(n)]
    for source, target in sorted(edges):
        if source in index and target in index:
            outgoing[index[source]].append(index[target])
    score = np.full(n, 1.0 / n, dtype=np.float64)
    teleport = (1.0 - alpha) / n
    iterations = 0
    for iteration in range(max_iter):
        nxt = np.full(n, teleport, dtype=np.float64)
        dangling = 0.0
        for src, targets in enumerate(outgoing):
            if targets:
                share = alpha * score[src] / len(targets)
                for target in targets:
                    nxt[target] += share
            else:
                dangling += score[src]
        nxt += alpha * dangling / n
        iterations = iteration + 1
        if float(np.abs(nxt - score).sum()) <= tolerance:
            score = nxt
            break
        score = nxt
    result = {node: float(score[i]) for i, node in enumerate(ordered)}
    receipt = {
        "schema": "atlas.external-doc-pagerank-receipt.v1",
        "rows": n,
        "edges": len(edges),
        "alpha": alpha,
        "iterations": iterations,
        "score_checksum": _sha(_stable_json(result)),
        "canonical_authority": False,
    }
    return result, receipt


def qdrant_points(
    chunks: Sequence[ChunkRecord],
    embeddings: np.ndarray,
    *,
    feature_rows: Mapping[str, Mapping[str, Any]] | None = None,
    producer_revision: str,
) -> list[Json]:
    np = _require_numpy()
    source = np.asarray(embeddings, dtype=np.float32)
    if source.shape != (len(chunks), 768):
        raise ValueError(f"QDRANT_EMBEDDING_SHAPE_MISMATCH:{source.shape}")
    if not np.isfinite(source).all() or np.any(np.linalg.norm(source, axis=1) == 0):
        raise ValueError("QDRANT_EMBEDDINGS_MUST_BE_FINITE_NONZERO")
    features = feature_rows or {}
    points: list[Json] = []
    for ordinal, chunk in enumerate(chunks):
        extra = dict(features.get(chunk.chunk_id, {}))
        point_id = _sha(chunk.chunk_id)[:32]
        points.append({
            "id": point_id,
            "vector": source[ordinal].tolist(),
            "payload": {
                **chunk.to_dict(),
                **extra,
                "producer_revision": producer_revision,
                "semantic_dimension": 768,
                "semantic_lane": "external_docs",
                "canonical_authority": False,
            },
        })
    return points


def build_context_payload(
    ranked_chunk_ids: Sequence[str],
    chunks_by_id: Mapping[str, ChunkRecord],
    *,
    maximum_hops: int,
    maximum_chunks: int,
) -> Json:
    selected: list[Json] = []
    for chunk_id in ranked_chunk_ids[:maximum_chunks]:
        chunk = chunks_by_id.get(chunk_id)
        if chunk is None:
            continue
        selected.append({
            "chunk_id": chunk.chunk_id,
            "source_revision": chunk.source_revision,
            "source_url": chunk.source_url,
            "heading_path": list(chunk.heading_path),
            "text": chunk.text,
            "ontology_tuples": list(chunk.ontology_tuples),
        })
    return {
        "schema": "atlas.external-doc-context-payload.v1",
        "maximum_hops": maximum_hops,
        "chunks": selected,
        "payload_checksum": _sha(_stable_json(selected)),
        "canonical_authority": False,
    }
