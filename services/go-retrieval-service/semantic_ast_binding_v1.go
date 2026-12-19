package main

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"strings"
	"unicode/utf8"

	pb "github.com/deeds-web-app/services/go-retrieval-service/proto/retrieval"
	sharedpb "github.com/deeds-web-app/services/go-retrieval-service/proto/shared"
)

// Evidence must come from an independently qualified reader, never the RPC caller.
// This validator does not confer admission or supply a production reader.
type semanticAstEvidenceV1 struct {
	PacketRevision, WorkspaceID, WorkspaceRevision, SourceRef, SourceRevision string
	PacketContentDigest                                                       string
	ChunkID, TreeNodeID, QualifiedSymbol, ParserRevision, GrammarRevision     string
	SourceBytes, ChunkBytes                                                   []byte
	ChunkRecipe                                                               string
	Start, End, ChunkStart, ChunkEnd                                          int64
	Admitted                                                                  bool
}

// packetRevisionFromContentV1 matches the fixed-key JSON preimage owned by
// derivePacketRevisionV1. Workspace and representation are deliberately separate.
func packetRevisionFromContentV1(key, ref, revision, digest string) (string, error) {
	for _, s := range []string{key, ref} {
		if s == "" || strings.TrimSpace(s) != s || !utf8.ValidString(s) {
			return "", errors.New("PACKET_REVISION_INPUT_INVALID")
		}
	}
	if !isSHA256Revision(revision) || len(digest) != 64 || strings.ToLower(digest) != digest {
		return "", errors.New("PACKET_REVISION_INPUT_INVALID")
	}
	if _, err := hex.DecodeString(digest); err != nil {
		return "", errors.New("PACKET_REVISION_INPUT_INVALID")
	}
	// JSON.stringify leaves Unicode and HTML characters unescaped.
	quote := func(s string) string {
		var b strings.Builder
		b.WriteByte('"')
		for _, r := range s {
			switch r {
			case '"', '\\':
				b.WriteByte('\\')
				b.WriteRune(r)
			case '\b':
				b.WriteString(`\b`)
			case '\f':
				b.WriteString(`\f`)
			case '\n':
				b.WriteString(`\n`)
			case '\r':
				b.WriteString(`\r`)
			case '\t':
				b.WriteString(`\t`)
			default:
				if r < 0x20 {
					fmt.Fprintf(&b, "\\u%04x", r)
				} else {
					b.WriteRune(r)
				}
			}
		}
		b.WriteByte('"')
		return b.String()
	}
	preimage := `{"contentDigest":` + quote(digest) + `,"packetKey":` + quote(key) +
		`,"packetSchemaRevision":"atlas-packet-schema-v1","schema":"atlas.packet-revision.v1","sourceRef":` +
		quote(ref) + `,"sourceRevision":` + quote(revision) + `}`
	return "sha256:" + semanticAstDigestV1([]byte(preimage)), nil
}

func semanticAstDigestV1(b []byte) string {
	h := sha256.Sum256(b)
	return hex.EncodeToString(h[:])
}

// Historical fullrepo chunks hash the source reference and ordinal with the content.
// Accept that recipe only for the exact source-qualified chunk identifier.
func semanticAstStoredChunkHashMatchesV1(sourceRef, chunkID, stored string, content []byte) bool {
	if stored == semanticAstDigestV1(content) {
		return true
	}
	prefix := "fullrepo:" + sourceRef + ":"
	if !strings.HasPrefix(chunkID, prefix) {
		return false
	}
	ordinal := strings.TrimPrefix(chunkID, prefix)
	if ordinal == "" || strings.Trim(ordinal, "0123456789") != "" {
		return false
	}
	return stored == semanticAstDigestV1(append([]byte(sourceRef+":"+ordinal+":"), content...))
}

func validateSemanticAstBindingV1(ctx *sharedpb.AtlasRequestContextV2, packet *pb.SemanticAstPacket, e semanticAstEvidenceV1) error {
	if !completeAtlasRequestIdentity(ctx) || packet == nil || !e.Admitted ||
		len(ctx.GetPacketRevision()) != 71 || ctx.GetPacketRevision()[:7] != "sha256:" {
		return errors.New("AST_BINDING_UNQUALIFIED")
	}
	if _, err := hex.DecodeString(ctx.GetPacketRevision()[7:]); err != nil {
		return errors.New("AST_BINDING_UNQUALIFIED")
	}
	derived, err := packetRevisionFromContentV1(ctx.GetPacketKey(), e.SourceRef, e.SourceRevision, e.PacketContentDigest)
	if err != nil || derived != e.PacketRevision {
		return errors.New("AST_BINDING_PACKET_REVISION_MISMATCH")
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
		!semanticAstStoredChunkHashMatchesV1(e.SourceRef, e.ChunkID, packet.GetContentHash(), e.ChunkBytes) {
		return errors.New("AST_BINDING_BYTES_MISMATCH")
	}
	start, end := packet.GetByteStart(), packet.GetByteEnd()
	if start != e.Start || end != e.End || start < 0 || end <= start || end > int64(len(e.SourceBytes)) ||
		packet.GetAstContentHash() != semanticAstDigestV1(e.SourceBytes[start:end]) ||
		e.ChunkStart < 0 || e.ChunkEnd > int64(len(e.SourceBytes)) || e.ChunkEnd <= e.ChunkStart ||
		start < e.ChunkStart || end > e.ChunkEnd || !semanticAstChunkBytesMatchV1(e.SourceBytes[e.ChunkStart:e.ChunkEnd], e.ChunkBytes, e.ChunkRecipe) {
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

// The recipe must come from a validated source-span descriptor, never the caller.
func semanticAstChunkBytesMatchV1(raw, stored []byte, recipe string) bool {
	if !utf8.Valid(raw) || !utf8.Valid(stored) {
		return false
	}
	switch recipe {
	case "", "raw_v1":
		return bytes.Equal(raw, stored)
	case "crlf_to_lf_v1":
		return bytes.Equal(bytes.ReplaceAll(raw, []byte("\r\n"), []byte("\n")), stored)
	default:
		return false
	}
}
