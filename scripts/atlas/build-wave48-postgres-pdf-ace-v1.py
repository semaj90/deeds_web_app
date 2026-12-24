"""Build and verify one bounded, proposal-only PDF evidence recommendation."""
import hashlib
import json
from pathlib import Path
import re
import requests
import sys

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "python"))
from python.atlas_graph_runtime.api_document_fact_v1 import verify_source_span

BASE = ROOT / ".tmp/review/wave48-postgresql-pdf-v4"
URL = "http://127.0.0.1:8090"

def sha(b):
    return hashlib.sha256(b).hexdigest()

def post(path, body):
    res = requests.post(URL + path, json=body, timeout=120)
    res.raise_for_status()
    return res.json()

def main():
    receipt = json.loads((BASE / "receipt.json").read_bytes())
    chunks = [json.loads(s) for s in (BASE / "chunks.ndjson").read_bytes().splitlines()]
    pages = json.loads((BASE / "page-readback.json").read_bytes())
    import base64
    query = receipt["evaluations"][1]
    selected = []
    for hit in query["top"]:
        c = chunks[hit["ordinal"]]
        page = base64.b64decode(pages[str(c["page"])])
        if not verify_source_span(page, c["startByte"], c["endByte"], c["text"]) or sha(c["text"].encode()) != c["sha256"]:
            raise ValueError("SOURCE_SPAN_MISMATCH")
        if len(selected) < 3 and c["page"] not in {e["page"] for e in selected}:
            selected.append({"ref": f"pdf:{receipt['sourceSha256']}:p{c['page']}:{c['startByte']}-{c['endByte']}",
                "page": c["page"], "startByte": c["startByte"], "endByte": c["endByte"],
                "sha256": c["sha256"], "text": c["text"]})
    obo = (ROOT / ".okf/ontologies/atlas-domain-and-language-terms-v1.obo").read_text(encoding="utf8")
    if not re.search(r"id: ATLASDOM:database\.postgresql\s+name: PostgreSQL", obo):
        raise ValueError("OBO_BINDING")
    packet = {"schema": "atlas.wave48.postgres-pdf-ace-proposal.v1", "query": query["query"],
        "sourceRevision": "sha256:" + receipt["sourceSha256"], "domainConcept": "ATLASDOM:database.postgresql",
        "ontologyRevision": "sha256:" + sha(obo.encode()), "evidence": selected,
        "authority": "PROPOSAL_ONLY", "workspaceRevision": None, "canonicalAuthority": False}
    messages = [
        {"role": "system", "content": "Return JSON only with recommendation (one to three sentences), evidenceRef, and exactQuote. Use only supplied evidence. Quote an exact substring. Do not claim changes were made."},
        {"role": "user", "content": json.dumps(packet, ensure_ascii=False)}]
    props = requests.get(URL + "/props", timeout=10).json()
    model = props["model_alias"]
    # Count the actual chat template rendered by llama-server before inference.
    rendered = post("/apply-template", {"messages": messages, "add_generation_prompt": True})["prompt"]
    tokens = post("/tokenize", {"content": rendered, "add_special": True, "parse_special": True})["tokens"]
    if len(tokens) > 4096:
        raise ValueError("ACE_TOKEN_BUDGET")
    schema = {"type": "object", "properties": {k: {"type": "string"} for k in
              ("recommendation", "evidenceRef", "exactQuote")},
              "required": ["recommendation", "evidenceRef", "exactQuote"], "additionalProperties": False}
    schema["properties"]["evidenceRef"]["enum"] = [e["ref"] for e in selected]
    # Select verbatim excerpts deterministically; model quotation otherwise alters PDF whitespace.
    quotes = [e["text"][:min(240, len(e["text"]))] for e in selected]
    schema["properties"]["exactQuote"]["enum"] = quotes
    response = post("/v1/chat/completions", {"model": model, "messages": messages, "temperature": 0,
        "max_tokens": 512, "stream": False, "chat_template_kwargs": {"enable_thinking": False},
        "response_format": {"type": "json_schema", "json_schema": {"name": "pdf_recommendation", "schema": schema}}})
    choice = response["choices"][0]
    result = json.loads(choice["message"]["content"])
    refs = {e["ref"]: e["text"] for e in selected}
    quote = result.get("exactQuote")
    valid = (choice["finish_reason"] == "stop" and isinstance(result.get("recommendation"), str)
        and bool(result["recommendation"].strip()) and isinstance(quote, str) and bool(quote.strip())
        and result.get("evidenceRef") in refs and quote in refs[result["evidenceRef"]])
    report = {"schema": "atlas.wave48.postgres-pdf-ace-readback.v1", "packet": packet,
        "promptSha256": sha(rendered.encode()), "responseSha256": sha(json.dumps(result, sort_keys=True).encode()),
        "modelAlias": model, "modelPathSha256": sha(props["model_path"].encode()),
        "chatTemplateTokens": len(tokens), "reportedPromptTokens": response.get("usage", {}).get("prompt_tokens"),
        "finishReason": choice["finish_reason"], "proposal": result, "exactQuoteVerified": valid,
        "semanticRecommendationReviewed": False, "canonicalAuthority": False, "productionAdmission": False,
        "trainingEligible": False, "persistentWrites": False}
    with (BASE / "ace-proposal-v3.json").open("x", encoding="utf8") as out:
        json.dump(report, out, indent=2, ensure_ascii=True)
    print(json.dumps({"tokens": len(tokens), "quoteVerified": valid, "model": model}))
    if not valid:
        raise ValueError("MODEL_EVIDENCE_VALIDATION_FAILED")

if __name__ == "__main__":
    main()
