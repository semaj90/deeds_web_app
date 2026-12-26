"""Human-gradable task/code relevance set over the whole tracked repo (PROPOSAL_ONLY).

Same task groups and splits as v1. Candidates are BM25 over 60-line code windows,
at most two per file, stored in retrieval-rank order (the v1 scorer reads order as
rank). The checklist shows them in a neutral order without scores.

  build (default)          writes the v2 jsonl and checklist; never overwrites
  --import CHECKLIST.md    reads typed grades into a new *-graded.jsonl
"""
from __future__ import annotations

import argparse
import collections
import hashlib
import json
import math
import re
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
REPORTS = ROOT / 'docs' / 'reports'
V1 = REPORTS / 'reviewed-task-eval-set-v1.jsonl'
OUT = REPORTS / 'reviewed-task-eval-set-v2.jsonl'
SHEET = REPORTS / 'reviewed-task-eval-checklist-v2.md'
EXT = ('.ts', '.mts', '.mjs', '.js', '.py', '.svelte', '.go', '.sql', '.cpp', '.h', '.ps1')
SKIP = re.compile(r'(^|/)([^/]*(backup|archive)[^/]*|\.phase[^/]*|deeds_labs|docs|openspec|static|build|'
                  r'node_modules|vendor|\.tmp)(/|$)|\.min\.|\.d\.ts$|\.bak', re.I)
STOP = set('the and for with from that this not are was can only its into when then than must should '
           'have has one any all per use using used before after still open task done add new run'.split())
TOP, PER_FILE, WINDOW, STEP = 10, 2, 60, 50


def sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def tokens(text: str) -> list[str]:
    out = []
    for word in re.findall(r'[A-Za-z_][A-Za-z0-9_]{2,}', text):
        low = word.lower()
        parts = [p.lower() for p in re.findall(r'[A-Z]?[a-z]+|[A-Z]+(?![a-z])|\d+', word)]
        out.append(low)
        if len(parts) > 1:
            out.extend(p for p in parts if len(p) > 2)
    return [t for t in out if t not in STOP]


def full_task(row: dict) -> tuple[str, str]:
    """The task bullet plus its indented continuation lines, from the current file."""
    path = next((p for p in (ROOT / base / row['sourceRef'] for base in ('', 'sveltekit-frontend', 'legal'))
                 if p.is_file()), None)
    if path is None:
        return row['queryText'], 'EXPORT_TEXT_TASK_FILE_MISSING'
    line = int(row['taskId'].rsplit(':L', 1)[1])
    lines = path.read_text(encoding='utf-8', errors='replace').splitlines()
    head = row['queryText'][:60].strip()
    hits = [i for i, t in enumerate(lines) if head and head[:40] in t]
    if not hits:
        return row['queryText'], 'EXPORT_TEXT_TASK_LINE_NOT_FOUND'
    start = min(hits, key=lambda i: abs(i - (line - 1)))
    block = [lines[start]]
    for text in lines[start + 1:start + 40]:
        if not text.strip() or re.match(r'\s*([-*] |#|\|)', text) or not text.startswith((' ', '\t')):
            break
        block.append(text)
    text = ' '.join(t.strip() for t in block)
    return re.sub(r'^[-*]\s*(\[.\]\s*)?', '', text), 'CURRENT_FILE'


def corpus():
    names = subprocess.run(['git', 'ls-files'], cwd=ROOT, capture_output=True, text=True,
                           encoding='utf-8', check=True).stdout.splitlines()
    for ref in names:
        if not ref.endswith(EXT) or SKIP.search(ref) or 'reviewed-task-eval' in ref:
            continue
        path = ROOT / ref
        if not path.is_file() or path.stat().st_size > 600_000:
            continue
        raw = path.read_bytes()
        yield ref, raw, raw.decode('utf-8', errors='replace').splitlines()


