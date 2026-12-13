package main

import (
	"context"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5"
)

type databaseIdentityRowStub struct {
	database string
	schema   string
	version  string
	port     *int32
	err      error
}

func (r databaseIdentityRowStub) Scan(dest ...any) error {
	if r.err != nil {
		return r.err
	}
	*dest[0].(*string) = r.database
	*dest[1].(*string) = r.schema
	*dest[2].(*string) = r.version
	*dest[3].(**int32) = r.port
	return nil
}

type databaseIdentityQueryStub struct {
	query string
	row   pgx.Row
}

func (q *databaseIdentityQueryStub) QueryRow(_ context.Context, query string, _ ...any) pgx.Row {
	q.query = query
	return q.row
}

func TestResolveDatabaseURLV1ExplicitProfilesDoNotFallBack(t *testing.T) {
	tests := []struct {
		name        string
		environment string
		workstation string
		legalAI     string
		legacy      string
		want        string
		wantErr     string
	}{
		{
			name:        "workstation chooses its scoped DSN",
			environment: "workstation",
			workstation: "postgres://workstation/atlas",
			legalAI:     "postgres://legal/legal_ai_db",
			legacy:      "postgres://legacy/other",
			want:        "postgres://workstation/atlas",
		},
		{
			name:        "workstation refuses generic and Legal-AI fallback",
			environment: "workstation",
			legalAI:     "postgres://legal/legal_ai_db",
			legacy:      "postgres://legacy/other",
			wantErr:     "ATLAS_DATABASE_PROFILE_NOT_CONFIGURED:workstation",
		},
		{
			name:        "legal-ai chooses its scoped DSN",
			environment: "legal-ai",
			workstation: "postgres://workstation/atlas",
			legalAI:     "postgres://legal/legal_ai_db",
			legacy:      "postgres://legacy/other",
			want:        "postgres://legal/legal_ai_db",
		},
		{
			name:        "legal-ai refuses generic and Workstation fallback",
			environment: "legal-ai",
			workstation: "postgres://workstation/atlas",
			legacy:      "postgres://legacy/other",
			wantErr:     "ATLAS_DATABASE_PROFILE_NOT_CONFIGURED:legal-ai",
		},
		{
			name:   "unset profile preserves explicit legacy compatibility",
			legacy: "postgres://legacy/default",
			want:   "postgres://legacy/default",
		},
		{
			name:    "unset profile still requires legacy DSN",
			wantErr: "DATABASE_URL_REQUIRED",
		},
		{
			name:        "unknown profile is rejected",
			environment: "legal",
			legacy:      "postgres://legacy/default",
			wantErr:     "ATLAS_DATA_ENVIRONMENT_INVALID",
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got, err := resolveDatabaseURLV1(tt.environment, tt.workstation, tt.legalAI, tt.legacy)
			if tt.wantErr != "" {
				if err == nil || err.Error() != tt.wantErr {
					t.Fatalf("resolveDatabaseURLV1() error = %v, want %q", err, tt.wantErr)
				}
				return
			}
			if err != nil {
				t.Fatalf("resolveDatabaseURLV1() unexpected error: %v", err)
			}
			if got != tt.want {
				t.Fatalf("resolveDatabaseURLV1() = %q, want %q", got, tt.want)
			}
		})
	}
}

func TestWorkstationEmbeddingDefaultIsEG2AndLegacyOverrideIsRejected(t *testing.T) {
	got, err := defaultRepresentationForEnvironmentV1("workstation", "")
	if err != nil {
		t.Fatalf("unexpected default representation error: %v", err)
	}
	if got != eg2TRTRepresentationID {
		t.Fatalf("Workstation default = %q, want %q", got, eg2TRTRepresentationID)
	}
	if _, err := defaultRepresentationForEnvironmentV1("workstation", "semantic_768"); err == nil || err.Error() != "WORKSTATION_REQUIRES_EG2_REPRESENTATION" {
		t.Fatalf("legacy Workstation override error = %v, want WORKSTATION_REQUIRES_EG2_REPRESENTATION", err)
	}
}

