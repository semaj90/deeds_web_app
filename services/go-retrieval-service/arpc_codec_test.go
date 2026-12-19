package main

import (
	"bytes"
	"compress/zlib"
	"context"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"os"
	"os/exec"
	"testing"

	pb "github.com/deeds-web-app/services/go-retrieval-service/proto/retrieval"
)

func TestARPCSearchRequiresScopedRequest(t *testing.T) {
	server := &retrievalServer{}
	for _, tc := range []struct{ codec, want string }{
		{"invalid", "RPC_COMPRESSION_UNSUPPORTED"},
		{"none", "RPC_CANDIDATE_SCOPE_REQUIRED"},
		{"zlib", "RPC_CANDIDATE_SCOPE_REQUIRED"},
	} {
		_, status := server.searchCodebase(context.Background(), &pb.CodebaseSearchRequest{CandidateArpcCompression: tc.codec}, nil, "")
		if status != tc.want {
			t.Fatalf("codec %s: got %s, want %s", tc.codec, status, tc.want)
		}
	}
}

func TestARPCEncodeHydratedCandidate(t *testing.T) {
	ordinal := int64(0)
	candidate := qdrantChunk{CandidateOrdinal: &ordinal, CandidateID: "chunk:1", SourceRef: "src/a.ts",
		SourceRevision: "source-1", WorkspaceRevision: "workspace-1", ContentHash: "hash-1",
		RepresentationID: "eg2", RepresentationRevision: "model-1", CanonicalLineageStatus: "QUALIFIED"}
	for _, codec := range []string{"none", "zlib", "lz4"} {
		packet, err := EncodeHydratedCandidateARPCV1(candidate, codec)
		if err != nil {
			t.Fatal(err)
		}
		payload, err := DecodeARPCV1(packet, 64<<10)
		if err != nil {
			t.Fatal(err)
		}
		if err := VerifyARPCChunkBindingV1(payload, candidate, ordinal); err != nil {
			t.Fatal(err)
		}
		if payload["workspaceRevision"] != candidate.WorkspaceRevision || payload["representationRevision"] != candidate.RepresentationRevision {
			t.Fatal("missing workspace or representation binding")
		}
	}
	candidate.RepresentationRevision = ""
	if _, err := EncodeHydratedCandidateARPCV1(candidate, "none"); err == nil {
		t.Fatal("accepted missing representation")
	}
}

// Produced by python/atlas_graph_runtime/duckdb_bytea_rpc_packet_v1.py
// with require_msgpack=True and the same payload for all three codecs.
func TestARPCPythonGolden(t *testing.T) {
	fixtures := []string{
		"4152504301014800000083ac63616e6469646174655f6964a76368756e6b3a31af736f757263655f7265766973696f6eaa7368613235363a616263a8666561747572657381a3617374cb3fe000000000000023be1c13c0a2c0ce021129f25545c5e64404d4b60b4968dae663dc6a0942447e",
		"4152504301024e000000789c636c5e939c989792999258921a9f99b23c39a3342fdbca707d717e6951726a7c516a596671667edeaae28c44235333abc4a4e41569a98925a545a9c58d8b138b4b4edb3f6000030053071c73ddbd80d13a52bcf910f379594fb687b3fcebfedf1ca71fbd9c206cd74591adcc",
		"4152504301036000000004224d18684049000000000000006b490000800183ac63616e6469646174655f6964a76368756e6b3a31af736f757263655f7265766973696f6eaa7368613235363a616263a8666561747572657381a3617374cb3fe00000000000000000000065eb25fec6f58f2669bc0b8127438f0a1ebfb62f412381b6d9ebc7ba186ab40f",
	}
	for _, fixture := range fixtures {
		packet, err := hex.DecodeString(fixture)
		if err != nil {
			t.Fatal(err)
		}
		value, err := DecodeARPCV1(packet, 4096)
		if err != nil {
			t.Fatal(err)
		}
		if value["candidate_id"] != "chunk:1" || value["source_revision"] != "sha256:abc" {
			t.Fatalf("identity mismatch: %v", value)
		}
		features, ok := value["features"].(map[string]any)
		if !ok || features["ast"] != 0.5 {
			t.Fatalf("features mismatch: %v", value)
		}
		packet[len(packet)-1] ^= 1
		if _, err = DecodeARPCV1(packet, 4096); err == nil {
			t.Fatal("accepted altered checksum")
		}
	}
}

func testARPCFrameV1(codec byte, body []byte) []byte {
	packet := make([]byte, 10, 42+len(body))
	copy(packet, "ARPC")
	packet[4], packet[5] = 1, codec
	binary.LittleEndian.PutUint32(packet[6:], uint32(len(body)))
	packet = append(packet, body...)
	hash := sha256.Sum256(body)
	return append(packet, hash[:]...)
}

