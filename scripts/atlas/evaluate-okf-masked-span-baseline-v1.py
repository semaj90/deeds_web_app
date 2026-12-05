#!/usr/bin/env python3
"""Evaluate a deterministic lexical-context baseline on a pinned masked-span dataset.

This is a self-supervised objective baseline, not a neural trainer. It learns token
frequency tables from the train split and measures held-out top-k reconstruction.
It performs no model, GPU, database, or network calls and writes only under .tmp/atlas.
"""
from __future__ import annotations

import argparse
import collections
import hashlib
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
WORD = re.compile(r'(?u)\b[^\W\d_][\w-]{2,}\b')
MASK = '[MASK]'
SCHEMA = 'atlas.okf-masked-span-baseline-evaluation.v1'


def sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def context_keys(masked_input: str) -> list[tuple[str, tuple[str, ...]]]:
    at = masked_input.find(MASK)
    if at < 0 or masked_input.find(MASK, at + len(MASK)) >= 0:
        raise ValueError('EXPECTED_EXACTLY_ONE_MASK')
    left = [m.group(0).lower() for m in WORD.finditer(masked_input[:at])]
    right = [m.group(0).lower() for m in WORD.finditer(masked_input[at + len(MASK):])]
    keys: list[tuple[str, tuple[str, ...]]] = []
    for width in (2, 1):
        lctx, rctx = tuple(left[-width:]), tuple(right[:width])
        if lctx and rctx:
            keys.append((f'left{width}_right{width}', lctx + ('<MASK>',) + rctx))
    if left:
        keys.append(('left2', tuple(left[-2:])))
    if right:
        keys.append(('right2', tuple(right[:2])))
    return keys


def ranked(counter: collections.Counter[str], k: int) -> list[str]:
    return [word for word, _ in sorted(counter.items(), key=lambda item: (-item[1], item[0]))[:k]]


def load_dataset(dataset_dir: Path) -> tuple[dict, list[dict], str]:
    receipt_path = dataset_dir / 'receipt.json'
    examples_path = dataset_dir / 'examples.jsonl'
    receipt_bytes = receipt_path.read_bytes()
    receipt = json.loads(receipt_bytes.decode('utf-8'))
    data = examples_path.read_bytes()
    if receipt.get('schema') != 'atlas.okf-masked-span-dataset-receipt.v1':
        raise ValueError('UNSUPPORTED_DATASET_RECEIPT')
    if receipt.get('canonicalAuthority') is not False or receipt.get('trainingAdmission') is not False:
        raise ValueError('DATASET_AUTHORITY_BOUNDARY_INVALID')
    if receipt.get('uploadAllowed') is not False or receipt.get('databaseWrites') != 0:
        raise ValueError('DATASET_WRITE_BOUNDARY_INVALID')
    data_sha = f'sha256:{sha(data)}'
    if data_sha != receipt.get('exampleSha256'):
        raise ValueError('DATASET_CHECKSUM_MISMATCH')
    rows: list[dict] = []
    seen: set[str] = set()
    for line_no, line in enumerate(data.splitlines(), 1):
        row = json.loads(line.decode('utf-8'))
        if row.get('schema') != 'atlas.okf-masked-span-example.v1' or row.get('objective') != 'MASKED_LEXICAL_SPAN_RECONSTRUCTION':
            raise ValueError(f'EXAMPLE_SCHEMA_INVALID:{line_no}')
        if row.get('label') is not None or row.get('training_admission') is not False:
            raise ValueError(f'EXAMPLE_LABEL_OR_ADMISSION_INVALID:{line_no}')
        if row.get('example_id') in seen:
            raise ValueError(f'DUPLICATE_EXAMPLE_ID:{line_no}')
        seen.add(row['example_id'])
        if not row.get('target_text') or row.get('split') not in ('train', 'validation', 'test'):
            raise ValueError(f'EXAMPLE_FIELDS_INVALID:{line_no}')
        context_keys(row['masked_input'])
        rows.append(row)
    if len(rows) != receipt.get('exampleCount'):
        raise ValueError('EXAMPLE_COUNT_MISMATCH')
    return receipt, rows, data_sha


