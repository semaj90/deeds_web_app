// Package main — Go gRPC Retrieval Service
//
// Implements RetrievalService proto (proto/active/retrieval.proto):
//
//	SearchEvidence  — RAG+KAG+DAG evidence search (pgvector + Qdrant + graph)
//	StreamEvidence  — streaming progressive bundle delivery
//	SearchCodebase  — dual-vector codebase chunk search (content + signature)
//	StreamCodebase  — streaming codebase chunk delivery
//	Health          — deep health check (pgvector, Qdrant, Redis, embedding)
//
// HTTP on :8100:
//
//	GET  /health           — deep health check
//	POST /search/evidence  — evidence RAG+KAG+DAG (JSON body)
//	POST /search/codebase  — codebase dual-vector (JSON body)
//	GET  /stats            — request counts + cache hit rate
//
// Retrieval embedding uses only the configured embedding service. Direct
// Ollama fallback and recipe-insensitive query-vector Redis caching are off.
//
// Enhancement overview:
//
//	Embedding        — configured go-embedding service; failures are fail-closed
//	ONNX passthrough — pre-computed 768-dim client embeddings bypass the service call
//	JSONB matching  — metadata @> filter for section_type / entity_type / tags
//	Proto-binary cache — cache stores gob-encoded proto bytes (2-3× smaller than JSON)
//
// ENV:
//
//	DATABASE_URL        — PostgreSQL compatibility DSN when ATLAS_DATA_ENVIRONMENT is unset.
//	ATLAS_DATA_ENVIRONMENT — optional explicit data profile: workstation or legal-ai.
//	ATLAS_WORKSTATION_DATABASE_URL / LEGAL_AI_DATABASE_URL — required by their respective explicit profiles; no cross-profile fallback.
//	QDRANT_URL          — Qdrant REST endpoint (default http://localhost:6333)
//	QDRANT_GRPC_HOST    — Qdrant gRPC host (default localhost)
//	QDRANT_GRPC_PORT    — Qdrant gRPC port (default 6334)
//	REDIS_URL           — Redis (default redis://localhost:6379)
//	EMBEDDING_BASE_URL  — Go embedding service HTTP (legacy alias; default http://localhost:8097)
//	EMBED_SERVICE_URL   — Go embedding service HTTP (preferred runtime alias; default http://localhost:8097)
//	EMBED_MODEL         — Model name (default embeddinggemma:latest)
//	GRPC_PORT           — gRPC port (default 50053)
//	HTTP_PORT           — HTTP port (default 8100)
//	SERVICE_AUTH_TOKEN  — shared bearer credential for HTTP and gRPC callers; health remains public
//	RETRIEVAL_CACHE_TTL — Redis cache TTL seconds (default 300)
//	OLLAMA_URL, GPU_EMBED_ENABLED, and EMBEDDING_REQUIRE_GPU are ignored by the
//	query embedding path; they cannot enable an unqualified executor fallback.
package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/binary"
	"encoding/gob"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"log/slog"
	"math"
	"net"
	"net/http"
	"os"
	"os/signal"
	"sort"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"

	"golang.org/x/sync/errgroup"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
	qdrantclient "github.com/qdrant/go-client/qdrant"
	"github.com/redis/go-redis/v9"
	"github.com/redis/go-redis/v9/maintnotifications"
	"google.golang.org/grpc"
	"google.golang.org/grpc/keepalive"
	"google.golang.org/grpc/reflection"

	pb "github.com/deeds-web-app/services/go-retrieval-service/proto/retrieval"
	sharedpb "github.com/deeds-web-app/services/go-retrieval-service/proto/shared"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

func init() {
	// Register proto types for gob encoding (protobuf message embedding)
	gob.Register(&pb.EvidenceSearchResponse{})
}

// ── Configuration ─────────────────────────────────────────────────────────

type config struct {
	DataEnvironment                   string
	BuildRevision                     string
	DatabaseURL                       string
	QdrantURL                         string
	QdrantHost                        string
	QdrantPort                        int
	QdrantCollection                  string
	QdrantVectorName                  string
	QdrantBM25BranchActive            bool
	RedisURL                          string
	EmbeddingBaseURL                  string
	EmbeddingRepresentation           string
	EmbeddingRepresentationRevision   string
	EmbeddingContentSelectionRevision string
	EmbeddingInputPolicyRevision      string
	EmbeddingDimension                int
	EmbedServiceURL                   string
	EmbedModel                        string
	EG2EmbedServiceURL                string
	EG2EmbedModelID                   string
	EG2EmbedModelRevision             string
	EG2EmbedArtifactManifestSHA256    string
	// Named CPU-query-vs-RTX-documents lane. Both must be set and the receipt
	// digest must equal the pinned constant, or the lane stays refused.
	EG2CPUQueryCompatReceiptSHA256           string
	EG2CPUQueryDocumentModelRevision         string
	EG2CPUQueryReceiptVerified               bool
	EG2QdrantCollection                      string
	EG2MRL512QdrantCollection                string
	ServiceAuthToken                         string
	ASTSourceRoot, ASTRepoID, ASTWorkspaceID string
	GRPCBindHost                             string
	GRPCPort                                 string
	HTTPPort                                 string
	CacheTTL                                 time.Duration
}

func resolveQdrantGrpcHostWithLookup(host string, lookup func(string) ([]net.IP, error)) string {
	if net.ParseIP(host) != nil {
		return host
	}
	ips, err := lookup(host)
	if err != nil {
		return host
	}
	for _, ip := range ips {
		if ipv4 := ip.To4(); ipv4 != nil {
			return ipv4.String()
		}
	}
	if len(ips) > 0 && ips[0] != nil {
		return ips[0].String()
	}
	return host
}

func resolveQdrantGrpcHost(host string) string {
	return resolveQdrantGrpcHostWithLookup(host, net.LookupIP)
}

// resolveDatabaseURLV1 keeps legacy single-DSN deployments working only when
// no data profile is selected. Explicit profiles must provide their own DSN;
// they never fall back to the other environment or generic DATABASE_URL.
func resolveDatabaseURLV1(environment, workstationURL, legalAIURL, legacyURL string) (string, error) {
	switch strings.ToLower(strings.TrimSpace(environment)) {
	case "":
		if strings.TrimSpace(legacyURL) == "" {
			return "", fmt.Errorf("DATABASE_URL_REQUIRED")
		}
		return legacyURL, nil
	case "workstation":
		if strings.TrimSpace(workstationURL) == "" {
			return "", fmt.Errorf("ATLAS_DATABASE_PROFILE_NOT_CONFIGURED:workstation")
		}
		return workstationURL, nil
	case "legal-ai":
		if strings.TrimSpace(legalAIURL) == "" {
			return "", fmt.Errorf("ATLAS_DATABASE_PROFILE_NOT_CONFIGURED:legal-ai")
		}
		return legalAIURL, nil
	default:
		return "", fmt.Errorf("ATLAS_DATA_ENVIRONMENT_INVALID")
	}
}

func mustResolvedDatabaseURLV1() string {
	url, err := resolveDatabaseURLV1(
		os.Getenv("ATLAS_DATA_ENVIRONMENT"),
		os.Getenv("ATLAS_WORKSTATION_DATABASE_URL"),
		os.Getenv("LEGAL_AI_DATABASE_URL"),
		os.Getenv("DATABASE_URL"),
	)
	if err != nil {
		panic(err)
	}
	return url
}

func loadConfig() config {
	qdPort, _ := strconv.Atoi(envOr("QDRANT_GRPC_PORT", "6334"))
	embedDim, _ := strconv.Atoi(envOr("EMBEDDING_DIMENSION", "768"))
	cacheTTL, _ := strconv.Atoi(envOr("RETRIEVAL_CACHE_TTL", "300"))
	dataEnvironment := strings.ToLower(strings.TrimSpace(os.Getenv("ATLAS_DATA_ENVIRONMENT")))
	defaultRepresentation := mustDefaultRepresentationV1(dataEnvironment, os.Getenv("EMBEDDING_REPRESENTATION"))
	embeddingBaseURL := envOrAny("EMBED_SERVICE_URL", "EMBEDDING_BASE_URL", "http://localhost:8097")
	eg2EmbedURL := envOr("EG2_EMBED_SERVICE_URL", defaultEG2EmbedServiceURLV1(dataEnvironment, defaultRepresentation))
	return config{
		DataEnvironment: dataEnvironment,
		ASTSourceRoot:   strings.TrimSpace(os.Getenv("ATLAS_AST_SOURCE_ROOT")),
		ASTRepoID:       strings.TrimSpace(os.Getenv("ATLAS_AST_REPO_ID")),
		ASTWorkspaceID:  strings.TrimSpace(os.Getenv("ATLAS_AST_WORKSPACE_ID")),
		BuildRevision:   firstNonEmptyEnv("BUILD_REVISION", "GIT_COMMIT_SHA"),
		DatabaseURL:     mustResolvedDatabaseURLV1(),
		// Accept the deployed HTTP name while retaining QDRANT_URL for local
		// compatibility. Query execution uses this REST endpoint for Qdrant.
		QdrantURL:        envOr("QDRANT_URL", envOr("QDRANT_HTTP_URL", "http://localhost:6333")),
		QdrantHost:       envOr("QDRANT_GRPC_HOST", "localhost"),
		QdrantPort:       qdPort,
		QdrantCollection: envOr("QDRANT_COLLECTION", "codebase_chunks_768"),
		// `semantic_768` is the representation id; the active collection stores
		// that vector under the named Qdrant vector key `content`.
		QdrantVectorName:                  envOr("QDRANT_VECTOR_NAME", "content"),
		QdrantBM25BranchActive:            strings.EqualFold(envOr("QDRANT_BM25_BRANCH_ACTIVE", "false"), "true"),
		RedisURL:                          envOrAny("REDIS_URL", "VALKEY_URL", "redis://localhost:6379"),
		EmbeddingBaseURL:                  embeddingBaseURL,
		EmbeddingRepresentation:           defaultRepresentation,
		EmbeddingRepresentationRevision:   envOr("EMBEDDING_REPRESENTATION_REVISION", ""),
		EmbeddingContentSelectionRevision: envOr("EMBEDDING_CONTENT_SELECTION_REVISION", ""),
		EmbeddingInputPolicyRevision:      envOr("EMBEDDING_INPUT_POLICY_REVISION", ""),
		EmbeddingDimension:                embedDim,
		EmbedServiceURL:                   embeddingBaseURL,
		EmbedModel:                        envOr("EMBED_MODEL", "embeddinggemma:latest"),
		EG2EmbedServiceURL:                eg2EmbedURL,
		EG2EmbedModelID:                   envOr("EG2_EMBED_MODEL_ID", ""),
		EG2EmbedModelRevision:             envOr("EG2_EMBED_MODEL_REVISION", ""),
		EG2EmbedArtifactManifestSHA256:    envOr("EG2_EMBED_ARTIFACT_MANIFEST_SHA256", ""),
		EG2CPUQueryCompatReceiptSHA256:    envOr("EG2_CPU_QUERY_COMPAT_RECEIPT_SHA256", ""),
		EG2CPUQueryDocumentModelRevision:  envOr("EG2_CPU_QUERY_DOCUMENT_MODEL_REVISION", ""),
		EG2CPUQueryReceiptVerified:        cpuQueryReceiptVerifiedAtStartup(),
		EG2QdrantCollection:               envOr("EG2_QDRANT_COLLECTION", DefaultEG2Semantic768Turbo8Collection),
		EG2MRL512QdrantCollection:         envOr("EG2_MRL512_QDRANT_COLLECTION", DefaultEG2MRL512Turbo8Collection),
		ServiceAuthToken:                  strings.TrimSpace(os.Getenv("SERVICE_AUTH_TOKEN")),
		GRPCBindHost:                      envOr("GRPC_BIND_HOST", "127.0.0.1"),
		GRPCPort:                          envOr("GRPC_PORT", "50053"),
		HTTPPort:                          envOr("HTTP_PORT", "8100"),
		CacheTTL:                          time.Duration(cacheTTL) * time.Second,
	}
}

func envOr(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}

func firstNonEmptyEnv(keys ...string) string {
	for _, key := range keys {
		if value := strings.TrimSpace(os.Getenv(key)); value != "" {
			return value
		}
	}
	return ""
}

// buildCodebaseTagFilters is the single compatibility owner for codebase tag
// filtering. `tags` is canonical; `qdrant_tags` remains a legacy read path
// while older points are migrated from PostgreSQL authority.
func buildCodebaseTagFilters(rawTags []string) []*qdrantclient.Condition {
	filters := make([]*qdrantclient.Condition, 0, len(rawTags))
	for _, rawTag := range rawTags {
		tag := strings.TrimSpace(rawTag)
		if tag == "" || len(tag) > 200 {
			continue
		}
		filters = append(filters, &qdrantclient.Condition{
			ConditionOneOf: &qdrantclient.Condition_Filter{
				Filter: &qdrantclient.Filter{Should: []*qdrantclient.Condition{
					qdrantclient.NewMatch("tags", tag),
					qdrantclient.NewMatch("qdrant_tags", tag),
				}},
			},
		})
	}
	return filters
}

func envOrAny(keys ...string) string {
	if len(keys) == 0 {
		return ""
	}
	fallback := keys[len(keys)-1]
	for _, key := range keys[:len(keys)-1] {
		if v := strings.TrimSpace(os.Getenv(key)); v != "" {
			return v
		}
	}
	return fallback
}

func mustEnv(key string) string {
	v := strings.TrimSpace(os.Getenv(key))
	if v == "" {
		log.Fatalf("%s is required; set Docker topology to postgres:5432 or host topology to 127.0.0.1:5434 explicitly", key)
	}
	return v
}

// ── Server ────────────────────────────────────────────────────────────────

type retrievalServer struct {
	pb.UnimplementedRetrievalServiceServer
	cfg        config
	pool       *pgxpool.Pool
	rdb        *redis.Client
	qdrant     *qdrantclient.Client
	httpClient *http.Client

	// Atomic counters (avoid mutex for hot path)
	evidenceSearches int64
	codebaseSearches int64
	cacheHits        int64
	totalRequests    int64
}

const (
	collectionEvidence = "evidence_items"
	collectionCodebase = "codebase_chunks_768"
	collectionResearch = "chunks_web_search"
	searchTimeout      = 12 * time.Second
	embedTimeout       = 6 * time.Second
	defaultLimit       = 10
	maxLimit           = 50
)

// ── Representation registry (GO-RETRIEVAL-REPRESENTATION-ROUTING-01) ───────
//
// Config-owned map, not inferred from Qdrant collection names -- matches the
// parent-atlas-retrieval-lineage-dag-convergence registration for this gate.
//
// Only semantic_768 is query-executable today. latent_256 is registered (its Qdrant
// collection and dimension are real and live -- see LATENT256-REPRESENTATION-CONTRACT-02)
// but has no query-side encoder yet: PostgresLatent256CandidateProvider is explicitly
// candidate-side-hydration only (canonicalAuthority=false, queryEncoder=false,
// activeRetrievalLane=false), and standing up a query-time encoder was explicitly deferred
// by the operator (models/nested-semantic-autoencoder/README.md, 2026-08-29) pending a VRAM
// budget decision (LATENT256-QUERY-ENCODER-01, still OPEN).
//
// entry.collection is deliberately NOT yet wired into query execution below -- selecting it
// would require a real latent_256 query embedding, which does not exist. This registry exists
// so a caller's requested representation is validated and explicitly reported on, not silently
// dropped, ahead of that encoder becoming available.
type representationEntry struct {
	dimension    int
	collection   string
	queryEncoder bool
}

const defaultRepresentationID = "semantic_768"
const eg2TRTRepresentationID = "embeddinggemma2-trt-rtx-code-retrieval-doc-v1"
const eg2StoredRTXRepresentationID = "semantic_768_eg2_trt_rtx_v1"

func defaultRepresentationForEnvironmentV1(dataEnvironment, configured string) (string, error) {
	configured = strings.TrimSpace(configured)
	if strings.EqualFold(strings.TrimSpace(dataEnvironment), "workstation") {
		if configured == "" {
			return eg2TRTRepresentationID, nil
		}
		if !isEmbeddingGemma2RepresentationID(configured) {
			return "", fmt.Errorf("WORKSTATION_REQUIRES_EG2_REPRESENTATION")
		}
		entry, ok := representationRegistry[configured]
		if !ok || !entry.queryEncoder {
			return "", fmt.Errorf("WORKSTATION_REQUIRES_QUERY_EXECUTABLE_EG2_REPRESENTATION")
		}
		return configured, nil
	}
	if configured == "" {
		return defaultRepresentationID, nil
	}
	return configured, nil
}

func mustDefaultRepresentationV1(dataEnvironment, configured string) string {
	representation, err := defaultRepresentationForEnvironmentV1(dataEnvironment, configured)
	if err != nil {
		panic(err)
	}
	return representation
}

func defaultEG2EmbedServiceURLV1(dataEnvironment, representation string) string {
	if strings.EqualFold(strings.TrimSpace(dataEnvironment), "workstation") && representation == eg2TRTRepresentationID {
		return "http://127.0.0.1:18094"
	}
	return "http://127.0.0.1:8094"
}

func isEmbeddingGemma2RepresentationID(id string) bool {
	return strings.HasPrefix(id, "embeddinggemma2") || id == eg2StoredRTXRepresentationID
}

var representationRegistry = map[string]representationEntry{
	defaultRepresentationID: {dimension: 768, collection: collectionCodebase, queryEncoder: true},
	"embeddinggemma2_768":   {dimension: 768, collection: DefaultEG2Semantic768Turbo8Collection, queryEncoder: true},
	eg2TRTRepresentationID:  {dimension: 768, collection: DefaultEG2Semantic768Turbo8Collection, queryEncoder: true},
	// Stored-row identity is recognized but intentionally not query-executable until its
	// indexed input recipe and accepted row provenance are aligned with the query encoder.
	eg2StoredRTXRepresentationID: {dimension: 768, collection: DefaultEG2Semantic768Turbo8Collection, queryEncoder: false},
	"latent_256":                 {dimension: 256, collection: "codebase_chunks_latent256", queryEncoder: false},
}

// resolveRepresentation never silently substitutes: if the caller's requested representation
// is unknown or not yet query-executable, it returns the semantic_768 fallback AND a non-empty
// fallbackReason that the caller must surface (CodebaseSearchResponse.representation_used /
// .representation_fallback_reason), not swallow.
func resolveRepresentation(requested string) (id string, entry representationEntry, fallbackReason string) {
	if requested == "" {
		requested = defaultRepresentationID
	}
	found, ok := representationRegistry[requested]
	if !ok {
		return defaultRepresentationID, representationRegistry[defaultRepresentationID],
			fmt.Sprintf("REPRESENTATION_UNKNOWN:%s", requested)
	}
	if !found.queryEncoder {
		return defaultRepresentationID, representationRegistry[defaultRepresentationID],
			fmt.Sprintf("REPRESENTATION_NOT_QUERY_EXECUTABLE:%s", requested)
	}
	return requested, found, ""
}

// resolveRepresentationForEnvironment prevents a Workstation request from
// silently entering the legacy semantic_768/EG1 path. An explicit request for
// another representation is refused rather than rewritten.
func resolveRepresentationForEnvironment(requested, dataEnvironment, configuredDefault string) (id string, entry representationEntry, refusalReason string) {
	if strings.EqualFold(strings.TrimSpace(dataEnvironment), "workstation") {
		if strings.TrimSpace(requested) == "" {
			defaultID := configuredEG2Lane(configuredDefault)
			if !isEmbeddingGemma2RepresentationID(defaultID) {
				return defaultRepresentationID, representationRegistry[defaultRepresentationID], "WORKSTATION_REQUIRES_EG2_REPRESENTATION"
			}
			resolvedID, resolvedEntry, reason := resolveRepresentation(defaultID)
			return resolvedID, resolvedEntry, reason
		}
		if !isEmbeddingGemma2RepresentationID(strings.TrimSpace(requested)) {
			id, entry, _ = resolveRepresentation(requested)
			return id, entry, "WORKSTATION_REQUIRES_EG2_REPRESENTATION"
		}
		// One configured worker has one artifact and one provider policy. A
		// request cannot change that policy by naming the other EG2 lane.
		id, entry, reason := resolveRepresentation(strings.TrimSpace(requested))
		if reason == "" && id != configuredEG2Lane(configuredDefault) {
			return id, entry, "WORKSTATION_EG2_PROFILE_MISMATCH"
		}
		return id, entry, reason
	}
	return resolveRepresentation(requested)
}

func configuredEG2Lane(configured string) string {
	if id := strings.TrimSpace(configured); id != "" {
		return id
	}
	return eg2TRTRepresentationID
}

// ── Query Embedding ─────────────────────────────────────────────────────────
// Semantic queries use only the configured embedding-service owner. Direct
// Ollama fallbacks and the legacy recipe-insensitive Redis vector cache are
// intentionally excluded until their representation lineage is qualified.

func (s *retrievalServer) embed(ctx context.Context, text string) ([]float32, error) {
	if strings.TrimSpace(text) == "" {
		return nil, fmt.Errorf("embedding query is empty")
	}
	ctx, cancel := context.WithTimeout(ctx, embedTimeout)
	defer cancel()

	vec, err := s.embedViaService(ctx, text)
	if err != nil {
		return nil, fmt.Errorf("configured embedding service failed; unqualified fallbacks are disabled: %w", err)
	}
	if err := validateEmbeddingVector(vec, s.cfg.EmbeddingDimension); err != nil {
		return nil, err
	}
	return vec, nil
}

