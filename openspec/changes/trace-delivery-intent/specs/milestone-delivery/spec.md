# Milestone delivery

## Purpose

Carry the agreed goal across Agent sessions and give reviewers an observable path from the proposed change to tested delivery.

## ADDED Requirements

### Requirement: Record explicit milestone decisions
<!-- id: REQ-MILESTONE-DECISIONS -->

Project Trace SHALL record goal approval and verified delivery acceptance as separate decisions linked to the corresponding Git revisions.

#### Scenario: Review approved scope and accept a verified revision
<!-- id: SCN-MILESTONE-DECISIONS -->

- **WHEN** a reviewer explicitly approves a committed milestone goal and later accepts a clean revision with current passing evidence for that scope
- **THEN** the milestone report identifies the approved scope and the accepted revision, including the evidence used for acceptance

### Requirement: Show the current delivery state
<!-- id: REQ-DELIVERY-OVERVIEW -->

The dashboard SHALL show a milestone's goal, active proposals, accepted scope and current evidence so a reviewer can tell which behavior was agreed, which behavior is being developed, and which checks have run.

#### Scenario: Inspect an active proposal alongside an accepted delivery
<!-- id: SCN-DELIVERY-OVERVIEW -->

- **WHEN** a reviewer opens a milestone with an accepted delivery and a subsequent active proposal
- **THEN** the dashboard shows the accepted scope separately from the proposal and lets the reviewer inspect the evidence for the current behavior
