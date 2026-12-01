#!/usr/bin/env python3
"""SSL-01/02: audit crawled docs and build heading -> section contrastive examples. Offline and local.

  python scripts/atlas/build-okf-self-supervised-examples-v1.py --out .tmp/review/<new-dir> --tokenizer <tokenizer.json>

These are automatic, unreviewed examples. They are never gold labels and never join the reviewed-pair set.
No database access, no network, no model. License is not recorded by the capture owners, so upload stays off.
"""
from __future__ import annotations

import argparse
import hashlib
import importlib.util
import json
import re
import subprocess
import sys
import unicodedata
import unittest
from collections import Counter, defaultdict
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[2]
SCHEMA = 'atlas.okf-self-supervised-example.v1'
GENERATOR = 'atlas.okf-heading-section.v2'
SEED = 'okf-ssl-2026-11-30'
MIN_CHARS, MAX_CHARS, TOKEN_CAP = 200, 4000, 512
GENERIC_HEADINGS = {
    'overview', 'introduction', 'usage', 'example', 'examples', 'api', 'api reference', 'reference', 'further reading',
    'see also', 'next steps', 'getting started', 'notes', 'summary', 'contents', 'table of contents', 'navigation',
    'resources', 'related', 'changelog', 'description', 'parameters', 'returns', 'options', 'installation', 'docs',
}
NAV_LINE = re.compile(r'^(edit this page( on github)?|llms\.txt|previous|next|on this page|skip to (main )?content|copy( page)?|was this (page )?helpful\??)$', re.I)
VERSION_SEGMENT = re.compile(r'^(v?\d+(\.\d+)*|current|latest|stable|master|main)$', re.I)


def sha(data: bytes | str) -> str:
    return hashlib.sha256(data.encode() if isinstance(data, str) else data).hexdigest()


def squash(text: str) -> str:
    return ' '.join(text.split())


def strip_icons(text: str) -> str:
    """Drop web-page icon glyphs (private-use and zero-width characters), such as heading permalink marks."""
    return ''.join(c for c in text if unicodedata.category(c) != 'Co' and c not in '​‌‍﻿')


def family_of(url: str) -> str:
    """Host and path without version segments, extension or query, so versions of one page share a split."""
    parts = urlsplit(url)
    segments = [s for s in parts.path.split('/') if s and not VERSION_SEGMENT.match(s)]
    if segments:
        segments[-1] = re.sub(r'\.(html?|md|txt)$', '', segments[-1], flags=re.I)
    return '/'.join([parts.netloc.lower().removeprefix('www.'), *segments]).lower()


def markdown_sections(text: str) -> list[tuple[list[str], str]]:
    """ATX headings outside code fences; each section is the body under one heading, heading line removed."""
    sections, path, body, fence = [], [], [], None

    def flush():
        if path and body:
            sections.append(([h for _, h in path], '\n'.join(body).strip()))

    for line in text.replace('\r\n', '\n').split('\n'):
        marker = re.match(r'^\s*(`{3,}|~{3,})', line)
        if marker:
            token = marker.group(1)[0]
            fence = None if fence == token else fence or token
        heading = None if fence else re.match(r'^(#{1,6})\s+(.*?)\s*#*\s*$', line)
        if heading:
            flush()
            body = []
            level, title = len(heading.group(1)), heading.group(2)
            title = squash(re.sub(r'\[([^\]]*)\]\([^)]*\)', r'\1', title).replace('`', '').replace('¶', ''))
            path = [(lv, t) for lv, t in path if lv < level] + [(level, title)]
        else:
            body.append(line)
    flush()
    return sections


def is_navigation(text: str) -> bool:
    lines = [l.strip() for l in text.split('\n') if l.strip()]
    if not lines:
        return True
    if any(NAV_LINE.match(l) for l in lines):
        return True
    link_only = sum(bool(re.fullmatch(r'([-*+]\s*|\d+\.\s*)?!?\[[^\]]*\]\([^)]*\)[.,]?', l)) for l in lines)
    short = sum(len(l.split()) <= 3 for l in lines)
    return link_only / len(lines) > 0.4 or (len(lines) >= 6 and short / len(lines) > 0.7)


