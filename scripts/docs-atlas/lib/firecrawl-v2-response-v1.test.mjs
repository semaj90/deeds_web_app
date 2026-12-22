import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { validateFirecrawlV2ResponseV1 as validate } from './firecrawl-v2-response-v1.mjs';
const url = 'https://docs.example/page';
const base = () => ({ responseOk: true, httpStatus: 200, requestedUrl: url,
  payload: { success: true, data: { markdown: 'body', metadata: { sourceURL: url, statusCode: 200 } } } });
test('valid response and rejection of invalid acquisition evidence', () => {
  assert.equal(validate(base()).markdown, 'body');
  for (const change of [
    v => { v.payload.success = false; }, v => { v.httpStatus = 429; },
    v => { v.payload.data.metadata.statusCode = 500; }, v => { delete v.payload.data.metadata; },
    v => { v.payload.data.metadata.sourceURL = 'https://evil.example/'; },
    v => { v.payload.data.markdown = ' '; }, v => { delete v.payload.data.metadata.statusCode; }
  ]) {
    const value = base(); change(value); assert.throws(() => validate(value));
  }
});
test('304 requires the exact verified cached body and URL', () => {
  const value = base(); value.payload.data.metadata.statusCode = 304;
  assert.throws(() => validate(value), /VERIFIED_BODY_REQUIRED/);
  value.cached = { url, markdown: 'old', sha256: 'sha256:' + createHash('sha256').update('old').digest('hex') };
  assert.equal(validate(value).markdown, 'old');
  value.cached.markdown = 'tampered'; assert.throws(() => validate(value));
});
