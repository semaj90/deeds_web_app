package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"io"
	"strings"
)

// Matches proposeEg2RegistryRepresentationRevisionV1. The digest identifies
// registry metadata; point-level provenance is still checked separately.
func eg2RegistryRepresentationRevisionV1(values []string) string {
	if len(values) != 17 {
		return ""
	}
	h := sha256.New()
	for _, value := range append([]string{"atlas.eg2-registry-representation-revision.v1"}, values...) {
		var size [4]byte
		binary.BigEndian.PutUint32(size[:], uint32(len([]byte(value))))
		_, _ = h.Write(size[:])
		_, _ = h.Write([]byte(value))
	}
	return "sha256:" + hex.EncodeToString(h.Sum(nil))
}

// Shared paired 768/512 Turbo8 recipe, matching the Python and Node projectors.
const eg2Turbo8PairedProjectionRevision = "sha256:1207d5abc9aee7b9553cdbf050c87287203df71de08047cc45b5ff2bebe2ddce"

// Mirrors the existing atlas_qdrant_collection_mappings binding contract.
type eg2Turbo8Binding struct {
	Schema                    string  `json:"schema"`
	ProjectionRevision        string  `json:"projectionRevision"`
	RepresentationRevision    string  `json:"representationRevision"`
	EmbeddingModelID          string  `json:"embeddingModelId"`
	EmbeddingModelRevision    string  `json:"embeddingModelRevision"`
	ModelRevision             string  `json:"modelRevision"`
	MRLTransformRevision      string  `json:"mrlTransformRevision"`
	MRLParentRepresentationID string  `json:"mrlParentRepresentationId"`
	ProjectionInputOwner      string  `json:"projectionInputOwner"`
	ProjectionInputPrecision  string  `json:"projectionInputPrecision"`
	Datatype                  *string `json:"datatype,omitempty"`
	PointsCountObserved       *int64  `json:"pointsCountObserved,omitempty"`
	QualifiedRevisionPoints   *int64  `json:"qualifiedRevisionPoints,omitempty"`
	NullRevisionPoints        *int64  `json:"nullRevisionPoints,omitempty"`
}

type eg2Turbo8BindingRow struct {
	Collection, Representation string
	Dimensions                 int
	InputRecipe                string
	Binding                    []byte
	RegistryRevision           string
}

type eg2Turbo8RepresentationBindings struct {
	Full string
	MRL  string
}

// eg2Turbo8CollectionPairAllowed accepts the default pair, or the side-by-side
// pair built for exactly this workspace revision (both names carry its first 8
// hex digits). The registry query still has to qualify whichever pair is used.
func eg2Turbo8CollectionPairAllowed(full, mrl, workspaceRevision string) bool {
	if full == DefaultEG2Semantic768Turbo8Collection && mrl == DefaultEG2MRL512Turbo8Collection {
		return true
	}
	if !isSHA256Revision(workspaceRevision) {
		return false
	}
	suffix := "_" + strings.TrimPrefix(workspaceRevision, "sha256:")[:8]
	return full == DefaultEG2Semantic768Turbo8Collection+suffix && mrl == DefaultEG2MRL512Turbo8Collection+suffix
}

// collections is the {768, MRL512} pair the rows must name; omitted means the default pair.
func assessEG2Turbo8RegisteredBinding(rows []eg2Turbo8BindingRow, projection, modelID, modelRevision, documentRevision string, collections ...string) bool {
	fullCollection, mrlCollection := DefaultEG2Semantic768Turbo8Collection, DefaultEG2MRL512Turbo8Collection
	if len(collections) == 2 {
		fullCollection, mrlCollection = collections[0], collections[1]
	} else if len(collections) != 0 {
		return false
	}
	if len(rows) != 2 || projection != eg2Turbo8PairedProjectionRevision || strings.TrimSpace(modelID) == "" || strings.TrimSpace(modelRevision) == "" || strings.TrimSpace(documentRevision) == "" {
		return false
	}
	seen := map[string]bool{}
	representations := map[string]bool{}
	for _, row := range rows {
		switch row.Collection {
		case fullCollection:
			if row.Dimensions != 768 || row.Representation != eg2Semantic768RepresentationID {
				return false
			}
		case mrlCollection:
			if row.Dimensions != 512 || row.Representation != eg2MRL512RepresentationID {
				return false
			}
		default:
			return false
		}
		if seen[row.Collection] {
			return false
		}
		seen[row.Collection] = true
		var b eg2Turbo8Binding
		dec := json.NewDecoder(bytes.NewReader(row.Binding))
		dec.DisallowUnknownFields()
		if dec.Decode(&b) != nil || dec.Decode(&struct{}{}) != io.EOF {
			return false
		}
		if b.Schema != "atlas.eg2-turbo8-projection-binding.v1" || b.ProjectionRevision != projection || !isSHA256Revision(b.RepresentationRevision) || b.RepresentationRevision == b.ProjectionRevision ||
			b.EmbeddingModelID != modelID || b.EmbeddingModelRevision != row.InputRecipe || strings.TrimSpace(row.InputRecipe) == "" || b.ModelRevision != documentRevision ||
			b.MRLTransformRevision != "eg2-mrl-prefix-l2-f32-v1" || b.MRLParentRepresentationID != eg2Semantic768RepresentationID ||
			b.ProjectionInputOwner != "public.codebase_chunk_eg2_embeddings.embedding_fp32" || b.ProjectionInputPrecision != "FP32" ||
			(b.Datatype != nil && *b.Datatype != "turbo8") {
			return false
		}
		if row.RegistryRevision == "" || b.RepresentationRevision != row.RegistryRevision {
			return false
		}
		if representations[b.RepresentationRevision] {
			return false
		}
		representations[b.RepresentationRevision] = true
		for _, count := range []*int64{b.PointsCountObserved, b.QualifiedRevisionPoints, b.NullRevisionPoints} {
			if count != nil && *count < 0 {
				return false
			}
		}
	}
	return len(seen) == 2 && rows[0].InputRecipe == rows[1].InputRecipe
}

