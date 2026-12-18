package main

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"hash/fnv"
	"math"
	"sort"
	"strings"
	"unicode"

	"github.com/jackc/pgx/v5/pgtype"
	qdrantclient "github.com/qdrant/go-client/qdrant"
)

const DefaultEG2MRLCollection = "atlas_codebase_eg2_mrl_v1"
const DefaultEG2MRL512Turbo8Collection = "codebase_chunks_eg2_mrl512_turbo8"
const DefaultEG2Semantic768Turbo8Collection = "codebase_chunks_eg2_768_turbo8"
const eg2MRLProjectionSchema = "eg2-mrl-v1"
const eg2MRLModelID = "google/embeddinggemma-2"
const eg2SparseTokenizerRevision = "unicode-word-lower-fnv1a32-tf-v1"
const eg2MRL512RepresentationID = "semantic_768_eg2_trt_rtx_v1_mrl512"
const eg2Semantic768RepresentationID = "semantic_768_eg2_trt_rtx_v1"

type EG2Turbo8QueryParams struct {
	MRL512CollectionName     string
	Semantic768Collection    string
	Query768                 []float32
	ProjectionRevision       string
	RepresentationVersion    string
	MRLRepresentationVersion string
	WorkspaceID              string
	WorkspaceRevision        string
	ExtraFilters             []*qdrantclient.Condition
	PrefilterLimit           uint64
	FinalLimit               uint64
}

// BuildEG2Turbo8PrefilterQuery requests the qualified 512D MRL representation.
// The 512D rows only nominate point IDs; they do not contribute a second score.
func BuildEG2Turbo8PrefilterQuery(params EG2Turbo8QueryParams) (*qdrantclient.QueryPoints, error) {
	if params.ProjectionRevision != "" && !isSHA256Revision(params.ProjectionRevision) {
		return nil, fmt.Errorf("EG2_TURBO8_PROJECTION_REVISION_INVALID")
	}
	query512, err := MRLPrefix(params.Query768, 512)
	if err != nil {
		return nil, fmt.Errorf("eg2 MRL512 prefix: %w", err)
	}
	collection := strings.TrimSpace(params.MRL512CollectionName)
	if collection == "" {
		collection = DefaultEG2MRL512Turbo8Collection
	}
	limit := params.PrefilterLimit
	if limit == 0 {
		limit = 200
	}
	if limit > 200 {
		return nil, fmt.Errorf("EG2_TURBO8_PREFILTER_LIMIT_EXCEEDED")
	}
	filter := &qdrantclient.Filter{Must: []*qdrantclient.Condition{
		qdrantclient.NewMatch("representation_id", eg2MRL512RepresentationID),
	}}
	if strings.TrimSpace(params.WorkspaceID) != "" {
		filter.Must = append(filter.Must, qdrantclient.NewMatch("workspace_id", params.WorkspaceID))
	}
	if strings.TrimSpace(params.WorkspaceRevision) != "" {
		filter.Must = append(filter.Must, qdrantclient.NewMatch("workspace_revision", params.WorkspaceRevision))
	}
	if params.ProjectionRevision != "" {
		filter.Must = append(filter.Must, qdrantclient.NewMatch("projection_revision", params.ProjectionRevision))
	}
	if params.MRLRepresentationVersion != "" {
		if !isSHA256Revision(params.MRLRepresentationVersion) {
			return nil, fmt.Errorf("EG2_TURBO8_REPRESENTATION_VERSION_INVALID")
		}
		filter.Must = append(filter.Must, qdrantclient.NewMatch("representation_revision", params.MRLRepresentationVersion))
	}
	for _, condition := range params.ExtraFilters {
		if condition != nil {
			filter.Must = append(filter.Must, condition)
		}
	}
	vectorName := "content"
	return &qdrantclient.QueryPoints{
		CollectionName: collection,
		Query:          qdrantclient.NewQueryDense(query512),
		Using:          &vectorName,
		Filter:         filter,
		Limit:          qdrantclient.PtrOf(limit),
		WithPayload:    qdrantclient.NewWithPayload(true),
	}, nil
}

