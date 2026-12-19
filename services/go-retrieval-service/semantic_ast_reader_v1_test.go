package main

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"

	pb "github.com/deeds-web-app/services/go-retrieval-service/proto/retrieval"
	sharedpb "github.com/deeds-web-app/services/go-retrieval-service/proto/shared"
	"github.com/jackc/pgx/v5/pgxpool"
)

func TestSemanticAstSpanTypeScriptFixtureV1(t *testing.T) {
	data, err := os.ReadFile(filepath.Join("..", "..", "scripts", "atlas", "fixtures", "semantic-ast-normalized-span-v1.json"))
	if err != nil {
		t.Fatal(err)
	}
	var fixture struct {
		Source, Chunk string
		Descriptor    semanticAstSpanDescriptorV1
	}
	if err := json.Unmarshal(data, &fixture); err != nil {
		t.Fatal(err)
	}
	recipe, ok := verifySemanticAstSpanV1(fixture.Descriptor, []byte(fixture.Source), []byte(fixture.Chunk), "a.ts", fixture.Descriptor.SourceRevision)
	if !ok || recipe != "crlf_to_lf_v1" || fixture.Descriptor.SourceRevision != "sha256:"+semanticAstDigestV1([]byte(fixture.Source)) {
		t.Fatal("TypeScript normalized span contract mismatch")
	}
}

func TestVerifySemanticAstSpanNormalizedDescriptorV1(t *testing.T) {
	source := []byte("before\r\nexport interface Foo {\r\n x: string;\r\n}\r\nafter")
	raw := []byte("export interface Foo {\r\n x: string;\r\n}")
	chunk := []byte("export interface Foo {\n x: string;\n}")
	d := semanticAstSpanDescriptorV1{Status: "BYTE_MATCH_NOT_ADMITTED", Method: "UNIQUE_CRLF_TO_LF_NORMALIZED_MATCH",
		SourceRef: "a.ts", SourceRevision: "sha256:" + semanticAstDigestV1(source), SourceByteLength: int64(len(source)),
		StartByte: 8, EndByte: int64(8 + len(raw)), SourceSpanDigest: "sha256:" + semanticAstDigestV1(raw),
		ChunkContentSHA256: "sha256:" + semanticAstDigestV1(chunk), ChunkRecipeRevision: "crlf_to_lf_v1"}
	if recipe, ok := verifySemanticAstSpanV1(d, source, chunk, "a.ts", d.SourceRevision); !ok || recipe != "crlf_to_lf_v1" {
		t.Fatal("valid normalized source span rejected")
	}
	for _, mutate := range []func(*semanticAstSpanDescriptorV1){
		func(v *semanticAstSpanDescriptorV1) { v.ChunkRecipeRevision = "unknown" },
		func(v *semanticAstSpanDescriptorV1) { v.ChunkContentSHA256 = "wrong" },
		func(v *semanticAstSpanDescriptorV1) { v.SourceSpanDigest = "wrong" },
		func(v *semanticAstSpanDescriptorV1) { v.SourceRevision = "stale" },
		func(v *semanticAstSpanDescriptorV1) { v.EndByte = int64(len(source) + 1) },
		func(v *semanticAstSpanDescriptorV1) { v.Method = "UNIQUE_EXACT_CONTENT_MATCH" },
	} {
		bad := d
		mutate(&bad)
		if _, ok := verifySemanticAstSpanV1(bad, source, chunk, "a.ts", d.SourceRevision); ok {
			t.Fatal("invalid descriptor accepted")
		}
	}
}

func TestSemanticAstReaderRejectsUnsafeScopeV1(t *testing.T) {
	s := &retrievalServer{pool: &pgxpool.Pool{}, cfg: config{ASTSourceRoot: ".", ASTRepoID: "deeds-web-app", ASTWorkspaceID: "ws"}}
	revision := "sha256:" + strings.Repeat("a", 64)
	for _, path := range []string{"../secret", "/etc/passwd", `a\b`, "a/./b", "C:/secret", "a//b"} {
		ac := &sharedpb.AtlasRequestContextV2{ToolCallId: "tool", RunId: "run", WorkspaceId: "ws", WorkspaceRevision: revision, PacketKey: "packet", PacketRevision: revision, SourceRevision: revision}
		r := s.readSemanticAstPacketsV1(context.Background(), &pb.SemanticAstPacketRequest{AtlasContext: ac, SourceRef: path})
		if r.GetReceipt().GetErrorCode() != "AST_SOURCE_SCOPE_INVALID" || r.GetReceipt().GetSucceeded() {
			t.Fatalf("unsafe path %q: %v", path, r.GetReceipt())
		}
	}
}

func TestNamedAstReceiptChecksumV1(t *testing.T) {
	ac := &sharedpb.AtlasRequestContextV2{ToolCallId: "tool", RunId: "run", WorkspaceId: "ws", WorkspaceRevision: "revision", PacketKey: "packet", PacketRevision: "packet-revision", SourceRevision: "source-revision"}
	r := namedCodebaseReceipt(ac, "atlas.semantic-ast-packets", true, 2, 1, "SOURCE_BYTES_VERIFIED", "", "sha256:output")
	preimage := strings.Join([]string{r.Schema, r.ReceiptId, r.ToolCallId, r.ToolName, r.RunId, r.WorkspaceId, r.WorkspaceRevision, r.PacketKey, r.PacketRevision, r.SourceRevision, strconv.FormatBool(r.Succeeded), strconv.Itoa(int(r.EvidenceCount)), r.ValidationStatus, "sha256:output", ""}, "\x00")
	digest := sha256.Sum256([]byte(preimage))
	if r.ReceiptChecksum != fmt.Sprintf("sha256:%x", digest) {
		t.Fatal("receipt tool identity is not sealed")
	}
}
