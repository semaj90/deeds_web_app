#!/usr/bin/env python3
"""Human review set for EG2 query-to-chunk pairs (schema atlas.eg2-reviewed-pair.v1).

  build   sample current chunks (read-only DB) into candidates.jsonl + review.csv under .tmp/review/
  export  turn a filled review.csv into reviewed_pairs.jsonl, rechecking every approved row

No query or approval is ever pre-filled. Nothing is written to a database or uploaded.
"""
from __future__ import annotations

import argparse
import csv
import hashlib
import importlib.util
import json
import re
import subprocess
import sys
from collections import Counter, defaultdict
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SCHEMA_PATH = ROOT / 'python/atlas_okf_learning_colab/eg2-reviewed-pairs.schema.json'
EXTRACTION_REVISION = 'atlas.human-review-set.v2'
SEED = 'review-set-2026-11-30'
REVIEW_COLUMNS = ('decision', 'anchor', 'anchor_prompt', 'reviewer_id', 'reviewed_at', 'notes')
# Path parts that are never sampled. Everything else tracked by git is considered, whatever its type.
EXCLUDED_PARTS = {'node_modules', 'archive', '.archive', 'backup', 'backups', 'build', 'dist', 'reports', 'vendor'}
# One row per indexed path: whether any chunk exists, and one eligible chunk if there is one.
SQL = r"""BEGIN READ ONLY; SET LOCAL statement_timeout='300s';
WITH eligible AS (
 SELECT DISTINCT ON (relative_path) id::text AS chunk_id, relative_path, symbol, kind AS symbol_kind, content,
        source_revision, workspace_revision, file_content_hash
   FROM codebase_chunk_index
  WHERE source_revision ~ '^(sha256:)?[0-9a-f]{64}$' AND workspace_revision ~ '^(sha256:)?[0-9a-f]{64}$'
    AND file_content_hash IS NOT NULL AND length(content) BETWEEN 300 AND 1600
  ORDER BY relative_path, (btrim(coalesce(symbol, '')) = ''), md5(id::text || '""" + SEED + r"""'))
SELECT json_build_object(
 'indexed', (SELECT coalesce(json_agg(DISTINCT relative_path), '[]') FROM codebase_chunk_index),
 'eligible', (SELECT coalesce(json_agg(e), '[]') FROM eligible e));
ROLLBACK;"""


def file_type(path: str) -> str:
    name = path.rsplit('/', 1)[-1]
    return name.rsplit('.', 1)[-1].lower() if '.' in name.lstrip('.') else '(no extension)'


def tracked_files() -> set[str]:
    out = subprocess.run(['git', 'ls-files', '-z'], cwd=ROOT, capture_output=True, check=True).stdout.decode('utf-8')
    return {p for p in out.split('\0') if p}


GENERATED_PATH = re.compile(
    r'(^|/)(CMakeFiles|build[-_.][^/]*|__pycache__|generated|\.svelte-kit)(/|$)'
    r'|\.pb\.(go|cc|h)$|_pb2(_grpc)?\.pyi?$|_grpc_pb\.(js|d\.ts)$|\.d\.ts$|\.min\.(js|css)$'
    r'|\.(vcxproj|filters|lock)$|(^|/)package-lock\.json$', re.I)
GENERATED_HEADER = re.compile(r'Code generated .{0,80}DO NOT EDIT|@generated|AUTO-?GENERATED FILE|This file (is|was) (auto-?)?generated', re.I)
DIAGNOSTIC_PATH = re.compile(r'(^|/)(logs?|diagnostics?)(/|$)|\.(log|trace)$|ConfigureLog', re.I)
DOC_TYPES = {'md', 'mdx', 'txt', 'rst'}
DATA_TYPES = {'json', 'jsonl', 'ndjson', 'csv', 'tsv', 'yaml', 'yml', 'xml', 'svg', 'toml', 'lock', 'html'}


def artifact_kind(path: str, head: str = '') -> str:
    """Path and header rules only; a heuristic, not a provenance proof."""
    if GENERATED_PATH.search(path) or GENERATED_HEADER.search(head):
        return 'generated'
    if DIAGNOSTIC_PATH.search(path):
        return 'diagnostic'
    kind = file_type(path)
    return 'documentation' if kind in DOC_TYPES else 'data' if kind in DATA_TYPES else 'source'


