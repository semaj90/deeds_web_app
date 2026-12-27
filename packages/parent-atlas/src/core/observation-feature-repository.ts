import type { Pool } from 'pg';
import {
  observationFeatureChecksum,
  observationFeatureRowSchema,
  type ObservationFeatureRowV1,
} from './observation-feature-compiler.js';

function suffixes(row: ObservationFeatureRowV1, field: 'ast_features' | 'ontology_features' | 'langextract_features', prefix: string): string[] {
  return row[field]
    .map((feature) => feature.feature_id.startsWith(prefix) ? feature.feature_id.slice(prefix.length) : feature.feature_id)
    .sort();
}

function continuousValue(row: ObservationFeatureRowV1, featureId: string): number | null {
  const feature = [...row.graph_features, ...row.context_features].find((value) => value.feature_id === featureId);
  return feature?.continuous_value ?? null;
}

function binaryValue(row: ObservationFeatureRowV1, featureId: string): boolean | null {
  const feature = row.context_features.find((value) => value.feature_id === featureId);
  return feature?.binary_value == null ? null : feature.binary_value === 1;
}

function categoricalValue(row: ObservationFeatureRowV1, featureId: string): string | null {
  return row.cluster_features.find((value) => value.feature_id === featureId)?.categorical_value ?? null;
}

export type ObservationFeatureRepository = ReturnType<typeof createObservationFeatureRepository>;

export type ObservationFeatureRepositoryOptions = {
  schema: 'PACKET_KEY_ORF_V1';
  verifySourceReceipt?: (input: {
    sourceVersionReceiptId: string;
    packetKey: string;
    sourceRef: string;
    sourceRevision: string;
    workspaceRevision: string;
  }) => Promise<boolean>;
};

function validateWorkspaceRevision(value: string | undefined): string | null {
  if (value === undefined) return null;
  if (value.trim().length === 0) {
    throw new Error('OBSERVATION_FEATURE_WORKSPACE_REVISION_REQUIRED');
  }
  return value;
}

