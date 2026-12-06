#!/usr/bin/env python3
"""Build a local, hash-pinned masked lexical-span corpus from a validated .okf chunk plan.

The builder uses no model, GPU, database, or network. Output is a proposal-only research
artifact under .tmp/atlas; it is not an admitted corpus or an approved training export.
"""
from __future__ import annotations

import argparse
import collections
import hashlib
import importlib.util
import json
import re
import subprocess
import sys
import unittest
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
GENERATOR = 'atlas.okf-masked-lexical-span.v1'
SEED = 'atlas-okf-ssl-mask-v1'
SCHEMA = 'atlas.okf-masked-span-example.v1'
WORD = re.compile(r'(?u)\b[^\W\d_][\w-]{2,}\b')
MASK = '[MASK]'


def sha(data: bytes | str) -> str:
    return hashlib.sha256(data.encode('utf-8') if isinstance(data, str) else data).hexdigest()


def split_for(group_key: str, seed: str = SEED) -> str:
    bucket = int(sha(f'{seed}|{group_key}')[:8], 16) % 100
    return 'train' if bucket < 80 else 'validation' if bucket < 90 else 'test'


def source_split_groups(chunks: list[dict], sources: dict[str, dict], seed: str = SEED) -> tuple[dict[str, tuple[str, str]], int]:
    """Keep source families and byte-identical chunk content in one split component.

    The component identity omits sourceRevision so separately pinned generations of
    the same sourceRef retain the same split. Exact chunk checksums join distinct
    source refs with overlapping bytes. Cross-repository aliases require an
    independently verified shared source binding and are not inferred here.
    """
    parents: dict[str, str] = {}
    source_ref_by_group: dict[str, str] = {}
    by_chunk_checksum: dict[str, set[str]] = collections.defaultdict(set)
    for source_ref, source in sources.items():
        group = f"{source_ref}|{source['sourceRevision']}"
        parents[group] = group
        source_ref_by_group[group] = source_ref
    for chunk in chunks:
        source = sources[chunk['sourceRef']]
        group = f"{chunk['sourceRef']}|{source['sourceRevision']}"
        by_chunk_checksum[chunk['chunkChecksum']].add(group)

    def find(value: str) -> str:
        while parents[value] != value:
            parents[value] = parents[parents[value]]
            value = parents[value]
        return value

    for groups in by_chunk_checksum.values():
        ordered = sorted(groups)
        for other in ordered[1:]:
            left, right = find(ordered[0]), find(other)
            if left != right:
                parents[max(left, right)] = min(left, right)

    components: dict[str, list[str]] = collections.defaultdict(list)
    for group in sorted(parents):
        components[find(group)].append(group)
    assignment: dict[str, tuple[str, str]] = {}
    for members in components.values():
        source_families = sorted({source_ref_by_group[member] for member in members})
        component_id = f"sha256:{sha(json.dumps(source_families, ensure_ascii=False, separators=(',', ':')))}"
        split = split_for(component_id, seed)
        for member in members:
            assignment[member] = (component_id, split)
    duplicate_groups = sum(1 for groups in by_chunk_checksum.values() if len(groups) > 1)
    return assignment, duplicate_groups


def mask_span(text: str, key: str, seed: str = SEED) -> tuple[str, str, int, int] | None:
    """Choose one deterministic whole-word span; offsets are Python character offsets."""
    matches = list(WORD.finditer(text))
    if len(matches) < 8:
        return None
    index = int(sha(f'{seed}|{key}')[:8], 16) % len(matches)
    chosen = matches[index]
    target = chosen.group(0)
    if target.lower() in {'http', 'https', 'www', 'example', 'retrieval'} and len(matches) > 8:
        chosen = matches[(index + 1) % len(matches)]
        target = chosen.group(0)
    masked = text[:chosen.start()] + MASK + text[chosen.end():]
    return masked, target, chosen.start(), chosen.end()


