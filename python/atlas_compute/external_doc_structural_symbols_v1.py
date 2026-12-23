"""Parse fenced code from existing external-doc extraction into source-bound proposals."""
from hashlib import sha256
import re
from atlas_external_docs import extract_code_blocks_and_signatures

LANGUAGES = {"py": "python", "python": "python", "ts": "typescript", "typescript": "typescript",
             "tsx": "tsx", "js": "javascript", "javascript": "javascript", "sql": "sql"}
DECLARATIONS = {
    "python": {"function_definition", "class_definition"},
    "typescript": {"function_declaration", "class_declaration", "interface_declaration", "type_alias_declaration", "method_definition"},
    "tsx": {"function_declaration", "class_declaration", "interface_declaration", "type_alias_declaration", "method_definition"},
    "javascript": {"function_declaration", "class_declaration", "method_definition"},
    "sql": {"create_function", "create_table", "create_view"},
}


def extract_doc_symbol_proposals(text, expected_sha256, parser_factory=None):
    raw = text.encode("utf-8")
    if sha256(raw).hexdigest() != expected_sha256.removeprefix("sha256:"):
        raise ValueError("DOC_CONTENT_DIGEST_MISMATCH")
    if parser_factory is None:
        from tree_sitter_language_pack import get_parser
        parser_factory = get_parser
    blocks, _ = extract_code_blocks_and_signatures(text)
    cursor = 0
    proposals, skipped = [], []
    for block in blocks:
        code = block["code"].encode("utf-8")
        # Locate the exact fenced body in sequence, preserving repeated blocks.
        fence = b"```" + (block["language"] or "").encode("ascii") + b"\n" + code + b"\n```"
        fence_start = raw.find(fence, cursor) if code else -1
        start = fence_start + fence.index(b"\n") + 1 if fence_start >= 0 else -1
        if start < 0:
            skipped.append("CODE_SPAN_UNRESOLVED")
            continue
        cursor = fence_start + len(fence)
        language = LANGUAGES.get((block["language"] or "").lower())
        if not language:
            skipped.append("LANGUAGE_UNSUPPORTED")
            continue
        try:
            root = parser_factory(language).parse(code).root_node
        except Exception:
            skipped.append("PARSER_UNAVAILABLE")
            continue
        stack = [root]
        while stack:
            node = stack.pop()
            if node.type in DECLARATIONS[language] and not node.has_error:
                name = node.child_by_field_name("name")
                if name is None and language == "sql":
                    ref = next((child for child in node.children if child.type == "object_reference"), None)
                    name = ref.child_by_field_name("name") if ref else None
                if name is not None and 0 <= name.start_byte < name.end_byte <= len(code):
                    a, b = start + name.start_byte, start + name.end_byte
                    proposals.append({"language": language, "kind": node.type,
                                      "name": raw[a:b].decode("utf-8"), "startByte": a, "endByte": b,
                                      "spanSha256": sha256(raw[a:b]).hexdigest(), "status": "PROPOSED"})
            stack.extend(reversed(node.children))
    # Sphinx frequently emits unlabelled fences containing Python doctests.
    # Parse only prompt lines and map identifier spans back to the original bytes.
    for match in re.finditer(rb'(?m)^\s*```(?:python|py)?\r?\n(.*?)^\s*```', raw, re.DOTALL):
        body = match.group(1)
        if not re.search(rb'(?m)^>>> ', body):
            continue
        try:
            parser = parser_factory('python')
        except Exception:
            skipped.append('PARSER_UNAVAILABLE')
            continue
        for line in re.finditer(rb'(?m)^(?:>>> |\.\.\. )([^\r\n]+)', body):
            code = line.group(1)
            # Compound statements need their trailing suite. Parse their expression
            # separately when possible, preserving the byte positions in the line.
            root = parser.parse(code).root_node
            stack = [root]
            while stack:
                node = stack.pop()
                if node.type == 'call':
                    fn = node.child_by_field_name('function')
                    if fn and fn.type in ('identifier', 'attribute'):
                        name = fn.child_by_field_name('attribute') if fn.type == 'attribute' else fn
                        if name:
                            a = match.start(1) + line.start(1) + name.start_byte
                            b = match.start(1) + line.start(1) + name.end_byte
                            proposals.append({'language': 'python', 'kind': 'call_reference',
                                'name': raw[a:b].decode('utf8'), 'startByte': a, 'endByte': b,
                                'spanSha256': sha256(raw[a:b]).hexdigest(), 'status': 'PROPOSED'})
                stack.extend(reversed(node.children))
    return {"symbols": proposals, "skipped": skipped}
