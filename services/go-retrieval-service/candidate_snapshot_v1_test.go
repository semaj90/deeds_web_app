package main

import (
	"testing"

	pb "github.com/deeds-web-app/services/go-retrieval-service/proto/retrieval"
	sharedpb "github.com/deeds-web-app/services/go-retrieval-service/proto/shared"
	"google.golang.org/protobuf/proto"
)

func TestCandidateSnapshotBindsIdentityOrderAndScores(t *testing.T) {
	a := &pb.CodebaseChunk{CandidateId: "chunk:α", PacketKey: "packet:1", SourceRef: "src/é.ts",
		SourceRevision: "source:1", WorkspaceRevision: "workspace:1", ContentHash: "content:1",
		RepresentationId: "semantic_768", RepresentationRevision: "rep:1",
		CandidateOrdinal: 3, Score: 0.75, CanonicalLineageStatus: "QUALIFIED"}
	b := proto.Clone(a).(*pb.CodebaseChunk)
	b.CandidateId = "chunk:2"
	want := codebaseCandidateSnapshotChecksumV1([]*pb.CodebaseChunk{a, b})
	if got := codebaseCandidateSnapshotChecksumV1([]*pb.CodebaseChunk{a}); got != "sha256:cba9daaa7ccefaea595a27e0ab1cdc71253615c0fe2d68885eae1f9755c86bdf" {
		t.Fatalf("cross-language snapshot digest = %s", got)
	}
	for _, change := range []func(*pb.CodebaseChunk){
		func(c *pb.CodebaseChunk) { c.CandidateId = "other" },
		func(c *pb.CodebaseChunk) { c.SourceRevision = "stale" },
		func(c *pb.CodebaseChunk) { c.WorkspaceRevision = "other" },
		func(c *pb.CodebaseChunk) { c.ContentHash = "changed" },
		func(c *pb.CodebaseChunk) { c.RepresentationRevision = "other" },
		func(c *pb.CodebaseChunk) { c.CandidateOrdinal++ },
		func(c *pb.CodebaseChunk) { c.Score = 0.5 },
		func(c *pb.CodebaseChunk) { c.CanonicalLineageStatus = "REVIEW_REQUIRED" },
	} {
		modified := proto.Clone(a).(*pb.CodebaseChunk)
		change(modified)
		if codebaseCandidateSnapshotChecksumV1([]*pb.CodebaseChunk{modified, b}) == want {
			t.Fatal("candidate mutation did not change snapshot")
		}
	}
	if codebaseCandidateSnapshotChecksumV1([]*pb.CodebaseChunk{b, a}) == want {
		t.Fatal("candidate reordering did not change snapshot")
	}
}

func TestSourceReadbackRejectsStaleAndOutsideScope(t *testing.T) {
	req := &pb.CodebaseSearchRequest{SourceRefs: []string{"src/a"}, SourceRevisionByRef: map[string]string{"src/a": "s1"},
		AtlasContext: &sharedpb.AtlasRequestContextV2{WorkspaceRevision: "w1"}}
	valid := qdrantChunk{SourceRef: "src/a", SourceRevision: "s1", WorkspaceRevision: "w1", CanonicalLineageStatus: "QUALIFIED"}
	if !validateCodebaseSourceReadback([]qdrantChunk{valid}, req) {
		t.Fatal("valid source rejected")
	}
	for _, change := range []func(*qdrantChunk){
		func(c *qdrantChunk) { c.SourceRef = "src/b" },
		func(c *qdrantChunk) { c.SourceRevision = "s2" },
		func(c *qdrantChunk) { c.WorkspaceRevision = "w2" },
		func(c *qdrantChunk) { c.CanonicalLineageStatus = "REVIEW_REQUIRED" },
	} {
		c := valid
		change(&c)
		if validateCodebaseSourceReadback([]qdrantChunk{c}, req) {
			t.Fatal("unqualified source admitted")
		}
	}
}
