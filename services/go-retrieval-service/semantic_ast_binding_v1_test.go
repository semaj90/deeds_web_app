package main

import (
	"encoding/json"
	"strings"
	"testing"

	pb "github.com/deeds-web-app/services/go-retrieval-service/proto/retrieval"
	sharedpb "github.com/deeds-web-app/services/go-retrieval-service/proto/shared"
)

func TestSemanticAstStoredChunkHashRecipes(t *testing.T) {
	content := []byte("export const x = 1")
	ref := "src/a.ts"
	id := "fullrepo:" + ref + ":12"
	indexed := semanticAstDigestV1(append([]byte(ref+":12:"), content...))
	if !semanticAstStoredChunkHashMatchesV1(ref, id, indexed, content) ||
		!semanticAstStoredChunkHashMatchesV1(ref, id, semanticAstDigestV1(content), content) {
		t.Fatal("valid chunk hash recipe refused")
	}
	for _, wrong := range []string{"fullrepo:src/b.ts:12", "fullrepo:src/a.ts:13", "fullrepo:src/a.ts:not-a-number"} {
		if semanticAstStoredChunkHashMatchesV1(ref, wrong, indexed, content) {
			t.Fatalf("accepted substituted chunk %s", wrong)
		}
	}
}

func TestSemanticAstWireReceiptEncodingV1(t *testing.T) {
	p := &pb.SemanticAstPacket{WorkspaceId: "ws", WorkspaceRevision: "ws-rev", PacketKey: "packet", PacketRevision: "packet-rev",
		SourceRef: "a.ts", SourceRevision: "source-rev", ContentHash: strings.Repeat("a", 64), ChunkId: "chunk", TreeNodeId: "node",
		NodeKind: "interface_declaration", QualifiedSymbol: "Foo<T>", ByteStart: 1, ByteEnd: 9, ParserName: "tree-sitter",
		ParserRevision: "p", GrammarRevision: "g", AstContentHash: strings.Repeat("b", 64)}
	wire, err := json.Marshal([]*pb.SemanticAstPacket{p})
	if err != nil {
		t.Fatal(err)
	}
	const expected = `[{"workspace_id":"ws","workspace_revision":"ws-rev","packet_key":"packet","packet_revision":"packet-rev","source_ref":"a.ts","source_revision":"source-rev","content_hash":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","chunk_id":"chunk","tree_node_id":"node","node_kind":"interface_declaration","qualified_symbol":"Foo\u003cT\u003e","byte_start":1,"byte_end":9,"parser_name":"tree-sitter","parser_revision":"p","grammar_revision":"g","ast_content_hash":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"}]`
	if string(wire) != expected {
		t.Fatal("semantic AST receipt encoding changed")
	}
}

func TestSemanticAstChunkNormalizationV1(t *testing.T) {
	raw := []byte("export interface Foo {\r\n  x: string;\r\n}")
	stored := []byte("export interface Foo {\n  x: string;\n}")
	for _, tc := range []struct {
		recipe string
		chunk  []byte
		want   bool
	}{
		{"crlf_to_lf_v1", stored, true},
		{"raw_v1", stored, false},
		{"raw_v1", raw, true},
		{"unknown", stored, false},
		{"crlf_to_lf_v1", []byte("modified"), false},
		{"crlf_to_lf_v1", []byte{0xff}, false},
	} {
		if got := semanticAstChunkBytesMatchV1(raw, tc.chunk, tc.recipe); got != tc.want {
			t.Errorf("recipe %s: got %v, want %v", tc.recipe, got, tc.want)
		}
	}
}