// BuildEG2Turbo8RescoreQuery rescans only the IDs returned by the MRL512
// collection against the full 768D EG2 representation in its separate
// Turbo8 collection. The Qdrant point ID is only a projection join key; the
// caller must cross-check payload identity and hydrate canonical lineage.
func BuildEG2Turbo8RescoreQuery(params EG2Turbo8QueryParams, prefiltered []*qdrantclient.ScoredPoint) (*qdrantclient.QueryPoints, error) {
	if params.ProjectionRevision != "" && !isSHA256Revision(params.ProjectionRevision) {
		return nil, fmt.Errorf("EG2_TURBO8_PROJECTION_REVISION_INVALID")
	}
	query768, err := MRLPrefix(params.Query768, 768)
	if err != nil {
		return nil, fmt.Errorf("eg2 semantic_768 query: %w", err)
	}
	if len(prefiltered) == 0 || len(prefiltered) > 200 {
		return nil, fmt.Errorf("EG2_TURBO8_PREFILTER_RESULT_COUNT_INVALID")
	}
	ids := make([]*qdrantclient.PointId, 0, len(prefiltered))
	seen := make(map[string]struct{}, len(prefiltered))
	for _, point := range prefiltered {
		if point == nil || point.GetId() == nil || point.GetId().GetUuid() == "" {
			return nil, fmt.Errorf("EG2_TURBO8_PREFILTER_POINT_ID_INVALID")
		}
		pointID := point.GetId().GetUuid()
		var parsed pgtype.UUID
		if err := parsed.Scan(pointID); err != nil || !parsed.Valid {
			return nil, fmt.Errorf("EG2_TURBO8_PREFILTER_POINT_ID_INVALID")
		}
		if _, exists := seen[pointID]; exists {
			return nil, fmt.Errorf("EG2_TURBO8_PREFILTER_DUPLICATE_POINT_ID")
		}
		seen[pointID] = struct{}{}
		ids = append(ids, qdrantclient.NewID(pointID))
	}
	collection := strings.TrimSpace(params.Semantic768Collection)
	if collection == "" {
		collection = DefaultEG2Semantic768Turbo8Collection
	}
	limit := params.FinalLimit
	if limit == 0 || limit > uint64(len(ids)) {
		limit = uint64(len(ids))
	}
	filter := &qdrantclient.Filter{Must: []*qdrantclient.Condition{
		qdrantclient.NewMatch("representation_id", eg2Semantic768RepresentationID),
		qdrantclient.NewHasID(ids...),
	}}
	if strings.TrimSpace(params.WorkspaceID) != "" {
		filter.Must = append(filter.Must, qdrantclient.NewMatch("workspace_id", params.WorkspaceID))
	}
	if strings.TrimSpace(params.WorkspaceRevision) != "" {
		filter.Must = append(filter.Must, qdrantclient.NewMatch("workspace_revision", params.WorkspaceRevision))
	}
	if params.ProjectionRevision != "" {
		filter.Must = append(filter.Must, qdrantclient.NewMatch("projection_revision", params.ProjectionRevision))
	}
	if params.RepresentationVersion != "" {
		if !isSHA256Revision(params.RepresentationVersion) {
			return nil, fmt.Errorf("EG2_TURBO8_REPRESENTATION_VERSION_INVALID")
		}
		filter.Must = append(filter.Must, qdrantclient.NewMatch("representation_revision", params.RepresentationVersion))
	}
	for _, condition := range params.ExtraFilters {
		if condition != nil {
			filter.Must = append(filter.Must, condition)
		}
	}
	vectorName := "content"
	return &qdrantclient.QueryPoints{
		CollectionName: collection,
		Query:          qdrantclient.NewQueryDense(query768),
		Using:          &vectorName,
		Filter:         filter,
		Limit:          qdrantclient.PtrOf(limit),
		WithPayload:    qdrantclient.NewWithPayload(true),
	}, nil
}

// ValidateEG2Turbo8Crosswalk requires the two projection stages to preserve the
// same point IDs and source/content identity. Canonical identity still comes
// from PostgreSQL hydration after this projection-level guard.
func ValidateEG2Turbo8Crosswalk(prefiltered, rescored []*qdrantclient.ScoredPoint, workspaceID, workspaceRevision string) error {
	return ValidateEG2Turbo8CrosswalkWithProjectionRevision(prefiltered, rescored, workspaceID, workspaceRevision, "")
}

func ValidateEG2Turbo8CrosswalkWithProjectionRevision(prefiltered, rescored []*qdrantclient.ScoredPoint, workspaceID, workspaceRevision, projectionRevision string) error {
	if projectionRevision != "" && !isSHA256Revision(projectionRevision) {
		return fmt.Errorf("EG2_TURBO8_PROJECTION_REVISION_INVALID")
	}
	if len(prefiltered) == 0 || len(prefiltered) > 200 || len(rescored) > len(prefiltered) {
		return fmt.Errorf("EG2_TURBO8_CROSSWALK_CARDINALITY_INVALID")
	}
	byID := make(map[string]*qdrantclient.ScoredPoint, len(prefiltered))
	for _, point := range prefiltered {
		if point == nil || point.GetId() == nil || point.GetId().GetUuid() == "" {
			return fmt.Errorf("EG2_TURBO8_PREFILTER_POINT_ID_INVALID")
		}
		id := point.GetId().GetUuid()
		if _, exists := byID[id]; exists {
			return fmt.Errorf("EG2_TURBO8_PREFILTER_DUPLICATE_POINT_ID")
		}
		byID[id] = point
	}
	seen := make(map[string]struct{}, len(rescored))
	for _, full := range rescored {
		if full == nil || full.GetId() == nil || full.GetId().GetUuid() == "" {
			return fmt.Errorf("EG2_TURBO8_RESCORE_POINT_ID_INVALID")
		}
		id := full.GetId().GetUuid()
		prior, ok := byID[id]
		if !ok {
			return fmt.Errorf("EG2_TURBO8_CROSSWALK_UNEXPECTED_POINT")
		}
		if _, exists := seen[id]; exists {
			return fmt.Errorf("EG2_TURBO8_RESCORE_DUPLICATE_POINT_ID")
		}
		seen[id] = struct{}{}
		// Turbo8 projection point IDs are canonical chunk row IDs. Never
		// substitute the independent legacy qdrant_id mapping.
		if qdrantPayloadString(prior, "pg_id") != id || qdrantPayloadString(full, "pg_id") != id {
			return fmt.Errorf("EG2_TURBO8_CANONICAL_ROW_ID_MISMATCH")
		}
		for _, key := range []string{"source_ref", "source_revision", "content_hash", "workspace_id", "workspace_revision", "model_revision", "input_sha256"} {
			if qdrantPayloadString(prior, key) != qdrantPayloadString(full, key) {
				return fmt.Errorf("EG2_TURBO8_CROSSWALK_PAYLOAD_MISMATCH:%s", key)
			}
		}
		if qdrantPayloadString(prior, "source_ref") == "" || !validEG2InputDigest(qdrantPayloadString(prior, "content_hash")) {
			return fmt.Errorf("EG2_TURBO8_CROSSWALK_IDENTITY_MISSING")
		}
		if projectionRevision != "" && (!isSHA256Revision(qdrantPayloadString(full, "source_revision")) ||
			strings.TrimSpace(qdrantPayloadString(full, "model_revision")) == "" ||
			!validEG2InputDigest(qdrantPayloadString(full, "input_sha256"))) {
			return fmt.Errorf("EG2_TURBO8_CROSSWALK_LINEAGE_MISSING")
		}
		if workspaceRevision != "" && qdrantPayloadString(full, "workspace_revision") != workspaceRevision {
			return fmt.Errorf("EG2_TURBO8_CROSSWALK_WORKSPACE_REVISION_MISMATCH")
		}
		if workspaceID != "" && qdrantPayloadString(full, "workspace_id") != workspaceID {
			return fmt.Errorf("EG2_TURBO8_CROSSWALK_WORKSPACE_ID_MISMATCH")
		}
		if projectionRevision != "" && (qdrantPayloadString(prior, "projection_revision") != projectionRevision ||
			qdrantPayloadString(full, "projection_revision") != projectionRevision) {
			return fmt.Errorf("EG2_TURBO8_CROSSWALK_PROJECTION_REVISION_MISMATCH")
		}
		if projectionRevision != "" {
			for _, point := range []*qdrantclient.ScoredPoint{prior, full} {
				if qdrantPayloadString(point, "projection_input_owner") != "public.codebase_chunk_eg2_embeddings.embedding_fp32" ||
					qdrantPayloadString(point, "projection_input_precision") != "FP32" {
					return fmt.Errorf("EG2_TURBO8_CROSSWALK_FP32_INPUT_UNQUALIFIED")
				}
			}
			if qdrantPayloadString(prior, "mrl_transform_revision") != "eg2-mrl-prefix-l2-f32-v1" ||
				qdrantPayloadString(prior, "mrl_parent_representation_id") != eg2Semantic768RepresentationID {
				return fmt.Errorf("EG2_TURBO8_CROSSWALK_MRL_TRANSFORM_MISMATCH")
			}
		}
		if qdrantPayloadString(prior, "representation_id") != eg2MRL512RepresentationID ||
			qdrantPayloadString(full, "representation_id") != eg2Semantic768RepresentationID {
			return fmt.Errorf("EG2_TURBO8_CROSSWALK_REPRESENTATION_MISMATCH")
		}
	}
	return nil
}

