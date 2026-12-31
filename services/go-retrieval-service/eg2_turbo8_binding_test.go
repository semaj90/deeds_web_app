package main

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestEG2RegistryRevisionCrossLanguage(t *testing.T) {
	fields := []string{"semantic_768_eg2_trt_rtx_v1", "v1", "google/embeddinggemma-2",
		"eg2-trt-epcontext@sha256:" + strings.Repeat("a", 64), "sha256:" + strings.Repeat("b", 64), "sha256:" + strings.Repeat("c", 64),
		"768", "768", "IDENTITY", "L2", "mean", "f32", "document", "doc", "recipe-v1", "512", "reject"}
	if got := eg2RegistryRepresentationRevisionV1(fields); got != "sha256:10caf95cb8f0d6e892b7396b8ee84025b85894e8aa963fdbc984262b4890dfc2" {
		t.Fatalf("registry revision differs from Node reference: %s", got)
	}
}

func TestRegisteredEG2Turbo8BindingContract(t *testing.T) {
	projection := eg2Turbo8PairedProjectionRevision
	binding := eg2Turbo8Binding{Schema: "atlas.eg2-turbo8-projection-binding.v1", ProjectionRevision: projection,
		RepresentationRevision: "sha256:" + strings.Repeat("c", 64), EmbeddingModelID: "model", EmbeddingModelRevision: "recipe", ModelRevision: "document",
		MRLTransformRevision: "eg2-mrl-prefix-l2-f32-v1", MRLParentRepresentationID: eg2Semantic768RepresentationID,
		ProjectionInputOwner: "public.codebase_chunk_eg2_embeddings.embedding_fp32", ProjectionInputPrecision: "FP32"}
	encode := func(b eg2Turbo8Binding) []byte {
		raw, err := json.Marshal(b)
		if err != nil {
			t.Fatal(err)
		}
		return raw
	}
	mrlBinding := binding
	mrlBinding.RepresentationRevision = "sha256:" + strings.Repeat("b", 64)
	rows := []eg2Turbo8BindingRow{{DefaultEG2Semantic768Turbo8Collection, eg2Semantic768RepresentationID, 768, "recipe", encode(binding), binding.RepresentationRevision},
		{DefaultEG2MRL512Turbo8Collection, eg2MRL512RepresentationID, 512, "recipe", encode(mrlBinding), mrlBinding.RepresentationRevision}}
	check := func(r []eg2Turbo8BindingRow) bool {
		return assessEG2Turbo8RegisteredBinding(r, projection, "model", "recipe", "document")
	}
	if !check(rows) {
		t.Fatal("qualified pair rejected")
	}
	for _, mutate := range []func(*eg2Turbo8Binding){
		func(b *eg2Turbo8Binding) { b.RepresentationRevision = b.ProjectionRevision },
		func(b *eg2Turbo8Binding) { b.RepresentationRevision = "7" }, func(b *eg2Turbo8Binding) { b.ModelRevision = "other" },
		func(b *eg2Turbo8Binding) { b.ProjectionRevision = "sha256:" + strings.Repeat("b", 64) },
		func(b *eg2Turbo8Binding) { b.ProjectionInputPrecision = "FP16" }, func(b *eg2Turbo8Binding) { b.MRLTransformRevision = "unknown" },
	} {
		altered := mrlBinding
		mutate(&altered)
		copyRows := append([]eg2Turbo8BindingRow(nil), rows...)
		copyRows[1].Binding = encode(altered)
		if check(copyRows) {
			t.Fatal("mismatched binding accepted")
		}
	}
	if check(rows[:1]) || check([]eg2Turbo8BindingRow{rows[0], rows[0]}) {
		t.Fatal("missing or duplicate collection accepted")
	}
	stale := append([]eg2Turbo8BindingRow(nil), rows...)
	stale[1].RegistryRevision = "sha256:" + strings.Repeat("d", 64)
	if check(stale) {
		t.Fatal("stale registry revision accepted")
	}
	malformed := append([]eg2Turbo8BindingRow(nil), rows...)
	malformed[1].Binding = []byte(`{"schema":"bad","unexpected":true}`)
	if check(malformed) {
		t.Fatal("malformed binding accepted")
	}
}

func TestEG2DocumentIdentityIsIndependentOfCPUQueryWorker(t *testing.T) {
	cfg := config{DataEnvironment: "workstation", EmbeddingRepresentation: "embeddinggemma2_768",
		EG2EmbedModelID: "cpu-worker", EG2EmbedModelRevision: "cpu-revision",
		EG2EmbedArtifactManifestSHA256: eg2CPUQueryEvaluatedWorkerManifestSHA256,
		EG2CPUQueryCompatReceiptSHA256: eg2CPUQueryCompatReceiptSHA256Pinned,
		EG2CPUQueryReceiptVerified:     true, EG2CPUQueryDocumentModelRevision: eg2CPUQueryEvaluatedDocumentRevision}
	if eg2DocumentModelID(cfg) != "google/embeddinggemma-2" || eg2DocumentModelRevision(cfg) != eg2CPUQueryEvaluatedDocumentRevision {
		t.Fatal("qualified CPU query must preserve the RTX document identity")
	}
	cfg.EG2CPUQueryReceiptVerified = false
	if eg2DocumentModelID(cfg) != cfg.EG2EmbedModelID || eg2DocumentModelRevision(cfg) != cfg.EG2EmbedModelRevision {
		t.Fatal("unqualified CPU configuration must not imply RTX compatibility")
	}
}

func TestEG2Turbo8CollectionPairAllowed(t *testing.T) {
	workspace := "sha256:b2f3f976" + strings.Repeat("0", 56)
	full, mrl := DefaultEG2Semantic768Turbo8Collection, DefaultEG2MRL512Turbo8Collection
	for _, tc := range []struct {
		full, mrl, workspace string
		want                 bool
	}{
		{full, mrl, "", true},
		{full + "_b2f3f976", mrl + "_b2f3f976", workspace, true},
		{full + "_b2f3f976", mrl, workspace, false},
		{full, mrl + "_b2f3f976", workspace, false},
		{full + "_deadbeef", mrl + "_deadbeef", workspace, false},
		{full + "_b2f3f976", mrl + "_b2f3f976", "not-a-revision", false},
	} {
		if got := eg2Turbo8CollectionPairAllowed(tc.full, tc.mrl, tc.workspace); got != tc.want {
			t.Errorf("pair(%q, %q, %q) = %v, want %v", tc.full, tc.mrl, tc.workspace, got, tc.want)
		}
	}
}
