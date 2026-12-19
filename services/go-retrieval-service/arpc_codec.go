package main

import (
	"bytes"
	"compress/zlib"
	"crypto/sha256"
	"encoding/binary"
	"encoding/json"
	"errors"
	"io"
	"strconv"
	"strings"

	"github.com/pierrec/lz4/v4"
	"github.com/vmihailenco/msgpack/v5"
	"github.com/vmihailenco/msgpack/v5/msgpcode"
)

// EncodeARPCV1 uses the existing ARPC framing and MessagePack codec.
// Compression is explicit; callers still own canonical binding and admission.
func EncodeARPCV1(payload map[string]any, compression string, maxBytes int64) ([]byte, error) {
	if payload == nil || maxBytes < 1 || maxBytes > 64<<20 {
		return nil, errors.New("RPC_BODY_BUDGET_INVALID")
	}
	if err := validateARPCKeysV1(payload, 0); err != nil {
		return nil, err
	}
	raw, err := msgpack.Marshal(payload)
	if err != nil || int64(len(raw)) > maxBytes {
		return nil, errors.New("RPC_MSGPACK_OR_BUDGET_INVALID")
	}
	codec, body := byte(1), raw
	if compression != "none" {
		if int64(len(raw))+1 > maxBytes {
			return nil, errors.New("RPC_BODY_BUDGET_EXCEEDED")
		}
		var buf bytes.Buffer
		var writer io.WriteCloser
		switch compression {
		case "zlib":
			codec, writer = 2, zlib.NewWriter(&buf)
		case "lz4":
			codec, writer = 3, lz4.NewWriter(&buf)
		default:
			return nil, errors.New("RPC_COMPRESSION_UNSUPPORTED")
		}
		if _, err = writer.Write(append([]byte{1}, raw...)); err != nil {
			_ = writer.Close()
			return nil, err
		}
		if err = writer.Close(); err != nil {
			return nil, err
		}
		body = buf.Bytes()
	}
	if int64(len(body)) > maxBytes {
		return nil, errors.New("RPC_BODY_BUDGET_EXCEEDED")
	}
	packet := make([]byte, 10, 42+len(body))
	copy(packet, "ARPC")
	packet[4], packet[5] = 1, codec
	binary.LittleEndian.PutUint32(packet[6:], uint32(len(body)))
	packet = append(packet, body...)
	digest := sha256.Sum256(body)
	packet = append(packet, digest[:]...)
	// Validate the encoded tree as well, including values supplied as typed
	// Go containers that the input-level key walk cannot inspect.
	if _, err := DecodeARPCV1(packet, maxBytes); err != nil {
		return nil, err
	}
	return packet, nil
}

// VerifyARPCChunkBindingV1 binds the existing Arrow/ARPC row fields to a
// separately hydrated canonical candidate. The ordinal must already have passed
// the current epoch/ACL gate. A valid envelope alone grants no eligibility.
func VerifyARPCChunkBindingV1(payload map[string]any, candidate qdrantChunk, eligibleOrdinal int64) error {
	if candidate.CandidateID == "" || candidate.CandidateOrdinal == nil ||
		*candidate.CandidateOrdinal != eligibleOrdinal || eligibleOrdinal < 0 ||
		candidate.SourceRef == "" || candidate.SourceRevision == "" || candidate.ContentHash == "" ||
		candidate.CanonicalLineageStatus != "QUALIFIED" {
		return errors.New("RPC_CANONICAL_CANDIDATE_UNQUALIFIED")
	}
	var ordinal int64
	var validOrdinal bool
	switch value := payload["candidateOrdinal"].(type) {
	case int64:
		ordinal, validOrdinal = value, true
	case int8:
		ordinal, validOrdinal = int64(value), true
	case int16:
		ordinal, validOrdinal = int64(value), true
	case int32:
		ordinal, validOrdinal = int64(value), true
	case uint8:
		ordinal, validOrdinal = int64(value), true
	case uint16:
		ordinal, validOrdinal = int64(value), true
	case uint32:
		ordinal, validOrdinal = int64(value), true
	case uint64:
		if value <= uint64(^uint64(0)>>1) {
			ordinal, validOrdinal = int64(value), true
		}
	case int:
		ordinal, validOrdinal = int64(value), true
	case json.Number:
		var err error
		ordinal, err = strconv.ParseInt(string(value), 10, 64)
		validOrdinal = err == nil
	}
	if !validOrdinal || ordinal != eligibleOrdinal {
		return errors.New("RPC_ORDINAL_MISMATCH")
	}
	for key, expected := range map[string]string{
		"chunkId": candidate.CandidateID, "sourceRef": candidate.SourceRef,
		"sourceRevision": candidate.SourceRevision, "chunkSha256": candidate.ContentHash,
	} {
		value, ok := payload[key].(string)
		if !ok || value != expected {
			return errors.New("RPC_CANONICAL_BINDING_MISMATCH")
		}
	}
	return nil
}

