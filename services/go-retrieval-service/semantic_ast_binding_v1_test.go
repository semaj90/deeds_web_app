package main

import (
	"testing"

	pb "github.com/deeds-web-app/services/go-retrieval-service/proto/retrieval"
	sharedpb "github.com/deeds-web-app/services/go-retrieval-service/proto/shared"
)

func TestSemanticAstBindingV1(t *testing.T) {
	source := []byte("// x\nfunc run() {}\n")
	chunk := source[5:18]
	rev := "sha256:" + semanticAstDigestV1(source)
	packetRev := "sha256:" + semanticAstDigestV1([]byte("fixture packet"))
	ctx := &sharedpb.AtlasRequestContextV2{ToolCallId: "tool", RunId: "run", WorkspaceId: "ws", WorkspaceRevision: "ws-rev", PacketKey: "packet", PacketRevision: packetRev, SourceRevision: rev}
	p := &pb.SemanticAstPacket{WorkspaceId: "ws", WorkspaceRevision: "ws-rev", PacketKey: "packet", PacketRevision: packetRev, SourceRef: "a.go", SourceRevision: rev, ContentHash: semanticAstDigestV1(chunk), ChunkId: "chunk", TreeNodeId: "node", NodeKind: "function_declaration", QualifiedSymbol: "a.run", ByteStart: 10, ByteEnd: 13, ParserName: "tree-sitter", ParserRevision: "parser", GrammarRevision: "grammar", AstContentHash: semanticAstDigestV1(source[10:13])}
	e := semanticAstEvidenceV1{PacketRevision: packetRev, WorkspaceID: "ws", WorkspaceRevision: "ws-rev", SourceRef: "a.go", SourceRevision: rev, ChunkID: "chunk", TreeNodeID: "node", QualifiedSymbol: "a.run", ParserRevision: "parser", GrammarRevision: "grammar", SourceBytes: source, ChunkBytes: chunk, Start: 10, End: 13, ChunkStart: 5, ChunkEnd: 18, Admitted: true}
	if err := validateSemanticAstBindingV1(ctx, p, e); err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		name   string
		mutate func(*semanticAstEvidenceV1)
	}{
		{"not admitted", func(v *semanticAstEvidenceV1) { v.Admitted = false }},
		{"wrong scope", func(v *semanticAstEvidenceV1) { v.WorkspaceID = "other" }},
		{"stale revision", func(v *semanticAstEvidenceV1) { v.PacketRevision = "stale" }},
		{"missing symbol", func(v *semanticAstEvidenceV1) { v.QualifiedSymbol = "" }},
		{"bad span", func(v *semanticAstEvidenceV1) { v.ChunkEnd = 999 }},
		{"wrong bytes", func(v *semanticAstEvidenceV1) { v.ChunkBytes = []byte("other") }},
	} {
		t.Run(tc.name, func(t *testing.T) {
			v := e
			tc.mutate(&v)
			if validateSemanticAstBindingV1(ctx, p, v) == nil {
				t.Fatal("expected rejection")
			}
		})
	}
}
