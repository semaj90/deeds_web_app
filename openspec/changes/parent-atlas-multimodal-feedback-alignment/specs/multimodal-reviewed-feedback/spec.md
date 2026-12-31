## ADDED Requirements

### Requirement: Review observations preserve evidence identity
The system SHALL bind each review observation to a stable review ID, lane, task or case identity, source identity and revision, source digest, producer/model revision, reviewer identity, review timestamp, and a versioned review-schema revision. Text observations SHALL carry exact byte spans; image and temporal observations SHALL carry the source media digest and frame or timestamp range. Missing or stale identity fields SHALL keep the observation proposal-only and ineligible for evaluation or training.

#### Scenario: Stale source is reviewed
- **WHEN** the source revision or media digest no longer matches the item shown for review
- **THEN** the review is rejected or marked stale and cannot enter a frozen evaluation cohort

#### Scenario: Text evidence is reviewed
- **WHEN** a recommendation includes a source citation
- **THEN** the review item identifies the exact source revision, digest, and UTF-8 byte span used to render the excerpt

#### Scenario: Image or video evidence is reviewed
- **WHEN** a reviewer corrects an image observation or a temporal event
- **THEN** the record identifies the media digest and the exact frame, timestamp, or interval under review

### Requirement: Review decisions remain lane-specific
The system SHALL require a lane discriminant and validate decisions against lane-specific payloads. Recommendation review SHALL distinguish useful, wrong, unsupported, and should-have-abstained. Image review SHALL preserve corrected class and box/mask annotations as annotations. Temporal review SHALL preserve event or track labels with their observed time range. A decision from one lane MUST NOT be reinterpreted as a label for another lane.

#### Scenario: Recommendation usefulness is judged
- **WHEN** a reviewer judges a next-action suggestion
- **THEN** the record stores the recommendation decision and its cited evidence references without claiming that the action was executed or completed

#### Scenario: Image annotation is corrected
- **WHEN** a reviewer adjusts an object class, box, or mask
- **THEN** the correction is stored as an image-annotation observation tied to the exact source image and annotator revision

#### Scenario: Video event is corrected
- **WHEN** a reviewer confirms or corrects an event or track over time
- **THEN** the record stores the event label and exact timestamp/frame interval without inferring an unobserved event

### Requirement: Weak telemetry is separate from reviewed labels
The system SHALL distinguish unreviewed interaction telemetry, automated model output, fixture labels, and independently reviewed observations. Clicks, thumbs-up/down events, synthetic rewards, model confidence, and generated explanations SHALL NOT become reviewed ground truth without a qualifying human review record.

#### Scenario: A positive click is received
- **WHEN** a user submits an unreviewed positive interaction
- **THEN** the event remains weak or unreviewed telemetry and is excluded from the reviewed-label training cohort

#### Scenario: A fixture test passes
- **WHEN** a fixture-only review test passes
- **THEN** the result proves contract behavior only and is not counted as a production-reviewed label

### Requirement: Model evaluation is lane-specific and leakage-separated
The system SHALL freeze candidate identities, source/media revisions, review-schema revision, query groups, and train/validation/held-out assignments before model comparison. It SHALL compare each lane against an appropriate deterministic baseline and SHALL report label coverage, abstention, provenance rejection, and lane-specific quality metrics. Training and promotion MUST remain disabled when independently reviewed labels or a valid held-out split are absent.

#### Scenario: Recommendation models are compared
- **WHEN** a reviewed query-candidate cohort and disjoint held-out query groups exist
- **THEN** deterministic ranking, logistic regression, and the existing grouped-XGBoost challenger are compared on the same frozen rows without changing SearchRuntime fusion ownership

#### Scenario: Image model evaluation is run
- **WHEN** reviewed image annotations exist for a frozen source-family split
- **THEN** image analysis is evaluated with box/mask or classification metrics against the deterministic/current analyzer baseline, with source identity preservation reported

#### Scenario: Temporal model evaluation is run
- **WHEN** reviewed timestamped sequences exist for a frozen case/source split
- **THEN** deterministic transitions or an HMM baseline are compared with the existing GRU challenger using temporal metrics and abstention, without claiming future or off-camera truth

#### Scenario: The reviewed cohort is insufficient
- **WHEN** any lane lacks a reviewed cohort or held-out split
- **THEN** the system reports the shortfall and abstains from training, calibration, or promotion for that lane

### Requirement: Human review cannot complete tasks or admit evidence
The review UI SHALL show proposal and evidence status, visible loading and error states, and explicit review decisions. Accepting a recommendation SHALL NOT mark an OpenSpec task complete, authorize dispatch, admit evidence, or promote a model. Evidence admission and execution SHALL remain with their existing authorization owners.

#### Scenario: A proposal is accepted for consideration
- **WHEN** a reviewer accepts a recommendation for further consideration
- **THEN** the UI records or presents that review state without checking off a task or dispatching an action

#### Scenario: A review request fails
- **WHEN** retrieval, validation, or persistence fails
- **THEN** the UI shows a bounded error state and does not present the item as accepted or training-eligible
