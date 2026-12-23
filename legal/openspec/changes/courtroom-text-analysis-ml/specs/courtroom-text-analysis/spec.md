## ADDED Requirements

### Requirement: Generated dialogue cites existing evidence
Every dialogue cue in a story built from uploaded documents SHALL name a chunk that exists in the evidence snapshot the story was built from. Hand-written stories are not subject to this requirement.

#### Scenario: Missing or unknown citation
- **WHEN** a generated dialogue cue has no cited chunk, or cites a chunk the snapshot does not hold
- **THEN** the proposal is `REJECTED` and the failing cue is reported

#### Scenario: Snapshot or case mismatch
- **WHEN** a proposal's snapshot digest or case scope differs from the snapshot being checked
- **THEN** the proposal is `REJECTED`

### Requirement: Unverified dialogue is never reported as verified
A proposal SHALL be `VERIFIED` only when its structural checks pass and a model checker judges every dialogue line `SUPPORTED` by its cited passage. Each judged line MUST record whether a model or the rules decided.

#### Scenario: A line contradicts its passage
- **WHEN** the checker judges any line `UNSUPPORTED`
- **THEN** the proposal is `REJECTED`

#### Scenario: A quoted fragment drops a negation
- **WHEN** a line appears inside a sentence of the passage whose negation differs from the line's
- **THEN** the rule checker judges it `UNSUPPORTED`

#### Scenario: Every line is supported but not all by a model
- **WHEN** all lines are `SUPPORTED` and at least one was decided by the rules, including after a model failure
- **THEN** the proposal is `RULE_SUPPORTED`, not `VERIFIED`

#### Scenario: No judgement is available
- **WHEN** no checker is supplied, or a line is judged `UNKNOWN`, and no line is `UNSUPPORTED`
- **THEN** the proposal stays `PROPOSED`

### Requirement: Judged lines are exportable as unreviewed examples
A story SHALL be judged as one batch whose lines can be exported as offline DSPy example records. Each record MUST carry its case scope, snapshot digest, source revision and prompt revision, and MUST be unreviewed, unlabelled and not eligible for training.

#### Scenario: Exporting a judged story
- **WHEN** a judged story is exported
- **THEN** there is one record per dialogue line with a null label and `trainingEligible` false

### Requirement: Chunk ranking is deterministic and tie-aware
Cosine top-k ranking SHALL order scores that tie within tolerance by chunk id, and recall evaluation MUST accept any member of a tie group at the cut-off.

#### Scenario: Two chunks tie at the cut-off
- **WHEN** a ranking returns a different tied chunk from the exact scan
- **THEN** it still counts as a hit

### Requirement: Evidence upload is authorized and atomic
An upload through the evidence page SHALL require a signed-in actor. An upload that names a case MUST be refused unless the actor owns that case or is its assigned attorney. The evidence record and its analysis job MUST be created in one transaction.

#### Scenario: Actor has no access to the case
- **WHEN** an upload names a case the actor neither owns nor is assigned to
- **THEN** the upload is refused and no evidence record is created

#### Scenario: Authorized upload to a case
- **WHEN** the case owner or assigned attorney uploads a document
- **THEN** the file is stored and both the evidence record and a queued analysis job exist

#### Scenario: Upload without a case
- **WHEN** a signed-in actor uploads a document that names no case
- **THEN** the evidence record is created with no case and is attributed to that actor
