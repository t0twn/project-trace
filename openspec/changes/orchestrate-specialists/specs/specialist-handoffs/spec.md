# Specialist handoffs

## ADDED Requirements

### Requirement: Coordinate specialist methods
<!-- id: REQ-SKILL-HANDOFF -->

Project Trace SHALL select methods according to project preferences and host availability, check the resulting artifacts, and carry checked results between specialist runs without changing delivery decisions.

#### Scenario: Select a method for the recommended step
<!-- id: SCN-SKILL-ROUTE -->

- **WHEN** an agent reports the names it can use
- **THEN** the recommendation selects the first available candidate in project order, falling back to the built-in method when no candidate matches or the list is empty

#### Scenario: Resume and check a specialist run
<!-- id: SCN-SKILL-CHECK -->

- **WHEN** an agent submits a summary and trace keys for a started run
- **THEN** Project Trace checks milestone scope and role-specific evidence, records gaps for correction, and distinguishes completion from explicit failure

#### Scenario: Hand off between specialists
<!-- id: SCN-SKILL-CHAIN -->

- **WHEN** a subsequent specialist requests a previous result
- **THEN** only a completed result for the same milestone and checkout with valid evidence can supply the summary and linked artifacts, and the history preserves the origin of the handoff
