package main

import (
	"crypto/sha256"
	"fmt"
	"hash/fnv"
	"math"
	"sort"
	"strings"
	"unicode"

	qdrantclient "github.com/qdrant/go-client/qdrant"
)

const DefaultEG2MRLCollection = "atlas_codebase_eg2_mrl_v1"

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
	out := make([]float32, dim)
	var sum float64
	for i := 0; i < dim; i++ {
		x := float64(v[i])
		if math.IsNaN(x) || math.IsInf(x, 0) {
			return nil, fmt.Errorf("invalid non-finite embedding value at index %d", i)
		}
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
	CollectionName    string
	Query768          []float32
	SparseIndices     []uint32
	SparseValues      []float32
	WorkspaceID       string
	WorkspaceRevision string
	Dense256Limit     uint64
	Rescore768Limit   uint64
	SparseLimit       uint64
	FinalLimit        uint64
}

// BuildEG2MRLHybridQueryPoints builds a single-roundtrip gRPC QueryPoints request:
// 256D HNSW prefetch -> 768D rescore, fused via RRF with sparse bm25_code.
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
			"packet_key",
			"chunk_hash",
			"workspace_revision",
			"source_revision",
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
// (chunkID, embeddingRevision, embeddingSchema) for resumable batch upserts.
func DeterministicEG2PointUUID(chunkID, embeddingRevision, embeddingSchema string) string {
	sum := sha256.Sum256([]byte(chunkID + "\x00" + embeddingRevision + "\x00" + embeddingSchema))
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

type EG2MRLPointInput struct {
	ChunkID           string
	PacketKey         string
	WorkspaceID       string
	WorkspaceRevision string
	SourceRevision    string
	SourcePath        string
	SymbolID          string
	SymbolKind        string
	Language          string
	DomainID          string
	ChunkHash         string
	ByteStart         int64
	ByteEnd           int64
	EmbeddingModel    string
	EmbeddingRevision string
	EmbeddingSchema   string
	IsCurrent         bool
	IsSuperseded      bool
	Vector768         []float32
	ContentForBM25    string
}

// BuildEG2MRLPointStruct constructs a validated Qdrant PointStruct with dual MRL dense vectors
// (eg2_256 + eg2_768), sparse bm25_code TF vector, deterministic UUID, and canonical PG18 lineage payload.
func BuildEG2MRLPointStruct(in EG2MRLPointInput) (*qdrantclient.PointStruct, error) {
	if in.ChunkID == "" || in.WorkspaceID == "" || in.SourceRevision == "" || in.EmbeddingRevision == "" || in.ChunkHash == "" {
		return nil, fmt.Errorf("missing required canonical lineage field for EG2 MRL point")
	}
	schema := in.EmbeddingSchema
	if schema == "" {
		schema = "eg2-mrl-v1"
	}
	model := in.EmbeddingModel
	if model == "" {
		model = "embeddinggemma-2"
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
		Id:      qdrantclient.NewIDUUID(DeterministicEG2PointUUID(in.ChunkID, in.EmbeddingRevision, schema)),
		Vectors: qdrantclient.NewVectorsMap(vectorsMap),
		Payload: qdrantclient.NewValueMap(map[string]any{
			"chunk_id":           in.ChunkID,
			"packet_key":         in.PacketKey,
			"workspace_id":       in.WorkspaceID,
			"workspace_revision": in.WorkspaceRevision,
			"source_revision":    in.SourceRevision,
			"source_path":        in.SourcePath,
			"symbol_id":          in.SymbolID,
			"symbol_kind":        in.SymbolKind,
			"language":           in.Language,
			"domain_id":          in.DomainID,
			"chunk_hash":         in.ChunkHash,
			"byte_start":         in.ByteStart,
			"byte_end":           in.ByteEnd,
			"embedding_model":    model,
			"embedding_revision": in.EmbeddingRevision,
			"embedding_schema":   schema,
			"is_current":         in.IsCurrent,
			"is_superseded":      in.IsSuperseded,
		}),
	}, nil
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
