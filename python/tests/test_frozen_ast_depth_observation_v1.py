import hashlib

from tree_sitter_language_pack import get_parser

from atlas_compute.frozen_ast_depth_observation_v1 import observe_frozen_ast_depth_v1


def _observe(source: bytes, chunk: bytes, name: str):
    start = source.index(chunk)
    row = {
        'coordinateSpace': 'SOURCE_UTF8_BYTES',
        'sourceRevision': 'sha256:' + hashlib.sha256(source).hexdigest(),
        'startByte': start,
        'endByte': start + len(chunk),
        'symbolName': name,
        'contentSha256': hashlib.sha256(chunk).hexdigest(),
        'parserLanguage': 'typescript',
    }
    return observe_frozen_ast_depth_v1(source, row, get_parser('typescript'))


def test_exact_export_wrapper_chunk_resolves_inner_declaration():
    chunk = b'export function parity(a: number) { return a; }'
    observation, reason = _observe(b'const x = 1;\n' + chunk + b'\n', chunk, 'parity')
    assert reason is None
    assert observation['nodeType'] == 'function_declaration'
    assert observation['wrapperNodeType'] == 'export_statement'
    assert observation['depth'] == 2


def test_unwrapped_declaration_is_unchanged():
    chunk = b'function plain() { return 1; }'
    observation, reason = _observe(chunk + b'\n', chunk, 'plain')
    assert reason is None
    assert observation['depth'] == 1
    assert 'wrapperNodeType' not in observation


def test_wrapper_with_another_name_stays_absent():
    chunk = b'export function actual() {}'
    assert _observe(chunk + b'\n', chunk, 'other') == (None, 'NO_ENCLOSING_NAMED_DECLARATION')


def test_exported_const_is_not_a_declaration_type():
    chunk = b'export const table = { a: 1 };'
    assert _observe(chunk + b'\n', chunk, 'table') == (None, 'NO_ENCLOSING_NAMED_DECLARATION')
