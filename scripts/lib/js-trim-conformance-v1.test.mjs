// Cross-runtime conformance for the embedding-input trim contract.
// The writer formats `title: {path} | text: {content.trim()}` with JavaScript trim().
// Python str.strip() differs: it strips U+001C-U+001F and U+0085 (JS does not) and does not strip U+FEFF (JS does).
// A non-JS caller must use JS_TRIM_CHARS, not str.strip() with no argument and not lstrip('﻿').strip().
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

// ECMAScript WhiteSpace + LineTerminator.
export const JS_TRIM_CHARS = '\t\n\v\f\r                  　﻿';

test('JS_TRIM_CHARS is exactly the set String.prototype.trim removes (all 65,536 BMP code units)', () => {
  const removed = [];
  for (let c = 0; c < 0x10000; c++) {
    if (c >= 0xd800 && c <= 0xdfff) continue;
    const ch = String.fromCharCode(c);
    if (`${ch}x${ch}`.trim() === 'x') removed.push(ch);
  }
  assert.deepEqual([...JS_TRIM_CHARS].sort(), removed.sort());
});

const CASES = [
  '', ' ', '﻿', '﻿abc', 'abc﻿', '﻿﻿ x ﻿', '\r\n  text \r\n', ' text ',
  ' text ', '\u0085text\u0085', '\u001ctext\u001f', '᠎text᠎', '​text​',
  'a﻿b', '😀 text 😀', '　全角　', '  mixed \t\n\v\f\r   end  ',
];

test('Python faithful trim equals JS trim on edge cases; naive Python strip differs where documented', (t) => {
  const py = spawnSync('py', ['-3.13', '-c', [
    'import sys, json',
    'chars = json.loads(sys.argv[1]); cases = json.loads(sys.argv[2])',
    'print(json.dumps({"faithful": [c.strip(chars) for c in cases], "naive": [c.strip() for c in cases], "lstrip_bom": [c.lstrip(chr(0xfeff)).strip() for c in cases]}))',
  ].join('\n'), JSON.stringify(JS_TRIM_CHARS), JSON.stringify(CASES)], { encoding: 'utf8' });
  if (py.status !== 0) { t.skip(`python unavailable: ${py.stderr.slice(0, 120)}`); return; }
  const out = JSON.parse(py.stdout);
  const js = CASES.map((c) => c.trim());
  assert.deepEqual(out.faithful, js, 'faithful Python trim must equal JS trim');
  // Document the two known divergences so nobody reintroduces them.
  const naiveDiffers = CASES.filter((_, i) => out.naive[i] !== js[i]);
  assert.ok(naiveDiffers.some((c) => c.includes('﻿')), 'naive strip() must differ on BOM');
  assert.ok(naiveDiffers.some((c) => c.includes('\u0085') || c.includes('\u001c')), 'naive strip() must differ on U+0085/U+001C');
  const bomOnlyDiffers = CASES.filter((_, i) => out.lstrip_bom[i] !== js[i]);
  assert.ok(bomOnlyDiffers.length > 0, 'lstrip(BOM).strip() is not equivalent to JS trim');
});
