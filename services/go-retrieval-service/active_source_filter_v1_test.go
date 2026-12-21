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
	if got := effectiveQueryVectorDigestV1(v2, d1); got != "" {
		t.Fatalf("substituted digest must be refused, got %q", got)
	}
	if got := effectiveQueryVectorDigestV1(nil, d1); got != "" {
		t.Fatalf("digest without vector must be refused, got %q", got)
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

func TestActiveSourceFilterV1MixedScopeDoesNotUnlockOtherBackups(t *testing.T) {
	chunks := []qdrantChunk{
		{SourceRef: "scripts/phase104-backups/allowed.ts"},
		{SourceRef: "scripts/phase104-backups/other.ts"},
		{SourceRef: "src/current.ts"},
	}
	kept, excluded := filterActiveCodebaseChunksV1(chunks, []string{"scripts/phase104-backups/allowed.ts"}, nil)
	if excluded != 1 || len(kept) != 2 || kept[0].SourceRef != chunks[0].SourceRef {
		t.Fatalf("historical scope leaked: kept=%+v excluded=%d", kept, excluded)
	}
	kept, excluded = filterActiveCodebaseChunksV1(chunks, nil, []string{"scripts/phase104-backups/allowed"})
	if excluded != 2 || len(kept) != 1 {
		t.Fatalf("prefix boundary leaked: kept=%+v excluded=%d", kept, excluded)
	}
}

func TestFilterQualifiedLineageChunksV1QuarantinesUnprovenAndFailsClosedOnZero(t *testing.T) {
	okA := qdrantChunk{ID: "a", CanonicalLineageStatus: "QUALIFIED"}
	badLineage := qdrantChunk{ID: "b", CanonicalLineageStatus: "REVIEW_REQUIRED", CanonicalLineageReason: "NO_PROVEN_LINEAGE"}
	okC := qdrantChunk{ID: "c", CanonicalLineageStatus: "QUALIFIED"}
	noErr := func(p, h qdrantChunk) error { return nil }

	// Mixed pool: keeps QUALIFIED only, quarantines unproven, returns nil error
	kept, q, err := filterQualifiedLineageChunksV1([]qdrantChunk{okA, badLineage, okC}, []qdrantChunk{okA, badLineage, okC}, noErr)
	if err != nil {
		t.Fatalf("unexpected error when qualified chunks remain: %v", err)
	}
	if q != 1 || len(kept) != 2 || kept[0].ID != "a" || kept[1].ID != "c" {
		t.Fatalf("unexpected quarantine outcome: kept=%+v q=%d", kept, q)
	}

	// All unproven: fails closed with exact NO_PROVEN_LINEAGE error
	kept2, q2, err2 := filterQualifiedLineageChunksV1([]qdrantChunk{badLineage}, []qdrantChunk{badLineage}, noErr)
	if err2 == nil || err2.Error() != "EG2_TURBO8_CANONICAL_LINEAGE_UNQUALIFIED:NO_PROVEN_LINEAGE" {
		t.Fatalf("expected fail-closed NO_PROVEN_LINEAGE, got kept=%d q=%d err=%v", len(kept2), q2, err2)
	}

	// Genuine empty Qdrant result: returns empty slice, zero quarantined, nil error (HTTP 200 empty)
	keptEmpty, qEmpty, errEmpty := filterQualifiedLineageChunksV1(nil, nil, noErr)
	if errEmpty != nil || qEmpty != 0 || len(keptEmpty) != 0 {
		t.Fatalf("genuine empty pool must return nil error and 0 chunks: kept=%d q=%d err=%v", len(keptEmpty), qEmpty, errEmpty)
	}

	// 200-candidate matrix: 1 unproven at rank 200 -> 199 qualified, nil error
	pool200 := make([]qdrantChunk, 200)
	for i := range pool200 {
		pool200[i] = qdrantChunk{ID: "q", CanonicalLineageStatus: "QUALIFIED"}
	}
	pool200[199] = badLineage
	kept200, q200, err200 := filterQualifiedLineageChunksV1(pool200, pool200, noErr)
	if err200 != nil || q200 != 1 || len(kept200) != 199 {
		t.Fatalf("rank-200 unproven failed: kept=%d q=%d err=%v", len(kept200), q200, err200)
	}

	// 200-candidate matrix: 195 unproven, 5 eligible -> returns exactly 5
	pool5 := make([]qdrantChunk, 200)
	for i := range pool5 {
		if i == 0 || i == 50 || i == 100 || i == 150 || i == 199 {
			pool5[i] = qdrantChunk{ID: "ok", CanonicalLineageStatus: "QUALIFIED"}
		} else {
			pool5[i] = badLineage
		}
	}
	kept5, q5, err5 := filterQualifiedLineageChunksV1(pool5, pool5, noErr)
	if err5 != nil || q5 != 195 || len(kept5) != 5 {
		t.Fatalf("5-of-200 matrix failed: kept=%d q=%d err=%v", len(kept5), q5, err5)
	}

	// 200-candidate matrix: all 200 unproven -> fail closed HTTP 503 error
	allBad := make([]qdrantChunk, 200)
	for i := range allBad {
		allBad[i] = badLineage
	}
	keptAllBad, qAllBad, errAllBad := filterQualifiedLineageChunksV1(allBad, allBad, noErr)
	if errAllBad == nil || qAllBad != 200 || len(keptAllBad) != 0 {
		t.Fatalf("all-200-unproven must fail closed: kept=%d q=%d err=%v", len(keptAllBad), qAllBad, errAllBad)
	}

	// Partial results: 2 qualified among 5 requested -> returns 2 with nil error (never refills)
	partialPool := []qdrantChunk{badLineage, okA, badLineage, okC, badLineage}
	keptP, qP, errP := filterQualifiedLineageChunksV1(partialPool, partialPool, noErr)
	if errP != nil || qP != 3 || len(keptP) != 2 {
		t.Fatalf("partial pool failed: kept=%d q=%d err=%v", len(keptP), qP, errP)
	}

	// Unproven at rank 1 refills from eligible ranks 2..N
	r1Pool := []qdrantChunk{badLineage, okA, okC}
	keptR1, qR1, errR1 := filterQualifiedLineageChunksV1(r1Pool, r1Pool, noErr)
	if errR1 != nil || qR1 != 1 || len(keptR1) != 2 || keptR1[0].ID != "a" {
		t.Fatalf("rank-1 unproven refill failed: kept=%+v q=%d err=%v", keptR1, qR1, errR1)
	}
}
