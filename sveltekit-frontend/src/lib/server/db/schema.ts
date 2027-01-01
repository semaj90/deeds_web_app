// KAG-DAG Architecture (Phase 79)
// src/lib/server/db/schema.ts
// Main schema file - re-exports from schema-postgres.ts
// This is the canonical schema for the legal AI application

export * from './schema-postgres.js';
export * from './schema-atlas-lut-validation.js';
export * from './schema-feature-label-evidence.js';
export * from './schema/evidence-multi-modal.js';
export * from './schema/scene-document-revisions.js';
export * from './schema/scene-assets.js';
export * from './schema/scene-asset-files.js';
export * from './schema/scene-generation-jobs.js';
export * from './schema/character-assets.js';
export * from './schema/atlas-render-material-presets.js';
export * from './schema/investigation.js';
export * from './schema/fictional-sim-runs.js';
export * from './schema/case-location-observations.js';
export * from './schema/spatial-primitives.js';

// Evidence CRUD + RAG Integration tables
export {
    JURISDICTIONS, auditOperationEnum,
    auditTableEnum,
    citationTags,
    evidenceTags, jurisdictionEnum, ragIndexMetadata, type AuditLogEntry
} from './schema-evidence-crud.js';

// Phase 80: Chat Messages Schema
export {
    chatMessageRoleEnum, chatMessages,
    chatMetadata, toolTraces, type ChatMessage, type ChatMetadata, type ToolTrace, type NewChatMessage, type NewChatMetadata, type NewToolTrace
} from './schema-chat.js';

// ACE Web Ingestion Schema
export {
    aceChunks, aceDocs, aceSources, type AceChunk
} from '../../db/schema/ace-web.js';

// Canvas & Autosaves Schema (Phase 76+ / NES Integration)
// export * from './schema-canvas-autosaves';
// export * from './schema-canvas';

// Phase 10: Packet Ontology Registry
export {
	packetTypeEnum, toolExecutionLog, toolExecutionStatsView,
	type ToolExecutionLog, type NewToolExecutionLog, type ToolExecutionStats
} from './schema/phase10-ontology.js';

// Phase 89 Preserved Tables - DO NOT DELETE
// Contains 1.2M+ records of error analysis data
export * from './schema-phase89-preserved.js';

// Warden Legal Evidence Schema (Phase 103 Integration)
export * from './warden-schema.js';

// Saved citation flow schema (citation bookmarks + annotations + board edges)
export {
	savedCitations,
	savedCitationAnnotations,
	evidenceBoardEdges,
	CITATION_ANNOTATION_EVENTS,
	CITATION_ANNOTATION_PROGRESS_STATES,
	type CitationAnnotationProgressState,
	citationAnnotationRedisKeys,
	type SavedCitationAnnotation,
	type NewSavedCitationAnnotation,
	type EvidenceBoardEdge,
	type NewEvidenceBoardEdge,
} from './schema/citations.js';

// Legacy analytics events table (compatibility only)
export { userAnalyticsEvents, type UserAnalyticsEvent, type NewUserAnalyticsEvent } from './schema/analytics.js';

// Search analytics pipeline tables (search-intelligence dashboard + QLoRA training)
export {
	chunkHitLog,       type ChunkHitLog,       type NewChunkHitLog,
	queryVariancePairs,type QueryVariancePair,  type NewQueryVariancePair,
	ragQueryLog,       type RagQueryLog,        type NewRagQueryLog,
	qloraExamples,     type QloraExample,       type NewQloraExample,
	responseFeedback,  type ResponseFeedback,   type NewResponseFeedback,
} from './schema/search-analytics.js';

// === UNIVERSAL LEGAL CORPUS SCHEMA ===
// Layer 1: Canonical legal structure
export {
	jurisdictions, type Jurisdiction, type NewJurisdiction
} from './schema/jurisdictions.js';
export {
	libraryDocuments, sourceTypeEnum, corpusTypeEnum, processingStatusEnum,
	type LibraryDocument, type NewLibraryDocument
} from './schema/library-documents.js';
export {
	libraryDocumentVersions,
	type LibraryDocumentVersion, type NewLibraryDocumentVersion
} from './schema/library-document-versions.js';
export {
	legalNodes, legalNodeTypeEnum,
	type LegalNode, type NewLegalNode
} from './schema/legal-nodes.js';
export {
	legalDefinitions,
	type LegalDefinition, type NewLegalDefinition
} from './schema/legal-definitions.js';
export {
	legalCitations, citationTypeEnum,
	type LegalCitation, type NewLegalCitation
} from './schema/legal-citations.js';

// Layer 2: Retrieval/index
export {
	legalChunks,
	type LegalChunk, type NewLegalChunk
} from './schema/legal-chunks.js';

// Pipeline & provenance
export {
	pageArtifacts,
	type PageArtifact, type NewPageArtifact
} from './schema/page-artifacts.js';
export {
	ingestionJobs,
	type IngestionJob, type NewIngestionJob
} from './schema/ingestion-jobs.js';
export {
	stateConstitutionSources,
	type StateConstitutionSource, type NewStateConstitutionSource
} from './schema/state-constitution-sources.js';