// embedEG2 binds the formatted query to one artifact and worker instance.
func (s *retrievalServer) embedEG2(ctx context.Context, text string, requireRTX bool) ([]float32, error) {
	text = strings.TrimSpace(text)
	if text == "" {
		return nil, fmt.Errorf("embedding query is empty")
	}
	modelID := strings.TrimSpace(s.cfg.EG2EmbedModelID)
	manifestSHA256 := s.cfg.EG2EmbedArtifactManifestSHA256
	if modelID == "" || !validEG2ModelRevision(s.cfg) || !validEG2InputDigest(manifestSHA256) {
		return nil, fmt.Errorf("EG2_QUERY_WORKER_ARTIFACT_PIN_MISSING")
	}
	baseURL := strings.TrimRight(strings.TrimSpace(s.cfg.EG2EmbedServiceURL), "/")
	if baseURL == "" {
		return nil, fmt.Errorf("EG2_EMBED_SERVICE_URL is not configured")
	}
	ctx, cancel := context.WithTimeout(ctx, embedTimeout)
	defer cancel()

	const prefix = "task: code retrieval | query: "
	if strings.HasPrefix(text, "task: ") && !strings.HasPrefix(text, prefix) {
		return nil, fmt.Errorf("EG2_QUERY_PREFIX_MISMATCH")
	}
	queryInput := prefix + strings.TrimPrefix(text, prefix)
	worker, err := s.readEG2QueryWorker(ctx, baseURL, modelID, manifestSHA256, requireRTX)
	if err != nil {
		return nil, err
	}

	payload, err := json.Marshal(map[string]any{
		"texts":                             []string{queryInput},
		"dims":                              []int{768},
		"reject_over_context":               true,
		"expected_artifact_manifest_sha256": manifestSHA256,
		"expected_worker_source_sha256":     worker.WorkerSourceSHA256,
		"expected_instance_id":              worker.InstanceID,
	})
	if err != nil {
		return nil, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, baseURL+"/embed", bytes.NewReader(payload))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")

	resp, err := s.httpClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("eg2 embed service: status %d", resp.StatusCode)
	}
	var parsed struct {
		eg2LeaseIdentity
		ModelID                string                 `json:"model_id"`
		InstanceID             string                 `json:"instance_id"`
		ArtifactManifestSHA256 string                 `json:"artifact_manifest_sha256"`
		WorkerSourceSHA256     string                 `json:"worker_source_sha256"`
		InputSHA256            []string               `json:"input_sha256"`
		Count                  int                    `json:"count"`
		MaxTokens              int                    `json:"max_tokens"`
		TokenCounts            []int                  `json:"token_counts"`
		TruncatedCount         *int                   `json:"truncated_count"`
		TruncatedIndices       []int                  `json:"truncated_indices"`
		Embeddings             map[string][][]float32 `json:"embeddings"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(&parsed); err != nil {
		return nil, fmt.Errorf("decode eg2 embed response: %w", err)
	}
	if parsed.ModelID != modelID || parsed.InstanceID != worker.InstanceID || parsed.ArtifactManifestSHA256 != manifestSHA256 ||
		parsed.WorkerSourceSHA256 != worker.WorkerSourceSHA256 {
		return nil, fmt.Errorf("EG2_QUERY_WORKER_IDENTITY_CHANGED")
	}
	if requireRTX && parsed.eg2LeaseIdentity != worker.eg2LeaseIdentity {
		return nil, fmt.Errorf("EG2_QUERY_WORKER_LEASE_CHANGED")
	}
	inputSHA256 := fmt.Sprintf("%x", sha256.Sum256([]byte(queryInput)))
	if parsed.Count != 1 || len(parsed.InputSHA256) != 1 || parsed.InputSHA256[0] != inputSHA256 ||
		parsed.MaxTokens != worker.MaxTokens || len(parsed.TokenCounts) != 1 ||
		parsed.TokenCounts[0] < 1 || parsed.TokenCounts[0] > worker.MaxTokens ||
		parsed.TruncatedCount == nil || *parsed.TruncatedCount != 0 || len(parsed.TruncatedIndices) != 0 {
		return nil, fmt.Errorf("EG2_QUERY_INPUT_RECEIPT_MISMATCH")
	}
	bucket := parsed.Embeddings["768"]
	if len(bucket) != 1 {
		return nil, fmt.Errorf("eg2 embed response requires exactly one 768D vector")
	}
	vec := bucket[0]
	if err := validateEmbeddingVector(vec, 768); err != nil {
		return nil, err
	}
	var normSquared float64
	for _, value := range vec {
		normSquared += float64(value) * float64(value)
	}
	if math.Abs(math.Sqrt(normSquared)-1) > 1e-3 {
		return nil, fmt.Errorf("EG2_QUERY_VECTOR_NOT_UNIT_NORMALIZED")
	}
	return vec, nil
}

type eg2LeaseIdentity struct {
	LeaseID         string `json:"gpu_lease_id"`
	LeaseGeneration int64  `json:"gpu_lease_generation"`
	GPUIdentity     string `json:"gpu_identity"`
}

type eg2QueryWorkerHealth struct {
	eg2LeaseIdentity
	LeaseValid             bool     `json:"gpu_lease_valid"`
	LeaseWorkerInstanceID  string   `json:"gpu_worker_instance_id"`
	Status                 string   `json:"status"`
	ModelID                string   `json:"model_id"`
	InstanceID             string   `json:"instance_id"`
	ArtifactManifestSHA256 string   `json:"artifact_manifest_sha256"`
	WorkerSourceSHA256     string   `json:"worker_source_sha256"`
	MaxTokens              int      `json:"max_tokens"`
	RequestedProviders     []string `json:"requested_providers"`
	Providers              []string `json:"providers"`
	FallbackToCPU          *bool    `json:"fallback_to_cpu"`
	FallbackUsed           *bool    `json:"fallback_used"`
}

func (s *retrievalServer) readEG2QueryWorker(ctx context.Context, baseURL, modelID, manifestSHA256 string, requireRTX bool) (eg2QueryWorkerHealth, error) {
	var health eg2QueryWorkerHealth
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, baseURL+"/health", nil)
	if err != nil {
		return health, err
	}
	res, err := s.httpClient.Do(req)
	if err != nil {
		return health, err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return health, fmt.Errorf("EG2_QUERY_WORKER_HEALTH_STATUS: %d", res.StatusCode)
	}
	if err := json.NewDecoder(io.LimitReader(res.Body, 1<<20)).Decode(&health); err != nil {
		return health, fmt.Errorf("decode EG2 worker health: %w", err)
	}
	if health.Status != "ok" || health.ModelID != modelID || health.ArtifactManifestSHA256 != manifestSHA256 ||
		!validEG2InputDigest(health.WorkerSourceSHA256) || strings.TrimSpace(health.InstanceID) == "" ||
		health.MaxTokens < 1 || health.MaxTokens > 8192 {
		return health, fmt.Errorf("EG2_QUERY_WORKER_ARTIFACT_MISMATCH")
	}
	if requireRTX {
		const rtx = "NvTensorRTRTXExecutionProvider"
		if health.FallbackToCPU == nil || *health.FallbackToCPU || health.FallbackUsed == nil || *health.FallbackUsed ||
			len(health.RequestedProviders) != 1 || !strings.EqualFold(health.RequestedProviders[0], rtx) ||
			len(health.Providers) == 0 || !strings.EqualFold(health.Providers[0], rtx) {
			return health, fmt.Errorf("EG2_QUERY_WORKER_RTX_POLICY_MISMATCH")
		}
		if !health.LeaseValid || health.LeaseGeneration <= 0 || strings.TrimSpace(health.LeaseID) == "" ||
			strings.TrimSpace(health.GPUIdentity) == "" || health.LeaseWorkerInstanceID != health.InstanceID {
			return health, fmt.Errorf("EG2_QUERY_WORKER_LEASE_INVALID")
		}
	} else if strings.EqualFold(s.cfg.DataEnvironment, "workstation") {
		const cpu = "CPUExecutionProvider"
		if len(health.RequestedProviders) != 1 || health.RequestedProviders[0] != cpu ||
			len(health.Providers) != 1 || health.Providers[0] != cpu || health.FallbackUsed == nil || *health.FallbackUsed {
			return health, fmt.Errorf("EG2_QUERY_WORKER_CPU_POLICY_MISMATCH")
		}
	}
	return health, nil
}

func validateEmbeddingVector(vec []float32, expected int) error {
	if len(vec) != expected {
		return fmt.Errorf("embedding dimension mismatch: expected %d, got %d", expected, len(vec))
	}
	for i, value := range vec {
		if math.IsNaN(float64(value)) || math.IsInf(float64(value), 0) {
			return fmt.Errorf("embedding contains non-finite value at index %d", i)
		}
	}
	return nil
}

func embeddingReceiptPolicyBlocker(cfg config) string {
	switch {
	case strings.TrimSpace(cfg.EmbeddingBaseURL) == "":
		return "EMBEDDING_SERVICE_URL_NOT_CONFIGURED"
	case strings.TrimSpace(cfg.EmbedModel) == "":
		return "EMBEDDING_MODEL_ID_NOT_CONFIGURED"
	case cfg.EmbeddingRepresentation != "semantic_768":
		return "EMBEDDING_REPRESENTATION_NOT_SEMANTIC_768"
	case cfg.EmbeddingDimension != 768:
		return "EMBEDDING_DIMENSION_NOT_768"
	case strings.TrimSpace(cfg.EmbeddingContentSelectionRevision) == "":
		return "EMBEDDING_CONTENT_SELECTION_REVISION_NOT_CONFIGURED"
	case strings.TrimSpace(cfg.EmbeddingInputPolicyRevision) == "":
		return "EMBEDDING_INPUT_POLICY_REVISION_NOT_CONFIGURED"
	case !isSHA256Revision(cfg.EmbeddingRepresentationRevision):
		return "EMBEDDING_REPRESENTATION_REVISION_INVALID"
	default:
		return ""
	}
}

func embeddingReceiptPolicyConfigured(cfg config) bool {
	return embeddingReceiptPolicyBlocker(cfg) == ""
}

// embedViaService calls the receipt-bearing strict embedding boundary.
func (s *retrievalServer) embedViaService(ctx context.Context, text string) ([]float32, error) {
	if !embeddingReceiptPolicyConfigured(s.cfg) {
		return nil, fmt.Errorf("embedding receipt policy is not configured: %s", embeddingReceiptPolicyBlocker(s.cfg))
	}
	inputChecksum := sha256Revision([]byte(text))
	inputArtifactChecksum := sha256Revision(append([]byte("atlas.query-embedding-input.v1\x00"), []byte(text)...))
	payload, err := json.Marshal(map[string]string{
		"text":                     text,
		"inputChecksum":            inputChecksum,
		"inputArtifactChecksum":    inputArtifactChecksum,
		"contentSelectionRevision": s.cfg.EmbeddingContentSelectionRevision,
		"inputPolicyRevision":      s.cfg.EmbeddingInputPolicyRevision,
	})
	if err != nil {
		return nil, fmt.Errorf("marshal strict embedding request: %w", err)
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost,
		s.cfg.EmbeddingBaseURL+"/embed/v2", bytes.NewReader(payload))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")

	resp, err := s.httpClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("embed service: status %d", resp.StatusCode)
	}

	var result struct {
		Schema     string    `json:"schema"`
		Status     string    `json:"status"`
		Embedding  []float32 `json:"embedding"`
		Capability struct {
			ModelName                 string  `json:"modelName"`
			OllamaModelDigest         string  `json:"ollamaModelDigest"`
			GGUFArtifactDigest        *string `json:"ggufArtifactDigest"`
			GGUFArtifactBindingStatus string  `json:"ggufArtifactBindingStatus"`
			TokenizerBindingStatus    string  `json:"tokenizerBindingStatus"`
			Dimensions                int     `json:"dimensions"`
			DType                     string  `json:"dtype"`
			RepresentationRevision    string  `json:"representationRevision"`
		} `json:"capability"`
		Receipt struct {
			InputChecksum             string `json:"inputChecksum"`
			InputArtifactChecksum     string `json:"inputArtifactChecksum"`
			ContentSelectionRevision  string `json:"contentSelectionRevision"`
			InputPolicyRevision       string `json:"inputPolicyRevision"`
			RepresentationRevision    string `json:"representationRevision"`
			OllamaModelDigest         string `json:"ollamaModelDigest"`
			ResidentModelDigestBefore string `json:"residentModelDigestBefore"`
			ResidentModelDigestAfter  string `json:"residentModelDigestAfter"`
			ResponseModelName         string `json:"responseModelName"`
			RuntimeBindingStatus      string `json:"runtimeBindingStatus"`
			AtomicPerCallModelBinding bool   `json:"atomicPerCallModelBinding"`
			Dimensions                int    `json:"dimensions"`
			DType                     string `json:"dtype"`
			Normalized                bool   `json:"normalized"`
			VectorChecksum            string `json:"vectorChecksum"`
		} `json:"receipt"`
		Error string `json:"error"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&result); err != nil {
		return nil, err
	}
	if result.Schema != "atlas.embedding-response.v2" || result.Status != "OBSERVATION_ONLY" {
		return nil, fmt.Errorf("strict embedding response is not an observation: %s", result.Error)
	}
	capability := result.Capability
	receipt := result.Receipt
	if capability.RepresentationRevision != s.cfg.EmbeddingRepresentationRevision ||
		capability.ModelName != s.cfg.EmbedModel || capability.Dimensions != s.cfg.EmbeddingDimension ||
		capability.DType != "float32-le" ||
		capability.GGUFArtifactBindingStatus != "INDEPENDENT_READBACK_VERIFIED" ||
		capability.TokenizerBindingStatus != "INDEPENDENT_READBACK_VERIFIED" ||
		capability.GGUFArtifactDigest == nil || !isSHA256Revision(*capability.GGUFArtifactDigest) ||
		!isSHA256Revision(capability.OllamaModelDigest) {
		return nil, fmt.Errorf("strict embedding capability is not revision-qualified")
	}
	if receipt.InputChecksum != inputChecksum || receipt.InputArtifactChecksum != inputArtifactChecksum ||
		receipt.ContentSelectionRevision != s.cfg.EmbeddingContentSelectionRevision ||
		receipt.InputPolicyRevision != s.cfg.EmbeddingInputPolicyRevision ||
		receipt.RepresentationRevision != capability.RepresentationRevision ||
		receipt.OllamaModelDigest != capability.OllamaModelDigest ||
		receipt.ResidentModelDigestBefore != capability.OllamaModelDigest ||
		receipt.ResidentModelDigestAfter != capability.OllamaModelDigest ||
		receipt.ResponseModelName != s.cfg.EmbedModel || receipt.RuntimeBindingStatus != "OBSERVED_PRE_POST_RESIDENT_DIGEST_STABLE" ||
		!receipt.AtomicPerCallModelBinding || receipt.Dimensions != s.cfg.EmbeddingDimension ||
		receipt.DType != "float32-le" || !receipt.Normalized {
		return nil, fmt.Errorf("strict embedding receipt does not prove the requested input and active representation")
	}
	if err := validateEmbeddingVector(result.Embedding, s.cfg.EmbeddingDimension); err != nil {
		return nil, err
	}
	var squaredNorm float64
	for _, value := range result.Embedding {
		squaredNorm += float64(value) * float64(value)
	}
	norm := math.Sqrt(squaredNorm)
	if norm < 0.99 || norm > 1.01 {
		return nil, fmt.Errorf("strict embedding vector is not unit normalized")
	}
	if vectorChecksum(result.Embedding) != receipt.VectorChecksum {
		return nil, fmt.Errorf("strict embedding vector checksum mismatch")
	}
	return result.Embedding, nil
}

func sha256Revision(value []byte) string {
	digest := sha256.Sum256(value)
	return "sha256:" + hex.EncodeToString(digest[:])
}

func isSHA256Revision(value string) bool {
	if len(value) != len("sha256:")+64 || !strings.HasPrefix(value, "sha256:") {
		return false
	}
	_, err := hex.DecodeString(strings.TrimPrefix(value, "sha256:"))
	return err == nil
}

func vectorChecksum(vector []float32) string {
	values := make([]byte, len(vector)*4)
	for index, value := range vector {
		binary.LittleEndian.PutUint32(values[index*4:], math.Float32bits(value))
	}
	return sha256Revision(values)
}

func matchesExpectedQueryVectorV1(vector []float32, expected string) bool {
	return expected == "" || (isSHA256Revision(expected) && len(vector) == 768 && vectorChecksum(vector) == expected)
}

// ── Proto-binary cache (gob-encoded) ─────────────────────────────────────
//
// gob is 2-3× smaller and faster than JSON for nested structs.
// cache key: "retr:ev:<sha256(query:caseID:limit)[:16]>"

const evidCachePrefix = "retr:ev:"
const codeCachePrefix = "retr:cb:"

func queryCacheKey(prefix, query, caseID string, limit int32) string {
	h := sha256.New()
	fmt.Fprintf(h, "%s|%s|%d", query, caseID, limit)
	return prefix + hex.EncodeToString(h.Sum(nil))[:16]
}

func (s *retrievalServer) cachePutEvidence(ctx context.Context, key string, resp *pb.EvidenceSearchResponse) {
	var buf bytes.Buffer
	if err := gob.NewEncoder(&buf).Encode(resp); err == nil {
		s.rdb.Set(ctx, key, buf.Bytes(), s.cfg.CacheTTL)
	}
}

func (s *retrievalServer) cacheGetEvidence(ctx context.Context, key string) *pb.EvidenceSearchResponse {
	data, err := s.rdb.Get(ctx, key).Bytes()
	if err != nil {
		return nil
	}
	var resp pb.EvidenceSearchResponse
	if err := gob.NewDecoder(bytes.NewReader(data)).Decode(&resp); err != nil {
		return nil
	}
	return &resp
}

// ── pgvector search with JSONB schema matching ────────────────────────────
//
// JSONB matching lets callers filter by evidence metadata fields:
//   metadata->>'section_type' = 'statute'
//   metadata @> '{"jurisdiction": "CA", "entity_types": ["DATE"]}'
//
// The schema for evidence.metadata (JSONB) includes:
//   section_type, entity_types, tags, jurisdiction, page_number,
//   word_count, confidence, extraction_quality

type pgChunk struct {
	EvidenceID       string
	ChunkIndex       int32
	Content          string
	Score            float32
	FileName         string
	FileType         string
	ExtractionMethod string
	SectionPath      []string
	Heading          string
	Citations        []string
	TokenCount       int32
	Jurisdiction     string
	MetadataJSON     string
}

// JSONBFilter represents a JSONB containment filter for evidence search.
type JSONBFilter struct {
	// Contains checks evidence.metadata @> this JSON object
	Contains map[string]any `json:"contains,omitempty"`
	// SectionType filters on metadata->>'section_type'
	SectionType string `json:"section_type,omitempty"`
	// EntityTypes filters on metadata->'entity_types' @> '["TYPE"]'
	EntityTypes []string `json:"entity_types,omitempty"`
	// MinConfidence filters on (metadata->>'confidence')::float >= value
	MinConfidence float32 `json:"min_confidence,omitempty"`
}

func (s *retrievalServer) pgvectorSearch(ctx context.Context, vec []float32, caseID string, jsonbFilter *JSONBFilter, limit int) ([]pgChunk, error) {
	var whereClauses []string
	var args []any
	argIdx := 2 // $1 = vector, $2 = limit

	args = append(args, pgvecToLiteral(vec), limit)

	if caseID != "" {
		argIdx++
		whereClauses = append(whereClauses, fmt.Sprintf("e.case_id = $%d", argIdx))
		args = append(args, caseID)
	}

	// JSONB schema matching
	if jsonbFilter != nil {
		if jsonbFilter.SectionType != "" {
			argIdx++
			whereClauses = append(whereClauses,
				fmt.Sprintf("e.metadata->>'section_type' = $%d", argIdx))
			args = append(args, jsonbFilter.SectionType)
		}
		if len(jsonbFilter.EntityTypes) > 0 {
			for _, et := range jsonbFilter.EntityTypes {
				argIdx++
				whereClauses = append(whereClauses,
					fmt.Sprintf("e.metadata->'entity_types' @> $%d::jsonb", argIdx))
				args = append(args, fmt.Sprintf("[%q]", et))
			}
		}
		if jsonbFilter.MinConfidence > 0 {
			argIdx++
			whereClauses = append(whereClauses,
				fmt.Sprintf("(e.metadata->>'confidence')::float >= $%d", argIdx))
			args = append(args, jsonbFilter.MinConfidence)
		}
		if len(jsonbFilter.Contains) > 0 {
			containsJSON, err := json.Marshal(jsonbFilter.Contains)
			if err == nil {
				argIdx++
				whereClauses = append(whereClauses,
					fmt.Sprintf("e.metadata @> $%d::jsonb", argIdx))
				args = append(args, string(containsJSON))
			}
		}
	}

	whereSQL := ""
	if len(whereClauses) > 0 {
		whereSQL = "AND " + strings.Join(whereClauses, " AND ")
	}

	query := fmt.Sprintf(`
		SELECT ev.evidence_id,
		       0::int4 AS chunk_index,
		       COALESCE(e.description, e.title, '') AS content,
		       (1 - (ev.vector <=> $1::vector))::float4 AS score,
		       COALESCE(e.file_path, e.title, '') AS file_name,
		       COALESCE(e.file_type, '') AS file_type,
		       '' AS extraction_method,
		       COALESCE(e.metadata->>'jurisdiction', '') AS jurisdiction,
		       COALESCE(e.metadata::text, '{}') AS metadata_json
		FROM evidence_vectors ev
		JOIN evidence e ON e.id = ev.evidence_id
		WHERE 1=1 %s
		ORDER BY ev.vector <=> $1::vector
		LIMIT $2
	`, whereSQL)

	rows, err := s.pool.Query(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var results []pgChunk
	for rows.Next() {
		var c pgChunk
		if err := rows.Scan(&c.EvidenceID, &c.ChunkIndex, &c.Content, &c.Score,
			&c.FileName, &c.FileType, &c.ExtractionMethod, &c.Jurisdiction, &c.MetadataJSON); err != nil {
			continue
		}
		results = append(results, c)
	}
	return results, rows.Err()
}

// pgvecToLiteral converts float32 slice to a PostgreSQL vector literal.
func pgvecToLiteral(vec []float32) string {
	parts := make([]string, len(vec))
	for i, v := range vec {
		parts[i] = strconv.FormatFloat(float64(v), 'f', -1, 32)
	}
	return "[" + strings.Join(parts, ",") + "]"
}

// ── Qdrant search ─────────────────────────────────────────────────────────

type qdrantChunk struct {
	ID               string
	EvidenceID       string
	CaseID           string
	ChunkIndex       int32
	ContentPreview   string
	FileName         string
	ExtractionMethod string
	SectionPath      []string
	Heading          string
	Citations        []string
	TokenCount       int32
	Jurisdiction     string
	Score            float32
	// Codebase-specific
	FilePath   string
	Kind       string
	HTTPMethod string
	RouteID    string
	Tags       []string
	StartLine  int32
	EndLine    int32
	GPUCluster *int32
	SomCluster *int32
	BmuRow     *int32
	BmuCol     *int32
	// Atlas identity is forwarded when present in the projection payload.
	// These fields are metadata, not canonical authority owned by Qdrant.
	SymbolVersionID         string
	PacketKey               string
	SourceRef               string
	CanonicalSourceRef      string
	ContentHash             string
	WorkspaceRevision       string
	SourceRevision          string
	RepresentationID        string
	RepresentationRevision  string
	ModelRevision           string
	EmbeddingRevision       string
	InputSHA256             string
	CandidateID             string
	CandidateOrdinal        *int64
	CanonicalLineageStatus  string
	CanonicalLineageReason  string
	CanonicalRowID          string
	LineageBindingChecksum  string
	LineageProducerRevision string
}

// codebaseIdentityStatus describes whether a projection result is safe for
// downstream identity-sensitive consumers. It never repairs or infers
// canonical IDs/revisions from Qdrant fields.
func codebaseIdentityStatus(chunks []qdrantChunk) (string, string) {
	for _, chunk := range chunks {
		if chunk.CanonicalLineageStatus != "QUALIFIED" {
			if chunk.CanonicalLineageReason == "" {
				return "REVIEW_REQUIRED", "ATLAS_RETRIEVAL_LINEAGE_UNVERIFIED"
			}
			return "REVIEW_REQUIRED", chunk.CanonicalLineageReason
		}
		if chunk.CandidateID == "" {
			return "REVIEW_REQUIRED", "ATLAS_RETRIEVAL_IDENTITY_INCOMPLETE"
		}
		if chunk.SourceRevision == "" || chunk.WorkspaceRevision == "" {
			return "REVIEW_REQUIRED", "ATLAS_RETRIEVAL_REVISION_INCOMPLETE"
		}
		if chunk.RepresentationID != "" && chunk.RepresentationRevision == "" {
			return "REVIEW_REQUIRED", "ATLAS_RETRIEVAL_REPRESENTATION_REVISION_MISSING"
		}
	}
	return "PASS", ""
}

type researchQdrantChunk struct {
	ID           string
	ChunkID      string
	Source       string
	URL          string
	Title        string
	Body         string
	Score        float32
	SemanticTags []string
	Tags         []string
	Repo         string
	Language     string
	Subreddit    string
	FetchedAt    string
}

func (s *retrievalServer) qdrantSearchEvidence(ctx context.Context, vec []float32, caseID string, limit int) ([]qdrantChunk, error) {
	contentVec := "content"
	qlimit := uint64(limit)

	queryReq := &qdrantclient.QueryPoints{
		CollectionName: collectionEvidence,
		Query:          qdrantclient.NewQuery(vec...),
		Using:          &contentVec,
		Limit:          &qlimit,
		WithPayload:    qdrantclient.NewWithPayload(true),
	}
	if caseID != "" {
		queryReq.Filter = &qdrantclient.Filter{
			Must: []*qdrantclient.Condition{
				qdrantclient.NewMatch("case_id", caseID),
			},
		}
	}

	points, err := s.qdrant.Query(ctx, queryReq)
	if err != nil {
		// REST fallback
		return s.qdrantSearchREST(ctx, collectionEvidence, "content", vec, caseID, limit)
	}

	return qdrantPointsToChunks(points, false), nil
}

func buildCodebasePrefetchQueries(contentVec string, sigVec string, vec []float32, queryText string, bm25Active bool, prefetchLimit uint64) []*qdrantclient.PrefetchQuery {
	prefetches := []*qdrantclient.PrefetchQuery{
		{
			Query: qdrantclient.NewQuery(vec...),
			Using: &contentVec,
			Limit: &prefetchLimit,
		},
		{
			Query: qdrantclient.NewQuery(vec...),
			Using: &sigVec,
			Limit: &prefetchLimit,
		},
	}
	if bm25Active && strings.TrimSpace(queryText) != "" {
		bm25Field := "code_text"
		prefetches = append(prefetches, &qdrantclient.PrefetchQuery{
			Query: qdrantclient.NewQueryDocument(&qdrantclient.Document{
				Text:  queryText,
				Model: "Qdrant/bm25",
			}),
			Using: &bm25Field,
			Limit: &prefetchLimit,
		})
	}
	return prefetches
}

func (s *retrievalServer) qdrantSearchCodebase(ctx context.Context, vec []float32, queryText string, kinds []string, pathPrefixes []string, extraFilters []*qdrantclient.Condition, limit int) ([]qdrantChunk, error) {
	return s.qdrantSearchCodebaseWithCollection(ctx, s.cfg.QdrantCollection, vec, queryText, kinds, pathPrefixes, extraFilters, limit)
}

// qdrantSearchEG2Turbo8Codebase uses MRL512 only for bounded candidate
// discovery, then scores those exact projection IDs with the full 768D EG2
// vector. It does not add a second SearchRuntime vote and never falls back to
// a different representation if either stage or its identity crosswalk fails.
func (s *retrievalServer) qdrantSearchEG2Turbo8Codebase(
	ctx context.Context,
	vec []float32,
	kinds []string,
	pathPrefixes []string,
	extraFilters []*qdrantclient.Condition,
	workspaceID string,
	workspaceRevision string,
	projectionRevision string,
	versions eg2Turbo8RepresentationBindings,
	limit int,
) ([]qdrantChunk, error) {
	return s.qdrantSearchEG2Turbo8CodebaseWithStats(ctx, vec, kinds, pathPrefixes, extraFilters, workspaceID, workspaceRevision, projectionRevision, versions, limit, nil)
}

func (s *retrievalServer) qdrantSearchEG2Turbo8CodebaseWithStats(
	ctx context.Context,
	vec []float32,
	kinds []string,
	pathPrefixes []string,
	extraFilters []*qdrantclient.Condition,
	workspaceID string,
	workspaceRevision string,
	projectionRevision string,
	versions eg2Turbo8RepresentationBindings,
	limit int,
	stats *codebaseFilterStatsV1,
) ([]qdrantChunk, error) {
	if limit <= 0 || limit > maxLimit {
		return nil, fmt.Errorf("EG2_TURBO8_FINAL_LIMIT_INVALID")
	}
	if projectionRevision != "" && !isSHA256Revision(projectionRevision) {
		return nil, fmt.Errorf("EG2_TURBO8_PROJECTION_REVISION_INVALID")
	}
	filters := append([]*qdrantclient.Condition(nil), extraFilters...)
	if !isSHA256Revision(versions.Full) || !isSHA256Revision(versions.MRL) {
		return nil, fmt.Errorf("EG2_TURBO8_REPRESENTATION_VERSION_REQUIRED")
	}
	if strings.EqualFold(s.cfg.DataEnvironment, "workstation") {
		// These collections contain RTX documents. The Q8 worker can be
		// evaluated independently, but has no admitted RTX compatibility.
		if s.cfg.EmbeddingRepresentation != eg2TRTRepresentationID || !validEG2ModelRevision(s.cfg) {
			// Named CPU-query lane: only with the pinned compat receipt. Documents
			// stay the RTX representation; the filter uses the RTX model revision.
			if !cpuQueryLaneQualified(s.cfg) {
				return nil, fmt.Errorf("EG2_QUERY_DOCUMENT_RECIPE_UNQUALIFIED")
			}
			filters = append(filters, qdrantclient.NewMatch("model_revision", s.cfg.EG2CPUQueryDocumentModelRevision))
		} else {
			filters = append(filters, qdrantclient.NewMatch("model_revision", s.cfg.EG2EmbedModelRevision))
		}
	}
	if len(kinds) > 0 {
		should := make([]*qdrantclient.Condition, 0, len(kinds))
		for _, kind := range kinds {
			should = append(should, qdrantclient.NewMatch("kind", kind))
		}
		filters = append(filters, &qdrantclient.Condition{
			ConditionOneOf: &qdrantclient.Condition_Filter{Filter: &qdrantclient.Filter{Should: should}},
		})
	}
	prefilterLimit := uint64(limit * 3)
	if prefilterLimit < 64 {
		prefilterLimit = 64
	}
	if prefilterLimit > 200 {
		prefilterLimit = 200
	}
	params := EG2Turbo8QueryParams{
		MRL512CollectionName:     s.cfg.EG2MRL512QdrantCollection,
		Semantic768Collection:    s.cfg.EG2QdrantCollection,
		Query768:                 vec,
		ProjectionRevision:       projectionRevision,
		RepresentationVersion:    versions.Full,
		MRLRepresentationVersion: versions.MRL,
		WorkspaceID:              workspaceID,
		WorkspaceRevision:        workspaceRevision,
		ExtraFilters:             filters,
		PrefilterLimit:           prefilterLimit,
		// Keep the entire bounded shortlist until canonical FP32 rescore.
		FinalLimit: prefilterLimit,
	}
	prefilterReq, err := BuildEG2Turbo8PrefilterQuery(params)
	if err != nil {
		return nil, err
	}
	prefiltered, err := s.qdrant.Query(ctx, prefilterReq)
	if err != nil {
		return nil, fmt.Errorf("EG2_TURBO8_MRL512_PREFILTER_FAILED: %w", err)
	}
	if len(prefiltered) == 0 {
		return []qdrantChunk{}, nil
	}
	rescoreReq, err := BuildEG2Turbo8RescoreQuery(params, prefiltered)
	if err != nil {
		return nil, err
	}
	rescored, err := s.qdrant.Query(ctx, rescoreReq)
	if err != nil {
		return nil, fmt.Errorf("EG2_TURBO8_SEMANTIC768_RESCORE_FAILED: %w", err)
	}
	if len(rescored) != len(prefiltered) {
		return nil, fmt.Errorf("EG2_TURBO8_PARENT_SET_INCOMPLETE")
	}
	if err := ValidateEG2Turbo8CrosswalkWithProjectionRevision(prefiltered, rescored, workspaceID, workspaceRevision, projectionRevision); err != nil {
		return nil, err
	}
	if err := validateEG2Turbo8RepresentationVersion(prefiltered, versions.MRL); err != nil {
		return nil, err
	}
	if err := validateEG2Turbo8RepresentationVersion(rescored, versions.Full); err != nil {
		return nil, err
	}
	chunks := qdrantPointsToChunks(rescored, true)
	if len(chunks) != len(rescored) {
		return nil, fmt.Errorf("EG2_TURBO8_PARENT_DECODE_INCOMPLETE")
	}
	projectionChunks := append([]qdrantChunk(nil), chunks...)
	if _, err := s.hydrateCanonicalChunkLineageAtByID(ctx, chunks, workspaceRevision, true, versions.Full); err != nil {
		return nil, fmt.Errorf("EG2_TURBO8_CANONICAL_LINEAGE_HYDRATION_FAILED: %w", err)
	}
	qualifiedChunks, quarantinedCount, lineageErr := filterQualifiedLineageChunksV1(projectionChunks, chunks, validateEG2Turbo8HydratedProjection)
	if lineageErr != nil {
		return nil, lineageErr
	}
	if quarantinedCount > 0 {
		slog.Debug("[retrieval] quarantined unqualified lineage candidates from Turbo8 overfetch pool", "quarantined", quarantinedCount, "qualified", len(qualifiedChunks))
	}
	if stats != nil {
		stats.CanonicalLineageExcludedCount += quarantinedCount
		stats.EligibleCandidateCount = len(qualifiedChunks)
		stats.PartialResults = stats.PartialResults || quarantinedCount > 0
	}
	chunks = qualifiedChunks
	if err := s.rescoreEG2CandidatesFromCanonicalFP32(ctx, chunks, vec, workspaceRevision); err != nil {
		return nil, err
	}
	if len(pathPrefixes) > 0 {
		filtered := chunks[:0]
		for _, chunk := range chunks {
			for _, prefix := range pathPrefixes {
				if matchesNormalizedPathPrefixV1(chunk, prefix) {
					filtered = append(filtered, chunk)
					break
				}
			}
		}
		chunks = filtered
	}
	if len(chunks) > limit {
		chunks = chunks[:limit]
	}
	return chunks, nil
}

func validateEG2Turbo8HydratedProjection(projected, canonical qdrantChunk) error {
	if projected.ID == "" || projected.ID != canonical.ID || projected.ContentHash == "" ||
		projected.ContentHash != canonical.ContentHash {
		return fmt.Errorf("EG2_TURBO8_CANONICAL_CONTENT_BINDING_MISMATCH")
	}
	if projected.SourceRef == "" || projected.SourceRef != canonical.SourceRef {
		return fmt.Errorf("EG2_TURBO8_CANONICAL_SOURCE_REF_MISMATCH")
	}
	if projected.SourceRevision != "" && projected.SourceRevision != canonical.SourceRevision {
		return fmt.Errorf("EG2_TURBO8_CANONICAL_SOURCE_REVISION_MISMATCH")
	}
	if projected.WorkspaceRevision != "" && projected.WorkspaceRevision != canonical.WorkspaceRevision {
		return fmt.Errorf("EG2_TURBO8_CANONICAL_WORKSPACE_REVISION_MISMATCH")
	}
	return nil
}

type canonicalFP32Score struct {
	ModelRevision string
	InputSHA256   string
	Score         float32
}

// applyCanonicalFP32Scores replaces projection scores only when every returned
// candidate has an exact canonical EG2 FP32 row with matching model/input lineage.
func applyCanonicalFP32Scores(chunks []qdrantChunk, scores map[string]canonicalFP32Score) error {
	if len(chunks) == 0 {
		return nil
	}
	seen := make(map[string]struct{}, len(chunks))
	for i := range chunks {
		chunk := &chunks[i]
		if chunk.ID == "" || chunk.ModelRevision == "" || !validEG2InputDigest(chunk.InputSHA256) {
			return fmt.Errorf("EG2_CANONICAL_FP32_PROJECTION_LINEAGE_MISSING")
		}
		if _, exists := seen[chunk.ID]; exists {
			return fmt.Errorf("EG2_CANONICAL_FP32_DUPLICATE_CANDIDATE")
		}
		seen[chunk.ID] = struct{}{}
		canonical, ok := scores[chunk.ID]
		if !ok {
			return fmt.Errorf("EG2_CANONICAL_FP32_ROW_MISSING")
		}
		if canonical.ModelRevision != chunk.ModelRevision ||
			normalizeEG2InputDigest(canonical.InputSHA256) != normalizeEG2InputDigest(chunk.InputSHA256) {
			return fmt.Errorf("EG2_CANONICAL_FP32_LINEAGE_MISMATCH")
		}
		if math.IsNaN(float64(canonical.Score)) || math.IsInf(float64(canonical.Score), 0) || canonical.Score < -1.00001 || canonical.Score > 1.00001 {
			return fmt.Errorf("EG2_CANONICAL_FP32_SCORE_INVALID")
		}
	}
	// Never leave a partially rescored batch after a later row fails validation.
	for i := range chunks {
		chunks[i].Score = scores[chunks[i].ID].Score
	}
	sort.SliceStable(chunks, func(i, j int) bool {
		if chunks[i].Score == chunks[j].Score {
			return chunks[i].ID < chunks[j].ID
		}
		return chunks[i].Score > chunks[j].Score
	})
	return nil
}

func normalizeEG2InputDigest(value string) string {
	return strings.TrimPrefix(strings.ToLower(strings.TrimSpace(value)), "sha256:")
}

func canonicalFP32QueryError(err error) error {
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) && pgErr.Code == "42703" && strings.Contains(pgErr.Message, "embedding_fp32") {
		return fmt.Errorf("EG2_CANONICAL_FP32_COLUMN_UNAVAILABLE: %w", err)
	}
	return fmt.Errorf("EG2_CANONICAL_FP32_RESCORING_UNAVAILABLE: %w", err)
}

