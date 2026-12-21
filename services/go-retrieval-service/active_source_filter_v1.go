package main

import (
	"errors"
	"fmt"
	"math"
	"strings"
)

// Default historical/backup/generated path markers excluded from active-code retrieval
// when the caller does not pass an explicit source_ref allowlist or matching path prefix.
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
		if strings.Contains(norm, marker) {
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
	if callerAllowsHistoricalScope(sourceRefs, pathPrefixes) {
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
			kept = append(kept, c)
		}
		return kept, excluded
	}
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
		if isExcludedHistoricalCodebasePath(ref) {
			excluded++
			continue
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

// effectiveQueryVectorDigestV1 returns the caller-verified digest when supplied,
// or deterministically hashes the actual 768D finite FP32 query vector using vectorChecksum.
// Returns "" if the vector is empty, wrong-dimension, or contains NaN/Inf.
func effectiveQueryVectorDigestV1(vector []float32, expectedDigest string) string {
	if expectedDigest != "" {
		return expectedDigest
	}
	digest, err := strictQueryVectorDigestV1(vector, 768)
	if err != nil {
		return ""
	}
	return digest
}
