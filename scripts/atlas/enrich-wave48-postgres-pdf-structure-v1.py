"""Add PDF outline and syntax observations to the frozen local chunk index."""
import bisect
import hashlib
import json
from pathlib import Path
import fitz
import sqlglot

ROOT = Path(__file__).resolve().parents[2]
BASE = ROOT / ".tmp/review/wave48-postgresql-local-index-v1"
PDF = ROOT / "docs/.okf/dev/raw/postgresql-pgvector/postgresql_18_A4.pdf"
def sha(b):
    return hashlib.sha256(b).hexdigest()

def main():
    receipt = json.loads((BASE / "receipt.json").read_bytes())
    if sha(PDF.read_bytes()) != receipt["sourceSha256"]:
        raise ValueError("PDF_CHANGED")
    raw = (BASE / "chunks.ndjson").read_bytes()
    if sha(raw) != receipt["chunkPayloadSha256"]:
        raise ValueError("CHUNKS_CHANGED")
    outline = [(p, level, title) for level, title, p in fitz.open(PDF).get_toc() if p > 0]
    outline.sort(key=lambda x: x[0])
    starts = [p for p, _, _ in outline]
    pages = {p["page"]: p["text"].encode() for p in map(json.loads, (BASE/"pages.ndjson").read_bytes().splitlines())}
    count = parsed = refused = 0
    with (BASE / "structure-proposals-v2.ndjson").open("x", encoding="utf8") as stream:
        for line in raw.splitlines():
            c = json.loads(line)
            stack = {}
            for page, level, title in outline[:bisect.bisect_right(starts,c["page"])]:
                stack = {k:v for k,v in stack.items() if k < level}
                stack[level] = title
            statements = []
            for s in c["sqlCst"]:
                text = pages[c["page"]][s["startByte"]:s["endByte"]].decode()
                if sha(text.encode()) != s["sha256"]:
                    raise ValueError("SQL_DIGEST")
                try:
                    tree = sqlglot.parse_one(text, read="postgres")
                    if isinstance(tree, sqlglot.exp.Command):
                        refused += 1
                        continue
                    statements.append({"startByte":s["startByte"],"endByte":s["endByte"],
                        "sha256":s["sha256"],"astType":type(tree).__name__})
                    parsed += 1
                except sqlglot.errors.ParseError:
                    refused += 1
            stream.write(json.dumps({"candidateId":c["candidateId"],"ordinal":c["ordinal"],
                "headingPathAtPage":list(stack.values()),"outlinePrecision":"PAGE",
                "sqlAst":statements,"authority":"PROPOSAL_ONLY"},ensure_ascii=True)+"\n")
            count += 1
    result = {"schema":"atlas.wave48.postgres-pdf-structure.v1","chunks":count,"sqlAstParsed":parsed,
        "sqlAstRefused":refused,"outlineEntries":len(outline),"sourceSha256":receipt["sourceSha256"],
        "chunkPayloadSha256":receipt["chunkPayloadSha256"],
        "structureSha256":sha((BASE/"structure-proposals-v2.ndjson").read_bytes()),
        "canonicalAuthority":False,"databaseWrites":False}
    with (BASE/"structure-receipt-v2.json").open("x",encoding="utf8") as f:
        json.dump(result,f,indent=2)
    print(json.dumps(result))

if __name__ == "__main__":
    main()
