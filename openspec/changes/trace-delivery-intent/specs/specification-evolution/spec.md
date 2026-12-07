# Specification evolution

## Purpose

Preserve the meaning and provenance of approved behavior while proposals and completed changes evolve through OpenSpec.

## ADDED Requirements

### Requirement: Isolate unarchived specification changes by milestone
<!-- id: REQ-MILESTONE-SCOPE -->

The milestone report and its verification selection SHALL use published behavior together with proposals assigned to that milestone.

#### Scenario: A later milestone proposes a change to earlier behavior
<!-- id: SCN-MILESTONE-SCOPE -->

- **WHEN** an active proposal for a later milestone revises a requirement and introduces a new test
- **THEN** the earlier milestone still shows its published requirement and runs its existing tests, while the later milestone shows the proposed behavior and selects its own tests

### Requirement: Check published behavior changes against a declared proposal
<!-- id: REQ-SPEC-DRIFT -->

When checking the staged index or a Git revision range, Project Trace SHALL match published requirement additions, modifications, and removals to OpenSpec deltas. New or revised acceptance behavior SHALL have updated scenarios with linked tests or an explicit rationale.

#### Scenario: Detect an unexplained published change and allow a reviewed one
<!-- id: SCN-SPEC-DRIFT -->

- **WHEN** a published requirement changes without a matching delta or changes its acceptance behavior without updated evidence links or a rationale
- **THEN** the check reports the requirement and rejects the change
- **WHEN** a matching delta includes linked tests for the revised scenarios or a rationale
- **THEN** the check permits the specification to evolve
