## ADDED Requirements

### Requirement: Every admission check can pass or fail
Each check in an admission gate SHALL have a defined evidence input for which it returns `PASS`. Missing or stale evidence MUST NOT return `PASS`.

#### Scenario: Evidence is missing
- **WHEN** a check's evidence is absent, stale or for another workspace revision
- **THEN** the check does not return `PASS` and the gate stays closed

### Requirement: Checks that need projection output run after projection
A check that needs projected or cached output SHALL belong to the promotion gate, and unpromoted output MUST NOT be served as current.

#### Scenario: Projection finished but promotion is not proven
- **WHEN** the projection gate passed and a promotion check has not
- **THEN** the output stays unpromoted and readers keep using the previous promoted projection
