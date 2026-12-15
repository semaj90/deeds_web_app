package main

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"unicode/utf8"

	pb "github.com/deeds-web-app/services/go-retrieval-service/proto/retrieval"
	sharedpb "github.com/deeds-web-app/services/go-retrieval-service/proto/shared"
)

// Evidence must come from an independently qualified reader, never the RPC caller.
// This validator does not confer admission or supply a production reader.
type semanticAstEvidenceV1 struct {
	PacketRevision, WorkspaceID, WorkspaceRevision, SourceRef, SourceRevision string
	ChunkID, TreeNodeID, QualifiedSymbol, ParserRevision, GrammarRevision     string
	SourceBytes, ChunkBytes                                                   []byte
	Start, End, ChunkStart, ChunkEnd                                          int64
	Admitted                                                                  bool
}

func semanticAstDigestV1(b []byte) string {
	h := sha256.Sum256(b)
	return hex.EncodeToString(h[:])
}

func validateSemanticAstBindingV1(ctx *sharedpb.AtlasRequestContextV2, packet *pb.SemanticAstPacket, e semanticAstEvidenceV1) error {
	if !completeAtlasRequestIdentity(ctx) || packet == nil || !e.Admitted ||
		len(ctx.GetPacketRevision()) != 71 || ctx.GetPacketRevision()[:7] != "sha256:" {
		return errors.New("AST_BINDING_UNQUALIFIED")
	}
	if _, err := hex.DecodeString(ctx.GetPacketRevision()[7:]); err != nil {
		return errors.New("AST_BINDING_UNQUALIFIED")
	}
	if packet.GetWorkspaceId() != ctx.GetWorkspaceId() || e.WorkspaceID != ctx.GetWorkspaceId() ||
		packet.GetWorkspaceRevision() != ctx.GetWorkspaceRevision() || e.WorkspaceRevision != ctx.GetWorkspaceRevision() ||
		packet.GetPacketKey() != ctx.GetPacketKey() || packet.GetPacketRevision() != ctx.GetPacketRevision() ||
		e.PacketRevision != ctx.GetPacketRevision() || packet.GetSourceRef() != e.SourceRef ||
		packet.GetSourceRevision() != e.SourceRevision || (ctx.GetSourceRevision() != "" && ctx.GetSourceRevision() != e.SourceRevision) {
		return errors.New("AST_BINDING_IDENTITY_MISMATCH")
	}
	if e.SourceRef == "" || e.SourceRevision != "sha256:"+semanticAstDigestV1(e.SourceBytes) ||
		packet.GetChunkId() == "" || packet.GetChunkId() != e.ChunkID || len(e.ChunkBytes) == 0 ||
		packet.GetContentHash() != semanticAstDigestV1(e.ChunkBytes) {
		return errors.New("AST_BINDING_BYTES_MISMATCH")
	}
	start, end := packet.GetByteStart(), packet.GetByteEnd()
	if start != e.Start || end != e.End || start < 0 || end <= start || end > int64(len(e.SourceBytes)) ||
		packet.GetAstContentHash() != semanticAstDigestV1(e.SourceBytes[start:end]) ||
		e.ChunkStart < 0 || e.ChunkEnd > int64(len(e.SourceBytes)) || e.ChunkEnd <= e.ChunkStart ||
		start < e.ChunkStart || end > e.ChunkEnd || !bytes.Equal(e.ChunkBytes, e.SourceBytes[e.ChunkStart:e.ChunkEnd]) {
		return errors.New("AST_BINDING_SPAN_MISMATCH")
	}
	if !utf8.Valid(e.SourceBytes[start:end]) || !utf8.Valid(e.ChunkBytes) {
		return errors.New("AST_BINDING_SPAN_MISMATCH")
	}
	if e.TreeNodeID == "" || packet.GetTreeNodeId() != e.TreeNodeID || e.QualifiedSymbol == "" ||
		packet.GetQualifiedSymbol() != e.QualifiedSymbol || packet.GetNodeKind() == "" ||
		e.ParserRevision == "" || packet.GetParserRevision() != e.ParserRevision ||
		e.GrammarRevision == "" || packet.GetGrammarRevision() != e.GrammarRevision || packet.GetParserName() == "" {
		return errors.New("AST_BINDING_SYMBOL_MISMATCH")
	}
	return nil
}
