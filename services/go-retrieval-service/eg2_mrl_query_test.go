package main

import (
	"context"
	"encoding/json"
	"math"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5/pgconn"
	qdrantclient "github.com/qdrant/go-client/qdrant"
	"google.golang.org/protobuf/proto"
)

func TestCanonicalFP32QueryErrorDistinguishesMissingColumn(t *testing.T) {
	missing := &pgconn.PgError{Code: "42703", Message: "column e.embedding_fp32 does not exist"}
	if got := canonicalFP32QueryError(missing).Error(); !strings.Contains(got, "EG2_CANONICAL_FP32_COLUMN_UNAVAILABLE") {
		t.Fatal(got)
	}
	other := &pgconn.PgError{Code: "42703", Message: "column other does not exist"}
	if got := canonicalFP32QueryError(other).Error(); !strings.Contains(got, "EG2_CANONICAL_FP32_RESCORING_UNAVAILABLE") {
		t.Fatal(got)
	}
}

func TestTurbo8RepresentationVersionRequiresDigest(t *testing.T) {
	revision := "sha256:" + strings.Repeat("a", 64)
	point := &qdrantclient.ScoredPoint{Payload: qdrantclient.NewValueMap(map[string]any{"representation_revision": revision})}
	if err := validateEG2Turbo8RepresentationVersion([]*qdrantclient.ScoredPoint{point}, revision); err != nil {
		t.Fatal(err)
	}
	point.Payload["representation_revision"] = qdrantclient.NewValueInt(7)
	if validateEG2Turbo8RepresentationVersion([]*qdrantclient.ScoredPoint{point}, revision) == nil || validateEG2Turbo8RepresentationVersion(nil, "") == nil {
		t.Fatal("invalid revision accepted")
	}
}

func makeSample768() []float32 {
	v := make([]float32, 768)
	for i := range v {
		v[i] = float32((i%13)+1) * 0.1
	}
	return v
}

func TestMRLPrefixValidationAndNorm(t *testing.T) {
	orig := makeSample768()
	snap0 := orig[0]

	for _, dim := range []int{128, 256, 512, 768} {
		out, err := MRLPrefix(orig, dim)
		if err != nil {
			t.Fatalf("MRLPrefix(%d) unexpected err: %v", dim, err)
		}
		if len(out) != dim {
			t.Fatalf("expected len %d, got %d", dim, len(out))
		}
		var normSq float64
		for _, x := range out {
			normSq += float64(x) * float64(x)
		}
		if math.Abs(math.Sqrt(normSq)-1.0) > 1e-5 {
			t.Fatalf("expected unit norm for dim=%d, got %f", dim, math.Sqrt(normSq))
		}
	}
	if orig[0] != snap0 {
		t.Fatalf("input vector was mutated")
	}

	if _, err := MRLPrefix(orig, 64); err == nil {
		t.Fatalf("expected error for unsupported 64d MRL")
	}
	if _, err := MRLPrefix(make([]float32, 384), 256); err == nil {
		t.Fatalf("expected error for 384d input")
	}
	zero := make([]float32, 768)
	if _, err := MRLPrefix(zero, 256); err == nil {
		t.Fatalf("expected error for zero-norm input")
	}
	bad := makeSample768()
	bad[10] = float32(math.NaN())
	if _, err := MRLPrefix(bad, 256); err == nil {
		t.Fatalf("expected error for NaN input")
	}
	bad = makeSample768()
	bad[700] = float32(math.Inf(1))
	if _, err := MRLPrefix(bad, 128); err == nil {
		t.Fatal("expected error for non-finite parent value outside projected prefix")
	}
}