def evaluate(rows: list[dict]) -> dict:
    train = [row for row in rows if row['split'] == 'train']
    split_sets = {split: {row['split_group'] for row in rows if row['split'] == split}
                  for split in ('train', 'validation', 'test')}
    if ((split_sets['train'] & split_sets['validation']) or
            (split_sets['train'] & split_sets['test']) or
            (split_sets['validation'] & split_sets['test'])):
        raise ValueError('SPLIT_GROUP_LEAKAGE')

    global_counts: collections.Counter[str] = collections.Counter()
    contexts: dict[str, dict[tuple[str, ...], collections.Counter[str]]] = {
        'left2_right2': collections.defaultdict(collections.Counter),
        'left1_right1': collections.defaultdict(collections.Counter),
        'left2': collections.defaultdict(collections.Counter),
        'right2': collections.defaultdict(collections.Counter),
    }
    for row in train:
        target = row['target_text'].casefold()
        global_counts[target] += 1
        for level, key in context_keys(row['masked_input']):
            contexts[level][key][target] += 1

    results = {}
    for split in ('validation', 'test'):
        examples = [row for row in rows if row['split'] == split]
        per_level = {}
        for level in contexts:
            covered = correct1 = correct5 = 0
            for row in examples:
                target = row['target_text'].casefold()
                keys = dict(context_keys(row['masked_input']))
                counter = contexts[level].get(keys.get(level, ()), collections.Counter())
                if counter:
                    covered += 1
                    guesses = ranked(counter, 5)
                else:
                    guesses = ranked(global_counts, 5)
                correct1 += bool(guesses and guesses[0] == target)
                correct5 += target in guesses
            n = len(examples)
            per_level[level] = {
                'top1Accuracy': round(correct1 / n, 6) if n else None,
                'top5Accuracy': round(correct5 / n, 6) if n else None,
                'exactContextCoverage': round(covered / n, 6) if n else None,
                'exampleCount': n,
            }
        # Frequency-only reference uses training vocabulary and no context.
        vocab_top5 = ranked(global_counts, 5)
        per_level['train_frequency_only'] = {
            'top1Accuracy': round(sum(row['target_text'].casefold() == (vocab_top5[0] if vocab_top5 else '') for row in examples) / len(examples), 6) if examples else None,
            'top5Accuracy': round(sum(row['target_text'].casefold() in vocab_top5 for row in examples) / len(examples), 6) if examples else None,
            'exactContextCoverage': 0.0,
            'exampleCount': len(examples),
        }
        results[split] = per_level

    return {
        'trainExampleCount': len(train),
        'trainingVocabularySize': len(global_counts),
        'contextPatternCounts': {key: len(value) for key, value in contexts.items()},
        'metrics': results,
        'interpretation': 'VALIDATION_AND_TEST_ONLY_COUNT_BASELINE_NO_NEURAL_WEIGHTS_OR_PROMOTION',
    }


def run(dataset_dir: Path, out_path: Path) -> dict:
    dataset_dir = dataset_dir.resolve()
    out_path = out_path.resolve()
    if ROOT / '.tmp/atlas' not in out_path.parents:
        raise ValueError('OUTPUT_MUST_BE_UNDER_TMP_ATLAS')
    if out_path.exists():
        raise FileExistsError('OUTPUT_FILE_ALREADY_EXISTS')
    receipt, rows, data_sha = load_dataset(dataset_dir)
    report = {
        'schema': SCHEMA,
        'datasetReceiptSha256': f'sha256:{sha((dataset_dir / "receipt.json").read_bytes())}',
        'datasetExamplesSha256': data_sha,
        'supersedes': '.tmp/atlas/okf-masked-span-ssl01-baseline-20261205.json',
        'sourceManifestRevision': receipt['sourceManifestRevision'],
        'planSha256': receipt['planSha256'],
        'evaluation': evaluate(rows),
        'databaseReads': 0,
        'databaseWrites': 0,
        'modelCalls': 0,
        'gpuExecution': False,
        'canonicalAuthority': False,
        'trainingAdmission': False,
        'uploadAllowed': False,
        'reportPath': out_path.relative_to(ROOT).as_posix(),
    }
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(report, indent=2, sort_keys=True) + '\n', encoding='utf-8', newline='\n')
    return report


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--dataset', required=True, type=Path)
    parser.add_argument('--out', required=True, type=Path)
    args = parser.parse_args()
    print(json.dumps(run(args.dataset, args.out), indent=2))
