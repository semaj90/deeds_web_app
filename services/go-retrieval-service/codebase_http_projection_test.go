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

func TestCodebaseHTTPProjectionCarriesOnlyQualifiedLineage(t *testing.T) {
	chunks := []*pb.CodebaseChunk{
		{CandidateId: "chunk:1", CanonicalLineageStatus: "QUALIFIED"},
		{CandidateId: "chunk:2", CanonicalLineageStatus: "REVIEW_REQUIRED"},
	}
	bindings := map[string]qdrantChunk{
		"chunk:1": {CanonicalRowID: "row:1", LineageBindingChecksum: "binding:1", LineageProducerRevision: "producer:1"},
		"chunk:2": {CanonicalRowID: "row:2"},
	}
	raw, err := json.Marshal(codebaseHTTPChunksWithProjectionV1(chunks, "sha256:recipe", true, bindings))
	if err != nil {
		t.Fatal(err)
	}
	var rows []map[string]any
	if err := json.Unmarshal(raw, &rows); err != nil {
		t.Fatal(err)
	}
	if rows[0]["physical_chunk_row_id"] != "row:1" || rows[0]["lineage_binding_checksum"] != "binding:1" || rows[0]["lineage_producer_revision"] != "producer:1" {
		t.Fatalf("qualified row lost lineage: %v", rows[0])
	}
	if _, present := rows[1]["physical_chunk_row_id"]; present {
		t.Fatal("unqualified row exposed a physical identity")
	}
}