def candidate(title: str, headings: list[str], body: str) -> tuple[str | None, str | None, str]:
    """Returns (anchor, positive, '') or (None, None, reason)."""
    title, body = strip_icons(title or ''), strip_icons(body)
    headings = [squash(strip_icons(h)) for h in headings if squash(strip_icons(h))]
    if not headings:
        return None, None, 'NO_HEADING'
    leaf = headings[-1]
    if leaf.lower().strip(' :?!.') in GENERIC_HEADINGS:
        return None, None, 'GENERIC_HEADING'
    lines = body.split('\n')
    while lines and squash(lines[0].lstrip('# ')).lower() in {h.lower() for h in headings} | {''}:
        lines.pop(0)
    positive = '\n'.join(lines).strip()
    if len(positive) < MIN_CHARS:
        return None, None, 'SECTION_TOO_SHORT'
    if len(positive) > MAX_CHARS:
        return None, None, 'SECTION_TOO_LONG'
    if is_navigation(positive):
        return None, None, 'NAVIGATION_OR_LINK_LIST'
    page = squash(re.split(r'\s+[|•·—�-]\s+', title or '')[0])
    trail = [h for h in headings if h.lower() != page.lower()]
    anchor = ' > '.join(([page] if page else []) + trail)
    if len(re.findall(r'[A-Za-z]{2,}', anchor)) < 2:
        return None, None, 'ANCHOR_TOO_SHORT'
    # If the section repeats the heading word for word, retrieving it needs no understanding.
    if len(leaf) >= 8 and leaf.lower() in squash(positive).lower():
        return None, None, 'ANCHOR_LEAKS_INTO_POSITIVE'
    return anchor, positive, ''


def split_of(group: str) -> str:
    bucket = int(sha(f'{SEED}:{group}')[:8], 16) % 10
    return 'test' if bucket == 0 else 'validation' if bucket == 1 else 'train'


def assign_groups(rows: list[dict]) -> None:
    """Union families that share identical positive text, then split by the resulting group."""
    parent: dict[str, str] = {}

    def find(x):
        parent.setdefault(x, x)
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    by_content = defaultdict(set)
    for r in rows:
        by_content[r['positive_key']].add(r['family'])
    for families in by_content.values():
        first, *rest = sorted(families)
        for other in rest:
            parent[find(other)] = find(first)
    for r in rows:
        r['split_group'] = find(r['family'])
        r['split'] = split_of(r['split_group'])


def published_corpus_pages(rejected: Counter):
    """The crawl publisher's own resolver verifies the pointer, generation and artifact checksums."""
    code = ("import { resolveOkfDevPublishedCorpusV1 as r } from './scripts/docs-atlas/lib/okf-dev-publication-v1.mjs';"
            "const x = r('docs/.okf/dev'); process.stdout.write(x ? x.corpusPath : '');")
    corpus = subprocess.run(['node', '--input-type=module', '-e', code], cwd=ROOT, capture_output=True, check=True).stdout.decode()
    for line in Path(corpus).read_text(encoding='utf-8').splitlines():
        if not line.strip():
            continue
        row = json.loads(line)
        path = ROOT / row['markdown_path']
        if not path.is_file():
            rejected['PAGE_MARKDOWN_MISSING'] += 1
            continue
        raw = path.read_bytes()
        if sha(raw) != row['content_hash'].removeprefix('sha256:'):
            rejected['PAGE_HASH_MISMATCH'] += 1
            continue
        text = raw.decode('utf-8', 'replace')
        yield dict(corpus='okf-dev-published', source_ref=row['source_ref'], url=row['url'], title=row['title'],
                   revision='sha256:' + sha(raw), fetched_at=row['fetched_at'], sections=markdown_sections(text))


def pinned_pages(rejected: Counter):
    for envelope in json.loads((ROOT / 'docs/.okf/pinned/admission-envelopes-v1.json').read_text(encoding='utf-8')):
        page, sections = envelope['page'], []
        for chunk in envelope['chunks']:
            if sha(chunk['text']) != chunk['chunkChecksum'].removeprefix('sha256:'):
                rejected['PINNED_SECTION_HASH_MISMATCH'] += 1
                continue
            sections.append((chunk['headingPath'], chunk['text']))
        yield dict(corpus='okf-pinned', source_ref=f"pinned:{envelope['sourceId']}:{page['contentHash'][:16]}", url=page['url'],
                   title=page['title'], revision='sha256:' + page['contentHash'].removeprefix('sha256:'),
                   fetched_at=page['retrievedAt'], sections=sections)


