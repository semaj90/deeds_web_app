package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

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
