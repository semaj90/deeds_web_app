import { pool } from '$lib/server/db/client.js';
import {
  ObservationFeatureProjectionV1Schema,
  type ObservationFeatureProjectionV1,
} from '../contracts/observation-feature-projection-v1.js';
import {
  assertClusterFeatureProjectionBindingV1,
  verifyClusterFeatureProjectionV1,
  type ClusterFeatureProjectionV1,
} from '../contracts/cluster-feature-projection-v1.js';
import { createObservationFeatureSourceReceiptVerifierV1 } from '../identity/grounded-extraction-source-binding-v1.js';

export interface ObservationFeatureMaterializationReceiptV1 {
  schema: 'atlas.observation-feature-materialization-receipt.v1';
  packetKey: string;
  sourceRef: string;
  sourceRevision: string;
  registryRevision: string;
  featureRevision: string;
  inputDigest: string;
  rowOrdinal: number;
  rowIdentityChecksum: string;
  workspaceRevision: string;
  operation: 'inserted-or-updated';
  clusterAttached: boolean;
  materializerRevision: 'atlas.observation-feature-materializer.v1';
}

/**
 * Upsert one deterministic ORF-1 projection into the ORF-2 exact-filter table.
 * The database row never mints identity and never stores a semantic vector.
 */
export async function materializeObservationFeatureProjectionV1(
  projectionInput: ObservationFeatureProjectionV1,
  options: {
    workspaceRevision: string;
    verifySourceReceipt?: (input: {
      sourceVersionReceiptId: string;
      packetKey: string;
      sourceRef: string;
      sourceRevision: string;
      workspaceRevision: string;
    }) => Promise<boolean>;
    retainedSource?: Parameters<typeof createObservationFeatureSourceReceiptVerifierV1>[0];
    cluster?: ClusterFeatureProjectionV1 | null;
  },
): Promise<ObservationFeatureMaterializationReceiptV1> {
  const projection = ObservationFeatureProjectionV1Schema.parse(projectionInput);
  const cluster = options.cluster == null ? null : verifyClusterFeatureProjectionV1(options.cluster);

  if (!projection.sourceRevision || !/^sha256:[a-f0-9]{64}$/.test(projection.sourceRevision)) {
    throw new Error('ORF_SOURCE_REVISION_NOT_QUALIFIED');
  }
  if (!projection.sourceVersionReceiptId?.trim()) throw new Error('ORF_SOURCE_VERSION_RECEIPT_REQUIRED');
  if (options.retainedSource && options.verifySourceReceipt) throw new Error('ORF_SOURCE_RECEIPT_VERIFIER_AMBIGUOUS');
  const verifySourceReceipt = options.retainedSource
    ? createObservationFeatureSourceReceiptVerifierV1(options.retainedSource)
    : options.verifySourceReceipt;
  if (!verifySourceReceipt) throw new Error('ORF_SOURCE_RECEIPT_VERIFIER_UNAVAILABLE');
  if (!options.workspaceRevision?.trim()) throw new Error('ORF_WORKSPACE_REVISION_REQUIRED');
  if (!projection.registryRevision.trim()) throw new Error('ORF_REGISTRY_REVISION_REQUIRED');
  if (projection.rowOrdinal == null || !Number.isInteger(projection.rowOrdinal) || projection.rowOrdinal < 0) throw new Error('ORF_ROW_ORDINAL_INVALID');
  if (!projection.rowIdentityChecksum || !/^[a-f0-9]{64}$/.test(projection.rowIdentityChecksum)) throw new Error('ORF_ROW_IDENTITY_CHECKSUM_INVALID');
  if (!await verifySourceReceipt({
    sourceVersionReceiptId: projection.sourceVersionReceiptId,
    packetKey: projection.packetKey,
    sourceRef: projection.sourceRef,
    sourceRevision: projection.sourceRevision,
    workspaceRevision: options.workspaceRevision,
  })) throw new Error('ORF_SOURCE_RECEIPT_BINDING_REJECTED');
  if (projection.evidenceRefs.length === 0 || projection.evidenceRefs.includes(projection.packetKey)) {
    throw new Error('ORF_SOURCE_EVIDENCE_REFS_REQUIRED');
  }

  if (cluster) {
    try {
      assertClusterFeatureProjectionBindingV1(cluster, {
        packetKey: projection.packetKey,
        sourceRef: projection.sourceRef,
        sourceVersionReceiptId: projection.sourceVersionReceiptId,
        representationId: projection.representationId,
        representationRevision: projection.representationRevision,
      });
    } catch (error) {
      throw new Error(`ORF_CLUSTER_BINDING_REJECTED:${(error as Error).message}`);
    }
  }

  const structuralFlags = {
    hasFunction: projection.hasFunction,
    hasCall: projection.hasCall,
    hasDatabaseAccess: projection.hasDatabaseAccess,
    hasNetworkCall: projection.hasNetworkCall,
    hasTest: projection.hasTest,
    hasErrorHandler: projection.hasErrorHandler,
  };

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const schema = await client.query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'atlas_observation_feature_rows'
          AND column_name = ANY($1::text[])`,
      [['row_ordinal', 'row_identity_checksum']],
    );
    const deployedColumns = new Set(schema.rows.map((row) => row.column_name));
    if (!deployedColumns.has('row_ordinal') || !deployedColumns.has('row_identity_checksum')) {
      throw new Error('ORF_LINEAGE_SCHEMA_V2_NOT_DEPLOYED');
    }

    const write = await client.query<{ packet_key: string }>(
    `INSERT INTO atlas_observation_feature_rows (
       packet_key,
       feature_revision,
       row_ordinal,
       row_identity_checksum,
       source_ref,
       source_revision,
       registry_revision,
       source_version_receipt_id,
       workspace_revision,
       representation_id,
       representation_revision,
       tree_node_id,
       ontology_classes,
       ast_observation_kinds,
       langextract_classes,
       flattened_tags,
       ontology_mask,
       ast_pattern_mask,
       structural_flags,
       evidence_refs,
       cluster_feature_projection,
       kmeans_cluster_id,
       som_row,
       som_col,
       community_id,
       producer_revision,
       input_digest,
       updated_at
     ) VALUES (
       $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,
       $13::text[],$14::text[],$15::text[],$16::text[],
       $17::jsonb,$18::jsonb,$19::jsonb,$20::text[],$21::jsonb,
       $22,$23,$24,$25,$26,$27,now()
     )
     ON CONFLICT (packet_key, feature_revision)
     DO UPDATE SET
       row_ordinal = EXCLUDED.row_ordinal,
       row_identity_checksum = EXCLUDED.row_identity_checksum,
       source_ref = EXCLUDED.source_ref,
       source_revision = EXCLUDED.source_revision,
       registry_revision = EXCLUDED.registry_revision,
       source_version_receipt_id = EXCLUDED.source_version_receipt_id,
       workspace_revision = EXCLUDED.workspace_revision,
       representation_id = EXCLUDED.representation_id,
       representation_revision = EXCLUDED.representation_revision,
       tree_node_id = EXCLUDED.tree_node_id,
       ontology_classes = EXCLUDED.ontology_classes,
       ast_observation_kinds = EXCLUDED.ast_observation_kinds,
       langextract_classes = EXCLUDED.langextract_classes,
       flattened_tags = EXCLUDED.flattened_tags,
       ontology_mask = EXCLUDED.ontology_mask,
       ast_pattern_mask = EXCLUDED.ast_pattern_mask,
       structural_flags = EXCLUDED.structural_flags,
       evidence_refs = EXCLUDED.evidence_refs,
       cluster_feature_projection = EXCLUDED.cluster_feature_projection,
       kmeans_cluster_id = EXCLUDED.kmeans_cluster_id,
       som_row = EXCLUDED.som_row,
       som_col = EXCLUDED.som_col,
       community_id = EXCLUDED.community_id,
       producer_revision = EXCLUDED.producer_revision,
       input_digest = EXCLUDED.input_digest,
       updated_at = now()
     WHERE atlas_observation_feature_rows.source_ref = EXCLUDED.source_ref
       AND atlas_observation_feature_rows.source_revision = EXCLUDED.source_revision
       AND atlas_observation_feature_rows.registry_revision = EXCLUDED.registry_revision
       AND atlas_observation_feature_rows.source_version_receipt_id = EXCLUDED.source_version_receipt_id
       AND atlas_observation_feature_rows.workspace_revision = EXCLUDED.workspace_revision
       AND atlas_observation_feature_rows.row_ordinal = EXCLUDED.row_ordinal
       AND atlas_observation_feature_rows.row_identity_checksum = EXCLUDED.row_identity_checksum
     RETURNING packet_key`,
    [
      projection.packetKey,
      projection.featureRevision,
      projection.rowOrdinal,
      projection.rowIdentityChecksum,
      projection.sourceRef,
      projection.sourceRevision,
      projection.registryRevision,
      projection.sourceVersionReceiptId,
      options.workspaceRevision,
      projection.representationId,
      projection.representationRevision,
      projection.treeNodeId,
      projection.ontologyClasses,
      projection.astObservationKinds,
      projection.langextractClasses,
      projection.flattenedTags,
      JSON.stringify(projection.ontologyMask),
      JSON.stringify(projection.astPatternMask),
      JSON.stringify(structuralFlags),
      projection.evidenceRefs,
      cluster == null ? null : JSON.stringify(cluster),
      cluster?.kmeans.clusterId ?? null,
      cluster?.som.row ?? null,
      cluster?.som.col ?? null,
      cluster?.graphCommunity.communityId ?? null,
      projection.producerRevision,
      projection.inputDigest,
    ],
    );
    if (write.rowCount !== 1) throw new Error('ORF_EXISTING_ROW_IDENTITY_CONFLICT');
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }

  return {
    schema: 'atlas.observation-feature-materialization-receipt.v1',
    packetKey: projection.packetKey,
    sourceRef: projection.sourceRef,
    sourceRevision: projection.sourceRevision,
    registryRevision: projection.registryRevision,
    featureRevision: projection.featureRevision,
    inputDigest: projection.inputDigest,
    workspaceRevision: options.workspaceRevision,
    rowOrdinal: projection.rowOrdinal,
    rowIdentityChecksum: projection.rowIdentityChecksum,
    operation: 'inserted-or-updated',
    clusterAttached: Boolean(cluster),
    materializerRevision: 'atlas.observation-feature-materializer.v1',
  };
}
