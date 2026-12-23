## ADDED Requirements

### Requirement: Story music cues name an allowlisted track
A story SHALL be invalid when a `music` cue names a track id that is not in the courtroom music manifest.

#### Scenario: Unknown track id
- **WHEN** a story contains a `music` cue whose value is not a manifest track id
- **THEN** story validation rejects it

### Requirement: Actor movement never displaces another actor
A move to a station SHALL use a free destination slot. When no slot can be used, the movement MUST settle as `unavailable` with a reason, and the current occupants MUST NOT be moved.

#### Scenario: A second actor moves to a station with a free slot
- **WHEN** an actor is moved to a multi-slot station where one slot is occupied
- **THEN** the actor is routed to the nearest free slot

#### Scenario: Every slot is occupied
- **WHEN** an actor is moved to a station whose slots are all occupied
- **THEN** the move is refused with an `occupied_station` receipt and settles `unavailable`

### Requirement: Arrival-gated cues hold the story clock
A cue that waits for an arrival SHALL NOT fire until a movement outcome is recorded for that actor and station, and the story clock MUST NOT pass its tick before then.

#### Scenario: The movement has not settled
- **WHEN** the next tick would reach an arrival-gated cue with no recorded outcome
- **THEN** the story clock does not advance

#### Scenario: The movement settles
- **WHEN** an outcome is recorded for the awaited actor and station
- **THEN** the story continues, and the outcome is available to the display

### Requirement: Local preview performs no server writes
The fixture upload run in local preview mode SHALL complete the pipeline without sending any non-GET request.

#### Scenario: Fixture upload in local preview
- **WHEN** the fictional fixture documents are run through the local preview
- **THEN** the pipeline completes and no non-GET request is sent

### Requirement: Courtroom demo stays usable at supported desktop sizes
At 1280x720 and 1920x1080 the courtroom demo SHALL keep the timeline inside the viewport, give the timeline slider an accessible name, and scroll the evidence sidebar independently of the dialogue log.

#### Scenario: Viewing at a supported size
- **WHEN** the demo is shown at either size
- **THEN** the timeline is visible and reachable by its accessible name, and scrolling the sidebar does not scroll the dialogue log
