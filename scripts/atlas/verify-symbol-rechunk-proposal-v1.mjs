import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { verifyChunkSourceSpanReadbackV1 } from './lib/chunk-source-span-v1.mjs';
import { replacementQdrantIdV1 } from './lib/eg2-rechunk-plan-v1.mjs';

const sha = b => createHash('sha256').update(b).digest('hex');
const receipt = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const { checksum, ...body } = receipt;
if (sha(JSON.stringify(body)) !== checksum || body.schema !== 'atlas.symbol-rechunk-proposal.v1' ||
    body.status !== 'PROPOSAL_ONLY' || body.canonicalWrites !== false || body.workspaceAdmitted !== false ||
    body.servingAdmitted !== false || typeof body.sourceRef !== 'string' || path.isAbsolute(body.sourceRef) ||
    body.sourceRef.split(/[\\/]/).includes('..')) throw new Error('PROPOSAL_SCOPE_INVALID');
const bytes = fs.readFileSync(body.sourceRef);
const { startByte, endByte, space } = body.span;
if (space !== 'raw' || !Number.isSafeInteger(startByte) || !Number.isSafeInteger(endByte) ||
    startByte < 0 || endByte <= startByte || endByte > bytes.length) throw new Error('PROPOSAL_SPAN_INVALID');
const span = bytes.subarray(startByte, endByte);
const result = verifyChunkSourceSpanReadbackV1({ descriptor: body.descriptor, sourceBytes: bytes, chunkBytes: span,
  expectedSourceRef: body.sourceRef, expectedSourceRevision: body.sourceRevision });
if (!result.verified || `sha256:${sha(span)}` !== body.symbolSpanDigest || span.length !== body.byteLength ||
    replacementQdrantIdV1({ sourceRef: body.sourceRef, sourceRevision: body.sourceRevision, startByte, endByte }) !== body.replacementId ||
    body.descriptor.startByte !== startByte || body.descriptor.endByte !== endByte) throw new Error('PROPOSAL_READBACK_MISMATCH');
console.log(JSON.stringify({ verified: true, scope: 'CURRENT_SOURCE_BYTES_ONLY', byteLength: span.length,
  sourceRevision: body.sourceRevision, checksum, workspaceAdmitted: false, servingAdmitted: false }));
