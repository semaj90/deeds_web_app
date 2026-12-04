"""BeautifulSoup + Pydantic extractor turning `.okf/docs/dspy/*.html` into PROPOSED HyperGraphRAG packets.

Emits bounded packets matching:
`[summary, citations, keywords, domain_taxonomy, potential_unknowns, candidates]`
with deterministic BoW term-frequency dicts (`dict[str, int]`) and SHA-256
source hashes. Strictly `PROPOSED` (`canonicalAuthority: False`,
`writesPerformed: False`, `hiddenStatePersisted: False`).
"""
from __future__ import annotations

import hashlib
import re
from collections import Counter
from html.parser import HTMLParser
from pathlib import Path
from typing import Any

from bs4 import BeautifulSoup
from pydantic import BaseModel, Field
try:
    from .okf_source_identity_v1 import workspace_source_ref_v1
except ImportError:  # script-style imports used by the existing sidecar
    from okf_source_identity_v1 import workspace_source_ref_v1

TOKEN_RE = re.compile(r"[a-z0-9_./:-]{3,}", re.IGNORECASE)
STOPWORDS = frozenset(
    {
        "the",
        "and",
        "for",
        "with",
        "that",
        "this",
        "from",
        "are",
        "was",
        "were",
        "have",
        "has",
        "had",
        "not",
        "but",
        "can",
        "use",
        "using",
        "into",
        "your",
        "you",
    }
)
EXTRACTOR_REVISION = "atlas.okf-html-byte-span-extractor.v2"


class _ExactTextSpanHTMLParser(HTMLParser):
    """Collect bounded raw text-node spans and verify each against original UTF-8 bytes."""

    def __init__(self, text: str, raw_bytes: bytes, *, source_ref: str, source_sha256: str) -> None:
        super().__init__(convert_charrefs=False)
        self.text = text
        self.raw_bytes = raw_bytes
        self.source_ref = source_ref
        self.source_sha256 = source_sha256
        self.line_char_starts = [0]
        self.line_byte_starts = [0]
        byte_offset = 0
        for char_offset, char in enumerate(text):
            byte_offset += len(char.encode("utf-8"))
            if char == "\n":
                self.line_char_starts.append(char_offset + 1)
                self.line_byte_starts.append(byte_offset)
        self.ignored_depth = 0
        self.spans: list[dict[str, Any]] = []
        self.unbound_text_nodes = 0
        self.unbound_reasons: Counter[str] = Counter()

    def _unbound(self, reason: str) -> None:
        self.unbound_text_nodes += 1
        self.unbound_reasons[reason] += 1

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag.lower() in {"script", "style", "nav"}:
            self.ignored_depth += 1

    def handle_endtag(self, tag: str) -> None:
        if tag.lower() in {"script", "style", "nav"} and self.ignored_depth:
            self.ignored_depth -= 1

    def handle_data(self, data: str) -> None:
        if self.ignored_depth or not data.strip():
            return
        line, column = self.getpos()
        if line < 1 or line > len(self.line_char_starts):
            self._unbound("PARSER_POSITION_INVALID")
            return
        char_start = self.line_char_starts[line - 1] + column
        byte_start = self.line_byte_starts[line - 1] + len(self.text[self.line_char_starts[line - 1]:char_start].encode("utf-8"))
        cursor = 0
        segment_byte_start = byte_start
        while cursor < len(data):
            if len(self.spans) >= 10000:
                self._unbound("SPAN_COUNT_LIMIT")
                return
            end = cursor
            byte_count = 0
            while end < len(data):
                next_size = len(data[end].encode("utf-8"))
                if byte_count and byte_count + next_size > 4096:
                    break
                byte_count += next_size
                end += 1
            segment = data[cursor:end]
            encoded = segment.encode("utf-8")
            byte_end = segment_byte_start + len(encoded)
            if self.raw_bytes[segment_byte_start:byte_end] != encoded:
                self._unbound("RAW_SOURCE_BYTES_MISMATCH")
                return
            if segment.strip():
                self.spans.append({
                    "spanId": "sha256:" + hashlib.sha256(
                        f"{self.source_ref}\0{self.source_sha256}\0{segment_byte_start}\0{byte_end}".encode("utf-8")
                    ).hexdigest(),
                    "sourceRef": self.source_ref,
                    "sourceRevision": self.source_sha256,
                    "startByte": segment_byte_start,
                    "endByte": byte_end,
                    "byteLength": len(encoded),
                    "spanSha256": "sha256:" + hashlib.sha256(encoded).hexdigest(),
                    "text": segment,
                    "status": "VERIFIED_SOURCE_BYTES",
                })
            segment_byte_start = byte_end
            cursor = end