def inventory() -> dict:
    """SSL-01: every markdown/HTML file under the two OKF roots, by folder and whether a generator used it."""
    folders, hashes = Counter(), defaultdict(list)
    for root in ('.okf/docs', 'docs/.okf'):
        for path in (ROOT / root).rglob('*'):
            if path.is_file() and path.suffix.lower() in ('.md', '.html', '.txt'):
                rel = path.relative_to(ROOT).as_posix()
                folders['/'.join(rel.split('/')[:3])] += 1
                data = path.read_bytes()
                if data.strip():
                    hashes[sha(b' '.join(data.split()))].append(rel)
    duplicates = [v for v in hashes.values() if len(v) > 1]
    return {'textFiles': sum(folders.values()), 'byFolder': dict(folders.most_common()),
            'whitespaceDuplicateGroups': len(duplicates), 'whitespaceDuplicateExtraCopies': sum(len(v) - 1 for v in duplicates)}


def build(out: Path, tokenizer_path: Path) -> int:
    from tokenizers import Tokenizer
    spec = importlib.util.spec_from_file_location('review', ROOT / 'scripts/atlas/human-review-set-v1.py')
    review = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(review)
    screen = review.secret_screen()
    tokenizer = Tokenizer.from_file(str(tokenizer_path))
    tokenizer.no_truncation()
    tokenizer.no_padding()

    rejected, pages_seen, rows, seen = Counter(), Counter(), [], {}
    for page in [*published_corpus_pages(rejected), *pinned_pages(rejected)]:
        pages_seen[page['corpus']] += 1
        if not page['sections']:
            rejected['PAGE_WITHOUT_SECTIONS'] += 1
        for headings, body in page['sections']:
            anchor, positive, reason = candidate(page['title'], headings, body)
            if reason:
                rejected[reason] += 1
                continue
            key = sha(squash(positive).lower())
            if key in seen:
                rejected['DUPLICATE_SECTION'] += 1
                seen[key]['duplicate_families'].add(family_of(page['url']))
                continue
            if screen(positive.encode()) or screen(anchor.encode()):
                rejected['SECRET_SCREEN'] += 1
                continue
            # title: none, so the document side cannot carry the page title that the anchor contains.
            tokens = len(tokenizer.encode(f'title: none | text: {positive}').ids)
            if tokens > TOKEN_CAP:
                rejected['OVER_TOKEN_CAP'] += 1
                continue
            row = dict(page, anchor=anchor, positive=positive, positive_key=key, tokens=tokens,
                       family=family_of(page['url']), duplicate_families=set())
            row.pop('sections')
            seen[key] = row
            rows.append(row)

    # Same anchor with different text would turn a correct section into a false negative.
    anchors = Counter(r['anchor'].lower() for r in rows)
    rejected['AMBIGUOUS_ANCHOR'] += sum(n for n in anchors.values() if n > 1)
    rows = [r for r in rows if anchors[r['anchor'].lower()] == 1]

    # A copy found in another family ties the two families together before splitting.
    links = [dict(positive_key=r['positive_key'], family=f) for r in rows for f in r['duplicate_families']]
    assign_groups(rows + links)

    examples = [{
        'schema': SCHEMA, 'example_id': sha(f"{GENERATOR}|{r['revision']}|{r['anchor']}|{r['positive_key']}")[:32],
        'source_ref': r['source_ref'], 'source_url': r['url'], 'source_revision': r['revision'], 'fetched_at': r['fetched_at'],
        'corpus': r['corpus'], 'workspace_revision': None, 'task_id': None, 'learning_method': 'contrastive',
        'label_origin': 'DOCUMENT_STRUCTURE', 'generator_revision': GENERATOR, 'anchor': r['anchor'], 'positive': r['positive'],
        'positive_sha256': sha(r['positive']), 'positive_tokens': r['tokens'], 'negative': None, 'dimensions': [128, 256, 512, 768],
        'split_group': r['split_group'], 'split': r['split'], 'license': None, 'upload_allowed': False,
        'review_status': 'UNREVIEWED', 'reward': None, 'canonical_authority': False, 'promotion_allowed': False,
    } for r in sorted(rows, key=lambda r: (r['split_group'], r['anchor']))]

    out.mkdir(parents=True, exist_ok=False)
    data = ''.join(json.dumps(e, ensure_ascii=False, sort_keys=True) + '\n' for e in examples).encode()
    (out / 'examples.jsonl').write_bytes(data)
    groups_by_split = {s: {e['split_group'] for e in examples if e['split'] == s} for s in ('train', 'validation', 'test')}
    receipt = {
        'schema': 'atlas.okf-self-supervised-build.v1', 'generator': GENERATOR, 'seed': SEED, 'tokenCap': TOKEN_CAP,
        'tokenizerSha256': sha(tokenizer_path.read_bytes()), 'datasetSha256': sha(data), 'examples': len(examples),
        'pagesRead': dict(pages_seen), 'examplesByCorpus': dict(Counter(e['corpus'] for e in examples)),
        'examplesBySplit': dict(Counter(e['split'] for e in examples)),
        'groupsBySplit': {s: len(g) for s, g in groups_by_split.items()},
        'groupsCrossingSplits': len((groups_by_split['train'] & groups_by_split['validation']) | (groups_by_split['train'] & groups_by_split['test']) | (groups_by_split['validation'] & groups_by_split['test'])),
        'rejected': dict(rejected.most_common()), 'inventory': inventory(),
        'excludedCorpora': {'.okf/docs/dspy': 'flat normalized text with navigation; no section structure'},
        'licenseRecorded': False, 'uploadAllowed': False, 'humanReviewed': False, 'datastoreWritesPerformed': False,
    }
    (out / 'receipt.json').write_text(json.dumps(receipt, indent=2) + '\n', encoding='utf-8', newline='\n')
    print(json.dumps({k: v for k, v in receipt.items() if k != 'inventory'}, indent=2))
    print('inventory:', {k: v for k, v in receipt['inventory'].items() if k != 'byFolder'})
    return 0


