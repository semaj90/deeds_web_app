"""Source-only diagnostic depth using the existing Tree-sitter parser and rank scaling."""
import hashlib

DECLARATIONS = {
    'python': {'function_definition': 'function', 'class_definition': 'class'},
    'typescript': {'function_declaration': 'function', 'method_definition': 'method',
                   'class_declaration': 'class', 'interface_declaration': 'interface',
                   'type_alias_declaration': 'type'},
    'javascript': {'function_declaration': 'function', 'method_definition': 'method', 'class_declaration': 'class'},
    'tsx': {'function_declaration': 'function', 'method_definition': 'method',
            'class_declaration': 'class', 'interface_declaration': 'interface', 'type_alias_declaration': 'type'},
}


def observe_frozen_ast_depth_v1(source, row, parser):
    if row.get('coordinateSpace') != 'SOURCE_UTF8_BYTES':
        return None, 'NON_SOURCE_COORDINATES'
    if 'sha256:' + hashlib.sha256(source).hexdigest() != row.get('sourceRevision'):
        return None, 'SOURCE_DRIFT'
    start, end, name = row.get('startByte'), row.get('endByte'), row.get('symbolName')
    if type(start) is not int or type(end) is not int or not 0 <= start < end <= len(source):
        return None, 'INVALID_SPAN'
    if hashlib.sha256(source[start:end]).hexdigest() != row.get('contentSha256'):
        return None, 'SPAN_DIGEST_MISMATCH'
    if not name or parser is None:
        return None, 'NO_PARSER_OR_SYMBOL'
    root = parser.parse(source).root_node
    if root.has_error:
        return None, 'PARSER_ERRORS'
    language = row['parserLanguage']
    types = DECLARATIONS.get(language, {})
    node = root.descendant_for_byte_range(start, end - 1)
    depth = 0
    cur = node
    while cur is not None and cur.parent is not None:
        depth += 1
        cur = cur.parent
    # A chunk that is exactly `export <declaration>` resolves to the wrapper, and the
    # walk below only goes upward. Step down once, for an exact wrapper span only.
    wrapper = None
    if (node is not None and node.type == 'export_statement'
            and node.start_byte == start and node.end_byte == end):
        inner = node.child_by_field_name('declaration')
        if inner is not None and inner.type in types:
            wrapper, node, depth = node.type, inner, depth + 1
    while node is not None:
        if node.type in types:
            identifier = node.child_by_field_name('name')
            if identifier and source[identifier.start_byte:identifier.end_byte].decode('utf-8') == name:
                if 0 < depth <= 128:
                    return {'nodeType': node.type, 'kind': types[node.type], 'startByte': node.start_byte,
                            'endByte': node.end_byte, 'depth': depth, 'value': min(1.0, depth / 16.0),
                            'nodeSpanSha256': hashlib.sha256(source[node.start_byte:node.end_byte]).hexdigest(),
                            'recipe': 'tree-sitter-root-depth-over-16-v1',
                            **({'wrapperNodeType': wrapper} if wrapper else {})}, None
                return None, 'DEPTH_OUT_OF_RANGE'
        node = node.parent
        depth -= 1
    return None, 'NO_ENCLOSING_NAMED_DECLARATION'
