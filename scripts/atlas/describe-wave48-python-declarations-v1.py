"""Describe exact Python declarations using the existing source-audit coordinate rules."""
import ast
import hashlib
import json
from pathlib import Path
import sys


def describe(data, ref):
    lines = data.splitlines(keepends=True)
    offsets = [0]
    for line in lines:
        offsets.append(offsets[-1] + len(line))
    tree = ast.parse(data.decode("utf-8-sig"), filename=ref)
    result = {}
    for node in ast.walk(tree):
        if not isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            continue
        start = offsets[node.lineno - 1] + node.col_offset + (3 if node.lineno == 1 and data.startswith(b"\xef\xbb\xbf") else 0)
        end = offsets[node.end_lineno - 1] + node.end_col_offset + (3 if node.end_lineno == 1 and data.startswith(b"\xef\xbb\xbf") else 0)
        args = node.args
        params = []
        for kind, values in (("positional_only", args.posonlyargs), ("positional", args.args),
                             ("variadic", [args.vararg] if args.vararg else []),
                             ("keyword_only", args.kwonlyargs),
                             ("keyword_variadic", [args.kwarg] if args.kwarg else [])):
            for arg in values:
                params.append({"name": arg.arg, "type": ast.unparse(arg.annotation) if arg.annotation else None,
                               "kind": kind})
        result[f"{start}:{end}"] = {"name": node.name, "parameters": params,
            "returnType": ast.unparse(node.returns) if node.returns else None,
            "declarationSha256": hashlib.sha256(data[start:end]).hexdigest(), "parser": "python-ast"}
    return result


if __name__ == "__main__":
    request = json.load(sys.stdin)
    root = Path(request["root"]).resolve()
    output = {}
    for ref in request["refs"]:
        path = (root / ref).resolve()
        if not path.is_relative_to(root) or path.stat().st_size > 2_000_000:
            raise ValueError("SOURCE_SCOPE")
        data = path.read_bytes()
        output[ref] = {"sourceRevision": "sha256:" + hashlib.sha256(data).hexdigest(),
                       "declarations": describe(data, ref)}
    json.dump(output, sys.stdout, ensure_ascii=True)