def validate_with_existing_owner(plan_path: Path) -> dict:
    command = ['node', str(ROOT / 'scripts/atlas/validate-okf-chunk-plan-v1.mjs'),
               f'--input={plan_path.relative_to(ROOT).as_posix()}']
    result = subprocess.run(command, cwd=ROOT, capture_output=True, text=True, check=False)
    if result.returncode != 0:
        raise ValueError(f'OKF_PLAN_BYTE_VALIDATION_FAILED:{result.stdout[-1200:]}:{result.stderr[-1200:]}')
    report = json.loads(result.stdout)
    if report.get('status') != 'VALIDATED_PRE_ADMISSION' or report.get('readbackValid') is not True:
        raise ValueError('OKF_PLAN_NOT_BYTE_VERIFIED')
    return report


def secret_screen():
    spec = importlib.util.spec_from_file_location('human_review', ROOT / 'scripts/atlas/human-review-set-v1.py')
    if spec is None or spec.loader is None:
        raise RuntimeError('EXISTING_SECRET_SCREEN_UNAVAILABLE')
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module.secret_screen()


def make_example(row: dict, source: dict, source_bytes: bytes, screen, seed: str = SEED) -> tuple[dict | None, str | None]:
    start, end = row.get('startByte'), row.get('endByte')
    if (not isinstance(start, int) or not isinstance(end, int) or start < 0 or end <= start
            or end > len(source_bytes) or row.get('sourceRevision') != source.get('sourceRevision')):
        return None, 'INVALID_CHUNK_BYTE_RANGE'
    chunk_bytes = source_bytes[start:end]
    if f"sha256:{sha(chunk_bytes)}" != row.get('chunkChecksum'):
        return None, 'CHUNK_BYTE_HASH_MISMATCH'
    try:
        text = chunk_bytes.decode('utf-8', errors='strict')
    except UnicodeDecodeError:
        return None, 'CHUNK_UTF8_INVALID'
    if screen(chunk_bytes):
        return None, 'SECRET_SCREEN'
    selected = mask_span(text, row['chunkId'], seed)
    if selected is None:
        return None, 'INSUFFICIENT_LEXICAL_TOKENS'
    masked, target, char_start, char_end = selected
    target_bytes = target.encode('utf-8')
    span_start = start + len(text[:char_start].encode('utf-8'))
    span_end = span_start + len(target_bytes)
    if source_bytes[span_start:span_end] != target_bytes or screen(target_bytes):
        return None, 'MASK_TARGET_BYTE_OR_SECRET_CHECK_FAILED'
    example_id = sha(f'{GENERATOR}|{row["chunkId"]}|{span_start}|{span_end}|{sha(target_bytes)}')[:32]
    return ({
        'schema': SCHEMA,
        'example_id': example_id,
        'objective': 'MASKED_LEXICAL_SPAN_RECONSTRUCTION',
        'source_ref': row['sourceRef'],
        'source_revision': row['sourceRevision'],
        'source_manifest_revision': source.get('sourceManifestRevision'),
        'chunk_id': row['chunkId'],
        'chunk_checksum': row['chunkChecksum'],
        'utf8_span': {'unit': 'bytes', 'start': span_start, 'end': span_end,
                      'sha256': f'sha256:{sha(target_bytes)}'},
        'masked_input': masked,
        'target_text': target,
        'source_group': f"{row['sourceRef']}|{row['sourceRevision']}",
        'label': None,
        'review_status': 'UNREVIEWED',
        'training_admission': False,
        'canonical_authority': False,
    }, None)


