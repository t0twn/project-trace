# Trace Agent delivery from intent to acceptance

## Why

An Agent can implement and verify a change while the person reviewing it still has to reconstruct the agreed goal, the reason current behavior differs, and which revision is ready to accept. Project Trace needs to preserve those decisions alongside its implementation and test records.

## What Changes

- Record the milestone goal and acceptance scope, with explicit approval and delivery acceptance tied to Git revisions.
- Keep a milestone's current specification and test selection independent of unarchived proposals for other milestones.
- Surface changes to published requirements and ask for linked acceptance evidence or a recorded rationale where behavior changes.
- Show the goal, active proposals, accepted delivery, implementation progress, and evidence in the dashboard.
- Use this repository as a worked example of the same workflow.

## Capabilities

### New Capabilities

- `milestone-delivery` records and presents delivery scope and acceptance evidence.
- `specification-evolution` projects milestone scope and checks changes to published requirements.

### Modified Capabilities

## Impact

The milestone CLI, the report API, the dashboard, and Git and CI validation use the same OpenSpec IDs and trace links. This change's `trace.yaml` connects the specifications to architecture, implementation tasks, and executable tests.