func (s *retrievalServer) rescoreEG2CandidatesFromCanonicalFP32(ctx context.Context, chunks []qdrantChunk, query768 []float32, workspaceRevision string) error {
	if len(query768) != 768 || len(chunks) > 200 {
		return fmt.Errorf("EG2_CANONICAL_FP32_QUERY_OR_CANDIDATE_SHAPE_INVALID")
	}
	ids := make([]string, 0, len(chunks))
	for _, chunk := range chunks {
		if chunk.ID == "" {
			return fmt.Errorf("EG2_CANONICAL_FP32_CANDIDATE_ID_MISSING")
		}
		if strings.EqualFold(s.cfg.DataEnvironment, "workstation") && chunk.ModelRevision != eg2DocumentModelRevision(s.cfg) {
			return fmt.Errorf("EG2_QUERY_DOCUMENT_MODEL_REVISION_MISMATCH")
		}
		ids = append(ids, chunk.ID)
	}
	if len(ids) == 0 {
		return nil
	}
	query := `
		SELECT c.id::text,
		       e.model_revision,
		       e.input_sha256,
		       (1.0 - (e.embedding_fp32 <=> $2::vector))::float4 AS cosine_similarity
		  FROM public.codebase_chunk_index c
		  JOIN public.codebase_chunk_eg2_embeddings e ON e.source_id = c.id
		 WHERE c.id = ANY($1::uuid[])
		   AND EXISTS (
		       SELECT 1
		         FROM public.atlas_packet_chunk_lineage l
		         JOIN public.atlas_workspace_source_bindings b
		           ON b.repo_id = 'deeds-web-app' AND b.workspace_revision = $3
		          AND b.canonical_source_ref = l.source_ref AND b.source_revision = l.source_revision
		        WHERE l.chunk_row_id = c.id AND l.revision_status = 'PROVEN'
		          AND l.membership_status IN ('EXACT_SINGLE_MEMBER', 'EXACT_MULTI_MEMBER')
		          AND l.source_revision = c.source_revision AND l.source_ref = c.source_ref
		   )
		   AND e.representation_id = 'semantic_768_eg2_trt_rtx_v1'
		   AND e.model_revision = $4
		   AND e.input_truncated IS FALSE
		   AND e.content_hash = c.content_hash AND e.relative_path = c.relative_path
		   AND e.embedding_fp32 IS NOT NULL
		   AND vector_dims(e.embedding_fp32) = 768
	`
	rows, err := s.pool.Query(ctx, query, ids, pgvecToLiteral(query768), workspaceRevision, eg2DocumentModelRevision(s.cfg))
	if err != nil {
		return canonicalFP32QueryError(err)
	}
	defer rows.Close()
	scores := make(map[string]canonicalFP32Score, len(ids))
	for rows.Next() {
		var id, modelRevision, inputSHA256 string
		var score float32
		if err := rows.Scan(&id, &modelRevision, &inputSHA256, &score); err != nil {
			return fmt.Errorf("EG2_CANONICAL_FP32_RESCORING_READ_FAILED: %w", err)
		}
		if _, exists := scores[id]; exists {
			return fmt.Errorf("EG2_CANONICAL_FP32_DUPLICATE_ROW")
		}
		scores[id] = canonicalFP32Score{ModelRevision: modelRevision, InputSHA256: inputSHA256, Score: score}
	}
	if err := rows.Err(); err != nil {
		return canonicalFP32QueryError(err)
	}
	return applyCanonicalFP32Scores(chunks, scores)
}

func (s *retrievalServer) qdrantSearchCodebaseWithCollection(ctx context.Context, collectionName string, vec []float32, queryText string, kinds []string, pathPrefixes []string, extraFilters []*qdrantclient.Condition, limit int) ([]qdrantChunk, error) {
	if strings.TrimSpace(collectionName) == "" {
		collectionName = s.cfg.QdrantCollection
	}
	contentVec := s.cfg.QdrantVectorName
	sigVec := "signature"
	prefetchLimit := uint64(limit * 3)
	qlimit := uint64(limit)

	queryReq := &qdrantclient.QueryPoints{
		CollectionName: collectionName,
		Prefetch:       buildCodebasePrefetchQueries(contentVec, sigVec, vec, queryText, s.cfg.QdrantBM25BranchActive, prefetchLimit),
		Query:          qdrantclient.NewQueryFusion(qdrantclient.Fusion_RRF),
		Limit:          &qlimit,
		WithPayload:    qdrantclient.NewWithPayload(true),
	}

	var mustConds []*qdrantclient.Condition

	// Kind filter (Should-list inside a Must condition if other musts exist, or simply Should)
	if len(kinds) > 0 {
		shouldConds := make([]*qdrantclient.Condition, len(kinds))
		for i, k := range kinds {
			k := k
			shouldConds[i] = qdrantclient.NewMatch("kind", k)
		}
		mustConds = append(mustConds, &qdrantclient.Condition{
			ConditionOneOf: &qdrantclient.Condition_Filter{
				Filter: &qdrantclient.Filter{Should: shouldConds},
			},
		})
	}

	// Extra filters from client
	for _, f := range extraFilters {
		if f != nil {
			mustConds = append(mustConds, f)
		}
	}

	if len(mustConds) > 0 {
		queryReq.Filter = &qdrantclient.Filter{Must: mustConds}
	}

	points, err := s.qdrant.Query(ctx, queryReq)
	if err != nil {
		// The REST helper supports only a single vector and case_id filter. Refuse
		// fallback when it would change the requested representation/collection,
		// discard query filters, or silently drop Qdrant's BM25 prefetch.
		if !canUseCodebaseRESTFallbackV1(collectionName, s.cfg.QdrantCollection, queryText, kinds, pathPrefixes, extraFilters, s.cfg.QdrantBM25BranchActive) {
			return nil, fmt.Errorf("qdrant gRPC query failed; lossy REST fallback refused: %w", err)
		}
		return s.qdrantSearchREST(ctx, collectionName, s.cfg.QdrantVectorName, vec, "", limit)
	}

	chunks := qdrantPointsToChunks(points, true)
	if hydrated, err := s.hydrateCanonicalChunkLineage(ctx, chunks); err != nil {
		// Projection search remains available, but identity-sensitive consumers
		// must see the existing fail-closed REVIEW_REQUIRED status.
		slog.Warn("[retrieval] canonical codebase identity hydration unavailable", "err", err)
	} else if hydrated > 0 {
		slog.Debug("[retrieval] canonical codebase identity hydrated", "rows", hydrated)
	}

	// Apply path prefix filter in-process
	if len(pathPrefixes) > 0 {
		filtered := chunks[:0]
		for _, c := range chunks {
			for _, prefix := range pathPrefixes {
				if strings.HasPrefix(c.FilePath, prefix) {
					filtered = append(filtered, c)
					break
				}
			}
		}
		chunks = filtered
	}
	return chunks, nil
}

func canUseCodebaseRESTFallbackV1(collectionName, defaultCollection, queryText string, kinds, pathPrefixes []string, extraFilters []*qdrantclient.Condition, bm25Active bool) bool {
	if strings.TrimSpace(collectionName) == "" || collectionName != defaultCollection {
		return false
	}
	if len(kinds) > 0 || len(pathPrefixes) > 0 {
		return false
	}
	for _, filter := range extraFilters {
		if filter != nil {
			return false
		}
	}
	if bm25Active && strings.TrimSpace(queryText) != "" {
		return false
	}
	return true
}

type canonicalChunkLineage struct {
	QdrantID                string
	ChunkRowID              string
	ChunkID                 string
	PacketKey               string
	CanonicalChunkID        string
	SourceRef               string
	SourceRevision          string
	WorkspaceRevision       string
	RepresentationRevision  string
	ContentHash             string
	LineageBindingChecksum  string
	LineageProducerRevision string
	MembershipStatus        string
	RevisionStatus          string
	BindingCount            int
	IdentityStatus          string
	ReviewReason            string
}

func classifyCanonicalChunkLineage(lineage canonicalChunkLineage) canonicalChunkLineage {
	lineage.IdentityStatus = "QUALIFIED"
	if lineage.RevisionStatus != "PROVEN" {
		lineage.IdentityStatus, lineage.ReviewReason = "REVIEW_REQUIRED", "NO_PROVEN_LINEAGE"
	} else if lineage.BindingCount != 1 {
		lineage.IdentityStatus, lineage.ReviewReason = "REVIEW_REQUIRED", "SOURCE_BINDING_MISSING_OR_MISMATCH"
	} else if lineage.ChunkID == "" {
		lineage.IdentityStatus, lineage.ReviewReason = "REVIEW_REQUIRED", "MISSING_CHUNK_ID"
	} else if lineage.CanonicalChunkID == "" {
		lineage.IdentityStatus, lineage.ReviewReason = "REVIEW_REQUIRED", "MISSING_CANONICAL_CHUNK_ID"
	} else if lineage.MembershipStatus != "EXACT_SINGLE_MEMBER" && lineage.MembershipStatus != "EXACT_MULTI_MEMBER" {
		lineage.IdentityStatus, lineage.ReviewReason = "REVIEW_REQUIRED", "UNQUALIFIED_CHUNK_MEMBERSHIP"
	} else if lineage.PacketKey == "" {
		lineage.IdentityStatus, lineage.ReviewReason = "REVIEW_REQUIRED", "MISSING_PACKET_KEY"
	} else if lineage.SourceRevision == "" {
		lineage.IdentityStatus, lineage.ReviewReason = "REVIEW_REQUIRED", "MISSING_SOURCE_REVISION"
	} else if lineage.WorkspaceRevision == "" {
		lineage.IdentityStatus, lineage.ReviewReason = "REVIEW_REQUIRED", "MISSING_WORKSPACE_REVISION"
	} else if lineage.RepresentationRevision == "" {
		lineage.IdentityStatus, lineage.ReviewReason = "REVIEW_REQUIRED", "MISSING_REPRESENTATION_REVISION"
	}
	return lineage
}

func applyCanonicalChunkLineage(chunk *qdrantChunk, lineage canonicalChunkLineage) {
	if chunk == nil {
		return
	}
	chunk.CanonicalLineageStatus = lineage.IdentityStatus
	chunk.CanonicalLineageReason = lineage.ReviewReason
	if lineage.IdentityStatus != "QUALIFIED" {
		return
	}
	chunk.CandidateID = lineage.CanonicalChunkID
	chunk.PacketKey = lineage.PacketKey
	chunk.SourceRef = lineage.SourceRef
	chunk.ContentHash = lineage.ContentHash
	chunk.WorkspaceRevision = lineage.WorkspaceRevision
	chunk.SourceRevision = lineage.SourceRevision
	chunk.RepresentationRevision = lineage.RepresentationRevision
	chunk.CanonicalRowID = lineage.ChunkRowID
	chunk.LineageBindingChecksum = lineage.LineageBindingChecksum
	chunk.LineageProducerRevision = lineage.LineageProducerRevision
}

func (s *retrievalServer) hydrateCanonicalChunkLineage(ctx context.Context, chunks []qdrantChunk) (int, error) {
	return s.hydrateCanonicalChunkLineageAt(ctx, chunks, "")
}

// canonicalChunkLineageSQL qualifies a chunk by a source binding. With no requested
// revision it keeps the legacy rule (the revision stamped on the chunk); otherwise the
// chunk's exact source_ref + source_revision must be bound at the requested revision.
func canonicalChunkLineageSQL(placeholders []string, requestedRevisionParam string) string {
	return canonicalChunkLineageSQLByID(placeholders, requestedRevisionParam, false)
}

func canonicalChunkLineageSQLByID(placeholders []string, requestedRevisionParam string, canonicalRowID bool) string {
	// The Turbo8 writer uses the canonical row ID as its point ID. Other
	// collections retain their independently mapped legacy qdrant_id.
	idColumn := "c.qdrant_id"
	idPredicate := "c.qdrant_id IN (" + strings.Join(placeholders, ", ") + ")"
	if canonicalRowID {
		idColumn = "c.id"
		castIDs := make([]string, len(placeholders))
		for i, p := range placeholders {
			castIDs[i] = p + "::uuid"
		}
		idPredicate = "c.id IN (" + strings.Join(castIDs, ", ") + ")"
	}
	revision := "c.workspace_revision"
	if requestedRevisionParam != "" {
		revision = requestedRevisionParam + "::text"
	}
	return fmt.Sprintf(`
		SELECT %[3]s::text, c.id::text, COALESCE(c.chunk_id, ''),
		       COALESCE(l.packet_key, ''), COALESCE(l.canonical_chunk_id, ''),
		       COALESCE(l.source_ref, ''), COALESCE(l.source_revision, ''),
		       COALESCE(%[2]s, ''), COALESCE(c.representation_revision, ''),
		       COALESCE(c.content_hash, ''), COALESCE(c.lineage_binding_checksum, ''),
		       COALESCE(c.lineage_producer_revision, ''), COALESCE(l.membership_status, ''),
		       COALESCE(l.revision_status, ''), COUNT(b.canonical_source_ref)::int
		  FROM public.codebase_chunk_index c
		  LEFT JOIN public.atlas_packet_chunk_lineage l
		    ON l.chunk_row_id = c.id AND l.revision_status = 'PROVEN'
		   AND l.source_revision = c.source_revision AND l.source_ref = c.source_ref
		   AND l.canonical_chunk_id = c.chunk_id
		   AND EXISTS (SELECT 1 FROM public.atlas_packets p
		     WHERE p.packet_key = l.packet_key AND p.source_ref = l.source_ref
		       AND p.source_revision = l.source_revision
		       AND p.workspace_revision_key = c.workspace_revision
		       AND p.lineage_binding_checksum = c.lineage_binding_checksum
		       AND l.membership_status IN ('EXACT_SINGLE_MEMBER', 'EXACT_MULTI_MEMBER')
		       AND coalesce(l.lineage_producer_revision, '') <> '')
		  LEFT JOIN public.atlas_workspace_source_bindings b
		    ON b.repo_id = 'deeds-web-app'
		   AND b.canonical_source_ref = l.source_ref
		   AND b.workspace_revision = %[2]s
		   AND b.source_revision = l.source_revision
		 WHERE %[4]s
		 GROUP BY %[3]s, c.id, c.chunk_id, l.packet_key, l.canonical_chunk_id,
		          l.source_ref, l.source_revision, c.workspace_revision,
		          c.representation_revision, c.content_hash, c.lineage_binding_checksum,
		          c.lineage_producer_revision, l.membership_status, l.revision_status
		 ORDER BY %[3]s, l.packet_key, l.canonical_chunk_id
	`, strings.Join(placeholders, ", "), revision, idColumn, idPredicate)
}

func (s *retrievalServer) hydrateCanonicalChunkLineageAt(ctx context.Context, chunks []qdrantChunk, requestedRevision string) (int, error) {
	return s.hydrateCanonicalChunkLineageAtByID(ctx, chunks, requestedRevision, false, "")
}

func (s *retrievalServer) hydrateCanonicalChunkLineageAtByID(ctx context.Context, chunks []qdrantChunk, requestedRevision string, canonicalRowID bool, representationVersion string) (int, error) {
	qdrantIDs := make([]string, 0, len(chunks))
	seen := make(map[string]struct{}, len(chunks))
	for _, chunk := range chunks {
		if chunk.ID == "" {
			continue
		}
		if _, ok := seen[chunk.ID]; ok {
			continue
		}
		seen[chunk.ID] = struct{}{}
		qdrantIDs = append(qdrantIDs, chunk.ID)
	}
	if len(qdrantIDs) == 0 {
		return 0, nil
	}

	placeholders := make([]string, len(qdrantIDs))
	args := make([]any, len(qdrantIDs))
	for i, id := range qdrantIDs {
		placeholders[i] = fmt.Sprintf("$%d", i+1)
		args[i] = id
	}
	revisionParam := ""
	if requestedRevision != "" {
		args = append(args, requestedRevision)
		revisionParam = fmt.Sprintf("$%d", len(args))
	}
	query := canonicalChunkLineageSQLByID(placeholders, revisionParam, canonicalRowID)
	rows, err := s.pool.Query(ctx, query, args...)
	if err != nil {
		return 0, err
	}
	defer rows.Close()

	byQdrantID := make(map[string][]canonicalChunkLineage, len(qdrantIDs))
	for rows.Next() {
		var lineage canonicalChunkLineage
		if err := rows.Scan(
			&lineage.QdrantID, &lineage.ChunkRowID, &lineage.ChunkID,
			&lineage.PacketKey, &lineage.CanonicalChunkID, &lineage.SourceRef,
			&lineage.SourceRevision, &lineage.WorkspaceRevision,
			&lineage.RepresentationRevision, &lineage.ContentHash,
			&lineage.LineageBindingChecksum, &lineage.LineageProducerRevision,
			&lineage.MembershipStatus, &lineage.RevisionStatus, &lineage.BindingCount,
		); err != nil {
			return 0, err
		}
		// For the registered Turbo8 projection the version belongs to the
		// projection registry, independent of the source chunk's legacy stamp.
		if canonicalRowID && representationVersion != "" {
			lineage.RepresentationRevision = representationVersion
		}
		byQdrantID[lineage.QdrantID] = append(byQdrantID[lineage.QdrantID], classifyCanonicalChunkLineage(lineage))
	}
	if err := rows.Err(); err != nil {
		return 0, err
	}

	hydrated := 0
	for i := range chunks {
		matches := byQdrantID[chunks[i].ID]
		if len(matches) == 0 {
			chunks[i].CanonicalLineageStatus = "REVIEW_REQUIRED"
			chunks[i].CanonicalLineageReason = "NO_POSTGRES_CHUNK"
			continue
		}
		if len(matches) != 1 {
			chunks[i].CanonicalLineageStatus = "REVIEW_REQUIRED"
			chunks[i].CanonicalLineageReason = "AMBIGUOUS_PROVEN_LINEAGE"
			continue
		}
		applyCanonicalChunkLineage(&chunks[i], matches[0])
		if matches[0].IdentityStatus == "QUALIFIED" {
			hydrated++
		}
	}
	return hydrated, nil
}

func (s *retrievalServer) qdrantSearchResearch(ctx context.Context, vec []float32, sourceFilter []string, limit int) ([]researchQdrantChunk, error) {
	contentVec := "content"
	qlimit := uint64(limit)

	queryReq := &qdrantclient.QueryPoints{
		CollectionName: collectionResearch,
		Query:          qdrantclient.NewQuery(vec...),
		Using:          &contentVec,
		Limit:          &qlimit,
		WithPayload:    qdrantclient.NewWithPayload(true),
	}

	if len(sourceFilter) > 0 {
		conds := make([]*qdrantclient.Condition, len(sourceFilter))
		for i, source := range sourceFilter {
			source := source
			conds[i] = qdrantclient.NewMatch("source", source)
		}
		queryReq.Filter = &qdrantclient.Filter{Should: conds}
	}

	points, err := s.qdrant.Query(ctx, queryReq)
	if err != nil {
		return s.qdrantSearchResearchREST(ctx, vec, sourceFilter, limit)
	}

	return qdrantPointsToResearchChunks(points), nil
}

func qdrantPointsToResearchChunks(points []*qdrantclient.ScoredPoint) []researchQdrantChunk {
	chunks := make([]researchQdrantChunk, 0, len(points))
	for _, p := range points {
		chunk := researchQdrantChunk{Score: p.Score}
		if p.GetId() != nil {
			chunk.ID = p.GetId().GetUuid()
			if chunk.ID == "" {
				chunk.ID = fmt.Sprintf("%d", p.GetId().GetNum())
			}
		}

		payload := p.GetPayload()
		if payload != nil {
			chunk.ChunkID = qdrantStr(payload, "chunk_id")
			chunk.Source = qdrantStr(payload, "source")
			chunk.URL = qdrantStr(payload, "url")
			chunk.Title = qdrantStr(payload, "title")
			chunk.Body = qdrantStr(payload, "body")
			chunk.SemanticTags = qdrantStrSlice(payload, "semantic_tags")
			chunk.Tags = qdrantStrSlice(payload, "tags")
			chunk.Repo = qdrantStr(payload, "repo")
			chunk.Language = qdrantStr(payload, "language")
			chunk.Subreddit = qdrantStr(payload, "subreddit")
			chunk.FetchedAt = qdrantStr(payload, "fetched_at")
		}

		if chunk.ChunkID == "" {
			chunk.ChunkID = chunk.ID
		}
		chunks = append(chunks, chunk)
	}
	return chunks
}

