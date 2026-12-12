# Coordinate specialist skills across a milestone

## Why

An agent can already recommend a workflow step. After a handoff, the next agent has to infer which method was used, which results were checked and whether the checkout still matches those results.

## What Changes

- Let a project replace or reorder the specialists used for clarification, domain modeling, design, test-driven development and review.
- Recommend an available skill or the built-in method, record the work locally, and validate results against the selected milestone.
- Carry a checked result into a later run while retaining explicit approval and acceptance.

## Capabilities

### New Capabilities

- `specialist-handoffs` selects methods and traces their results between agents and sessions.

## Impact

The config schema, workflow report, CLI and installed Project Trace skill change. Existing project files remain valid. No separate agent runtime is required.