func validateEG2Turbo8RepresentationVersion(points []*qdrantclient.ScoredPoint, version string) error {
	if !isSHA256Revision(version) {
		return fmt.Errorf("EG2_TURBO8_REPRESENTATION_VERSION_REQUIRED")
	}
	for _, point := range points {
		if point == nil {
			return fmt.Errorf("EG2_TURBO8_REPRESENTATION_VERSION_MISMATCH")
		}
		value := point.GetPayload()["representation_revision"]
		if value == nil || value.GetStringValue() != version {
			return fmt.Errorf("EG2_TURBO8_REPRESENTATION_VERSION_MISMATCH")
		}
	}
	return nil
}

func qdrantPayloadString(point *qdrantclient.ScoredPoint, key string) string {
	if point == nil || point.GetPayload() == nil || point.GetPayload()[key] == nil {
		return ""
	}
	return point.GetPayload()[key].GetStringValue()
}

// MRLPrefix slices a 768D EmbeddingGemma 2 vector to {128, 256, 512, 768} and L2-normalizes it
// without mutating the input slice.
func MRLPrefix(v []float32, dim int) ([]float32, error) {
	if len(v) != 768 {
		return nil, fmt.Errorf("expected 768d embedding, got %d", len(v))
	}
	switch dim {
	case 128, 256, 512, 768:
	default:
		return nil, fmt.Errorf("unsupported MRL dimension: %d", dim)
	}
	for i, value := range v {
		x := float64(value)
		if math.IsNaN(x) || math.IsInf(x, 0) {
			return nil, fmt.Errorf("invalid non-finite embedding value at index %d", i)
		}
	}
	out := make([]float32, dim)
	var sum float64
	for i := 0; i < dim; i++ {
		x := float64(v[i])
		out[i] = v[i]
		sum += x * x
	}
	if sum == 0 {
		return nil, fmt.Errorf("zero-norm embedding")
	}
	norm := math.Sqrt(sum)
	for i := range out {
		out[i] = float32(float64(out[i]) / norm)
	}
	return out, nil
}

type EG2MRLQueryParams struct {
	CollectionName         string
	Query768               []float32
	SparseIndices          []uint32
	SparseValues           []float32
	WorkspaceID            string
	WorkspaceRevision      string
	RepresentationID       string
	RepresentationRevision string
	EmbeddingRevision      string
	ExtraFilters           []*qdrantclient.Condition
	Dense256Limit          uint64
	Rescore768Limit        uint64
	SparseLimit            uint64
	FinalLimit             uint64
}

// BuildEG2MRLRawQueries returns separate dense and optional lexical requests.
// SearchRuntime owns cross-lane fusion. The 256D prefetch only narrows the
// candidates rescored by the 768D vector, so it contributes no second vote.
func BuildEG2MRLRawQueries(params EG2MRLQueryParams, lexicalText string) (dense, lexical *qdrantclient.QueryPoints, err error) {
	if !params.hasProjectionScope() {
		return nil, nil, fmt.Errorf("EG2 MRL search requires workspace and embedding recipe pins")
	}
	// Reuse the nested MRL planning code, but do not execute its fusion query.
	params.SparseIndices, params.SparseValues = nil, nil
	req, err := BuildEG2MRLHybridQueryPoints(params)
	if err != nil {
		return nil, nil, err
	}
	stage := req.Prefetch[0]
	dense = &qdrantclient.QueryPoints{
		CollectionName: req.CollectionName,
		Prefetch:       stage.Prefetch,
		Query:          stage.Query,
		Using:          stage.Using,
		Filter:         stage.Filter,
		Limit:          stage.Limit,
		WithPayload:    req.WithPayload,
	}
	if req.GetLimit() < stage.GetLimit() {
		dense.Limit = req.Limit
	}
	indices, values := EncodeBM25CodeSparseVector(lexicalText)
	if len(indices) == 0 {
		return dense, nil, nil
	}
	lexicalFilter := &qdrantclient.Filter{
		Must: append(append([]*qdrantclient.Condition(nil), stage.Filter.Must...),
			qdrantclient.NewMatch("sparse_tokenizer_revision", eg2SparseTokenizerRevision)),
	}
	limit := params.SparseLimit
	if limit == 0 {
		limit = 100
	}
	lexical = &qdrantclient.QueryPoints{
		CollectionName: req.CollectionName,
		Query:          qdrantclient.NewQuerySparse(indices, values),
		Using:          qdrantclient.PtrOf("bm25_code"),
		Filter:         lexicalFilter,
		Limit:          qdrantclient.PtrOf(limit),
		WithPayload:    req.WithPayload,
	}
	return dense, lexical, nil
}

