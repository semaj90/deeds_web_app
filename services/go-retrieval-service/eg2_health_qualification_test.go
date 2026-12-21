package main

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"

	pb "github.com/deeds-web-app/services/go-retrieval-service/proto/retrieval"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/redis/go-redis/v9"
)

func TestWorkstationHealthUsesSelectedWorkerOnly(t *testing.T) {
	manifest := strings.Repeat("c", 64)
	var calls atomic.Int32
	worker := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		if r.URL.Path != "/health" || r.Method != "GET" {
			t.Errorf("unexpected probe %s", r.URL.Path)
		}
		_ = json.NewEncoder(w).Encode(map[string]any{
			"status": "ok", "model_id": "cpu", "instance_id": "cpu:1", "max_tokens": 512,
			"artifact_manifest_sha256": manifest, "worker_source_sha256": strings.Repeat("a", 64),
			"requested_providers": []string{"CPUExecutionProvider"}, "providers": []string{"CPUExecutionProvider"},
			"fallback_used": false,
		})
	}))
	defer worker.Close()
	pool, err := pgxpool.New(context.Background(), "postgres://fixture@127.0.0.1:1/fixture?connect_timeout=1")
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	rdb := redis.NewClient(&redis.Options{Addr: "127.0.0.1:1", MaxRetries: -1})
	defer rdb.Close()
	s := &retrievalServer{pool: pool, rdb: rdb, httpClient: worker.Client(), cfg: config{
		DataEnvironment: "workstation", EmbeddingRepresentation: "embeddinggemma2_768",
		EmbeddingBaseURL: worker.URL + "/legacy", EG2EmbedServiceURL: worker.URL,
		EG2EmbedModelID: "cpu", EG2EmbedModelRevision: "cpu-r1", EG2EmbedArtifactManifestSHA256: manifest,
	}}
	res := httptest.NewRecorder()
	s.httpHealth(res, httptest.NewRequest("GET", "/health", nil))
	var report struct {
		Worker struct {
			Representation string
			Ready          bool
		} `json:"eg2_search"`
		Code struct {
			Ready  bool
			Reason string
		} `json:"codebase_search"`
	}
	if err := json.Unmarshal(res.Body.Bytes(), &report); err != nil {
		t.Fatal(err)
	}
	if calls.Load() != 1 || !report.Worker.Ready || report.Worker.Representation != "embeddinggemma2_768" ||
		report.Code.Ready || report.Code.Reason != "EG2_QUERY_DOCUMENT_RECIPE_UNQUALIFIED" || res.Code != 503 {
		t.Fatalf("wrong readiness: %+v, calls=%d", report, calls.Load())
	}
	// Once the CPU query lane receipt is verified, /health must report per-request projection revision requirement
	// instead of a misleading missing-registry-binding error (request-time search still refuses empty projection_revision).
	s.cfg.EG2EmbedArtifactManifestSHA256 = eg2CPUQueryEvaluatedWorkerManifestSHA256
	s.cfg.EG2CPUQueryCompatReceiptSHA256 = eg2CPUQueryCompatReceiptSHA256Pinned
	s.cfg.EG2CPUQueryDocumentModelRevision = eg2CPUQueryEvaluatedDocumentRevision
	s.cfg.EG2CPUQueryReceiptVerified = true
	manifest = eg2CPUQueryEvaluatedWorkerManifestSHA256
	resQualified := httptest.NewRecorder()
	s.httpHealth(resQualified, httptest.NewRequest("GET", "/health", nil))
	var reportQualified struct {
		Code struct {
			Ready  bool
			Reason string
		} `json:"codebase_search"`
	}
	if err := json.Unmarshal(resQualified.Body.Bytes(), &reportQualified); err != nil {
		t.Fatal(err)
	}
	if reportQualified.Code.Ready || reportQualified.Code.Reason != "PROJECTION_REVISION_REQUIRED_PER_REQUEST" {
		t.Fatalf("qualified /health must report PROJECTION_REVISION_REQUIRED_PER_REQUEST, got %+v", reportQualified)
	}
	manifest = strings.Repeat("c", 64)
	s.cfg.EG2EmbedArtifactManifestSHA256 = manifest
	s.cfg.EG2CPUQueryCompatReceiptSHA256 = ""
	s.cfg.EG2CPUQueryDocumentModelRevision = ""
	s.cfg.EG2CPUQueryReceiptVerified = false
	if _, reason := s.searchCodebase(context.Background(), &pb.CodebaseSearchRequest{Query: "test"}, nil, "sha256:"+manifest); reason != "EG2_QUERY_DOCUMENT_RECIPE_UNQUALIFIED" || calls.Load() != 2 {
		t.Fatalf("CPU challenger used RTX collections: %q", reason)
	}
	s.cfg.EmbeddingRepresentation = eg2TRTRepresentationID
	s.cfg.EG2EmbedModelRevision = eg2StoredRTXRepresentationID
	if ready, _ := s.probeEG2Health(context.Background()); ready || calls.Load() != 2 {
		t.Fatal("representation ID was accepted as a model revision")
	}
	s.cfg.EG2EmbedModelRevision = "eg2-trt-epcontext@sha256:" + manifest
	h, err := s.Health(context.Background(), &pb.HealthRequest{})
	if err != nil || h.GetEmbeddingServiceUp() || calls.Load() != 3 {
		t.Fatal("RTX gRPC health accepted a CPU worker or probed legacy")
	}
	_, reason := s.searchCodebase(context.Background(), &pb.CodebaseSearchRequest{Query: "test"}, nil, "sha256:"+manifest)
	if reason != "EG2_WORKSPACE_BINDING_REQUIRED" || calls.Load() != 3 {
		t.Fatal("missing workspace should be rejected before any worker call")
	}
}

