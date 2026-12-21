import { createHash } from 'node:crypto';
import { z } from 'zod';
import { buildAcePacketV3, verifyAcePacketV3 } from '../../../../../../packages/parent-atlas/src/core/ace-packet-v3.js';
import { SummaryRoutingPayloadV1Schema } from '../summary/summary-routing-payload-v1.js';
import { FeatureEvidenceTupleSchema } from '../feature-doc-enrichment.js';
import { OntologyLinkedTupleV1Schema } from '../contracts/ontology-linked-tuple-v1.js';

const semanticHintsSchema = z.object({
  packetKey: z.string().min(1), sourceRef: z.string().min(1),
  sourceRevision: z.string().min(1), workspaceRevision: z.string().min(1),
  producerRevision: z.string().min(1), evidenceRefs: z.array(z.string().min(1)).min(1).max(64),
  keywords: z.array(z.string().min(1)).max(64), entities: z.array(z.string().min(1)).max(32),
  conceptIds: z.array(z.string().min(1)).max(32), domainClass: z.string().min(1).nullable(),
}).strict();

/** Attach source-bound observations as hints. Ontology admission remains with its existing owner. */
export function attachSourceBoundSemanticHintsToAcePacketV3(packetInput: unknown, hintsInput: unknown, sourceBytes: Uint8Array) {
  const packet = verifyAcePacketV3(packetInput);
  const hints = semanticHintsSchema.parse(hintsInput);
  const id = packet.identity;
  if (hints.packetKey !== id.packet_key || hints.sourceRef !== id.source_ref ||
      hints.sourceRevision !== id.source_revision || hints.workspaceRevision !== id.workspace_revision)
    throw new Error('ACE3_SEMANTIC_HINT_IDENTITY_MISMATCH');
  const digest = 'sha256:' + createHash('sha256').update(sourceBytes).digest('hex');
  if (digest !== id.source_revision || digest !== packet.source.data.source_digest)
    throw new Error('ACE3_SEMANTIC_HINT_SOURCE_BYTES_MISMATCH');
  if (packet.semantic.status === 'CURRENT' || packet.semantic.status === 'STALE')
    throw new Error('ACE3_SEMANTIC_HINT_REPLACEMENT_REQUIRES_REVIEW');
  const sorted = (values: string[]) => [...new Set(values)].sort();
  const { integrity: _integrity, ...body } = packet;
  const revision = 'sha256:' + createHash('sha256').update(JSON.stringify({
    ...hints, evidenceRefs: sorted(hints.evidenceRefs), keywords: sorted(hints.keywords),
    entities: sorted(hints.entities), conceptIds: sorted(hints.conceptIds),
  })).digest('hex');
  return buildAcePacketV3({ ...body, semantic: {
    ...packet.semantic, status: 'HINT', revision,
    evidence_refs: sorted([...packet.semantic.evidence_refs, ...hints.evidenceRefs, revision]),
    data: { ...packet.semantic.data, keywords: sorted(hints.keywords), entities: sorted(hints.entities),
      concept_ids: sorted(hints.conceptIds), domain_class: hints.domainClass },
  } });
}

/** Project a source-verified ontology mention as a hint. The caller resolves the OBO revision and IDs independently. */
export function attachOntologyMentionToAcePacketV3(input: {
  packet: unknown; tuple: unknown; sourceBytes: Uint8Array; ontologyRevision: string; knownConceptIds: ReadonlySet<string>;
}) {
  const packet = verifyAcePacketV3(input.packet);
  const tuple = OntologyLinkedTupleV1Schema.parse(input.tuple);
  const id = packet.identity;
  const span = tuple.evidenceSpan;
  if (tuple.evidenceState !== 'REFERENCE_ONLY' || tuple.lifecycle !== 'DERIVED' || tuple.labelSource !== 'regex' ||
      tuple.packetKey !== id.packet_key || tuple.sourceRef !== id.source_ref || tuple.provenance.sourceRevision !== id.source_revision ||
      tuple.provenance.workspaceRevision !== id.workspace_revision ||
      !span || span.sourceRef !== id.source_ref || span.end <= span.start || span.end > input.sourceBytes.length ||
      !input.ontologyRevision || !tuple.provenance.producerRevision || tuple.provenance.ontologyRevision !== input.ontologyRevision ||
      tuple.conceptIds.length !== 1 || !input.knownConceptIds.has(tuple.conceptIds[0]) ||
      tuple.label !== tuple.conceptIds[0] || !tuple.ontologyIds.includes(tuple.conceptIds[0].split(':')[0]))
    throw new Error('ACE3_ONTOLOGY_MENTION_BINDING_MISMATCH');
  const bytes = Buffer.from(input.sourceBytes);
  const surface = bytes.subarray(span.start, span.end);
  if (!surface.equals(Buffer.from(tuple.surfaceText, 'utf8')))
    throw new Error('ACE3_ONTOLOGY_MENTION_SPAN_MISMATCH');
  return attachSourceBoundSemanticHintsToAcePacketV3(packet, {
    packetKey: id.packet_key, sourceRef: id.source_ref, sourceRevision: id.source_revision,
    workspaceRevision: id.workspace_revision, producerRevision: tuple.provenance.producerRevision,
    evidenceRefs: [tuple.tupleId, ...tuple.evidenceRefs], keywords: packet.semantic.data.keywords,
    entities: packet.semantic.data.entities, conceptIds: [...new Set([...packet.semantic.data.concept_ids, ...tuple.conceptIds])],
    domainClass: packet.semantic.data.domain_class,
  }, bytes);
}

/** Compose existing feature observations with an independently source-bound summary.
 * The tuple has no source revision of its own, so its fields remain hints.
 */
export function attachFeatureEvidenceAndSummaryToAcePacketV3(input: {
  packet: unknown; featureTuple: unknown; routing: unknown; summaryText: string; sourceBytes: Uint8Array;
}) {
  const tuple = FeatureEvidenceTupleSchema.parse(input.featureTuple);
  const packet = verifyAcePacketV3(input.packet);
  if (tuple.evidenceState === 'SUPERSEDED' || tuple.evidenceState === 'FAILED' || tuple.evidenceState === 'GATED')
    throw new Error('ACE3_FEATURE_TUPLE_UNAVAILABLE');
  if (!tuple.packetKey || tuple.packetKey !== packet.identity.packet_key || tuple.sourceRef !== packet.identity.source_ref)
    throw new Error('ACE3_FEATURE_TUPLE_IDENTITY_MISMATCH');
  const enriched = attachSourceBoundSemanticHintsToAcePacketV3(packet, {
    packetKey: tuple.packetKey, sourceRef: tuple.sourceRef, sourceRevision: packet.identity.source_revision,
    workspaceRevision: packet.identity.workspace_revision, producerRevision: `feature-evidence-tuple.v1:${tuple.tupleId}`,
    evidenceRefs: [tuple.tupleId, ...tuple.provenance.sourceTables], keywords: tuple.lexicalFeatures,
    entities: tuple.entities.map(e => e.value), conceptIds: tuple.conceptIds, domainClass: tuple.domainClass ?? null,
  }, input.sourceBytes);
  return attachSummaryRoutingToAcePacketV1(enriched, input.routing, input.summaryText);
}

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
