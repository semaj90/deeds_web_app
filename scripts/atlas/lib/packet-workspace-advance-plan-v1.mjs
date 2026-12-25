/**
 * Pure rules for planning a packet move to the admitted workspace revision.
 * Nothing here performs I/O or returns a statement that writes.
 */
import { createHash } from 'node:crypto';
import { legacyPacketKeyFromSourceRef } from './canonical-source-ref.mjs';
import { classifyChunkTextInFileV1, prepareFileTextV1 } from './chunk-text-in-file-v1.mjs';

export const PACKET_ADVANCE_REPO_ID_V1 = 'deeds-web-app';
export const PACKET_ADVANCE_CLASSES_V1 = Object.freeze([
  'MISSING_IDENTITY', 'AMBIGUOUS_OR_DUPLICATE', 'NO_REVISION', 'MALFORMED_REVISION', 'ALREADY_AT_TARGET',
  'NO_BOUND_FILE', 'SOURCE_CHANGED', 'TARGET_BINDING_UNVERIFIED', 'HISTORICAL_BINDING_UNVERIFIED',
  'PACKET_KEY_NOT_DERIVED_FROM_SOURCE_REF', 'STORED_DIGEST_DIFFERS', 'MOVABLE',
]);

const REV = /^sha256:[0-9a-f]{64}$/;
const sha256Hex = (value) => createHash('sha256').update(value, 'utf8').digest('hex');
const bare = (value) => String(value ?? '').replace(/^sha256:/, '');

export function parsePacketAdvanceArgsV1(argv) {
  const unknown = argv.filter((a) => !/^--(workspace-revision|out)=/.test(a));
  if (unknown.length) throw new Error(`UNKNOWN_ARGUMENT:${unknown.join(',')} (this command only plans)`);
  const one = (name) => {
    const found = argv.filter((a) => a.startsWith(`--${name}=`));
    if (found.length !== 1) throw new Error(`EXACTLY_ONE_ARGUMENT_REQUIRED:--${name}`);
    return found[0].slice(name.length + 3);
  };
  const workspaceRevision = one('workspace-revision');
  if (!REV.test(workspaceRevision)) throw new Error('WORKSPACE_REVISION_INVALID');
  return { workspaceRevision, out: one('out') };
}

/** The receipt, the reconciled snapshot and the newest database binding must all name the requested revision. */
export function assertAdmittedTargetV1({ requested, admission, reconciliationValid, latestBoundRevision }) {
  if (admission?.status !== 'WORKSPACE_REVISION_TOURNAMENT_ADMITTED' || admission.authority !== true) throw new Error('NO_ADMITTED_WORKSPACE_REVISION');
  if (admission.workspaceRevision !== requested) throw new Error(`NOT_THE_ADMITTED_REVISION:${admission.workspaceRevision}`);
  if (admission.supersededByWorkspaceRevision) throw new Error('ADMITTED_REVISION_SUPERSEDED');
  if (reconciliationValid !== true) throw new Error('ADMITTED_SNAPSHOT_NOT_RECONCILED');
  if (latestBoundRevision !== requested) throw new Error(`NEWEST_BINDINGS_ARE_FOR_ANOTHER_REVISION:${latestBoundRevision}`);
}

/** Same checksum recipe as the binding producer; also used by verifyRebindChunkV1. */
export function bindingIsVerifiedV1(binding, { workspaceRevision, sourceRef }) {
  if (!binding || binding.workspace_revision !== workspaceRevision || binding.canonical_source_ref !== sourceRef) return false;
  if (!REV.test(binding.source_revision ?? '') || !binding.producer_revision) return false;
  const digest = bare(binding.content_digest);
  if (digest !== binding.source_revision.slice(7)) return false;
  return binding.binding_checksum === sha256Hex([PACKET_ADVANCE_REPO_ID_V1, workspaceRevision, sourceRef,
    binding.source_revision, digest, Number(binding.byte_length), binding.producer_revision].join(':'));
}

/**
 * First matching rule wins, so every packet has exactly one class.
 * `target` and `historical` are looked up by exact source_ref; a path alone never makes a packet movable.
 */
