package main

import (
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"testing"
)

// Produced by Python encode_packed_feature_block_v1; shares the existing
// Python golden mask 2101 and nibbles 107f03.
const pfb1PythonGolden = "504642310100000001000000010000000a000000000000000a0000000000000005000000000000008c0c6dc1a62c8941caa109be55946183c540a98b317dda07de23c45b626fe935dac8ec8f366ed98133557127031216664171de7a08b6b6983a32b73c9a8b4c942101107f03"

func TestPFB1PythonGoldenAndRejections(t *testing.T) {
	blob, err := hex.DecodeString(pfb1PythonGolden)
	if err != nil {
		t.Fatal(err)
	}
	block, err := DecodePackedFeatureBlockV1(blob, 1, 4096)
	if err != nil || block.CandidateCount != 1 || block.FeatureCount != 10 || block.LogicalBitCount != 10 || block.NibbleCount != 5 || hex.EncodeToString(block.MaskBytes) != "2101" || hex.EncodeToString(block.NibbleBytes) != "107f03" {
		t.Fatalf("golden: %v %+v", err, block)
	}
	for _, tc := range []struct {
		name     string
		mutate   func([]byte) []byte
		revision uint32
		limit    uint64
	}{
		{"truncated", func(b []byte) []byte { return b[:103] }, 1, 4096},
		{"revision", func(b []byte) []byte { return b }, 2, 4096},
		{"limit", func(b []byte) []byte { return b }, 1, 104},
		{"endian", func(b []byte) []byte { b[22] = 1; return b }, 1, 4096},
		{"count", func(b []byte) []byte { binary.LittleEndian.PutUint64(b[24:32], ^uint64(0)); return b }, 1, 4096},
		{"hash", func(b []byte) []byte { b[40] ^= 1; return b }, 1, 4096},
		{"tail", func(b []byte) []byte { b[105] |= 0x80; h := sha256.Sum256(b[104:106]); copy(b[40:72], h[:]); return b }, 1, 4096},
		{"nibble", func(b []byte) []byte { b[108] |= 0x80; h := sha256.Sum256(b[106:]); copy(b[72:104], h[:]); return b }, 1, 4096},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if _, err := DecodePackedFeatureBlockV1(tc.mutate(append([]byte(nil), blob...)), tc.revision, tc.limit); err == nil {
				t.Fatal("expected rejection")
			}
		})
	}
}
