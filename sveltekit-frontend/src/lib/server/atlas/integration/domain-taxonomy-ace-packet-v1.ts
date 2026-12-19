import {
  attachDomainClassificationHintToAcePacketV3,
  attachDomainAtlasdomHintToAcePacketV3,
  buildDomainClassificationV1,
  domainAtlasdomProjectionV1Schema,
  verifyAcePacketV3,
  type AcePacketV3,
} from '@deeds/parent-atlas';
import { z } from 'zod';
import { buildRulesDomainClassificationV1 } from '../domain-classification-adapter-v1.js';
import { classifyDomainTaxonomy } from '../domain-taxonomy.js';

export type AcePacketDomainTaxonomyResultV1 = {
  status: 'ATTACHED' | 'NO_QUALIFIED_CLASSIFICATION' | 'ALREADY_PRESENT';
  packet: AcePacketV3;
};

export function attachDomainTaxonomyHintFromAcePacketV1(packetInput: unknown): AcePacketDomainTaxonomyResultV1 {
  const packet = verifyAcePacketV3(packetInput);
  if (packet.classification) return { status: 'ALREADY_PRESENT', packet };

  const summary = packet.semantic.data.summary;
  const sourceBoundSummary = summary.status === 'CURRENT'
    && summary.data.input_digest === packet.source.data.source_digest
    ? summary.data.text
    : null;
  const classification = classifyDomainTaxonomy({
    sourceRef: packet.identity.source_ref,
    featureId: packet.base.envelope.feature_id,
    summary: sourceBoundSummary,
  });
  if (!classification.primary_domain) return { status: 'NO_QUALIFIED_CLASSIFICATION', packet };

  const domainClassification = buildRulesDomainClassificationV1(classification, {
    canonicalId: packet.identity.packet_key,
    sourceRevision: packet.identity.source_revision,
  });
  if (domainClassification.evidenceRefs.length === 0) {
    return { status: 'NO_QUALIFIED_CLASSIFICATION', packet };
  }

  return {
    status: 'ATTACHED',
    packet: attachDomainClassificationHintToAcePacketV3(packet, domainClassification),
  };
}

// The sidecar's additive projection stays separate from its V1 proposal.
// Revisions must come from the configured ontology/crosswalk owner.
const sidecarCrosswalk = z.object({
  schema: z.literal('atlas.nlp-classification-proposal.v1'),
  sourceRef: z.string(), sourceRevision: z.string(), workspaceRevision: z.string(), packetKey: z.string(),
  domain: z.string(), proposalChecksum: z.string().regex(/^sha256:[a-f0-9]{64}$/),
  canonicalAuthority: z.literal(false), writesPerformed: z.literal(false),
  signal: z.object({ ruleMatched: z.literal(true), probability: z.number().min(0).max(1),
    evidenceRefs: z.array(z.string().min(1)).min(1) }).passthrough(),
  atlasdomCrosswalk: z.object({ status: z.literal('MAPPED_EXACT'), atlasdomId: z.string(),
    classifierLabel: z.string(), crosswalkRevision: z.string(), canonicalAuthority: z.literal(false),
    writesPerformed: z.literal(false) }).passthrough(),
  atlasdomProjection: domainAtlasdomProjectionV1Schema,
}).passthrough();

/** Compose an existing sidecar response into ACE. Unmapped/fallback results
 * cannot become ontology hints. Caller must pin independently read revisions. */
export function attachSidecarAtlasdomHintToAcePacketV1(input: {
  packet: unknown; response: unknown; ontologyRevision: string; crosswalkRevision: string;
  verifiedProposalChecksum: string; verifiedEvidenceRefs: readonly string[];
}): AcePacketV3 {
  const packet = verifyAcePacketV3(input.packet);
  const row = sidecarCrosswalk.parse(input.response);
  const id = packet.identity;
  if (row.sourceRef !== id.source_ref || row.sourceRevision !== id.source_revision ||
      row.workspaceRevision !== id.workspace_revision || row.packetKey !== id.packet_key ||
      row.proposalChecksum !== input.verifiedProposalChecksum ||
      JSON.stringify(row.signal.evidenceRefs) !== JSON.stringify(input.verifiedEvidenceRefs) ||
      row.atlasdomCrosswalk.classifierLabel !== row.domain ||
      row.atlasdomCrosswalk.atlasdomId !== row.atlasdomProjection.atlasdomId ||
      row.atlasdomCrosswalk.crosswalkRevision !== input.crosswalkRevision ||
      !row.atlasdomProjection.atlasdomId) throw new Error('ACE3_SIDECAR_CROSSWALK_IDENTITY_MISMATCH');
  const classification = buildDomainClassificationV1({ canonicalId: id.packet_key,
    sourceRevision: id.source_revision, classifierFamily: 'RULES', classifierRevision: 'atlas-external-doc-domain-rules-v1',
    probabilities: { [row.domain]: row.signal.probability }, predictedDomain: row.domain,
    confidence: row.signal.probability, evidenceRefs: row.signal.evidenceRefs });
  const hinted = attachDomainClassificationHintToAcePacketV3(packet, classification);
  return attachDomainAtlasdomHintToAcePacketV3(hinted, row.atlasdomProjection, {
    proposalChecksum: row.proposalChecksum, ontologyRevision: input.ontologyRevision,
    crosswalkRevision: input.crosswalkRevision, classifierLabel: row.domain,
  });
}
