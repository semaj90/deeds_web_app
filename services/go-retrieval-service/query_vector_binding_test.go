package main

import (
	"strings"
	"testing"
)

func TestExpectedQueryVectorBindingV1(t *testing.T) {
	vector := make([]float32, 768)
	vector[0] = 1
	digest := vectorChecksum(vector)
	if !matchesExpectedQueryVectorV1(vector, digest) {
		t.Fatal("matching vector rejected")
	}
	vector[1] = 0.01
	if matchesExpectedQueryVectorV1(vector, digest) {
		t.Fatal("substituted vector accepted")
	}
	if matchesExpectedQueryVectorV1(vector[:2], digest) || matchesExpectedQueryVectorV1(vector, "sha256:invalid") || matchesExpectedQueryVectorV1(vector, "sha256:"+strings.Repeat("0", 64)) {
		t.Fatal("invalid binding accepted")
	}
	if !matchesExpectedQueryVectorV1(vector, "") {
		t.Fatal("legacy optional binding rejected")
	}
}

// Same fixture as eg2-codebase-query-v1.spec.ts: the TypeScript and Go digests must agree.
func TestQueryVectorChecksumMatchesTypeScriptV1(t *testing.T) {
	vector := make([]float32, 768)
	for i := range vector {
		vector[i] = float32(i-384) / 1024
	}
	if got := vectorChecksum(vector); got != "sha256:a094e877bcc2317f4bf2f983a98eacc2b23ea492835f37d883d41fe32000b0d5" {
		t.Fatalf("digest recipe drifted: %s", got)
	}
}