def content_key(text: str) -> str:
    return sha(' '.join(text.split()).encode())


def split_group(path: str) -> str:
    """Same folder and base name share a split, so foo.ts, foo.spec.ts and foo.test.ts stay together."""
    folder, _, name = path.rpartition('/')
    return f"{folder}/{name.lstrip('.').split('.')[0] or name}"


def byte_span(file_bytes: bytes, content: str) -> tuple[int, int, str] | None:
    """Byte offsets of the chunk in the current file, only when it occurs exactly once."""
    lf = content.replace('\r\n', '\n')
    found = [(file_bytes.find(c), len(c), eol) for c, eol in ((content.encode(), 'AS_STORED'), (lf.replace('\n', '\r\n').encode(), 'CRLF'), (lf.encode(), 'LF'))
             if file_bytes.count(c) == 1]
    if not found:
        return None
    start, length, eol = found[0]
    return start, start + length, eol


def excluded(path: str) -> bool:
    parts = path.split('/')
    return bool(EXCLUDED_PARTS & {x.lower() for x in parts[:-1]}) or parts[-1].startswith('.env')

def sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def bare(value: str) -> str:
    return value.removeprefix('sha256:').lower()


def secret_screen():
    spec = importlib.util.spec_from_file_location('bundle', ROOT / 'scripts/atlas/build-colab-okf-bundle-v1.py')
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    values = mod.local_secret_values()
    return lambda data: bool(mod.PATTERNS.search(data)) or any(v in data for v in values)


def current_file_matches(row: dict) -> bool:
    path = ROOT / row['relative_path']
    if not path.is_file():
        return False
    digest = sha(path.read_bytes())
    return digest == bare(row['source_revision']) == bare(row['file_content_hash'])


def split_for(group: str) -> str:
    bucket = int(sha(f'{SEED}|{group}'.encode())[:8], 16) % 100
    return 'train' if bucket < 70 else 'dev' if bucket < 85 else 'test'