func TestWorkstationRepresentationResolutionRefusesImplicitLegacyLane(t *testing.T) {
	for _, pair := range [][2]string{{eg2TRTRepresentationID, "embeddinggemma2_768"}, {"embeddinggemma2_768", eg2TRTRepresentationID}} {
		if _, _, reason := resolveRepresentationForEnvironment(pair[0], "workstation", pair[1]); reason != "WORKSTATION_EG2_PROFILE_MISMATCH" {
			t.Fatalf("request %s switched profile %s: %s", pair[0], pair[1], reason)
		}
	}
	id, _, reason := resolveRepresentationForEnvironment("", "workstation", eg2TRTRepresentationID)
	if id != eg2TRTRepresentationID || reason != "" {
		t.Fatalf("Workstation default resolution = (%q, %q), want EG2 RTX with no fallback", id, reason)
	}
	id, _, reason = resolveRepresentationForEnvironment("", "workstation", "embeddinggemma2_768")
	if id != "embeddinggemma2_768" || reason != "" {
		t.Fatalf("configured Workstation EG2 default = (%q, %q), want configured EG2 CPU challenger", id, reason)
	}
	_, _, reason = resolveRepresentationForEnvironment("semantic_768", "workstation", eg2TRTRepresentationID)
	if reason != "WORKSTATION_REQUIRES_EG2_REPRESENTATION" {
		t.Fatalf("legacy request reason = %q, want refusal", reason)
	}
	_, err := defaultRepresentationForEnvironmentV1("workstation", eg2StoredRTXRepresentationID)
	if err == nil || err.Error() != "WORKSTATION_REQUIRES_QUERY_EXECUTABLE_EG2_REPRESENTATION" {
		t.Fatalf("stored-only Workstation representation error = %v, want query-executable refusal", err)
	}
	if got := defaultEG2EmbedServiceURLV1("workstation", eg2TRTRepresentationID); got != "http://127.0.0.1:18094" {
		t.Fatalf("Workstation RTX endpoint = %q", got)
	}
	if got := defaultEG2EmbedServiceURLV1("workstation", "embeddinggemma2_768"); got != "http://127.0.0.1:8094" {
		t.Fatalf("explicit EG2 challenger endpoint = %q", got)
	}
}

func TestRuntimeIdentityDescriptorIsSanitizedAndProfileAware(t *testing.T) {
	descriptor := runtimeIdentityDescriptorV1(config{
		DataEnvironment:                "workstation",
		BuildRevision:                  "abc123",
		DatabaseURL:                    "postgres://user:secret@host/workstation",
		EmbeddingRepresentation:        eg2TRTRepresentationID,
		EG2EmbedServiceURL:             "http://127.0.0.1:18094",
		EG2EmbedModelID:                "google/embeddinggemma-2",
		EG2EmbedModelRevision:          "eg2-trt-epcontext@sha256:" + strings.Repeat("a", 64),
		EG2EmbedArtifactManifestSHA256: strings.Repeat("b", 64),
	}, true, &databaseIdentityV1{DatabaseName: "atlas_workstation", Schema: "public", ServerVersion: "18.4"})
	if descriptor["schema"] != "atlas.go-retrieval-runtime-identity.v1" ||
		descriptor["data_environment"] != "workstation" ||
		descriptor["database_profile_selected"] != true ||
		descriptor["database_connection_verified"] != true ||
		descriptor["database_identity_verified"] != true ||
		descriptor["default_representation"] != eg2TRTRepresentationID ||
		descriptor["eg2_worker_configured"] != true ||
		descriptor["build_revision"] != "abc123" {
		t.Fatalf("unexpected Workstation runtime identity descriptor: %#v", descriptor)
	}
	if _, exists := descriptor["database_url"]; exists {
		t.Fatal("runtime identity descriptor must not expose a DSN")
	}
}

func TestRuntimeIdentityDescriptorMarksLegacyProfileUnscoped(t *testing.T) {
	descriptor := runtimeIdentityDescriptorV1(config{}, false, nil)
	if descriptor["data_environment"] != "legacy-unscoped" || descriptor["database_profile_selected"] != false || descriptor["database_connection_verified"] != false || descriptor["database_identity_verified"] != false {
		t.Fatalf("unexpected legacy runtime identity descriptor: %#v", descriptor)
	}
}

func TestReadDatabaseIdentityV1ReturnsConnectedDatabaseIdentity(t *testing.T) {
	port := int32(5432)
	queryer := &databaseIdentityQueryStub{row: databaseIdentityRowStub{
		database: "parent_atlas_db", schema: "public", version: "18.4", port: &port,
	}}
	identity, err := readDatabaseIdentityV1(context.Background(), queryer)
	if err != nil {
		t.Fatalf("readDatabaseIdentityV1() error = %v", err)
	}
	if identity.DatabaseName != "parent_atlas_db" || identity.Schema != "public" || identity.ServerVersion != "18.4" || identity.ServerPort == nil || *identity.ServerPort != port {
		t.Fatalf("unexpected database identity: %#v", identity)
	}
	if !strings.Contains(queryer.query, "current_database()") || !strings.Contains(queryer.query, "current_setting('server_version')") {
		t.Fatalf("database identity query omitted identity fields: %q", queryer.query)
	}
}
