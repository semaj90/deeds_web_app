"""Resolve citation deterministically and independently verify the recorded ACE attempt."""
import base64
import hashlib
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[2]
BASE = ROOT / ".tmp/review/wave48-postgresql-pdf-v4"
OUTPUT = Path(sys.argv[1]) if len(sys.argv) > 1 else BASE / "ace-verified-proposal-v1.json"
if OUTPUT.parent.resolve() != BASE.resolve() or not OUTPUT.name.startswith("ace-verified-proposal-v") or OUTPUT.suffix != ".json":
    raise ValueError("SCRATCH_OUTPUT_REQUIRED")

def sha(b):
    return hashlib.sha256(b).hexdigest()

def main():
    raw = (BASE / "ace-proposal-v3.json").read_bytes()
    report = json.loads(raw)
    packet, proposal = report["packet"], report["proposal"]
    receipt = json.loads((BASE / "receipt.json").read_bytes())
    pages = json.loads((BASE / "page-readback.json").read_bytes())
    pdf = ROOT / "docs/.okf/dev/raw/postgresql-pgvector/postgresql_18_A4.pdf"
    if sha(pdf.read_bytes()) != receipt["sourceSha256"]:
        raise ValueError("PDF_CHANGED")
    refs = {}
    for e in packet["evidence"]:
        page = base64.b64decode(pages[str(e["page"])])
        span = page[e["startByte"]:e["endByte"]]
        if span != e["text"].encode() or sha(span) != e["sha256"]:
            raise ValueError("EVIDENCE_SPAN")
        refs[e["ref"]] = e
    ref = proposal.get("evidenceRef")
    if ref not in refs or report["finishReason"] != "stop" or not proposal.get("recommendation", "").strip():
        raise ValueError("PROPOSAL_UNQUALIFIED")
    exact_quote = proposal.get("exactQuote")
    if not isinstance(exact_quote, str) or not exact_quote.strip():
        raise ValueError("MODEL_QUOTE_MISSING")
    normalize = lambda value: " ".join(value.split())
    exact_quote_match_refs = [key for key, evidence in refs.items() if exact_quote in evidence["text"]]
    normalized_quote_match_refs = [
        key for key, evidence in refs.items()
        if normalize(exact_quote) in normalize(evidence["text"])
    ]
    if not normalized_quote_match_refs:
        raise ValueError("MODEL_QUOTE_NOT_SOURCE_GROUNDED")
    # Citation is selected from source bytes, never copied from model-generated quotation.
    e = refs[ref]
    quote = e["text"][:240]
    result = {"schema": "atlas.wave48.postgres-pdf-ace-verified.v1", "attemptSha256": sha(raw),
        "modelQuoteExactTextMatch": bool(exact_quote_match_refs),
        "modelQuoteWhitespaceNormalizedMatch": True,
        "modelQuoteEvidenceRefs": exact_quote_match_refs or normalized_quote_match_refs,
        "recommendationEvidenceRef": ref,
        "recommendation": proposal["recommendation"], "evidenceRef": ref, "verifiedSourceExcerpt": quote,
        "citationMethod": "DETERMINISTIC_SOURCE_READBACK", "chatTemplateTokens": report["chatTemplateTokens"],
        "reportedPromptTokens": report["reportedPromptTokens"], "modelAlias": report["modelAlias"],
        "semanticRecommendationReviewed": False, "canonicalAuthority": False, "productionAdmission": False}
    if result["chatTemplateTokens"] > 4096 or result["reportedPromptTokens"] != result["chatTemplateTokens"]:
        raise ValueError("TOKEN_BUDGET_OR_TEMPLATE_MISMATCH")
    with OUTPUT.open("x", encoding="utf8") as out:
        json.dump(result, out, indent=2)
    print(json.dumps({"citationVerified": True,
                      "modelQuoteExactTextMatch": result["modelQuoteExactTextMatch"],
                      "modelQuoteWhitespaceNormalizedMatch": result["modelQuoteWhitespaceNormalizedMatch"],
                      "modelQuoteEvidenceRefs": result["modelQuoteEvidenceRefs"],
                      "tokens": result["chatTemplateTokens"]}))

if __name__ == "__main__":
    main()