func (params EG2MRLQueryParams) hasProjectionScope() bool {
	return strings.TrimSpace(params.WorkspaceID) != "" && isSHA256Revision(params.WorkspaceRevision) &&
		strings.TrimSpace(params.RepresentationID) != "" && isSHA256Revision(params.RepresentationRevision) &&
		strings.TrimSpace(params.EmbeddingRevision) != ""
}

// BuildEG2MRLHybridQueryPoints builds a single-roundtrip gRPC QueryPoints request:
// 256D HNSW prefetch -> 768D rescore, fused via RRF with sparse bm25_code.
// Keep this builder for standalone comparisons.
func BuildEG2MRLHybridQueryPoints(params EG2MRLQueryParams) (*qdrantclient.QueryPoints, error) {
	query256, err := MRLPrefix(params.Query768, 256)
	if err != nil {
		return nil, fmt.Errorf("eg2_256 prefix: %w", err)
	}
	query768, err := MRLPrefix(params.Query768, 768)
	if err != nil {
		return nil, fmt.Errorf("eg2_768 normalize: %w", err)
	}
	if len(params.SparseIndices) != len(params.SparseValues) {
		return nil, fmt.Errorf("sparse indices/values length mismatch: %d vs %d", len(params.SparseIndices), len(params.SparseValues))
	}

	collection := params.CollectionName
	if collection == "" {
		collection = DefaultEG2MRLCollection
	}
	d256Lim := params.Dense256Limit
	if d256Lim == 0 {
		d256Lim = 200
	}
	r768Lim := params.Rescore768Limit
	if r768Lim == 0 {
		r768Lim = 100
	}
	spLim := params.SparseLimit
	if spLim == 0 {
		spLim = 100
	}
	finLim := params.FinalLimit
	if finLim == 0 {
		finLim = 50
	}

	mustConds := []*qdrantclient.Condition{
		qdrantclient.NewMatchBool("is_current", true),
	}
	if params.WorkspaceID != "" {
		mustConds = append(mustConds, qdrantclient.NewMatch("workspace_id", params.WorkspaceID))
	}
	if params.WorkspaceRevision != "" {
		mustConds = append(mustConds, qdrantclient.NewMatch("workspace_revision", params.WorkspaceRevision))
	}
	if params.RepresentationID != "" {
		mustConds = append(mustConds, qdrantclient.NewMatch("representation_id", params.RepresentationID))
	}
	if params.RepresentationRevision != "" {
		mustConds = append(mustConds, qdrantclient.NewMatch("representation_revision", params.RepresentationRevision))
	}
	if params.EmbeddingRevision != "" {
		mustConds = append(mustConds,
			qdrantclient.NewMatch("embedding_revision", params.EmbeddingRevision),
			qdrantclient.NewMatch("embedding_schema", eg2MRLProjectionSchema),
			qdrantclient.NewMatchBool("is_superseded", false),
		)
	}
	for _, condition := range params.ExtraFilters {
		if condition != nil {
			mustConds = append(mustConds, condition)
		}
	}
	scopeFilter := &qdrantclient.Filter{Must: mustConds}

	denseStage := &qdrantclient.PrefetchQuery{
		Prefetch: []*qdrantclient.PrefetchQuery{
			{
				Query:  qdrantclient.NewQueryDense(query256),
				Using:  qdrantclient.PtrOf("eg2_256"),
				Limit:  qdrantclient.PtrOf(d256Lim),
				Filter: scopeFilter,
			},
		},
		Query:  qdrantclient.NewQueryDense(query768),
		Using:  qdrantclient.PtrOf("eg2_768"),
		Limit:  qdrantclient.PtrOf(r768Lim),
		Filter: scopeFilter,
	}

	prefetches := []*qdrantclient.PrefetchQuery{denseStage}
	if len(params.SparseIndices) > 0 {
		prefetches = append(prefetches, &qdrantclient.PrefetchQuery{
			Query:  qdrantclient.NewQuerySparse(params.SparseIndices, params.SparseValues),
			Using:  qdrantclient.PtrOf("bm25_code"),
			Limit:  qdrantclient.PtrOf(spLim),
			Filter: scopeFilter,
		})
	}

	return &qdrantclient.QueryPoints{
		CollectionName: collection,
		Prefetch:       prefetches,
		Query:          qdrantclient.NewQueryRRF(&qdrantclient.Rrf{}),
		Filter:         scopeFilter,
		Limit:          qdrantclient.PtrOf(finLim),
		WithPayload: qdrantclient.NewWithPayloadInclude(
			"chunk_id",
			"candidate_id",
			"packet_key",
			"chunk_hash",
			"content_hash",
			"file_path",
			"kind",
			"source_ref",
			"workspace_id",
			"workspace_revision",
			"source_revision",
			"representation_id",
			"representation_revision",
			"embedding_revision",
			"embedding_schema",
			"sparse_tokenizer_revision",
			"embedding_model",
			"input_sha256",
			"input_truncated",
			"is_current",
			"is_superseded",
			"symbol_id",
		),
	}, nil
}