func (s *retrievalServer) qdrantSearchResearchREST(ctx context.Context, vec []float32, sourceFilter []string, limit int) ([]researchQdrantChunk, error) {
	body := map[string]any{
		"limit":        limit,
		"with_payload": true,
		"vector": map[string]any{
			"name":   "content",
			"vector": vec,
		},
	}
	if len(sourceFilter) > 0 {
		must := make([]any, len(sourceFilter))
		for i, source := range sourceFilter {
			must[i] = map[string]any{"key": "source", "match": map[string]any{"value": source}}
		}
		body["filter"] = map[string]any{"should": must}
	}

	b, _ := json.Marshal(body)
	url := fmt.Sprintf("%s/collections/%s/points/query", s.cfg.QdrantURL, collectionResearch)

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, url, bytes.NewReader(b))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")

	resp, err := s.httpClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()

	var result struct {
		Result []struct {
			ID      any            `json:"id"`
			Score   float32        `json:"score"`
			Payload map[string]any `json:"payload"`
		} `json:"result"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&result); err != nil {
		return nil, err
	}

	chunks := make([]researchQdrantChunk, 0, len(result.Result))
	for _, r := range result.Result {
		chunk := researchQdrantChunk{Score: r.Score}
		switch v := r.ID.(type) {
		case string:
			chunk.ID = v
		case float64:
			chunk.ID = strconv.FormatFloat(v, 'f', 0, 64)
		}
		if p := r.Payload; p != nil {
			chunk.ChunkID = anyStr(p["chunk_id"])
			chunk.Source = anyStr(p["source"])
			chunk.URL = anyStr(p["url"])
			chunk.Title = anyStr(p["title"])
			chunk.Body = anyStr(p["body"])
			chunk.SemanticTags = anyStrSlice(p["semantic_tags"])
			chunk.Tags = anyStrSlice(p["tags"])
			chunk.Repo = anyStr(p["repo"])
			chunk.Language = anyStr(p["language"])
			chunk.Subreddit = anyStr(p["subreddit"])
			chunk.FetchedAt = anyStr(p["fetched_at"])
		}
		if chunk.ChunkID == "" {
			chunk.ChunkID = chunk.ID
		}
		chunks = append(chunks, chunk)
	}

	return chunks, nil
}

func buildCodebaseSearchChunkResult(chunk qdrantChunk) *pb.SearchChunkResult {
	id := chunk.ID
	if id == "" {
		id = fmt.Sprintf("%s:%d", chunk.FilePath, chunk.ChunkIndex)
	}

	var clusterMetadata *pb.RetrievalClusterMetadata
	if chunk.GPUCluster != nil || chunk.SomCluster != nil || chunk.BmuRow != nil || chunk.BmuCol != nil {
		clusterMetadata = &pb.RetrievalClusterMetadata{}
		if chunk.GPUCluster != nil {
			clusterMetadata.GpuCluster = *chunk.GPUCluster
		}
		if chunk.SomCluster != nil {
			clusterMetadata.SomCluster = *chunk.SomCluster
		}
		if chunk.BmuRow != nil {
			clusterMetadata.BmuRow = *chunk.BmuRow
		}
		if chunk.BmuCol != nil {
			clusterMetadata.BmuCol = *chunk.BmuCol
		}
	}
	identityMetadata := map[string]string{
		"projection_kind": "qdrant",
	}
	for key, value := range map[string]string{
		"symbol_version_id":       chunk.SymbolVersionID,
		"packet_key":              chunk.PacketKey,
		"source_ref":              chunk.SourceRef,
		"canonical_source_ref":    chunk.CanonicalSourceRef,
		"content_hash":            chunk.ContentHash,
		"workspace_revision":      chunk.WorkspaceRevision,
		"source_revision":         chunk.SourceRevision,
		"representation_id":       chunk.RepresentationID,
		"representation_revision": chunk.RepresentationRevision,
		"candidate_id":            chunk.CandidateID,
	} {
		if value != "" {
			identityMetadata[key] = value
		}
	}
	if chunk.CanonicalLineageStatus != "" && chunk.CanonicalLineageStatus != "QUALIFIED" {
		identityMetadata["identity_status"] = "REVIEW_REQUIRED"
		identityMetadata["identity_error"] = chunk.CanonicalLineageReason
	} else if chunk.CandidateID == "" {
		identityMetadata["identity_status"] = "REVIEW_REQUIRED"
		identityMetadata["identity_error"] = "CANONICAL_CHUNK_ID_MISSING"
	} else if chunk.RepresentationID != "" && chunk.RepresentationRevision == "" {
		identityMetadata["identity_status"] = "REVIEW_REQUIRED"
		identityMetadata["identity_error"] = "REPRESENTATION_REVISION_MISSING"
	} else {
		identityMetadata["identity_status"] = "PASS"
	}

	return &pb.SearchChunkResult{
		Id: id,
		// Qdrant's point ID is a projection identifier, never a canonical
		// chunk identity. Only propagate an explicit canonical candidate ID.
		ChunkId:        chunk.CandidateID,
		ContentPreview: chunk.ContentPreview,
		Kind:           chunk.Kind,
		HttpMethod:     chunk.HTTPMethod,
		RouteId:        chunk.RouteID,
		Tags:           chunk.Tags,
		SourceMetadata: &pb.RetrievalSourceMetadata{
			Source:     "qdrant",
			SourceId:   id,
			SourceType: "codebase_chunk",
			FilePath:   chunk.FilePath,
			RouteId:    chunk.RouteID,
			Collection: collectionCodebase,
			Metadata:   identityMetadata,
		},
		ScoreMetadata: &pb.RetrievalScoreMetadata{
			Score:         chunk.Score,
			SemanticScore: chunk.Score,
		},
		FilePath:        chunk.FilePath,
		StartLine:       chunk.StartLine,
		EndLine:         chunk.EndLine,
		ClusterMetadata: clusterMetadata,
	}
}

func buildResearchContextChunk(chunk researchQdrantChunk) *pb.ResearchContextChunk {
	id := chunk.ID
	if id == "" {
		id = chunk.ChunkID
	}

	metadata := map[string]string{}
	if chunk.Repo != "" {
		metadata["repo"] = chunk.Repo
	}
	if chunk.Language != "" {
		metadata["language"] = chunk.Language
	}
	if chunk.Subreddit != "" {
		metadata["subreddit"] = chunk.Subreddit
	}

	return &pb.ResearchContextChunk{
		Id:           id,
		ChunkId:      chunk.ChunkID,
		Source:       chunk.Source,
		Url:          chunk.URL,
		Title:        chunk.Title,
		Body:         chunk.Body,
		Score:        chunk.Score,
		SemanticTags: chunk.SemanticTags,
		Tags:         chunk.Tags,
		SourceMetadata: &pb.RetrievalSourceMetadata{
			Source:     "qdrant",
			SourceId:   chunk.ChunkID,
			SourceType: chunk.Source,
			Url:        chunk.URL,
			Title:      chunk.Title,
			Collection: collectionResearch,
			Metadata:   metadata,
		},
		ScoreMetadata: &pb.RetrievalScoreMetadata{
			Score:         chunk.Score,
			SemanticScore: chunk.Score,
		},
		Timestamps: &pb.TransportTimestamps{
			CreatedAt: chunk.FetchedAt,
			IndexedAt: chunk.FetchedAt,
		},
	}
}

func matchesResearchFilters(chunk researchQdrantChunk, req *pb.ResearchContextRequest) bool {
	if len(req.Ids) > 0 {
		match := false
		for _, id := range req.Ids {
			if id == chunk.ID || id == chunk.ChunkID {
				match = true
				break
			}
		}
		if !match {
			return false
		}
	}

	if len(req.Tags) > 0 {
		available := make(map[string]struct{}, len(chunk.Tags)+len(chunk.SemanticTags))
		for _, tag := range chunk.Tags {
			available[tag] = struct{}{}
		}
		for _, tag := range chunk.SemanticTags {
			available[tag] = struct{}{}
		}

		match := false
		for _, tag := range req.Tags {
			if _, ok := available[tag]; ok {
				match = true
				break
			}
		}
		if !match {
			return false
		}
	}

	return true
}

// qdrantPointsToChunks converts ScoredPoint slice to qdrantChunk slice.
// isCodebase toggles which payload fields to extract.
func qdrantPointsToChunks(points []*qdrantclient.ScoredPoint, isCodebase bool) []qdrantChunk {
	chunks := make([]qdrantChunk, 0, len(points))
	for _, p := range points {
		c := qdrantChunk{Score: p.Score}
		if p.GetId() != nil {
			c.ID = p.GetId().GetUuid()
			if c.ID == "" {
				c.ID = fmt.Sprintf("%d", p.GetId().GetNum())
			}
		}
		payload := p.GetPayload()
		if payload == nil {
			chunks = append(chunks, c)
			continue
		}
		if isCodebase {
			c.SymbolVersionID = qdrantFirstStr(payload, "symbol_version_id", "symbolVersionId")
			c.PacketKey = qdrantFirstStr(payload, "packet_key", "packetKey")
			c.SourceRef = qdrantFirstStr(payload, "source_ref", "sourceRef")
			c.CanonicalSourceRef = qdrantFirstStr(payload, "canonical_source_ref", "canonicalSourceRef")
			c.ContentHash = qdrantFirstStr(payload, "content_hash", "contentHash", "hash")
			c.WorkspaceRevision = qdrantFirstStr(payload, "workspace_revision", "workspaceRevision")
			c.SourceRevision = qdrantFirstStr(payload, "source_revision", "sourceRevision")
			c.RepresentationID = qdrantFirstStr(payload, "representation_id", "representationId")
			c.RepresentationRevision = qdrantFirstStr(payload, "representation_revision", "representationRevision")
			c.ModelRevision = qdrantFirstStr(payload, "model_revision", "modelRevision")
			c.EmbeddingRevision = qdrantFirstStr(payload, "embedding_revision", "embeddingRevision")
			c.InputSHA256 = qdrantFirstStr(payload, "input_sha256", "inputSha256")
			c.CandidateID = qdrantFirstStr(payload, "candidate_id", "candidateId")
			c.CandidateOrdinal = qdrantFirstInt64Ptr(payload, "candidate_ordinal", "candidateOrdinal")
			c.FilePath = qdrantStr(payload, "file_path")
			c.ChunkIndex = qdrantInt32(payload, "chunk_index")
			c.ContentPreview = truncate(qdrantStr(payload, "content"), 500)
			c.Kind = qdrantStr(payload, "kind")
			c.HTTPMethod = qdrantStr(payload, "httpMethod")
			c.RouteID = qdrantStr(payload, "routeId")
			c.Tags = qdrantStrSlice(payload, "tags")
			c.StartLine = qdrantInt32(payload, "start_line")
			c.EndLine = qdrantInt32(payload, "end_line")
			c.GPUCluster = qdrantInt32Ptr(payload, "gpu_cluster")
			c.SomCluster = qdrantInt32Ptr(payload, "som_cluster")
			c.BmuRow = qdrantInt32Ptr(payload, "som_bmu_row")
			c.BmuCol = qdrantInt32Ptr(payload, "som_bmu_col")
		} else {
			c.EvidenceID = qdrantStr(payload, "evidence_id")
			c.CaseID = qdrantStr(payload, "case_id")
			c.ChunkIndex = qdrantInt32(payload, "chunk_index")
			c.ContentPreview = qdrantStr(payload, "content_preview")
			c.FileName = qdrantStr(payload, "file_name")
			c.ExtractionMethod = qdrantStr(payload, "extraction_method")
			c.Heading = qdrantStr(payload, "heading")
			c.TokenCount = qdrantInt32(payload, "token_count")
			c.SectionPath = qdrantStrSlice(payload, "section_path")
			c.Citations = qdrantStrSlice(payload, "citations")
		}
		chunks = append(chunks, c)
	}
	return chunks
}

// qdrantSearchREST is the HTTP fallback for when gRPC client fails.
func (s *retrievalServer) qdrantSearchREST(ctx context.Context, collection, vectorName string, vec []float32, caseID string, limit int) ([]qdrantChunk, error) {
	body := map[string]any{
		"limit":        limit,
		"with_payload": true,
		"vector": map[string]any{
			"name":   vectorName,
			"vector": vec,
		},
	}
	if caseID != "" {
		body["filter"] = map[string]any{
			"must": []any{
				map[string]any{"key": "case_id", "match": map[string]any{"value": caseID}},
			},
		}
	}
	b, _ := json.Marshal(body)
	url := fmt.Sprintf("%s/collections/%s/points/query", s.cfg.QdrantURL, collection)

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, url, bytes.NewReader(b))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")

	resp, err := s.httpClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()

	var result struct {
		Result []struct {
			ID      any            `json:"id"`
			Score   float32        `json:"score"`
			Payload map[string]any `json:"payload"`
		} `json:"result"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&result); err != nil {
		return nil, err
	}

	isCodebase := collection == collectionCodebase
	chunks := make([]qdrantChunk, 0, len(result.Result))
	for _, r := range result.Result {
		c := qdrantChunk{Score: r.Score}
		switch v := r.ID.(type) {
		case string:
			c.ID = v
		case float64:
			c.ID = strconv.FormatFloat(v, 'f', 0, 64)
		}
		if p := r.Payload; p != nil {
			if isCodebase {
				c.SymbolVersionID = anyStr(p["symbol_version_id"])
				c.PacketKey = anyStr(p["packet_key"])
				c.SourceRef = anyStr(p["source_ref"])
				c.CanonicalSourceRef = anyStr(p["canonical_source_ref"])
				c.ContentHash = anyStr(p["content_hash"])
				c.WorkspaceRevision = anyStr(p["workspace_revision"])
				c.SourceRevision = anyStr(p["source_revision"])
				c.RepresentationID = anyStr(p["representation_id"])
				c.RepresentationRevision = anyStr(p["representation_revision"])
				c.CandidateID = firstAnyStr(p, "candidate_id", "candidateId")
				c.CandidateOrdinal = anyInt64Ptr(firstAny(p, "candidate_ordinal", "candidateOrdinal"))
				c.FilePath = anyStr(p["file_path"])
				c.Kind = anyStr(p["kind"])
				c.HTTPMethod = anyStr(p["httpMethod"])
				c.ContentPreview = truncate(anyStr(p["content"]), 500)
				c.Tags = anyStrSlice(p["tags"])
				c.StartLine = anyInt32(p["start_line"])
				c.EndLine = anyInt32(p["end_line"])
				c.GPUCluster = anyInt32Ptr(p["gpu_cluster"])
				c.SomCluster = anyInt32Ptr(p["som_cluster"])
				c.BmuRow = anyInt32Ptr(p["som_bmu_row"])
				c.BmuCol = anyInt32Ptr(p["som_bmu_col"])
			} else {
				c.EvidenceID = anyStr(p["evidence_id"])
				c.ContentPreview = anyStr(p["content_preview"])
				c.FileName = anyStr(p["file_name"])
				c.ExtractionMethod = anyStr(p["extraction_method"])
				c.Heading = anyStr(p["heading"])
				c.SectionPath = anyStrSlice(p["section_path"])
				c.Citations = anyStrSlice(p["citations"])
				if n, ok := p["chunk_index"].(float64); ok {
					c.ChunkIndex = int32(n)
				}
			}
		}
		chunks = append(chunks, c)
	}
	return chunks, nil
}

func (s *retrievalServer) qdrantTopologyContext(ctx context.Context, bmuRow, bmuCol, radius int32, limit int) ([]qdrantChunk, error) {
	body := map[string]any{
		"limit":        limit,
		"with_payload": true,
		"filter": map[string]any{
			"must": []any{
				map[string]any{
					"key": "som_bmu_row",
					"range": map[string]any{
						"gte": bmuRow - radius,
						"lte": bmuRow + radius,
					},
				},
				map[string]any{
					"key": "som_bmu_col",
					"range": map[string]any{
						"gte": bmuCol - radius,
						"lte": bmuCol + radius,
					},
				},
			},
		},
	}
	b, _ := json.Marshal(body)
	url := fmt.Sprintf("%s/collections/%s/points/scroll", s.cfg.QdrantURL, collectionCodebase)

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, url, bytes.NewReader(b))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")

	resp, err := s.httpClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("qdrant topology scroll: status %d", resp.StatusCode)
	}

	var result struct {
		Result struct {
			Points []struct {
				ID      any            `json:"id"`
				Payload map[string]any `json:"payload"`
			} `json:"points"`
		} `json:"result"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&result); err != nil {
		return nil, err
	}

	chunks := make([]qdrantChunk, 0, len(result.Result.Points))
	for _, point := range result.Result.Points {
		chunk := qdrantChunk{}
		switch v := point.ID.(type) {
		case string:
			chunk.ID = v
		case float64:
			chunk.ID = strconv.FormatFloat(v, 'f', 0, 64)
		}
		if p := point.Payload; p != nil {
			chunk.FilePath = anyStr(p["file_path"])
			chunk.Kind = anyStr(p["kind"])
			chunk.HTTPMethod = anyStr(p["httpMethod"])
			chunk.RouteID = anyStr(p["routeId"])
			chunk.ContentPreview = truncate(anyStr(p["content"]), 500)
			chunk.Tags = anyStrSlice(p["tags"])
			chunk.StartLine = anyInt32(p["start_line"])
			chunk.EndLine = anyInt32(p["end_line"])
			chunk.GPUCluster = anyInt32Ptr(p["gpu_cluster"])
			chunk.SomCluster = anyInt32Ptr(p["som_cluster"])
			chunk.BmuRow = anyInt32Ptr(p["som_bmu_row"])
			chunk.BmuCol = anyInt32Ptr(p["som_bmu_col"])
		}
		chunks = append(chunks, chunk)
	}

	return chunks, nil
}

// ── Reranking ─────────────────────────────────────────────────────────────
//
// Formula: final = cosineW*cosine + citeW*citationOverlap + jurW*jurisdictionMatch + secBonus
// Defaults: 0.75 cosine + 0.15 citations + 0.10 jurisdiction

type rankedChunk struct {
	qdrantChunk
	FinalScore        float32
	SharedCitations   float32
	JurisdictionMatch float32
	SectionProximity  float32
}

func rerank(chunks []qdrantChunk, jurisdiction string, policy *pb.RankPolicy) []rankedChunk {
	cw := float32(0.75)
	citW := float32(0.15)
	jurW := float32(0.10)
	if policy != nil {
		if policy.CosineWeight > 0 {
			cw = policy.CosineWeight
		}
		if policy.CitationsWeight > 0 {
			citW = policy.CitationsWeight
		}
		if policy.JurisdictionWeight > 0 {
			jurW = policy.JurisdictionWeight
		}
	}

	ranked := make([]rankedChunk, len(chunks))
	for i, c := range chunks {
		// Section proximity bonus
		var secProx float32
		if len(c.SectionPath) >= 3 {
			secProx = 0.05
		}

		// Jurisdiction match
		var jurMatch float32
		if jurisdiction != "" {
			if strings.EqualFold(c.Jurisdiction, jurisdiction) {
				jurMatch = 1.0
			} else if strings.Contains(strings.ToLower(c.ContentPreview), strings.ToLower(jurisdiction)) {
				jurMatch = 0.5
			}
		}

		final := cw*c.Score + jurW*jurMatch + secProx
		_ = citW // citation overlap requires query context — applied in SearchEvidence
		ranked[i] = rankedChunk{
			qdrantChunk:       c,
			FinalScore:        final,
			JurisdictionMatch: jurMatch,
			SectionProximity:  secProx,
		}
	}

	sort.Slice(ranked, func(a, b int) bool {
		return ranked[a].FinalScore > ranked[b].FinalScore
	})
	return ranked
}

// ── Section sibling expansion ─────────────────────────────────────────────

func (s *retrievalServer) expandSiblings(ctx context.Context, anchor rankedChunk, hopMax int) []qdrantChunk {
	if anchor.EvidenceID == "" || hopMax <= 0 {
		return nil
	}
	minIdx := anchor.ChunkIndex - 2
	if minIdx < 0 {
		minIdx = 0
	}
	maxIdx := anchor.ChunkIndex + 2

	body := map[string]any{
		"limit":        hopMax,
		"with_payload": true,
		"vector":       map[string]any{"name": "content", "vector": make([]float32, 768)},
		"filter": map[string]any{
			"must": []any{
				map[string]any{"key": "evidence_id", "match": map[string]any{"value": anchor.EvidenceID}},
				map[string]any{"key": "chunk_index", "range": map[string]any{"gte": minIdx, "lte": maxIdx}},
			},
			"must_not": []any{
				map[string]any{"key": "chunk_index", "match": map[string]any{"value": anchor.ChunkIndex}},
			},
		},
	}
	b, _ := json.Marshal(body)
	url := fmt.Sprintf("%s/collections/%s/points/query", s.cfg.QdrantURL, collectionEvidence)

	ctx2, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()
	req, _ := http.NewRequestWithContext(ctx2, http.MethodPost, url, bytes.NewReader(b))
	req.Header.Set("Content-Type", "application/json")

	resp, err := s.httpClient.Do(req)
	if err != nil {
		return nil
	}
	defer resp.Body.Close()

	var result struct {
		Result []struct {
			Score   float32        `json:"score"`
			Payload map[string]any `json:"payload"`
		} `json:"result"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&result); err != nil {
		return nil
	}

	sibs := make([]qdrantChunk, 0, len(result.Result))
	for _, r := range result.Result {
		c := qdrantChunk{Score: r.Score}
		if p := r.Payload; p != nil {
			c.EvidenceID = anyStr(p["evidence_id"])
			c.ContentPreview = anyStr(p["content_preview"])
			c.FileName = anyStr(p["file_name"])
			c.Heading = anyStr(p["heading"])
			c.SectionPath = anyStrSlice(p["section_path"])
			c.Citations = anyStrSlice(p["citations"])
			if n, ok := p["chunk_index"].(float64); ok {
				c.ChunkIndex = int32(n)
			}
		}
		sibs = append(sibs, c)
	}
	return sibs
}

// ── KAG: graph neighbor traversal ─────────────────────────────────────────

type graphNeighborRow struct {
	NodeID         string
	Title          string
	ConnectionType string
	Strength       int32
	Confidence     int32
	AIReasoning    string
}

