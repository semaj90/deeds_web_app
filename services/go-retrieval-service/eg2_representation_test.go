package main

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	pb "github.com/deeds-web-app/services/go-retrieval-service/proto/retrieval"
	sharedpb "github.com/deeds-web-app/services/go-retrieval-service/proto/shared"
)

func TestGRPCSearchCodebaseSourceScopeFailsClosed(t *testing.T) {
	s := &retrievalServer{cfg: config{}}
	rev := "sha256:" + strings.Repeat("a", 64)
	wsRev := "sha256:" + strings.Repeat("c", 64)
	// Source refs without workspace identity are refused before any search.
	_, err := s.SearchCodebase(context.Background(), &pb.CodebaseSearchRequest{Query: "needle", SourceRefs: []string{"src/a.ts"}})
	if err == nil || !strings.Contains(err.Error(), "GO_RETRIEVAL_SOURCE_SCOPE_INVALID") {
		t.Fatalf("source scope without workspace must be refused, got %v", err)
	}
	// An incomplete per-source revision map is refused.
	_, err = s.SearchCodebase(context.Background(), &pb.CodebaseSearchRequest{
		Query:              "needle",
		SourceRefs:         []string{"src/a.ts", "src/b.ts"},
		SourceRevisionByRef: map[string]string{"src/a.ts": rev},
		AtlasContext:       &sharedpb.AtlasRequestContextV2{WorkspaceId: "workspace", WorkspaceRevision: wsRev},
	})
	if err == nil || !strings.Contains(err.Error(), "GO_RETRIEVAL_SOURCE_SCOPE_INVALID") {
		t.Fatalf("incomplete revision map must be refused, got %v", err)
	}
}

func TestCodebaseSourceScopeFiltersAcceptExactScope(t *testing.T) {
	rev := "sha256:" + strings.Repeat("a", 64)
	wsRev := "sha256:" + strings.Repeat("c", 64)
	filters, ok := codebaseSourceScopeFilters([]string{"src/a.ts"}, map[string]string{"src/a.ts": rev}, "workspace", wsRev, "")
	if !ok || len(filters) != 3 {
		t.Fatalf("exact one-source scope must yield three narrowing filters, got ok=%v n=%d", ok, len(filters))
	}
	if _, ok := codebaseSourceScopeFilters([]string{"src/a.ts"}, nil, "", wsRev, rev); ok {
		t.Fatalf("empty workspace id must be refused")
	}
}

func TestGRPCSearchCodebaseProjectionBindingParity(t *testing.T) {
	const eg2 = "embeddinggemma2-trt-rtx-code-retrieval-doc-v1"
	const missing = "EG2_TURBO8_MRL512_PROJECTION_BINDING_MISSING"
	s := &retrievalServer{cfg: config{DataEnvironment: "workstation", EmbeddingRepresentation: eg2}}
	req := &pb.CodebaseSearchRequest{Query: "needle", RepresentationId: eg2}

	// Unbound projection is refused with the typed failure (same as HTTP).
	if _, failure := s.searchCodebase(context.Background(), req, nil, ""); failure != missing {
		t.Fatalf("unbound gRPC projection must yield %s, got %q", missing, failure)
	}

	// A projection revision set on the request must clear the binding gate.
	// Downstream execution needs live clients, so a panic here is tolerated: the
	// gate itself is what this test asserts.
	bound := &pb.CodebaseSearchRequest{Query: "needle", RepresentationId: eg2, ProjectionRevision: "sha256:" + strings.Repeat("d", 64)}
	failure := ""
	func() {
		defer func() { _ = recover() }()
		_, failure = s.searchCodebase(context.Background(), bound, nil, bound.GetProjectionRevision())
	}()
	if failure == missing {
		t.Fatalf("gRPC projection revision was not passed through; still %s", missing)
	}
}