export function createObservationFeatureRepository(pool: Pool, options: ObservationFeatureRepositoryOptions) {
  if (options?.schema !== 'PACKET_KEY_ORF_V1') {
    throw new Error('OBSERVATION_FEATURE_REPOSITORY_SCHEMA_OPT_IN_REQUIRED');
  }
  return {
    async upsertFeatureRow(input: {
      row: ObservationFeatureRowV1;
      packetKey: string;
      featureRevision: string;
      sourceVersionReceiptId?: string | null;
      representationId?: string | null;
      representationRevision?: string | null;
      treeNodeId?: string | null;
      producerRevision?: string;
    }): Promise<ObservationFeatureRowV1> {
      const row = observationFeatureRowSchema.parse(input.row);
      const workspaceRevision = validateWorkspaceRevision(row.workspace_revision);
      if (!row.source_revision.trim()) throw new Error('OBSERVATION_FEATURE_SOURCE_REVISION_REQUIRED');
      if (!row.registry_revision.trim()) throw new Error('OBSERVATION_FEATURE_REGISTRY_REVISION_REQUIRED');
      if (!input.sourceVersionReceiptId?.trim()) throw new Error('OBSERVATION_FEATURE_SOURCE_VERSION_RECEIPT_REQUIRED');
      if (workspaceRevision === null) throw new Error('OBSERVATION_FEATURE_WORKSPACE_REVISION_REQUIRED');
      if (!options.verifySourceReceipt) throw new Error('OBSERVATION_FEATURE_SOURCE_RECEIPT_VERIFIER_UNAVAILABLE');
      if (!await options.verifySourceReceipt({
        sourceVersionReceiptId: input.sourceVersionReceiptId,
        packetKey: input.packetKey,
        sourceRef: row.source_ref,
        sourceRevision: row.source_revision,
        workspaceRevision,
      })) throw new Error('OBSERVATION_FEATURE_SOURCE_RECEIPT_BINDING_REJECTED');
      const featureRowChecksum = observationFeatureChecksum(row);
      const kmeansRaw = categoricalValue(row, 'cluster.kmeans');
      const kmeans = kmeansRaw === null ? null : Number(kmeansRaw);
      if (kmeans !== null && (!Number.isInteger(kmeans) || kmeans < 0)) {
        throw new Error(`OBSERVATION_FEATURE_KMEANS_INVALID:${kmeansRaw}`);
      }

      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const schema = await client.query<{ column_name: string }>(`
          SELECT column_name FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = 'atlas_observation_feature_rows'
            AND column_name = ANY($1::text[])
        `, [['row_ordinal', 'row_identity_checksum']]);
        const deployedColumns = new Set(schema.rows.map((value) => value.column_name));
        if (!deployedColumns.has('row_ordinal') || !deployedColumns.has('row_identity_checksum')) {
          throw new Error('OBSERVATION_FEATURE_LINEAGE_SCHEMA_V2_NOT_DEPLOYED');
        }

        const write = await client.query<{ packet_key: string }>(`
        INSERT INTO atlas_observation_feature_rows (
          packet_key, feature_revision, row_ordinal, row_identity_checksum,
          source_ref, source_revision, registry_revision, source_version_receipt_id,
          workspace_revision, representation_id, representation_revision, tree_node_id,
          ontology_classes, ast_observation_kinds, langextract_classes, flattened_tags,
          ontology_mask, ast_pattern_mask, structural_flags, evidence_refs,
          kmeans_cluster_id, som_row, som_col, community_id,
          producer_revision, input_digest, updated_at
        ) VALUES (
          $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::text[],$14::text[],$15::text[],$16::text[],
          $17::jsonb,$18::jsonb,$19::jsonb,$20::text[],$21,$22,$23,$24,$25,$26,now()
        )
        ON CONFLICT (packet_key, feature_revision) DO UPDATE SET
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
        RETURNING packet_key
        `, [
        input.packetKey,
        input.featureRevision,
        row.row_ordinal,
        row.row_identity_checksum,
        row.source_ref,
        row.source_revision,
        row.registry_revision,
        input.sourceVersionReceiptId ?? null,
        row.workspace_revision,
        input.representationId ?? null,
        input.representationRevision ?? null,
        input.treeNodeId ?? null,
        suffixes(row, 'ontology_features', 'ontology.'),
        suffixes(row, 'ast_features', 'ast.'),
        suffixes(row, 'langextract_features', 'langextract.'),
        row.qdrant_tags,
        JSON.stringify(Object.fromEntries(row.ontology_features.map((feature) => [feature.feature_id, feature.binary_value]))),
        JSON.stringify(Object.fromEntries(row.ast_features.map((feature) => [feature.feature_id, feature.binary_value]))),
        JSON.stringify({ hasFunction: row.ast_features.some((feature) => feature.feature_id.includes('function')) }),
        row.observation_refs,
        kmeans,
        categoricalValue(row, 'cluster.som')?.split(':')[0] ? Number(categoricalValue(row, 'cluster.som')?.split(':')[0]) || null : null,
        categoricalValue(row, 'cluster.som')?.split(':')[1] ? Number(categoricalValue(row, 'cluster.som')?.split(':')[1]) || null : null,
        categoricalValue(row, 'cluster.community'),
        input.producerRevision ?? 'parent-atlas-observation-feature-repository-v2',
        featureRowChecksum,
        ]);
        if (write.rowCount !== 1) throw new Error('OBSERVATION_FEATURE_EXISTING_ROW_IDENTITY_CONFLICT');
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
      }
      return row;
    },

    async findCandidates(input: {
      featureRevision: string;
      workspaceRevision?: string;
      ontologyClasses?: string[];
      astObservationKinds?: string[];
      langextractClasses?: string[];
      tags?: string[];
      kmeansClusters?: number[];
      somCells?: string[];
      limit?: number;
    }): Promise<Array<{ packet_key: string; feature_revision: string; source_ref: string }>> {
      const limit = Math.max(1, Math.min(input.limit ?? 200, 5000));
      const workspaceRevision = validateWorkspaceRevision(input.workspaceRevision);
      const result = await pool.query<{ packet_key: string; feature_revision: string; source_ref: string }>(`
        SELECT packet_key, feature_revision, source_ref
        FROM atlas_observation_feature_rows
        WHERE feature_revision = $1
          AND ($2::text IS NULL OR workspace_revision = $2)
          AND (cardinality($3::text[]) = 0 OR ontology_classes @> $3::text[])
          AND (cardinality($4::text[]) = 0 OR ast_observation_kinds @> $4::text[])
          AND (cardinality($5::text[]) = 0 OR langextract_classes @> $5::text[])
          AND (cardinality($6::text[]) = 0 OR flattened_tags @> $6::text[])
          AND (cardinality($7::integer[]) = 0 OR kmeans_cluster_id = ANY($7::integer[]))
          AND (cardinality($8::text[]) = 0 OR concat(som_row, ':', som_col) = ANY($8::text[]))
        ORDER BY packet_key
        LIMIT $9
      `, [
        input.featureRevision,
        workspaceRevision,
        [...new Set(input.ontologyClasses ?? [])],
        [...new Set(input.astObservationKinds ?? [])],
        [...new Set(input.langextractClasses ?? [])],
        [...new Set(input.tags ?? [])],
        [...new Set(input.kmeansClusters ?? [])],
        [...new Set(input.somCells ?? [])],
        limit,
      ]);
      return result.rows.map((row) => ({
        packet_key: row.packet_key,
        feature_revision: row.feature_revision,
        source_ref: row.source_ref,
      }));
    },

    async exactSemanticSearch(): Promise<never> {
      throw new Error('OBSERVATION_FEATURE_SEMANTIC_SEARCH_OWNED_BY_CANONICAL_VECTOR_LANE');
    },
  };
}
