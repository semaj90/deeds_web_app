package main

import (
	"context"
	"crypto/sha256"
	"fmt"
	"strconv"
	"strings"
	"testing"

	pb "github.com/deeds-web-app/services/go-retrieval-service/proto/retrieval"
	sharedpb "github.com/deeds-web-app/services/go-retrieval-service/proto/shared"
	"github.com/jackc/pgx/v5/pgxpool"
)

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