// BuildEG2MRLCollectionCreateRequest constructs the Qdrant shadow collection config:
// eg2_256 (HNSW in RAM, m=16, ef_construct=128), eg2_768 (on-disk, HNSW disabled m=0),
// and bm25_code sparse index with Qdrant-side IDF weighting.
func BuildEG2MRLCollectionCreateRequest(collectionName string) *qdrantclient.CreateCollection {
	if collectionName == "" {
		collectionName = DefaultEG2MRLCollection
	}
	return &qdrantclient.CreateCollection{
		CollectionName: collectionName,
		VectorsConfig: qdrantclient.NewVectorsConfigMap(map[string]*qdrantclient.VectorParams{
			"eg2_256": {
				Size:     256,
				Distance: qdrantclient.Distance_Cosine,
				OnDisk:   qdrantclient.PtrOf(false),
				HnswConfig: &qdrantclient.HnswConfigDiff{
					M:           qdrantclient.PtrOf(uint64(16)),
					EfConstruct: qdrantclient.PtrOf(uint64(128)),
				},
			},
			"eg2_768": {
				Size:     768,
				Distance: qdrantclient.Distance_Cosine,
				OnDisk:   qdrantclient.PtrOf(true),
				HnswConfig: &qdrantclient.HnswConfigDiff{
					M:        qdrantclient.PtrOf(uint64(0)),
					PayloadM: qdrantclient.PtrOf(uint64(0)),
				},
			},
		}),
		SparseVectorsConfig: &qdrantclient.SparseVectorConfig{
			Map: map[string]*qdrantclient.SparseVectorParams{
				"bm25_code": {
					Index: &qdrantclient.SparseIndexConfig{
						OnDisk: qdrantclient.PtrOf(false),
					},
					Modifier: qdrantclient.Modifier_Idf.Enum(),
				},
			},
		},
		OnDiskPayload: qdrantclient.PtrOf(true),
	}
}

// DeterministicEG2PointUUID computes an idempotent RFC 4122/9562 v5-shaped UUID from
// the PG18 recipe key plus projection schema for resumable batch upserts.
func DeterministicEG2PointUUID(chunkID, representationID, embeddingRevision, embeddingSchema string) string {
	parts := []string{chunkID, representationID, embeddingRevision, embeddingSchema}
	sum := sha256.Sum256([]byte(strings.Join(parts, "\x00")))
	sum[6] = (sum[6] & 0x0f) | 0x50
	sum[8] = (sum[8] & 0x3f) | 0x80
	return fmt.Sprintf("%08x-%04x-%04x-%04x-%012x",
		sum[0:4], sum[4:6], sum[6:8], sum[8:10], sum[10:16])
}

// EncodeBM25CodeSparseVector tokenizes code/text into deterministic term-frequency
// sparse indices (FNV-1a 32-bit) and raw TF weights, leaving IDF to Qdrant Modifier_Idf.
func EncodeBM25CodeSparseVector(text string) ([]uint32, []float32) {
	tf := make(map[uint32]float32)
	var tok strings.Builder
	flush := func() {
		if tok.Len() == 0 {
			return
		}
		h := fnv.New32a()
		_, _ = h.Write([]byte(strings.ToLower(tok.String())))
		tf[h.Sum32()] += 1.0
		tok.Reset()
	}
	for _, r := range text {
		if unicode.IsLetter(r) || unicode.IsDigit(r) || r == '_' {
			tok.WriteRune(r)
		} else {
			flush()
		}
	}
	flush()
	if len(tf) == 0 {
		return nil, nil
	}
	indices := make([]uint32, 0, len(tf))
	for idx := range tf {
		indices = append(indices, idx)
	}
	sort.Slice(indices, func(i, j int) bool { return indices[i] < indices[j] })
	values := make([]float32, len(indices))
	for i, idx := range indices {
		values[i] = tf[idx]
	}
	return indices, values
}

func sk12CharClass(r rune) byte {
	if unicode.IsUpper(r) {
		return 'U'
	}
	if unicode.IsLower(r) || unicode.IsTitle(r) || unicode.Is(unicode.Lm, r) || unicode.Is(unicode.Lo, r) {
		return 'L'
	}
	if unicode.Is(unicode.Nd, r) {
		return 'D'
	}
	return 'S'
}

