package main

import (
	"bytes"
	"crypto/sha256"
	"encoding/binary"
	"errors"
)

// PackedFeatureBlockV1 is a validated view of the existing PFB1 wire format.
// The slices alias the input, which must remain immutable while the view is used.
type PackedFeatureBlockV1 struct {
	FeatureMapRevision, CandidateCount, FeatureCount uint32
	LogicalBitCount, NibbleCount                     uint64
	MaskBytes, NibbleBytes                           []byte
}

// DecodePackedFeatureBlockV1 validates the Python/TypeScript PFB1 encoding.
// The caller supplies the expected feature-map revision and a transport byte cap.
func DecodePackedFeatureBlockV1(blob []byte, expectedRevision uint32, maxBytes uint64) (*PackedFeatureBlockV1, error) {
	if len(blob) < 104 {
		return nil, errors.New("PFB1_HEADER_TRUNCATED")
	}
	if uint64(len(blob)) > maxBytes {
		return nil, errors.New("PFB1_SIZE_LIMIT")
	}
	if string(blob[:4]) != "PFB1" || binary.LittleEndian.Uint32(blob[4:8]) != 1 {
		return nil, errors.New("PFB1_INVALID_MAGIC_OR_VERSION")
	}
	if blob[20] != 0 || blob[21] != 0 || blob[22] != 0 || blob[23] != 0 {
		return nil, errors.New("PFB1_UNSUPPORTED_ENCODING_FLAGS")
	}
	rev := binary.LittleEndian.Uint32(blob[8:12])
	if rev != expectedRevision {
		return nil, errors.New("PFB1_FEATURE_MAP_REV_MISMATCH")
	}
	rows, cols := binary.LittleEndian.Uint32(blob[12:16]), binary.LittleEndian.Uint32(blob[16:20])
	bits, nibbles := binary.LittleEndian.Uint64(blob[24:32]), binary.LittleEndian.Uint64(blob[32:40])
	capacity := uint64(rows) * uint64(cols)
	if bits > capacity || nibbles > capacity {
		return nil, errors.New("PFB1_LOGICAL_COUNT_EXCEEDS_CAPACITY")
	}
	// Divide before adding to avoid overflow for hostile uint64 counts.
	maskLen := bits / 8
	if bits%8 != 0 {
		maskLen++
	}
	nibbleLen := nibbles / 2
	if nibbles%2 != 0 {
		nibbleLen++
	}
	remaining := uint64(len(blob) - 104)
	if maskLen > remaining || nibbleLen != remaining-maskLen {
		return nil, errors.New("PFB1_PAYLOAD_LENGTH_MISMATCH")
	}
	mask, packed := blob[104:104+int(maskLen)], blob[104+int(maskLen):]
	if bits%8 != 0 && mask[len(mask)-1]>>(bits%8) != 0 {
		return nil, errors.New("UNUSED_TAIL_BITS_NON_ZERO")
	}
	if nibbles%2 != 0 && packed[len(packed)-1]>>4 != 0 {
		return nil, errors.New("UNUSED_FINAL_HIGH_NIBBLE_NON_ZERO")
	}
	maskHash, nibbleHash := sha256.Sum256(mask), sha256.Sum256(packed)
	if !bytes.Equal(maskHash[:], blob[40:72]) {
		return nil, errors.New("PFB1_MASK_SHA256_MISMATCH")
	}
	if !bytes.Equal(nibbleHash[:], blob[72:104]) {
		return nil, errors.New("PFB1_NIBBLE_SHA256_MISMATCH")
	}
	return &PackedFeatureBlockV1{rev, rows, cols, bits, nibbles, mask, packed}, nil
}
