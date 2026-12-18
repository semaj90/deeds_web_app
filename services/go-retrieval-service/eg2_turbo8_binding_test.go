package main

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestRegisteredEG2Turbo8BindingContract(t *testing.T) {
	projection := "sha256:" + strings.Repeat("a", 64)
	binding := eg2Turbo8Binding{Schema: "atlas.eg2-turbo8-projection-binding.v1", ProjectionRevision: projection,
		RepresentationRevision: projection, EmbeddingModelID: "model", EmbeddingModelRevision: "recipe", ModelRevision: "document",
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
	rows := []eg2Turbo8BindingRow{{DefaultEG2Semantic768Turbo8Collection, eg2Semantic768RepresentationID, 768, "recipe", encode(binding)},
		{DefaultEG2MRL512Turbo8Collection, eg2MRL512RepresentationID, 512, "recipe", encode(mrlBinding)}}
	check := func(r []eg2Turbo8BindingRow) bool {
		return assessEG2Turbo8RegisteredBinding(r, projection, "model", "recipe", "document")
	}
	if !check(rows) {
		t.Fatal("qualified pair rejected")
	}
	for _, mutate := range []func(*eg2Turbo8Binding){
		func(b *eg2Turbo8Binding) { b.RepresentationRevision = "7" }, func(b *eg2Turbo8Binding) { b.ModelRevision = "other" },
		func(b *eg2Turbo8Binding) { b.ProjectionRevision = "sha256:" + strings.Repeat("b", 64) },
		func(b *eg2Turbo8Binding) { b.ProjectionInputPrecision = "FP16" }, func(b *eg2Turbo8Binding) { b.MRLTransformRevision = "unknown" },
	} {
		altered := binding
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