func TestARPCRejectsMalformedAndBounded(t *testing.T) {
	var compressed bytes.Buffer
	w := zlib.NewWriter(&compressed)
	_, _ = w.Write(append([]byte{1}, bytes.Repeat([]byte{'x'}, 10000)...))
	_ = w.Close()
	cases := [][]byte{
		{}, testARPCFrameV1(2, compressed.Bytes()),
		testARPCFrameV1(1, []byte{0xdf, 0xff, 0xff, 0xff, 0xff}),
		testARPCFrameV1(1, []byte{0x81, 0xab, 'k', 'v', '_', 'c', 'a', 'c', 'h', 'e', 'x', 'x', 0xc0}),
		testARPCFrameV1(0, []byte(`{"nested":{"hiddenThoughts":"x"}}`)),
		testARPCFrameV1(1, []byte{0x80, 0xc0}),
	}
	for i, packet := range cases {
		if _, err := DecodeARPCV1(packet, 1024); err == nil {
			t.Fatalf("accepted case %d", i)
		}
	}
}

func TestQualifiedCandidateTransport(t *testing.T) {
	packet := testARPCFrameV1(0, []byte(`{"candidateOrdinal":3,"chunkId":"chunk:1","sourceRef":"src/a.ts","sourceRevision":"rev:1","chunkSha256":"hash:1"}`))
	block, err := hex.DecodeString(pfb1PythonGolden)
	if err != nil {
		t.Fatal(err)
	}
	ordinal := int64(3)
	candidate := qdrantChunk{CandidateID: "chunk:1", CandidateOrdinal: &ordinal, SourceRef: "src/a.ts",
		SourceRevision: "rev:1", ContentHash: "hash:1", CanonicalLineageStatus: "QUALIFIED"}
	if _, err = DecodeQualifiedCandidateTransportV1(packet, block, candidate, 3, 1, 4096); err != nil {
		t.Fatal(err)
	}
	for _, mutate := range []func(*qdrantChunk){
		func(c *qdrantChunk) { c.SourceRevision = "stale" },
		func(c *qdrantChunk) { c.ContentHash = "substituted" },
		func(c *qdrantChunk) { c.CanonicalLineageStatus = "REVIEW_REQUIRED" },
		func(c *qdrantChunk) { c.CandidateID = "other" },
	} {
		changed := candidate
		mutate(&changed)
		if _, err = DecodeQualifiedCandidateTransportV1(packet, block, changed, 3, 1, 4096); err == nil {
			t.Fatal("accepted substituted candidate")
		}
	}
	if _, err = DecodeQualifiedCandidateTransportV1(packet, block, candidate, 4, 1, 4096); err == nil {
		t.Fatal("accepted retired or mismatched ordinal")
	}
	if _, err = DecodeQualifiedCandidateTransportV1(packet, block, candidate, 3, 2, 4096); err == nil {
		t.Fatal("accepted stale feature revision")
	}
}

func TestARPCEncodeRoundTrip(t *testing.T) {
	for _, compression := range []string{"none", "zlib", "lz4"} {
		t.Run(compression, func(t *testing.T) {
			packet, err := EncodeARPCV1(map[string]any{"candidateOrdinal": int64(3), "chunkId": "chunk:1"}, compression, 4096)
			if err != nil {
				t.Fatal(err)
			}
			decoded, err := DecodeARPCV1(packet, 4096)
			if err != nil || decoded["chunkId"] != "chunk:1" {
				t.Fatalf("round trip: %v %v", decoded, err)
			}
			if _, err = EncodeARPCV1(map[string]any{"nested": map[string]any{"kv_cache": "x"}}, compression, 4096); err == nil {
				t.Fatal("accepted runtime state")
			}
		})
	}
}

// Opt-in independent Python readback using the existing ARPC owner.
func TestARPCGoToPythonReadback(t *testing.T) {
	python := os.Getenv("ATLAS_ARPC_TEST_PYTHON")
	if python == "" {
		t.Skip("set ATLAS_ARPC_TEST_PYTHON and PYTHONPATH for Python readback")
	}
	for _, compression := range []string{"none", "zlib", "lz4"} {
		packet, err := EncodeARPCV1(map[string]any{"candidateOrdinal": int64(3), "chunkId": "chunk:1",
			"sourceRef": "src/a.ts", "sourceRevision": "rev:1", "chunkSha256": "hash:1"}, compression, 4096)
		if err != nil {
			t.Fatal(err)
		}
		cmd := exec.Command(python, "-c", `import sys
from atlas_graph_runtime.duckdb_bytea_rpc_packet_v1 import decode_rpc_packet_v1
p = decode_rpc_packet_v1(sys.stdin.buffer.read(), max_body_bytes=4096)
assert p == {"candidateOrdinal":3,"chunkId":"chunk:1","sourceRef":"src/a.ts","sourceRevision":"rev:1","chunkSha256":"hash:1"}, p
`)
		cmd.Stdin = bytes.NewReader(packet)
		if out, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("%s: %v %s", compression, err, out)
		}
	}
}