func (s *retrievalServer) fetchGraphNeighbors(ctx context.Context, evidenceIDs []string) (map[string][]graphNeighborRow, error) {
	if len(evidenceIDs) == 0 {
		return nil, nil
	}
	ctx2, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()

	args := make([]any, len(evidenceIDs))
	placeholders := make([]string, len(evidenceIDs))
	for i, id := range evidenceIDs {
		args[i] = id
		placeholders[i] = fmt.Sprintf("$%d", i+1)
	}
	inList := strings.Join(placeholders, ",")

	// Fetch both sides (source + target) in one query
	query := fmt.Sprintf(`
		SELECT
		    CASE WHEN source_node_id = ANY(ARRAY[%[1]s]::uuid[])
		         THEN source_node_id ELSE target_node_id END AS anchor_id,
		    CASE WHEN source_node_id = ANY(ARRAY[%[1]s]::uuid[])
		         THEN target_node_id ELSE source_node_id END AS neighbor_id,
		    connection_type,
		    COALESCE(strength, 50)::int4 AS strength,
		    COALESCE(confidence_score, 0)::int4 AS confidence_score,
		    COALESCE(ai_reasoning, '') AS ai_reasoning
		FROM yorha_evidence_connections
		WHERE source_node_id = ANY(ARRAY[%[1]s]::uuid[])
		   OR target_node_id = ANY(ARRAY[%[1]s]::uuid[])
		LIMIT 40
	`, inList)

	rows, err := s.pool.Query(ctx2, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	result := make(map[string][]graphNeighborRow)
	for rows.Next() {
		var anchorID, neighborID, connType, aiReason string
		var strength, confidence int32
		if err := rows.Scan(&anchorID, &neighborID, &connType, &strength, &confidence, &aiReason); err != nil {
			continue
		}
		result[anchorID] = append(result[anchorID], graphNeighborRow{
			NodeID: neighborID, ConnectionType: connType,
			Strength: strength, Confidence: confidence, AIReasoning: aiReason,
		})
	}
	return result, rows.Err()
}

// ── DAG: parent document context ──────────────────────────────────────────

type docContextRow struct {
	EvidenceID      string
	FileName        string
	FileType        string
	Description     string
	AISummary       string
	AITagsJSON      string
	KeyEntitiesJSON string
}

func (s *retrievalServer) fetchDocContext(ctx context.Context, evidenceIDs []string) (map[string]docContextRow, error) {
	if len(evidenceIDs) == 0 {
		return nil, nil
	}
	ctx2, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()

	args := make([]any, len(evidenceIDs))
	placeholders := make([]string, len(evidenceIDs))
	for i, id := range evidenceIDs {
		args[i] = id
		placeholders[i] = fmt.Sprintf("$%d", i+1)
	}

	query := fmt.Sprintf(`
		SELECT id::text,
		       COALESCE(file_path, title, '') AS file_name,
		       COALESCE(file_type, '') AS file_type,
		       COALESCE(description, '') AS description,
		       COALESCE(metadata->>'ai_summary', '') AS ai_summary,
		       COALESCE(metadata->'ai_tags', '[]')::text AS ai_tags_json,
		       COALESCE(metadata->'key_entities', '{}')::text AS key_entities_json
		FROM evidence
		WHERE id = ANY(ARRAY[%s]::uuid[])
	`, strings.Join(placeholders, ","))

	rows, err := s.pool.Query(ctx2, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	result := make(map[string]docContextRow)
	for rows.Next() {
		var r docContextRow
		if err := rows.Scan(&r.EvidenceID, &r.FileName, &r.FileType, &r.Description,
			&r.AISummary, &r.AITagsJSON, &r.KeyEntitiesJSON); err != nil {
			continue
		}
		result[r.EvidenceID] = r
	}
	return result, rows.Err()
}

// ── SearchEvidence (core) ─────────────────────────────────────────────────

func (s *retrievalServer) SearchEvidence(ctx context.Context, req *pb.EvidenceSearchRequest) (*pb.EvidenceSearchResponse, error) {
	atomic.AddInt64(&s.totalRequests, 1)
	atomic.AddInt64(&s.evidenceSearches, 1)

	ctx, cancel := context.WithTimeout(ctx, searchTimeout)
	defer cancel()

	start := time.Now()
	timing := &pb.SearchTiming{}

	limit := int(req.Limit)
	if limit <= 0 {
		limit = defaultLimit
	}
	if limit > maxLimit {
		limit = maxLimit
	}

	// Check proto-binary Redis cache
	ck := queryCacheKey(evidCachePrefix, req.Query, req.CaseId, req.Limit)
	if cached := s.cacheGetEvidence(ctx, ck); cached != nil {
		atomic.AddInt64(&s.cacheHits, 1)
		cached.CacheSource = "redis"
		return cached, nil
	}

	// Step 1: Embed (ONNX passthrough or GPU)
	t0 := time.Now()
	var vec []float32
	var err error
	if len(req.QueryEmbedding) == 768 {
		// Client provided pre-computed ONNX/WebGPU embedding — skip GPU call
		vec = req.QueryEmbedding
	} else {
		vec, err = s.embed(ctx, req.Query)
		if err != nil {
			slog.Warn("[retrieval] embed failed", "err", err)
			return &pb.EvidenceSearchResponse{}, nil
		}
	}
	timing.EmbedMs = float32(time.Since(t0).Milliseconds())

	// Step 2: Parallel dual search
	t0 = time.Now()
	type dualResult struct {
		pg []pgChunk
		qd []qdrantChunk
	}
	var dr dualResult
	{
		g2, dCtx := errgroup.WithContext(ctx)
		g2.Go(func() error {
			dr.pg, _ = s.pgvectorSearch(dCtx, vec, req.CaseId, nil, limit*2)
			return nil
		})
		g2.Go(func() error {
			dr.qd, _ = s.qdrantSearchEvidence(dCtx, vec, req.CaseId, limit*3)
			return nil
		})
		_ = g2.Wait()
	}
	timing.SearchMs = float32(time.Since(t0).Milliseconds())

	// Merge Qdrant + pgvector results
	merged := mergeEvidenceHits(dr.qd, dr.pg, limit*2)

	// Step 3: Rerank
	t0 = time.Now()
	ranked := rerank(merged, req.Jurisdiction, req.Rank)
	if len(ranked) > limit {
		ranked = ranked[:limit]
	}
	timing.RerankMs = float32(time.Since(t0).Milliseconds())

	// Collect unique evidence IDs for KAG + DAG
	evidenceIDs := make([]string, 0, len(ranked))
	seenEv := make(map[string]struct{})
	for _, rc := range ranked {
		if rc.EvidenceID != "" {
			if _, ok := seenEv[rc.EvidenceID]; !ok {
				evidenceIDs = append(evidenceIDs, rc.EvidenceID)
				seenEv[rc.EvidenceID] = struct{}{}
			}
		}
	}

	// Step 4: Hop + KAG + DAG in parallel
	t0 = time.Now()
	hopMode := 1
	hopMax := 10
	if req.Hop != nil {
		hopMode = int(req.Hop.Mode)
		if req.Hop.MaxHopChunks > 0 {
			hopMax = int(req.Hop.MaxHopChunks)
		}
	}

	type parallelResults struct {
		siblings    map[string][]qdrantChunk
		neighbors   map[string][]graphNeighborRow
		docContexts map[string]docContextRow
	}
	var pr parallelResults
	pr.siblings = make(map[string][]qdrantChunk)
	{
		var mu sync.Mutex
		g3, pCtx := errgroup.WithContext(ctx)
		// Sibling hop — bounded to 8 concurrent Qdrant calls (prevents connection flood)
		g3.Go(func() error {
			if hopMode >= 1 {
				inner, innerCtx := errgroup.WithContext(pCtx)
				inner.SetLimit(8)
				for _, rc := range ranked {
					rc := rc
					inner.Go(func() error {
						sibs := s.expandSiblings(innerCtx, rc, hopMax)
						if len(sibs) > 0 {
							mu.Lock()
							pr.siblings[rc.ID] = sibs
							mu.Unlock()
						}
						return nil
					})
				}
				return inner.Wait()
			}
			return nil
		})
		// KAG graph neighbors
		g3.Go(func() error {
			pr.neighbors, _ = s.fetchGraphNeighbors(pCtx, evidenceIDs)
			return nil
		})
		// DAG document context
		g3.Go(func() error {
			rows, _ := s.fetchDocContext(pCtx, evidenceIDs)
			if rows != nil {
				pr.docContexts = rows
			} else {
				pr.docContexts = make(map[string]docContextRow)
			}
			return nil
		})
		_ = g3.Wait()
	}
	timing.HopMs = float32(time.Since(t0).Milliseconds())
	timing.KagMs = timing.HopMs // overlapped — both measured in same interval
	timing.DagMs = timing.HopMs

	// Build proto response
	protoResults := buildProtoResults(ranked)
	protoBundles := buildProtoBundles(ranked, pr.siblings, pr.neighbors, pr.docContexts, protoResults)

	timing.TotalMs = float32(time.Since(start).Milliseconds())
	resp := &pb.EvidenceSearchResponse{
		Results: protoResults,
		Bundles: protoBundles,
		Timing:  timing,
	}

	s.cachePutEvidence(ctx, ck, resp)
	return resp, nil
}

func buildProtoResults(ranked []rankedChunk) []*pb.SearchResult {
	results := make([]*pb.SearchResult, len(ranked))
	for i, rc := range ranked {
		results[i] = &pb.SearchResult{
			EvidenceId: rc.EvidenceID,
			ChunkIndex: rc.ChunkIndex,
			Content:    rc.ContentPreview,
			Score:      rc.Score,
			Metadata: &pb.ChunkMetadata{
				SectionPath:      rc.SectionPath,
				Heading:          rc.Heading,
				Citations:        rc.Citations,
				FileName:         rc.FileName,
				TokenCount:       rc.TokenCount,
				ExtractionMethod: rc.ExtractionMethod,
				Jurisdiction:     rc.Jurisdiction,
			},
			Rerank: &pb.RerankExplain{
				Cosine:            rc.Score,
				SharedCitations:   rc.SharedCitations,
				JurisdictionMatch: rc.JurisdictionMatch,
				SectionProximity:  rc.SectionProximity,
				FinalScore:        rc.FinalScore,
			},
		}
	}
	return results
}

func buildProtoBundles(
	ranked []rankedChunk,
	siblingMap map[string][]qdrantChunk,
	neighborMap map[string][]graphNeighborRow,
	docMap map[string]docContextRow,
	protoResults []*pb.SearchResult,
) []*pb.ContextBundle {
	bundles := make([]*pb.ContextBundle, len(ranked))
	for i, rc := range ranked {
		// Siblings
		sibs := siblingMap[rc.ID]
		protoSibs := make([]*pb.SearchResult, len(sibs))
		for j, s := range sibs {
			protoSibs[j] = &pb.SearchResult{
				EvidenceId: s.EvidenceID,
				ChunkIndex: s.ChunkIndex,
				Content:    s.ContentPreview,
				Score:      s.Score,
				Metadata: &pb.ChunkMetadata{
					SectionPath: s.SectionPath,
					Heading:     s.Heading,
					Citations:   s.Citations,
					FileName:    s.FileName,
					TokenCount:  s.TokenCount,
				},
			}
		}

		// Graph neighbors
		neighbors := neighborMap[rc.EvidenceID]
		protoNeighbors := make([]*pb.GraphNeighbor, len(neighbors))
		for j, n := range neighbors {
			protoNeighbors[j] = &pb.GraphNeighbor{
				NodeId:         n.NodeID,
				Title:          n.Title,
				ConnectionType: n.ConnectionType,
				Strength:       n.Strength,
				Confidence:     n.Confidence,
				AiReasoning:    n.AIReasoning,
			}
		}

		// Document context (DAG)
		var protoDocCtx *pb.DocumentContext
		if doc, ok := docMap[rc.EvidenceID]; ok {
			protoDocCtx = &pb.DocumentContext{
				EvidenceId:      doc.EvidenceID,
				FileName:        doc.FileName,
				FileType:        doc.FileType,
				Description:     doc.Description,
				AiSummary:       doc.AISummary,
				AiTagsJson:      doc.AITagsJSON,
				KeyEntitiesJson: doc.KeyEntitiesJSON,
			}
		}

		// Aggregate all citations across bundle
		citSet := make(map[string]struct{})
		for _, cit := range rc.Citations {
			citSet[cit] = struct{}{}
		}
		for _, s := range sibs {
			for _, cit := range s.Citations {
				citSet[cit] = struct{}{}
			}
		}
		allCits := make([]string, 0, len(citSet))
		for cit := range citSet {
			allCits = append(allCits, cit)
		}

		bundles[i] = &pb.ContextBundle{
			Hit:             protoResults[i],
			Siblings:        protoSibs,
			SectionPath:     rc.SectionPath,
			Heading:         rc.Heading,
			Citations:       allCits,
			GraphNeighbors:  protoNeighbors,
			DocumentContext: protoDocCtx,
		}
	}
	return bundles
}

// mergeEvidenceHits merges Qdrant (rich) + pgvector (fast) results.
func mergeEvidenceHits(qd []qdrantChunk, pg []pgChunk, limit int) []qdrantChunk {
	seen := make(map[string]struct{}, len(qd))
	merged := make([]qdrantChunk, 0, len(qd)+len(pg))
	for _, c := range qd {
		seen[c.EvidenceID] = struct{}{}
		merged = append(merged, c)
	}
	for _, p := range pg {
		if _, ok := seen[p.EvidenceID]; !ok {
			seen[p.EvidenceID] = struct{}{}
			merged = append(merged, qdrantChunk{
				EvidenceID:       p.EvidenceID,
				ContentPreview:   truncate(p.Content, 500),
				FileName:         p.FileName,
				ExtractionMethod: p.ExtractionMethod,
				Jurisdiction:     p.Jurisdiction,
				Score:            p.Score,
			})
		}
	}
	if len(merged) > limit {
		merged = merged[:limit]
	}
	return merged
}

// ── StreamEvidence ─────────────────────────────────────────────────────────

func (s *retrievalServer) StreamEvidence(req *pb.EvidenceSearchRequest, stream pb.RetrievalService_StreamEvidenceServer) error {
	ctx := stream.Context()
	_ = stream.Send(&pb.EvidenceBundleEvent{Event: &pb.EvidenceBundleEvent_Progress{
		Progress: &pb.RetrievalProgress{Stage: "embed", Current: 0, Total: 5, Message: "Embedding query..."},
	}})

	resp, err := s.SearchEvidence(ctx, req)
	if err != nil {
		return stream.Send(&pb.EvidenceBundleEvent{Event: &pb.EvidenceBundleEvent_Error{
			Error: &pb.RetrievalError{Code: "INTERNAL", Message: err.Error()},
		}})
	}
	for i, bundle := range resp.Bundles {
		_ = stream.Send(&pb.EvidenceBundleEvent{Event: &pb.EvidenceBundleEvent_Progress{
			Progress: &pb.RetrievalProgress{
				Stage: "bundle", Current: int32(i + 1), Total: int32(len(resp.Bundles)),
			},
		}})
		if err := stream.Send(&pb.EvidenceBundleEvent{Event: &pb.EvidenceBundleEvent_Bundle{Bundle: bundle}}); err != nil {
			return err
		}
	}
	return nil
}

// ── SearchCodebase ─────────────────────────────────────────────────────────

func codebaseReceipt(ctx *sharedpb.AtlasRequestContextV2, succeeded bool, evidenceCount int, confidence float32, validationStatus string, errorCode string, outputChecksum string) *sharedpb.AtlasToolReceiptV2 {
	return namedCodebaseReceipt(ctx, "atlas.retrieve", succeeded, evidenceCount, confidence, validationStatus, errorCode, outputChecksum)
}

func namedCodebaseReceipt(ctx *sharedpb.AtlasRequestContextV2, toolName string, succeeded bool, evidenceCount int, confidence float32, validationStatus string, errorCode string, outputChecksum string) *sharedpb.AtlasToolReceiptV2 {
	if ctx == nil || strings.TrimSpace(ctx.GetToolCallId()) == "" || strings.TrimSpace(ctx.GetRunId()) == "" ||
		strings.TrimSpace(ctx.GetWorkspaceId()) == "" || strings.TrimSpace(ctx.GetWorkspaceRevision()) == "" ||
		strings.TrimSpace(ctx.GetPacketKey()) == "" || strings.TrimSpace(ctx.GetPacketRevision()) == "" {
		return nil
	}
	receipt := &sharedpb.AtlasToolReceiptV2{
		Schema: "atlas.tool-receipt.v2", ToolCallId: ctx.GetToolCallId(), ToolName: toolName,
		RunId: ctx.GetRunId(), WorkspaceId: ctx.GetWorkspaceId(), WorkspaceRevision: ctx.GetWorkspaceRevision(),
		PacketKey: ctx.GetPacketKey(), PacketRevision: ctx.GetPacketRevision(), Succeeded: succeeded,
		SourceRevision: ctx.GetSourceRevision(),
		EvidenceCount:  int32(evidenceCount), ValidationStatus: validationStatus, CanonicalAuthority: false, WritesPerformed: false,
	}
	if confidence >= 0 && confidence <= 1 {
		receipt.RetrievalConfidence = &confidence
	}
	if outputChecksum != "" {
		receipt.OutputChecksum = &outputChecksum
	}
	if errorCode != "" {
		receipt.ErrorCode = &errorCode
	}
	receipt.ReceiptId = fmt.Sprintf("receipt:%s:%s", ctx.GetRunId(), ctx.GetToolCallId())
	checksumInput := strings.Join([]string{
		receipt.Schema, receipt.ReceiptId, receipt.ToolCallId, receipt.ToolName, receipt.RunId,
		receipt.WorkspaceId, receipt.WorkspaceRevision, receipt.PacketKey, receipt.PacketRevision, receipt.SourceRevision,
		strconv.FormatBool(receipt.Succeeded), strconv.Itoa(int(receipt.EvidenceCount)), receipt.ValidationStatus,
		outputChecksum, errorCode,
	}, "\x00")
	checksum := sha256.Sum256([]byte(checksumInput))
	receipt.ReceiptChecksum = fmt.Sprintf("sha256:%x", checksum)
	return receipt
}

// unavailableAtlasReceipt records a bounded adapter result without asserting
// canonical ownership. It intentionally preserves empty identity fields when
// the caller did not supply them; adapters must not invent revisions or IDs.
func unavailableAtlasReceipt(ctx *sharedpb.AtlasRequestContextV2, toolName, errorCode string) *sharedpb.AtlasToolReceiptV2 {
	receipt := &sharedpb.AtlasToolReceiptV2{
		Schema: "atlas.tool-receipt.v2", ToolName: toolName, Succeeded: false,
		ValidationStatus: "UNAVAILABLE", CanonicalAuthority: false, WritesPerformed: false,
		ErrorCode: &errorCode,
	}
	if ctx != nil {
		receipt.ToolCallId = ctx.GetToolCallId()
		receipt.RunId = ctx.GetRunId()
		receipt.WorkspaceId = ctx.GetWorkspaceId()
		receipt.WorkspaceRevision = ctx.GetWorkspaceRevision()
		receipt.PacketKey = ctx.GetPacketKey()
		receipt.PacketRevision = ctx.GetPacketRevision()
		receipt.SourceRevision = ctx.GetSourceRevision()
	}
	if receipt.RunId != "" || receipt.ToolCallId != "" {
		receipt.ReceiptId = fmt.Sprintf("receipt:%s:%s", receipt.RunId, receipt.ToolCallId)
	}
	checksumInput := strings.Join([]string{
		receipt.Schema, receipt.ReceiptId, receipt.ToolCallId, receipt.ToolName, receipt.RunId,
		receipt.WorkspaceId, receipt.WorkspaceRevision, receipt.PacketKey, receipt.PacketRevision, receipt.SourceRevision,
		strconv.FormatBool(receipt.Succeeded), strconv.Itoa(int(receipt.EvidenceCount)),
		receipt.ValidationStatus, errorCode,
	}, "\x00")
	checksum := sha256.Sum256([]byte(checksumInput))
	receipt.ReceiptChecksum = fmt.Sprintf("sha256:%x", checksum)
	return receipt
}

func completeAtlasRequestIdentity(ctx *sharedpb.AtlasRequestContextV2) bool {
	return ctx != nil && strings.TrimSpace(ctx.GetToolCallId()) != "" &&
		strings.TrimSpace(ctx.GetRunId()) != "" && strings.TrimSpace(ctx.GetWorkspaceId()) != "" &&
		strings.TrimSpace(ctx.GetWorkspaceRevision()) != "" && strings.TrimSpace(ctx.GetPacketKey()) != "" &&
		strings.TrimSpace(ctx.GetPacketRevision()) != ""
}

// GetSemanticAstPackets reads revision-qualified evidence when a source scope is configured.
func (s *retrievalServer) GetSemanticAstPackets(ctx context.Context, req *pb.SemanticAstPacketRequest) (*pb.SemanticAstPacketResponse, error) {
	var requestContext *sharedpb.AtlasRequestContextV2
	if req != nil {
		requestContext = req.GetAtlasContext()
	}
	if !completeAtlasRequestIdentity(requestContext) {
		return &pb.SemanticAstPacketResponse{Receipt: unavailableAtlasReceipt(requestContext, "atlas.semantic-ast-packets", "ATLAS_RPC_IDENTITY_INCOMPLETE")}, nil
	}
	return s.readSemanticAstPacketsV1(ctx, req), nil
}

// GetPacketRegistry exposes the registry boundary without becoming a registry
// writer. It remains unavailable until canonical packet revision and projection
// lineage are supplied by an admitted producer.
func (s *retrievalServer) GetPacketRegistry(ctx context.Context, req *pb.PacketRegistryRequest) (*pb.PacketRegistryResponse, error) {
	var requestContext *sharedpb.AtlasRequestContextV2
	if req != nil {
		requestContext = req.GetAtlasContext()
	}
	if !completeAtlasRequestIdentity(requestContext) {
		return &pb.PacketRegistryResponse{Receipt: unavailableAtlasReceipt(requestContext, "atlas.packet-registry", "ATLAS_RPC_IDENTITY_INCOMPLETE")}, nil
	}
	return &pb.PacketRegistryResponse{Receipt: unavailableAtlasReceipt(requestContext, "atlas.packet-registry", "ATLAS_PACKET_REGISTRY_UNAVAILABLE")}, nil
}

// codebaseCandidateSnapshotChecksumV1 binds the ordered response to canonical
// identities and revisions. It does not certify source bytes or an ordinal epoch.
func codebaseCandidateSnapshotChecksumV1(chunks []*pb.CodebaseChunk) string {
	h := sha256.New()
	write := func(value string) {
		var size [4]byte
		binary.BigEndian.PutUint32(size[:], uint32(len(value)))
		_, _ = h.Write(size[:])
		_, _ = h.Write([]byte(value))
	}
	write("atlas.go-codebase-candidate-snapshot.v1")
	for _, c := range chunks {
		for _, value := range []string{c.GetCandidateId(), c.GetPacketKey(), c.GetSourceRef(),
			c.GetSourceRevision(), c.GetWorkspaceRevision(), c.GetContentHash(),
			c.GetRepresentationId(), c.GetRepresentationRevision(),
			strconv.FormatInt(c.GetCandidateOrdinal(), 10),
			strconv.FormatUint(uint64(math.Float32bits(c.GetScore())), 16),
			c.GetCanonicalLineageStatus()} {
			write(value)
		}
	}
	return fmt.Sprintf("sha256:%x", h.Sum(nil))
}

// Emit the same receipt fields on HTTP, including false flags omitted by
// generated protobuf JSON tags.
func codebaseHTTPReceipt(r *sharedpb.AtlasToolReceiptV2) any {
	if r == nil {
		return nil
	}
	return map[string]any{
		"schema": r.GetSchema(), "receipt_id": r.GetReceiptId(), "receipt_checksum": r.GetReceiptChecksum(),
		"tool_call_id": r.GetToolCallId(), "tool_name": r.GetToolName(), "run_id": r.GetRunId(),
		"workspace_id": r.GetWorkspaceId(), "workspace_revision": r.GetWorkspaceRevision(),
		"packet_key": r.GetPacketKey(), "packet_revision": r.GetPacketRevision(), "source_revision": r.GetSourceRevision(),
		"succeeded": r.GetSucceeded(), "retrieval_confidence": r.RetrievalConfidence,
		"evidence_count": r.GetEvidenceCount(), "validation_status": r.GetValidationStatus(),
		"output_checksum": r.GetOutputChecksum(), "error_code": r.GetErrorCode(),
		"writes_performed": r.GetWritesPerformed(), "canonical_authority": r.GetCanonicalAuthority(),
	}
}

func codebaseSourceRevisionFilter(ctx *sharedpb.AtlasRequestContextV2) *qdrantclient.Condition {
	if ctx == nil || strings.TrimSpace(ctx.GetSourceRevision()) == "" {
		return nil
	}
	return qdrantclient.NewMatch("source_revision", ctx.GetSourceRevision())
}

// codebaseSourceScopeFilters mirrors the HTTP /search/codebase source-scope rules for gRPC.
// It returns the Qdrant narrowing filters, or false when the explicit scope is invalid.
func codebaseSourceScopeFilters(sourceRefs []string, revisionByRef map[string]string, workspaceID, workspaceRevision, sourceRevision string) ([]*qdrantclient.Condition, bool) {
	sourceScope := make(map[string]struct{}, len(sourceRefs))
	valid := len(sourceRefs) > 0 && len(sourceRefs) <= 768 &&
		strings.TrimSpace(workspaceID) != "" && isSHA256Revision(workspaceRevision)
	for _, ref := range sourceRefs {
		if ref == "" || ref != strings.TrimSpace(ref) || len(ref) > 2048 {
			valid = false
		}
		sourceScope[ref] = struct{}{}
	}
	if len(revisionByRef) > 0 {
		valid = valid && len(revisionByRef) == len(sourceScope)
		for ref, revision := range revisionByRef {
			if _, allowed := sourceScope[ref]; !allowed || !isSHA256Revision(revision) {
				valid = false
			}
		}
		if sourceRevision != "" {
			for _, revision := range revisionByRef {
				if revision != sourceRevision {
					valid = false
				}
			}
		}
	} else if !isSHA256Revision(sourceRevision) {
		valid = false
	}
	if !valid {
		return nil, false
	}
	filters := []*qdrantclient.Condition{
		qdrantclient.NewMatchKeywords("source_ref", sourceRefs...),
		qdrantclient.NewMatch("workspace_id", workspaceID),
		qdrantclient.NewMatch("workspace_revision", workspaceRevision),
	}
	if len(revisionByRef) > 0 {
		// Preserve the ref/revision pairing in the projection prefilter.
		// Independent sets would admit a revision belonging to another source.
		pairs := make([]*qdrantclient.Condition, 0, len(sourceRefs))
		for _, ref := range sourceRefs {
			pairs = append(pairs, &qdrantclient.Condition{ConditionOneOf: &qdrantclient.Condition_Filter{
				Filter: &qdrantclient.Filter{Must: []*qdrantclient.Condition{
					qdrantclient.NewMatch("source_ref", ref), qdrantclient.NewMatch("source_revision", revisionByRef[ref]),
				}},
			}})
		}
		filters = append(filters, &qdrantclient.Condition{ConditionOneOf: &qdrantclient.Condition_Filter{
			Filter: &qdrantclient.Filter{Should: pairs},
		}})
	} else {
		filters = append(filters, qdrantclient.NewMatch("source_revision", sourceRevision))
	}
	return filters, true
}

// Recheck the canonical readback for both transports. Projection filters alone
// cannot authorize a returned source or establish its current revision.
func validateCodebaseSourceReadback(chunks []qdrantChunk, req *pb.CodebaseSearchRequest) bool {
	if len(req.GetSourceRefs()) == 0 {
		return len(req.GetSourceRevisionByRef()) == 0
	}
	atlas := req.GetAtlasContext()
	allowed := make(map[string]string, len(req.GetSourceRefs()))
	for _, ref := range req.GetSourceRefs() {
		rev := req.GetSourceRevisionByRef()[ref]
		if rev == "" {
			rev = atlas.GetSourceRevision()
		}
		allowed[ref] = rev
	}
	for _, chunk := range chunks {
		revision, ok := allowed[chunk.SourceRef]
		if !ok || revision == "" || chunk.SourceRevision != revision ||
			chunk.WorkspaceRevision != atlas.GetWorkspaceRevision() || chunk.CanonicalLineageStatus != "QUALIFIED" {
			return false
		}
	}
	return true
}

func (s *retrievalServer) SearchCodebase(ctx context.Context, req *pb.CodebaseSearchRequest) (*pb.CodebaseSearchResponse, error) {
	// Pass the admitted projection revision exactly as the HTTP handler does, so
	// workstation EG2 requests are not rejected as PROJECTION_BINDING_MISSING by gRPC alone.
	var scopeFilters []*qdrantclient.Condition
	if len(req.GetSourceRefs()) > 0 || len(req.GetSourceRevisionByRef()) > 0 {
		atlas := req.GetAtlasContext()
		filters, ok := codebaseSourceScopeFilters(req.GetSourceRefs(), req.GetSourceRevisionByRef(), atlas.GetWorkspaceId(), atlas.GetWorkspaceRevision(), atlas.GetSourceRevision())
		if !ok {
			return nil, status.Error(codes.PermissionDenied, "GO_RETRIEVAL_SOURCE_SCOPE_INVALID")
		}
		scopeFilters = filters
	}
	resp, failure := s.searchCodebase(ctx, req, scopeFilters, req.GetProjectionRevision())
	if failure != "" {
		// HTTP answers typed failures with a non-2xx status and error_code. The optional
		// receipt only exists with atlas_context, so the failure must surface as a gRPC status.
		slog.Warn("[retrieval] gRPC SearchCodebase typed failure", "failure", failure)
		return resp, status.Error(codes.FailedPrecondition, failure)
	}
	return resp, nil
}

// The internal status is independent of the optional identity-bound tool receipt.
// Legacy HTTP callers do not pass Atlas context, including on backend failures.
func (s *retrievalServer) searchCodebase(ctx context.Context, req *pb.CodebaseSearchRequest, extraFilters []*qdrantclient.Condition, projectionRevision string) (*pb.CodebaseSearchResponse, string) {
	return s.searchCodebaseWithStats(ctx, req, extraFilters, projectionRevision, nil)
}

func (s *retrievalServer) searchCodebaseWithStats(ctx context.Context, req *pb.CodebaseSearchRequest, extraFilters []*qdrantclient.Condition, projectionRevision string, stats *codebaseFilterStatsV1) (*pb.CodebaseSearchResponse, string) {
	if compression := req.GetCandidateArpcCompression(); compression != "" &&
		compression != "none" && compression != "zlib" && compression != "lz4" {
		const failure = "RPC_COMPRESSION_UNSUPPORTED"
		return &pb.CodebaseSearchResponse{Receipt: codebaseReceipt(req.GetAtlasContext(), false, 0, -1, "FAIL", failure, "")}, failure
	}
	if req.GetCandidateArpcCompression() != "" && (req.GetAtlasContext().GetWorkspaceId() == "" ||
		req.GetAtlasContext().GetWorkspaceRevision() == "" || len(req.GetSourceRefs()) == 0 ||
		len(req.GetSourceRevisionByRef()) == 0 || len(req.GetPacketKeys()) == 0) {
		const failure = "RPC_CANDIDATE_SCOPE_REQUIRED"
		return &pb.CodebaseSearchResponse{Receipt: codebaseReceipt(req.GetAtlasContext(), false, 0, -1, "FAIL", failure, "")}, failure
	}
	atomic.AddInt64(&s.totalRequests, 1)
	atomic.AddInt64(&s.codebaseSearches, 1)

	ctx, cancel := context.WithTimeout(ctx, searchTimeout)
	defer cancel()

	start := time.Now()
	limit := int(req.Limit)
	if limit <= 0 {
		limit = defaultLimit
	}
	if limit > maxLimit {
		limit = maxLimit
	}

	representationUsed, _, representationFallbackReason := resolveRepresentationForEnvironment(req.RepresentationId, s.cfg.DataEnvironment, s.cfg.EmbeddingRepresentation)
	if strings.EqualFold(strings.TrimSpace(s.cfg.DataEnvironment), "workstation") && representationFallbackReason != "" {
		const failure = "WORKSTATION_EG2_REPRESENTATION_REQUIRED"
		return &pb.CodebaseSearchResponse{
			RepresentationUsed:           representationUsed,
			RepresentationFallbackReason: representationFallbackReason,
			Receipt:                      codebaseReceipt(req.GetAtlasContext(), false, 0, -1, "FAIL", failure, ""),
		}, failure
	}
	if isEmbeddingGemma2RepresentationID(req.GetRepresentationId()) && representationFallbackReason != "" {
		const failure = "EG2_QUERY_REPRESENTATION_UNAVAILABLE"
		return &pb.CodebaseSearchResponse{
			RepresentationFallbackReason: representationFallbackReason,
			Receipt:                      codebaseReceipt(req.GetAtlasContext(), false, 0, -1, "FAIL", failure, ""),
		}, failure
	}
	if representationFallbackReason != "" {
		slog.Warn("[retrieval] representation fallback", "requested", req.RepresentationId, "used", representationUsed, "reason", representationFallbackReason)
	}

	isEG2 := isEmbeddingGemma2RepresentationID(representationUsed)
	if isEG2 && strings.EqualFold(strings.TrimSpace(s.cfg.DataEnvironment), "workstation") && projectionRevision == "" {
		const failure = "EG2_TURBO8_MRL512_PROJECTION_BINDING_MISSING"
		return &pb.CodebaseSearchResponse{
			RepresentationUsed: representationUsed,
			Receipt:            codebaseReceipt(req.GetAtlasContext(), false, 0, -1, "FAIL", failure, ""),
		}, failure
	}
	var versions eg2Turbo8RepresentationBindings
	var vec []float32
	var err error
	expectedVectorDigest := req.GetExpectedQueryVectorSha256()
	if expectedVectorDigest != "" && (!isEG2 || !isSHA256Revision(expectedVectorDigest)) {
		return &pb.CodebaseSearchResponse{RepresentationUsed: representationUsed, Receipt: codebaseReceipt(req.GetAtlasContext(), false, 0, -1, "FAIL", "QUERY_VECTOR_DIGEST_INVALID", "")}, "QUERY_VECTOR_DIGEST_INVALID"
	}
	if isEG2 {
		if strings.EqualFold(s.cfg.DataEnvironment, "workstation") {
			failure := ""
			switch {
			case representationUsed != eg2TRTRepresentationID && !cpuQueryLaneQualified(s.cfg):
				failure = "EG2_QUERY_DOCUMENT_RECIPE_UNQUALIFIED"
			case representationUsed != eg2TRTRepresentationID &&
				(strings.TrimSpace(req.GetAtlasContext().GetWorkspaceId()) == "" ||
					!isSHA256Revision(req.GetAtlasContext().GetWorkspaceRevision())):
				failure = "EG2_WORKSPACE_BINDING_REQUIRED"
			case strings.TrimSpace(req.GetAtlasContext().GetWorkspaceId()) == "" ||
				!isSHA256Revision(req.GetAtlasContext().GetWorkspaceRevision()):
				failure = "EG2_WORKSPACE_BINDING_REQUIRED"
			}
			if failure == "" {
				var qualified bool
				versions, qualified = s.registeredEG2Turbo8Binding(ctx, req.GetAtlasContext().GetWorkspaceRevision(), projectionRevision)
				if !qualified {
					failure = "EG2_TURBO8_PROJECTION_BINDING_UNQUALIFIED"
				}
			}
			if failure != "" {
				return &pb.CodebaseSearchResponse{RepresentationUsed: representationUsed,
					Receipt: codebaseReceipt(req.GetAtlasContext(), false, 0, -1, "FAIL", failure, "")}, failure
			}
		}
		vec, err = s.embedEG2(ctx, req.Query, representationUsed == eg2TRTRepresentationID)
	} else {
		vec, err = s.embed(ctx, req.Query)
	}
	if err != nil {
		slog.Warn("[retrieval] codebase embed failed", "err", err)
		return &pb.CodebaseSearchResponse{RepresentationUsed: representationUsed, RepresentationFallbackReason: representationFallbackReason, Receipt: codebaseReceipt(req.GetAtlasContext(), false, 0, -1, "FAIL", "ATLAS_RETRIEVAL_ADAPTER_UNAVAILABLE", "")}, "ATLAS_RETRIEVAL_ADAPTER_UNAVAILABLE"
	}
	if !matchesExpectedQueryVectorV1(vec, expectedVectorDigest) {
		return &pb.CodebaseSearchResponse{RepresentationUsed: representationUsed, Receipt: codebaseReceipt(req.GetAtlasContext(), false, 0, -1, "FAIL", "QUERY_VECTOR_DIGEST_MISMATCH", "")}, "QUERY_VECTOR_DIGEST_MISMATCH"
	}

	if len(req.PacketKeys) > 0 {
		if len(req.PacketKeys) > 768 {
			return &pb.CodebaseSearchResponse{RepresentationUsed: representationUsed, RepresentationFallbackReason: representationFallbackReason, Receipt: codebaseReceipt(req.GetAtlasContext(), false, 0, -1, "FAIL", "ATLAS_RETRIEVAL_ADAPTER_UNAVAILABLE", "")}, "PACKET_KEY_FILTER_LIMIT_EXCEEDED"
		}
		extraFilters = append(extraFilters, qdrantclient.NewMatchKeywords("packet_key", req.PacketKeys...))
	}
	if sourceFilter := codebaseSourceRevisionFilter(req.GetAtlasContext()); sourceFilter != nil {
		// This narrows the projection query and does not replace canonical lineage checks.
		extraFilters = append(extraFilters, sourceFilter)
	}

	var chunks []qdrantChunk
	if isEG2 {
		workspaceID, workspaceRevision := "", ""
		if req.GetAtlasContext() != nil {
			workspaceID = req.GetAtlasContext().GetWorkspaceId()
			workspaceRevision = req.GetAtlasContext().GetWorkspaceRevision()
		}
		chunks, err = s.qdrantSearchEG2Turbo8CodebaseWithStats(ctx, vec, req.Kinds, req.PathPrefixes, extraFilters, workspaceID, workspaceRevision, projectionRevision, versions, limit, stats)
	} else {
		chunks, err = s.qdrantSearchCodebaseWithCollection(ctx, s.cfg.QdrantCollection, vec, req.GetQuery(), req.Kinds, req.PathPrefixes, extraFilters, limit)
	}
	if err != nil {
		slog.Warn("[retrieval] codebase search failed", "err", err)
		return &pb.CodebaseSearchResponse{RepresentationUsed: representationUsed, RepresentationFallbackReason: representationFallbackReason, Receipt: codebaseReceipt(req.GetAtlasContext(), false, 0, -1, "FAIL", "ATLAS_RETRIEVAL_ADAPTER_UNAVAILABLE", "")}, "ATLAS_RETRIEVAL_ADAPTER_UNAVAILABLE"
	}
	if !validateCodebaseSourceReadback(chunks, req) {
		const failure = "GO_RETRIEVAL_RESULT_OUTSIDE_SOURCE_SCOPE"
		return &pb.CodebaseSearchResponse{RepresentationUsed: representationUsed,
			Receipt: codebaseReceipt(req.GetAtlasContext(), false, 0, -1, "FAIL", failure, "")}, failure
	}

	// Default active-source scope guard: exclude historical backups/generated paths unless explicitly scoped.
	if filtered, excludedCount := filterActiveCodebaseChunksV1(chunks, req.GetSourceRefs(), req.GetPathPrefixes()); excludedCount > 0 {
		slog.Debug("[retrieval] excluded historical/generated chunks from active scope", "excluded", excludedCount)
		if stats != nil {
			stats.HistoricalSourceExcludedCount += excludedCount
			stats.PartialResults = true
		}
		chunks = filtered
	}
	if stats != nil && !isEG2 {
		stats.EligibleCandidateCount = len(chunks)
	}

	// HTTP method filter
	if req.HttpMethod != "" {
		filtered := chunks[:0]
		for _, c := range chunks {
			if c.HTTPMethod == "" || strings.EqualFold(c.HTTPMethod, req.HttpMethod) {
				filtered = append(filtered, c)
			}
		}
		chunks = filtered
	}

	protoChunks := make([]*pb.CodebaseChunk, len(chunks))
	for i, c := range chunks {
		if stats != nil && c.CanonicalLineageStatus == "QUALIFIED" {
			if stats.canonicalChunks == nil {
				stats.canonicalChunks = make(map[string]qdrantChunk)
			}
			stats.canonicalChunks[c.CandidateID] = c
		}
		protoChunks[i] = &pb.CodebaseChunk{
			// Qdrant point IDs are projection IDs. Do not promote them to
			// canonical chunk identity when the payload has no candidate ID.
			ChunkId:                c.CandidateID,
			FilePath:               c.FilePath,
			Kind:                   c.Kind,
			HttpMethod:             c.HTTPMethod,
			RouteId:                c.RouteID,
			Tags:                   c.Tags,
			ContentPreview:         c.ContentPreview,
			Score:                  c.Score,
			StartLine:              c.StartLine,
			EndLine:                c.EndLine,
			PacketKey:              c.PacketKey,
			SourceRef:              c.SourceRef,
			CanonicalSourceRef:     c.CanonicalSourceRef,
			SymbolVersionId:        c.SymbolVersionID,
			ContentHash:            c.ContentHash,
			WorkspaceRevision:      c.WorkspaceRevision,
			SourceRevision:         c.SourceRevision,
			RepresentationId:       c.RepresentationID,
			RepresentationRevision: c.RepresentationRevision,
			CandidateId:            c.CandidateID,
			CanonicalLineageStatus: c.CanonicalLineageStatus,
			CanonicalLineageReason: c.CanonicalLineageReason,
		}
		if c.CandidateOrdinal != nil {
			protoChunks[i].CandidateOrdinal = *c.CandidateOrdinal
		} else {
			// Proto3's default zero is a valid ordinal. Use a sentinel for
			// absent projection metadata so a fenced caller cannot admit it.
			protoChunks[i].CandidateOrdinal = -1
		}
		if compression := req.GetCandidateArpcCompression(); compression != "" {
			// The packet is a transport projection of the hydrated row. Never
			// substitute a response position or Qdrant point for an ordinal/ID.
			packet, err := EncodeHydratedCandidateARPCV1(c, compression)
			if err != nil {
				failure := "RPC_CANDIDATE_ENCODING_FAILED"
				if err.Error() == "RPC_CANONICAL_CANDIDATE_UNQUALIFIED" {
					failure = err.Error()
				}
				return &pb.CodebaseSearchResponse{Receipt: codebaseReceipt(req.GetAtlasContext(), false, 0, -1, "FAIL", failure, "")}, failure
			}
			protoChunks[i].CandidateArpc = packet
		}
	}

	confidence := float32(0)
	for _, chunk := range chunks {
		if chunk.Score > confidence {
			confidence = chunk.Score
		}
	}
	if confidence > 1 {
		confidence = 1
	}
	validationStatus, identityError := codebaseIdentityStatus(chunks)
	return &pb.CodebaseSearchResponse{
		Chunks:                       protoChunks,
		VerifiedQueryVectorSha256:    effectiveQueryVectorDigestV1(vec, expectedVectorDigest),
		TotalMs:                      float32(time.Since(start).Milliseconds()),
		RepresentationUsed:           representationUsed,
		RepresentationFallbackReason: representationFallbackReason,
		Receipt:                      codebaseReceipt(req.GetAtlasContext(), true, len(protoChunks), confidence, validationStatus, identityError, codebaseCandidateSnapshotChecksumV1(protoChunks)),
	}, ""
}

// ── StreamCodebase ─────────────────────────────────────────────────────────

func (s *retrievalServer) StreamCodebase(req *pb.CodebaseSearchRequest, stream pb.RetrievalService_StreamCodebaseServer) error {
	resp, err := s.SearchCodebase(stream.Context(), req)
	if err != nil {
		return stream.Send(&pb.CodebaseChunkEvent{Event: &pb.CodebaseChunkEvent_Error{
			Error: &pb.RetrievalError{Code: "INTERNAL", Message: err.Error()},
		}})
	}
	for _, chunk := range resp.Chunks {
		if err := stream.Send(&pb.CodebaseChunkEvent{Event: &pb.CodebaseChunkEvent_Chunk{Chunk: chunk}}); err != nil {
			return err
		}
	}
	return nil
}

// ── Health ─────────────────────────────────────────────────────────────────

func (s *retrievalServer) Health(ctx context.Context, _ *pb.HealthRequest) (*pb.HealthResponse, error) {
	resp, _, _ := s.dependencyHealth(ctx, false)
	return resp, nil
}

// Both transports use the selected worker for EmbeddingServiceUp. HTTP also
// reports an independent EG2 diagnostic for legacy deployments.
func (s *retrievalServer) dependencyHealth(ctx context.Context, includeEG2 bool) (*pb.HealthResponse, bool, string) {
	ctx, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()
	resp := &pb.HealthResponse{Timestamp: time.Now().UnixMilli()}
	var wg sync.WaitGroup
	wg.Add(4)
	workstation := strings.EqualFold(s.cfg.DataEnvironment, "workstation")
	var eg2Ready bool
	var eg2Reason string
	if workstation || includeEG2 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			eg2Ready, eg2Reason = s.probeEG2Health(ctx)
		}()
	}

	go func() { defer wg.Done(); resp.PgvectorConnected = s.pool.Ping(ctx) == nil }()
	go func() {
		defer wg.Done()
		if s.qdrant != nil {
			_, err := s.qdrant.HealthCheck(ctx)
			resp.QdrantConnected = err == nil
		}
	}()
	go func() { defer wg.Done(); resp.RedisConnected = s.rdb.Ping(ctx).Err() == nil }()
	go func() {
		defer wg.Done()
		if workstation {
			return
		}
		ctx2, cancel := context.WithTimeout(ctx, 2*time.Second)
		defer cancel()
		for _, healthPath := range []string{"/ready", "/health"} {
			r, err := http.NewRequestWithContext(ctx2, http.MethodGet, s.cfg.EmbeddingBaseURL+healthPath, nil)
			if err != nil {
				continue
			}
			httpResp, err := s.httpClient.Do(r)
			if err != nil {
				continue
			}
			func() {
				defer httpResp.Body.Close()
				if httpResp.StatusCode != http.StatusOK {
					return
				}

				var payload map[string]any
				if err := json.NewDecoder(httpResp.Body).Decode(&payload); err != nil {
					return
				}

				if ready, ok := payload["ready"].(bool); ok && ready {
					if dim, ok := payload["embedding_dimension"].(float64); ok && int(dim) == s.cfg.EmbeddingDimension {
						resp.EmbeddingServiceUp = true
						return
					}
				}
				if status, ok := payload["status"].(string); ok && strings.EqualFold(status, "healthy") {
					resp.EmbeddingServiceUp = true
					return
				}
				if loaded, ok := payload["model_loaded"].(string); ok && strings.EqualFold(loaded, "true") {
					resp.EmbeddingServiceUp = true
				}
				if loaded, ok := payload["model_loaded"].(bool); ok && loaded {
					resp.EmbeddingServiceUp = true
				}
			}()
			if resp.EmbeddingServiceUp {
				return
			}
		}
	}()
	wg.Wait()
	if workstation {
		resp.EmbeddingServiceUp = eg2Ready
	}

	switch {
	case !resp.PgvectorConnected:
		resp.Status = "unhealthy"
	case !resp.QdrantConnected || !resp.EmbeddingServiceUp:
		resp.Status = "unhealthy"
	case !resp.RedisConnected:
		resp.Status = "degraded"
	default:
		resp.Status = "healthy"
	}
	return resp, eg2Ready, eg2Reason
}