// SplitCodeIdentifierUnicodeV1 implements SK-12 Unicode-aware identifier splitting
// (matching Python `code_identifier_tokens_unicode_v1` and JS `splitCodeIdentifierUnicodeV1`)
// with no stop-word removal.
func SplitCodeIdentifierUnicodeV1(identifier string) []string {
	if identifier == "" {
		return nil
	}
	runes := []rune(identifier)
	classes := make([]byte, len(runes))
	for i, r := range runes {
		classes[i] = sk12CharClass(r)
	}
	var tokens []string
	n := len(runes)
	i := 0
	for i < n {
		if classes[i] == 'S' {
			i++
			continue
		}
		j := i
		for j < n && classes[j] != 'S' {
			j++
		}
		piece := runes[i:j]
		pCls := classes[i:j]
		i = j

		m := len(piece)
		k := 0
		for k < m {
			if k+3 <= m && pCls[k] == 'L' && pCls[k+1] == 'D' {
				dEnd := k + 1
				for dEnd < m && pCls[dEnd] == 'D' {
					dEnd++
				}
				if dEnd-(k+1) >= 1 && dEnd-(k+1) <= 2 && dEnd < m && pCls[dEnd] == 'L' && (dEnd+1 == m || pCls[dEnd+1] == 'U') {
					tokens = append(tokens, strings.ToLower(string(piece[k:dEnd+1])))
					k = dEnd + 1
					continue
				}
			}

			if pCls[k] == 'D' {
				dEnd := k
				for dEnd < m && pCls[dEnd] == 'D' {
					dEnd++
				}
				if dEnd < m && (piece[dEnd] == 'd' || piece[dEnd] == 'D') && (dEnd+1 == m || pCls[dEnd+1] != 'L') {
					tokens = append(tokens, strings.ToLower(string(piece[k:dEnd+1])))
					k = dEnd + 1
					continue
				}
				tokens = append(tokens, strings.ToLower(string(piece[k:dEnd])))
				k = dEnd
				continue
			}

			if pCls[k] == 'U' {
				uEnd := k
				for uEnd < m && pCls[uEnd] == 'U' {
					uEnd++
				}
				if uEnd-k >= 2 && uEnd < m && piece[uEnd] == 's' && (uEnd+1 == m || pCls[uEnd+1] != 'L') {
					tokens = append(tokens, strings.ToLower(string(piece[k:uEnd+1])))
					k = uEnd + 1
					continue
				}
				if uEnd-k >= 2 && uEnd < m && pCls[uEnd] == 'L' {
					tokens = append(tokens, strings.ToLower(string(piece[k:uEnd-1])))
					k = uEnd - 1
					continue
				}
				end := uEnd
				if end < m && pCls[end] == 'L' {
					for end < m && pCls[end] == 'L' {
						end++
					}
					dStart := end
					for end < m && pCls[end] == 'D' {
						end++
					}
					if end > dStart && end < m && (piece[end] == 'd' || piece[end] == 'D') && (end+1 == m || pCls[end+1] != 'L') {
						end = dStart
					}
				} else if end == uEnd {
					for end < m && pCls[end] == 'D' {
						end++
					}
				}
				tokens = append(tokens, strings.ToLower(string(piece[k:end])))
				k = end
				continue
			}

			end := k
			for end < m && pCls[end] == 'L' {
				end++
			}
			dStart := end
			for end < m && pCls[end] == 'D' {
				end++
			}
			if end > dStart && end < m && (piece[end] == 'd' || piece[end] == 'D') && (end+1 == m || pCls[end+1] != 'L') {
				end = dStart
			}
			tokens = append(tokens, strings.ToLower(string(piece[k:end])))
			k = end
		}
	}
	return tokens
}

// EncodeBM25CodeSplitSparseVectorV1 is the SK-12/RP-03 challenger sparse encoder:
// it indexes each whole identifier token plus its Unicode split parts (no stop-word removal).
func EncodeBM25CodeSplitSparseVectorV1(text string) ([]uint32, []float32) {
	tf := make(map[uint32]float32)
	addToken := func(t string) {
		if t == "" {
			return
		}
		h := fnv.New32a()
		_, _ = h.Write([]byte(t))
		tf[h.Sum32()] += 1.0
	}
	var tok strings.Builder
	flush := func() {
		if tok.Len() == 0 {
			return
		}
		raw := tok.String()
		addToken(strings.ToLower(raw))
		parts := SplitCodeIdentifierUnicodeV1(raw)
		if len(parts) > 1 {
			for _, p := range parts {
				addToken(p)
			}
		}
		tok.Reset()
	}
	for _, r := range text {
		if unicode.IsLetter(r) || unicode.IsDigit(r) || r == '_' {
			tok.WriteRune(r)
		} else {
			flush()
		}
	}
	flush()
	if len(tf) == 0 {
		return nil, nil
	}
	indices := make([]uint32, 0, len(tf))
	for idx := range tf {
		indices = append(indices, idx)
	}
	sort.Slice(indices, func(i, j int) bool { return indices[i] < indices[j] })
	values := make([]float32, len(indices))
	for i, idx := range indices {
		values[i] = tf[idx]
	}
	return indices, values
}

type EG2MRLPointInput struct {
	// ChunkID is the PG18 codebase_chunk_index.id (also EG2 source_id).
	ChunkID                string
	CandidateID            string
	SourceRef              string
	PacketKey              string
	WorkspaceID            string
	WorkspaceRevision      string
	SourceRevision         string
	SourcePath             string
	SymbolID               string
	SymbolKind             string
	Language               string
	DomainID               string
	ChunkHash              string
	ByteStart              int64
	ByteEnd                int64
	EmbeddingModel         string
	EmbeddingRevision      string
	EmbeddingSchema        string
	InputSHA256            string
	InputTruncated         bool
	RepresentationID       string
	RepresentationRevision string
	IsCurrent              bool
	IsSuperseded           bool
	Vector768              []float32
	ContentForBM25         string
}

