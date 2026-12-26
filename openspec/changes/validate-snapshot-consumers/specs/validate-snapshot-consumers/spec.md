## ADDED Requirements

### Requirement: Check the snapshot consumer contract
<!-- id: REQ-M18-CONSUMERS -->
The integration check SHALL compare a live snapshot to native reports and change hints without writing decisions or running verification in the target repository.

#### Scenario: Read-only comparison
<!-- id: SCN-M18-CONSUMERS-1 -->
- **WHEN** a consumer reads a stable, configured checkout
- **THEN** native reports, snapshot, event cursor and conditional read agree

#### Scenario: Historical decision
<!-- id: SCN-M18-CONSUMERS-2 -->
- **WHEN** an acceptance commit or later edit supersedes a tested revision
- **THEN** the consumer preserves the accepted revision and reports the actual freshness of current verification evidence
