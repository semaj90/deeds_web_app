package main

import (
	"encoding/json"
	"testing"

	pb "github.com/deeds-web-app/services/go-retrieval-service/proto/retrieval"
)

func TestCodebaseHTTPProjectionEnvelopeV1(t *testing.T) {
	chunks := []*pb.CodebaseChunk{{CandidateId: "chunk:1", PacketKey: "packet:1"}}
	for _, tc := range []struct {
		qualified  bool
		projection string
		want       bool
	}{
		{true, "sha256:recipe", true}, {false, "sha256:recipe", false}, {true, "", false},
	} {
		raw, err := json.Marshal(codebaseHTTPChunksWithProjectionV1(chunks, tc.projection, tc.qualified))
		if err != nil {
			t.Fatal(err)
		}
		var rows []map[string]any
		if err := json.Unmarshal(raw, &rows); err != nil {
			t.Fatal(err)
		}
		if rows[0]["candidate_id"] != "chunk:1" || rows[0]["packet_key"] != "packet:1" {
			t.Fatal("candidate identity lost")
		}
		_, present := rows[0]["projection_revision"]
		if present != tc.want {
			t.Fatalf("projection presence = %v, want %v", present, tc.want)
		}
	}
}
