package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

// Opt-in diagnostic against an existing database. Every connection is read-only.
func TestQualifiedParadeDBReadOnlyLive(t *testing.T) {
	url := os.Getenv("ATLAS_TEST_READONLY_DATABASE_URL")
	if url == "" {
		t.Skip("read-only database URL not supplied")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 90*time.Second)
	defer cancel()
	cfg, err := pgxpool.ParseConfig(url)
	if err != nil {
		t.Fatal("invalid database configuration")
	}
	cfg.MaxConns = 2
	cfg.ConnConfig.RuntimeParams["default_transaction_read_only"] = "on"
	cfg.ConnConfig.RuntimeParams["statement_timeout"] = "20000"
	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		t.Fatal("read-only pool initialization failed")
	}
	defer pool.Close()
	var readOnly string
	if err := pool.QueryRow(ctx, "SHOW transaction_read_only").Scan(&readOnly); err != nil || readOnly != "on" {
		t.Fatal("database read-only fence unavailable")
	}
	server := &retrievalServer{pool: pool}
	handler := serviceHTTPAuthMiddleware("fixture-only", http.HandlerFunc(server.httpSearchBM25))
	request := func(body any, authorized bool) *httptest.ResponseRecorder {
		data, err := json.Marshal(body)
		if err != nil {
			t.Fatal("request encoding failed")
		}
		r := httptest.NewRequest(http.MethodPost, "/search/bm25", strings.NewReader(string(data))).WithContext(ctx)
		if authorized {
			r.Header.Set("Authorization", "Bearer fixture-only")
		}
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, r)
		return w
	}
	// The caller supplies a bounded diagnostic scope obtained from canonical readback.
	var scope struct {
		Workspace string `json:"workspace_revision"`
		Ref       string `json:"source_ref"`
		Revision  string `json:"source_revision"`
	}
	if err := json.Unmarshal([]byte(os.Getenv("ATLAS_TEST_READONLY_SCOPE")), &scope); err != nil || !isSHA256Revision(scope.Workspace) || !isSHA256Revision(scope.Revision) || scope.Ref == "" {
		t.Fatal("canonical diagnostic scope required")
	}
	query := os.Getenv("ATLAS_TEST_READONLY_QUERY")
	if query == "" {
		query = "PostgreSQL"
	}
	body := map[string]any{"query": query, "limit": 20, "qualified_only": true, "scorer": "PARADEDB_BM25", "workspace_revision": scope.Workspace, "allowed_source_refs": []string{scope.Ref}, "source_revision_by_ref": map[string]string{scope.Ref: scope.Revision}}
	if w := request(body, false); w.Code != http.StatusUnauthorized {
		t.Fatalf("unauthorized status %d", w.Code)
	}
	w := request(body, true)
	if w.Code != http.StatusOK {
		t.Fatalf("qualified query status %d", w.Code)
	}
	var result struct {
		Results []struct {
			Source    string  `json:"source_ref"`
			Workspace string  `json:"workspace_revision"`
			Revision  string  `json:"source_revision"`
			Hash      string  `json:"content_hash"`
			Recipe    string  `json:"content_hash_recipe"`
			Identity  string  `json:"identity_status"`
			ScoreType string  `json:"score_type"`
			Packet    string  `json:"packet_key"`
			Chunk     string  `json:"canonical_chunk_id"`
			Score     float64 `json:"score"`
		} `json:"results"`
		Scorer string `json:"score_type"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &result); err != nil {
		t.Fatal("response decode failed")
	}
	if output := os.Getenv("ATLAS_TEST_READONLY_RESPONSE_PATH"); output != "" {
		var payload map[string]any
		if json.Unmarshal(w.Body.Bytes(), &payload) != nil {
			t.Fatal("response decode failed")
		}
		for _, item := range payload["results"].([]any) {
			row := item.(map[string]any)
			delete(row, "snippet")
			delete(row, "summary")
		}
		data, err := json.Marshal(payload)
		if err != nil || os.WriteFile(output, data, 0600) != nil {
			t.Fatal("diagnostic response write failed")
		}
	}
	if len(result.Results) == 0 || result.Scorer != "PARADEDB_BM25" {
		t.Fatal("no qualified ParadeDB results")
	}
	for _, row := range result.Results {
		if row.Source != scope.Ref || row.Workspace != scope.Workspace || row.Revision != scope.Revision || row.Identity != "PASS" || row.ScoreType != "PARADEDB_BM25" || row.Recipe != "fullrepo-source-ordinal-content-sha256-v1" || !isSHA256Revision(row.Hash) || row.Packet == "" || row.Chunk == "" {
			t.Fatal("qualified result identity mismatch")
		}
	}
	// A valid but incorrect source revision must never return the original rows.
	wrong := "sha256:" + strings.Repeat("0", 64)
	if wrong == scope.Revision {
		wrong = "sha256:" + strings.Repeat("1", 64)
	}
	body["source_revision_by_ref"] = map[string]string{scope.Ref: wrong}
	w = request(body, true)
	var stale struct {
		Results []json.RawMessage `json:"results"`
	}
	if w.Code != http.StatusOK || json.Unmarshal(w.Body.Bytes(), &stale) != nil || len(stale.Results) != 0 {
		t.Fatal("stale source scope was not excluded")
	}
	t.Logf("read-only Go handler: %d qualified results; auth and stale-scope guards passed", len(result.Results))
}
