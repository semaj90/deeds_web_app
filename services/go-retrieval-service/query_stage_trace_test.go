package main

import (
	"encoding/json"
	"strings"
	"testing"

	pb "github.com/deeds-web-app/services/go-retrieval-service/proto/retrieval"
)

func TestBuildCodebaseStageTrace(t *testing.T) {
	trace := buildCodebaseStageTrace("codebase_chunks_768", "content", 3, false)
	if trace.QdrantCollection != "codebase_chunks_768" {
		t.Fatalf("unexpected collection: %s", trace.QdrantCollection)
	}
	if len(trace.DensePrefetchVectors) != 2 || trace.DensePrefetchVectors[0] != "content" || trace.DensePrefetchVectors[1] != "signature" {
		t.Fatalf("unexpected prefetch vectors: %+v", trace.DensePrefetchVectors)
	}
	if trace.QdrantBM25BranchActive {
		t.Fatal("expected QdrantBM25BranchActive=false")
	}
	if trace.RRFUsed {
		t.Fatal("expected RRFUsed=false (SearchRuntime owns cross-lane RRF fusion)")
	}
	if trace.PGReconciledCount != nil || trace.GraphExpansionCount != 0 {
		t.Fatalf("unexpected counts: %+v", trace)
	}

	raw, err := json.Marshal(trace)
	if err != nil {
		t.Fatalf("marshal error: %v", err)
	}
	if strings.Contains(string(raw), "embedding") || strings.Contains(string(raw), "query_text") {
		t.Fatalf("sensitive field leaked in trace: %s", string(raw))
	}
	if !strings.Contains(string(raw), `"pg_reconciled_count":null`) {
		t.Fatalf("unproven reconciliation count must be null: %s", string(raw))
	}
}

func TestBuildCodebasePrefetchQueries(t *testing.T) {
	vec := []float32{0.1, 0.2}
	denseOnly := buildCodebasePrefetchQueries("content", "signature", vec, "drizzle schema", false, 30)
	if len(denseOnly) != 2 {
		t.Fatalf("expected 2 prefetches when bm25 disabled, got %d", len(denseOnly))
	}
	withBM25 := buildCodebasePrefetchQueries("content", "signature", vec, "drizzle schema", true, 30)
	if len(withBM25) != 3 || withBM25[2].GetUsing() != "code_text" {
		t.Fatalf("expected 3rd code_text BM25 prefetch when enabled, got %+v", withBM25)
	}
}

func TestBuildCodebaseStageTraceWithCounts(t *testing.T) {
	trace := buildCodebaseStageTraceWithCounts("atlas_codebase_eg2_mrl_v1", "content:512->content:768", 3, false, nil)
	if trace.PGReconciledCount != nil {
		t.Fatal("missing per-candidate evidence must not produce a reconciliation count")
	}
}

func TestCountPGReconciledRequiresExplicitStatuses(t *testing.T) {
	qualified := &pb.CodebaseChunk{CanonicalLineageStatus: "QUALIFIED"}
	review := &pb.CodebaseChunk{CanonicalLineageStatus: "REVIEW_REQUIRED"}
	count := countPGReconciledChunks([]*pb.CodebaseChunk{qualified, review})
	if count == nil || *count != 1 {
		t.Fatal("expected one qualified candidate")
	}
	if countPGReconciledChunks([]*pb.CodebaseChunk{qualified, {CandidateId: "looks-qualified"}}) != nil {
		t.Fatal("populated fields without a status must stay unknown")
	}
}
