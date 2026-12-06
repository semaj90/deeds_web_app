package main

import (
	"crypto/sha256"
	"encoding/binary"
	"errors"
	"fmt"
	"math"
)

const (
	pnb1Magic      = "PNB1"
	pnb1HeaderSize = 44 // 4s + uint32 + uint32 + 32s

	lb21Magic      = "LB21"
	lb21HeaderSize = 16 // 4s + uint16 + uint16 + uint32 + uint32

	lb21DtypeFloat16 uint16 = 1
	lb21DtypeFloat32 uint16 = 2
)

var (
	ErrPNB1HeaderTruncated   = errors.New("PNB1_HEADER_TRUNCATED")
	ErrPNB1BadMagic          = errors.New("PNB1_BAD_MAGIC")
	ErrPNB1LengthMismatch    = errors.New("PNB1_LENGTH_MISMATCH")
	ErrPNB1SHA256Mismatch    = errors.New("PNB1_SHA256_MISMATCH")
	ErrPNB1NonZeroHighNibble = errors.New("PNB1_NONZERO_HIGH_NIBBLE")
	ErrPNB1NonZeroTailBits   = errors.New("PNB1_NONZERO_TAIL_BITS")

	ErrLB21HeaderTruncated = errors.New("LB21_HEADER_TRUNCATED")
	ErrLB21BadMagic        = errors.New("LB21_BAD_MAGIC")
	ErrLB21BadDtype        = errors.New("LB21_BAD_DTYPE")
	ErrLB21LengthMismatch  = errors.New("LB21_LENGTH_MISMATCH")
)

// PNB1Decoded holds fail-closed decoded 4-bit nibbles and LSB0 flags from a PNB1 BYTEA packet.
type PNB1Decoded struct {
	Nibbles            []uint8
	Flags              []bool
	SHA256             [32]byte
	CanonicalAuthority bool
}

// PackPNB1NibbleBitset encodes 4-bit nibbles (0..15) and an LSB0 boolean bitset into a SHA-256-sealed PNB1 BYTEA blob.
func PackPNB1NibbleBitset(nibbles []uint8, flags []bool) ([]byte, error) {
	nCount := len(nibbles)
	fCount := len(flags)
	nibbleBytesLen := (nCount + 1) / 2
	flagBytesLen := (fCount + 7) / 8

	body := make([]byte, nibbleBytesLen+flagBytesLen)
	for i, val := range nibbles {
		if val > 15 {
			return nil, fmt.Errorf("NIBBLE_OUT_OF_RANGE:%d", val)
		}
		if (i & 1) == 0 {
			body[i>>1] |= val & 0x0F
		} else {
			body[i>>1] |= (val & 0x0F) << 4
		}
	}
	for j, flag := range flags {
		if flag {
			body[nibbleBytesLen+(j>>3)] |= 1 << (j & 7)
		}
	}

	sum := sha256.Sum256(body)
	out := make([]byte, pnb1HeaderSize+len(body))
	copy(out[0:4], pnb1Magic)
	binary.LittleEndian.PutUint32(out[4:8], uint32(nCount))
	binary.LittleEndian.PutUint32(out[8:12], uint32(fCount))
	copy(out[12:44], sum[:])
	copy(out[44:], body)
	return out, nil
}

