"""Read-only Python AST observations with UTF-8 byte coordinates."""
import ast
import json
import sys


def inspect(source: str) -> list[dict]:
    raw = source.encode("utf-8")
    lines = raw.splitlines(keepends=True)
    offsets = [0]
    for line in lines:
        offsets.append(offsets[-1] + len(line))
    tree = ast.parse(source)
    result = []
    for node in ast.walk(tree):
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef, ast.Import, ast.ImportFrom)):
            if node.end_lineno is None or node.end_col_offset is None:
                continue
            start = offsets[node.lineno - 1] + node.col_offset
            end = offsets[node.end_lineno - 1] + node.end_col_offset
            result.append({"kind": type(node).__name__, "name": getattr(node, "name", None),
                           "startByte": start, "endByte": end})
    return result


if __name__ == "__main__":
    json.dump(inspect(json.load(sys.stdin)["source"]), sys.stdout)