func TestGRPCSearchCodebaseUnaryReturnsResponseWithoutDroppingReceipt(t *testing.T) {
	const eg2 = "embeddinggemma2-trt-rtx-code-retrieval-doc-v1"
	s := &retrievalServer{cfg: config{DataEnvironment: "workstation", EmbeddingRepresentation: eg2}}
	req := &pb.CodebaseSearchRequest{Query: "needle", RepresentationId: eg2}
	_, err := s.SearchCodebase(context.Background(), req)
	if err == nil {
		t.Fatalf("typed failure must surface as a gRPC status, got OK")
	}
	if !strings.Contains(err.Error(), "EG2_TURBO8_MRL512_PROJECTION_BINDING_MISSING") {
		t.Fatalf("gRPC status must carry the typed failure code, got %v", err)
	}
}

func TestResolveRepresentationEG2(t *testing.T) {
	id, entry, reason := resolveRepresentation("embeddinggemma2_768")
	if id != "embeddinggemma2_768" || !entry.queryEncoder || entry.dimension != 768 || reason != "" {
		t.Fatalf("unexpected EG2 resolution: id=%s entry=%+v reason=%s", id, entry, reason)
	}

	id2, entry2, reason2 := resolveRepresentation("embeddinggemma2-trt-rtx-code-retrieval-doc-v1")
	if id2 != "embeddinggemma2-trt-rtx-code-retrieval-doc-v1" || !entry2.queryEncoder || reason2 != "" {
		t.Fatalf("unexpected EG2 TRT-RTX resolution: id=%s entry=%+v reason=%s", id2, entry2, reason2)
	}

	id3, entry3, reason3 := resolveRepresentation("semantic_768_eg2_trt_rtx_v1")
	if id3 != defaultRepresentationID || !entry3.queryEncoder || !isEmbeddingGemma2RepresentationID("semantic_768_eg2_trt_rtx_v1") || reason3 != "REPRESENTATION_NOT_QUERY_EXECUTABLE:semantic_768_eg2_trt_rtx_v1" {
		t.Fatalf("stored EG2 identity must be recognized and fail closed: id=%s entry=%+v reason=%s", id3, entry3, reason3)
	}
}

func TestHTTPCodebaseSearchRejectsUnboundSourceScope(t *testing.T) {
	s := &retrievalServer{}
	for _, body := range []string{
		`{"query":"needle","source_refs":[]}`,
		`{"query":"needle","source_refs":["src/a.ts"]}`,
		`{"query":"needle","source_refs":[" src/a.ts"],"atlas_context":{"workspace_id":"workspace","workspace_revision":"revision","source_revision":"source"}}`,
	} {
		req := httptest.NewRequest(http.MethodPost, "/search/codebase", strings.NewReader(body))
		res := httptest.NewRecorder()
		s.httpSearchCodebase(res, req)
		if res.Code != http.StatusForbidden || !strings.Contains(res.Body.String(), "GO_RETRIEVAL_SOURCE_SCOPE_INVALID") {
			t.Fatalf("unbound source filter should fail before embedding, got %d %s", res.Code, res.Body.String())
		}
	}
}

func TestHTTPCodebaseSearchAcceptsExactMultiSourceRevisionMapBeforeBackend(t *testing.T) {
	s := &retrievalServer{}
	body := `{"query":"needle","source_refs":["src/a.ts","src/b.ts"],"source_revision_by_ref":{"src/a.ts":"sha256:` + strings.Repeat("a", 64) + `","src/b.ts":"sha256:` + strings.Repeat("b", 64) + `"},"atlas_context":{"workspace_id":"workspace","workspace_revision":"sha256:` + strings.Repeat("c", 64) + `","source_revision":""}}`
	req := httptest.NewRequest(http.MethodPost, "/search/codebase", strings.NewReader(body))
	res := httptest.NewRecorder()
	s.httpSearchCodebase(res, req)
	if res.Code == http.StatusForbidden || strings.Contains(res.Body.String(), "GO_RETRIEVAL_SOURCE_SCOPE_INVALID") {
		t.Fatalf("an exact per-source revision map should pass scope validation, got %d %s", res.Code, res.Body.String())
	}
}

