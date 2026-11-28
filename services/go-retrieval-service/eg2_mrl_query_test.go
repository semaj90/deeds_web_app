package main

import (
	"math"
	"testing"
)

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

	id1 := DeterministicEG2PointUUID("chunk-1", "sha256:rev1", "eg2-mrl-v1")
	id2 := DeterministicEG2PointUUID("chunk-1", "sha256:rev1", "eg2-mrl-v1")
	id3 := DeterministicEG2PointUUID("chunk-1", "sha256:rev2", "eg2-mrl-v1")
	if id1 != id2 || id1 == id3 || len(id1) != 36 {
		t.Fatalf("unexpected deterministic UUID behavior: id1=%s id2=%s id3=%s", id1, id2, id3)
	}

	idx, vals := EncodeBM25CodeSparseVector("MRLPrefix eg2_256 MRLPrefix")
	if len(idx) != 2 || len(vals) != 2 {
		t.Fatalf("expected 2 unique sparse terms, got %d", len(idx))
	}
}

func TestBuildEG2MRLPointStructAndPayloadIndexes(t *testing.T) {
	pt, err := BuildEG2MRLPointStruct(EG2MRLPointInput{
		ChunkID:           "chunk-123",
		PacketKey:         "pkt-123",
		WorkspaceID:       "parent-atlas",
		WorkspaceRevision: "sha256:ws",
		SourceRevision:    "sha256:src",
		SourcePath:        "services/go-retrieval-service/eg2_mrl_query.go",
		ChunkHash:         "sha256:chunk",
		ByteStart:         0,
		ByteEnd:           512,
		EmbeddingRevision: "eg2-trt-epcontext@sha256:abc",
		IsCurrent:         true,
		Vector768:         makeSample768(),
		ContentForBM25:    "func MRLPrefix eg2_256",
	})
	if err != nil {
		t.Fatalf("BuildEG2MRLPointStruct err: %v", err)
	}
	vecs := pt.GetVectors().GetVectors().GetVectors()
	if vecs["eg2_256"] == nil || vecs["eg2_768"] == nil || vecs["bm25_code"] == nil {
		t.Fatalf("expected eg2_256, eg2_768, and bm25_code vectors")
	}

	if _, err := BuildEG2MRLPointStruct(EG2MRLPointInput{Vector768: makeSample768()}); err == nil {
		t.Fatalf("expected fail-closed error on missing canonical lineage fields")
	}

	indexes := BuildEG2MRLPayloadIndexes("")
	if len(indexes) != 4 {
		t.Fatalf("expected 4 selective payload indexes, got %d", len(indexes))
	}
}
