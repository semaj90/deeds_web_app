package main

import (
	"errors"
	"fmt"
	"math"
	"strings"
)

// Default historical/backup/generated path markers excluded from active-code retrieval
// unless the individual path matches an explicit historical source scope.
var excludedHistoricalPathMarkersV1 = []string{
	"/phase104-backups/",
	"/deeds_labs/",
	"/backups/",
	"/node_modules/",
	"/.svelte-kit/",
	"/dist/",
	"/build/",
}

func normalizeSlashLower(p string) string {
	s := strings.ToLower(strings.ReplaceAll(strings.TrimSpace(p), "\\", "/"))
	if s != "" && !strings.HasPrefix(s, "/") {
		s = "/" + s
	}
	return s
}

// hasPathTraversalSegment reports whether a normalized path contains a ".." segment.
func hasPathTraversalSegment(sourceRef string) bool {
	norm := strings.ReplaceAll(strings.TrimSpace(sourceRef), "\\", "/")
	for _, seg := range strings.Split(norm, "/") {
		if seg == ".." {
			return true
		}
	}
	return false
}

// isExcludedHistoricalCodebasePath reports whether sourceRef lies under a historical backup,
// archive, or generated artifact directory (exact directory boundary) that should not consume
// default Top-K budget. Legitimate files containing "backup" in their filename are NOT excluded.
func isExcludedHistoricalCodebasePath(sourceRef string) bool {
	if hasPathTraversalSegment(sourceRef) {
		return true
	}
	norm := normalizeSlashLower(sourceRef)
	if norm == "" {
		return false
	}
	for _, marker := range excludedHistoricalPathMarkersV1 {
		if strings.Contains(norm+"/", marker) {
			return true
		}
	}
	return false
}

// callerAllowsHistoricalScope returns true when the caller explicitly scopes lookup
// via source_refs or a non-traversal path_prefix that itself targets a historical/generated marker.
func callerAllowsHistoricalScope(sourceRefs []string, pathPrefixes []string) bool {
	if len(sourceRefs) > 0 {
		for _, ref := range sourceRefs {
			if hasPathTraversalSegment(ref) {
				return false
			}
		}
		return true
	}
	for _, prefix := range pathPrefixes {
		if hasPathTraversalSegment(prefix) {
			return false
		}
		if isExcludedHistoricalCodebasePath(prefix) {
			return true
		}
	}
	return false
}

// filterActiveCodebaseChunksV1 removes historical/backup/generated/traversal chunks after PG
// reconciliation unless the caller opted into an explicit non-traversal historical/source scope.
// Returns (kept, excludedCount). Never refills missing slots with excluded content.
func filterActiveCodebaseChunksV1(chunks []qdrantChunk, sourceRefs []string, pathPrefixes []string) ([]qdrantChunk, int) {
	kept := make([]qdrantChunk, 0, len(chunks))
	excluded := 0
	for _, c := range chunks {
		ref := c.CanonicalSourceRef
		if ref == "" {
			ref = c.SourceRef
		}
		if ref == "" {
			ref = c.FilePath
		}
		if hasPathTraversalSegment(ref) {
			excluded++
			continue
		}
		if isExcludedHistoricalCodebasePath(ref) {
			allowed := false
			if callerAllowsHistoricalScope(sourceRefs, pathPrefixes) {
				for _, scoped := range sourceRefs {
					if normalizeSlashLower(scoped) == normalizeSlashLower(ref) && !hasPathTraversalSegment(scoped) {
						allowed = true
					}
				}
				for _, prefix := range pathPrefixes {
					if !hasPathTraversalSegment(prefix) && isExcludedHistoricalCodebasePath(prefix) {
						p := strings.TrimRight(normalizeSlashLower(prefix), "/")
						r := normalizeSlashLower(ref)
						if r == p || strings.HasPrefix(r, p+"/") {
							allowed = true
						}
					}
				}
			}
			if !allowed {
				excluded++
				continue
			}
		}
		kept = append(kept, c)
	}
	return kept, excluded
}

