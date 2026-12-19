package main

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"unicode/utf8"

	pb "github.com/deeds-web-app/services/go-retrieval-service/proto/retrieval"
)

type semanticAstSpanDescriptorV1 struct {
	Status              string `json:"status"`
	Method              string `json:"method"`
	SourceRef           string `json:"sourceRef"`
	SourceRevision      string `json:"sourceRevision"`
	SourceByteLength    int64  `json:"sourceByteLength"`
	StartByte           int64  `json:"startByte"`
	EndByte             int64  `json:"endByte"`
	SourceSpanDigest    string `json:"sourceSpanDigest"`
	ChunkContentSHA256  string `json:"chunkContentSha256"`
	ChunkRecipeRevision string `json:"chunkRecipeRevision"`
}

func verifySemanticAstSpanV1(d semanticAstSpanDescriptorV1, source, chunk []byte, ref, revision string) (string, bool) {
	if d.Status != "BYTE_MATCH_NOT_ADMITTED" || d.SourceRef != ref || d.SourceRevision != revision ||
		d.SourceByteLength != int64(len(source)) || d.StartByte < 0 || d.EndByte > int64(len(source)) || d.EndByte <= d.StartByte {
		return "", false
	}
	recipe := "raw_v1"
	switch d.Method {
	case "EXACT_PRODUCER_BYTE_RANGE", "UNIQUE_EXACT_CONTENT_MATCH":
	case "UNIQUE_CRLF_TO_LF_NORMALIZED_MATCH":
		if d.ChunkRecipeRevision != "crlf_to_lf_v1" || strings.TrimPrefix(d.ChunkContentSHA256, "sha256:") != semanticAstDigestV1(chunk) {
			return "", false
		}
		recipe = "crlf_to_lf_v1"
	default:
		return "", false
	}
	raw := source[d.StartByte:d.EndByte]
	return recipe, semanticAstChunkBytesMatchV1(raw, chunk, recipe) && strings.TrimPrefix(d.SourceSpanDigest, "sha256:") == semanticAstDigestV1(raw)
}

