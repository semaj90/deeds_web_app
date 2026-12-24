"""Materialize a local, revision-bound PDF text/chunk index without canonical writes."""
import hashlib
import json
from pathlib import Path
import re
import fitz
from tokenizers import Tokenizer
from tree_sitter_language_pack import get_parser

ROOT = Path(__file__).resolve().parents[2]
PDF = ROOT / "docs/.okf/dev/raw/postgresql-pgvector/postgresql_18_A4.pdf"
OUT = ROOT / ".tmp/review/wave48-postgresql-local-index-v1"
TOKENIZER = ROOT / "models/embeddinggemma2/onnx-q8/tokenizer.json"
def sha(b):
    return hashlib.sha256(b).hexdigest()

def main():
    source = sha(PDF.read_bytes())
    tokenizer_sha = sha(TOKENIZER.read_bytes())
    tok = Tokenizer.from_file(str(TOKENIZER))
    parser = get_parser("sql")
    doc = fitz.open(PDF)
    OUT.mkdir(parents=True, exist_ok=False)
    count = sql_count = empty = 0
    digest = hashlib.sha256()
    with (OUT / "chunks.ndjson").open("xb") as stream, (OUT / "pages.ndjson").open("xb") as pages:
        for page in doc:
            text = page.get_text(sort=True).strip()
            data = text.encode()
            page_sha = sha(data)
            pages.write((json.dumps({"page": page.number+1, "text": text, "sha256": page_sha},
                                    ensure_ascii=True) + "\n").encode())
            if not text:
                empty += 1
                continue
            enc = tok.encode(text, add_special_tokens=False)
            start = 0
            while start < len(enc.ids):
                stop = min(start+480, len(enc.ids))
                a, b = enc.offsets[start][0], enc.offsets[stop-1][1]
                part = text[a:b]
                n = len(tok.encode(part, add_special_tokens=False).ids)
                if n > 480 or not part.strip():
                    raise ValueError("TOKEN_WINDOW")
                lo, hi = len(text[:a].encode()), len(text[:b].encode())
                if data[lo:hi] != part.encode():
                    raise ValueError("UTF8_SPAN")
                sql = []
                for m in re.finditer(r"(?im)^\s*((?:CREATE (?:UNIQUE )?INDEX|EXPLAIN(?: ANALYZE)?|SELECT)\b[^;\n]{1,500};)", part):
                    stmt = m.group(1).encode()
                    tree = parser.parse(stmt)
                    if tree.root_node.has_error:
                        continue
                    pos = lo + len(part[:m.start(1)].encode())
                    if data[pos:pos+len(stmt)] != stmt:
                        raise ValueError("SQL_SPAN")
                    sql.append({"startByte": pos, "endByte": pos+len(stmt), "sha256": sha(stmt),
                                "root": tree.root_node.type, "authority": "SYNTAX_PROPOSAL_ONLY"})
                identity = sha(json.dumps([source, page.number+1, page_sha, lo, hi, sha(part.encode())],
                                          separators=(",", ":")).encode())
                row = {"ordinal": count, "candidateId": identity, "sourceSha256": source,
                    "page": page.number+1, "pageSha256": page_sha, "startByte": lo, "endByte": hi,
                    "coordinateSpace": "PDF_PAGE_EXTRACTED_UTF8", "text": part, "tokens": n,
                    "contentSha256": sha(part.encode()), "sqlCst": sql, "authority": "PROPOSAL_ONLY"}
                line = (json.dumps(row, ensure_ascii=True, separators=(",", ":")) + "\n").encode()
                stream.write(line)
                digest.update(line)
                count += 1
                sql_count += len(sql)
                if stop == len(enc.ids):
                    break
                start = stop-64
    receipt = {"schema": "atlas.wave48.postgres-local-index.v1", "sourceSha256": source,
        "tokenizerSha256": tokenizer_sha, "pages": len(doc), "emptyTextPages": empty,
        "chunks": count, "sqlCstProposals": sql_count, "chunkPayloadSha256": digest.hexdigest(),
        "pagePayloadSha256": sha((OUT / "pages.ndjson").read_bytes()),
        "maxContentTokens": 480, "overlapTokens": 64, "canonicalAuthority": False,
        "productionAdmission": False, "trainingEligible": False, "databaseWrites": False}
    (OUT / "receipt.json").write_text(json.dumps(receipt, indent=2)+"\n", encoding="utf8")
    print(json.dumps({k: receipt[k] for k in ("pages","chunks","sqlCstProposals","emptyTextPages")}))

if __name__ == "__main__":
    main()