def build(count: int, out_dir: Path, kinds: set[str]) -> int:
    raw = subprocess.run(['docker', 'exec', '-i', 'legal-ai-postgres', 'psql', '-U', 'legal_admin', '-d', 'legal_ai_db',
                          '-qAt', '-v', 'ON_ERROR_STOP=1'], input=SQL.encode(), capture_output=True, check=True).stdout.decode('utf-8')
    data = json.loads(raw[raw.index('{'):raw.rindex('}') + 1])
    tracked = {p for p in tracked_files() if not excluded(p)}
    indexed = set(data['indexed']) & tracked
    rows = [r for r in data['eligible'] if r['relative_path'] in tracked]
    rows.sort(key=lambda r: sha(f"{SEED}|{r['relative_path']}".encode()))
    buckets: dict[tuple, list] = defaultdict(list)
    for r in rows:
        parts = r['relative_path'].split('/')
        buckets[(file_type(r['relative_path']), '/'.join(parts[:-1][:3]))].append(r)
    by_ext: dict[str, list] = defaultdict(list)
    for ext in sorted({k[0] for k in buckets}):
        queue = [buckets[k] for k in sorted(buckets) if k[0] == ext]
        while queue:                       # round robin over directories within one file type
            for bucket in queue:
                by_ext[ext].append(bucket.pop(0))
            queue = [b for b in queue if b]
    ordered = []
    lanes = [by_ext[e] for e in sorted(by_ext)]
    while lanes:                           # then round robin over file types
        for lane in lanes:
            ordered.append(lane.pop(0))
        lanes = [x for x in lanes if x]

    screen = secret_screen()
    picked, rejected, seen_content = [], Counter(), set()
    for r in ordered:
        if len(picked) == count:
            break
        path = r['relative_path']
        if artifact_kind(path) not in kinds:
            rejected['KIND_' + artifact_kind(path).upper()] += 1
            continue
        if not current_file_matches(r):
            rejected['FILE_CHANGED_OR_HASH_MISMATCH'] += 1
            continue
        data = (ROOT / path).read_bytes()
        kind = artifact_kind(path, data[:2048].decode('utf-8', 'replace'))
        span = byte_span(data, r['content'])
        key = content_key(r['content'])
        if kind not in kinds:
            rejected['KIND_' + kind.upper()] += 1
        elif span is None:
            rejected['SPAN_NOT_UNIQUE_IN_FILE'] += 1
        elif key in seen_content:
            rejected['DUPLICATE_CONTENT'] += 1
        elif screen(r['content'].encode()):
            rejected['SECRET_SCREEN'] += 1
        else:
            seen_content.add(key)
            starts_clean = span[0] == 0 or data[span[0] - 1:span[0]] == b'\n'
            ends_clean = span[1] == len(data) or data[span[1]:span[1] + 1] in (b'\n', b'\r') or data[span[1] - 1:span[1]] == b'\n'
            r.update(artifact_kind=kind, byte_start=span[0], byte_end=span[1], span_line_endings=span[2],
                     boundary_status='LINE_ALIGNED' if starts_clean and ends_clean else 'MID_LINE_FRAGMENT',
                     symbol_status='INDEXED_NAME_UNVERIFIED' if (r.get('symbol') or '').strip() else 'UNAVAILABLE',
                     content_key=key)
            picked.append(r)

    out_dir.mkdir(parents=True, exist_ok=False)
    with open(out_dir / 'candidates.jsonl', 'x', encoding='utf-8', newline='\n') as fh:
        for i, r in enumerate(picked, 1):
            r.update(pair_id=f'pair-{i:04d}', group_id=split_group(r['relative_path']), split=split_for(split_group(r['relative_path'])),
                     chunk_sha256=sha(r['content'].encode()))
            fh.write(json.dumps(r, ensure_ascii=False) + '\n')
    with open(out_dir / 'review.csv', 'x', encoding='utf-8-sig', newline='') as fh:
        writer = csv.writer(fh)
        writer.writerow(['pair_id', 'relative_path', 'symbol', 'artifact_kind', 'symbol_status', 'boundary_status', 'byte_start', 'byte_end', 'source_revision', 'chunk_sha256', 'code', *REVIEW_COLUMNS])
        for r in picked:
            # The CODE: prefix stops spreadsheet apps treating leading =, +, - or @ as a formula.
            writer.writerow([r['pair_id'], r['relative_path'], f"symbol: {r['symbol'] or '(none indexed)'}", r['artifact_kind'],
                             r['symbol_status'], r['boundary_status'], r['byte_start'], r['byte_end'], r['source_revision'],
                             r['chunk_sha256'], 'CODE:\n' + r['content'], *[''] * len(REVIEW_COLUMNS)])
    counts = {name: Counter(map(file_type, paths)) for name, paths in (
        ('tracked', tracked), ('indexed', indexed), ('eligible', [r['relative_path'] for r in rows]),
        ('sampled', [r['relative_path'] for r in picked]))}
    coverage = {t: {n: counts[n][t] for n in counts} for t, _ in counts['tracked'].most_common()}
    with open(out_dir / 'coverage.json', 'x', encoding='utf-8') as fh:
        json.dump({'excludedPathParts': sorted(EXCLUDED_PARTS), 'chunkLength': [300, 1600], 'byFileType': coverage}, fh, indent=1)
    print(json.dumps({'eligibleFiles': len(rows), 'picked': len(picked), 'rejectedWhileSampling': dict(rejected),
                      'splits': dict(Counter(r['split'] for r in picked)), 'detectedTypes': len(coverage), 'kinds': sorted(kinds), 'withIndexedSymbol': sum(r['symbol_status'] != 'UNAVAILABLE' for r in picked),
                      'boundary': dict(Counter(r['boundary_status'] for r in picked)),
                      'sampledTypes': len(counts['sampled']),
                      'workspaceRevisions': len({r['workspace_revision'] for r in picked}), 'out': str(out_dir)}, indent=1))
    return 0


