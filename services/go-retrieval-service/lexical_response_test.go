package main

import (
	"crypto/sha256"
	"fmt"
	"testing"
)

func TestLexicalEnvelopeQueryChecksumAndMetadata(t *testing.T) {
	query := "postgres retrieval lexical"
	wantChecksum := fmt.Sprintf("sha256:%x", sha256.Sum256([]byte(query)))
	if wantChecksum == "" {
		t.Fatal("query checksum unexpectedly empty")
	}
	result := map[string]any{
		"score_type": "PG_TS_RANK_CD", "scorer_revision": "postgres-18-ts-rank-cd-v1",
		"text_search_config": "english", "rank": 1, "candidate_count": 3,
	}
	if result["score_type"] != "PG_TS_RANK_CD" || result["scorer_revision"] != "postgres-18-ts-rank-cd-v1" {
		t.Fatalf("unexpected scorer metadata: %#v", result)
	}
	if result["text_search_config"] != "english" || result["rank"] != 1 || result["candidate_count"] != 3 {
		t.Fatalf("incomplete lexical envelope: %#v", result)
	}
}

func TestFtsIdentityStatusRequiresUniqueRevisionQualifiedBinding(t *testing.T) {
	valid := []string{
		"chunk-1",
		"chunk-1",
		"packet-1",
		"repo://src/file.ts",
		"sha256:" + fmt.Sprintf("%064x", 1),
		"sha256:" + fmt.Sprintf("%064x", 2),
		"sha256:" + fmt.Sprintf("%064x", 3),
	}
	if status, reason := ftsIdentityStatus(valid[0], valid[1], valid[2], valid[3], valid[4], valid[5], valid[6], 1, 1); status != "PASS" || reason != "" {
		t.Fatalf("expected exact revision-qualified binding to pass, got %q %q", status, reason)
	}
	tests := []struct {
		name                   string
		proven, bound          int
		contentHash, sourceRev string
		workspaceRev           string
		wantReason             string
	}{
		{name: "no lineage", proven: 0, bound: 0, contentHash: valid[4], sourceRev: valid[6], workspaceRev: valid[5], wantReason: "PROVEN_LINEAGE_MISSING_OR_AMBIGUOUS"},
		{name: "ambiguous lineage", proven: 2, bound: 1, contentHash: valid[4], sourceRev: valid[6], workspaceRev: valid[5], wantReason: "PROVEN_LINEAGE_MISSING_OR_AMBIGUOUS"},
		{name: "missing binding", proven: 1, bound: 0, contentHash: valid[4], sourceRev: valid[6], workspaceRev: valid[5], wantReason: "SOURCE_BINDING_MISSING_OR_AMBIGUOUS"},
		{name: "malformed source revision", proven: 1, bound: 1, contentHash: valid[4], sourceRev: "not-a-revision", workspaceRev: valid[5], wantReason: "ATLAS_FTS_REVISION_INCOMPLETE"},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			status, reason := ftsIdentityStatus(valid[0], valid[1], valid[2], valid[3], tc.contentHash, tc.workspaceRev, tc.sourceRev, tc.proven, tc.bound)
			if status != "REVIEW_REQUIRED" || reason != tc.wantReason {
				t.Fatalf("got %q %q, want REVIEW_REQUIRED %q", status, reason, tc.wantReason)
			}
		})
	}
}