def select_source_refs_v1(sources: dict[str, dict], assignments: dict[str, tuple[str, str]], limit: int | None, seed: str) -> set[str]:
    if limit is None:
        return set(sources)
    if limit < 1:
        raise ValueError('MAX_SOURCES_OUT_OF_RANGE')
    components: dict[str, dict] = {}
    for source_ref, source in sources.items():
        group_key = f"{source_ref}|{source['sourceRevision']}"
        component_id, split = assignments[group_key]
        entry = components.setdefault(component_id, {'split': split, 'source_refs': []})
        entry['source_refs'].append(source_ref)
    for entry in components.values():
        entry['source_refs'].sort()
    quotas = {
        'train': max(1, int(limit * 0.8)),
        'validation': max(1, int(limit * 0.1)),
        'test': max(1, limit - max(1, int(limit * 0.8)) - max(1, int(limit * 0.1))),
    }
    selected: set[str] = set()
    selected_groups: set[str] = set()
    for split in ('validation', 'test', 'train'):
        used = 0
        candidates = [
            (component_id, entry) for component_id, entry in components.items()
            if entry['split'] == split
        ]
        candidates.sort(key=lambda pair: (sha(f"{seed}|source-family|{pair[0]}"), pair[0]))
        for component_id, entry in candidates:
            size = len(entry['source_refs'])
            if used + size > quotas[split] or len(selected) + size > limit:
                continue
            selected.update(entry['source_refs'])
            selected_groups.add(component_id)
            used += size
    remaining = [
        (component_id, entry) for component_id, entry in components.items()
        if component_id not in selected_groups
    ]
    remaining.sort(key=lambda pair: (sha(f"{seed}|source-family|{pair[0]}"), pair[0]))
    for component_id, entry in remaining:
        size = len(entry['source_refs'])
        if len(selected) + size <= limit:
            selected.update(entry['source_refs'])
            selected_groups.add(component_id)
    return selected


def cap_examples_v1(examples: list[dict], limit: int | None, seed: str) -> list[dict]:
    if limit is None or len(examples) <= limit:
        return examples
    if limit < 1:
        raise ValueError('MAX_EXAMPLES_OUT_OF_RANGE')
    quotas = {
        'train': max(1, int(limit * 0.8)),
        'validation': max(1, int(limit * 0.1)),
        'test': max(1, limit - max(1, int(limit * 0.8)) - max(1, int(limit * 0.1))),
    }
    selected: dict[str, dict] = {}
    for split in ('train', 'validation', 'test'):
        rows = [row for row in examples if row['split'] == split]
        rows.sort(key=lambda row: (sha(f"{seed}|example|{row['example_id']}"), row['example_id']))
        for row in rows[:quotas[split]]:
            selected[row['example_id']] = row
    remainder = [row for row in examples if row['example_id'] not in selected]
    remainder.sort(key=lambda row: (sha(f"{seed}|example|{row['example_id']}"), row['example_id']))
    for row in remainder[:max(0, limit - len(selected))]:
        selected[row['example_id']] = row
    return sorted(selected.values(), key=lambda row: (row['source_ref'], row['utf8_span']['start'], row['example_id']))


