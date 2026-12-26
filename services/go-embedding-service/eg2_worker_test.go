package main

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestLoadConfigDefaultsToEG2WorkerWithoutValkeyVectors(t *testing.T) {
	t.Setenv("EMBED_BACKEND", "")
	t.Setenv("EMBED_MODEL", "")
	t.Setenv("EG2_WORKER_URL", "")
	t.Setenv("EMBED_CACHE_VECTORS_IN_VALKEY", "")

	cfg := loadConfig()
	if cfg.Backend != embedBackendEG2Worker {
		t.Fatalf("Backend = %q; want %q", cfg.Backend, embedBackendEG2Worker)
	}
	if cfg.EmbedModel != defaultEG2ModelID {
		t.Fatalf("EmbedModel = %q; want %q", cfg.EmbedModel, defaultEG2ModelID)
	}
	if cfg.EG2WorkerURL != defaultEG2WorkerURL {
		t.Fatalf("EG2WorkerURL = %q; want %q", cfg.EG2WorkerURL, defaultEG2WorkerURL)
	}
	if cfg.CacheVectorsInValkey {
		t.Fatalf("CacheVectorsInValkey = true; want false by default (ACEPKT-12)")
	}
	if !cfg.useEG2Worker() {
		t.Fatalf("useEG2Worker() = false; want true")
	}
}

func TestEG2WorkerEmbedAndHTTPHandlers(t *testing.T) {
	vec := make([]float32, 768)
	vec[0] = 0.5
	vec[1] = 0.5

	var gotDimOK bool
	worker := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/health":
			w.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(w).Encode(map[string]any{
				"status":   "ok",
				"model_id": "onnx-community/embeddinggemma2-q8",
				"device":   "cpu-onnx",
				"gpu":      false,
			})
		case "/embed":
			var req struct {
				Texts []string `json:"texts"`
				Dims  []int    `json:"dims"`
			}
			if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
				http.Error(w, "bad json", http.StatusBadRequest)
				return
			}
			gotDimOK = len(req.Dims) == 1 && req.Dims[0] == 768 && len(req.Texts) == 1
			w.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(w).Encode(map[string]any{
				"embeddings": map[string][][]float32{
					"768": {vec},
				},
			})
		default:
			http.NotFound(w, r)
		}
	}))
	defer worker.Close()

	srv := &embeddingServer{
		cfg: config{
			Backend:      embedBackendEG2Worker,
			EG2WorkerURL: worker.URL,
			EmbedModel:   defaultEG2ModelID,
			BatchMax:     4,
		},
		startTime: time.Now(),
	}

	// /embed routes to EG2 worker with dims=[768] and no Valkey client required
	req := httptest.NewRequest(http.MethodPost, "/embed", bytes.NewBufferString(`{"texts":["hello eg2"]}`))
	rec := httptest.NewRecorder()
	httpEmbedHandler(srv).ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("POST /embed status = %d, body=%s", rec.Code, rec.Body.String())
	}
	if !gotDimOK {
		t.Fatalf("expected worker to receive dims=[768] and 1 text")
	}
	var embedResp struct {
		Embeddings [][]float32 `json:"embeddings"`
		Model      string      `json:"model"`
		Provider   string      `json:"provider"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &embedResp); err != nil {
		t.Fatalf("decode embed response: %v", err)
	}
	if embedResp.Provider != "eg2-worker" || embedResp.Model != defaultEG2ModelID {
		t.Fatalf("unexpected provider/model: %+v", embedResp)
	}
	if len(embedResp.Embeddings) != 1 || len(embedResp.Embeddings[0]) != 768 {
		t.Fatalf("unexpected embeddings shape: len=%d", len(embedResp.Embeddings))
	}

	// /health reports eg2-worker
	hrec := httptest.NewRecorder()
	httpHealthHandler(srv).ServeHTTP(hrec, httptest.NewRequest(http.MethodGet, "/health", nil))
	if hrec.Code != http.StatusOK {
		t.Fatalf("GET /health status = %d", hrec.Code)
	}
	var health map[string]any
	if err := json.Unmarshal(hrec.Body.Bytes(), &health); err != nil {
		t.Fatalf("decode health: %v", err)
	}
	if health["provider"] != "eg2-worker" || health["backend_reachable"] != true {
		t.Fatalf("unexpected health payload: %+v", health)
	}

	// /ready succeeds with semantic_768
	rrec := httptest.NewRecorder()
	httpReadyHandler(srv).ServeHTTP(rrec, httptest.NewRequest(http.MethodGet, "/ready", nil))
	if rrec.Code != http.StatusOK {
		t.Fatalf("GET /ready status = %d, body=%s", rrec.Code, rrec.Body.String())
	}
}
