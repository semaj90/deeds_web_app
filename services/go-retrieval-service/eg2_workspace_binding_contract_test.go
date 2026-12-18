package main

import (
	"os"
	"strings"
	"testing"
)

// A chunk's workspace_revision records when it was indexed. EG2 retrieval must qualify
// by a source binding at the requested revision, or every unchanged file disappears
// after the next admission.
func TestEG2ReconciliationQualifiesByRequestedBinding(t *testing.T) {
	if strings.Contains(eg2MRLReconciliationSQL, "c.workspace_revision") {
		t.Fatal("reconciliation must not filter on the chunk's indexed-at stamp")
	}
	for _, want := range []string{
		"b.workspace_revision = $2",
		"b.canonical_source_ref = l.source_ref AND b.source_revision = l.source_revision",
		"c.source_revision = p.source_revision",
		"l.revision_status = 'PROVEN'",
	} {
		if !strings.Contains(eg2MRLReconciliationSQL, want) {
			t.Fatalf("missing source-authority condition: %s", want)
		}
	}
}

func TestEG2FP32RescoreQualifiesByRequestedBinding(t *testing.T) {
	raw, err := os.ReadFile("main.go")
	if err != nil {
		t.Fatal(err)
	}
	src := string(raw)
	start := strings.Index(src, "func (s *retrievalServer) rescoreEG2CandidatesFromCanonicalFP32")
	body := src[start:]
	body = body[:strings.Index(body, "defer rows.Close()")]
	if strings.Contains(body, "c.workspace_revision") {
		t.Fatal("FP32 rescore must not filter on the chunk's indexed-at stamp")
	}
	for _, want := range []string{"b.workspace_revision = $3", "l.revision_status = 'PROVEN'", "l.source_revision = c.source_revision"} {
		if !strings.Contains(body, want) {
			t.Fatalf("missing source-authority condition: %s", want)
		}
	}
}

func TestCanonicalChunkLineageSQLRevisionSource(t *testing.T) {
	legacy := canonicalChunkLineageSQL([]string{"$1", "$2"}, "")
	if !strings.Contains(legacy, "b.workspace_revision = c.workspace_revision") {
		t.Fatal("legacy hydration must keep the chunk-stamp rule")
	}
	scoped := canonicalChunkLineageSQL([]string{"$1", "$2"}, "$3")
	if !strings.Contains(scoped, "b.workspace_revision = $3::text") || !strings.Contains(scoped, "COALESCE($3::text, '')") {
		t.Fatal("scoped hydration must join and report the requested revision")
	}
	if strings.Contains(scoped, "b.workspace_revision = c.workspace_revision") {
		t.Fatal("scoped hydration must not fall back to the chunk stamp")
	}
}

func TestTurbo8CanonicalRowIDIsNotLegacyQdrantMapping(t *testing.T) {
	query := canonicalChunkLineageSQLByID([]string{"$1"}, "$2", true)
	if !strings.Contains(query, "WHERE c.id IN ($1::uuid)") || strings.Contains(query, "c.qdrant_id") {
		t.Fatal("Turbo8 must hydrate by the verified PostgreSQL row ID")
	}
	legacy := canonicalChunkLineageSQL([]string{"$1"}, "")
	if !strings.Contains(legacy, "WHERE c.qdrant_id IN ($1)") {
		t.Fatal("legacy hydration must retain its mapped point ID")
	}
}