def build() -> int:
    if OUT.exists() or SHEET.exists():
        raise SystemExit('OUTPUT_EXISTS: move the old v2 files aside first')
    rows = [json.loads(l) for l in V1.read_text(encoding='utf-8').splitlines() if l.strip()]
    queries = []
    for row in rows:
        text, origin = full_task(row)
        queries.append((row, text, origin, collections.Counter(tokens(f"{row['taskGroupId']} {text}"))))
    vocab = set().union(*(q[3] for q in queries))

    chunks, df, total_len, files = [], collections.Counter(), 0, 0
    for ref, raw, lines in corpus():
        files += 1
        path_tokens = tokens(ref)
        for start in range(0, max(1, len(lines) - (WINDOW - STEP)), STEP):
            body = lines[start:start + WINDOW]
            toks = tokens('\n'.join(body)) + path_tokens
            tf = collections.Counter(t for t in toks if t in vocab)
            if not toks:
                continue
            total_len += len(toks)
            df.update(tf.keys())
            chunks.append((ref, start + 1, start + len(body), len(toks), tf, sha(raw)))
    avg, n = total_len / len(chunks), len(chunks)

    records, sheet = [], [
        '# Task relevance checklist v2 (PROPOSAL_ONLY)', '',
        'Type one grade after each `grade:` — `2` directly answers, `1` partly relevant, `0` irrelevant.',
        'Leave it blank if unsure. A group counts only when all its grades are filled.', '']
    cache: dict[str, list[str]] = {}
    for index, (row, text, origin, terms) in enumerate(queries, 1):
        idf = {t: math.log(1 + (n - df[t] + .5) / (df[t] + .5)) for t in terms if df[t]}
        named = set(re.findall(r'[\w.-]+\.(?:ts|mts|mjs|js|py|svelte|go|sql|cpp|h|ps1)', text))
        scored = []
        for ref, lo, hi, length, tf, revision in chunks:
            score = sum(idf.get(t, 0) * f * 2.2 / (f + 1.2 * (.25 + .75 * length / avg)) for t, f in tf.items() if t in terms)
            if score and ref.rsplit('/', 1)[-1] in named:
                score *= 2
            if score:
                scored.append((score, ref, lo, hi, revision))
        scored.sort(key=lambda s: (-s[0], s[1], s[2]))
        top, used = [], collections.Counter()
        for item in scored:
            if used[item[1]] < PER_FILE:
                used[item[1]] += 1
                top.append(item)
            if len(top) == TOP:
                break
        candidates = []
        for score, ref, lo, hi, revision in top:
            lines = cache.setdefault(ref, (ROOT / ref).read_bytes().decode('utf-8', errors='replace').splitlines())
            span = '\n'.join(lines[lo - 1:hi]).encode('utf-8')
            candidates.append({'chunkId': f'window:{ref}:{lo}-{hi}:{sha(span)[:12]}', 'sourceRef': ref,
                               'startLine': lo, 'endLine': hi, 'sourceRevision': 'sha256:' + revision,
                               'spanSha256': sha(span), 'bm25': round(score, 4),
                               'relevanceLabel': None, 'citationVerified': None})
        record = {**row, 'schema': 'atlas.reviewed-task-eval-row.v2', 'queryText': text,
                  'queryOrigin': origin, 'candidates': candidates,
                  'reviewStatus': 'PENDING_HUMAN_REVIEW', 'abstained': None}
        records.append(record)

        sheet += [f"## {index}. {row['taskGroupId']} ({row['split']})", '', f'> {text}', '']
        for letter, cand in zip('ABCDEFGHIJ', sorted(candidates, key=lambda c: c['spanSha256'])):
            lines = cache[cand['sourceRef']]
            lo, hi = cand['startLine'] - 1, cand['endLine']
            best = max(range(lo, max(lo + 1, hi - 11)),
                       key=lambda i: len(set(tokens('\n'.join(lines[i:i + 12]))) & set(terms)))
            snippet = '\n'.join(t[:140] for t in lines[best:min(best + 12, hi)]).replace('~~~', '~ ~ ~')
            sheet += [f"**{letter}** `{cand['sourceRef']}:{cand['startLine']}-{cand['endLine']}`",
                      '', '~~~', snippet, '~~~', '', f"grade:  <!-- {index} {cand['spanSha256'][:12]} -->", '']
    OUT.write_text(''.join(json.dumps(r, ensure_ascii=False) + '\n' for r in records), encoding='utf-8')
    SHEET.write_text('\n'.join(sheet) + '\n', encoding='utf-8')
    print(json.dumps({'groups': len(records), 'files': files, 'chunks': len(chunks),
                      'candidates': sum(len(r['candidates']) for r in records),
                      'distinctFiles': len({c['sourceRef'] for r in records for c in r['candidates']}),
                      'taskLineNotFound': sum(r['queryOrigin'] != 'CURRENT_FILE' for r in records)}))
    return 0


def import_grades(sheet: Path, source: Path = OUT) -> int:
    records = [json.loads(l) for l in source.read_text(encoding='utf-8').splitlines() if l.strip()]
    found = re.findall(r'^grade:[ \t]*(\S*)[ \t]*<!-- (\d+) ([0-9a-f]{12}) -->',
                       sheet.read_text(encoding='utf-8'), re.M)
    if any(g not in ('', '0', '1', '2') for g, _, _ in found):
        raise SystemExit('INVALID_GRADE: use 0, 1, 2 or blank')
    grades = {(int(i), digest): int(g) for g, i, digest in found if g}
    for index, record in enumerate(records, 1):
        for cand in record['candidates']:
            cand['relevanceLabel'] = grades.get((index, cand['spanSha256'][:12]))
            # Mechanical check only: the cited lines still hash to what was shown.
            path = ROOT / cand['sourceRef']
            lines = path.read_bytes().decode('utf-8', errors='replace').splitlines() if path.is_file() else []
            span = '\n'.join(lines[cand['startLine'] - 1:cand['endLine']]).encode('utf-8')
            cand['citationVerified'] = sha(span) == cand['spanSha256']
        if all(c['relevanceLabel'] is not None for c in record['candidates']):
            record['reviewStatus'] = 'REVIEWED'
    out = source.with_name(source.stem + '-graded.jsonl')
    with out.open('x', encoding='utf-8') as handle:
        handle.writelines(json.dumps(r, ensure_ascii=False) + '\n' for r in records)
    print(json.dumps({'graded': len(grades), 'reviewedGroups': sum(r['reviewStatus'] == 'REVIEWED' for r in records),
                      'output': out.relative_to(ROOT).as_posix()}))
    return 0


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--import', dest='sheet', type=Path)
    parser.add_argument('--set', dest='source', type=Path, default=OUT)
    args = parser.parse_args()
    raise SystemExit(import_grades(args.sheet, args.source.resolve()) if args.sheet else build())