class HyperGraphRagPacketProposalV1(BaseModel):
    schema_version: str = "atlas.okf-hypergraphrag-proposal.v2"
    canonicalAuthority: bool = False
    writesPerformed: bool = False
    hiddenStatePersisted: bool = False
    status: str = "PROPOSED"
    sourceRef: str
    sourceSha256: str
    sourceByteLength: int
    extractorRevision: str = EXTRACTOR_REVISION
    title: str
    summary: str
    citations: list[str] = Field(default_factory=list)
    citationSemantics: str = "EXTERNAL_LINK_TARGETS_ONLY_NOT_SOURCE_SPAN_VERIFICATION"
    summaryEvidenceSpanIds: list[str] = Field(default_factory=list)
    keywords: list[str] = Field(default_factory=list)
    bowTermFreq: dict[str, int] = Field(default_factory=dict)
    domain_taxonomy: list[str] = Field(default_factory=list)
    potential_unknowns: list[str] = Field(default_factory=list)
    candidates: list[dict[str, Any]] = Field(default_factory=list)
    evidenceSpans: list[dict[str, Any]] = Field(default_factory=list)
    unboundTextNodeCount: int = 0
    unboundTextNodeReasons: dict[str, int] = Field(default_factory=dict)
    evidenceCoverage: str = "PARTIAL_SOURCE_BYTE_VERIFIED"


def _infer_domain_taxonomy_v1(text_lower: str) -> list[str]:
    domains: list[str] = []
    if any(k in text_lower for k in ("gepa", "dspy", "optimize", "teleprompt", "metric")):
        domains.append("dspy_gepa")
    if any(k in text_lower for k in ("retrieve", "rag", "pgvector", "embed", "rerank")):
        domains.append("retrieval_rag")
    if any(k in text_lower for k in ("signature", "predict", "chainofthought", "module")):
        domains.append("program_synthesis")
    return domains or ["general_docs"]


