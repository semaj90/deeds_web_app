#!/usr/bin/env python3
"""Independently audit a local masked-span dataset against its exact .okf plan bytes."""
from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
MASK = '[MASK]'


def sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def load_json(path: Path) -> dict:
    return json.loads(path.read_bytes().decode('utf-8'))


def read_jsonl(data: bytes, name: str) -> list[dict]:
    rows = []
    for index, line in enumerate(data.splitlines(), 1):
        try:
            rows.append(json.loads(line.decode('utf-8')))
        except Exception as error:
            raise ValueError(f'{name}_JSONL_INVALID:{index}') from error
    return rows


def audit(dataset_dir: Path, plan_path: Path, out_path: Path) -> dict:
    dataset_dir = dataset_dir.resolve()
    plan_path = plan_path.resolve()
    out_path = out_path.resolve()
    if ROOT / '.tmp/atlas' not in dataset_dir.parents:
        raise ValueError('DATASET_MUST_BE_UNDER_TMP_ATLAS')
    if ROOT / '.tmp/atlas' not in out_path.parents:
        raise ValueError('AUDIT_OUTPUT_MUST_BE_UNDER_TMP_ATLAS')

    receipt_bytes = (dataset_dir / 'receipt.json').read_bytes()
    receipt = json.loads(receipt_bytes.decode('utf-8'))
    manifest = load_json(dataset_dir / 'dataset-manifest.json')
    plan_bytes = plan_path.read_bytes()
    plan = json.loads(plan_bytes.decode('utf-8'))
    if receipt.get('schema') != 'atlas.okf-masked-span-dataset-receipt.v1':
        raise ValueError('DATASET_RECEIPT_SCHEMA_INVALID')
    if manifest.get('schema') != 'atlas.okf-masked-span-dataset-manifest.v2':
        raise ValueError('DATASET_MANIFEST_SCHEMA_INVALID')
    if (receipt.get('canonicalAuthority') is not False or receipt.get('trainingAdmission') is not False
            or receipt.get('uploadAllowed') is not False or receipt.get('databaseWrites') != 0
            or receipt.get('gpuExecution') is not False):
        raise ValueError('DATASET_AUTHORITY_BOUNDARY_INVALID')
    plan_sha = f"sha256:{sha(plan_bytes)}"
    if receipt.get('planSha256') != plan_sha or manifest.get('planSha256') != plan_sha:
        raise ValueError('PLAN_CHECKSUM_MISMATCH')
    if receipt.get('sourceManifestRevision') != plan.get('sourceManifestRevision'):
        raise ValueError('SOURCE_MANIFEST_REVISION_MISMATCH')

    example_bytes = (dataset_dir / 'examples.jsonl').read_bytes()
    bindings_bytes = (dataset_dir / 'source-bindings.jsonl').read_bytes()
    if f"sha256:{sha(example_bytes)}" != receipt.get('exampleSha256'):
        raise ValueError('EXAMPLES_CHECKSUM_MISMATCH')
    if manifest.get('examplesSha256') != receipt.get('exampleSha256'):
        raise ValueError('MANIFEST_EXAMPLES_CHECKSUM_MISMATCH')
    if f"sha256:{sha(bindings_bytes)}" != manifest.get('sourceBindingsSha256'):
        raise ValueError('SOURCE_BINDINGS_CHECKSUM_MISMATCH')
    if f"sha256:{sha(receipt_bytes)}" != manifest.get('receiptSha256'):
        raise ValueError('RECEIPT_CHECKSUM_MISMATCH')

    source_rows = {f"workspace:{row['relativePath']}": row for row in plan.get('sources', [])}
    source_bindings = read_jsonl(bindings_bytes, 'SOURCE_BINDINGS')
    examples = read_jsonl(example_bytes, 'EXAMPLES')
    if len(source_bindings) != receipt.get('sourceCount') or len(examples) != receipt.get('exampleCount'):
        raise ValueError('RECEIPT_POPULATION_COUNT_MISMATCH')
    if len(source_bindings) > receipt.get('sourceSelectionLimit', len(source_bindings)):
        raise ValueError('SOURCE_LIMIT_EXCEEDED')
    if len(examples) > receipt.get('exampleLimit', len(examples)):
        raise ValueError('EXAMPLE_LIMIT_EXCEEDED')

    binding_by_ref: dict[str, dict] = {}
    group_splits: dict[str, str] = {}
    raw_by_ref: dict[str, bytes] = {}
    for binding in source_bindings:
        source_ref = binding.get('source_ref')
        source = source_rows.get(source_ref)
        if not source or source_ref in binding_by_ref:
            raise ValueError('SOURCE_BINDING_UNKNOWN_OR_DUPLICATE')
        if binding.get('source_revision') != source.get('sourceRevision'):
            raise ValueError('SOURCE_BINDING_REVISION_MISMATCH')
        if binding.get('byte_length') != source.get('byteLength'):
            raise ValueError('SOURCE_BINDING_BYTE_LENGTH_MISMATCH')
        if binding.get('source_manifest_revision') != plan.get('sourceManifestRevision'):
            raise ValueError('SOURCE_BINDING_MANIFEST_REVISION_MISMATCH')
        if binding.get('license') is not None or binding.get('source_eligibility') != 'LOCAL_PRETEXT_PROPOSAL_ONLY':
            raise ValueError('SOURCE_ELIGIBILITY_BOUNDARY_INVALID')
        split_group, split = binding.get('split_group'), binding.get('split')
        if not isinstance(split_group, str) or split not in {'train', 'validation', 'test'}:
            raise ValueError('SOURCE_BINDING_SPLIT_INVALID')
        previous_split = group_splits.setdefault(split_group, split)
        if previous_split != split:
            raise ValueError('SOURCE_FAMILY_CROSSES_SPLITS')
        relative = Path(source['relativePath'])
        if relative.is_absolute() or '..' in relative.parts:
            raise ValueError('SOURCE_PATH_OUTSIDE_PLAN_ROOT')
        scan_root = (ROOT / str(plan.get('scanRoot', ''))).resolve()
        source_path = (scan_root / relative).resolve()
        if scan_root not in source_path.parents or not source_path.is_file():
            raise ValueError('SOURCE_PATH_MISSING_OR_OUTSIDE_PLAN_ROOT')
        raw = source_path.read_bytes()
        raw.decode('utf-8', errors='strict')
        if len(raw) != source['byteLength'] or f"sha256:{sha(raw)}" != source['sourceRevision']:
            raise ValueError('SOURCE_BYTES_CHANGED_SINCE_PLAN')
        binding_by_ref[source_ref] = binding
        raw_by_ref[source_ref] = raw

    chunk_rows = {(row['sourceRef'], row['chunkId']): row for row in plan.get('chunks', [])}
    seen_ids: set[str] = set()
    for example in examples:
        if example.get('schema') != 'atlas.okf-masked-span-example.v1' or example.get('objective') != 'MASKED_LEXICAL_SPAN_RECONSTRUCTION':
            raise ValueError('EXAMPLE_SCHEMA_OR_OBJECTIVE_INVALID')
        example_id = example.get('example_id')
        if not isinstance(example_id, str) or example_id in seen_ids:
            raise ValueError('EXAMPLE_ID_MISSING_OR_DUPLICATE')
        seen_ids.add(example_id)
        source_ref = example.get('source_ref')
        binding = binding_by_ref.get(source_ref)
        raw = raw_by_ref.get(source_ref)
        if not binding or raw is None:
            raise ValueError('EXAMPLE_SOURCE_NOT_SELECTED')
        if example.get('source_revision') != binding['source_revision']:
            raise ValueError('EXAMPLE_SOURCE_REVISION_MISMATCH')
        if example.get('source_manifest_revision') != plan['sourceManifestRevision']:
            raise ValueError('EXAMPLE_MANIFEST_REVISION_MISMATCH')
        if example.get('split_group') != binding['split_group'] or example.get('split') != binding['split']:
            raise ValueError('EXAMPLE_SPLIT_BINDING_MISMATCH')
        chunk = chunk_rows.get((source_ref, example.get('chunk_id')))
        if not chunk or chunk.get('sourceRevision') != binding['source_revision']:
            raise ValueError('EXAMPLE_CHUNK_NOT_IN_PLAN')
        if f"sha256:{sha(raw[chunk['startByte']:chunk['endByte']])}" != chunk.get('chunkChecksum'):
            raise ValueError('CHUNK_BYTES_CHANGED_SINCE_PLAN')
        span = example.get('utf8_span') or {}
        start, end = span.get('start'), span.get('end')
        if span.get('unit') != 'bytes' or not isinstance(start, int) or not isinstance(end, int):
            raise ValueError('EXAMPLE_BYTE_SPAN_INVALID')
        if start < chunk['startByte'] or end <= start or end > chunk['endByte']:
            raise ValueError('EXAMPLE_BYTE_SPAN_OUTSIDE_CHUNK')
        target_bytes = raw[start:end]
        if f"sha256:{sha(target_bytes)}" != span.get('sha256'):
            raise ValueError('TARGET_SPAN_CHECKSUM_MISMATCH')
        target = target_bytes.decode('utf-8', errors='strict')
        if target != example.get('target_text'):
            raise ValueError('TARGET_TEXT_BYTE_MISMATCH')
        chunk_text = raw[chunk['startByte']:chunk['endByte']].decode('utf-8', errors='strict')
        char_start = len(raw[chunk['startByte']:start].decode('utf-8', errors='strict'))
        char_end = char_start + len(target)
        expected_masked = chunk_text[:char_start] + MASK + chunk_text[char_end:]
        if expected_masked != example.get('masked_input'):
            raise ValueError('MASKED_INPUT_RECONSTRUCTION_MISMATCH')

    split_counts = {}
    split_checksums = {}
    for split in ('train', 'validation', 'test'):
        split_bytes = (dataset_dir / f'{split}.jsonl').read_bytes()
        split_rows = read_jsonl(split_bytes, split.upper())
        expected_rows = [row for row in examples if row.get('split') == split]
        expected_bytes = ''.join(json.dumps(row, ensure_ascii=False, sort_keys=True) + '\n' for row in expected_rows).encode('utf-8')
        if split_bytes != expected_bytes:
            raise ValueError(f'SPLIT_BYTES_DO_NOT_MATCH_EXAMPLES:{split}')
        expected_split = manifest.get('splits', {}).get(split, {})
        if expected_split.get('count') != len(split_rows) or expected_split.get('sha256') != f'sha256:{sha(split_bytes)}':
            raise ValueError(f'SPLIT_MANIFEST_MISMATCH:{split}')
        split_counts[split] = len(split_rows)
        split_checksums[split] = f'sha256:{sha(split_bytes)}'

    audit_receipt = {
        'schema': 'atlas.okf-masked-span-dataset-independent-audit.v1',
        'status': 'PASS_BYTE_AND_SPLIT_AUDIT',
        'datasetPath': dataset_dir.relative_to(ROOT).as_posix(),
        'planPath': plan_path.relative_to(ROOT).as_posix(),
        'planSha256': plan_sha,
        'sourceManifestRevision': plan['sourceManifestRevision'],
        'selectedSourceCount': len(source_bindings),
        'sourceByteReadbackCount': len(raw_by_ref),
        'sourceFamilyCount': len(group_splits),
        'sourceFamiliesCrossingSplits': 0,
        'exampleCount': len(examples),
        'exampleSpanByteVerifiedCount': len(examples),
        'splits': {key: {'count': split_counts[key], 'sha256': split_checksums[key]} for key in split_counts},
        'examplesSha256': f'sha256:{sha(example_bytes)}',
        'sourceBindingsSha256': f'sha256:{sha(bindings_bytes)}',
        'licenseStatus': 'NOT_RECORDED',
        'trainingAdmission': False,
        'canonicalAuthority': False,
        'databaseWrites': 0,
        'gpuExecution': False,
    }
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(audit_receipt, indent=2) + '\n', encoding='utf-8', newline='\n')
    return audit_receipt


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--dataset', required=True, type=Path)
    parser.add_argument('--plan', required=True, type=Path)
    parser.add_argument('--out', type=Path)
    args = parser.parse_args()
    out = args.out or args.dataset / 'dataset-audit.json'
    print(json.dumps(audit(args.dataset, args.plan, out), indent=2))


if __name__ == '__main__':
    main()