func TestBuildEG2MRLHybridQueryPoints(t *testing.T) {
	req, err := BuildEG2MRLHybridQueryPoints(EG2MRLQueryParams{
		Query768:          makeSample768(),
		SparseIndices:     []uint32{11, 42},
		SparseValues:      []float32{1.5, 0.8},
		WorkspaceID:       "parent-atlas",
		WorkspaceRevision: "sha256:abc",
	})
	if err != nil {
		t.Fatalf("BuildEG2MRLHybridQueryPoints err: %v", err)
	}
	if req.GetCollectionName() != DefaultEG2MRLCollection {
		t.Fatalf("unexpected collection: %s", req.GetCollectionName())
	}
	if len(req.GetPrefetch()) != 2 {
		t.Fatalf("expected 2 top-level prefetches (dense+sparse), got %d", len(req.GetPrefetch()))
	}
	if req.GetPrefetch()[0].GetUsing() != "eg2_768" {
		t.Fatalf("expected outer dense rescore using eg2_768, got %s", req.GetPrefetch()[0].GetUsing())
	}
	if req.GetPrefetch()[0].GetPrefetch()[0].GetUsing() != "eg2_256" {
		t.Fatalf("expected inner dense prefetch using eg2_256, got %s", req.GetPrefetch()[0].GetPrefetch()[0].GetUsing())
	}
	if req.GetPrefetch()[1].GetUsing() != "bm25_code" {
		t.Fatalf("expected sparse prefetch using bm25_code, got %s", req.GetPrefetch()[1].GetUsing())
	}
	if req.GetLimit() != 50 {
		t.Fatalf("expected default limit 50, got %d", req.GetLimit())
	}
}

func TestBuildEG2MRLCollectionCreateRequestAndSparseBM25(t *testing.T) {
	col := BuildEG2MRLCollectionCreateRequest("")
	if col.GetCollectionName() != DefaultEG2MRLCollection {
		t.Fatalf("unexpected collection name: %s", col.GetCollectionName())
	}
	vecMap := col.GetVectorsConfig().GetParamsMap().GetMap()
	if vecMap["eg2_256"].GetSize() != 256 || vecMap["eg2_256"].GetHnswConfig().GetM() != 16 {
		t.Fatalf("unexpected eg2_256 config")
	}
	if vecMap["eg2_768"].GetSize() != 768 || !vecMap["eg2_768"].GetOnDisk() || vecMap["eg2_768"].GetHnswConfig().GetM() != 0 {
		t.Fatalf("unexpected eg2_768 config")
	}
	sparseMap := col.GetSparseVectorsConfig().GetMap()
	if sparseMap["bm25_code"] == nil {
		t.Fatalf("missing bm25_code sparse vector config")
	}

	id1 := DeterministicEG2PointUUID("chunk-1", "recipe-1", "sha256:rev1", "eg2-mrl-v1")
	id2 := DeterministicEG2PointUUID("chunk-1", "recipe-1", "sha256:rev1", "eg2-mrl-v1")
	id3 := DeterministicEG2PointUUID("chunk-1", "recipe-1", "sha256:rev2", "eg2-mrl-v1")
	id4 := DeterministicEG2PointUUID("chunk-1", "recipe-2", "sha256:rev1", "eg2-mrl-v1")
	if id1 != id2 || id1 == id3 || id1 == id4 || len(id1) != 36 {
		t.Fatalf("unexpected deterministic UUID behavior: %s %s %s %s", id1, id2, id3, id4)
	}

	idx, vals := EncodeBM25CodeSparseVector("MRLPrefix eg2_256 MRLPrefix")
	if len(idx) != 2 || len(vals) != 2 {
		t.Fatalf("expected 2 unique sparse terms, got %d", len(idx))
	}
}

