## ADDED Requirements

### Requirement: Export a consistent milestone snapshot
<!-- id: REQ-M14-SNAPSHOT -->
The CLI SHALL export one versioned, read-only milestone report with an opaque cursor and consistent revision and workflow fields.

#### Scenario: Initial read
<!-- id: SCN-M14-SNAPSHOT-1 -->
- **WHEN** a consumer requests a milestone snapshot
- **THEN** the CLI returns the graph, delivery, next step, skill history and a content cursor

#### Scenario: Conditional read
<!-- id: SCN-M14-SNAPSHOT-2 -->
- **WHEN** a consumer reuses an unchanged cursor
- **THEN** the payload is omitted and the consumer keeps its previous copy

#### Scenario: New evidence
<!-- id: SCN-M14-SNAPSHOT-3 -->
- **WHEN** local evidence, sessions or skills change at the same Git revision
- **THEN** the response includes the updated projection without leaking raw failure output
