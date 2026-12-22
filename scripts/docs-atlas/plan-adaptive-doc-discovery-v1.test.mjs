import test from 'node:test';
import assert from 'node:assert/strict';
import { planAdaptiveDocDiscoveryV1 as plan } from './plan-adaptive-doc-discovery-v1.mjs';

const source = { id: 'firecrawl', urls: ['https://docs.firecrawl.dev/'] };

test('ranks exact URL terms and bounds an official-host proposal', () => {
  const result = plan({ source, candidates: [
    'https://docs.firecrawl.dev/api/scrape', 'https://docs.firecrawl.dev/api/map',
    'https://evil.example/scrape', 'https://docs.firecrawl.dev.evil.example/scrape',
    'https://user@docs.firecrawl.dev/api/scrape', 'http://docs.firecrawl.dev/api/scrape'
  ], terms: ['scrape'], maxPages: 1 });
  assert.equal(result.pages[0].url, 'https://docs.firecrawl.dev/api/scrape');
  assert.equal(result.rejected, 4);
  assert.equal(result.authority, false);
  assert.equal(result.checksum, plan({ source, candidates: [
    'https://docs.firecrawl.dev/api/scrape', 'https://docs.firecrawl.dev/api/map',
    'https://evil.example/scrape', 'https://docs.firecrawl.dev.evil.example/scrape',
    'https://user@docs.firecrawl.dev/api/scrape', 'http://docs.firecrawl.dev/api/scrape'
  ], terms: ['scrape'], maxPages: 1 }).checksum);
});

test('rejects malformed inputs and skips malformed escapes', () => {
  assert.throws(() => plan({ source, candidates: [], maxPages: 0 }), /INVALID_DISCOVERY_INPUT/);
  assert.throws(() => plan({ source: { ...source, urls: ['http://example.org'] }, candidates: [] }), /INVALID_SOURCE_ROOT/);
  assert.equal(plan({ source, candidates: ['https://docs.firecrawl.dev/%FF'] }).rejected, 1);
});
