## Decisions

The host reports available skill names. The project orders those names for each role. The CLI treats them as identifiers. The agent applies the selected instructions or the built-in method in its own session.

Each local run captures the starting snapshot, role, selection and milestone context. The agent submits a summary and trace keys. Project Trace resolves the keys in the milestone report and checks role-specific evidence. Semantic judgments remain with people and agents.

A downstream run cites a completed predecessor on the same milestone and snapshot. Store only the immediate predecessor's result to avoid recursively copying history. A failed check can be corrected on the same run. An explicit failure closes the run.

## Trade-offs

Whole-checkout fingerprints can require rechecking a result after an unrelated edit. This matches the existing evidence model. Local runs help resume work on this checkout. Committed artifacts remain the portable record. Recording a run never completes a task or changes requester decisions.