def extract_okf_html_packet_v1(html_path: str | Path, *, repo_root: Path | None = None) -> HyperGraphRagPacketProposalV1:
    """Parse one `.okf` HTML file via BeautifulSoup into a Pydantic HyperGraphRAG proposal."""
    path = Path(html_path)
    rel = str(path.relative_to(repo_root) if repo_root else path).replace("\\", "/")
    source_ref = rel
    if repo_root is not None:
        okf_root = Path(repo_root) / ".okf"
        if okf_root.is_dir():
            try:
                source_ref = workspace_source_ref_v1(path, source_root=okf_root)
            except ValueError:
                try:
                    path.absolute().relative_to(okf_root.absolute())
                except ValueError:
                    # HTML outside the root .okf corpus retains its repository-relative locator.
                    pass
                else:
                    raise
    raw_bytes = path.read_bytes()
    sha256 = "sha256:" + hashlib.sha256(raw_bytes).hexdigest()

    text = raw_bytes.decode("utf-8", errors="strict")
    span_parser = _ExactTextSpanHTMLParser(text, raw_bytes, source_ref=source_ref, source_sha256=sha256)
    span_parser.feed(text)
    span_parser.close()
    soup = BeautifulSoup(text, "html.parser")
    for tag in soup(["script", "style", "nav"]):
        tag.decompose()

    title = (soup.title.string.strip() if soup.title and soup.title.string else path.stem)[:200]
    paragraphs = [p.get_text(" ", strip=True) for p in soup.find_all(["p", "h1", "h2", "li"])]
    clean_text = " ".join(p for p in paragraphs if p)
    summary_parts: list[str] = []
    summary_span_ids: list[str] = []
    summary_length = 0
    for span in span_parser.spans:
        if summary_length >= 400:
            break
        excerpt = str(span["text"]).strip()
        if not excerpt:
            continue
        separator_length = 1 if summary_parts else 0
        remaining = 400 - summary_length - separator_length
        if remaining <= 0:
            break
        excerpt = excerpt[:remaining]
        summary_parts.append(excerpt)
        summary_span_ids.append(str(span["spanId"]))
        summary_length += separator_length + len(excerpt)
    summary = " ".join(summary_parts) if summary_parts else title
    evidence_tokens = [
        (span, {token.lower() for token in TOKEN_RE.findall(str(span["text"]))})
        for span in span_parser.spans
    ]

    citations = []
    for a in soup.find_all("a", href=True):
        href = str(a["href"]).strip()
        if href and not href.startswith("#") and href not in citations:
            citations.append(href)
        if len(citations) >= 15:
            break

    tokens = [
        t.lower()
        for t in TOKEN_RE.findall(clean_text)
        if t.lower() not in STOPWORDS and not t.isdigit()
    ]
    counts = Counter(tokens)
    top_bow = dict(counts.most_common(20))
    keywords = list(top_bow.keys())

    unknowns: list[str] = []
    if not citations:
        unknowns.append("NO_EXTERNAL_CITATIONS_EXTRACTED")
    if len(clean_text) < 80:
        unknowns.append("SHORT_BODY_NEEDS_REVIEW")

    candidates = [
        {
            "subject": title,
            "predicate": "MENTIONS_KEYWORD",
            "object": kw,
            "count": freq,
            "sourceEvidenceSpanIds": [span["spanId"] for span, tokens in evidence_tokens if kw.lower() in tokens],
            "status": "PROPOSED" if any(kw.lower() in tokens for _, tokens in evidence_tokens) else "REVIEW_REQUIRED",
        }
        for kw, freq in list(top_bow.items())[:5]
    ]
    if span_parser.unbound_text_nodes:
        unknowns.append("SOME_HTML_TEXT_NODES_LACK_EXACT_BYTE_SPANS")
    if not span_parser.spans:
        unknowns.append("NO_EXACT_HTML_TEXT_SPANS_VERIFIED")
    if not summary_span_ids:
        unknowns.append("SUMMARY_TITLE_FALLBACK_NOT_SPAN_BOUND")

    return HyperGraphRagPacketProposalV1(
        sourceRef=source_ref,
        sourceSha256=sha256,
        sourceByteLength=len(raw_bytes),
        evidenceSpans=span_parser.spans,
        unboundTextNodeCount=span_parser.unbound_text_nodes,
        unboundTextNodeReasons=dict(span_parser.unbound_reasons),
        evidenceCoverage="SOURCE_BYTE_VERIFIED" if span_parser.spans and not span_parser.unbound_text_nodes else "PARTIAL_SOURCE_BYTE_VERIFIED",
        title=title,
        summary=summary,
        citations=citations,
        citationSemantics="EXTERNAL_LINK_TARGETS_ONLY_NOT_SOURCE_SPAN_VERIFICATION",
        summaryEvidenceSpanIds=summary_span_ids,
        keywords=keywords,
        bowTermFreq=top_bow,
        domain_taxonomy=_infer_domain_taxonomy_v1(clean_text.lower()),
        potential_unknowns=unknowns,
        candidates=candidates,
    )


def extract_okf_html_batch_v1(
    docs_dir: str | Path = ".okf",
    *,
    limit: int = 400,
    repo_root: Path | None = None,
) -> dict[str, Any]:
    """Extract a bounded `.okf` HTML corpus batch into source-bound proposals."""
    if type(limit) is not int or limit < 1 or limit > 10000:
        raise ValueError("OKF_HTML_BATCH_LIMIT_INVALID")
    root = Path(docs_dir)
    files = sorted(root.rglob("*.html"))[:limit]
    packets = [extract_okf_html_packet_v1(f, repo_root=repo_root).model_dump() for f in files]
    return {
        "schema": "atlas.okf-hypergraphrag-batch.v2",
        "canonicalAuthority": False,
        "writesPerformed": False,
        "hiddenStatePersisted": False,
        "docsDir": str(docs_dir),
        "processedCount": len(packets),
        "packets": packets,
    }
