import { createHash } from 'node:crypto';
import { readFileSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';

const sha = bytes => 'sha256:' + createHash('sha256').update(bytes).digest('hex');
const normalizeLf = bytes => Buffer.from(bytes.toString('utf8').replace(/\r\n/g, '\n'), 'utf8');
const stripTrailingSlash = u => u.endsWith('/') ? u.slice(0, -1) : u;

// Reads a single captured page. The manifest and both artifacts must remain
// inside the selected snapshot; this tool never fetches or writes.
export function readCapturedDocPageV1({ root, site, snapshot, url, maxBytes = 24000 }) {
  const oak = site === 'oaklib';
  const dspy = site === 'dspy';
  if ((!oak && !dspy) || !(oak ? /^\d{8}T\d{6}Z$/ : /^\d{8}T\d{6}Z-[a-f0-9]{12}$/).test(snapshot) ||
      !Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > 100000)
    throw Error('CAPTURE_SCOPE_INVALID');
  const snapshotRoot = realpathSync(path.join(root, '.okf/docs', site, 'snapshots', snapshot));
  const allowedRoot = realpathSync(root);
  function readWithin(relative, limit) {
    const real = realpathSync(path.join(snapshotRoot, relative));
    const rel = path.relative(snapshotRoot, real);
    const rootRel = path.relative(allowedRoot, real);
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel) ||
        rootRel.startsWith('..') || path.isAbsolute(rootRel)) throw Error('CAPTURE_PATH_SCOPE');
    if (statSync(real).size > limit) throw Error('CAPTURE_SIZE_LIMIT');
    return readFileSync(real);
  }
  const manifestBytes = readWithin('manifest.json', 5_000_000);
  const manifest = JSON.parse(manifestBytes.toString('utf8'));
  const parsed = new URL(url);
  const dspyChannels = ['3.5.0', '3.4.0', 'current'];
  const dspyChannel = dspy ? dspyChannels.find(ch => parsed.pathname.startsWith('/' + ch + '/')) ?? null : null;
  const allowed = oak ? parsed.hostname === 'incatools.github.io' && parsed.pathname.startsWith('/ontology-access-kit/')
    : parsed.hostname === 'dspy.ai' && dspyChannel !== null;
  if (parsed.protocol !== 'https:' || !allowed || parsed.port || parsed.username || parsed.password || parsed.hash || parsed.search)
    throw Error('CAPTURE_URL_SCOPE');
  if (dspy) {
    const manifestLf = normalizeLf(manifestBytes);
    const receiptSha = JSON.parse(readWithin('receipt.json', 100000).toString('utf8')).manifestSha256;
    if (manifest.schema !== 'atlas.local-doc-snapshot-manifest.v1' || !dspyChannels.includes(manifest.versionChannel) ||
        manifest.versionChannel !== dspyChannel ||
        (receiptSha !== sha(manifestBytes) && receiptSha !== sha(manifestLf)))
      throw Error('CAPTURE_CHECKSUM_MISMATCH');
    const urlNorm = stripTrailingSlash(url);
    const matches = manifest.pages?.filter(p =>
      p.canonicalUrl === url &&
      typeof p.resolvedUrl === 'string' &&
      stripTrailingSlash(p.resolvedUrl) === urlNorm &&
      p.status === 'FETCHED') ?? [];
    if (matches.length !== 1) throw Error('CAPTURE_NOT_UNIQUE');
    const page = matches[0], refs = page.artifactRefs;
    if (!/^pages\/[a-f0-9]{64}\.md$/.test(refs?.normalizedText ?? '') ||
        !/^pages\/[a-f0-9]{64}\.html$/.test(refs?.rawHtml ?? '')) throw Error('CAPTURE_FILE_INVALID');
    const markdownRaw = readWithin(refs.normalizedText, maxBytes), htmlRaw = readWithin(refs.rawHtml, 5_000_000);
    const markdown = sha(markdownRaw) === page.normalizedTextSha256 && markdownRaw.length === page.normalizedByteLength
      ? markdownRaw : normalizeLf(markdownRaw);
    const html = sha(htmlRaw) === page.rawHtmlSha256 && htmlRaw.length === page.rawByteLength
      ? htmlRaw : normalizeLf(htmlRaw);
    if (sha(markdown) !== page.normalizedTextSha256 || sha(html) !== page.rawHtmlSha256 ||
        markdown.length !== page.normalizedByteLength || html.length !== page.rawByteLength) throw Error('CAPTURE_CHECKSUM_MISMATCH');
    return {schema:'atlas.captured-doc-page-read.v1',site,snapshot,url,title:page.title,productVersion:dspyChannel,
      sourceRevision:sha(markdown),htmlSha256:sha(html),manifestSha256:sha(manifestBytes),markdown:markdown.toString('utf8'),
      coordinateSpace:'CAPTURED_MARKDOWN_UTF8_BYTES',canonicalAuthority:false,writesPerformed:false};
  }
  const matches = manifest.pages?.filter(p => p.url === url) ?? [];
  if (matches.length !== 1) throw Error('CAPTURE_NOT_UNIQUE');
  const page = matches[0];
  if (typeof page.file !== 'string' || !/^[a-zA-Z0-9-]+$/.test(page.file)) throw Error('CAPTURE_FILE_INVALID');
  const markdown = readWithin(path.join('pages', page.file + '.md'), maxBytes);
  const html = readWithin(path.join('pages', page.file + '.html'), 5_000_000);
  if (sha(markdown) !== page.markdownSha256 || sha(html) !== page.htmlSha256) throw Error('CAPTURE_CHECKSUM_MISMATCH');
  return {schema:'atlas.captured-doc-page-read.v1', site, snapshot, url, title:page.title,
    productVersion:manifest.productVersion ?? null, sourceRevision:sha(markdown),
    htmlSha256:sha(html), manifestSha256:sha(manifestBytes), markdown:markdown.toString('utf8'),
    coordinateSpace:'CAPTURED_MARKDOWN_UTF8_BYTES', canonicalAuthority:false, writesPerformed:false};
}