def export(review_dir: Path, task_id: str) -> int:
    schema = json.loads(SCHEMA_PATH.read_text(encoding='utf-8'))
    candidates = {r['pair_id']: r for r in map(json.loads, (review_dir / 'candidates.jsonl').read_text(encoding='utf-8').splitlines())}
    with open(review_dir / 'review.csv', encoding='utf-8-sig', newline='') as fh:
        reviews = list(csv.DictReader(fh))
    out, errors, decisions, seen = [], [], Counter(), set()
    for row in reviews:
        pid, decision = row['pair_id'], row['decision'].strip().upper()
        decisions[decision or 'UNREVIEWED'] += 1
        if decision not in ('', 'APPROVE', 'REJECT'):
            errors.append(f'{pid}: decision must be APPROVE or REJECT')
        if decision != 'APPROVE':
            continue
        c = candidates.get(pid)
        anchor, prompt = row['anchor'].strip(), row['anchor_prompt'].strip()
        problems = []
        if c is None or pid in seen:
            problems.append('unknown or repeated pair_id')
        if not anchor or not row['reviewer_id'].strip():
            problems.append('anchor and reviewer_id are required')
        if prompt not in ('SearchQuery', 'CodeRetrieval'):
            problems.append('anchor_prompt must be SearchQuery or CodeRetrieval')
        try:
            when = datetime.fromisoformat(row['reviewed_at'].strip().replace('Z', '+00:00'))
            if when.tzinfo is None:
                problems.append('reviewed_at needs a time zone')
        except ValueError:
            problems.append('reviewed_at must look like 2026-12-01T10:00:00Z')
        if c is not None:
            name = Path(c['relative_path']).name.lower()
            stem = name.split('.')[0]
            if name in anchor.lower() or (len(stem) >= 6 and not stem.startswith('+') and re.search(rf'\b{re.escape(stem)}\b', anchor.lower())):
                problems.append('anchor repeats the file name (answer leak)')
            if sha(c['content'].encode()) != c['chunk_sha256'] or not current_file_matches(c):
                problems.append('source changed since sampling')
            span_bytes = (ROOT / c['relative_path']).read_bytes()[c.get('byte_start', 0):c.get('byte_end', 0)] if (ROOT / c['relative_path']).is_file() else b''
            if content_key(span_bytes.decode('utf-8', 'replace')) != c.get('content_key'):
                problems.append('byte span no longer holds the sampled code')
            if split_for(c['group_id']) != c['split']:
                problems.append('split was edited')
        seen.add(pid)
        if problems:
            errors.append(f'{pid}: ' + '; '.join(problems))
            continue
        record = {'schema': 'atlas.eg2-reviewed-pair.v1', 'pair_id': pid, 'pair_kind': 'repo_query', 'anchor_prompt': prompt,
                  'anchor': anchor, 'positive_title': c['relative_path'], 'positive': c['content'], 'split': c['split'],
                  'group_id': c['group_id'], 'source_ref': c['relative_path'], 'source_revision': c['source_revision'],
                  'workspace_revision': c['workspace_revision'], 'source_sha256': c['file_content_hash'],
                  'chunk_id': c['chunk_id'], 'chunk_sha256': c['chunk_sha256'], 'extraction_revision': EXTRACTION_REVISION,
                  'task_id': task_id, 'review_status': 'APPROVED', 'reviewer_id': row['reviewer_id'].strip(),
                  'reviewed_at': row['reviewed_at'].strip()}
        missing = set(schema['required']) - set(record)
        extra = set(record) - set(schema['properties'])
        if missing or extra:
            errors.append(f'{pid}: schema fields missing={sorted(missing)} extra={sorted(extra)}')
        else:
            out.append(record)
    anchors = Counter(r['anchor'].lower() for r in out)
    errors += [f'duplicate query used {n} times: {a[:60]}' for a, n in anchors.items() if n > 1]
    print(json.dumps({'decisions': dict(decisions), 'approvedValid': len(out), 'splits': dict(Counter(r['split'] for r in out)),
                      'errors': len(errors)}))
    for e in errors[:20]:
        print('  ', e, file=sys.stderr)
    if errors or not out:
        return 1
    with open(review_dir / 'reviewed_pairs.jsonl', 'x', encoding='utf-8', newline='\n') as fh:
        fh.writelines(json.dumps(r, ensure_ascii=False) + '\n' for r in out)
    print(f"wrote {review_dir / 'reviewed_pairs.jsonl'}")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest='command', required=True)
    b = sub.add_parser('build'); b.add_argument('--count', type=int, default=240); b.add_argument('--out', required=True)
    b.add_argument('--include-kinds', default='source', help='comma list of source,documentation,data,diagnostic,generated')
    e = sub.add_parser('export'); e.add_argument('--dir', required=True)
    e.add_argument('--task-id', required=True, help='a real task ID supplied by the operator')
    args = parser.parse_args()
    return build(args.count, Path(args.out).resolve(), set(args.include_kinds.split(','))) if args.command == 'build' else export(Path(args.dir).resolve(), args.task_id)


if __name__ == '__main__':
    raise SystemExit(main())