// Case ↔ corpus linkage
export {
	caseLibraryLinks, caseLinkCategoryEnum,
	type CaseLibraryLink, type NewCaseLibraryLink
} from './schema/case-library-links.js';

// Case ↔ person junction (persons_of_interest canonical def is in schema-postgres.ts)
export { casePersons } from './schema/persons.js';

// Drizzle relations for all legal corpus tables
export {
	jurisdictionsRelations, libraryDocumentsRelations,
	libraryDocumentVersionsRelations, legalNodesRelations,
	legalChunksRelations, legalDefinitionsRelations,
	legalCitationsRelations, pageArtifactsRelations,
	ingestionJobsRelations, stateConstitutionSourcesRelations
} from './schema/legal-relations.js';

// Phase 102: Persons of Interest & Legal Cases (Metadata spine dependencies)
// schema-postgres is the canonical source for `cases`, `casesRelations`,
// and `personsOfInterest`. Re-export only the spine-only additions here
// to avoid duplicate-symbol ambiguity errors (TS2308).
export {
	crimes, caseChunks,
	crimesRelations, caseChunksRelations,
} from './schema/legal-cases.js';

// Metadata Spine (Phase 78/79)
// codeRelations / CodeRelation / NewCodeRelation are already exported from schema-postgres above
export {
	metadataEnvelopes, codebaseAuditEvents, aceRetrievalRuns, aceRetrievalHits,
	type MetadataEnvelope, type NewMetadataEnvelope,
	type CodebaseAuditEvent, type NewCodebaseAuditEvent,
	type AceRetrievalRun, type NewAceRetrievalRun,
	type AceRetrievalHit, type NewAceRetrievalHit,
} from './schema/metadata-spine.js';

// KAG-DAG Architecture (Phase 79)
export * from './schema/kag-dag.js';
export * from './schema/directory-clusters.js';
export * from './schema/embedded-summaries.js';
export * from './schema/topology.js';
export * from './schema/graph-authority-v2.js';
export * from './schema/graph-analysis-runs.js';
export * from './schema/analysis-runs-v2.js';
export * from './schema/analysis-pass-results.js';
export * from './schema/model-analysis-runs.js';
export * from './schema/experiment-analysis-runs.js';
export * from './schema/graph-pathway-cards.js';
export * from './schema/admin-chat.js';
export * from './schema/admin-ai-skills.js';
export {
	gpuClusterCentroids,
	type GpuClusterCentroid,
	type NewGpuClusterCentroid
} from './schema/codebase-intelligence.js';
export {
	summaryCards,
	type SummaryCard,
	type NewSummaryCard
} from './schema/summary-cards.js';
export {
	tokenMapCards,
	type TokenMapCardRow,
	type NewTokenMapCardRow
} from './schema/token-map.js';
// schema-search defines rgSearchRuns/rgSearchHits which also live in schema-postgres.
// Export only the unique tables from schema-search to avoid barrel ambiguity.
export { rgSearchResults, searchCentroids } from './schema-search.js';
export * from './schema/models.js';
export * from './schema/admin-model-weights.js';
export * from './schema/files.js';
export * from './schema/memory-registry.js';
export * from './schema/schema-graph.js';
export * from './schema/schema-semantic-cache.js';
export * from './schema/documents-atlas.js';
export * from './schema/feature-registry.js';
export * from './schema/repo-function-registry.js';
export * from './schema/atlas-cards.js';
export * from './schema/synthesis-logs.js';

export * from './schema/atlas-dict.js';
export * from './schema/parent-atlas-jobs.js';
export * from './schema/parent-atlas-documents.js';
export * from './schema/atlas-feature-map-synthesized.js';
export * from './schema/route_runtime_packets.js';
export * from './schema/concept-records.js';
export * from './schema/retrieval-telemetry.js';
export * from './schema/retrieval-eval-times.js';
export * from './schema/kanban-tasks.js';
export * from './schema/agent-traces.js';
export * from './schema/atlas-packets.js';
export * from './schema/atlas-packet-chunk-lineage.js';
export * from './schema/library-identities.js';
export * from './schema/atlas-facts.js';
export * from './schema/packet-binary-registry.js';
export * from './schema/repo-function-registry.js';
export * from './schema/atlas-contract-fields.js';
export * from './schema/retrieval-provenance.js';
export * from './schema/atlas-acquisition.js';

// Parent Atlas manual-DDL planes. These declarations are exported for runtime
// Drizzle typing/querying; drizzle-kit migration ownership remains excluded in
// drizzle.config.ts.
export * from './schema/atlas-structural-intelligence.js';
export * from './schema/atlas-test-intelligence.js';
export * from './schema/external-doc-intelligence.js';
export * from './schema/openspec-evidence-fabric.js';
