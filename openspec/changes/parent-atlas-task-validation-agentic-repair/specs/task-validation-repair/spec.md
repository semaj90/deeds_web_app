## ADDED Requirements

### Requirement: Typed validation packet
A failed task validation SHALL produce a schema-checked packet bound to one task and its revisions.

#### Scenario: Missing revision
- **WHEN** a source revision is unavailable
- **THEN** the field is null, `qualified` is false and a finding names the gap

#### Scenario: Check could not run
- **WHEN** a check errors before returning a result
- **THEN** its bit is absent from `observedMask` and the remaining checks still run

### Requirement: Registered database checks
Database validation SHALL accept only registered query IDs with typed parameters, in a read-only transaction.

#### Scenario: Free-form SQL
- **WHEN** a caller supplies SQL text or an unknown query ID
- **THEN** the call is refused before reaching the database

### Requirement: One permission check across transports
MCP, ACP and A2A SHALL use the same validators and authorization decision.

#### Scenario: Unapproved apply
- **WHEN** an apply request arrives on any transport without an approval bound to that patch digest
- **THEN** it is refused and nothing is written

### Requirement: Independent verification
A repair SHALL be accepted only on a verification receipt produced separately from the applier.

#### Scenario: Model reports success
- **WHEN** the only evidence of success is the repairing agent's statement
- **THEN** the task stays open
