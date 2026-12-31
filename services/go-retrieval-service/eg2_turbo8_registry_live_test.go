package main

import (
	"context"
	"os"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

// Opt-in read-only integration proof for the same registry reader used by search.
func TestLiveEG2Turbo8RegistryReader(t *testing.T) {
	url := os.Getenv("ATLAS_TEST_READONLY_DATABASE_URL")
	workspace := os.Getenv("ATLAS_TEST_EG2_WORKSPACE_REVISION")
	if url == "" || workspace == "" {
		t.Skip("read-only database URL and workspace revision required")
	}
	if !isSHA256Revision(workspace) {
		t.Fatal("invalid workspace revision")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	cfg, err := pgxpool.ParseConfig(url)
	if err != nil {
		t.Fatal("invalid database configuration")
	}
	cfg.ConnConfig.RuntimeParams["default_transaction_read_only"] = "on"
	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		t.Fatal("read-only pool initialization failed")
	}
	defer pool.Close()
	s := retrievalServer{pool: pool, cfg: config{
		DataEnvironment: "workstation", EmbeddingRepresentation: "embeddinggemma2_768",
		EG2EmbedModelID:           "google/embeddinggemma-2",
		EG2EmbedModelRevision:     eg2CPUQueryEvaluatedDocumentRevision,
		EG2QdrantCollection:       DefaultEG2Semantic768Turbo8Collection,
		EG2MRL512QdrantCollection: DefaultEG2MRL512Turbo8Collection,
	}}
	// Optional: check the side-by-side pair built for this workspace revision.
	if os.Getenv("ATLAS_TEST_EG2_WORKSPACE_PAIR") == "1" {
		suffix := "_" + workspace[len("sha256:"):len("sha256:")+8]
		s.cfg.EG2QdrantCollection += suffix
		s.cfg.EG2MRL512QdrantCollection += suffix
	}
	binding, ok := s.registeredEG2Turbo8Binding(ctx, workspace, eg2Turbo8PairedProjectionRevision)
	if !ok || !isSHA256Revision(binding.Full) || !isSHA256Revision(binding.MRL) || binding.Full == binding.MRL {
		t.Fatal("live registry reader did not qualify both representations")
	}
	if _, ok := s.registeredEG2Turbo8Binding(ctx, "sha256:0000000000000000000000000000000000000000000000000000000000000000", eg2Turbo8PairedProjectionRevision); ok {
		t.Fatal("unknown workspace unexpectedly qualified")
	}
}