// UnpackPNB1NibbleBitset validates the PNB1 header, SHA-256 digest, and zeroed padding invariants before returning data.
func UnpackPNB1NibbleBitset(blob []byte) (*PNB1Decoded, error) {
	if len(blob) < pnb1HeaderSize {
		return nil, ErrPNB1HeaderTruncated
	}
	if string(blob[0:4]) != pnb1Magic {
		return nil, ErrPNB1BadMagic
	}
	nCount := int(binary.LittleEndian.Uint32(blob[4:8]))
	fCount := int(binary.LittleEndian.Uint32(blob[8:12]))
	nibbleBytesLen := (nCount + 1) / 2
	flagBytesLen := (fCount + 7) / 8
	expectedLen := pnb1HeaderSize + nibbleBytesLen + flagBytesLen
	if len(blob) != expectedLen {
		return nil, ErrPNB1LengthMismatch
	}

	body := blob[pnb1HeaderSize:]
	actualSum := sha256.Sum256(body)
	var expectedSum [32]byte
	copy(expectedSum[:], blob[12:44])
	if actualSum != expectedSum {
		return nil, ErrPNB1SHA256Mismatch
	}

	nibbles := make([]uint8, nCount)
	if nCount > 0 {
		nRaw := body[:nibbleBytesLen]
		if (nCount&1) == 1 && ((nRaw[nibbleBytesLen-1]>>4)&0x0F) != 0 {
			return nil, ErrPNB1NonZeroHighNibble
		}
		for i := 0; i < nCount; i++ {
			b := nRaw[i>>1]
			if (i & 1) == 0 {
				nibbles[i] = b & 0x0F
			} else {
				nibbles[i] = (b >> 4) & 0x0F
			}
		}
	}

	flags := make([]bool, fCount)
	if fCount > 0 {
		fRaw := body[nibbleBytesLen:]
		unusedBits := (8 - (fCount & 7)) & 7
		if unusedBits > 0 {
			tailMask := byte(0xFF >> unusedBits)
			if (fRaw[flagBytesLen-1] & ^tailMask) != 0 {
				return nil, ErrPNB1NonZeroTailBits
			}
		}
		for j := 0; j < fCount; j++ {
			flags[j] = ((fRaw[j>>3] >> (j & 7)) & 1) == 1
		}
	}

	return &PNB1Decoded{
		Nibbles:            nibbles,
		Flags:              flags,
		SHA256:             actualSum,
		CanonicalAuthority: false,
	}, nil
}

// LB21Header describes a little-endian LB21 dense vector BYTEA payload.
type LB21Header struct {
	Dim       uint16
	DtypeCode uint16
	RowCount  uint32
}

// UnpackLB21Float32 validates an LB21 BYTEA payload and decodes float32 (dtype_code=2) or float16 (dtype_code=1) rows.
func UnpackLB21Float32(blob []byte) (LB21Header, []float32, error) {
	if len(blob) < lb21HeaderSize {
		return LB21Header{}, nil, ErrLB21HeaderTruncated
	}
	if string(blob[0:4]) != lb21Magic {
		return LB21Header{}, nil, ErrLB21BadMagic
	}
	hdr := LB21Header{
		Dim:       binary.LittleEndian.Uint16(blob[4:6]),
		DtypeCode: binary.LittleEndian.Uint16(blob[6:8]),
		RowCount:  binary.LittleEndian.Uint32(blob[8:12]),
	}
	var elemBytes int
	switch hdr.DtypeCode {
	case lb21DtypeFloat16:
		elemBytes = 2
	case lb21DtypeFloat32:
		elemBytes = 4
	default:
		return LB21Header{}, nil, ErrLB21BadDtype
	}
	count := int(hdr.RowCount) * int(hdr.Dim)
	expected := lb21HeaderSize + count*elemBytes
	if len(blob) != expected {
		return LB21Header{}, nil, ErrLB21LengthMismatch
	}
	out := make([]float32, count)
	payload := blob[lb21HeaderSize:]
	if hdr.DtypeCode == lb21DtypeFloat32 {
		for i := 0; i < count; i++ {
			out[i] = math.Float32frombits(binary.LittleEndian.Uint32(payload[i*4 : i*4+4]))
		}
	} else {
		for i := 0; i < count; i++ {
			out[i] = float16BitsToFloat32(binary.LittleEndian.Uint16(payload[i*2 : i*2+2]))
		}
	}
	return hdr, out, nil
}

func float16BitsToFloat32(h uint16) float32 {
	sign := uint32(h&0x8000) << 16
	exp := uint32(h&0x7C00) >> 10
	mant := uint32(h & 0x03FF)
	switch exp {
	case 0:
		if mant == 0 {
			return math.Float32frombits(sign)
		}
		for (mant & 0x0400) == 0 {
			mant <<= 1
			exp--
		}
		exp++
		mant &= 0x03FF
		return math.Float32frombits(sign | ((exp + 112) << 23) | (mant << 13))
	case 31:
		if mant == 0 {
			return math.Float32frombits(sign | 0x7F800000)
		}
		return math.Float32frombits(sign | 0x7FC00000 | (mant << 13))
	default:
		return math.Float32frombits(sign | ((exp + 112) << 23) | (mant << 13))
	}
}