func TestBuildEG2MRLPointStructAndPayloadIndexes(t *testing.T) {
	representationRevision := "sha256:" + strings.Repeat("3", 64)
	input := EG2MRLPointInput{
		ChunkID:                "c1dc531c-ca67-4ef8-8947-800da885a727",
		CandidateID:            "canon-123",
		PacketKey:              "pkt-123",
		WorkspaceID:            "parent-atlas",
		WorkspaceRevision:      "sha256:" + strings.Repeat("1", 64),
		SourceRevision:         "sha256:" + strings.Repeat("2", 64),
		SourcePath:             "services/go-retrieval-service/eg2_mrl_query.go",
		SourceRef:              "source-123",
		SymbolKind:             "function",
		ChunkHash:              "sha256:chunk",
		ByteStart:              0,
		ByteEnd:                512,
		EmbeddingRevision:      "eg2-trt-epcontext@sha256:abc",
		RepresentationID:       "eg2-recipe",
		RepresentationRevision: representationRevision,
		InputSHA256:            strings.Repeat("4", 64),
		IsCurrent:              true,
		Vector768:              makeSample768(),
		ContentForBM25:         "func MRLPrefix eg2_256",
	}
	pt, err := BuildEG2MRLPointStruct(input)
	if err != nil {
		t.Fatalf("BuildEG2MRLPointStruct err: %v", err)
	}
	vecs := pt.GetVectors().GetVectors().GetVectors()
	if vecs["eg2_256"] == nil || vecs["eg2_768"] == nil || vecs["bm25_code"] == nil {
		t.Fatalf("expected eg2_256, eg2_768, and bm25_code vectors")
	}
	if got := pt.GetPayload()["embedding_model"].GetStringValue(); got != "google/embeddinggemma-2" {
		t.Fatalf("projection model id = %q, want canonical EG2 id", got)
	}
	legacyAlias := input
	legacyAlias.EmbeddingModel = "embeddinggemma-2"
	if _, err := BuildEG2MRLPointStruct(legacyAlias); err == nil {
		t.Fatal("the noncanonical EG2 model alias must be rejected")
	}
	chunk := qdrantPointsToChunks([]*qdrantclient.ScoredPoint{{Id: pt.Id, Payload: pt.Payload}}, true)[0]
	if chunk.CandidateID != "canon-123" || chunk.SourceRef != "source-123" ||
		chunk.ContentHash != "sha256:chunk" || chunk.Kind != "function" ||
		chunk.RepresentationID != "eg2-recipe" || chunk.RepresentationRevision != representationRevision ||
		chunk.ModelRevision != input.EmbeddingRevision || chunk.InputSHA256 != input.InputSHA256 ||
		chunk.FilePath != "services/go-retrieval-service/eg2_mrl_query.go" {
		t.Fatalf("projection payload lost identity at the Go decoder: %+v", chunk)
	}
	scope := EG2MRLQueryParams{
		WorkspaceID: input.WorkspaceID, WorkspaceRevision: input.WorkspaceRevision,
		RepresentationID: input.RepresentationID, RepresentationRevision: input.RepresentationRevision,
		EmbeddingRevision: input.EmbeddingRevision,
	}
	point := &qdrantclient.ScoredPoint{Id: pt.Id, Payload: pt.Payload, Score: 0.9}
	projected, err := readEG2MRLProjectedIdentity(point, scope)
	if err != nil || projected.SourceID != input.ChunkID || projected.InputSHA256 != input.InputSHA256 {
		t.Fatalf("point should carry the original source key and input digest: %+v %v", projected, err)
	}
	server := &retrievalServer{} // Invalid inputs must fail before accessing PG18.
	if _, err := server.reconcileEG2MRLPoints(context.Background(), []*qdrantclient.ScoredPoint{point, point}, scope); err == nil || !strings.Contains(err.Error(), "DUPLICATE_POINT") {
		t.Fatalf("duplicate point must fail before querying PG18: %v", err)
	}
	bad := proto.CloneOf(point)
	bad.Id = qdrantclient.NewIDUUID("9cd9912c-92ec-4d7b-8fa6-e5c8d7e2a87d")
	if _, err := readEG2MRLProjectedIdentity(bad, scope); err == nil {
		t.Fatal("a substituted projection id must fail")
	}
	bad = proto.CloneOf(point)
	delete(bad.Payload, "input_truncated")
	if _, err := readEG2MRLProjectedIdentity(bad, scope); err == nil {
		t.Fatal("a missing truncation receipt must fail")
	}
	bad = proto.CloneOf(point)
	bad.Payload["embedding_model"] = qdrantclient.NewValueString("embeddinggemma-2")
	if _, err := readEG2MRLProjectedIdentity(bad, scope); err == nil {
		t.Fatal("a noncanonical model alias must fail")
	}
	scope.EmbeddingRevision = "otro"
	if _, err := readEG2MRLProjectedIdentity(point, scope); err == nil {
		t.Fatal("a different embedding recipe must fail")
	}

	if _, err := BuildEG2MRLPointStruct(EG2MRLPointInput{Vector768: makeSample768()}); err == nil {
		t.Fatalf("expected fail-closed error on missing canonical lineage fields")
	}
	input.RepresentationRevision = ""
	if _, err := BuildEG2MRLPointStruct(input); err == nil {
		t.Fatal("point without a representation revision must fail closed")
	}

	indexes := BuildEG2MRLPayloadIndexes("")
	if len(indexes) != 4 {
		t.Fatalf("expected 4 selective payload indexes, got %d", len(indexes))
	}
}