class Tests(unittest.TestCase):
    body = 'Form actions let a page accept posted data on the server and return a result to the same page. ' * 4

    def test_sections_ignore_fenced_headings_and_drop_heading_line(self):
        sections = markdown_sections('# A\nx\n```\n# not a heading\n```\n## B\ny\n# C\nz\n')
        self.assertEqual([h for h, _ in sections], [['A'], ['A', 'B'], ['C']])
        self.assertIn('# not a heading', sections[0][1])
        self.assertEqual(sections[1][1], 'y')

    def test_candidate_rejections(self):
        self.assertEqual(candidate('Docs', ['Overview'], self.body)[2], 'GENERIC_HEADING')
        self.assertEqual(candidate('Docs', ['Posting data'], 'short')[2], 'SECTION_TOO_SHORT')
        self.assertEqual(candidate('Docs', ['Posting data'], self.body + '\nEdit this page on GitHub')[2], 'NAVIGATION_OR_LINK_LIST')
        self.assertEqual(candidate('Docs', ['Form actions'], self.body)[2], 'ANCHOR_LEAKS_INTO_POSITIVE')

    def test_candidate_strips_repeated_heading_and_builds_anchor(self):
        anchor, positive, reason = candidate('Kit | Docs', ['Posting data'], 'Posting data\n' + self.body)
        self.assertEqual((anchor, reason), ('Kit > Posting data', ''))
        self.assertFalse(positive.startswith('Posting data'))

    def test_permalink_icons_are_removed(self):
        anchor, positive, _ = candidate('Kit', ['Posting data'], self.body + '')
        self.assertEqual(anchor, 'Kit > Posting data')
        self.assertNotIn('', positive)

    def test_versions_share_a_family(self):
        self.assertEqual(family_of('https://dspy.ai/current/api/'), family_of('https://dspy.ai/3.4.0/api'))
        self.assertNotEqual(family_of('https://dspy.ai/3.4.0/api'), family_of('https://dspy.ai/3.4.0/learn'))

    def test_shared_content_joins_groups_and_split_is_stable(self):
        rows = [{'positive_key': 'k', 'family': 'a'}, {'positive_key': 'k', 'family': 'b'}, {'positive_key': 'z', 'family': 'b'}]
        assign_groups(rows)
        self.assertEqual(len({r['split_group'] for r in rows}), 1)
        self.assertEqual(split_of('a'), split_of('a'))


if __name__ == '__main__':
    if sys.argv[1:] == ['--self-test']:
        unittest.main(argv=[sys.argv[0]])
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--out', required=True, type=Path)
    parser.add_argument('--tokenizer', required=True, type=Path)
    args = parser.parse_args()
    sys.exit(build(args.out.resolve(), args.tokenizer.resolve()))
