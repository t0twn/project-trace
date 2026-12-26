## ADDED Requirements

### Requirement: Notify observers of milestone changes
<!-- id: REQ-M15-EVENTS -->
The CLI SHALL publish cursor-based change notifications for one milestone without writing to the observed checkout.

#### Scenario: Conditional polling
<!-- id: SCN-M15-EVENTS-1 -->
- **WHEN** a consumer polls with the most recently stored cursor
- **THEN** no event is emitted for an unchanged snapshot

#### Scenario: Live change
<!-- id: SCN-M15-EVENTS-2 -->
- **WHEN** a new test result arrives under unchanged source files
- **THEN** the subscriber receives a new cursor and can refresh the report without exposing failure output