func (s *retrievalServer) SearchChunks(ctx context.Context, req *pb.SearchChunksRequest) (*pb.SearchChunksResponse, error) {
	slog.Info("[retrieval] SearchChunks", "query", req.Query, "collection", req.Collection)
	atomic.AddInt64(&s.totalRequests, 1)

	vec, err := s.embed(ctx, req.Query)
	if err != nil {
		return nil, err
	}

	start := time.Now()
	// Default to codebase if not specified
	collection := req.Collection
	if collection == "" {
		collection = s.cfg.QdrantCollection
	}

	var extraFilters []*qdrantclient.Condition

	// 1. Tags
	extraFilters = append(extraFilters, buildCodebaseTagFilters(req.Tags)...)

	// 2. SourceFilter
	if len(req.SourceFilter) > 0 {
		var shouldConds []*qdrantclient.Condition
		for _, src := range req.SourceFilter {
			shouldConds = append(shouldConds, qdrantclient.NewMatch("source_ref", src))
		}
		extraFilters = append(extraFilters, &qdrantclient.Condition{
			ConditionOneOf: &qdrantclient.Condition_Filter{
				Filter: &qdrantclient.Filter{Should: shouldConds},
			},
		})
	}

	// 3. ClusterIds
	if len(req.ClusterIds) > 0 {
		var shouldConds []*qdrantclient.Condition
		for _, cid := range req.ClusterIds {
			shouldConds = append(shouldConds, qdrantclient.NewMatch("cluster_id", cid))
		}
		extraFilters = append(extraFilters, &qdrantclient.Condition{
			ConditionOneOf: &qdrantclient.Condition_Filter{
				Filter: &qdrantclient.Filter{Should: shouldConds},
			},
		})
	}

	// 4. SomClusters
	if len(req.SomClusters) > 0 {
		var shouldConds []*qdrantclient.Condition
		for _, sc := range req.SomClusters {
			shouldConds = append(shouldConds, qdrantclient.NewMatch("som_cluster", strconv.Itoa(int(sc))))
		}
		extraFilters = append(extraFilters, &qdrantclient.Condition{
			ConditionOneOf: &qdrantclient.Condition_Filter{
				Filter: &qdrantclient.Filter{Should: shouldConds},
			},
		})
	}

	// 5. General filters (key:val)
	if len(req.Filters) > 0 {
		for _, f := range req.Filters {
			parts := strings.SplitN(f, ":", 2)
			if len(parts) == 2 {
				key := strings.TrimSpace(parts[0])
				val := strings.TrimSpace(parts[1])
				extraFilters = append(extraFilters, qdrantclient.NewMatch(key, val))
			}
		}
	}

	chunks, err := s.qdrantSearchCodebase(ctx, vec, req.GetQuery(), nil, nil, extraFilters, int(req.Limit))
	if err != nil {
		return nil, err
	}

	results := make([]*pb.SearchChunkResult, len(chunks))
	for i, c := range chunks {
		results[i] = buildCodebaseSearchChunkResult(c)
	}

	return &pb.SearchChunksResponse{
		Results: results,
		TotalMs: float32(time.Since(start).Seconds() * 1000),
	}, nil
}

func (s *retrievalServer) GetClusterSummary(ctx context.Context, req *pb.ClusterSummaryRequest) (*pb.ClusterSummaryResponse, error) {
	slog.Info("[retrieval] GetClusterSummary", "id", req.ClusterId, "type", req.ClusterType)
	atomic.AddInt64(&s.totalRequests, 1)

	var query string
	if req.ClusterType == "som" {
		query = "SELECT gpu_cluster, summary, patterns, metadata FROM cluster_summaries WHERE som_cluster = $1 LIMIT 1"
	} else {
		query = "SELECT gpu_cluster, summary, patterns, metadata FROM cluster_summaries WHERE gpu_cluster = $1 LIMIT 1"
	}

	var summary string
	var patterns []string
	var metadataJSON []byte
	var clusterID int32

	err := s.pool.QueryRow(ctx, query, req.ClusterId).Scan(&clusterID, &summary, &patterns, &metadataJSON)
	if err != nil {
		return nil, fmt.Errorf("cluster summary not found: %w", err)
	}

	var metadata map[string]string
	json.Unmarshal(metadataJSON, &metadata)

	return &pb.ClusterSummaryResponse{
		ClusterId: clusterID,
		Summary:   summary,
		Patterns:  patterns,
		Metadata:  metadata,
	}, nil
}

func (s *retrievalServer) ExpandAstNeighbors(ctx context.Context, req *pb.AstExpansionRequest) (*pb.AstExpansionResponse, error) {
	slog.Info("[retrieval] ExpandAstNeighbors", "symbol", req.Symbol, "file", req.FilePath)
	atomic.AddInt64(&s.totalRequests, 1)

	// 1. Find the anchor node
	var anchorID string
	err := s.pool.QueryRow(ctx, "SELECT id FROM ast_nodes WHERE (symbol = $1 OR file_path = $2) LIMIT 1", req.Symbol, req.FilePath).Scan(&anchorID)
	if err != nil {
		return nil, fmt.Errorf("anchor node not found: %w", err)
	}

	// 2. Find neighbors (1-hop)
	rows, err := s.pool.Query(ctx, `
		SELECT n.id, n.symbol, n.kind, n.file_path, e.edge_type
		FROM ast_edges e
		JOIN ast_nodes n ON n.id = e.target_node_id
		WHERE e.source_node_id = $1
		UNION
		SELECT n.id, n.symbol, n.kind, n.file_path, e.edge_type
		FROM ast_edges e
		JOIN ast_nodes n ON n.id = e.source_node_id
		WHERE e.target_node_id = $1
	`, anchorID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var nodes []*pb.AstNode
	var edges []*pb.AstEdge
	for rows.Next() {
		var id, sym, kind, path, edgeType string
		if err := rows.Scan(&id, &sym, &kind, &path, &edgeType); err != nil {
			continue
		}
		nodes = append(nodes, &pb.AstNode{
			Id:       id,
			Symbol:   sym,
			Kind:     kind,
			FilePath: path,
		})
		edges = append(edges, &pb.AstEdge{
			SourceId: anchorID,
			TargetId: id,
			EdgeType: edgeType,
		})
	}

	return &pb.AstExpansionResponse{
		Neighbors: nodes,
		Edges:     edges,
	}, nil
}

func (s *retrievalServer) GetTopologyContext(ctx context.Context, req *pb.TopologyRequest) (*pb.TopologyResponse, error) {
	slog.Info("[retrieval] GetTopologyContext", "row", req.BmuRow, "col", req.BmuCol, "radius", req.Radius)
	atomic.AddInt64(&s.totalRequests, 1)

	// Radius defaults to 1
	radius := req.Radius
	if radius <= 0 {
		radius = 1
	}

	chunks, err := s.qdrantTopologyContext(ctx, req.BmuRow, req.BmuCol, radius, 20)
	if err != nil {
		return nil, err
	}

	neighbors := make([]*pb.SearchChunkResult, 0, len(chunks))
	for _, chunk := range chunks {
		neighbors = append(neighbors, buildCodebaseSearchChunkResult(chunk))
	}

	return &pb.TopologyResponse{
		Neighbors: neighbors,
		ClusterMetadata: &pb.RetrievalClusterMetadata{
			ClusterType: "som",
			BmuRow:      req.BmuRow,
			BmuCol:      req.BmuCol,
		},
	}, nil
}

func (s *retrievalServer) GetResearchContext(ctx context.Context, req *pb.ResearchContextRequest) (*pb.ResearchContextResponse, error) {
	slog.Info("[retrieval] GetResearchContext", "query", req.Query, "limit", req.Limit)
	atomic.AddInt64(&s.totalRequests, 1)

	ctx, cancel := context.WithTimeout(ctx, searchTimeout)
	defer cancel()

	limit := int(req.Limit)
	if limit <= 0 {
		limit = 5
	}
	if limit > maxLimit {
		limit = maxLimit
	}

	var vec []float32
	var err error
	if len(req.QueryEmbedding) == 768 {
		vec = req.QueryEmbedding
	} else {
		vec, err = s.embed(ctx, req.Query)
		if err != nil {
			return nil, fmt.Errorf("embed research query: %w", err)
		}
	}

	start := time.Now()
	chunks, err := s.qdrantSearchResearch(ctx, vec, req.SourceFilter, limit*2)
	if err != nil {
		return nil, fmt.Errorf("research search failed: %w", err)
	}

	threshold := req.ScoreThreshold
	if threshold <= 0 {
		threshold = 0.55
	}

	research := make([]*pb.ResearchContextChunk, 0, min(len(chunks), limit))
	for _, chunk := range chunks {
		if chunk.Score < threshold {
			continue
		}
		if !matchesResearchFilters(chunk, req) {
			continue
		}
		research = append(research, buildResearchContextChunk(chunk))
		if len(research) >= limit {
			break
		}
	}

	return &pb.ResearchContextResponse{
		Research: research,
		TotalMs:  float32(time.Since(start).Seconds() * 1000),
	}, nil
}

// ── HTTP handlers ──────────────────────────────────────────────────────────

// eg2CPUQueryCompatReceiptSHA256Pinned is the sha256 of
// docs/reports/eg2-cpu-query-compat-receipt-v3.json (superseding v2 after
// commit 0d1009a6a2a added POST /v1/embeddings with max_abs_diff=0.0): CPU Q8
// queries against RTX documents, tie-aware recall@10 0.983-0.987 on 132 real
// queries and 0.986 on 1,000 chunks. ACCEPTED_WITH_DEVIATION. Challenger quality only.
const eg2CPUQueryCompatReceiptSHA256Pinned = "201a005bfe74b5b2bcd77a06a26ce7a31e2de67db9536a2c574b16301d686777"

// Identities the pinned receipt evaluated. A digest that is merely well formed
// is not enough: the configured CPU worker artifact and RTX document revision
// must equal these exact values, so a different but valid SHA256 is refused.
const (
	eg2CPUQueryEvaluatedWorkerManifestSHA256 = "ddb234314f18df88f8997f1d252e2b673c14a9ced053b601af23319ea49ee996"
	eg2CPUQueryEvaluatedDocumentRevision     = "eg2-trt-epcontext@sha256:ca64164a62f26ba55c5115f3d379f59e040adf5025c9ff3ade80c3b30e6027dd"
)

// cpuQueryLaneQualified admits the CPU query worker against RTX documents only
// when the configured receipt digest equals the pinned one and the configured
// worker artifact and RTX document revision equal the identities that
// receipt evaluated.
func cpuQueryLaneQualified(cfg config) bool {
	if !strings.EqualFold(cfg.DataEnvironment, "workstation") || cfg.EmbeddingRepresentation != "embeddinggemma2_768" {
		return false
	}
	if cfg.EG2CPUQueryCompatReceiptSHA256 != eg2CPUQueryCompatReceiptSHA256Pinned || !cfg.EG2CPUQueryReceiptVerified {
		return false
	}
	if cfg.EG2EmbedArtifactManifestSHA256 != eg2CPUQueryEvaluatedWorkerManifestSHA256 {
		return false
	}
	return cfg.EG2CPUQueryDocumentModelRevision == eg2CPUQueryEvaluatedDocumentRevision
}

// The query worker identity can differ from the stored document identity only
// under the explicitly pinned workstation compatibility receipt.
func eg2DocumentModelRevision(cfg config) string {
	if cpuQueryLaneQualified(cfg) {
		return cfg.EG2CPUQueryDocumentModelRevision
	}
	return cfg.EG2EmbedModelRevision
}

func eg2DocumentModelID(cfg config) string {
	if cpuQueryLaneQualified(cfg) {
		// The pinned CPU compatibility receipt names the EG2 RTX document lane.
		return "google/embeddinggemma-2"
	}
	return cfg.EG2EmbedModelID
}

// verifyCPUQueryReceiptArtifact hashes the actual receipt file and checks that
// it names the same identities the lane is configured with. A missing or
// modified file, an unapproved exception or a different scope fails closed.
func verifyCPUQueryReceiptArtifact(path, expectedSHA string, cfg config) error {
	b, err := os.ReadFile(path)
	if err != nil {
		return fmt.Errorf("EG2_CPU_RECEIPT_UNREADABLE")
	}
	sum := sha256.Sum256(b)
	if hex.EncodeToString(sum[:]) != expectedSHA {
		return fmt.Errorf("EG2_CPU_RECEIPT_CHECKSUM_MISMATCH")
	}
	var r struct {
		Status    string `json:"status"`
		CPUWorker struct {
			ArtifactManifestSHA256 string `json:"artifactManifestSha256"`
		} `json:"cpuWorker"`
		DocumentModelRevision string `json:"documentModelRevision"`
		DeviationApproval     struct {
			Status string `json:"status"`
			Scope  string `json:"scope"`
		} `json:"deviationApproval"`
	}
	if json.Unmarshal(b, &r) != nil {
		return fmt.Errorf("EG2_CPU_RECEIPT_INVALID_JSON")
	}
	switch {
	case r.Status != "MEASURED_THRESHOLD_NOT_MET_DEV_EXCEPTION_APPROVED",
		r.DeviationApproval.Status != "APPROVED",
		!strings.Contains(r.DeviationApproval.Scope, "workstation"),
		r.CPUWorker.ArtifactManifestSHA256 != cfg.EG2EmbedArtifactManifestSHA256,
		r.DocumentModelRevision != cfg.EG2CPUQueryDocumentModelRevision:
		return fmt.Errorf("EG2_CPU_RECEIPT_IDENTITY_OR_SCOPE_MISMATCH")
	}
	return nil
}

func cpuQueryReceiptVerifiedAtStartup() bool {
	path := strings.TrimSpace(os.Getenv("EG2_CPU_QUERY_COMPAT_RECEIPT_PATH"))
	if path == "" {
		return false
	}
	cfg := config{
		EG2EmbedArtifactManifestSHA256:   os.Getenv("EG2_EMBED_ARTIFACT_MANIFEST_SHA256"),
		EG2CPUQueryDocumentModelRevision: os.Getenv("EG2_CPU_QUERY_DOCUMENT_MODEL_REVISION"),
	}
	if err := verifyCPUQueryReceiptArtifact(path, eg2CPUQueryCompatReceiptSHA256Pinned, cfg); err != nil {
		log.Printf("cpu query receipt refused: %v", err)
		return false
	}
	return true
}

func validEG2ModelRevision(cfg config) bool {
	if strings.EqualFold(cfg.DataEnvironment, "workstation") && configuredEG2Lane(cfg.EmbeddingRepresentation) == eg2TRTRepresentationID {
		// Match recipeFromCompileReceiptV1. The stored representation ID
		// alone is not a model revision.
		digest, ok := strings.CutPrefix(cfg.EG2EmbedModelRevision, "eg2-trt-epcontext@sha256:")
		return ok && validEG2InputDigest(digest)
	}
	return strings.TrimSpace(cfg.EG2EmbedModelRevision) != ""
}

func (s *retrievalServer) probeEG2Health(ctx context.Context) (bool, string) {
	cfg := s.cfg
	base := strings.TrimRight(strings.TrimSpace(cfg.EG2EmbedServiceURL), "/")
	if base == "" {
		return false, "EG2_EMBED_SERVICE_URL_NOT_CONFIGURED"
	}
	if strings.TrimSpace(cfg.EG2EmbedModelID) == "" {
		return false, "EG2_EMBED_MODEL_ID_NOT_CONFIGURED"
	}
	if !validEG2ModelRevision(cfg) || !validEG2InputDigest(cfg.EG2EmbedArtifactManifestSHA256) {
		return false, "EG2_QUERY_WORKER_ARTIFACT_PIN_MISSING"
	}
	probeCtx, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()
	requireRTX := !strings.EqualFold(cfg.DataEnvironment, "workstation") || cfg.EmbeddingRepresentation != "embeddinggemma2_768"
	if _, err := s.readEG2QueryWorker(probeCtx, base, strings.TrimSpace(cfg.EG2EmbedModelID), cfg.EG2EmbedArtifactManifestSHA256, requireRTX); err != nil {
		return false, "EG2_QUERY_WORKER_NOT_QUALIFIED"
	}
	return true, "READY"
}

func (s *retrievalServer) httpHealth(w http.ResponseWriter, r *http.Request) {
	h, eg2Ready, eg2Reason := s.dependencyHealth(r.Context(), true)
	var databaseIdentity *databaseIdentityV1
	if h.GetPgvectorConnected() && s.pool != nil {
		identityCtx, cancel := context.WithTimeout(r.Context(), 1200*time.Millisecond)
		identity, err := readDatabaseIdentityV1(identityCtx, s.pool)
		cancel()
		if err == nil {
			databaseIdentity = identity
		}
	}
	legacyReady := embeddingReceiptPolicyConfigured(s.cfg)
	legacyReason := "READY"
	if !legacyReady {
		legacyReason = embeddingReceiptPolicyBlocker(s.cfg)
	} else if !h.GetEmbeddingServiceUp() {
		legacyReady, legacyReason = false, "EMBEDDING_SERVICE_UNREACHABLE"
	}
	eg2Lane := eg2TRTRepresentationID
	codebaseSearchReady, codebaseSearchReason := legacyReady, legacyReason
	if strings.EqualFold(s.cfg.DataEnvironment, "workstation") {
		legacyReady, legacyReason = false, "WORKSTATION_REQUIRES_EG2_REPRESENTATION"
		eg2Lane = configuredEG2Lane(s.cfg.EmbeddingRepresentation)
		// A health probe has no request-specific projection revision; do not report a missing registry binding.
		codebaseSearchReady, codebaseSearchReason = false, eg2Reason
		if eg2Ready {
			codebaseSearchReason = "PROJECTION_REVISION_REQUIRED_PER_REQUEST"
			if eg2Lane != eg2TRTRepresentationID && !cpuQueryLaneQualified(s.cfg) {
				codebaseSearchReason = "EG2_QUERY_DOCUMENT_RECIPE_UNQUALIFIED"
			}
		}
	}
	readinessState := "READY_DEGRADED"
	switch {
	case !h.GetPgvectorConnected():
		readinessState = "NOT_READY"
	case !h.GetQdrantConnected():
		readinessState = "NOT_READY"
	case !h.GetEmbeddingServiceUp() && !eg2Ready:
		readinessState = "NOT_READY"
	case codebaseSearchReady && h.GetRedisConnected():
		readinessState = "READY_FULL"
	case eg2Ready && h.GetRedisConnected():
		readinessState = "READY_EG2"
	default:
		readinessState = "READY_DEGRADED"
	}

	code := http.StatusOK
	if readinessState == "NOT_READY" {
		code = http.StatusServiceUnavailable
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	json.NewEncoder(w).Encode(map[string]any{
		"runtime_identity": runtimeIdentityDescriptorV1(s.cfg, h.GetPgvectorConnected(), databaseIdentity),
		"status":           h.GetStatus(),
		"readiness_state":  readinessState,
		"codebase_search": map[string]any{
			"ready":          codebaseSearchReady,
			"reason":         codebaseSearchReason,
			"representation": s.cfg.EmbeddingRepresentation,
		},
		"eg2_search": map[string]any{
			"ready":           eg2Ready,
			"reason":          eg2Reason,
			"representation":  eg2Lane,
			"collection":      s.cfg.EG2QdrantCollection,
			"readiness_scope": "QUERY_WORKER_ONLY",
			"service_url":     s.cfg.EG2EmbedServiceURL,
			"model_id":        s.cfg.EG2EmbedModelID,
		},
		"representations": map[string]any{
			"semantic_768": map[string]any{
				"lane":   "EG1",
				"ready":  legacyReady,
				"reason": legacyReason,
			},
			eg2Lane: map[string]any{
				"lane":                   "EG2",
				"transport_connected":    nil,
				"query_worker_qualified": eg2Ready,
				"receipt_policy_ready":   nil,
				"gpu_execution_proven":   nil,
				"pg_reconciled_count":    nil,
				"projection_ready":       nil,
				"production_ready":       false,
			},
		},
		"direct_ollama_embedding_fallback": false,
		"dependencies": map[string]any{
			"postgres": map[string]any{
				"connected": h.GetPgvectorConnected(),
				"required":  true,
			},
			"qdrant": map[string]any{
				"connected": h.GetQdrantConnected(),
				"required":  true,
			},
			"redis": map[string]any{
				"connected": h.GetRedisConnected(),
				"required":  false,
			},
			"embedding_service": map[string]any{
				"connected": h.GetEmbeddingServiceUp(),
				"required":  true,
			},
		},
		"pgvectorConnected":  h.GetPgvectorConnected(),
		"qdrantConnected":    h.GetQdrantConnected(),
		"redisConnected":     h.GetRedisConnected(),
		"embeddingServiceUp": h.GetEmbeddingServiceUp(),
		"timestamp":          h.GetTimestamp(),
	})
}

type databaseIdentityV1 struct {
	DatabaseName  string `json:"database_name"`
	Schema        string `json:"schema"`
	ServerVersion string `json:"server_version"`
	ServerPort    *int32 `json:"server_port"`
}

type databaseIdentityQuerierV1 interface {
	QueryRow(context.Context, string, ...any) pgx.Row
}

func readDatabaseIdentityV1(ctx context.Context, queryer databaseIdentityQuerierV1) (*databaseIdentityV1, error) {
	var identity databaseIdentityV1
	err := queryer.QueryRow(ctx, `
		SELECT current_database(), current_schema(), current_setting('server_version'), inet_server_port()
	`).Scan(&identity.DatabaseName, &identity.Schema, &identity.ServerVersion, &identity.ServerPort)
	if err != nil {
		return nil, err
	}
	if strings.TrimSpace(identity.DatabaseName) == "" || strings.TrimSpace(identity.ServerVersion) == "" {
		return nil, fmt.Errorf("DATABASE_RUNTIME_IDENTITY_INCOMPLETE")
	}
	return &identity, nil
}

// runtimeIdentityDescriptorV1 reports verified non-secret runtime identity.
// It deliberately excludes DSNs, credentials, and database role names.
func runtimeIdentityDescriptorV1(cfg config, databaseConnected bool, databaseIdentity *databaseIdentityV1) map[string]any {
	environment := strings.ToLower(strings.TrimSpace(cfg.DataEnvironment))
	if environment == "" {
		environment = "legacy-unscoped"
	}
	var buildRevision any
	if revision := strings.TrimSpace(cfg.BuildRevision); revision != "" {
		buildRevision = revision
	}
	return map[string]any{
		"schema":                       "atlas.go-retrieval-runtime-identity.v1",
		"data_environment":             environment,
		"database_profile_selected":    environment == "workstation" || environment == "legal-ai",
		"database_connection_verified": databaseConnected,
		"database_identity_verified":   databaseIdentity != nil,
		"database_identity":            databaseIdentity,
		"default_representation":       cfg.EmbeddingRepresentation,
		"eg2_worker_configured":        strings.TrimSpace(cfg.EG2EmbedServiceURL) != "" && strings.TrimSpace(cfg.EG2EmbedModelID) != "" && validEG2ModelRevision(cfg) && validEG2InputDigest(cfg.EG2EmbedArtifactManifestSHA256),
		"build_revision":               buildRevision,
	}
}

func (s *retrievalServer) httpSearchEvidence(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "POST only", http.StatusMethodNotAllowed)
		return
	}
	var body struct {
		Query        string       `json:"query"`
		CaseID       string       `json:"case_id"`
		Limit        int32        `json:"limit"`
		Jurisdiction string       `json:"jurisdiction"`
		JSONBFilter  *JSONBFilter `json:"jsonb_filter,omitempty"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 1<<20)).Decode(&body); err != nil {
		http.Error(w, "bad request", http.StatusBadRequest)
		return
	}
	// If JSONB filter provided, run pgvector with filter (then merge with Qdrant)
	resp, err := s.SearchEvidence(r.Context(), &pb.EvidenceSearchRequest{
		Query:        body.Query,
		CaseId:       body.CaseID,
		Limit:        body.Limit,
		Jurisdiction: body.Jurisdiction,
	})
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(resp)
}

// httpSearchResearch exposes the research collection through the same HTTP
// owner used by the gRPC GetResearchContext method.  SvelteKit callers should
// use this endpoint instead of embedding and querying chunks_web_search
// directly; the service remains a read-only retrieval executor.
func (s *retrievalServer) httpSearchResearch(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "POST only", http.StatusMethodNotAllowed)
		return
	}
	var body struct {
		Query          string   `json:"query"`
		Limit          int32    `json:"limit"`
		SourceFilter   []string `json:"source_filter"`
		ScoreThreshold float32  `json:"score_threshold"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 1<<20)).Decode(&body); err != nil || strings.TrimSpace(body.Query) == "" {
		http.Error(w, "query is required", http.StatusBadRequest)
		return
	}
	resp, err := s.GetResearchContext(r.Context(), &pb.ResearchContextRequest{
		Query:          body.Query,
		Limit:          body.Limit,
		SourceFilter:   body.SourceFilter,
		ScoreThreshold: body.ScoreThreshold,
	})
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	results := make([]map[string]any, 0, len(resp.GetResearch()))
	for _, chunk := range resp.GetResearch() {
		results = append(results, map[string]any{
			"id":            chunk.GetId(),
			"chunk_id":      chunk.GetChunkId(),
			"source":        chunk.GetSource(),
			"url":           chunk.GetUrl(),
			"title":         chunk.GetTitle(),
			"body":          chunk.GetBody(),
			"score":         chunk.GetScore(),
			"semantic_tags": chunk.GetSemanticTags(),
		})
	}
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]any{
		"results":            results,
		"lane":               "go-retrieval-research",
		"collection":         collectionResearch,
		"total_ms":           resp.GetTotalMs(),
		"read_only":          true,
		"canonicalAuthority": false,
	})
}

