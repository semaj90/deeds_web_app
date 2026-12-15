// Node side of the Python/TS identity parity test. Reads a JSON fixture path, prints sha256 of canonical JSON.
// Rule: sorted keys, compact separators, UTF-8, integral numbers only (matches atlas_studio.core.encode).
const fs = require('fs');
const crypto = require('crypto');
const canon = (o) => {
  if (Array.isArray(o)) return '[' + o.map(canon).join(',') + ']';
  if (o !== null && typeof o === 'object') {
    return '{' + Object.keys(o).sort().map((k) => JSON.stringify(k) + ':' + canon(o[k])).join(',') + '}';
  }
  if (typeof o === 'number' && !(Number.isInteger(o) && Math.abs(o) < 2 ** 53)) {
    throw new Error('non-integral or unsafe number');
  }
  return JSON.stringify(o);
};
const fixture = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
console.log('sha256:' + crypto.createHash('sha256').update(Buffer.from(canon(fixture), 'utf8')).digest('hex'));