// BuildEG2MRLPointStruct constructs a validated Qdrant PointStruct with dual MRL dense vectors
// (eg2_256 + eg2_768), sparse bm25_code TF vector, deterministic UUID, and canonical PG18 lineage payload.
func BuildEG2MRLPointStruct(in EG2MRLPointInput) (*qdrantclient.PointStruct, error) {
	var sourceID pgtype.UUID
	if sourceID.Scan(in.ChunkID) != nil || !sourceID.Valid || sourceID.String() != in.ChunkID ||
		strings.TrimSpace(in.CandidateID) == "" ||
		strings.TrimSpace(in.PacketKey) == "" || strings.TrimSpace(in.SourceRef) == "" ||
		strings.TrimSpace(in.SourcePath) == "" ||
		strings.TrimSpace(in.WorkspaceID) == "" || !isSHA256Revision(in.WorkspaceRevision) ||
		!isSHA256Revision(in.SourceRevision) || strings.TrimSpace(in.EmbeddingRevision) == "" ||
		strings.TrimSpace(in.RepresentationID) == "" || !isSHA256Revision(in.RepresentationRevision) ||
		strings.TrimSpace(in.ChunkHash) == "" || !validEG2InputDigest(in.InputSHA256) {
		return nil, fmt.Errorf("missing required canonical lineage field for EG2 MRL point")
	}
	schema := in.EmbeddingSchema
	if schema == "" {
		schema = eg2MRLProjectionSchema
	}
	model := in.EmbeddingModel
	if model == "" {
		model = eg2MRLModelID
	}
	if schema != eg2MRLProjectionSchema || model != eg2MRLModelID {
		return nil, fmt.Errorf("unsupported model or schema for EG2 MRL projection")
	}
	v256, err := MRLPrefix(in.Vector768, 256)
	if err != nil {
		return nil, fmt.Errorf("eg2_256: %w", err)
	}
	v768, err := MRLPrefix(in.Vector768, 768)
	if err != nil {
		return nil, fmt.Errorf("eg2_768: %w", err)
	}

	vectorsMap := map[string]*qdrantclient.Vector{
		"eg2_256": qdrantclient.NewVectorDense(v256),
		"eg2_768": qdrantclient.NewVectorDense(v768),
	}
	if spIdx, spVals := EncodeBM25CodeSparseVector(in.ContentForBM25); len(spIdx) > 0 {
		vectorsMap["bm25_code"] = qdrantclient.NewVectorSparse(spIdx, spVals)
	}

	return &qdrantclient.PointStruct{
		Id:      qdrantclient.NewIDUUID(DeterministicEG2PointUUID(in.ChunkID, in.RepresentationID, in.EmbeddingRevision, schema)),
		Vectors: qdrantclient.NewVectorsMap(vectorsMap),
		Payload: qdrantclient.NewValueMap(map[string]any{
			"chunk_id":                  in.ChunkID,
			"candidate_id":              in.CandidateID,
			"packet_key":                in.PacketKey,
			"workspace_id":              in.WorkspaceID,
			"workspace_revision":        in.WorkspaceRevision,
			"source_revision":           in.SourceRevision,
			"source_path":               in.SourcePath,
			"file_path":                 in.SourcePath,
			"source_ref":                in.SourceRef,
			"symbol_id":                 in.SymbolID,
			"symbol_kind":               in.SymbolKind,
			"kind":                      in.SymbolKind,
			"language":                  in.Language,
			"domain_id":                 in.DomainID,
			"chunk_hash":                in.ChunkHash,
			"content_hash":              in.ChunkHash,
			"byte_start":                in.ByteStart,
			"byte_end":                  in.ByteEnd,
			"embedding_model":           model,
			"model_revision":            in.EmbeddingRevision,
			"embedding_revision":        in.EmbeddingRevision,
			"embedding_schema":          schema,
			"input_sha256":              in.InputSHA256,
			"input_truncated":           in.InputTruncated,
			"representation_id":         in.RepresentationID,
			"representation_revision":   in.RepresentationRevision,
			"sparse_tokenizer_revision": eg2SparseTokenizerRevision,
			"is_current":                in.IsCurrent,
			"is_superseded":             in.IsSuperseded,
		}),
	}, nil
}

func validEG2InputDigest(digest string) bool {
	if len(digest) != 64 || strings.ToLower(digest) != digest {
		return false
	}
	_, err := hex.DecodeString(digest)
	return err == nil
}

type eg2MRLProjectedIdentity struct {
	PointID        string `json:"point_id"`
	SourceID       string `json:"source_id"`
	PacketKey      string `json:"packet_key"`
	CandidateID    string `json:"candidate_id"`
	SourceRef      string `json:"source_ref"`
	SourceRevision string `json:"source_revision"`
	RelativePath   string `json:"relative_path"`
	ContentHash    string `json:"content_hash"`
	InputSHA256    string `json:"input_sha256"`
	InputTruncated bool   `json:"input_truncated"`
}

func readEG2MRLProjectedIdentity(point *qdrantclient.ScoredPoint, scope EG2MRLQueryParams) (eg2MRLProjectedIdentity, error) {
	p := point.GetPayload()
	field := func(key string) string { return p[key].GetStringValue() }
	current, currentTyped := p["is_current"].GetKind().(*qdrantclient.Value_BoolValue)
	superseded, supersededTyped := p["is_superseded"].GetKind().(*qdrantclient.Value_BoolValue)
	truncated, truncatedTyped := p["input_truncated"].GetKind().(*qdrantclient.Value_BoolValue)
	id := eg2MRLProjectedIdentity{
		PointID:        point.GetId().GetUuid(),
		SourceID:       field("chunk_id"),
		PacketKey:      field("packet_key"),
		CandidateID:    field("candidate_id"),
		SourceRef:      field("source_ref"),
		SourceRevision: field("source_revision"),
		RelativePath:   field("file_path"),
		ContentHash:    field("content_hash"),
		InputSHA256:    field("input_sha256"),
	}
	if !currentTyped || !current.BoolValue || !supersededTyped || superseded.BoolValue || !truncatedTyped ||
		field("workspace_id") != scope.WorkspaceID || field("workspace_revision") != scope.WorkspaceRevision ||
		field("representation_id") != scope.RepresentationID || field("representation_revision") != scope.RepresentationRevision ||
		field("embedding_revision") != scope.EmbeddingRevision || field("embedding_schema") != eg2MRLProjectionSchema ||
		field("embedding_model") != eg2MRLModelID {
		return id, fmt.Errorf("EG2_MRL_POINT_SCOPE_MISMATCH")
	}
	if score := float64(point.GetScore()); math.IsNaN(score) || math.IsInf(score, 0) {
		return id, fmt.Errorf("EG2_MRL_POINT_SCORE_INVALID")
	}
	id.InputTruncated = truncated.BoolValue
	var sourceID pgtype.UUID
	if sourceID.Scan(id.SourceID) != nil || !sourceID.Valid || sourceID.String() != id.SourceID ||
		id.PointID != DeterministicEG2PointUUID(id.SourceID, scope.RepresentationID, scope.EmbeddingRevision, eg2MRLProjectionSchema) ||
		id.PacketKey == "" || id.CandidateID == "" || id.SourceRef == "" || id.RelativePath == "" ||
		!isSHA256Revision(id.SourceRevision) || !validEG2InputDigest(id.InputSHA256) ||
		id.ContentHash == "" || field("chunk_hash") != id.ContentHash || field("source_path") != id.RelativePath {
		return id, fmt.Errorf("EG2_MRL_POINT_IDENTITY_INCOMPLETE_OR_MISMATCHED")
	}
	return id, nil
}