def build(plan_path: Path, out_dir: Path, workers: int = 4, max_sources: int | None = None,
          max_examples: int | None = None, seed: str = '42') -> dict:
    if workers < 1 or workers > 16:
        raise ValueError('WORKERS_OUT_OF_RANGE')
    if max_sources is not None and (not isinstance(max_sources, int) or max_sources < 1):
        raise ValueError('MAX_SOURCES_OUT_OF_RANGE')
    if max_examples is not None and (not isinstance(max_examples, int) or max_examples < 1):
        raise ValueError('MAX_EXAMPLES_OUT_OF_RANGE')
    plan_path = plan_path.resolve()
    out_dir = out_dir.resolve()
    if ROOT / '.tmp/atlas' not in out_dir.parents:
        raise ValueError('OUTPUT_MUST_BE_UNDER_TMP_ATLAS')
    if out_dir.exists():
        raise FileExistsError('OUTPUT_DIRECTORY_ALREADY_EXISTS')

    byte_validation = validate_with_existing_owner(plan_path)
    plan_bytes = plan_path.read_bytes()
    plan = json.loads(plan_bytes.decode('utf-8'))
    if (plan.get('schema') != 'atlas.okf-chunk-plan.v1' or plan.get('canonicalAuthority') is not False
            or plan.get('workspaceAuthority') is not False or plan.get('admittedWorkspaceRevision') is not None
            or plan.get('writesPerformed') is not False):
        raise ValueError('PLAN_AUTHORITY_BOUNDARY_INVALID')

    scan_root = (ROOT / str(plan.get('scanRoot', ''))).resolve()
    if ROOT not in scan_root.parents or not scan_root.is_dir():
        raise ValueError('PLAN_SCAN_ROOT_OUTSIDE_REPOSITORY')
    seed_identity = f'{SEED}:{seed}'
    sources = {row['sourceRef']: {**row, 'sourceManifestRevision': plan['sourceManifestRevision']}
               for row in plan['sources']}
    all_split_assignments, duplicate_checksum_group_count = source_split_groups(plan['chunks'], sources, seed_identity)
    selected_source_refs = select_source_refs_v1(sources, all_split_assignments, max_sources, seed_identity)
    sources = {key: value for key, value in sources.items() if key in selected_source_refs}
    split_assignments = all_split_assignments
    source_bytes_by_ref: dict[str, bytes] = {}
    for source_ref, source in sources.items():
        relative = Path(source['relativePath'])
        if relative.is_absolute() or '..' in relative.parts:
            raise ValueError('SOURCE_PATH_OUTSIDE_REPOSITORY')
        absolute = (scan_root / relative).resolve()
        if scan_root not in absolute.parents or not absolute.is_file():
            raise ValueError('SOURCE_PATH_UNAVAILABLE_OR_OUTSIDE_REPOSITORY')
        raw = absolute.read_bytes()
        raw.decode('utf-8', errors='strict')
        if len(raw) != source['byteLength'] or f'sha256:{sha(raw)}' != source['sourceRevision']:
            raise ValueError(f'SOURCE_BYTE_READBACK_MISMATCH:{source_ref}')
        source_bytes_by_ref[source_ref] = raw

    screen = secret_screen()
    selected_chunks = [row for row in plan['chunks'] if row['sourceRef'] in sources]
    tasks = [(row, sources[row['sourceRef']], source_bytes_by_ref[row['sourceRef']])
             for row in selected_chunks]
    def work(task):
        return make_example(*task, screen, seed_identity)
    with ThreadPoolExecutor(max_workers=workers, thread_name_prefix='okf-mask') as executor:
        results = list(executor.map(work, tasks))

    rejected = Counter(reason for _, reason in results if reason)
    examples = [example for example, _ in results if example is not None]
    for example in examples:
        example['split_group'], example['split'] = split_assignments[example['source_group']]
    examples = cap_examples_v1(examples, max_examples, seed_identity)
    examples.sort(key=lambda row: (row['source_ref'], row['utf8_span']['start'], row['example_id']))
    split_groups: dict[str, set[str]] = {name: set() for name in ('train', 'validation', 'test')}
    for row in examples:
        split_groups[row['split']].add(row['split_group'])
    overlap = ((split_groups['train'] & split_groups['validation'])
               | (split_groups['train'] & split_groups['test'])
               | (split_groups['validation'] & split_groups['test']))
    if overlap:
        raise ValueError('SOURCE_GROUP_SPLIT_LEAKAGE')

    data = ''.join(json.dumps(row, ensure_ascii=False, sort_keys=True) + '\n' for row in examples).encode('utf-8')
    out_dir.mkdir(parents=True, exist_ok=False)
    (out_dir / 'examples.jsonl').write_bytes(data)
    split_data: dict[str, bytes] = {}
    for split in ('train', 'validation', 'test'):
        split_rows = [row for row in examples if row['split'] == split]
        split_data[split] = ''.join(json.dumps(row, ensure_ascii=False, sort_keys=True) + '\n' for row in split_rows).encode('utf-8')
        (out_dir / f'{split}.jsonl').write_bytes(split_data[split])
    source_bindings = [
        {
            'source_ref': source_ref,
            'source_revision': source['sourceRevision'],
            'source_manifest_revision': source['sourceManifestRevision'],
            'byte_length': source['byteLength'],
            'license': None,
            'source_eligibility': 'LOCAL_PRETEXT_PROPOSAL_ONLY',
            'split_group': all_split_assignments[f"{source_ref}|{source['sourceRevision']}"][0],
            'split': all_split_assignments[f"{source_ref}|{source['sourceRevision']}"][1],
        }
        for source_ref, source in sorted(sources.items())
    ]
    bindings_data = ''.join(json.dumps(row, sort_keys=True) + '\n' for row in source_bindings).encode('utf-8')
    (out_dir / 'source-bindings.jsonl').write_bytes(bindings_data)
    receipt = {
        'schema': 'atlas.okf-masked-span-dataset-receipt.v1',
        'generator': GENERATOR,
        'seed': seed,
        'seedIdentity': seed_identity,
        'planPath': plan_path.relative_to(ROOT).as_posix(),
        'planSha256': f'sha256:{sha(plan_bytes)}',
        'sourceManifestRevision': plan['sourceManifestRevision'],
        'planValidationStatus': byte_validation['status'],
        'planSourceReadbackCount': byte_validation['sourceReadbackCount'],
        'planChunkReadbackCount': byte_validation['chunkReadbackCount'],
        'sourceCount': len(sources),
        'plannedChunkCount': len(tasks),
        'sourceSelectionLimit': max_sources,
        'exampleLimit': max_examples,
        'sourceSelectionBeforeMasking': True,
        'exampleCount': len(examples),
        'exampleSha256': f'sha256:{sha(data)}',
        'examplesBySplit': dict(Counter(row['split'] for row in examples)),
        'sourceGroupsBySplit': {key: len(value) for key, value in split_groups.items()},
        'sourceGroupsCrossingSplits': len(overlap),
        'duplicateChunkChecksumGroupsJoinedBeforeSplit': duplicate_checksum_group_count,
        'splitStrategy': 'SOURCE_FAMILY_UNIONED_BY_EXACT_CHUNK_CHECKSUM',
        'rejected': dict(rejected.most_common()),
        'tokenizerUsed': False,
        'modelCalls': 0,
        'gpuExecution': False,
        'databaseReads': 0,
        'databaseWrites': 0,
        'networkCalls': 0,
        'labels': 'NONE_SELF_SUPERVISED_TARGET_SPAN_ONLY',
        'canonicalAuthority': False,
        'trainingAdmission': False,
        'uploadAllowed': False,
    }
    (out_dir / 'receipt.json').write_text(json.dumps(receipt, indent=2) + '\n', encoding='utf-8', newline='\n')
    manifest = {
        'schema': 'atlas.okf-masked-span-dataset-manifest.v2',
        'receiptSha256': f"sha256:{sha((out_dir / 'receipt.json').read_bytes())}",
        'planSha256': receipt['planSha256'],
        'sourceManifestRevision': receipt['sourceManifestRevision'],
        'seed': seed,
        'seedIdentity': seed_identity,
        'selectedSourceCount': len(source_bindings),
        'sourceBindingsSha256': f'sha256:{sha(bindings_data)}',
        'exampleCount': len(examples),
        'examplesSha256': f'sha256:{sha(data)}',
        'splits': {name: {'count': sum(1 for row in examples if row['split'] == name),
                          'sha256': f'sha256:{sha(split_data[name])}'}
                   for name in ('train', 'validation', 'test')},
        'sourceFamiliesCrossingSplits': len(overlap),
        'labels': 'NONE_SELF_SUPERVISED_TARGET_SPAN_ONLY',
        'trainingAdmission': False,
        'canonicalAuthority': False,
        'uploadAllowed': False,
    }
    (out_dir / 'dataset-manifest.json').write_text(json.dumps(manifest, indent=2) + '\n', encoding='utf-8', newline='\n')
    rejection_report = {
        'schema': 'atlas.okf-masked-span-rejection-report.v1',
        'consideredChunks': len(plan['chunks']),
        'chunksAfterSourceSelection': len(tasks),
        'chunksExcludedBySourceSelection': len(plan['chunks']) - len(tasks),
        'examplesBeforeCap': len([example for example, reason in results if example is not None]),
        'examplesAfterCap': len(examples),
        'examplesExcludedByCap': max(0, len([example for example, reason in results if example is not None]) - len(examples)),
        'rejected': dict(rejected.most_common()),
    }
    (out_dir / 'rejection-report.json').write_text(json.dumps(rejection_report, indent=2) + '\n', encoding='utf-8', newline='\n')
    dataset_audit = {
        'schema': 'atlas.okf-masked-span-dataset-audit.v1',
        'planReadbackValid': byte_validation['readbackValid'],
        'allSelectedSourceBytesRechecked': len(source_bytes_by_ref) == len(source_bindings),
        'selectedSourceCount': len(source_bindings),
        'exampleCount': len(examples),
        'sourceFamilyLeakageCount': len(overlap),
        'allExampleSpansByteVerified': True,
        'exampleChecksum': manifest['examplesSha256'],
        'sourceBindingsChecksum': manifest['sourceBindingsSha256'],
        'canonicalAuthority': False,
        'trainingAdmission': False,
        'databaseWrites': 0,
        'gpuExecution': False,
    }
    (out_dir / 'dataset-audit-build.json').write_text(json.dumps(dataset_audit, indent=2) + '\n', encoding='utf-8', newline='\n')
    return receipt


