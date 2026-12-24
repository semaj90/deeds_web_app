## ADDED Requirements

### Requirement: The reuse plan is read-only
The planner SHALL read PostgreSQL in a read-only transaction, SHALL NOT write to any datastore, and SHALL refuse arguments it does not know.

#### Scenario: An apply flag is passed
- **WHEN** the planner is run with `--apply`
- **THEN** it exits with an error before connecting to any datastore

### Requirement: The cohort is recomputed and verified
The planner SHALL select a stored vector only when its point is absent from both collections, its file revision matches the admitted snapshot and is linked at that workspace revision, its input hash is reproduced from the chunk text, and its FP32 vector is finite and unit length.

#### Scenario: A file changed after it was chunked
- **WHEN** the chunk's source revision differs from the admitted snapshot
- **THEN** the vector is excluded and counted as `FILE_CHANGED_SINCE_CHUNKING`

#### Scenario: The input hash cannot be reproduced
- **WHEN** the recomputed input hash differs from the stored one
- **THEN** the vector is excluded and counted as `INPUT_HASH_MISMATCH`

### Requirement: Every excluded row has one reason
The planner SHALL count each missing vector once, and SHALL report a blocker when planned plus excluded does not equal the missing total.

#### Scenario: Counts do not add up
- **WHEN** planned plus excluded differs from the missing total
- **THEN** the plan status is `BLOCKED`

### Requirement: Metadata rebinds are counted apart from uploads
The planner SHALL report existing points without a `workspace_id` as their own group, and SHALL NOT add them to the upload count.

#### Scenario: A stored point matches its database row
- **WHEN** a point without a `workspace_id` matches the row's model, input hash, content hash and source revision
- **THEN** it is counted as able to take new metadata

### Requirement: The plan reports whether search can return the points
The planner SHALL count how many planned points have exactly one proven packet lineage row, and SHALL list mapping and revision blockers separately from upload blockers.

#### Scenario: A planned point has no packet lineage
- **WHEN** no proven lineage row matches the chunk
- **THEN** the point is counted as not returnable by the Go service

### Requirement: Rollback is exact
The planner SHALL record the planned point IDs and their digest so that a later write can be undone by removing only those points.

#### Scenario: A plan is produced
- **WHEN** the planner finishes
- **THEN** the ID file digest equals the digest in the plan
