package main

import (
	"math"
	"testing"
)

func TestActiveSourceFilterV1ExcludesHistoricalBackupsByDefault(t *testing.T) {
	chunks := []qdrantChunk{
		{SourceRef: "sveltekit-frontend/drizzle/manual/20260516_hnsw_indexes.sql", Score: 0.846},
		{SourceRef: "sveltekit-frontend/scripts/phase104-backups/src/lib/server/ai/pgvector-indexing-service.ts", Score: 0.840},
		{SourceRef: `sveltekit-frontend\scripts\phase104-backups\win_sep.ts`, Score: 0.839},
		{SourceRef: "deeds_labs/archive/old.ts", Score: 0.838},
		{SourceRef: "sveltekit-frontend/src/lib/backup_manager.ts", Score: 0.837},
		{SourceRef: "sveltekit-frontend/src/lib/backup.ts", Score: 0.836},
		{SourceRef: "sveltekit-frontend/../etc/passwd", Score: 0.999},
		{SourceRef: "docs/PHASE-102-UNIFIED-RETRIEVAL-STACK.md", Score: 0.835},
	}
	kept, excluded := filterActiveCodebaseChunksV1(chunks, nil, nil)
	if excluded != 4 {
		t.Fatalf("expected 4 excluded (2 phase104-backups, 1 deeds_labs, 1 traversal), got %d", excluded)
	}
	if len(kept) != 4 {
		t.Fatalf("expected 4 active chunks (incl. backup_manager.ts & backup.ts), got %d", len(kept))
	}
	if kept[1].SourceRef != "sveltekit-frontend/src/lib/backup_manager.ts" {
		t.Fatalf("legitimate file containing 'backup' was falsely excluded: %+v", kept)
	}
}

func TestActiveSourceFilterV1AllowsExplicitHistoricalScopeAndRejectsTraversal(t *testing.T) {
	chunks := []qdrantChunk{
		{SourceRef: "sveltekit-frontend/scripts/phase104-backups/foo.ts", Score: 0.9},
		{SourceRef: "sveltekit-frontend/../traversal.ts", Score: 0.95},
	}
	// Explicit source_refs opt-in keeps historical, still rejects traversal
	kept1, exc1 := filterActiveCodebaseChunksV1(chunks, []string{"sveltekit-frontend/scripts/phase104-backups/foo.ts"}, nil)
	if exc1 != 1 || len(kept1) != 1 || kept1[0].SourceRef != chunks[0].SourceRef {
		t.Fatalf("explicit source_refs should keep historical and drop traversal: kept=%d exc=%d", len(kept1), exc1)
	}
	// Explicit path_prefix opt-in keeps historical, still rejects traversal
	kept2, exc2 := filterActiveCodebaseChunksV1(chunks, nil, []string{"sveltekit-frontend/scripts/phase104-backups/"})
	if exc2 != 1 || len(kept2) != 1 || kept2[0].SourceRef != chunks[0].SourceRef {
		t.Fatalf("explicit historical path_prefix should keep historical and drop traversal: kept=%d exc=%d", len(kept2), exc2)
	}
	// Traversal in caller opt-in must NOT unlock historical scope
	kept3, exc3 := filterActiveCodebaseChunksV1(chunks, []string{"../phase104-backups/foo.ts"}, nil)
	if exc3 != 2 || len(kept3) != 0 {
		t.Fatalf("traversal in caller source_refs must not unlock scope: kept=%d exc=%d", len(kept3), exc3)
	}
}

func TestEffectiveQueryVectorDigestV1DeterministicAndStrict(t *testing.T) {
	v1 := make([]float32, 768)
	v2 := make([]float32, 768)
	v1[0] = 0.25
	v2[0] = 0.26

	d1 := effectiveQueryVectorDigestV1(v1, "")
	d1Repeat := effectiveQueryVectorDigestV1(v1, "")
	d2 := effectiveQueryVectorDigestV1(v2, "")
	if !isSHA256Revision(d1) {
		t.Fatalf("expected sha256:<64 hex>, got %q", d1)
	}
	if d1 != d1Repeat {
		t.Fatalf("digest must be deterministic: %q != %q", d1, d1Repeat)
	}
	if d1 == d2 {
		t.Fatalf("changed vector must yield different digest")
	}
	if !matchesExpectedQueryVectorV1(v1, d1) {
		t.Fatalf("digest must match matchesExpectedQueryVectorV1")
	}
	if matchesExpectedQueryVectorV1(v2, d1) {
		t.Fatalf("changed vector must be rejected against old digest")
	}
	// Wrong dimensions and non-finite values must fail closed
	if _, err := strictQueryVectorDigestV1(make([]float32, 512), 768); err == nil {
		t.Fatalf("expected error for 512D vector when 768D required")
	}
	if _, err := strictQueryVectorDigestV1(nil, 768); err == nil {
		t.Fatalf("expected error for nil vector")
	}
	for label, badVal := range map[string]float64{"NaN": math.NaN(), "+Inf": math.Inf(1), "-Inf": math.Inf(-1)} {
		bad := make([]float32, 768)
		bad[17] = float32(badVal)
		if _, err := strictQueryVectorDigestV1(bad, 768); err == nil {
			t.Fatalf("expected error for %s value", label)
		}
		if got := effectiveQueryVectorDigestV1(bad, ""); got != "" {
			t.Fatalf("expected empty digest for %s vector, got %q", label, got)
		}
	}
	if got := effectiveQueryVectorDigestV1(make([]float32, 512), ""); got != "" {
		t.Fatalf("expected empty digest for wrong-dim vector, got %q", got)
	}
}