// EncodeHydratedCandidateARPCV1 transports metadata only. The caller must
// independently enforce the current source, authorization and ordinal fence.
func EncodeHydratedCandidateARPCV1(c qdrantChunk, compression string) ([]byte, error) {
	if c.CanonicalLineageStatus != "QUALIFIED" || c.CandidateOrdinal == nil || *c.CandidateOrdinal < 0 ||
		c.CandidateID == "" || c.SourceRef == "" || c.SourceRevision == "" || c.WorkspaceRevision == "" ||
		c.ContentHash == "" || c.RepresentationID == "" || c.RepresentationRevision == "" {
		return nil, errors.New("RPC_CANONICAL_CANDIDATE_UNQUALIFIED")
	}
	return EncodeARPCV1(map[string]any{
		"candidateOrdinal": *c.CandidateOrdinal, "chunkId": c.CandidateID,
		"sourceRef": c.SourceRef, "sourceRevision": c.SourceRevision,
		"chunkSha256": c.ContentHash, "workspaceRevision": c.WorkspaceRevision,
		"representationId": c.RepresentationID, "representationRevision": c.RepresentationRevision,
	}, compression, 64<<10)
}

// DecodeQualifiedCandidateTransportV1 is the bounded integration seam for
// hydrated candidates. The caller supplies the live epoch/ACL decision and must
// recheck it before publishing results. No transport field grants admission.
func DecodeQualifiedCandidateTransportV1(packet, featureBlock []byte, candidate qdrantChunk,
	eligibleOrdinal int64, featureRevision uint32, maxBytes int64) (*PackedFeatureBlockV1, error) {
	payload, err := DecodeARPCV1(packet, maxBytes)
	if err != nil {
		return nil, err
	}
	if err = VerifyARPCChunkBindingV1(payload, candidate, eligibleOrdinal); err != nil {
		return nil, err
	}
	block, err := DecodePackedFeatureBlockV1(featureBlock, featureRevision, uint64(maxBytes))
	if err != nil {
		return nil, err
	}
	// This adapter accepts one candidate row. Bulk tile ordering requires a
	// separately verified ordinal map and must never be inferred from row order.
	if block.CandidateCount != 1 {
		return nil, errors.New("RPC_FEATURE_ROW_COUNT_MISMATCH")
	}
	return block, nil
}

