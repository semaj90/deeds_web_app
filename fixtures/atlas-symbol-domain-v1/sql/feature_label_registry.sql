-- Fixture-only schema example. This is not a migration or a production registry.
CREATE TABLE atlas_feature_label_fixture (
  feature_id TEXT PRIMARY KEY,
  feature_label TEXT NOT NULL,
  domain_class TEXT NOT NULL,
  concept_curie TEXT
);

CREATE INDEX idx_fixture_feature_domain_label
  ON atlas_feature_label_fixture (domain_class, feature_label);
