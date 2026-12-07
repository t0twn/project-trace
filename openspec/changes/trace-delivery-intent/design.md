# Design

## Context

OpenSpec holds the behavior contract. Git identifies the reviewed version and the implemented changes. Executable verification supplies evidence for the revision and working tree that actually ran the tests.

## Decisions

- Keep milestone goals and explicit decisions in `trace.config.yaml`. A decision points to the revision that supplies its goal and requirements. The checkout continues to supply active proposals and current progress.
- Build milestone reports and select tests from the same OpenSpec projection. The overall workspace can show active proposals, while a milestone takes the canonical specification and overlays its own active changes.
- Compare canonical spec changes against OpenSpec deltas when validating a Git range or staged changes. Use stable IDs so an explicit title rename preserves its links.
- Read progress using the existing task, commit, and evidence model. Present accepted revisions and current evidence together so the reader can distinguish deliveries they already accepted from revisions still in review.

## Rollout

The root configuration adds an active, reviewable change for this work. CI checks the trace structure on each run. Record approval and acceptance only as the corresponding decisions are made.
