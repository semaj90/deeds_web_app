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
