"""Read-only SQL CST observations using the sidecar's Tree-sitter parser family."""
import json
import sys


def inspect(source: str) -> list[dict]:
    # Optional isolated parser dependencies used for this audit.
    from tree_sitter_language_pack import get_parser

    tree = get_parser("sql").parse(source.encode("utf-8"))
    stack, result = [tree.root_node], []
    while stack:
        node = stack.pop()
        if node.type == "ERROR" or node.is_missing:
            result.append({"kind": "PARSE_ERROR", "startByte": node.start_byte, "endByte": node.end_byte})
        elif node.type in {"statement", "create_table", "select", "relation"}:
            result.append({"kind": node.type, "startByte": node.start_byte, "endByte": node.end_byte})
        stack.extend(reversed(node.children))
    return result


if __name__ == "__main__":
    if len(sys.argv) > 1:
        sys.path.append(sys.argv[1])
    json.dump(inspect(json.load(sys.stdin)["source"]), sys.stdout)
