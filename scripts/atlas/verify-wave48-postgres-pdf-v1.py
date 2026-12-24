"""Independently re-extract PDF pages and verify bounded chunk spans."""
import base64
import hashlib
import json
from pathlib import Path
import fitz
from tokenizers import Tokenizer
from tree_sitter_language_pack import get_parser

ROOT = Path(__file__).resolve().parents[2]
PDF = ROOT / "docs/.okf/dev/raw/postgresql-pgvector/postgresql_18_A4.pdf"
OUT = ROOT / ".tmp/review/wave48-postgresql-pdf-v4"

def sha(b):
    return hashlib.sha256(b).hexdigest()

def main():
    receipt = json.loads((OUT / "receipt.json").read_bytes())
    if sha(PDF.read_bytes()) != receipt["sourceSha256"]:
        raise ValueError("PDF_DIGEST")
    tok = Tokenizer.from_file(str(ROOT / "models/embeddinggemma2/onnx-q8/tokenizer.json"))
    parser = get_parser("sql")
    pages, sql_nodes, count = {}, [], 0
    doc = fitz.open(PDF)
    for line in (OUT / "chunks.ndjson").read_bytes().splitlines():
        c = json.loads(line)
        n = c["page"]
        text = doc[n-1].get_text(sort=True).strip()
        data = text.encode()
        if (data[c["startByte"]:c["endByte"]] != c["text"].encode() or sha(c["text"].encode()) != c["sha256"]
                or len(tok.encode(c["text"], add_special_tokens=False).ids) != c["tokens"]):
            raise ValueError("CHUNK_READBACK")
        pages[str(n)] = base64.b64encode(data).decode()
        # Parse only explicitly quoted SQL statements from the manual, keeping exact byte offsets.
        import re
        for match in re.finditer(r"(?im)^\s*((?:CREATE (?:UNIQUE )?INDEX|EXPLAIN(?: ANALYZE)?|SELECT)\b[^;\n]{1,500};)", c["text"]):
            sql = match.group(1).encode()
            tree = parser.parse(sql)
            if tree.root_node.has_error:
                continue
            start = c["startByte"] + len(c["text"][:match.start(1)].encode())
            if data[start:start+len(sql)] != sql:
                raise ValueError("SQL_SPAN")
            sql_nodes.append({"page": n, "startByte": start, "endByte": start+len(sql),
                "nodeType": tree.root_node.type, "statementType": tree.root_node.named_children[0].type,
                "sha256": sha(sql), "authority": "SYNTAX_PROPOSAL_ONLY"})
        count += 1
    if count != receipt["chunks"]:
        raise ValueError("CHUNK_COUNT")
    for name, value in (("page-readback.json", pages), ("sql-cst-proposals.json", sql_nodes)):
        with (OUT / name).open("x", encoding="utf-8") as f:
            json.dump(value, f)
    print(json.dumps({"verifiedChunks": count, "pages": len(pages), "sqlCstProposals": len(sql_nodes)}))

if __name__ == "__main__":
    main()