func TestEG2HealthRequiresPinnedRTXWorker(t *testing.T) {
	manifest := strings.Repeat("a", 64)
	workerSource := strings.Repeat("c", 64)
	for _, tc := range []struct {
		name     string
		pins     bool
		fallback bool
		model    string
		want     bool
	}{
		{"missing pins", false, false, "eg2", false},
		{"wrong model", true, false, "other", false},
		{"cpu fallback", true, true, "eg2", false},
		{"qualified worker", true, false, "eg2", true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			calls := 0
			worker := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				calls++
				_ = json.NewEncoder(w).Encode(map[string]any{
					"status": "ok", "model_id": tc.model, "instance_id": "instance:1",
					"gpu_lease_valid": true, "gpu_worker_instance_id": "instance:1",
					"gpu_lease_id": "lease-a", "gpu_lease_generation": 1, "gpu_identity": "GPU-fixture",
					"artifact_manifest_sha256": manifest, "worker_source_sha256": workerSource, "max_tokens": 512,
					"requested_providers": []string{"NvTensorRTRTXExecutionProvider"},
					"providers":           []string{"NvTensorRTRTXExecutionProvider"},
					"fallback_to_cpu":     tc.fallback, "fallback_used": false,
				})
			}))
			defer worker.Close()
			cfg := config{EG2EmbedServiceURL: worker.URL, EG2EmbedModelID: "eg2"}
			if tc.pins {
				cfg.EG2EmbedModelRevision = "revision:1"
				cfg.EG2EmbedArtifactManifestSHA256 = manifest
			}
			s := &retrievalServer{cfg: cfg, httpClient: worker.Client()}
			ready, _ := s.probeEG2Health(context.Background())
			if ready != tc.want {
				t.Fatalf("ready=%v, want %v", ready, tc.want)
			}
			if !tc.pins && calls != 0 {
				t.Fatal("unpinned worker was contacted")
			}
		})
	}
}

func TestCPUQueryLaneQualifiedRequiresPinnedReceiptAndRTXDocumentRevision(t *testing.T) {
	manifest := eg2CPUQueryEvaluatedWorkerManifestSHA256
	good := config{
		DataEnvironment: "workstation", EmbeddingRepresentation: "embeddinggemma2_768",
		EG2EmbedArtifactManifestSHA256:   manifest,
		EG2CPUQueryCompatReceiptSHA256:   eg2CPUQueryCompatReceiptSHA256Pinned,
		EG2CPUQueryDocumentModelRevision: eg2CPUQueryEvaluatedDocumentRevision,
		EG2CPUQueryReceiptVerified:       true,
	}
	if !cpuQueryLaneQualified(good) {
		t.Fatal("fully pinned CPU query lane was refused")
	}
	cases := map[string]func(c *config){
		"no receipt":            func(c *config) { c.EG2CPUQueryCompatReceiptSHA256 = "" },
		"wrong receipt":         func(c *config) { c.EG2CPUQueryCompatReceiptSHA256 = strings.Repeat("0", 64) },
		"no worker pin":         func(c *config) { c.EG2EmbedArtifactManifestSHA256 = "" },
		"no document revision":  func(c *config) { c.EG2CPUQueryDocumentModelRevision = "" },
		"stored id as revision": func(c *config) { c.EG2CPUQueryDocumentModelRevision = eg2StoredRTXRepresentationID },
		"RTX lane is not CPU":   func(c *config) { c.EmbeddingRepresentation = eg2TRTRepresentationID },
		"not workstation":       func(c *config) { c.DataEnvironment = "production" },
		"other valid CPU sha":   func(c *config) { c.EG2EmbedArtifactManifestSHA256 = strings.Repeat("c", 64) },
		"other valid RTX sha": func(c *config) {
			c.EG2CPUQueryDocumentModelRevision = "eg2-trt-epcontext@sha256:" + strings.Repeat("d", 64)
		},
		"CPU sha as RTX": func(c *config) {
			c.EG2CPUQueryDocumentModelRevision = "eg2-trt-epcontext@sha256:" + eg2CPUQueryEvaluatedWorkerManifestSHA256
		},
		"wrong revision prefix": func(c *config) { c.EG2CPUQueryDocumentModelRevision = "eg2-cpu@sha256:" + strings.Repeat("d", 64) },
		"legal ai environment":  func(c *config) { c.DataEnvironment = "legal_ai" },
		"receipt not verified":  func(c *config) { c.EG2CPUQueryReceiptVerified = false },
	}
	for name, mutate := range cases {
		c := good
		mutate(&c)
		if cpuQueryLaneQualified(c) {
			t.Errorf("%s: lane was admitted", name)
		}
	}
}