// strictQueryVectorDigestV1 validates exact dimension and finite FP32 values before hashing
// with the canonical little-endian vectorChecksum helper.
func strictQueryVectorDigestV1(vector []float32, expectedDim int) (string, error) {
	if expectedDim <= 0 || len(vector) != expectedDim {
		return "", fmt.Errorf("invalid vector dimension: got %d, want %d", len(vector), expectedDim)
	}
	for _, v := range vector {
		if math.IsNaN(float64(v)) || math.IsInf(float64(v), 0) {
			return "", errors.New("non-finite vector value")
		}
	}
	return vectorChecksum(vector), nil
}

// effectiveQueryVectorDigestV1 hashes the actual 768D finite FP32 vector.
// A supplied digest must agree with those bytes.
func effectiveQueryVectorDigestV1(vector []float32, expectedDigest string) string {
	digest, err := strictQueryVectorDigestV1(vector, 768)
	if err != nil || (expectedDigest != "" && expectedDigest != digest) {
		return ""
	}
	return digest
}

// filterQualifiedLineageChunksV1 quarantines unproven or projection-mismatched candidates
// inside the 64-200 overfetch pool instead of aborting the whole request when other QUALIFIED
// candidates exist. Never emits an unproven chunk; fails closed with the first refusal error
// when zero QUALIFIED candidates survive.
func filterQualifiedLineageChunksV1(
	projectionChunks []qdrantChunk,
	chunks []qdrantChunk,
	validateProjection func(proj, hydrated qdrantChunk) error,
) ([]qdrantChunk, int, error) {
	if len(projectionChunks) != len(chunks) {
		return nil, 0, errors.New("EG2_TURBO8_PARENT_DECODE_INCOMPLETE")
	}
	qualified := make([]qdrantChunk, 0, len(chunks))
	quarantined := 0
	var firstErr error
	for i := range chunks {
		if chunks[i].CanonicalLineageStatus != "QUALIFIED" {
			quarantined++
			if firstErr == nil {
				firstErr = fmt.Errorf("EG2_TURBO8_CANONICAL_LINEAGE_UNQUALIFIED:%s", chunks[i].CanonicalLineageReason)
			}
			continue
		}
		if validateProjection != nil {
			if err := validateProjection(projectionChunks[i], chunks[i]); err != nil {
				quarantined++
				if firstErr == nil {
					firstErr = fmt.Errorf("EG2_TURBO8_PROJECTION_CANONICAL_BINDING_MISMATCH:%w", err)
				}
				continue
			}
		}
		qualified = append(qualified, chunks[i])
	}
	if len(qualified) == 0 && firstErr != nil {
		return nil, quarantined, firstErr
	}
	return qualified, quarantined, nil
}

// codebaseFilterStatsV1 records per-request exclusion telemetry for query_stage_trace.
type codebaseFilterStatsV1 struct {
	CanonicalLineageExcludedCount int
	HistoricalSourceExcludedCount int
	EligibleCandidateCount        int
	PartialResults                bool
	canonicalChunks               map[string]qdrantChunk
}

// matchesNormalizedPathPrefixV1 checks whether a chunk's canonical/source/file path matches
// a caller path prefix after slash normalization and case-folding, refusing traversal segments.
func matchesNormalizedPathPrefixV1(chunk qdrantChunk, prefix string) bool {
	if prefix == "" || hasPathTraversalSegment(prefix) {
		return false
	}
	p := normalizeSlashLower(prefix)
	for _, raw := range []string{chunk.CanonicalSourceRef, chunk.SourceRef, chunk.FilePath} {
		if raw == "" || hasPathTraversalSegment(raw) {
			continue
		}
		if strings.HasPrefix(normalizeSlashLower(raw), p) {
			return true
		}
	}
	return false
}
