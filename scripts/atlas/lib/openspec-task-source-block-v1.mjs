import { createHash } from 'node:crypto';

const sha = bytes => 'sha256:' + createHash('sha256').update(bytes).digest('hex');
const checkbox = /^(\s*)[-*+]\s+\[[ xX]\]\s+/;
const indexes = new WeakMap();

// Coordinates describe original UTF-8 bytes, including original internal line endings.
export function readOpenSpecTaskBlockV1(bytes, row) {
  let indexData = indexes.get(bytes);
  if (!indexData) {
    const starts = [0];
    for (let i = 0; i < bytes.length; i++) if (bytes[i] === 10) starts.push(i + 1);
    indexData = { starts, digest: sha(bytes) };
    indexes.set(bytes, indexData);
  }
  if (indexData.digest !== row.sourceSha256) return { status: 'SOURCE_REVISION_STALE' };
  const { starts } = indexData;
  const index = row.line - 1;
  if (!Number.isSafeInteger(index) || index < 0 || index >= starts.length) return { status: 'SOURCE_LINE_INVALID' };
  const line = i => bytes.subarray(starts[i], starts[i + 1] ?? bytes.length).toString('utf8').replace(/\r?\n$/, '');
  const first = checkbox.exec(line(index));
  if (!first) return { status: 'SOURCE_LINE_NOT_TASK' };
  const titleLine = line(index).slice(first[0].length).trim();
  if (typeof row.text === 'string' && titleLine !== row.text.trim()
      && !((row.text.length === 320 || Array.from(row.text).length === 320) && titleLine.startsWith(row.text)))
    return { status: 'SOURCE_TASK_TEXT_MISMATCH' };
  let end = index + 1, last = index, fence = null;
  for (; end < starts.length; end++) {
    const text = line(end), trimmed = text.trim();
    if (!trimmed) continue;
    const indent = text.length - text.trimStart().length;
    if (!fence && indent <= first[1].length) break;
    const marker = /^(\x60{3,}|~{3,})/.exec(trimmed)?.[1];
    if (marker && !fence) fence = marker;
    else if (marker && fence && marker[0] === fence[0] && marker.length >= fence.length) fence = null;
    last = end;
  }
  const byteStart = starts[index];
  let byteEnd = starts[last + 1] ?? bytes.length;
  if (bytes[byteEnd - 1] === 10) byteEnd--;
  if (bytes[byteEnd - 1] === 13) byteEnd--;
  const block = bytes.subarray(byteStart, byteEnd);
  if (fence) return { status: 'SOURCE_BLOCK_FENCE_UNCLOSED' };
  return { status: 'SOURCE_BYTES_VERIFIED', startLine: index + 1, endLine: last + 1,
    byteStart, byteEnd, sourceSha256: row.sourceSha256, blockSha256: sha(block), text: block.toString('utf8') };
}
