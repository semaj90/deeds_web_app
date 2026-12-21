"""Read JSONL source bytes on stdin; emit pinned grammar extents on stdout."""
import base64
import ctypes
import hashlib
import json
import sys
from pathlib import Path

from tree_sitter import Language, Parser

root = Path(__file__).resolve().parent.parent
lock = json.loads((root / 'grammar.lock.json').read_text(encoding='utf-8'))
artifact = root / lock['platforms']['linux-x64']['artifact']
digest = hashlib.sha256(artifact.read_bytes()).hexdigest()
if digest != lock['platforms']['linux-x64']['sha256']:
    raise ValueError('GRAMMAR_ARTIFACT_MISMATCH')
library = ctypes.CDLL(str(artifact))
library.tree_sitter_svelte.restype = ctypes.c_void_p
language = Language(library.tree_sitter_svelte())
parser = Parser(language)
kinds = {'if_statement': 'if_block', 'each_statement': 'each_block',
         'await_statement': 'await_block', 'key_statement': 'key_block',
         'snippet_statement': 'snippet_block', 'render_tag': 'render_tag'}
for line in sys.stdin:
    item = json.loads(line)
    source = base64.b64decode(item['sourceBase64'], validate=True)
    if hashlib.sha256(source).hexdigest() != item['sha256']:
        raise ValueError('SOURCE_DIGEST_MISMATCH')
    tree = parser.parse(source)
    extents, normalized, stack = [], [], [tree.root_node]
    while stack:
        node = stack.pop()
        if node.type in kinds:
            extents.append([kinds[node.type], node.start_byte, node.end_byte])
            normalized.append([kinds[node.type], node.start_byte, node.end_byte])
        elif node.type == 'else_if_block' and node.parent and node.parent.type == 'if_statement':
            # The compiler represents each else-if as an IfBlock extending
            # through the enclosing if's closing tag.
            normalized.append(['if_block', node.start_byte, node.parent.end_byte])
        stack.extend(reversed(node.children))
    extents.sort(key=lambda x: (x[1], x[2], x[0]))
    normalized.sort(key=lambda x: (x[1], x[2], x[0]))
    print(json.dumps({'path': item['path'], 'sha256': item['sha256'], 'extents': extents, 'normalizedExtents': normalized,
                      'hasError': tree.root_node.has_error, 'artifactSha256': digest,
                      'abiVersion': language.abi_version}, separators=(',', ':')))