func TestApplyCanonicalFP32ScoresRequiresMatchingLineageAndSorts(t *testing.T) {
	digestA := strings.Repeat("a", 64)
	digestB := strings.Repeat("b", 64)
	chunks := []qdrantChunk{
		{ID: "point-b", ModelRevision: "eg2-r1", InputSHA256: digestB, Score: .99},
		{ID: "point-a", ModelRevision: "eg2-r1", InputSHA256: digestA, Score: .98},
	}
	scores := map[string]canonicalFP32Score{
		"point-a": {ModelRevision: "eg2-r1", InputSHA256: "sha256:" + digestA, Score: .8},
		"point-b": {ModelRevision: "eg2-r1", InputSHA256: digestB, Score: .9},
	}
	if err := applyCanonicalFP32Scores(chunks, scores); err != nil {
		t.Fatalf("matching canonical rows should score: %v", err)
	}
	if chunks[0].ID != "point-b" || chunks[0].Score != .9 || chunks[1].ID != "point-a" || chunks[1].Score != .8 {
		t.Fatalf("canonical scores/order not applied: %+v", chunks)
	}

	for name, mutate := range map[string]func([]qdrantChunk, map[string]canonicalFP32Score){
		"missing canonical row": func(_ []qdrantChunk, rows map[string]canonicalFP32Score) { delete(rows, "point-a") },
		"missing final row":     func(_ []qdrantChunk, rows map[string]canonicalFP32Score) { delete(rows, "point-b") },
		"model mismatch": func(_ []qdrantChunk, rows map[string]canonicalFP32Score) {
			row := rows["point-a"]
			row.ModelRevision = "other"
			rows["point-a"] = row
		},
		"input mismatch": func(_ []qdrantChunk, rows map[string]canonicalFP32Score) {
			row := rows["point-a"]
			row.InputSHA256 = digestB
			rows["point-a"] = row
		},
		"invalid score": func(_ []qdrantChunk, rows map[string]canonicalFP32Score) {
			row := rows["point-a"]
			row.Score = float32(math.NaN())
			rows["point-a"] = row
		},
	} {
		t.Run(name, func(t *testing.T) {
			candidates := []qdrantChunk{
				{ID: "point-a", ModelRevision: "eg2-r1", InputSHA256: digestA},
				{ID: "point-b", ModelRevision: "eg2-r1", InputSHA256: digestB},
			}
			rows := map[string]canonicalFP32Score{
				"point-a": {ModelRevision: "eg2-r1", InputSHA256: digestA, Score: .8},
				"point-b": {ModelRevision: "eg2-r1", InputSHA256: digestB, Score: .9},
			}
			mutate(candidates, rows)
			defer func() {
				if candidates[0].Score != 0 || candidates[1].Score != 0 {
					t.Fatal("failed batch must not publish partial scores")
				}
			}()
			if err := applyCanonicalFP32Scores(candidates, rows); err == nil {
				t.Fatal("unqualified canonical rescore must fail closed")
			}
		})
	}
}

