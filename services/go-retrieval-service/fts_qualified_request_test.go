package main

import (
	"crypto/sha256"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestFullRepoChunkHashRecipe(t *testing.T) {
	hash := fmt.Sprintf("%x", sha256.Sum256([]byte("src/a.ts:12:hello π")))
	got, ok := verifyFullRepoChunkHashV1("src/a.ts", "fullrepo:src/a.ts:12", "hello π", hash, "chunk", "sha256", 1)
	if !ok || got != "sha256:"+hash {
		t.Fatal("valid namespaced hash rejected")
	}
	for _, tc := range []struct {
		id, content, scope, algo string
		version                  int
	}{
		{"fullrepo:src/a.ts:012", "hello π", "chunk", "sha256", 1},
		{"fullrepo:src/a.ts:12", "changed", "chunk", "sha256", 1},
		{"fullrepo:src/a.ts:12", "hello π", "whole_file", "sha256", 1},
		{"fullrepo:src/a.ts:12", "hello π", "chunk", "sha256", 2},
	} {
		if _, valid := verifyFullRepoChunkHashV1("src/a.ts", tc.id, tc.content, hash, tc.scope, tc.algo, tc.version); valid {
			t.Fatalf("invalid hash recipe accepted: %+v", tc)
		}
	}
}

func TestQualifiedFTSRequiresWorkspaceRevision(t *testing.T) {
	for _, body := range []string{
		`{"query":"test","qualified_only":true}`,
		`{"query":"test","qualified_only":true,"workspace_revision":"now"}`,
	} {
		recorder := httptest.NewRecorder()
		request := httptest.NewRequest(http.MethodPost, "/search/bm25", strings.NewReader(body))
		(&retrievalServer{}).httpSearchBM25(recorder, request)
		if recorder.Code != http.StatusBadRequest || !strings.Contains(recorder.Body.String(), "QUALIFIED_WORKSPACE_REVISION_REQUIRED") {
			t.Fatalf("unexpected response %d %s", recorder.Code, recorder.Body.String())
		}
	}
}

func TestQualifiedFTSRequiresExactSourceScope(t *testing.T) {
	hash := "sha256:" + strings.Repeat("a", 64)
	for _, tc := range []struct {
		refs      []string
		revisions map[string]string
		valid     bool
	}{
		{nil, nil, false},
		{[]string{"a"}, map[string]string{"a": hash}, true},
		{[]string{"a"}, map[string]string{"b": hash}, false},
		{[]string{"a", "a"}, map[string]string{"a": hash}, false},
		{[]string{"a"}, map[string]string{"a": "old"}, false},
	} {
		if got := validFTSSourceScope(tc.refs, tc.revisions); got != tc.valid {
			t.Fatalf("scope validity = %v, want %v", got, tc.valid)
		}
	}
	recorder := httptest.NewRecorder()
	request := httptest.NewRequest(http.MethodPost, "/search/bm25", strings.NewReader(`{"query":"test","qualified_only":true,"workspace_revision":"`+hash+`"}`))
	(&retrievalServer{}).httpSearchBM25(recorder, request)
	if recorder.Code != http.StatusBadRequest || !strings.Contains(recorder.Body.String(), "QUALIFIED_SOURCE_SCOPE_REQUIRED") {
		t.Fatalf("unexpected response %d %s", recorder.Code, recorder.Body.String())
	}
}

func TestQualifiedLexicalScorerSelection(t *testing.T) {
	statement := "SELECT ts_rank_cd(c.search_vector, websearch_to_tsquery('english', $1), 32)::float4 WHERE c.search_vector @@ websearch_to_tsquery('english', $1) AND c.workspace_revision = $4"
	fts := qualifiedLexicalSQLV1(statement, "PG_TS_RANK_CD")
	if fts != statement {
		t.Fatal("FTS default changed")
	}
	bm25 := qualifiedLexicalSQLV1(statement, "PARADEDB_BM25")
	for _, fragment := range []string{"paradedb.score(id)::float4", "content @@@ $1", "c.workspace_revision = $4", "WITH bm AS MATERIALIZED"} {
		if !strings.Contains(bm25, fragment) {
			t.Fatalf("missing %s", fragment)
		}
	}
	recorder := httptest.NewRecorder()
	request := httptest.NewRequest(http.MethodPost, "/search/bm25", strings.NewReader(`{"query":"test","scorer":"PARADEDB_BM25"}`))
	(&retrievalServer{}).httpSearchBM25(recorder, request)
	if recorder.Code != http.StatusBadRequest {
		t.Fatalf("unqualified BM25 accepted: %d", recorder.Code)
	}
}

func TestLexicalCapabilityIdentityV1(t *testing.T) {
	if lexicalCapabilityIDV1("PARADEDB_BM25") != "go-retrieval:postgres-bm25:v1" || lexicalCapabilityOperationV1("PARADEDB_BM25") != "BM25_SEARCH" {
		t.Fatal("ParadeDB capability mislabeled")
	}
	if lexicalCapabilityOperationV1("PG_TS_RANK_CD") != "POSTGRES_FTS_SEARCH" || lexicalCapabilityIDV1("PG_TS_RANK_CD") != "go-retrieval:postgres-fts:v1" {
		t.Fatal("FTS capability mislabeled")
	}
}

func TestQualifiedLexicalUsesRequestedBindingForHistoricalChunks(t *testing.T) {
	statement := `SELECT ts_rank_cd(c.search_vector, websearch_to_tsquery('english', $1), 32)::float4 FROM codebase_chunk_index c WHERE c.search_vector @@ websearch_to_tsquery('english', $1)`
	query := qualifiedLexicalSQLV1(statement, "PARADEDB_BM25")
	for _, fragment := range []string{"content @@@ $1", "source_ref = ANY($5::text[])", "paradedb.score(id)"} {
		if !strings.Contains(query, fragment) {
			t.Fatalf("missing exact source constraint %q", fragment)
		}
	}
	if strings.Contains(query, "workspace_revision = $4") {
		t.Fatal("candidate nomination must allow historical chunks bound to the requested workspace")
	}
}
