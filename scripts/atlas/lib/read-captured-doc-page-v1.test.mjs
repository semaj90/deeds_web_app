import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { readCapturedDocPageV1 } from './read-captured-doc-page-v1.mjs';

test('captured page requires exact scope and verified bytes', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'atlas-doc-read-'));
  try {
    const snapshot = '20261223T173449Z', site = 'oaklib';
    const url = 'https://incatools.github.io/ontology-access-kit/introduction.html';
    const dir = path.join(root,'.okf/docs',site,'snapshots',snapshot);
    mkdirSync(path.join(dir,'pages'), {recursive:true});
    const hash = s => 'sha256:' + createHash('sha256').update(s).digest('hex');
    writeFileSync(path.join(dir,'pages/p.md'),'Example');
    writeFileSync(path.join(dir,'pages/p.html'),'<p>Example</p>');
    writeFileSync(path.join(dir,'manifest.json'), JSON.stringify({pages:[{url,file:'p',title:'Example',
      markdownSha256:hash('Example'),htmlSha256:hash('<p>Example</p>')}]}));
    const args = {root,site,snapshot,url};
    assert.equal(readCapturedDocPageV1(args).markdown,'Example');
    assert.throws(()=>readCapturedDocPageV1({...args,url:'https://evil.example/introduction.html'}),/URL_SCOPE/);
    assert.throws(()=>readCapturedDocPageV1({...args,snapshot:'../../escape'}),/SCOPE_INVALID/);
    assert.throws(()=>readCapturedDocPageV1({...args,maxBytes:2}),/SIZE_LIMIT/);
    writeFileSync(path.join(dir,'pages/p.md'),'Tampered');
    assert.throws(()=>readCapturedDocPageV1(args),/CHECKSUM_MISMATCH/);
  } finally { rmSync(root,{recursive:true,force:true}); }
});
