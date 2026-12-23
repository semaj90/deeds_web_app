"""Run one bounded local synthesis over verified OAK evidence."""
import hashlib
import json
from pathlib import Path

import requests

ROOT = Path(__file__).resolve().parents[2]
BASE = ROOT / ".tmp/review"
URL = "http://127.0.0.1:8090"


def sha(b):
    return hashlib.sha256(b).hexdigest()


def post(path, data):
    response = requests.post(URL + path, json=data, timeout=120)
    response.raise_for_status()
    return response.json()


def main():
    read = lambda n: json.loads((BASE / n).read_bytes())
    corpus_raw = (BASE / "oak-mcp-corpus-v1.json").read_bytes()
    corpus, evidence, packet = json.loads(corpus_raw), read("oak-mcp-ace-evidence-v2.json"), read("oak-mcp-ace-packet-v2.json")
    ranking = read("oak-mcp-eg2-ranking-v1.json")
    if ranking["corpusSha256"] != sha(corpus_raw):
        raise ValueError("CORPUS_BINDING")
    pages = {p["url"]: p for p in corpus["pages"]}
    refs = {}
    for c in evidence["evidence"]:
        raw = pages[c["sourceRef"]]["markdown"].encode()
        if raw[c["startByte"]:c["endByte"]] != c["text"].encode() or sha(c["text"].encode()) != c["sha256"]:
            raise ValueError("EVIDENCE_BINDING")
        refs[c["chunkId"]] = c
    messages = [{"role": "system", "content": "Return a concise recommendation grounded only in the supplied OAK evidence. Return JSON with recommendation and evidenceId. Do not claim execution or approval."},
        {"role": "user", "content": json.dumps({"query": evidence["query"], "context": packet["contextBlob"],
            "allowedEvidenceIds": list(refs)}, ensure_ascii=False)}]
    props = requests.get(URL + "/props", timeout=10)
    props.raise_for_status()
    props = props.json()
    rendered = post("/apply-template", {"messages": messages, "add_generation_prompt": True})["prompt"]
    tokens = post("/tokenize", {"content": rendered, "add_special": True, "parse_special": True})["tokens"]
    if len(tokens) > 4096:
        raise ValueError("TOKEN_BUDGET")
    schema = {"type": "object", "properties": {"recommendation": {"type": "string"},
        "evidenceId": {"type": "string", "enum": list(refs)}},
        "required": ["recommendation", "evidenceId"], "additionalProperties": False}
    response = post("/v1/chat/completions", {"model": props["model_alias"], "messages": messages,
        "temperature": 0, "max_tokens": 384, "stream": False, "chat_template_kwargs": {"enable_thinking": False},
        "response_format": {"type": "json_schema", "json_schema": {"name": "oak_recommendation", "schema": schema}}})
    choice = response["choices"][0]
    result = json.loads(choice["message"]["content"])
    if choice["finish_reason"] != "stop" or result.get("evidenceId") not in refs or not result.get("recommendation", "").strip():
        raise ValueError("MODEL_OUTPUT_INVALID")
    selected = refs[result["evidenceId"]]
    report = {"schema": "atlas.oak-mcp-recommendation.v1", "proposal": result,
        "sourceRef": selected["sourceRef"], "sourceRevision": selected["sourceRevision"],
        "sourceSpan": [selected["startByte"], selected["endByte"]], "sourceSha256": selected["sha256"],
        "promptSha256": sha(rendered.encode()), "promptTokens": len(tokens),
        "reportedPromptTokens": response.get("usage", {}).get("prompt_tokens"),
        "modelAlias": props["model_alias"], "packetChecksum": packet["packetChecksum"],
        "semanticReview": "PENDING", "canonicalAuthority": False, "productionAdmission": False,
        "databaseWrites": False, "trainingEligible": False}
    with (BASE / "oak-mcp-recommendation-v2.json").open("x", encoding="utf8") as out:
        json.dump(report, out, indent=2, ensure_ascii=True)
    print(json.dumps({"model": report["modelAlias"], "promptTokens": len(tokens),
                      "reportedPromptTokens": report["reportedPromptTokens"], "sourceBound": True}))


if __name__ == "__main__":
    main()