func TestSemanticAstBindingV1(t *testing.T) {
	source := []byte("// x\nfunc run() {}\n")
	chunk := source[5:18]
	rev := "sha256:" + semanticAstDigestV1(source)
	packetDigest := strings.Repeat("b", 64)
	packetRev, err := packetRevisionFromContentV1("packet", "a.go", rev, packetDigest)
	if err != nil {
		t.Fatal(err)
	}
	ctx := &sharedpb.AtlasRequestContextV2{ToolCallId: "tool", RunId: "run", WorkspaceId: "ws", WorkspaceRevision: "ws-rev", PacketKey: "packet", PacketRevision: packetRev, SourceRevision: rev}
	p := &pb.SemanticAstPacket{WorkspaceId: "ws", WorkspaceRevision: "ws-rev", PacketKey: "packet", PacketRevision: packetRev, SourceRef: "a.go", SourceRevision: rev, ContentHash: semanticAstDigestV1(chunk), ChunkId: "chunk", TreeNodeId: "node", NodeKind: "function_declaration", QualifiedSymbol: "a.run", ByteStart: 10, ByteEnd: 13, ParserName: "tree-sitter", ParserRevision: "parser", GrammarRevision: "grammar", AstContentHash: semanticAstDigestV1(source[10:13])}
	e := semanticAstEvidenceV1{PacketRevision: packetRev, PacketContentDigest: packetDigest, WorkspaceID: "ws", WorkspaceRevision: "ws-rev", SourceRef: "a.go", SourceRevision: rev, ChunkID: "chunk", TreeNodeID: "node", QualifiedSymbol: "a.run", ParserRevision: "parser", GrammarRevision: "grammar", SourceBytes: source, ChunkBytes: chunk, Start: 10, End: 13, ChunkStart: 5, ChunkEnd: 18, Admitted: true}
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
		{"changed packet digest", func(v *semanticAstEvidenceV1) { v.PacketContentDigest = strings.Repeat("c", 64) }},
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

func TestSemanticAstBindingNormalizedChunkV1(t *testing.T) {
	source := []byte("export interface Foo {\r\n  x: string;\r\n}\r\n")
	chunk := []byte(strings.ReplaceAll(string(source), "\r\n", "\n"))
	rev := "sha256:" + semanticAstDigestV1(source)
	digest := strings.Repeat("b", 64)
	packetRev, err := packetRevisionFromContentV1("packet", "a.ts", rev, digest)
	if err != nil {
		t.Fatal(err)
	}
	ctx := &sharedpb.AtlasRequestContextV2{ToolCallId: "tool", RunId: "run", WorkspaceId: "ws", WorkspaceRevision: "ws-rev", PacketKey: "packet", PacketRevision: packetRev, SourceRevision: rev}
	p := &pb.SemanticAstPacket{WorkspaceId: "ws", WorkspaceRevision: "ws-rev", PacketKey: "packet", PacketRevision: packetRev,
		SourceRef: "a.ts", SourceRevision: rev, ContentHash: semanticAstDigestV1(chunk), ChunkId: "chunk", TreeNodeId: "node",
		NodeKind: "interface_declaration", QualifiedSymbol: "Foo", ByteStart: 7, ByteEnd: 20, ParserName: "tree-sitter",
		ParserRevision: "parser", GrammarRevision: "grammar", AstContentHash: semanticAstDigestV1(source[7:20])}
	e := semanticAstEvidenceV1{PacketRevision: packetRev, PacketContentDigest: digest, WorkspaceID: "ws", WorkspaceRevision: "ws-rev",
		SourceRef: "a.ts", SourceRevision: rev, ChunkID: "chunk", TreeNodeID: "node", QualifiedSymbol: "Foo",
		ParserRevision: "parser", GrammarRevision: "grammar", SourceBytes: source, ChunkBytes: chunk, ChunkRecipe: "crlf_to_lf_v1",
		Start: 7, End: 20, ChunkStart: 0, ChunkEnd: int64(len(source)), Admitted: true}
	if err := validateSemanticAstBindingV1(ctx, p, e); err != nil {
		t.Fatal(err)
	}
	e.ChunkRecipe = "raw_v1"
	if validateSemanticAstBindingV1(ctx, p, e) == nil {
		t.Fatal("normalized bytes accepted as raw")
	}
}

func TestPacketRevisionTypeScriptParityV1(t *testing.T) {
	got, err := packetRevisionFromContentV1("packet", "a.go", "sha256:"+strings.Repeat("a", 64), strings.Repeat("b", 64))
	if err != nil || got != "sha256:cf472321e1940a47460f43a69bf3c24646edfaf60a1108869e69e06557149e16" {
		t.Fatalf("TypeScript parity mismatch: %s %v", got, err)
	}
}