export function classifyPacketAdvanceV1({ packet, target, historical, admittedSourceRevision, targetWorkspace, ambiguous }) {
  if (!packet.packet_key || !packet.source_ref) return 'MISSING_IDENTITY';
  if (ambiguous) return 'AMBIGUOUS_OR_DUPLICATE';
  if (!packet.source_revision || !packet.workspace_revision_key) return 'NO_REVISION';
  if (!REV.test(packet.source_revision) || !REV.test(packet.workspace_revision_key)) return 'MALFORMED_REVISION';
  if (packet.workspace_revision_key === targetWorkspace) return 'ALREADY_AT_TARGET';
  if (!target) return 'NO_BOUND_FILE';
  if (target.source_revision !== packet.source_revision) return 'SOURCE_CHANGED';
  if (!bindingIsVerifiedV1(target, { workspaceRevision: targetWorkspace, sourceRef: packet.source_ref })
    || admittedSourceRevision !== packet.source_revision) return 'TARGET_BINDING_UNVERIFIED';
  if (!bindingIsVerifiedV1(historical, { workspaceRevision: packet.workspace_revision_key, sourceRef: packet.source_ref })
    || historical.source_revision !== packet.source_revision
    || historical.binding_checksum !== packet.lineage_binding_checksum) return 'HISTORICAL_BINDING_UNVERIFIED';
  if (packet.packet_key !== legacyPacketKeyFromSourceRef(packet.source_ref)) return 'PACKET_KEY_NOT_DERIVED_FROM_SOURCE_REF';
  // atlas_packets.sha256 is optional. When present it is a whole-file digest and must agree.
  if (packet.sha256 && bare(packet.sha256) !== packet.source_revision.slice(7)) return 'STORED_DIGEST_DIFFERS';
  return 'MOVABLE';
}

/** Readers require packet and chunk to share one workspace revision and checksum, so members constrain the write. */
export function classifyMemberCouplingV1({ members = 0, coupled = 0 } = {}) {
  if (coupled > members) throw new Error('MEMBER_COUNT_INVALID');
  if (members === 0) return 'NO_MEMBERS';
  return coupled === members ? 'ALL_MEMBERS_MOVE_TOGETHER' : 'REVIEW_MEMBERS';
}

/**
 * Packet moves accept text that differs only in line endings or outer whitespace; the vector plan does not.
 * JSON files are chunked as "[path] .key:" sections, which are derived text and never appear verbatim.
 */
export function classifyMemberTextV1({ sourceRef, content, fileText }) {
  const found = classifyChunkTextInFileV1({ sourceRef, content, file: prepareFileTextV1(Buffer.from(fileText, 'utf8')) });
  if (['EXACT', 'TEXT_LINE_ENDINGS_DIFFER', 'TEXT_EDGE_WHITESPACE_DIFFERS'].includes(found)) return 'IN_FILE';
  if (found === 'TEXT_IS_FORMATTED_JSON_SECTION') return 'DERIVED_JSON_SECTION';
  return found === 'TEXT_MISSING' ? found : 'NOT_IN_FILE';
}

export function duplicateValuesV1(values, normalize = (v) => v) {
  const seen = new Map();
  for (const value of values) if (value) seen.set(normalize(value), (seen.get(normalize(value)) ?? 0) + 1);
  return new Set([...seen].filter(([, n]) => n > 1).map(([v]) => v));
}

/** Byte-order sort joined by newline: the same value as string_agg(k, E'\n' ORDER BY k COLLATE "C"). */
export function idDigestV1(ids) {
  const sorted = [...ids].sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
  return `sha256:${sha256Hex(sorted.join('\n'))}`;
}

export function assertClassTotalV1(counts, total) {
  if (Object.keys(counts).some((name) => !PACKET_ADVANCE_CLASSES_V1.includes(name))) throw new Error('UNKNOWN_CLASS');
  const sum = Object.values(counts).reduce((a, b) => a + b, 0);
  if (sum !== total) throw new Error(`CLASSES_DO_NOT_SUM:${sum}!=${total}`);
  return true;
}