// Use the source row and recipe key; c.qdrant_id belongs to the legacy index.
// The JSON lookups for input identity allow a diagnostic zero-match read before
// the recipe migration is applied. Missing fields cannot qualify a candidate.
const eg2MRLReconciliationSQL = `
WITH incoming AS (
	SELECT * FROM jsonb_to_recordset($1::jsonb) AS p(
		point_id text, source_id uuid, packet_key text, candidate_id text, source_ref text,
		source_revision text, relative_path text, content_hash text, input_sha256 text, input_truncated boolean
	)
)
SELECT p.point_id
FROM incoming p
JOIN public.codebase_chunk_index c
  ON c.id = p.source_id AND c.source_revision = p.source_revision
 AND c.content_hash = p.content_hash AND c.relative_path = p.relative_path
JOIN public.codebase_chunk_eg2_embeddings e
  ON e.source_id = c.id AND e.representation_id = $3 AND e.model_revision = $4
 AND e.content_hash = p.content_hash AND e.relative_path = p.relative_path
 AND to_jsonb(e)->>'input_sha256' = p.input_sha256
 AND to_jsonb(e)->>'input_truncated' = p.input_truncated::text
	  AND e.embedding_fp32 IS NOT NULL
	  AND vector_dims(e.embedding_fp32) = 768
JOIN public.atlas_packet_chunk_lineage l
  ON l.chunk_row_id = c.id AND l.revision_status = 'PROVEN'
 AND l.membership_status IN ('EXACT_SINGLE_MEMBER', 'EXACT_MULTI_MEMBER')
 AND l.packet_key = p.packet_key AND l.canonical_chunk_id = p.candidate_id
 AND l.source_ref = p.source_ref AND l.source_revision = p.source_revision
JOIN public.atlas_workspace_source_bindings b
  ON b.repo_id = 'deeds-web-app' AND b.workspace_revision = $2
 AND b.canonical_source_ref = l.source_ref AND b.source_revision = l.source_revision
GROUP BY p.point_id
HAVING count(*) = 1
`

// reconcileEG2MRLPoints checks one bounded raw lane. The caller still owns
// actor grants and source-byte hydration before using these hits in context.
func (s *retrievalServer) reconcileEG2MRLPoints(ctx context.Context, points []*qdrantclient.ScoredPoint, scope EG2MRLQueryParams) ([]qdrantChunk, error) {
	if !scope.hasProjectionScope() || len(points) > 200 {
		return nil, fmt.Errorf("EG2_MRL_RECONCILIATION_SCOPE_INVALID")
	}
	if len(points) == 0 {
		return []qdrantChunk{}, nil
	}
	identities := make([]eg2MRLProjectedIdentity, 0, len(points))
	remaining := make(map[string]struct{}, len(points))
	for _, point := range points {
		id, err := readEG2MRLProjectedIdentity(point, scope)
		if err != nil {
			return nil, err
		}
		if _, exists := remaining[id.PointID]; exists {
			return nil, fmt.Errorf("EG2_MRL_DUPLICATE_POINT")
		}
		remaining[id.PointID] = struct{}{}
		identities = append(identities, id)
	}
	input, err := json.Marshal(identities)
	if err != nil {
		return nil, err
	}
	rows, err := s.pool.Query(ctx, eg2MRLReconciliationSQL, input,
		scope.WorkspaceRevision, scope.RepresentationID, scope.EmbeddingRevision)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var pointID string
		if err := rows.Scan(&pointID); err != nil {
			return nil, err
		}
		if _, ok := remaining[pointID]; !ok {
			return nil, fmt.Errorf("EG2_MRL_UNEXPECTED_RECONCILIATION_ROW")
		}
		delete(remaining, pointID)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if len(remaining) != 0 {
		return nil, fmt.Errorf("EG2_MRL_RECONCILIATION_INCOMPLETE: %d of %d points unmatched", len(remaining), len(points))
	}
	chunks := make([]qdrantChunk, len(identities))
	for i, id := range identities {
		// Only return fields that were checked against the recipe and PG18.
		chunks[i] = qdrantChunk{
			ID: id.PointID, CandidateID: id.CandidateID, PacketKey: id.PacketKey,
			SourceRef: id.SourceRef, CanonicalSourceRef: id.SourceRef,
			FilePath: id.RelativePath, ContentHash: id.ContentHash,
			SourceRevision: id.SourceRevision, WorkspaceRevision: scope.WorkspaceRevision,
			RepresentationID: scope.RepresentationID, RepresentationRevision: scope.RepresentationRevision,
			Score: points[i].GetScore(), CanonicalLineageStatus: "QUALIFIED",
		}
	}
	return chunks, nil
}

// BuildEG2MRLPayloadIndexes returns selective payload index creation requests for hot filter fields.
func BuildEG2MRLPayloadIndexes(collectionName string) []*qdrantclient.CreateFieldIndexCollection {
	if collectionName == "" {
		collectionName = DefaultEG2MRLCollection
	}
	return []*qdrantclient.CreateFieldIndexCollection{
		{CollectionName: collectionName, FieldName: "is_current", FieldType: qdrantclient.FieldType_FieldTypeBool.Enum()},
		{CollectionName: collectionName, FieldName: "workspace_id", FieldType: qdrantclient.FieldType_FieldTypeKeyword.Enum()},
		{CollectionName: collectionName, FieldName: "workspace_revision", FieldType: qdrantclient.FieldType_FieldTypeKeyword.Enum()},
		{CollectionName: collectionName, FieldName: "source_revision", FieldType: qdrantclient.FieldType_FieldTypeKeyword.Enum()},
	}
}
