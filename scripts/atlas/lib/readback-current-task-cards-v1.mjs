import { createHash } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { blockHash, taskBlock } from './wfu-metadata.mjs';

/** Verify the historical card against current file and block bytes. This does
 * not establish admission of the historical workspace revision. */
export function readbackCurrentTaskCardsV1({ root, cards, taskFileHashes }) {
  const realRoot = realpathSync(root);
  const cache = new Map();
  const accepted = [];
  const rejected = { staleFile: 0, staleBlock: 0, invalidPath: 0, missingFile: 0 };
  for (const card of cards) {
    if (card.retrievalState !== 'CURRENT') continue;
    const path = card.sourcePath;
    if (typeof path !== 'string' || !path || isAbsolute(path)) {
      rejected.invalidPath++;
      continue;
    }
    const target = resolve(root, path);
    const rel = relative(resolve(root), target);
    if (!rel || rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel)) {
      rejected.invalidPath++;
      continue;
    }
    if (!cache.has(path)) {
      try {
        const realTarget = realpathSync(target);
        const realRelative = relative(realRoot, realTarget);
        if (!realRelative || realRelative === '..' || realRelative.startsWith('..' + sep) || isAbsolute(realRelative)) {
          rejected.invalidPath++;
          continue;
        }
        const bytes = readFileSync(realTarget);
        cache.set(path, {
          revision: 'sha256:' + createHash('sha256').update(bytes).digest('hex'),
          lines: bytes.toString('utf8').split(/\r?\n/),
        });
      } catch (error) {
        if (error?.code !== 'ENOENT') throw error;
        cache.set(path, null);
      }
    }
    const file = cache.get(path);
    if (!file) { rejected.missingFile++; continue; }
    if (file.revision !== taskFileHashes[path]) { rejected.staleFile++; continue; }
    if (!Number.isSafeInteger(card.sourceLine) || card.sourceLine < 1 || card.sourceLine > file.lines.length
      || blockHash(taskBlock(file.lines, card.sourceLine - 1)) !== card.taskRevision) {
      rejected.staleBlock++;
      continue;
    }
    accepted.push(card);
  }
  return { accepted, rejected };
}
