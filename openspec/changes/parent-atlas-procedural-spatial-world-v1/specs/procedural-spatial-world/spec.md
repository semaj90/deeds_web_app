## ADDED Requirements

### Requirement: Every world object declares its source class
The packet SHALL label each object observed, inferred or synthetic, and an observed object SHALL resolve to an evidence id and revision.

#### Scenario: Observed object without evidence
- **WHEN** a decoder reads an object labelled observed whose evidence reference does not resolve
- **THEN** decoding fails with an explicit error

#### Scenario: Missing source class
- **WHEN** an object has no source class
- **THEN** the packet is rejected

### Requirement: Packet bytes are deterministic across implementations
Encoding the same input SHALL produce identical bytes and SHA-256 in TypeScript and Python.

#### Scenario: Parity fixture
- **WHEN** both implementations encode the frozen fixture
- **THEN** the digests are equal

### Requirement: Coordinate precision is recorded
The packet SHALL record the geographic anchor, tile width, coordinate bit depth and vertical datum, and values outside the tile SHALL be rejected rather than clamped.

#### Scenario: Out-of-tile coordinate
- **WHEN** a position falls outside the declared tile
- **THEN** encoding fails

### Requirement: Packet size is bounded and measured
The encoder SHALL report the packed byte length and reject a packet over the declared budget.

#### Scenario: Over budget
- **WHEN** the encoded packet exceeds the budget
- **THEN** no packet is produced

### Requirement: Stylized video is a labelled derivative
A cartoon or otherwise stylized video SHALL record the original's SHA-256 and the producing command, SHALL be labelled synthetic visualization, and SHALL NOT modify or replace the original.

#### Scenario: Missing original reference
- **WHEN** a stylized output has no resolvable original SHA-256
- **THEN** it is rejected