// The request digest is a selector. Only the existing PostgreSQL registry can
// qualify it. The SQL mirrors inspectEg2Turbo8ProjectionBindingV1.
func (s *retrievalServer) registeredEG2Turbo8Binding(ctx context.Context, workspaceRevision, projection string) (eg2Turbo8RepresentationBindings, bool) {
	empty := eg2Turbo8RepresentationBindings{}
	if s.pool == nil || !isSHA256Revision(workspaceRevision) || !isSHA256Revision(projection) {
		return empty, false
	}
	// The registry query below qualifies this specific pair of collections.
	fullCollection, mrlCollection := s.cfg.EG2QdrantCollection, s.cfg.EG2MRL512QdrantCollection
	if !eg2Turbo8CollectionPairAllowed(fullCollection, mrlCollection, workspaceRevision) {
		return empty, false
	}
	rows, err := s.pool.Query(ctx, `SELECT m.collection_name, m.representation_id, m.dimensions,
   r.prompt_template_revision, (m.details_jsonb->'eg2_turbo8_binding_v1')::text,
   ARRAY[rr.representation_id,rr.schema_version,rr.upstream_model_id,rr.upstream_revision,
    rr.tokenizer_revision,rr.artifact_digest,rr.native_dimensions::text,rr.output_dimensions::text,
    rr.dimension_method,rr.normalization,rr.pooling,rr.quantization,rr.input_role,
    rr.prompt_template_id,rr.prompt_template_revision,rr.max_input_tokens::text,rr.truncation_policy]::text[]
   FROM public.atlas_qdrant_collection_mappings m
   JOIN public.atlas_representations r ON r.representation_id=$2
   JOIN public.atlas_representations rr ON rr.representation_id=m.representation_id
   WHERE m.workspace_revision=$1 AND m.collection_name IN ($3,$4)
    AND m.payload_schema_version='eg2-turbo8-v1' AND m.distance_metric='Cosine'
    AND m.verification_status='PROVENANCE_CONFIRMED' AND m.payload_sample_verified
    AND m.verified_dimensions=m.dimensions AND m.vector_name='content'
    AND ((m.collection_name=$3 AND m.dimensions=768 AND m.representation_id=$2)
      OR (m.collection_name=$4 AND m.dimensions=512 AND m.representation_id=$2 || '_mrl512'))
    AND r.native_dimensions=768 AND r.output_dimensions=768 AND r.normalization='L2'
    AND r.verification_status IN ('SAMPLE_VERIFIED','PRODUCTION_VERIFIED')
   AND r.upstream_model_id=$5 AND r.upstream_revision=$6
   AND rr.verification_status IN ('SAMPLE_VERIFIED','PRODUCTION_VERIFIED')
   AND rr.upstream_model_id=r.upstream_model_id AND rr.upstream_revision=r.upstream_revision
   AND rr.tokenizer_revision=r.tokenizer_revision AND rr.artifact_digest=r.artifact_digest
   AND rr.prompt_template_revision=r.prompt_template_revision
   AND rr.native_dimensions=768 AND rr.output_dimensions=m.dimensions AND rr.normalization='L2'
   AND rr.artifact_digest ~ '^sha256:[a-f0-9]{64}$' AND rr.tokenizer_revision ~ '^sha256:[a-f0-9]{64}$'`, workspaceRevision, eg2Semantic768RepresentationID,
		fullCollection, mrlCollection, eg2DocumentModelID(s.cfg), eg2DocumentModelRevision(s.cfg))
	if err != nil {
		return empty, false
	}
	defer rows.Close()
	var bindings []eg2Turbo8BindingRow
	for rows.Next() {
		var row eg2Turbo8BindingRow
		var raw *string
		var registryFields []string
		if rows.Scan(&row.Collection, &row.Representation, &row.Dimensions, &row.InputRecipe, &raw, &registryFields) != nil || raw == nil {
			return empty, false
		}
		// PostgreSQL text arrays contain 17 identity fields for this version.
		row.RegistryRevision = eg2RegistryRepresentationRevisionV1(registryFields)
		row.Binding = []byte(*raw)
		bindings = append(bindings, row)
		if len(bindings) > 2 {
			return empty, false
		}
	}
	if rows.Err() != nil {
		return empty, false
	}
	documentRevision := eg2DocumentModelRevision(s.cfg)
	if !assessEG2Turbo8RegisteredBinding(bindings, projection, eg2DocumentModelID(s.cfg), s.cfg.EG2EmbedModelRevision, documentRevision, fullCollection, mrlCollection) {
		return empty, false
	}
	var versions eg2Turbo8RepresentationBindings
	for _, row := range bindings {
		var binding eg2Turbo8Binding
		if json.Unmarshal(row.Binding, &binding) != nil {
			return empty, false
		}
		if row.Collection == fullCollection {
			versions.Full = binding.RepresentationRevision
		} else {
			versions.MRL = binding.RepresentationRevision
		}
	}
	return versions, true
}
