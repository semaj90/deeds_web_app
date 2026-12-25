# Parent Atlas Graphify Recovery — Bounded Proof Ladder

## ADDED Requirements

### Requirement: Graphify Recovery Proof Ladder stays evidence-bound and non-destructive
The system MUST keep graphify recovery proof ladder actions identity-qualified, non-destructive, and traceable to real evidence rather than assumed or fabricated state.

#### Scenario: An action under this proposal is planned or executed
- **WHEN** a component covered by this proposal runs
- **THEN** it records real evidence (source, revision, or receipt) for what it did, and never silently promotes unproven state to canonical/production status.

#### Scenario: Evidence is missing or unproven
- **WHEN** the required upstream evidence, gate, or dependency is absent or not yet proven
- **THEN** the component fails closed (skips, blocks, or flags) rather than fabricating a result.

### Requirement: Daily passes run in dependency order under one scheduler
Daily Graphify passes SHALL map to existing owners and run from the existing daily wrapper and chain. A second scheduler MUST NOT be added.

#### Scenario: A pass produces evidence that a gate checks
- **WHEN** an admission check depends on a pass's output
- **THEN** that pass runs before the gate, under its own write approval

#### Scenario: Files change during a run
- **WHEN** a source file differs from the admitted snapshot while a pass is running
- **THEN** the pass uses the snapshot's bytes or rejects that file, and never mixes the two revisions

### Requirement: Unpromoted daily output stays out of live stores
A daily projection step SHALL stage its output until the promotion gate passes.

#### Scenario: A step has no staged mode
- **WHEN** a live-writing step cannot stage its output and the promotion gate is closed
- **THEN** the step does not run

#### Scenario: A step refuses by design
- **WHEN** an optional step reports a permanent refusal
- **THEN** the run records the refusal and continues with steps that do not depend on it