type queryStageTrace struct {
	QdrantCollection              string   `json:"qdrant_collection"`
	DensePrefetchVectors          []string `json:"dense_prefetch_vectors"`
	QdrantCandidateCount          int      `json:"qdrant_candidate_count"`
	QdrantBM25BranchActive        bool     `json:"qdrant_bm25_branch_active"`
	RRFUsed                       bool     `json:"rrf_used"`
	PGReconciledCount             *int     `json:"pg_reconciled_count"`
	GraphExpansionCount           int      `json:"graph_expansion_count"`
	CanonicalLineageExcludedCount int      `json:"canonical_lineage_excluded_count"`
	HistoricalSourceExcludedCount int      `json:"historical_source_excluded_count"`
	EligibleCandidateCount        int      `json:"eligible_candidate_count"`
	PartialResults                bool     `json:"partial_results"`
}

func buildCodebaseStageTrace(collection string, primaryVector string, chunkCount int, bm25Active bool) queryStageTrace {
	return buildCodebaseStageTraceWithStats(collection, primaryVector, chunkCount, bm25Active, nil, nil)
}

func buildCodebaseStageTraceWithCounts(collection string, primaryVector string, chunkCount int, bm25Active bool, pgReconciledCount *int) queryStageTrace {
	return buildCodebaseStageTraceWithStats(collection, primaryVector, chunkCount, bm25Active, pgReconciledCount, nil)
}

func buildCodebaseStageTraceWithStats(collection string, primaryVector string, chunkCount int, bm25Active bool, pgReconciledCount *int, stats *codebaseFilterStatsV1) queryStageTrace {
	vecName := primaryVector
	if vecName == "" {
		vecName = "content"
	}
	trace := queryStageTrace{
		QdrantCollection:       collection,
		DensePrefetchVectors:   []string{vecName, "signature"},
		QdrantCandidateCount:   chunkCount,
		QdrantBM25BranchActive: bm25Active,
		// Go Retrieval emits candidates; SearchRuntime owns cross-lane fusion.
		// A count requires per-candidate reconciliation evidence, not just populated fields.
		RRFUsed:             false,
		PGReconciledCount:   pgReconciledCount,
		GraphExpansionCount: 0,
	}
	if stats != nil {
		trace.CanonicalLineageExcludedCount = stats.CanonicalLineageExcludedCount
		trace.HistoricalSourceExcludedCount = stats.HistoricalSourceExcludedCount
		trace.EligibleCandidateCount = stats.EligibleCandidateCount
		trace.PartialResults = stats.PartialResults
	}
	return trace
}

// Unknown statuses are not evidence of either a successful or failed PG join.
func countPGReconciledChunks(chunks []*pb.CodebaseChunk) *int {
	count := 0
	for _, chunk := range chunks {
		if chunk == nil {
			return nil
		}
		switch chunk.GetCanonicalLineageStatus() {
		case "QUALIFIED":
			count++
		case "REVIEW_REQUIRED":
		default:
			return nil
		}
	}
	return &count
}

func (s *retrievalServer) httpSearchCodebase(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "POST only", http.StatusMethodNotAllowed)
		return
	}
	var body struct {
		Query                     string                          `json:"query"`
		Limit                     int32                           `json:"limit"`
		Kinds                     []string                        `json:"kinds"`
		PathPrefixes              []string                        `json:"path_prefixes"`
		HTTPMethod                string                          `json:"http_method"`
		PacketKeys                []string                        `json:"packet_keys"`
		SourceRefs                []string                        `json:"source_refs"`
		SourceRevisionByRef       map[string]string               `json:"source_revision_by_ref"`
		ProjectionRevision        string                          `json:"projection_revision"`
		CandidateArpcCompression  string                          `json:"candidate_arpc_compression"`
		ExpectedQueryVectorSHA256 string                          `json:"expected_query_vector_sha256"`
		Tags                      []string                        `json:"tags"`
		RepresentationID          string                          `json:"representation_id"`
		RepresentationRevision    int32                           `json:"representation_revision"`
		EmbeddingModelID          string                          `json:"embedding_model_id"`
		EmbeddingModelRevision    string                          `json:"embedding_model_revision"`
		TaskID                    string                          `json:"task_id"`
		RequestID                 string                          `json:"request_id"`
		AtlasContext              *sharedpb.AtlasRequestContextV2 `json:"atlas_context"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 1<<20)).Decode(&body); err != nil {
		http.Error(w, "bad request", http.StatusBadRequest)
		return
	}
	if len(body.Tags) > 20 {
		http.Error(w, "too many tags", http.StatusBadRequest)
		return
	}
	if body.ProjectionRevision != "" && !isSHA256Revision(body.ProjectionRevision) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusBadRequest)
		_ = json.NewEncoder(w).Encode(map[string]any{"chunks": []any{}, "error_code": "EG2_MRL_PROJECTION_REVISION_INVALID"})
		return
	}
	embeddingModelID, embeddingModelRevision := s.cfg.EmbedModel, s.cfg.EmbeddingRepresentationRevision
	representationUsed, _, fallbackReason := resolveRepresentationForEnvironment(body.RepresentationID, s.cfg.DataEnvironment, s.cfg.EmbeddingRepresentation)
	if strings.EqualFold(strings.TrimSpace(s.cfg.DataEnvironment), "workstation") && fallbackReason != "" {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusServiceUnavailable)
		_ = json.NewEncoder(w).Encode(map[string]any{
			"chunks": []any{}, "error_code": "WORKSTATION_EG2_REPRESENTATION_REQUIRED",
			"representation_used": representationUsed, "representation_fallback_reason": fallbackReason,
		})
		return
	}
	if isEmbeddingGemma2RepresentationID(body.RepresentationID) && fallbackReason != "" {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusServiceUnavailable)
		_ = json.NewEncoder(w).Encode(map[string]any{
			"chunks": []any{}, "error_code": "EG2_QUERY_REPRESENTATION_UNAVAILABLE",
			"representation_used": representationUsed, "representation_fallback_reason": fallbackReason,
		})
		return
	}
	if isEmbeddingGemma2RepresentationID(representationUsed) && body.ProjectionRevision == "" {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusServiceUnavailable)
		_ = json.NewEncoder(w).Encode(map[string]any{
			"chunks": []any{}, "error_code": "EG2_TURBO8_MRL512_PROJECTION_BINDING_MISSING",
		})
		return
	}
	if isEmbeddingGemma2RepresentationID(representationUsed) {
		embeddingModelID, embeddingModelRevision = s.cfg.EG2EmbedModelID, s.cfg.EG2EmbedModelRevision
	}
	if body.EmbeddingModelID != "" || body.EmbeddingModelRevision != "" {
		if body.EmbeddingModelID != embeddingModelID || body.EmbeddingModelRevision != embeddingModelRevision {
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusConflict)
			_ = json.NewEncoder(w).Encode(map[string]any{
				"chunks":                   []any{},
				"error_code":               "EG2_QUERY_MODEL_REVISION_MISMATCH",
				"embedding_model_id":       embeddingModelID,
				"embedding_model_revision": embeddingModelRevision,
				"task_id":                  body.TaskID,
				"request_id":               body.RequestID,
			})
			return
		}
	}
	tagFilters := buildCodebaseTagFilters(body.Tags)
	sourceScope := make(map[string]struct{}, len(body.SourceRefs))
	for _, ref := range body.SourceRefs {
		sourceScope[ref] = struct{}{}
	}
	if body.SourceRefs != nil {
		// Shared with gRPC via codebaseSourceScopeFilters (single rule set).
		scopeFilters, valid := codebaseSourceScopeFilters(body.SourceRefs, body.SourceRevisionByRef,
			body.AtlasContext.GetWorkspaceId(), body.AtlasContext.GetWorkspaceRevision(), body.AtlasContext.GetSourceRevision())
		if !valid {
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusForbidden)
			_ = json.NewEncoder(w).Encode(map[string]any{"chunks": []any{}, "error_code": "GO_RETRIEVAL_SOURCE_SCOPE_INVALID"})
			return
		}
		// The service caller owns grant validation. These selectors narrow the
		// query and are also checked again after canonical reconciliation.
		tagFilters = append(tagFilters, scopeFilters...)
	}
	var filterStats codebaseFilterStatsV1
	resp, failureCode := s.searchCodebaseWithStats(r.Context(), &pb.CodebaseSearchRequest{
		Query:                     body.Query,
		Limit:                     body.Limit,
		Kinds:                     body.Kinds,
		PathPrefixes:              body.PathPrefixes,
		HttpMethod:                body.HTTPMethod,
		PacketKeys:                body.PacketKeys,
		RepresentationId:          body.RepresentationID,
		AtlasContext:              body.AtlasContext,
		SourceRefs:                body.SourceRefs,
		SourceRevisionByRef:       body.SourceRevisionByRef,
		CandidateArpcCompression:  body.CandidateArpcCompression,
		ExpectedQueryVectorSha256: body.ExpectedQueryVectorSHA256,
	}, tagFilters, body.ProjectionRevision, &filterStats)
	w.Header().Set("Content-Type", "application/json")
	if failureCode == "" && len(sourceScope) > 0 {
		for _, chunk := range resp.GetChunks() {
			expectedSourceRevision := body.SourceRevisionByRef[chunk.GetSourceRef()]
			if expectedSourceRevision == "" {
				expectedSourceRevision = body.AtlasContext.GetSourceRevision()
			}
			if _, allowed := sourceScope[chunk.GetSourceRef()]; !allowed ||
				chunk.GetWorkspaceRevision() != body.AtlasContext.GetWorkspaceRevision() ||
				chunk.GetSourceRevision() != expectedSourceRevision {
				w.WriteHeader(http.StatusForbidden)
				_ = json.NewEncoder(w).Encode(map[string]any{"chunks": []any{}, "error_code": "GO_RETRIEVAL_RESULT_OUTSIDE_SOURCE_SCOPE"})
				return
			}
		}
	}
	var errorCode *string
	if failureCode != "" {
		errorCode = &failureCode
		status := http.StatusServiceUnavailable
		if failureCode == "PACKET_KEY_FILTER_LIMIT_EXCEEDED" {
			status = http.StatusBadRequest
		}
		w.WriteHeader(status)
	}
	chunks := resp.GetChunks()
	if chunks == nil {
		chunks = []*pb.CodebaseChunk{}
	}
	var reconciledCount *int
	if failureCode == "" {
		reconciledCount = countPGReconciledChunks(chunks)
	}
	traceCollection := s.cfg.QdrantCollection
	traceVector := s.cfg.QdrantVectorName
	traceBM25 := s.cfg.QdrantBM25BranchActive
	if isEmbeddingGemma2RepresentationID(resp.GetRepresentationUsed()) {
		traceCollection = s.cfg.EG2MRL512QdrantCollection + "->" + s.cfg.EG2QdrantCollection
		traceVector = "content:512->content:768"
		// Turbo8 EG2 collections have no BM25 vector. The lexical executor is
		// separate and remains a separate SearchRuntime lane.
		traceBM25 = false
	}
	json.NewEncoder(w).Encode(map[string]any{
		"chunks":                         codebaseHTTPChunksWithProjectionV1(chunks, body.ProjectionRevision, failureCode == "", filterStats.canonicalChunks),
		"receipt":                        codebaseHTTPReceipt(resp.GetReceipt()),
		"representation_used":            resp.GetRepresentationUsed(),
		"representation_fallback_reason": resp.GetRepresentationFallbackReason(),
		"representation_revision":        body.RepresentationRevision,
		"projection_revision":            body.ProjectionRevision,
		"verified_query_vector_sha256":   resp.GetVerifiedQueryVectorSha256(),
		"embedding_model_id":             embeddingModelID,
		"embedding_model_revision":       embeddingModelRevision,
		"request_id":                     body.RequestID,
		"task_id":                        body.TaskID,
		"total_ms":                       resp.GetTotalMs(),
		"query_stage_trace":              buildCodebaseStageTraceWithStats(traceCollection, traceVector, len(resp.GetChunks()), traceBM25, reconciledCount, &filterStats),
		"error_code":                     errorCode,
	})
}

// Preserve the qualified projection selector on each HTTP result. The protobuf
// chunk remains the receipt's canonical candidate payload.
func codebaseHTTPChunksWithProjectionV1(chunks []*pb.CodebaseChunk, projection string, qualified bool, bindings ...map[string]qdrantChunk) any {
	if !qualified || projection == "" {
		return chunks
	}
	type projectedChunk struct {
		*pb.CodebaseChunk
		ProjectionRevision      string `json:"projection_revision"`
		PhysicalChunkRowID      string `json:"physical_chunk_row_id,omitempty"`
		LineageBindingChecksum  string `json:"lineage_binding_checksum,omitempty"`
		LineageProducerRevision string `json:"lineage_producer_revision,omitempty"`
	}
	result := make([]projectedChunk, 0, len(chunks))
	for _, chunk := range chunks {
		row := projectedChunk{CodebaseChunk: chunk, ProjectionRevision: projection}
		if len(bindings) == 1 && chunk.GetCanonicalLineageStatus() == "QUALIFIED" {
			lineage := bindings[0][chunk.GetCandidateId()]
			row.PhysicalChunkRowID = lineage.CanonicalRowID
			row.LineageBindingChecksum = lineage.LineageBindingChecksum
			row.LineageProducerRevision = lineage.LineageProducerRevision
		}
		result = append(result, row)
	}
	return result
}

// httpSearchBM25 retains the historical route name while exposing the
// PostgreSQL native FTS lane separately from dense Qdrant retrieval. Fusion
// remains in the TypeScript retrieval runtime. This is PostgreSQL cover-density
// ranking, not BM25; true_bm25 stays false until a term-statistics/IDF
// implementation is proven.
func validFTSSourceScope(refs []string, revisions map[string]string) bool {
	if len(refs) == 0 || len(refs) > 768 || len(revisions) != len(refs) {
		return false
	}
	seen := make(map[string]bool, len(refs))
	for _, ref := range refs {
		if strings.TrimSpace(ref) == "" || strings.TrimSpace(ref) != ref || seen[ref] || !isSHA256Revision(revisions[ref]) {
			return false
		}
		seen[ref] = true
	}
	return true
}

// Select only fixed, reviewed SQL fragments for the optional ParadeDB scorer.
func qualifiedLexicalSQLV1(statement, scorer string) string {
	if scorer != "PARADEDB_BM25" {
		return statement
	}
	statement = strings.Replace(statement, "ts_rank_cd(c.search_vector, websearch_to_tsquery('english', $1), 32)::float4", "bm.score", 1)
	statement = strings.Replace(statement, "FROM codebase_chunk_index c", "FROM bm JOIN codebase_chunk_index c ON c.id = bm.id", 1)
	statement = strings.Replace(statement, "c.search_vector @@ websearch_to_tsquery('english', $1)", "TRUE", 1)
	return `WITH bm AS MATERIALIZED (SELECT id, paradedb.score(id)::float4 AS score FROM codebase_chunk_index WHERE content @@@ $1 AND source_ref = ANY($5::text[])) ` + statement
}

func lexicalCapabilityIDV1(scorer string) string {
	if scorer == "PARADEDB_BM25" {
		return "go-retrieval:postgres-bm25:v1"
	}
	return "go-retrieval:postgres-fts:v1"
}

func lexicalCapabilityOperationV1(scorer string) string {
	if scorer == "PARADEDB_BM25" {
		return "BM25_SEARCH"
	}
	return "POSTGRES_FTS_SEARCH"
}

// The full-repo writer hashes source_ref:ordinal:content. The digest is
// namespaced and must never be treated as the SHA-256 of raw chunk bytes.
func verifyFullRepoChunkHashV1(sourceRef, chunkID, content, stored, scope, algorithm string, version int) (string, bool) {
	prefix := "fullrepo:" + sourceRef + ":"
	if sourceRef == "" || !strings.HasPrefix(chunkID, prefix) || scope != "chunk" || algorithm != "sha256" || version != 1 {
		return "", false
	}
	ordinal := strings.TrimPrefix(chunkID, prefix)
	n, err := strconv.ParseUint(ordinal, 10, 32)
	if err != nil || strconv.FormatUint(n, 10) != ordinal {
		return "", false
	}
	digest := fmt.Sprintf("%x", sha256.Sum256([]byte(sourceRef+":"+ordinal+":"+content)))
	if strings.TrimPrefix(stored, "sha256:") != digest {
		return "", false
	}
	return "sha256:" + digest, true
}

func (s *retrievalServer) httpSearchBM25(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	if r.Method != http.MethodPost {
		json.NewEncoder(w).Encode(map[string]any{"results": []any{}, "error": "POST only"})
		return
	}
	var body struct {
		Query               string            `json:"query"`
		Limit               int               `json:"limit"`
		QualifiedOnly       bool              `json:"qualified_only"`
		WorkspaceRevision   string            `json:"workspace_revision"`
		AllowedSourceRefs   []string          `json:"allowed_source_refs"`
		SourceRevisionByRef map[string]string `json:"source_revision_by_ref"`
		Scorer              string            `json:"scorer"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 1<<20)).Decode(&body); err != nil || strings.TrimSpace(body.Query) == "" {
		json.NewEncoder(w).Encode(map[string]any{"results": []any{}, "error": "query is required"})
		return
	}
	if body.Limit <= 0 || body.Limit > 100 {
		body.Limit = 20
	}
	if body.QualifiedOnly && !isSHA256Revision(body.WorkspaceRevision) {
		w.WriteHeader(http.StatusBadRequest)
		_ = json.NewEncoder(w).Encode(map[string]any{"results": []any{}, "error": "QUALIFIED_WORKSPACE_REVISION_REQUIRED"})
		return
	}
	if body.QualifiedOnly && !validFTSSourceScope(body.AllowedSourceRefs, body.SourceRevisionByRef) {
		w.WriteHeader(http.StatusBadRequest)
		_ = json.NewEncoder(w).Encode(map[string]any{"results": []any{}, "error": "QUALIFIED_SOURCE_SCOPE_REQUIRED"})
		return
	}
	if body.Scorer != "" && body.Scorer != "PG_TS_RANK_CD" && (body.Scorer != "PARADEDB_BM25" || !body.QualifiedOnly) {
		w.WriteHeader(http.StatusBadRequest)
		_ = json.NewEncoder(w).Encode(map[string]any{"results": []any{}, "error": "LEXICAL_SCORER_UNSUPPORTED"})
		return
	}
	started := time.Now()
	sourceRevisions, _ := json.Marshal(body.SourceRevisionByRef)
	queryChecksum := fmt.Sprintf("sha256:%x", sha256.Sum256([]byte(strings.TrimSpace(body.Query))))
	statement := `
		SELECT c.id::text AS id,
		       COALESCE(CASE WHEN lineage.proven_lineage_count = 1 AND lineage.bound_lineage_count = 1 THEN lineage.source_ref END, '') AS source_ref,
		       c.relative_path AS file_path,
		       COALESCE(c.summary, '') AS summary,
		       COALESCE(c.content_hash, '') AS content_hash,
		       COALESCE(c.content, '') AS chunk_content, COALESCE(c.content_hash_scope, '') AS content_hash_scope, COALESCE(c.content_hash_algorithm, '') AS content_hash_algorithm, COALESCE(c.content_hash_version, 0) AS content_hash_version,
		       COALESCE(CASE WHEN lineage.proven_lineage_count = 1 AND lineage.bound_lineage_count = 1 THEN lineage.workspace_revision END, '') AS workspace_revision,
		       COALESCE(CASE WHEN lineage.proven_lineage_count = 1 AND lineage.bound_lineage_count = 1 THEN lineage.source_revision END, '') AS source_revision,
		       COALESCE(c.representation_revision, '') AS representation_revision,
		       COALESCE(c.lineage_binding_checksum, '') AS lineage_binding_checksum,
		       COALESCE(CASE WHEN lineage.proven_lineage_count = 1 AND lineage.bound_lineage_count = 1 THEN lineage.lineage_producer_revision END, '') AS lineage_producer_revision,
		       COALESCE(CASE WHEN lineage.proven_lineage_count = 1 AND lineage.bound_lineage_count = 1 THEN lineage.packet_key END, '') AS packet_key,
		       COALESCE(CASE WHEN lineage.proven_lineage_count = 1 AND lineage.bound_lineage_count = 1 THEN lineage.canonical_chunk_id END, '') AS canonical_chunk_id,
		       COALESCE(lineage.proven_lineage_count, 0)::int AS proven_lineage_count,
		       COALESCE(lineage.bound_lineage_count, 0)::int AS bound_lineage_count,
		       CASE WHEN lineage.proven_lineage_count = 1 AND lineage.bound_lineage_count = 1 THEN COALESCE(lineage.evidence_refs, '{}'::text[]) ELSE '{}'::text[] END AS evidence_refs,
		       ts_rank_cd(c.search_vector, websearch_to_tsquery('english', $1), 32)::float4 AS score,
		       ts_headline('english', COALESCE(c.content, ''), websearch_to_tsquery('english', $1),
		         'MaxFragments=2,MaxWords=30,MinWords=10') AS snippet
		FROM codebase_chunk_index c
		LEFT JOIN LATERAL (
		  SELECT
		    count(DISTINCT l.id) FILTER (WHERE l.revision_status = 'PROVEN')::int AS proven_lineage_count,
		    count(DISTINCT l.id) FILTER (WHERE l.revision_status = 'PROVEN' AND b.canonical_source_ref IS NOT NULL)::int AS bound_lineage_count,
		    (array_agg(l.packet_key ORDER BY l.packet_key) FILTER (WHERE l.revision_status = 'PROVEN' AND b.canonical_source_ref IS NOT NULL))[1] AS packet_key,
		    (array_agg(l.canonical_chunk_id ORDER BY l.packet_key) FILTER (WHERE l.revision_status = 'PROVEN' AND b.canonical_source_ref IS NOT NULL))[1] AS canonical_chunk_id,
		    (array_agg(b.canonical_source_ref ORDER BY l.packet_key) FILTER (WHERE l.revision_status = 'PROVEN' AND b.canonical_source_ref IS NOT NULL))[1] AS source_ref,
		    (array_agg(l.source_revision ORDER BY l.packet_key) FILTER (WHERE l.revision_status = 'PROVEN' AND b.canonical_source_ref IS NOT NULL))[1] AS source_revision,
		    (array_agg(b.workspace_revision ORDER BY l.packet_key) FILTER (WHERE l.revision_status = 'PROVEN' AND b.canonical_source_ref IS NOT NULL))[1] AS workspace_revision,
		    (array_agg(l.lineage_producer_revision ORDER BY l.packet_key) FILTER (WHERE l.revision_status = 'PROVEN' AND b.canonical_source_ref IS NOT NULL))[1] AS lineage_producer_revision,
		    (SELECT l2.evidence_refs FROM public.atlas_packet_chunk_lineage l2
		       LEFT JOIN public.atlas_workspace_source_bindings b2
		         ON b2.repo_id = 'deeds-web-app'
		        AND b2.canonical_source_ref = l2.source_ref
		        AND b2.source_revision = l2.source_revision
		         AND b2.workspace_revision = CASE WHEN $3::boolean THEN $4::text ELSE c.workspace_revision END
		      WHERE l2.chunk_row_id = c.id
		        AND l2.revision_status = 'PROVEN'
		        AND b2.canonical_source_ref IS NOT NULL
		      ORDER BY l2.packet_key
		      LIMIT 1) AS evidence_refs
		  FROM public.atlas_packet_chunk_lineage l
		  LEFT JOIN public.atlas_workspace_source_bindings b
		    ON b.repo_id = 'deeds-web-app'
		   AND b.canonical_source_ref = l.source_ref
		   AND b.source_revision = l.source_revision
		   AND b.workspace_revision = CASE WHEN $3::boolean THEN $4::text ELSE c.workspace_revision END
		  WHERE l.chunk_row_id = c.id
		    AND l.revision_status = 'PROVEN'
		) lineage ON TRUE
		WHERE c.search_vector @@ websearch_to_tsquery('english', $1)
		  -- Retired obsidian-vault mirrors and legacy duplicate rows (no revision, no lines, same file under sveltekit-frontend/) are not served.
		  AND c.relative_path NOT LIKE 'sveltekit-frontend/docs/obsidian-vault/%'
		  AND c.relative_path NOT LIKE 'docs/obsidian-vault/%'
		  AND NOT (c.source_revision IS NULL AND c.line_start IS NULL AND EXISTS (
		    SELECT 1 FROM codebase_chunk_index legacy_twin
		    WHERE legacy_twin.relative_path = 'sveltekit-frontend/' || c.relative_path))
		  AND (NOT $3::boolean OR (
		    c.source_ref = ANY($5::text[])
		    AND c.source_revision = ($6::jsonb ->> c.source_ref)
		    AND lineage.proven_lineage_count = 1 AND lineage.bound_lineage_count = 1
		    AND lineage.packet_key <> '' AND lineage.canonical_chunk_id <> ''
		    AND lineage.source_ref = c.source_ref AND lineage.source_revision = c.source_revision
		    AND lineage.workspace_revision = $4
		    AND lineage.canonical_chunk_id = c.chunk_id
		    AND EXISTS (SELECT 1 FROM public.atlas_packets p
		      WHERE p.packet_key = lineage.packet_key AND p.source_ref = lineage.source_ref
		        AND p.source_revision = lineage.source_revision AND p.workspace_revision_key = c.workspace_revision
		        AND p.lineage_binding_checksum = c.lineage_binding_checksum
		        AND EXISTS (SELECT 1 FROM public.atlas_packet_chunk_lineage lq
		          WHERE lq.chunk_row_id = c.id AND lq.packet_key = p.packet_key
		            AND lq.canonical_chunk_id = c.chunk_id AND lq.source_ref = p.source_ref
		            AND lq.source_revision = p.source_revision AND lq.revision_status = 'PROVEN'
		            AND lq.membership_status IN ('EXACT_SINGLE_MEMBER', 'EXACT_MULTI_MEMBER')
		            AND coalesce(lq.lineage_producer_revision, '') <> ''))
		    AND c.content_hash ~ '^(sha256:)?[0-9a-f]{64}$'
		    AND c.content_hash_scope = 'chunk' AND c.content_hash_algorithm = 'sha256' AND c.content_hash_version = 1
		    AND lineage.source_revision ~ '^sha256:[0-9a-f]{64}$'
		    AND lineage.workspace_revision ~ '^sha256:[0-9a-f]{64}$'
		  ))
		ORDER BY score DESC, c.indexed_at DESC NULLS LAST, c.id ASC
		LIMIT $2`
	statement = qualifiedLexicalSQLV1(statement, body.Scorer)
	scoreType, scorerRevision, lane := "PG_TS_RANK_CD", "postgres-18-ts-rank-cd-v1", "postgres_fts"
	if body.Scorer == "PARADEDB_BM25" {
		scoreType, scorerRevision, lane = "PARADEDB_BM25", "pg-search-bm25-v1", "postgres_bm25"
	}
	rows, err := s.pool.Query(r.Context(), statement, body.Query, body.Limit, body.QualifiedOnly, body.WorkspaceRevision, body.AllowedSourceRefs, string(sourceRevisions))
	if err != nil {
		w.WriteHeader(http.StatusServiceUnavailable)
		_ = json.NewEncoder(w).Encode(map[string]any{"results": []any{}, "error": "POSTGRES_LEXICAL_UNAVAILABLE"})
		return
	}
	defer rows.Close()
	results := make([]map[string]any, 0, body.Limit)
	for rows.Next() {
		var id, sourceRef, filePath, summary, contentHash, workspaceRevision, sourceRevision, representationRevision, lineageBindingChecksum, lineageProducerRevision, packetKey, canonicalChunkID, snippet string
		var provenLineageCount, boundLineageCount int
		var chunkContent, hashScope, hashAlgorithm string
		var hashVersion int
		var evidenceRefs []string
		var score float32
		if err := rows.Scan(&id, &sourceRef, &filePath, &summary, &contentHash, &chunkContent, &hashScope, &hashAlgorithm, &hashVersion, &workspaceRevision, &sourceRevision, &representationRevision, &lineageBindingChecksum, &lineageProducerRevision, &packetKey, &canonicalChunkID, &provenLineageCount, &boundLineageCount, &evidenceRefs, &score, &snippet); err != nil {
			w.WriteHeader(http.StatusServiceUnavailable)
			_ = json.NewEncoder(w).Encode(map[string]any{"results": []any{}, "error": "LEXICAL_ROW_READ_FAILED"})
			return
		}
		hashRecipe := ""
		if body.QualifiedOnly {
			verifiedHash, ok := verifyFullRepoChunkHashV1(sourceRef, canonicalChunkID, chunkContent, contentHash, hashScope, hashAlgorithm, hashVersion)
			if !ok {
				continue
			}
			contentHash = verifiedHash
			hashRecipe = "fullrepo-source-ordinal-content-sha256-v1"
		}
		identityStatus, identityReason := ftsIdentityStatus(id, canonicalChunkID, packetKey, sourceRef, contentHash, workspaceRevision, sourceRevision, provenLineageCount, boundLineageCount)
		results = append(results, map[string]any{
			"id": id, "source_ref": sourceRef, "file_path": filePath, "summary": summary, "snippet": snippet,
			"content_hash": contentHash, "workspace_revision": workspaceRevision, "source_revision": sourceRevision,
			"content_hash_recipe":     hashRecipe,
			"representation_revision": representationRevision, "lineage_binding_checksum": lineageBindingChecksum,
			"lineage_producer_revision": lineageProducerRevision, "packet_key": packetKey, "canonical_chunk_id": canonicalChunkID,
			"evidence_refs": evidenceRefs, "proven_lineage_count": provenLineageCount, "bound_lineage_count": boundLineageCount,
			"identity_status": identityStatus,
			"identity_reason": identityReason, "score": score, "score_type": scoreType,
			"scorer_revision": scorerRevision, "text_search_config": "english", "rank": len(results) + 1,
		})
	}
	if err := rows.Err(); err != nil {
		w.WriteHeader(http.StatusServiceUnavailable)
		_ = json.NewEncoder(w).Encode(map[string]any{"results": []any{}, "error": "LEXICAL_RESULT_READ_FAILED"})
		return
	}
	for _, result := range results {
		result["candidate_count"] = len(results)
	}
	identityPassCount := 0
	for _, result := range results {
		if result["identity_status"] == "PASS" {
			identityPassCount++
		}
	}
	identityStatus := "REVIEW_REQUIRED"
	identityReason := "ATLAS_FTS_REVISION_INCOMPLETE"
	if len(results) > 0 && identityPassCount == len(results) {
		identityStatus = "PASS"
		identityReason = ""
	}
	json.NewEncoder(w).Encode(map[string]any{
		"results":                      results,
		"lane":                         lane,
		"legacy_lane":                  "bm25",
		"query_checksum":               queryChecksum,
		"candidate_count":              len(results),
		"score_type":                   scoreType,
		"scorer_revision":              scorerRevision,
		"text_search_config":           "english",
		"identity_status":              identityStatus,
		"identity_reason":              identityReason,
		"identity_pass_count":          identityPassCount,
		"read_only":                    true,
		"qualified_only":               body.QualifiedOnly,
		"qualified_workspace_revision": body.WorkspaceRevision,
		"total_ms":                     time.Since(started).Milliseconds(),
		"capability": map[string]any{
			"schema":             "atlas.indexed-rpc-capability.v1",
			"capabilityId":       lexicalCapabilityIDV1(body.Scorer),
			"operation":          lexicalCapabilityOperationV1(body.Scorer),
			"executor":           "GO_RETRIEVAL",
			"proofState":         "PROVEN",
			"trueBm25":           body.Scorer == "PARADEDB_BM25",
			"scoreType":          scoreType,
			"identityStatus":     identityStatus,
			"canonicalAuthority": false,
		},
	})
}

