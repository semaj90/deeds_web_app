## ADDED Requirements

### Requirement: Statute text comes only from the official bulk feed
The ingest SHALL load section text only from the California Legislature bulk feed extract, and SHALL store with each section its code, section number, feed version identifiers and the SHA-256 of its text.

#### Scenario: New section is ingested
- **WHEN** the extract contains a section that is not yet stored for its code
- **THEN** one section node and its text chunks are written to PostgreSQL with the section's citation label, feed identifiers and SHA-256

### Requirement: Re-running the ingest never overwrites or deletes stored law
The ingest SHALL be re-runnable. It SHALL count a stored section whose text has changed and SHALL NOT overwrite or delete it.

#### Scenario: Unchanged extract
- **WHEN** the same extract is ingested again
- **THEN** no section or chunk is added and every section is counted as unchanged

#### Scenario: Section text changed in the feed
- **WHEN** a stored section has a different SHA-256 in the new extract
- **THEN** the section is counted as changed and skipped, and the stored text stays as it was

### Requirement: PostgreSQL is the source of truth for legal search
Legal corpus search SHALL read section text, citations and ranking inputs from PostgreSQL. It SHALL NOT depend on the legal Qdrant collections.

#### Scenario: Qdrant legal collections are empty
- **WHEN** a user searches the library and the legal Qdrant collections hold no points
- **THEN** the search still returns matching sections with their citation labels

### Requirement: Query and stored vectors share one embedding recipe
Vector search over `legal_chunks.embedding` SHALL use a query vector only when it was produced by the recipe of the stored vectors (`embeddinggemma:latest`, 768 dimensions, raw text). It SHALL NOT compare an EmbeddingGemma 2 vector with those stored vectors.

#### Scenario: Query vector comes from EmbeddingGemma 2
- **WHEN** the embedding client returns an EmbeddingGemma 2 vector for a legal query
- **THEN** the search runs without a vector comparison and returns text matches

#### Scenario: Query embedding is unavailable
- **WHEN** the query cannot be embedded with the stored recipe
- **THEN** the search returns text matches and its response identifies the text method used

### Requirement: Search responses keep one shape
Legal search routes SHALL return their result list and count keys for successful, empty and degraded searches, and SHALL refuse unauthenticated requests before running a search.

#### Scenario: Unauthenticated library search
- **WHEN** a request without a signed-in user reaches the library search route
- **THEN** the route answers 401 with empty `hits` and `results` and a `total` of 0, and no search runs