func TestHTTPCodebaseSearchRejectsIncompleteMultiSourceRevisionMap(t *testing.T) {
	s := &retrievalServer{}
	body := `{"query":"needle","source_refs":["src/a.ts","src/b.ts"],"source_revision_by_ref":{"src/a.ts":"sha256:` + strings.Repeat("a", 64) + `"},"atlas_context":{"workspace_id":"workspace","workspace_revision":"sha256:` + strings.Repeat("c", 64) + `","source_revision":""}}`
	req := httptest.NewRequest(http.MethodPost, "/search/codebase", strings.NewReader(body))
	res := httptest.NewRecorder()
	s.httpSearchCodebase(res, req)
	if res.Code != http.StatusForbidden || !strings.Contains(res.Body.String(), "GO_RETRIEVAL_SOURCE_SCOPE_INVALID") {
		t.Fatalf("an incomplete per-source revision map must be rejected, got %d %s", res.Code, res.Body.String())
	}
}

func TestHTTPCodebaseSearchRequiresRegisteredProjectionRevision(t *testing.T) {
	s := &retrievalServer{}
	req := httptest.NewRequest(http.MethodPost, "/search/codebase", strings.NewReader(
		`{"query":"needle","representation_id":"embeddinggemma2-trt-rtx-code-retrieval-doc-v1"}`,
	))
	res := httptest.NewRecorder()
	s.httpSearchCodebase(res, req)
	if res.Code != http.StatusServiceUnavailable || !strings.Contains(res.Body.String(), "EG2_TURBO8_MRL512_PROJECTION_BINDING_MISSING") {
		t.Fatalf("unbound projection must be refused before query execution, got %d %s", res.Code, res.Body.String())
	}
}

func TestHTTPCodebaseSearchRejectsUnqualifiedStoredEG2Representation(t *testing.T) {
	s := &retrievalServer{}
	req := httptest.NewRequest(http.MethodPost, "/search/codebase", strings.NewReader(
		`{"query":"needle","representation_id":"semantic_768_eg2_trt_rtx_v1"}`,
	))
	res := httptest.NewRecorder()
	s.httpSearchCodebase(res, req)
	if res.Code != http.StatusServiceUnavailable || !strings.Contains(res.Body.String(), "EG2_QUERY_REPRESENTATION_UNAVAILABLE") {
		t.Fatalf("unqualified stored EG2 rows must not fall through to semantic_768, got %d %s", res.Code, res.Body.String())
	}
}