func TestCPUQueryLaneStillRefusedWithoutReceipt(t *testing.T) {
	s := &retrievalServer{cfg: config{DataEnvironment: "workstation", EmbeddingRepresentation: "embeddinggemma2_768"}}
	_, err := s.qdrantSearchEG2Turbo8Codebase(context.Background(), nil, nil, nil, nil, "", "", "", eg2Turbo8RepresentationBindings{Full: "sha256:" + strings.Repeat("a", 64), MRL: "sha256:" + strings.Repeat("b", 64)}, 5)
	if err == nil || !strings.Contains(err.Error(), "EG2_QUERY_DOCUMENT_RECIPE_UNQUALIFIED") {
		t.Fatalf("unpinned CPU lane reached Qdrant: %v", err)
	}
}

func TestCPUQueryReceiptArtifactVerification(t *testing.T) {
	real := filepath.Join("..", "..", "docs", "reports", "eg2-cpu-query-compat-receipt-v2.json")
	cfg := config{
		EG2EmbedArtifactManifestSHA256:   eg2CPUQueryEvaluatedWorkerManifestSHA256,
		EG2CPUQueryDocumentModelRevision: eg2CPUQueryEvaluatedDocumentRevision,
	}
	// Byte stability: the committed file must hash to the pinned digest.
	if err := verifyCPUQueryReceiptArtifact(real, eg2CPUQueryCompatReceiptSHA256Pinned, cfg); err != nil {
		t.Fatalf("committed receipt does not verify: %v", err)
	}
	if err := verifyCPUQueryReceiptArtifact(filepath.Join(t.TempDir(), "absent.json"), eg2CPUQueryCompatReceiptSHA256Pinned, cfg); err == nil {
		t.Error("missing receipt verified")
	}
	b, _ := os.ReadFile(real)
	tamper := func(old, repl string) string {
		p := filepath.Join(t.TempDir(), "r.json")
		_ = os.WriteFile(p, []byte(strings.Replace(string(b), old, repl, 1)), 0o600)
		return p
	}
	if err := verifyCPUQueryReceiptArtifact(tamper("APPROVED", "PENDING"), eg2CPUQueryCompatReceiptSHA256Pinned, cfg); err == nil {
		t.Error("modified receipt verified against the pinned digest")
	}
	// A self-consistent file with a different digest must still be refused.
	p := tamper("APPROVED", "PENDING")
	sum := sha256.Sum256([]byte(strings.Replace(string(b), "APPROVED", "PENDING", 1)))
	if err := verifyCPUQueryReceiptArtifact(p, hex.EncodeToString(sum[:]), cfg); err == nil {
		t.Error("unapproved exception verified")
	}
	other := cfg
	other.EG2EmbedArtifactManifestSHA256 = strings.Repeat("c", 64)
	if err := verifyCPUQueryReceiptArtifact(real, eg2CPUQueryCompatReceiptSHA256Pinned, other); err == nil {
		t.Error("receipt verified for a different CPU worker")
	}
	other = cfg
	other.EG2CPUQueryDocumentModelRevision = "eg2-trt-epcontext@sha256:" + strings.Repeat("d", 64)
	if err := verifyCPUQueryReceiptArtifact(real, eg2CPUQueryCompatReceiptSHA256Pinned, other); err == nil {
		t.Error("receipt verified for a different RTX document revision")
	}
}
