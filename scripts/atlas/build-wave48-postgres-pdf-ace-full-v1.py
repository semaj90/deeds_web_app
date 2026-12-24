"""Bounded local ACE recommendation over the full PDF retrieval ranking."""
import base64
import hashlib
import json
from pathlib import Path

import requests

ROOT = Path(__file__).resolve().parents[2]
BASE = ROOT / ".tmp/review/wave48-postgresql-local-index-v1"
URL = "http://127.0.0.1:8090"


def sha(data):
    return hashlib.sha256(data).hexdigest()


def post(path, body):
    response = requests.post(URL + path, json=body, timeout=120)
    response.raise_for_status()
    return response.json()


def main():
    receipt = json.loads((BASE / "receipt.json").read_bytes())
    ranking = json.loads((BASE / "eg2-full-receipt-v1.json").read_bytes())
    chunk_bytes = (BASE / "chunks.ndjson").read_bytes()
    page_bytes = (BASE / "pages.ndjson").read_bytes()
    if (sha(chunk_bytes) != receipt["chunkPayloadSha256"]
            or sha(page_bytes) != receipt["pagePayloadSha256"]
            or ranking["chunkPayloadSha256"] != receipt["chunkPayloadSha256"]
            or ranking["sourceSha256"] != receipt["sourceSha256"]):
        raise ValueError("CORPUS_BINDING_MISMATCH")
    chunks = [json.loads(line) for line in chunk_bytes.splitlines()]
    pages = {p["page"]: p for p in map(json.loads, page_bytes.splitlines())}
    query = ranking["evaluations"][1]
    evidence = []
    for hit in query["top"]:
        c = chunks[hit["ordinal"]]
        page = pages[c["page"]]
        raw = page["text"].encode()
        span = raw[c["startByte"]:c["endByte"]]
        if (sha(raw) != page["sha256"] or sha(span) != c["contentSha256"]
                or span != c["text"].encode() or hit["sha256"] != c["contentSha256"]):
            raise ValueError("SOURCE_SPAN_MISMATCH")
        if c["page"] in {e["page"] for e in evidence}:
            continue
        evidence.append({"ref": f"pdf:{receipt['sourceSha256']}:p{c['page']}:{c['startByte']}-{c['endByte']}",
                         "page": c["page"], "startByte": c["startByte"], "endByte": c["endByte"],
                         "sha256": c["contentSha256"], "text": c["text"]})
        if len(evidence) == 3:
            break
    obo = (ROOT / ".okf/ontologies/atlas-domain-and-language-terms-v1.obo").read_bytes()
    if b"id: ATLASDOM:database.postgresql" not in obo:
        raise ValueError("OBO_BINDING")
    packet = {"schema": "atlas.wave48.postgres-pdf-ace-proposal.v1", "query": query["query"],
              "sourceRevision": "sha256:" + receipt["sourceSha256"],
              "domainConcept": "ATLASDOM:database.postgresql",
              "ontologyRevision": "sha256:" + sha(obo), "evidence": evidence,
              "authority": "PROPOSAL_ONLY", "workspaceRevision": None}
    messages = [{"role": "system", "content": "Return JSON with recommendation and evidenceRef. Use only the supplied evidence. Do not claim changes were made."},
                {"role": "user", "content": json.dumps(packet, ensure_ascii=False)}]
    response = requests.get(URL + "/props", timeout=10)
    response.raise_for_status()
    props = response.json()
    prompt = post("/apply-template", {"messages": messages, "add_generation_prompt": True})["prompt"]
    tokens = post("/tokenize", {"content": prompt, "add_special": True, "parse_special": True})["tokens"]
    if len(tokens) > 4096:
        raise ValueError("ACE_TOKEN_BUDGET")
    schema = {"type": "object", "properties": {
        "recommendation": {"type": "string"},
        "evidenceRef": {"type": "string", "enum": [e["ref"] for e in evidence]}},
        "required": ["recommendation", "evidenceRef"], "additionalProperties": False}
    result = post("/v1/chat/completions", {"model": props["model_alias"], "messages": messages,
        "temperature": 0, "max_tokens": 512, "stream": False,
        "chat_template_kwargs": {"enable_thinking": False},
        "response_format": {"type": "json_schema", "json_schema": {"name": "pdf_recommendation", "schema": schema}}})
    choice = result["choices"][0]
    proposal = json.loads(choice["message"]["content"])
    by_ref = {e["ref"]: e for e in evidence}
    if (choice["finish_reason"] != "stop" or proposal.get("evidenceRef") not in by_ref
            or not isinstance(proposal.get("recommendation"), str) or not proposal["recommendation"].strip()):
        raise ValueError("MODEL_PROPOSAL_INVALID")
    selected = by_ref[proposal["evidenceRef"]]
    report = {"schema": "atlas.wave48.pdf-full-ace-readback.v1", "packet": packet,
              "proposal": proposal, "verifiedSourceExcerpt": selected["text"][:240],
              "promptSha256": sha(prompt.encode()), "tokenIdsSha256": sha(json.dumps(tokens).encode()),
              "chatTemplateTokens": len(tokens), "reportedPromptTokens": result.get("usage", {}).get("prompt_tokens"),
              "modelAlias": props["model_alias"], "modelPathSha256": sha(props["model_path"].encode()),
              "finishReason": choice["finish_reason"], "sourceSpansVerified": True,
              "semanticRecommendationReviewed": False, "canonicalAuthority": False,
              "productionAdmission": False, "trainingEligible": False, "databaseWrites": False}
    with (BASE / "ace-full-readback-v1.json").open("x", encoding="utf8") as out:
        json.dump(report, out, indent=2, ensure_ascii=True)
    print(json.dumps({"tokens": len(tokens), "reportedPromptTokens": report["reportedPromptTokens"],
                      "model": report["modelAlias"], "sourceSpansVerified": True}))


if __name__ == "__main__":
    main()
