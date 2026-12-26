# Export a consistent milestone snapshot

## Why

Read the same milestone status, decisions, workflow and skill history without running tests or changing the checkout.

## What Changes

- The CLI will export one versioned, read-only milestone report with an opaque cursor and consistent revision and workflow fields.

## Impact

- src/cli.ts
- src/project.ts
- src/workflow.ts
- src/snapshot.ts
- test/snapshot-fixture.ts
- test/snapshot.test.ts
- docs/snapshot.md
- README.md