func TestBuildEG2MRLRawQueriesPreserveScopesAndDeferFusion(t *testing.T) {
	params := EG2MRLQueryParams{
		Query768:               makeSample768(),
		WorkspaceID:            "workspace",
		WorkspaceRevision:      "sha256:" + strings.Repeat("1", 64),
		RepresentationID:       "eg2-recipe",
		RepresentationRevision: "sha256:" + strings.Repeat("3", 64),
		EmbeddingRevision:      "eg2-trt-epcontext@sha256:abc",
		ExtraFilters:           []*qdrantclient.Condition{qdrantclient.NewMatch("source_revision", "source-rev")},
	}
	dense, lexical, err := BuildEG2MRLRawQueries(params, "MRLPrefix graph")
	if err != nil {
		t.Fatal(err)
	}
	expected := &qdrantclient.Filter{Must: []*qdrantclient.Condition{
		qdrantclient.NewMatchBool("is_current", true),
		qdrantclient.NewMatch("workspace_id", params.WorkspaceID),
		qdrantclient.NewMatch("workspace_revision", params.WorkspaceRevision),
		qdrantclient.NewMatch("representation_id", params.RepresentationID),
		qdrantclient.NewMatch("representation_revision", params.RepresentationRevision),
		qdrantclient.NewMatch("embedding_revision", params.EmbeddingRevision),
		qdrantclient.NewMatch("embedding_schema", eg2MRLProjectionSchema),
		qdrantclient.NewMatchBool("is_superseded", false),
		params.ExtraFilters[0],
	}}
	if dense.GetCollectionName() != DefaultEG2MRLCollection || dense.GetUsing() != "eg2_768" ||
		dense.GetLimit() != 50 || len(dense.GetPrefetch()) != 1 || dense.GetPrefetch()[0].GetUsing() != "eg2_256" ||
		!proto.Equal(dense.GetFilter(), expected) || !proto.Equal(dense.GetPrefetch()[0].GetFilter(), expected) {
		t.Fatalf("unexpected raw dense request: %v", dense)
	}
	v768, _ := MRLPrefix(params.Query768, 768)
	if !proto.Equal(dense.GetQuery(), qdrantclient.NewQueryDense(v768)) {
		t.Fatal("dense request must produce one raw 768D score")
	}
	expected.Must = append(expected.Must, qdrantclient.NewMatch("sparse_tokenizer_revision", eg2SparseTokenizerRevision))
	indices, values := EncodeBM25CodeSparseVector("MRLPREFIX GRAPH")
	if lexical.GetCollectionName() != dense.GetCollectionName() || lexical.GetUsing() != "bm25_code" ||
		!proto.Equal(lexical.GetFilter(), expected) ||
		!proto.Equal(lexical.GetQuery(), qdrantclient.NewQuerySparse(indices, values)) {
		t.Fatalf("unexpected raw lexical request: %v", lexical)
	}
	if _, empty, err := BuildEG2MRLRawQueries(params, "..."); err != nil || empty != nil {
		t.Fatalf("tokenless query must omit sparse request: %v %v", empty, err)
	}
	params.EmbeddingRevision = ""
	if dense, lexical, err := BuildEG2MRLRawQueries(params, "graph"); err == nil || dense != nil || lexical != nil {
		t.Fatal("request without embedding recipe must fail closed")
	}
}

