package main

import (
	"crypto/sha256"
	"encoding/binary"
	"errors"
	"math"
	"testing"
)

func TestPNB1RejectsResealedPaddingAndMalformedLengths(t *testing.T) {
	blob, err := PackPNB1NibbleBitset([]uint8{3}, []bool{true})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := UnpackPNB1NibbleBitset(blob[:len(blob)-1]); !errors.Is(err, ErrPNB1LengthMismatch) {
		t.Fatalf("truncated packet: %v", err)
	}
	for _, tc := range []struct {
		offset int
		bits   byte
		want   error
	}{{44, 0x80, ErrPNB1NonZeroHighNibble}, {45, 0x80, ErrPNB1NonZeroTailBits}} {
		changed := append([]byte(nil), blob...)
		changed[tc.offset] |= tc.bits
		sum := sha256.Sum256(changed[44:])
		copy(changed[12:44], sum[:])
		if _, err := UnpackPNB1NibbleBitset(changed); !errors.Is(err, tc.want) {
			t.Fatalf("padding mutation: got %v want %v", err, tc.want)
		}
	}
}

func TestLB21RejectsWrongEndianAndTruncation(t *testing.T) {
	blob := make([]byte, lb21HeaderSize+4)
	copy(blob, lb21Magic)
	binary.LittleEndian.PutUint16(blob[4:6], 1)
	binary.LittleEndian.PutUint16(blob[6:8], lb21DtypeFloat32)
	binary.LittleEndian.PutUint32(blob[8:12], 1)
	if _, _, err := UnpackLB21Float32(blob[:len(blob)-1]); !errors.Is(err, ErrLB21LengthMismatch) {
		t.Fatalf("truncation: %v", err)
	}
	binary.BigEndian.PutUint16(blob[6:8], lb21DtypeFloat32)
	if _, _, err := UnpackLB21Float32(blob); !errors.Is(err, ErrLB21BadDtype) {
		t.Fatalf("wrong endian: %v", err)
	}
}

func TestPNB1NibbleBitsetRoundTripAndFailClosed(t *testing.T) {
	nibbles := []uint8{0, 15, 7, 3, 12, 9, 5}
	flags := []bool{true, false, true, true, false, false, true, false, true}

	blob, err := PackPNB1NibbleBitset(nibbles, flags)
	if err != nil {
		t.Fatalf("PackPNB1NibbleBitset failed: %v", err)
	}
	decoded, err := UnpackPNB1NibbleBitset(blob)
	if err != nil {
		t.Fatalf("UnpackPNB1NibbleBitset failed: %v", err)
	}
	if decoded.CanonicalAuthority {
		t.Fatal("expected CanonicalAuthority=false")
	}
	if len(decoded.Nibbles) != len(nibbles) {
		t.Fatalf("nibble count mismatch: %d != %d", len(decoded.Nibbles), len(nibbles))
	}
	for i := range nibbles {
		if decoded.Nibbles[i] != nibbles[i] {
			t.Fatalf("nibble[%d] mismatch: %d != %d", i, decoded.Nibbles[i], nibbles[i])
		}
	}
	for j := range flags {
		if decoded.Flags[j] != flags[j] {
			t.Fatalf("flag[%d] mismatch: %v != %v", j, decoded.Flags[j], flags[j])
		}
	}

	corrupted := append([]byte(nil), blob...)
	corrupted[len(corrupted)-1] ^= 0x01
	if _, err := UnpackPNB1NibbleBitset(corrupted); !errors.Is(err, ErrPNB1SHA256Mismatch) {
		t.Fatalf("expected ErrPNB1SHA256Mismatch, got %v", err)
	}
}

func TestLB21UnpackFloat32AndFloat16(t *testing.T) {
	blob := make([]byte, lb21HeaderSize+2*4)
	copy(blob[0:4], lb21Magic)
	binary.LittleEndian.PutUint16(blob[4:6], 2)
	binary.LittleEndian.PutUint16(blob[6:8], lb21DtypeFloat32)
	binary.LittleEndian.PutUint32(blob[8:12], 1)
	binary.LittleEndian.PutUint32(blob[16:20], math.Float32bits(0.5))
	binary.LittleEndian.PutUint32(blob[20:24], math.Float32bits(-1.25))

	hdr, vec, err := UnpackLB21Float32(blob)
	if err != nil {
		t.Fatalf("UnpackLB21Float32 failed: %v", err)
	}
	if hdr.RowCount != 1 || hdr.Dim != 2 || vec[0] != 0.5 || vec[1] != -1.25 {
		t.Fatalf("unexpected decoded LB21: hdr=%+v vec=%v", hdr, vec)
	}

	// Float16 1.0 = 0x3C00
	blob16 := make([]byte, lb21HeaderSize+2)
	copy(blob16[0:4], lb21Magic)
	binary.LittleEndian.PutUint16(blob16[4:6], 1)
	binary.LittleEndian.PutUint16(blob16[6:8], lb21DtypeFloat16)
	binary.LittleEndian.PutUint32(blob16[8:12], 1)
	binary.LittleEndian.PutUint16(blob16[16:18], 0x3C00)
	_, vec16, err := UnpackLB21Float32(blob16)
	if err != nil || len(vec16) != 1 || vec16[0] != 1.0 {
		t.Fatalf("unexpected float16 decode: vec=%v err=%v", vec16, err)
	}
}
