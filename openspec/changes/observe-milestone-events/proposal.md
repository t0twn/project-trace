# Notify observers of milestone changes

## Why

Refresh a consumer when engineering evidence changes without requiring a new commit.

## What Changes

- The CLI will publish cursor-based change notifications for one milestone without writing to the observed checkout.

## Impact

- src/cli.ts
- src/events.ts
- test/events.test.ts
- docs/events.md
- README.md
