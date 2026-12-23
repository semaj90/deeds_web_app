"""Read-only Clang AST canary for an existing C++ source declaration."""
import hashlib
import json
from pathlib import Path
import subprocess

ROOT = Path(__file__).resolve().parents[2]
REF = "native/atlas_core/src/atlas_core.cpp"
NAME = "atlas_representation_contract_init_v1"
VCVARS = r"C:\Program Files\Microsoft Visual Studio\2022\Community\VC\Auxiliary\Build\vcvars64.bat"


def main():
    raw = (ROOT / ".tmp/review/wave48-task-function-integrity-v4.json").read_bytes()
    rows = json.loads(raw)["results"]
    candidates = [r for r in rows if r["sourceRef"] == REF and r["symbolName"] == NAME
                  and r["classification"] == "SOURCE_BOUND_PROPOSAL"]
    if not candidates:
        raise ValueError("NO_SOURCE_BOUND_CANDIDATE")
    data = (ROOT / REF).read_bytes()
    sha = lambda b: hashlib.sha256(b).hexdigest()
    if any(r["sourceRevision"] != "sha256:" + sha(data) for r in candidates):
        raise ValueError("SOURCE_DRIFT")
    command = (f'call "{VCVARS}" >nul && clang++ -std=c++17 -DATLAS_CORE_STATIC=1 -fsyntax-only '
               f'-I native/atlas_core/include -Xclang -ast-dump=json '
               f'-Xclang -ast-dump-filter={NAME} {REF}')
    proc = subprocess.run(command, shell=True, cwd=ROOT, capture_output=True, timeout=90)
    if proc.returncode:
        raise ValueError("CLANG_PARSE_FAILED")
    text = proc.stdout.decode("utf-8")
    decoder, nodes = json.JSONDecoder(), []
    while text.strip():
        node, end = decoder.raw_decode(text.lstrip())
        nodes.append(node)
        text = text.lstrip()[end:]
    matches = []
    for node in nodes:
        loc = node.get("loc", {})
        file = loc.get("file", "").replace("\\", "/")
        if node.get("kind") != "FunctionDecl" or node.get("name") != NAME or file != REF:
            continue
        begin, end = node["range"]["begin"]["offset"], node["range"]["end"]
        stop = end["offset"] + end["tokLen"]
        for r in candidates:
            d = r["declaration"]
            if (begin, stop) != (d["byteStart"], d["byteEnd"]) or sha(data[begin:stop]) != d["declarationSha256"]:
                continue
            matches.append({"taskKey": r["taskKey"], "byteStart": begin, "byteEnd": stop,
                "declarationSha256": sha(data[begin:stop]), "qualifiedName": d["qualifiedName"],
                "parameters": [{"name": c.get("name"), "type": c.get("type", {}).get("qualType")}
                               for c in node.get("inner", []) if c.get("kind") == "ParmVarDecl"],
                "clangFunctionType": node.get("type", {}).get("qualType")})
    if not matches:
        raise ValueError("CLANG_DECLARATION_NOT_BOUND")
    report = {"schema": "atlas.wave48.clang-signature-canary.v1", "sourceRef": REF,
        "sourceRevision": "sha256:" + sha(data), "inputSha256": sha(raw),
        "clangVersion": subprocess.check_output(["clang++", "--version"], text=True).splitlines()[0],
        "matches": matches, "executionProvider": None, "workspaceAdmitted": False,
        "canonicalAuthority": False, "productionAdmission": False, "trainingEligible": False}
    with (ROOT / ".tmp/review/wave48-clang-signature-canary-v1.json").open("x", encoding="utf-8") as out:
        json.dump(report, out, indent=2)
        out.write("\n")
    print(json.dumps({"matches": len(matches), "sourceRef": REF}))


if __name__ == "__main__":
    main()