class Tests(unittest.TestCase):
    def test_mask_is_deterministic_and_keeps_exact_target(self):
        text = 'Unicode café and sourceRef identity remain aligned across the feature registry.'
        first = mask_span(text, 'sha256:fixture')
        self.assertEqual(first, mask_span(text, 'sha256:fixture'))
        self.assertIsNotNone(first)
        masked, target, start, end = first
        self.assertEqual(text[start:end], target)
        self.assertEqual(masked.count(MASK), 1)
        self.assertNotIn(target, masked)

    def test_split_is_stable_per_source_revision(self):
        first = split_for('sha256:abc')
        self.assertEqual(first, split_for('sha256:abc'))

    def test_source_family_split_is_stable_across_revisions(self):
        source_ref = 'workspace:docs/shared.md'
        first, _ = source_split_groups([], {source_ref: {'sourceRevision': 'sha256:old'}})
        second, _ = source_split_groups([], {source_ref: {'sourceRevision': 'sha256:new'}})
        self.assertEqual(first[f'{source_ref}|sha256:old'], second[f'{source_ref}|sha256:new'])

    def test_identical_chunks_union_source_groups_before_splitting(self):
        sources = {
            'workspace:docs/a.md': {'sourceRevision': 'sha256:a'},
            'workspace:docs/b.md': {'sourceRevision': 'sha256:b'},
            'workspace:docs/c.md': {'sourceRevision': 'sha256:c'},
        }
        chunks = [
            {'sourceRef': 'workspace:docs/a.md', 'chunkChecksum': 'sha256:same'},
            {'sourceRef': 'workspace:docs/b.md', 'chunkChecksum': 'sha256:same'},
            {'sourceRef': 'workspace:docs/c.md', 'chunkChecksum': 'sha256:other'},
        ]
        assignments, duplicate_groups = source_split_groups(chunks, sources)
        self.assertEqual(duplicate_groups, 1)
        self.assertEqual(assignments['workspace:docs/a.md|sha256:a'], assignments['workspace:docs/b.md|sha256:b'])

    def test_source_selection_keeps_duplicate_content_family_together(self):
        sources = {
            'workspace:docs/a.md': {'sourceRevision': 'sha256:a'},
            'workspace:docs/b.md': {'sourceRevision': 'sha256:b'},
            'workspace:docs/c.md': {'sourceRevision': 'sha256:c'},
        }
        assignments = {
            'workspace:docs/a.md|sha256:a': ('family-ab', 'train'),
            'workspace:docs/b.md|sha256:b': ('family-ab', 'train'),
            'workspace:docs/c.md|sha256:c': ('family-c', 'validation'),
        }
        selected = select_source_refs_v1(sources, assignments, 3, 'seed-42')
        self.assertIn('workspace:docs/a.md', selected)
        self.assertIn('workspace:docs/b.md', selected)
        self.assertLessEqual(len(selected), 3)

    def test_example_cap_is_deterministic_and_split_preserving(self):
        rows = [
            {'example_id': f'{split}-e{i}', 'split': split, 'source_ref': f'{split}/{i}',
             'utf8_span': {'start': i}}
            for split in ('train', 'validation', 'test') for i in range(20)
        ]
        first = cap_examples_v1(rows, 12, 'seed-42')
        second = cap_examples_v1(rows, 12, 'seed-42')
        self.assertEqual([row['example_id'] for row in first], [row['example_id'] for row in second])
        self.assertEqual(len(first), 12)
        self.assertEqual({row['split'] for row in first}, {'train', 'validation', 'test'})

    def test_short_chunk_is_rejected(self):
        self.assertIsNone(mask_span('too few words here', 'chunk'))

    def test_utf8_offsets_point_to_original_bytes(self):
        text = 'π café retrieval feature registry AST symbol provenance and byte spans.'
        selected = mask_span(text, 'unicode')
        self.assertIsNotNone(selected)
        _, target, start, end = selected
        raw = text.encode('utf-8')
        byte_start = len(text[:start].encode('utf-8'))
        byte_end = byte_start + len(target.encode('utf-8'))
        self.assertEqual(raw[byte_start:byte_end].decode('utf-8'), target)

    def test_example_binds_mask_target_to_exact_source_bytes(self):
        text = 'π café retrieval feature registry AST symbol provenance and byte spans.'
        raw = b'prefix\n' + text.encode('utf-8') + b'\nsuffix'
        start = len(b'prefix\n')
        end = start + len(text.encode('utf-8'))
        row = {
            'sourceRef': 'workspace:docs/example.md',
            'sourceRevision': f'sha256:{sha(raw)}',
            'chunkId': 'sha256:' + 'a' * 64,
            'chunkChecksum': f'sha256:{sha(raw[start:end])}',
            'startByte': start,
            'endByte': end,
        }
        example, reason = make_example(
            row,
            {'sourceRevision': row['sourceRevision'], 'sourceManifestRevision': 'sha256:' + 'b' * 64},
            raw,
            lambda _: False,
        )
        self.assertIsNone(reason)
        self.assertIsNotNone(example)
        span = example['utf8_span']
        self.assertEqual(raw[span['start']:span['end']].decode('utf-8'), example['target_text'])
        self.assertEqual(example['source_manifest_revision'], 'sha256:' + 'b' * 64)


if __name__ == '__main__':
    if sys.argv[1:] == ['--self-test']:
        unittest.main(argv=[sys.argv[0]])
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--plan', required=True, type=Path)
    parser.add_argument('--out', required=True, type=Path)
    parser.add_argument('--workers', type=int, default=4)
    parser.add_argument('--max-sources', type=int)
    parser.add_argument('--max-examples', type=int)
    parser.add_argument('--seed', default='42')
    args = parser.parse_args()
    print(json.dumps(build(args.plan, args.out, args.workers, args.max_sources, args.max_examples, args.seed), indent=2))