func TestEmbedEG2(t *testing.T) {
	const formatted = "task: code retrieval | query: search runtime"
	const rtxProvider = "NvTensorRTRTXExecutionProvider"
	manifest := strings.Repeat("b", 64)
	workerSource := strings.Repeat("c", 64)
	for _, tc := range []struct {
		name, expectedError string
	}{
		{"matching worker", ""},
		{"unpinned worker", "EG2_QUERY_WORKER_ARTIFACT_PIN_MISSING"},
		{"different artifact", "EG2_QUERY_WORKER_ARTIFACT_MISMATCH"},
		{"missing worker source", "EG2_QUERY_WORKER_ARTIFACT_MISMATCH"},
		{"cpu fallback", "EG2_QUERY_WORKER_RTX_POLICY_MISMATCH"},
		{"expired lease", "EG2_QUERY_WORKER_LEASE_INVALID"},
		{"foreign lease", "EG2_QUERY_WORKER_LEASE_INVALID"},
		{"lease rollover", "EG2_QUERY_WORKER_LEASE_CHANGED"},
		{"restarted worker", "EG2_QUERY_WORKER_IDENTITY_CHANGED"},
		{"changed worker source", "EG2_QUERY_WORKER_IDENTITY_CHANGED"},
		{"wrong input", "EG2_QUERY_INPUT_RECEIPT_MISMATCH"},
		{"truncated input", "EG2_QUERY_INPUT_RECEIPT_MISMATCH"},
		{"nonunit vector", "EG2_QUERY_VECTOR_NOT_UNIT_NORMALIZED"},
		{"wrong prefix", "EG2_QUERY_PREFIX_MISMATCH"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if tc.name == "unpinned worker" || tc.name == "wrong prefix" ||
					(r.Method == http.MethodPost && (tc.name == "different artifact" || tc.name == "cpu fallback")) {
					t.Error("refused input or worker sent an unexpected request")
					w.WriteHeader(http.StatusBadRequest)
					return
				}
				if r.URL.Path == "/health" && r.Method == http.MethodGet {
					hash := manifest
					workerSourceValue := any(workerSource)
					if tc.name == "different artifact" {
						hash = strings.Repeat("a", 64)
					}
					if tc.name == "missing worker source" {
						workerSourceValue = nil
					}
					leaseWorker := "runtime-a"
					if tc.name == "foreign lease" {
						leaseWorker = "runtime-b"
					}
					_ = json.NewEncoder(w).Encode(map[string]any{
						"status": "ok", "model_id": "eg2-fixture", "instance_id": "runtime-a",
						"gpu_lease_valid": tc.name != "expired lease", "gpu_worker_instance_id": leaseWorker,
						"gpu_lease_id": "lease-a", "gpu_lease_generation": 3, "gpu_identity": "GPU-fixture",
						"artifact_manifest_sha256": hash, "worker_source_sha256": workerSourceValue, "max_tokens": 512,
						"requested_providers": []string{rtxProvider}, "providers": []string{rtxProvider, "CPUExecutionProvider"},
						"fallback_to_cpu": tc.name == "cpu fallback", "fallback_used": false,
					})
					return
				}
				if r.URL.Path != "/embed" || r.Method != http.MethodPost {
					t.Errorf("unexpected request: %s %s", r.Method, r.URL.Path)
					w.WriteHeader(http.StatusNotFound)
					return
				}
				var body struct {
					Texts         []string `json:"texts"`
					RejectOver    bool     `json:"reject_over_context"`
					Manifest      string   `json:"expected_artifact_manifest_sha256"`
					WorkerSource  string   `json:"expected_worker_source_sha256"`
					ExpectedRunID string   `json:"expected_instance_id"`
				}
				if err := json.NewDecoder(r.Body).Decode(&body); err != nil || len(body.Texts) != 1 || body.Texts[0] != formatted ||
					!body.RejectOver || body.Manifest != manifest || body.WorkerSource != workerSource || body.ExpectedRunID != "runtime-a" {
					t.Errorf("invalid pinned query: %+v (%v)", body, err)
					w.WriteHeader(http.StatusBadRequest)
					return
				}
				vector := make([]float32, 768)
				vector[0] = 1
				response := map[string]any{
					"model_id": "eg2-fixture", "instance_id": "runtime-a", "artifact_manifest_sha256": manifest,
					"gpu_lease_id": "lease-a", "gpu_lease_generation": 3, "gpu_identity": "GPU-fixture",
					"worker_source_sha256": workerSource,
					"count": 1, "input_sha256": []string{fmt.Sprintf("%x", sha256.Sum256([]byte(formatted)))},
					"max_tokens": 512, "token_counts": []int{8}, "truncated_count": 0,
					"embeddings": map[string]any{"768": [][]float32{vector}},
				}
				switch tc.name {
				case "lease rollover":
					response["gpu_lease_generation"] = 4
				case "restarted worker":
					response["instance_id"] = "runtime-b"
				case "changed worker source":
					response["worker_source_sha256"] = strings.Repeat("d", 64)
				case "wrong input":
					response["input_sha256"] = []string{strings.Repeat("c", 64)}
				case "truncated input":
					response["truncated_count"] = 1
				case "nonunit vector":
					vector[0] = 2
				}
				_ = json.NewEncoder(w).Encode(response)
			}))
			defer srv.Close()
			s := &retrievalServer{cfg: config{EG2EmbedServiceURL: srv.URL, EG2EmbedModelID: "eg2-fixture",
				EG2EmbedModelRevision: "eg2-recipe", EG2EmbedArtifactManifestSHA256: manifest}, httpClient: srv.Client()}
			query := "search runtime"
			if tc.name == "unpinned worker" {
				s.cfg.EG2EmbedArtifactManifestSHA256 = ""
			}
			if tc.name == "wrong prefix" {
				query = "task: search result | query: " + query
			}
			got, err := s.embedEG2(context.Background(), query, true)
			if tc.expectedError != "" {
				if got != nil || err == nil || !strings.Contains(err.Error(), tc.expectedError) {
					t.Fatalf("expected %s, got vector length %d and %v", tc.expectedError, len(got), err)
				}
				return
			}
			if err != nil || len(got) != 768 {
				t.Fatalf("expected 768D output, got %d dims and %v", len(got), err)
			}
		})
	}
}