// DecodeARPCV1 verifies the existing Python ARPC envelope before decoding.
// maxBytes bounds both compressed and expanded bodies. Payloads remain proposals
// until the caller independently checks source, ordinal and authorization.
func DecodeARPCV1(packet []byte, maxBytes int64) (map[string]any, error) {
	if maxBytes < 1 || maxBytes > 64<<20 {
		return nil, errors.New("RPC_BODY_BUDGET_INVALID")
	}
	if len(packet) < 42 || string(packet[:4]) != "ARPC" || packet[4] != 1 {
		return nil, errors.New("RPC_PACKET_HEADER_INVALID")
	}
	n := int64(binary.LittleEndian.Uint32(packet[6:10]))
	if n > maxBytes {
		return nil, errors.New("RPC_BODY_BUDGET_EXCEEDED")
	}
	if int64(len(packet)) != 42+n {
		return nil, errors.New("RPC_PACKET_LENGTH_MISMATCH")
	}
	body := packet[10 : 10+n]
	digest := sha256.Sum256(body)
	if !bytes.Equal(digest[:], packet[10+n:]) {
		return nil, errors.New("RPC_PACKET_CHECKSUM_MISMATCH")
	}
	codec := packet[5]
	if codec == 2 || codec == 3 {
		var reader io.Reader
		var closer io.Closer
		if codec == 2 {
			z, err := zlib.NewReader(bytes.NewReader(body))
			if err != nil {
				return nil, errors.New("RPC_DECOMPRESSION_INVALID")
			}
			reader, closer = z, z
		} else {
			reader = lz4.NewReader(bytes.NewReader(body))
		}
		if closer != nil {
			defer closer.Close()
		}
		expanded, err := io.ReadAll(io.LimitReader(reader, maxBytes+1))
		if err != nil || len(expanded) == 0 || int64(len(expanded)) > maxBytes {
			return nil, errors.New("RPC_DECOMPRESSED_BUDGET_OR_FRAME_INVALID")
		}
		codec, body = expanded[0], expanded[1:]
	}
	var result map[string]any
	switch codec {
	case 0:
		d := json.NewDecoder(bytes.NewReader(body))
		d.UseNumber()
		if err := d.Decode(&result); err != nil || result == nil {
			return nil, errors.New("RPC_JSON_INVALID")
		}
		var extra any
		if err := d.Decode(&extra); err != io.EOF {
			return nil, errors.New("RPC_TRAILING_DATA")
		}
	case 1:
		d := msgpack.NewDecoder(bytes.NewReader(body))
		value, err := decodeBoundedARPCValueV1(d, 0)
		result, _ = value.(map[string]any)
		if err != nil || result == nil {
			return nil, errors.New("RPC_MSGPACK_INVALID")
		}
		if _, err := d.PeekCode(); err != io.EOF {
			return nil, errors.New("RPC_TRAILING_DATA")
		}
	default:
		return nil, errors.New("RPC_CODEC_UNKNOWN")
	}
	if err := validateARPCKeysV1(result, 0); err != nil {
		return nil, err
	}
	return result, nil
}

// Bound recursion and container sizes before allocating from untrusted lengths.
func decodeBoundedARPCValueV1(d *msgpack.Decoder, depth int) (any, error) {
	if depth > 64 {
		return nil, errors.New("RPC_NESTING_LIMIT")
	}
	code, err := d.PeekCode()
	if err != nil {
		return nil, err
	}
	if msgpcode.IsFixedMap(code) || code == msgpcode.Map16 || code == msgpcode.Map32 {
		n, err := d.DecodeMapLen()
		if err != nil || n < 0 || n > 65536 {
			return nil, errors.New("RPC_CONTAINER_LIMIT")
		}
		m := make(map[string]any, n)
		for i := 0; i < n; i++ {
			keyCode, err := d.PeekCode()
			if err != nil || !msgpcode.IsString(keyCode) {
				return nil, errors.New("RPC_MAP_KEY_INVALID")
			}
			key, err := d.DecodeString()
			if err != nil {
				return nil, err
			}
			if _, exists := m[key]; exists {
				return nil, errors.New("RPC_DUPLICATE_KEY")
			}
			m[key], err = decodeBoundedARPCValueV1(d, depth+1)
			if err != nil {
				return nil, err
			}
		}
		return m, nil
	}
	if msgpcode.IsFixedArray(code) || code == msgpcode.Array16 || code == msgpcode.Array32 {
		n, err := d.DecodeArrayLen()
		if err != nil || n < 0 || n > 65536 {
			return nil, errors.New("RPC_CONTAINER_LIMIT")
		}
		a := make([]any, n)
		for i := range a {
			a[i], err = decodeBoundedARPCValueV1(d, depth+1)
			if err != nil {
				return nil, err
			}
		}
		return a, nil
	}
	if msgpcode.IsExt(code) {
		return nil, errors.New("RPC_EXTENSION_UNSUPPORTED")
	}
	return d.DecodeInterface()
}

func validateARPCKeysV1(value any, depth int) error {
	if depth > 64 {
		return errors.New("RPC_NESTING_LIMIT")
	}
	switch v := value.(type) {
	case map[string]any:
		for key, child := range v {
			switch strings.ToLower(strings.TrimSpace(key)) {
			case "hiddenthoughts", "chainofthought", "kv_cache", "kvcache", "hidden_state", "hiddenstate", "device_ptr", "tensor":
				return errors.New("FORBIDDEN_RUNTIME_STATE_KEY")
			}
			if err := validateARPCKeysV1(child, depth+1); err != nil {
				return err
			}
		}
	case []any:
		for _, child := range v {
			if err := validateARPCKeysV1(child, depth+1); err != nil {
				return err
			}
		}
	}
	return nil
}