func TestBuildEG2Turbo8TwoPassQueriesAndCrosswalk(t *testing.T) {
	workspaceRevision := "sha256:" + strings.Repeat("a", 64)
	params := EG2Turbo8QueryParams{
		Query768:           makeSample768(),
		ProjectionRevision: "sha256:" + strings.Repeat("f", 64),
		WorkspaceID:        "workspace-1",
		WorkspaceRevision:  workspaceRevision,
		ExtraFilters:       []*qdrantclient.Condition{qdrantclient.NewMatch("source_revision", "sha256:source")},
		PrefilterLimit:     96,
		FinalLimit:         24,
	}
	prefilter, err := BuildEG2Turbo8PrefilterQuery(params)
	if err != nil {
		t.Fatal(err)
	}
	if prefilter.GetCollectionName() != DefaultEG2MRL512Turbo8Collection || prefilter.GetUsing() != "content" || prefilter.GetLimit() != 96 {
		t.Fatalf("unexpected MRL512 prefilter request: %v", prefilter)
	}
	query512 := prefilter.GetQuery().GetNearest().GetDense().GetData()
	if len(query512) != 512 {
		t.Fatalf("prefilter vector width=%d; want 512", len(query512))
	}
	if len(prefilter.GetFilter().GetMust()) != 5 || prefilter.GetFilter().GetMust()[3].GetField().GetKey() != "projection_revision" {
		t.Fatalf("expected representation, workspace, source, and projection revision filters: %v", prefilter.GetFilter())
	}
	if prefilter.GetFilter().GetMust()[0].GetField().GetKey() != "representation_id" {
		t.Fatal("prefilter must pin the EG2 MRL512 representation")
	}

	pointID := "0000136c-8cbb-4188-a860-28dce80d3b87"
	prefilterPoint := &qdrantclient.ScoredPoint{
		Id:    qdrantclient.NewID(pointID),
		Score: 0.7,
		Payload: qdrantclient.NewValueMap(map[string]any{
			"pg_id":                        pointID,
			"projection_input_owner":       "public.codebase_chunk_eg2_embeddings.embedding_fp32",
			"projection_input_precision":   "FP32",
			"mrl_transform_revision":       "eg2-mrl-prefix-l2-f32-v1",
			"mrl_parent_representation_id": eg2Semantic768RepresentationID,
			"representation_id":            eg2MRL512RepresentationID,
			"model_revision":               "eg2-r1",
			"input_sha256":                 strings.Repeat("d", 64),
			"source_revision":              "sha256:" + strings.Repeat("b", 64),
			"source_ref":                   "src/example.ts",
			"content_hash":                 strings.Repeat("b", 64),
			"workspace_id":                 params.WorkspaceID,
			"workspace_revision":           workspaceRevision,
			"projection_revision":          params.ProjectionRevision,
		}),
	}
	rescore, err := BuildEG2Turbo8RescoreQuery(params, []*qdrantclient.ScoredPoint{prefilterPoint})
	if err != nil {
		t.Fatal(err)
	}
	if rescore.GetCollectionName() != DefaultEG2Semantic768Turbo8Collection || rescore.GetUsing() != "content" || rescore.GetLimit() != 1 {
		t.Fatalf("unexpected 768D rescore request: %v", rescore)
	}
	if len(rescore.GetQuery().GetNearest().GetDense().GetData()) != 768 {
		t.Fatal("rescore query must preserve full semantic_768 dimension")
	}
	hasIDs := rescore.GetFilter().GetMust()[1].GetHasId().GetHasId()
	if len(hasIDs) != 1 || hasIDs[0].GetUuid() != pointID {
		t.Fatalf("rescore must be restricted to exact prefilter point IDs: %v", hasIDs)
	}
	fullPoint := &qdrantclient.ScoredPoint{
		Id:    qdrantclient.NewID(pointID),
		Score: 0.91,
		Payload: qdrantclient.NewValueMap(map[string]any{
			"pg_id":                      pointID,
			"projection_input_owner":     "public.codebase_chunk_eg2_embeddings.embedding_fp32",
			"projection_input_precision": "FP32",
			"representation_id":          eg2Semantic768RepresentationID,
			"model_revision":             "eg2-r1",
			"input_sha256":               strings.Repeat("d", 64),
			"source_revision":            "sha256:" + strings.Repeat("b", 64),
			"source_ref":                 "src/example.ts",
			"content_hash":               strings.Repeat("b", 64),
			"workspace_id":               params.WorkspaceID,
			"workspace_revision":         workspaceRevision,
			"projection_revision":        params.ProjectionRevision,
		}),
	}
	if err := ValidateEG2Turbo8CrosswalkWithProjectionRevision([]*qdrantclient.ScoredPoint{prefilterPoint}, []*qdrantclient.ScoredPoint{fullPoint}, params.WorkspaceID, workspaceRevision, params.ProjectionRevision); err != nil {
		t.Fatalf("matching cross-collection identity should pass: %v", err)
	}
	for _, key := range []string{"source_revision", "model_revision", "input_sha256"} {
		original := fullPoint.Payload[key]
		for _, both := range []bool{false, true} {
			delete(fullPoint.Payload, key)
			if both {
				delete(prefilterPoint.Payload, key)
			}
			err := ValidateEG2Turbo8CrosswalkWithProjectionRevision([]*qdrantclient.ScoredPoint{prefilterPoint}, []*qdrantclient.ScoredPoint{fullPoint}, params.WorkspaceID, workspaceRevision, params.ProjectionRevision)
			if err == nil {
				t.Fatalf("missing %s (both=%t) accepted", key, both)
			}
		}
		fullPoint.Payload[key], prefilterPoint.Payload[key] = original, original
	}
	fullPoint.Payload["content_hash"] = qdrantclient.NewValueString(strings.Repeat("c", 64))
	if err := ValidateEG2Turbo8Crosswalk([]*qdrantclient.ScoredPoint{prefilterPoint}, []*qdrantclient.ScoredPoint{fullPoint}, params.WorkspaceID, workspaceRevision); err == nil || !strings.Contains(err.Error(), "PAYLOAD_MISMATCH") {
		t.Fatalf("changed content identity must fail closed: %v", err)
	}
	fullPoint.Payload["content_hash"] = qdrantclient.NewValueString(strings.Repeat("b", 64))
	fullPoint.Payload["workspace_revision"] = qdrantclient.NewValueString("sha256:" + strings.Repeat("d", 64))
	if err := ValidateEG2Turbo8Crosswalk([]*qdrantclient.ScoredPoint{prefilterPoint}, []*qdrantclient.ScoredPoint{fullPoint}, params.WorkspaceID, workspaceRevision); err == nil {
		t.Fatal("stale workspace revision must fail closed")
	}
	if _, err := BuildEG2Turbo8RescoreQuery(params, []*qdrantclient.ScoredPoint{prefilterPoint, prefilterPoint}); err == nil {
		t.Fatal("duplicate prefilter point IDs must be rejected")
	}
}