// readSemanticAstPacketsV1 never creates packet stamps or source bindings.
// A configured workspace scope and an independently readable source root are required.
func (s *retrievalServer) readSemanticAstPacketsV1(ctx context.Context, req *pb.SemanticAstPacketRequest) *pb.SemanticAstPacketResponse {
	ac := req.GetAtlasContext()
	fail := func(code string) *pb.SemanticAstPacketResponse {
		return &pb.SemanticAstPacketResponse{Receipt: unavailableAtlasReceipt(ac, "atlas.semantic-ast-packets", code)}
	}
	// The selected execution's repo:root bridge is qualified for this authority only.
	if s.pool == nil || s.cfg.ASTSourceRoot == "" || s.cfg.ASTRepoID != "deeds-web-app" || s.cfg.ASTWorkspaceID == "" {
		return fail("ATLAS_SEMANTIC_AST_JOIN_UNAVAILABLE")
	}
	if ac.GetWorkspaceId() != s.cfg.ASTWorkspaceID || !isSHA256Revision(ac.GetWorkspaceRevision()) ||
		!isSHA256Revision(ac.GetPacketRevision()) || !isSHA256Revision(ac.GetSourceRevision()) ||
		(req.GetPacketKey() != "" && req.GetPacketKey() != ac.GetPacketKey()) || req.GetSourceRef() == "" {
		return fail("AST_SCOPE_MISMATCH")
	}
	for _, part := range strings.Split(req.GetSourceRef(), "/") {
		if part == "" || part == "." || part == ".." || strings.ContainsAny(part, `\:`) || strings.ContainsRune(part, 0) {
			return fail("AST_SOURCE_SCOPE_INVALID")
		}
	}
	limit := int(req.GetLimit())
	if limit <= 0 {
		limit = 16
	}
	if limit > 64 {
		limit = 64
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return fail("AST_READBACK_UNAVAILABLE")
	}
	defer tx.Rollback(ctx)
	if _, err = tx.Exec(ctx, "SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY"); err != nil {
		return fail("AST_READBACK_UNAVAILABLE")
	}
	rows, err := tx.Query(ctx, `SELECT p.content_hash, p.metadata->'canonical_packet_admission'->>'packetRevision',
		p.metadata->'canonical_packet_admission'->>'workspaceRevision',
		p.metadata->'canonical_packet_admission'->>'authorityScope',
		p.metadata->'canonical_packet_admission'->>'bindingChecksum',
		c.chunk_id,c.content,c.content_hash,c.metadata->'source_span',
		sv.upstream_node_id,sv.qualified_name,sv.byte_start,sv.byte_end,
		a.node_kind,a.qualified_symbol,COALESCE(a.parent_tree_node_id,''),a.start_byte,a.end_byte,
		a.parser_name,a.parser_version,a.grammar_version,a.source_content_hash,
		b.content_digest,b.byte_length,b.binding_checksum,b.producer_revision,
		p.metadata->'canonical_packet_admission'->>'executionId'
	FROM public.atlas_packets p
	JOIN public.atlas_workspace_source_bindings b ON b.repo_id=$1 AND b.workspace_revision=p.workspace_revision_key
	  AND b.canonical_source_ref=p.source_ref AND b.source_revision=p.source_revision
	JOIN public.atlas_repository_identity ri ON ri.source_authority_repo_id=b.repo_id
	JOIN public.graphify_executions e ON e.execution_id::text=p.metadata->'canonical_packet_admission'->>'executionId'
	  AND e.workspace_revision::text=p.workspace_revision_key AND e.workspace_id::text=p.workspace_id
	  AND e.canonical_authority IS TRUE AND e.status IN ('COMPLETED','COMPLETED_REUSED')
	JOIN public.graphify_execution_authority ea ON ea.execution_id=e.execution_id
	  AND ea.workspace_id=e.workspace_id AND ea.workspace_revision=e.workspace_revision
	  AND ea.authority_state IN ('SELECTED','LEGACY_IMPORTED')
	JOIN public.graphify_execution_file_membership_v2 em ON em.execution_id=e.execution_id
	  AND em.repository_id='repo:root' AND em.workspace_revision::text=p.workspace_revision_key
	  AND em.source_ref::text=p.source_ref AND em.code_source_revision::text=p.source_revision
	  AND replace(em.content_hash::text,'sha256:','')=b.content_digest AND em.byte_length=b.byte_length
	JOIN public.atlas_packet_chunk_lineage l ON l.packet_key=p.packet_key AND l.source_ref=p.source_ref
	  AND l.source_revision=p.source_revision AND l.revision_status='PROVEN'
	  AND l.membership_status IN ('EXACT_SINGLE_MEMBER','EXACT_MULTI_MEMBER')
	JOIN public.codebase_chunk_index c ON c.id=l.chunk_row_id AND c.chunk_id::text=l.canonical_chunk_id
	  AND c.source_ref=p.source_ref AND c.source_revision=p.source_revision AND c.repo_id=ri.repository_id
	  AND c.workspace_revision=p.workspace_revision_key
	JOIN public.atlas_symbol_versions sv ON sv.packet_key=p.packet_key AND sv.source_ref=p.source_ref
	  AND sv.source_revision=p.source_revision AND sv.workspace_revision=p.workspace_revision_key
	  AND sv.upstream_chunk_id=l.canonical_chunk_id
	JOIN public.atlas_symbol_registry sr ON sr.stable_symbol_id=sv.stable_symbol_id AND sr.status='active'
	JOIN public.atlas_ast_nodes a ON a.tree_node_id=sv.upstream_node_id AND a.source_revision=p.source_revision
	WHERE p.packet_key=$2 AND p.source_ref=$3 AND p.source_revision=$4 AND p.workspace_revision_key=$5
	  AND p.workspace_id=$6 AND a.relative_path=lower(p.source_ref) AND a.repo_id=ri.repository_id
	  AND p.repository_id=ri.repository_id AND a.workspace_id=p.workspace_id
	  AND a.source_content_hash IN (b.content_digest,p.source_revision)
	ORDER BY sv.symbol_version_id,c.id LIMIT $7`,
		s.cfg.ASTRepoID, ac.GetPacketKey(), req.GetSourceRef(), ac.GetSourceRevision(),
		ac.GetWorkspaceRevision(), ac.GetWorkspaceId(), 257)
	if err != nil {
		return fail("AST_READBACK_UNAVAILABLE")
	}
	defer rows.Close()
	root, err := filepath.Abs(s.cfg.ASTSourceRoot)
	if err != nil {
		return fail("AST_SOURCE_READBACK_UNAVAILABLE")
	}
	root, err = filepath.EvalSymlinks(root)
	if err != nil {
		return fail("AST_SOURCE_READBACK_UNAVAILABLE")
	}
	target, err := filepath.EvalSymlinks(filepath.Join(root, filepath.FromSlash(req.GetSourceRef())))
	if err != nil {
		return fail("AST_SOURCE_READBACK_UNAVAILABLE")
	}
	rel, err := filepath.Rel(root, target)
	if err != nil || rel == "." || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) || filepath.IsAbs(rel) {
		return fail("AST_SOURCE_SCOPE_INVALID")
	}
	info, err := os.Stat(target)
	if err != nil || !info.Mode().IsRegular() || info.Size() > 16*1024*1024 {
		return fail("AST_SOURCE_READBACK_UNAVAILABLE")
	}
	f, err := os.Open(target)
	if err != nil {
		return fail("AST_SOURCE_READBACK_UNAVAILABLE")
	}
	defer f.Close()
	source, err := io.ReadAll(io.LimitReader(f, 16*1024*1024+1))
	if len(source) > 16*1024*1024 {
		return fail("AST_SOURCE_READBACK_UNAVAILABLE")
	}
	if err != nil || !utf8.Valid(source) || "sha256:"+semanticAstDigestV1(source) != ac.GetSourceRevision() {
		return fail("AST_SOURCE_BYTES_MISMATCH")
	}
	var packets []*pb.SemanticAstPacket
	seen := map[string]bool{}
	count := 0
	for rows.Next() {
		count++
		var digest, stamp, workspace, scope, checksum, chunkID, content, contentHash string
		var node, symbol, kind, astSymbol, parent, parser, parserRev, grammar, sourceHash, bindingDigest, storedChecksum, producer, execution string
		var span json.RawMessage
		var start, end, nodeStart, nodeEnd, byteLength int64
		if err := rows.Scan(&digest, &stamp, &workspace, &scope, &checksum, &chunkID, &content, &contentHash, &span,
			&node, &symbol, &start, &end, &kind, &astSymbol, &parent, &nodeStart, &nodeEnd, &parser, &parserRev, &grammar,
			&sourceHash, &bindingDigest, &byteLength, &storedChecksum, &producer, &execution); err != nil {
			continue
		}
		bindingPreimage := strings.Join([]string{s.cfg.ASTRepoID, workspace, req.GetSourceRef(), ac.GetSourceRevision(), bindingDigest, fmt.Sprint(byteLength), producer}, ":")
		if stamp != ac.GetPacketRevision() || workspace != ac.GetWorkspaceRevision() ||
			scope != "ADMITTED_EXECUTION_SOURCE_BINDING" || checksum != storedChecksum ||
			producer == "" || execution == "" || semanticAstDigestV1([]byte(bindingPreimage)) != storedChecksum ||
			!isSHA256Revision("sha256:"+checksum) || digest != bindingDigest ||
			bindingDigest != semanticAstDigestV1(source) || byteLength != int64(len(source)) ||
			strings.TrimPrefix(sourceHash, "sha256:") != bindingDigest || astSymbol != symbol {
			continue
		}
		// Recheck the existing source-span descriptor against the actual file.
		chunk := []byte(content)
		var descriptor semanticAstSpanDescriptorV1
		if json.Unmarshal(span, &descriptor) != nil {
			continue
		}
		recipe, valid := verifySemanticAstSpanV1(descriptor, source, chunk, req.GetSourceRef(), ac.GetSourceRevision())
		if !valid {
			continue
		}
		if !semanticAstStoredChunkHashMatchesV1(req.GetSourceRef(), chunkID, contentHash, chunk) || start < nodeStart || end > nodeEnd {
			continue
		}
		packet := &pb.SemanticAstPacket{WorkspaceId: ac.GetWorkspaceId(), WorkspaceRevision: ac.GetWorkspaceRevision(),
			PacketKey: ac.GetPacketKey(), PacketRevision: stamp, SourceRef: req.GetSourceRef(), SourceRevision: ac.GetSourceRevision(),
			ContentHash: contentHash, ChunkId: chunkID, TreeNodeId: node, NodeKind: kind, QualifiedSymbol: symbol,
			ParentTreeNodeId: parent, ByteStart: start, ByteEnd: end, ParserName: parser, ParserRevision: parserRev,
			GrammarRevision: grammar}
		if start < 0 || end <= start || end > int64(len(source)) {
			continue
		}
		packet.AstContentHash = semanticAstDigestV1(source[start:end])
		e := semanticAstEvidenceV1{PacketRevision: stamp, PacketContentDigest: digest, WorkspaceID: ac.GetWorkspaceId(),
			WorkspaceRevision: workspace, SourceRef: req.GetSourceRef(), SourceRevision: ac.GetSourceRevision(),
			ChunkID: chunkID, TreeNodeID: node, QualifiedSymbol: symbol, ParserRevision: parserRev, GrammarRevision: grammar,
			SourceBytes: source, ChunkBytes: chunk, ChunkRecipe: recipe, Start: start, End: end, ChunkStart: descriptor.StartByte, ChunkEnd: descriptor.EndByte, Admitted: true}
		if validateSemanticAstBindingV1(ac, packet, e) != nil {
			continue
		}
		if seen[node] {
			return fail("AST_BINDING_AMBIGUOUS_OR_UNAVAILABLE")
		}
		seen[node] = true
		packets = append(packets, packet)
	}
	if rows.Err() != nil || count > 256 {
		return fail("AST_BINDING_AMBIGUOUS_OR_UNAVAILABLE")
	}
	if len(packets) == 0 {
		return fail("ATLAS_SEMANTIC_AST_JOIN_UNAVAILABLE")
	}
	if len(packets) > limit {
		packets = packets[:limit]
	}
	body, _ := json.Marshal(packets)
	receipt := namedCodebaseReceipt(ac, "atlas.semantic-ast-packets", true, len(packets), 1, "SOURCE_BYTES_VERIFIED", "", "sha256:"+semanticAstDigestV1(body))
	return &pb.SemanticAstPacketResponse{Packets: packets, Receipt: receipt}
}
