package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strconv"
	"testing"
)

// Opt-in replay of the source-bound diagnostic, using the production ARPC encoder.
func TestWave35QueryTransport(t *testing.T) {
	path := os.Getenv("ATLAS_WAVE35_TRANSPORT_INPUT")
	if path == "" {
		t.Skip("no diagnostic fixture supplied")
	}
	raw, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	var rows []struct {
		Ordinal                int64   `json:"ordinal"`
		CanonicalID            string  `json:"canonicalId"`
		SourceRef              string  `json:"sourceRef"`
		SourceRevision         string  `json:"sourceRevision"`
		WorkspaceRevision      string  `json:"workspaceRevision"`
		ContentSha256          string  `json:"contentSha256"`
		RepresentationID       string  `json:"representationId"`
		RepresentationRevision *string `json:"representationRevision"`
		Mask                   uint16  `json:"mask"`
	}
	if err = json.Unmarshal(raw, &rows); err != nil || len(rows) != 64 {
		t.Fatal("invalid cohort", err)
	}
	dir := os.Getenv("ATLAS_WAVE35_TRANSPORT_OUTPUT")
	if dir == "" {
		t.Fatal("output directory required")
	}
	for _, r := range rows {
		ordinal := r.Ordinal
		// Diagnostic transport only. No serving-qualified candidate is constructed.
		payload := map[string]any{"candidateOrdinal": ordinal, "chunkId": r.CanonicalID,
			"sourceRef": r.SourceRef, "sourceRevision": r.SourceRevision, "workspaceRevision": r.WorkspaceRevision,
			"chunkSha256": r.ContentSha256, "representationId": r.RepresentationID}
		if r.RepresentationRevision != nil {
			payload["representationRevision"] = *r.RepresentationRevision
		}
		packet, err := EncodeARPCV1(payload, "none", 65536)
		if err != nil {
			t.Fatal(err)
		}
		decoded, err := DecodeARPCV1(packet, 65536)
		if err != nil {
			t.Fatal(err)
		}
		for _, k := range []string{"chunkId", "sourceRef", "sourceRevision", "workspaceRevision", "chunkSha256", "representationId"} {
			if decoded[k] != payload[k] {
				t.Fatalf("identity mismatch %s", k)
			}
		}
		pfb, err := os.ReadFile(filepath.Join(dir, fmtOrdinal(ordinal)+".pfb"))
		if err != nil {
			t.Fatal(err)
		}
		block, err := DecodePackedFeatureBlockV1(pfb, 1, 65536)
		if err != nil || block.CandidateCount != 1 || block.FeatureCount != 13 {
			t.Fatal("PFB", err)
		}
		for bit := 0; bit < 13; bit++ {
			if ((block.MaskBytes[bit/8] >> (bit % 8)) & 1) != byte((r.Mask>>bit)&1) {
				t.Fatal("mask mismatch", bit)
			}
		}
		if err = os.WriteFile(filepath.Join(dir, fmtOrdinal(ordinal)+".arpc"), packet, 0600); err != nil {
			t.Fatal(err)
		}
	}
}

func fmtOrdinal(n int64) string { return strconv.FormatInt(n, 10) }
