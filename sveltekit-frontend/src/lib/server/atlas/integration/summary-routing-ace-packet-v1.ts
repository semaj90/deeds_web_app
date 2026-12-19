import { createHash } from 'node:crypto';
import { buildAcePacketV3, verifyAcePacketV3 } from '../../../../../../packages/parent-atlas/src/core/ace-packet-v3.js';
import { SummaryRoutingPayloadV1Schema } from '../summary/summary-routing-payload-v1.js';

/** Attach admitted summary text without inventing a generation input digest. */
export function attachSummaryRoutingToAcePacketV1(packetInput: unknown, routingInput: unknown, summaryText: string) {
  const packet = verifyAcePacketV3(packetInput);
  const routing = SummaryRoutingPayloadV1Schema.parse(routingInput);
  const id = routing.identity;
  if (id.packetKey !== packet.identity.packet_key || id.sourceRef !== packet.identity.source_ref ||
      id.sourceRevision !== packet.identity.source_revision || id.workspaceRevision !== packet.identity.workspace_revision)
    throw new Error('ACE3_SUMMARY_IDENTITY_MISMATCH');
  if (routing.summary.state !== 'CURRENT' || routing.summary.admissionStatus !== 'ADMITTED' ||
      routing.summary.sourceAlignment.status !== 'CURRENT_LINEAGE_EXACT' ||
      routing.summary.sourceAlignment.sourceRevision !== id.sourceRevision ||
      routing.summary.sourceAlignment.workspaceRevision !== id.workspaceRevision)
    throw new Error('ACE3_SUMMARY_NOT_ADMITTED');
  const digest = 'sha256:' + createHash('sha256').update(summaryText, 'utf8').digest('hex');
  if (!summaryText.trim() || digest !== routing.summary.textDigest) throw new Error('ACE3_SUMMARY_TEXT_MISMATCH');
  if (packet.semantic.status === 'STALE' || packet.semantic.status === 'CURRENT' || packet.semantic.data.summary.status === 'CURRENT')
    throw new Error('ACE3_SUMMARY_REPLACEMENT_REQUIRES_REVIEW');
  const { integrity: _integrity, ...body } = packet;
  return buildAcePacketV3({
    ...body,
    semantic: {
      ...packet.semantic, status: 'HINT', revision: routing.payloadChecksum,
      evidence_refs: [...new Set([...packet.semantic.evidence_refs, ...routing.evidenceRefs, routing.payloadChecksum])].sort(),
      data: { ...packet.semantic.data, summary: {
        status: 'HINT', revision: routing.payloadChecksum, evidence_refs: routing.evidenceRefs,
        data: { text: summaryText, input_digest: null, model_revision: routing.summary.modelRevision },
      } },
    },
  });
}