func TestEG2Turbo8HydratedProjectionMustMatchCanonicalReadback(t *testing.T) {
	projected := qdrantChunk{
		SourceRef:         "repo/file.ts",
		ID:                "point-1",
		ContentHash:       strings.Repeat("a", 64),
		SourceRevision:    "",
		WorkspaceRevision: "",
	}
	canonical := qdrantChunk{
		SourceRef:         "repo/file.ts",
		ID:                "point-1",
		ContentHash:       strings.Repeat("a", 64),
		SourceRevision:    "sha256:" + strings.Repeat("b", 64),
		WorkspaceRevision: "sha256:" + strings.Repeat("c", 64),
	}
	if err := validateEG2Turbo8HydratedProjection(projected, canonical); err != nil {
		t.Fatalf("matching canonical content hash should pass when the projection omitted revision fields: %v", err)
	}
	wrongSource := projected
	wrongSource.SourceRef = "repo/other.ts"
	if err := validateEG2Turbo8HydratedProjection(wrongSource, canonical); err == nil {
		t.Fatal("projection source reference mismatch must fail closed")
	}
	projected.ContentHash = strings.Repeat("d", 64)
	if err := validateEG2Turbo8HydratedProjection(projected, canonical); err == nil {
		t.Fatal("projection content hash mismatch must fail closed")
	}
	projected.ContentHash = canonical.ContentHash
	projected.SourceRevision = "sha256:" + strings.Repeat("e", 64)
	if err := validateEG2Turbo8HydratedProjection(projected, canonical); err == nil {
		t.Fatal("non-null projection source revision mismatch must fail closed")
	}
}

func TestSplitCodeIdentifierUnicodeV1MatchesSK12Fixtures(t *testing.T) {
	fixturePath := filepath.Join("..", "..", "scripts", "atlas", "fixtures", "sk12-unicode-identifier-fixtures-v1.json")
	raw, err := os.ReadFile(fixturePath)
	if err != nil {
		t.Fatalf("read SK-12 fixture: %v", err)
	}
	var fixture struct {
		Cases []struct {
			Input    string   `json:"input"`
			Expected []string `json:"expected"`
		} `json:"cases"`
	}
	if err := json.Unmarshal(raw, &fixture); err != nil {
		t.Fatalf("parse SK-12 fixture: %v", err)
	}
	if len(fixture.Cases) == 0 {
		t.Fatal("expected non-empty SK-12 fixture cases")
	}
	for _, tc := range fixture.Cases {
		got := SplitCodeIdentifierUnicodeV1(tc.Input)
		if !reflect.DeepEqual(got, tc.Expected) {
			t.Fatalf("SK-12 mismatch for %q: got %v, want %v", tc.Input, got, tc.Expected)
		}
	}
	idx, vals := EncodeBM25CodeSplitSparseVectorV1("parseJSONPayload naïve_Bayes")
	if len(idx) == 0 || len(idx) != len(vals) {
		t.Fatalf("expected non-empty split sparse vector, got idx=%d vals=%d", len(idx), len(vals))
	}
}