// ftsIdentityStatus reports whether a PostgreSQL FTS result carries the
// minimum revision-qualified envelope required by downstream normalization.
// It deliberately does not infer packet_key, source_revision, or workspace
// revision from path text or projection metadata.
func ftsIdentityStatus(id, canonicalChunkID, packetKey, sourceRef, contentHash, workspaceRevision, sourceRevision string, provenLineageCount, boundLineageCount int) (string, string) {
	if provenLineageCount != 1 {
		return "REVIEW_REQUIRED", "PROVEN_LINEAGE_MISSING_OR_AMBIGUOUS"
	}
	if boundLineageCount != 1 {
		return "REVIEW_REQUIRED", "SOURCE_BINDING_MISSING_OR_AMBIGUOUS"
	}
	if id != "" && canonicalChunkID != "" && packetKey != "" && sourceRef != "" && isSHA256Revision(contentHash) && isSHA256Revision(workspaceRevision) && isSHA256Revision(sourceRevision) {
		return "PASS", ""
	}
	return "REVIEW_REQUIRED", "ATLAS_FTS_REVISION_INCOMPLETE"
}

func (s *retrievalServer) httpStats(w http.ResponseWriter, r *http.Request) {
	total := atomic.LoadInt64(&s.totalRequests)
	hits := atomic.LoadInt64(&s.cacheHits)
	hitRate := float64(0)
	if total > 0 {
		hitRate = float64(hits) / float64(total)
	}
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]any{
		"evidenceSearches": atomic.LoadInt64(&s.evidenceSearches),
		"codebaseSearches": atomic.LoadInt64(&s.codebaseSearches),
		"cacheHits":        hits,
		"totalRequests":    total,
		"cacheHitRate":     hitRate,
		"gpuEmbedEnabled":  false,
	})
}

// ── Startup / Shutdown ─────────────────────────────────────────────────────

func main() {
	cfg := loadConfig()
	slog.SetDefault(slog.New(slog.NewJSONHandler(os.Stdout, &slog.HandlerOptions{Level: slog.LevelInfo})))

	// PostgreSQL
	pool, err := pgxpool.New(context.Background(), cfg.DatabaseURL)
	if err != nil {
		log.Fatalf("[retrieval] pgxpool: %v", err)
	}
	defer pool.Close()
	pgConnected := false
	if err := pool.Ping(context.Background()); err != nil {
		slog.Warn("[retrieval] pgvector degraded", "err", err)
	} else {
		slog.Info("[retrieval] pgvector OK")
		pgConnected = true
	}

	// Redis
	rOpts, err := redis.ParseURL(cfg.RedisURL)
	if err != nil {
		log.Fatalf("[retrieval] redis URL: %v", err)
	}
	rOpts.MaintNotificationsConfig = &maintnotifications.Config{Mode: maintnotifications.ModeDisabled}
	rOpts.ContextTimeoutEnabled = true
	rdb := redis.NewClient(rOpts)
	defer rdb.Close()
	redisConnected := false
	if err := rdb.Ping(context.Background()).Err(); err != nil {
		slog.Warn("[retrieval] Redis degraded", "err", err)
	} else {
		slog.Info("[retrieval] Redis OK")
		redisConnected = true
	}

	// Qdrant gRPC
	var qdrant *qdrantclient.Client
	qdrantConnected := false
	qdrantHost := resolveQdrantGrpcHost(cfg.QdrantHost)
	if qc, err := qdrantclient.NewClient(&qdrantclient.Config{
		Host: qdrantHost,
		Port: cfg.QdrantPort,
	}); err == nil {
		verifyCtx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		_, listErr := qc.ListCollections(verifyCtx)
		cancel()
		if listErr == nil {
			qdrant = qc
			qdrantConnected = true
			slog.Info("[retrieval] Qdrant gRPC OK", "host", qdrantHost, "port", cfg.QdrantPort)
		} else {
			slog.Warn("[retrieval] Qdrant gRPC degraded (verification failed)", "err", listErr)
			qdrant = qc
		}
	} else {
		slog.Warn("[retrieval] Qdrant gRPC degraded (REST fallback)", "err", err)
	}

	httpClient := &http.Client{
		Timeout: 30 * time.Second,
		Transport: &http.Transport{
			MaxIdleConns:        50,
			MaxIdleConnsPerHost: 10,
			IdleConnTimeout:     90 * time.Second,
		},
	}

	srv := &retrievalServer{
		cfg: cfg, pool: pool, rdb: rdb, qdrant: qdrant, httpClient: httpClient,
	}

	// gRPC server
	lis, err := net.Listen("tcp", net.JoinHostPort(cfg.GRPCBindHost, cfg.GRPCPort))
	if err != nil {
		log.Fatalf("[retrieval] gRPC listen: %v", err)
	}
	var unixListener net.Listener
	var unixEndpoint grpcUnixEndpointConfig
	if socketPath := os.Getenv("GRPC_UDS_PATH"); socketPath != "" {
		epoch, parseErr := strconv.ParseUint(os.Getenv("GRPC_UDS_EPOCH"), 10, 64)
		unixEndpoint = grpcUnixEndpointConfig{SocketPath: socketPath, LeasePath: os.Getenv("GRPC_UDS_LEASE_PATH"),
			WorkerID: os.Getenv("GRPC_UDS_WORKER_ID"), Epoch: epoch}
		if parseErr != nil || verifyGRPCUnixEndpointLease(unixEndpoint.LeasePath, socketPath, unixEndpoint.WorkerID, epoch, time.Now().UTC()) != nil {
			log.Fatalf("[retrieval] gRPC UDS lease invalid")
		}
		unixListener, err = listenQualifiedUnixGRPC(socketPath)
		if err != nil {
			log.Fatalf("[retrieval] gRPC UDS listen: %v", err)
		}
	}
	grpcSrv := grpc.NewServer(
		grpc.ChainUnaryInterceptor(serviceGRPCUnaryAuthInterceptor(cfg.ServiceAuthToken), unixEndpoint.unary),
		grpc.ChainStreamInterceptor(serviceGRPCStreamAuthInterceptor(cfg.ServiceAuthToken), unixEndpoint.stream),
		grpc.KeepaliveParams(keepalive.ServerParameters{
			MaxConnectionIdle:     5 * time.Minute,
			MaxConnectionAge:      10 * time.Minute,
			MaxConnectionAgeGrace: 30 * time.Second,
			Time:                  10 * time.Second,
			Timeout:               5 * time.Second,
		}),
		grpc.MaxRecvMsgSize(10*1024*1024),
		grpc.MaxSendMsgSize(10*1024*1024),
	)
	pb.RegisterRetrievalServiceServer(grpcSrv, srv)
	reflection.Register(grpcSrv)

	// HTTP server
	mux := http.NewServeMux()
	mux.HandleFunc("/health", srv.httpHealth)
	mux.HandleFunc("/search/evidence", srv.httpSearchEvidence)
	mux.HandleFunc("/search/research", srv.httpSearchResearch)
	mux.HandleFunc("/search/codebase", srv.httpSearchCodebase)
	mux.HandleFunc("/search/bm25", srv.httpSearchBM25)
	mux.HandleFunc("/stats", srv.httpStats)

	httpSrv := &http.Server{
		Addr:         ":" + cfg.HTTPPort,
		Handler:      serviceHTTPAuthMiddleware(cfg.ServiceAuthToken, mux),
		ReadTimeout:  15 * time.Second,
		WriteTimeout: 30 * time.Second,
	}

	startupStatus := "READY_DEGRADED"
	embeddingConnected := false
	embeddingCtx, cancelEmbedding := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancelEmbedding()
	if req, err := http.NewRequestWithContext(embeddingCtx, http.MethodGet, cfg.EmbeddingBaseURL+"/ready", nil); err == nil {
		if resp, err := httpClient.Do(req); err == nil {
			func() {
				defer resp.Body.Close()
				if resp.StatusCode != http.StatusOK {
					return
				}
				var stats struct {
					Ready              bool `json:"ready"`
					EmbeddingDimension int  `json:"embedding_dimension"`
				}
				if err := json.NewDecoder(resp.Body).Decode(&stats); err != nil {
					return
				}
				embeddingConnected = stats.Ready && stats.EmbeddingDimension == cfg.EmbeddingDimension
			}()
		}
	}

	if pgConnected && redisConnected && qdrantConnected && embeddingConnected {
		startupStatus = "READY_FULL"
	} else if !pgConnected {
		startupStatus = "NOT_READY"
	}

	slog.Info("[retrieval] startup",
		"status", startupStatus,
		"pgvector", pgConnected,
		"redis", redisConnected,
		"qdrant", qdrantConnected,
		"embedding", embeddingConnected,
		"grpc", cfg.GRPCPort,
		"http", cfg.HTTPPort,
		"direct_ollama_embedding_fallback", false,
		"cache_ttl", cfg.CacheTTL,
	)

	go func() {
		if err := grpcSrv.Serve(lis); err != nil {
			slog.Error("[retrieval] gRPC", "err", err)
		}
	}()
	if unixListener != nil {
		go func() {
			if err := grpcSrv.Serve(unixListener); err != nil {
				slog.Error("[retrieval] gRPC UDS", "err", err)
			}
		}()
	}
	go func() {
		if err := httpSrv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			slog.Error("[retrieval] HTTP", "err", err)
		}
	}()

	quit := make(chan os.Signal, 1)
	signal.Notify(quit, syscall.SIGINT, syscall.SIGTERM)
	<-quit

	slog.Info("[retrieval] shutdown...")
	grpcSrv.GracefulStop()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	httpSrv.Shutdown(ctx)
	slog.Info("[retrieval] done")
}

// ── Qdrant payload helpers (typed Value map) ───────────────────────────────

func qdrantStr(m map[string]*qdrantclient.Value, key string) string {
	v, ok := m[key]
	if !ok || v == nil {
		return ""
	}
	if sv, ok := v.GetKind().(*qdrantclient.Value_StringValue); ok {
		return sv.StringValue
	}
	if iv, ok := v.GetKind().(*qdrantclient.Value_IntegerValue); ok {
		return strconv.FormatInt(iv.IntegerValue, 10)
	}
	return ""
}

func qdrantFirstStr(m map[string]*qdrantclient.Value, keys ...string) string {
	for _, key := range keys {
		if value := qdrantStr(m, key); value != "" {
			return value
		}
	}
	return ""
}

func qdrantInt32(m map[string]*qdrantclient.Value, key string) int32 {
	v, ok := m[key]
	if !ok || v == nil {
		return 0
	}
	if iv, ok := v.GetKind().(*qdrantclient.Value_IntegerValue); ok {
		return int32(iv.IntegerValue)
	}
	if dv, ok := v.GetKind().(*qdrantclient.Value_DoubleValue); ok {
		return int32(dv.DoubleValue)
	}
	return 0
}

func qdrantInt32Ptr(m map[string]*qdrantclient.Value, key string) *int32 {
	v, ok := m[key]
	if !ok || v == nil {
		return nil
	}
	value := qdrantInt32(m, key)
	return &value
}

func qdrantInt64(m map[string]*qdrantclient.Value, key string) int64 {
	v, ok := m[key]
	if !ok || v == nil {
		return 0
	}
	if iv, ok := v.GetKind().(*qdrantclient.Value_IntegerValue); ok {
		return iv.IntegerValue
	}
	if dv, ok := v.GetKind().(*qdrantclient.Value_DoubleValue); ok {
		return int64(dv.DoubleValue)
	}
	return 0
}

func qdrantFirstInt64Ptr(m map[string]*qdrantclient.Value, keys ...string) *int64 {
	for _, key := range keys {
		if _, ok := m[key]; ok {
			value := qdrantInt64(m, key)
			return &value
		}
	}
	return nil
}

func qdrantStrSlice(m map[string]*qdrantclient.Value, key string) []string {
	v, ok := m[key]
	if !ok || v == nil {
		return nil
	}
	lv, ok := v.GetKind().(*qdrantclient.Value_ListValue)
	if !ok || lv.ListValue == nil {
		return nil
	}
	result := make([]string, 0, len(lv.ListValue.Values))
	for _, item := range lv.ListValue.Values {
		if sv, ok := item.GetKind().(*qdrantclient.Value_StringValue); ok && sv.StringValue != "" {
			result = append(result, sv.StringValue)
		}
	}
	return result
}

// ── any (REST fallback) payload helpers ───────────────────────────────────

func anyStr(v any) string {
	if v == nil {
		return ""
	}
	if s, ok := v.(string); ok {
		return s
	}
	return fmt.Sprintf("%v", v)
}

func firstAny(m map[string]any, keys ...string) any {
	for _, key := range keys {
		if value, ok := m[key]; ok && value != nil {
			return value
		}
	}
	return nil
}

func firstAnyStr(m map[string]any, keys ...string) string {
	return anyStr(firstAny(m, keys...))
}

func anyStrSlice(v any) []string {
	if v == nil {
		return nil
	}
	if sl, ok := v.([]any); ok {
		result := make([]string, 0, len(sl))
		for _, item := range sl {
			if s, ok := item.(string); ok {
				result = append(result, s)
			}
		}
		return result
	}
	return nil
}

func anyInt32(v any) int32 {
	if v == nil {
		return 0
	}
	switch value := v.(type) {
	case float64:
		return int32(value)
	case float32:
		return int32(value)
	case int:
		return int32(value)
	case int32:
		return value
	case int64:
		return int32(value)
	default:
		return 0
	}
}

func anyInt32Ptr(v any) *int32 {
	if v == nil {
		return nil
	}
	value := anyInt32(v)
	return &value
}

func anyInt64(v any) int64 {
	if v == nil {
		return 0
	}
	switch value := v.(type) {
	case float64:
		return int64(value)
	case float32:
		return int64(value)
	case int:
		return int64(value)
	case int32:
		return int64(value)
	case int64:
		return value
	default:
		return 0
	}
}

func anyInt64Ptr(v any) *int64 {
	if v == nil {
		return nil
	}
	value := anyInt64(v)
	return &value
}

func truncate(s string, max int) string {
	if len(s) <= max {
		return s
	}
	return s[:max]
}
