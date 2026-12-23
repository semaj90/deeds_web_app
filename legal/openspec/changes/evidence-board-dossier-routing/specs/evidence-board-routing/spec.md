## ADDED Requirements

### Requirement: Evidence board navigation resolves
Every navigation link on the evidence board at `/cases/[id]/board` SHALL lead to an existing route. The element inventory by zone is in `specs/evidence-board-routing.md` of this change.

#### Scenario: Following a board link
- **WHEN** an authorized user follows a link on the evidence board
- **THEN** the destination route loads

#### Scenario: Opening the relief view
- **WHEN** the user follows the 3D relief link
- **THEN** `/cases/[id]/board/relief` for the same case opens

### Requirement: Board dialogs open and dismiss
The case switcher, evidentiary brief, evidence upload and evidence view dialogs SHALL open from their board controls and be dismissible.

#### Scenario: Dismissing the case switcher
- **WHEN** the case switcher is open and the user presses `Escape`
- **THEN** it closes and no longer intercepts clicks

### Requirement: Placeholder exhibits are limited to registered demo ids
The evidence view SHALL show a placeholder marked as synthetic only for the registered demo ids `e-001`, `e-002` and `e-003`. It MUST NOT request a non-UUID id from the evidence API, and MUST NOT show an exhibit for any other non-UUID id.

#### Scenario: Viewing a demo exhibit
- **WHEN** the user views exhibit `e-001`
- **THEN** a synthetic exhibit is shown without an API request or error state

#### Scenario: Viewing an unknown id
- **WHEN** the id is neither a UUID nor a registered demo id
- **THEN** the view reports that the evidence was not found

#### Scenario: Viewing a persisted exhibit
- **WHEN** the exhibit id is a UUID
- **THEN** it is loaded from the evidence API
