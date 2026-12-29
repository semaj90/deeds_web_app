#!/usr/bin/env python3
"""Bounded capture of one allowlisted documentation site: HTML + Markdown + checksums. No database writes."""
import argparse, hashlib, json, re, sys, time, urllib.error, urllib.request
from urllib.robotparser import RobotFileParser
from pydantic import BaseModel, ConfigDict, Field
from collections import deque
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urldefrag, urljoin
from bs4 import BeautifulSoup
from markdownify import markdownify

SITES = {'oaklib': 'https://incatools.github.io/ontology-access-kit/',
         'qdrant': 'https://qdrant.tech/documentation/'}
# (first page under the base, link ending to follow): Sphinx sites link *.html, Hugo sites link directories.
SHAPE = {'oaklib': ('index.html', '.html'), 'qdrant': ('', '/')}
ROOT = Path(__file__).resolve().parents[2]
MAX_BYTES = 5_000_000
sha = lambda b: 'sha256:' + hashlib.sha256(b).hexdigest()
AGENT = 'parent-atlas-doc-capture/1.0'
DIGEST = r'^sha256:[0-9a-f]{64}$'


class Strict(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True)


class PageRecord(Strict):
    url: str = Field(pattern=r'^https://')
    title: str
    file: str = Field(min_length=1)
    htmlSha256: str = Field(pattern=DIGEST)
    markdownSha256: str = Field(pattern=DIGEST)
    htmlBytes: int = Field(gt=0, le=MAX_BYTES)
    markdownChars: int = Field(gt=0)


class Failure(Strict):
    url: str
    error: str


class Manifest(Strict):
    schema_id: str = Field(default='atlas.doc-site-capture.v1', serialization_alias='schema')
    site: str
    base: str
    capturedAt: str
    productVersion: str | None
    robots: str
    admission: str = 'LOCAL_UNADMITTED'
    canonicalAuthority: bool = False
    pageCount: int
    failureCount: int
    frontierExhausted: bool
    pages: list[PageRecord]
    failures: list[Failure]


def load_robots(base):
    """404 means no rules. Any other failure stops the capture."""
    url = urljoin(base, '/robots.txt')
    rp = RobotFileParser(url)
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': AGENT}), timeout=30) as r:
            rp.parse(r.read(500_000).decode('utf-8', 'ignore').splitlines())
        return rp, 'present'
    except urllib.error.HTTPError as e:
        if e.code != 404:
            raise RuntimeError(f'ROBOTS_UNAVAILABLE:{e.code}') from e
        rp.parse([])
        return rp, 'none (404)'


def fetch(url):
    req = urllib.request.Request(url, headers={'User-Agent': AGENT})
    with urllib.request.urlopen(req, timeout=30) as r:
        body = r.read(MAX_BYTES + 1)
        if len(body) > MAX_BYTES:
            raise ValueError('PAGE_TOO_LARGE')
        return r.geturl(), r.headers.get_content_type(), body


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--site', required=True, choices=sorted(SITES))
    ap.add_argument('--max-pages', type=int, default=200)
    ap.add_argument('--delay', type=float, default=0.3)
    args = ap.parse_args()
    base, cap = SITES[args.site], max(1, min(args.max_pages, 500))
    robots, robots_state = load_robots(base)
    delay = max(args.delay, float(robots.crawl_delay(AGENT) or 0))
    out = ROOT / '.okf' / 'docs' / args.site / 'snapshots' / datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ')
    (out / 'pages').mkdir(parents=True, exist_ok=False)
    start, suffix = SHAPE[args.site]
    queue, seen, pages, failures = deque([base + start]), {base + start}, [], []
    while queue and len(pages) < cap:
        url = queue.popleft()
        try:
            if not robots.can_fetch(AGENT, url):
                raise ValueError('ROBOTS_DISALLOWED')
            final, ctype, body = fetch(url)
            if not final.startswith(base):
                raise ValueError('REDIRECT_OUT_OF_SCOPE')
            if ctype != 'text/html':
                raise ValueError('NOT_HTML:' + ctype)
            soup = BeautifulSoup(body, 'html.parser')
            for a in soup.find_all('a', href=True):
                link = urldefrag(urljoin(final, a['href']))[0].split('?')[0]
                if link.startswith(base) and link.endswith(suffix) and '/_' not in link[len(base) - 1:] and link not in seen:
                    seen.add(link)
                    queue.append(link)
            main_el = soup.select_one('[role=main]') or soup.find('article') or soup.body or soup
            md = f'<!-- source: {final} -->\n\n' + markdownify(str(main_el), heading_style='ATX').strip() + '\n'
            name = re.sub(r'[^A-Za-z0-9]+', '-', final[len(base):]).strip('-')[:120] + '-' + hashlib.sha256(final.encode()).hexdigest()[:8]
            title = soup.title.get_text(strip=True) if soup.title else ''
            record = PageRecord(url=final, title=title, file=name, htmlSha256=sha(body), markdownSha256=sha(md.encode('utf-8')), htmlBytes=len(body), markdownChars=len(md))
            (out / 'pages' / f'{name}.html').write_bytes(body)
            (out / 'pages' / f'{name}.md').write_bytes(md.encode('utf-8'))
            pages.append(record)
        except Exception as e:
            failures.append(Failure(url=url, error=f'{type(e).__name__}: {e}'[:200]))
        time.sleep(delay)
    versions = sorted({m.group(1) for p in pages for m in [re.search(r'\b(\d+\.\d+\.\d+)\b', p.title)] if m})
    manifest = Manifest(site=args.site, base=base, capturedAt=datetime.now(timezone.utc).isoformat(),
                        productVersion=versions[0] if len(versions) == 1 else None, robots=robots_state,
                        pageCount=len(pages), failureCount=len(failures), frontierExhausted=not queue, pages=pages, failures=failures)
    raw = manifest.model_dump_json(indent=1, by_alias=True).encode('utf-8')
    (out / 'manifest.json').write_bytes(raw)
    print(json.dumps({'status': 'CAPTURED' if pages and not failures else 'CAPTURED_WITH_FAILURES' if pages else 'FAILED',
                      'snapshot': out.relative_to(ROOT).as_posix(), 'pages': len(pages), 'failures': len(failures),
                      'frontierExhausted': not queue, 'manifestSha256': sha(raw), 'databaseWrites': False}))
    return 0 if pages else 1


if __name__ == '__main__':
    sys.exit(main())
