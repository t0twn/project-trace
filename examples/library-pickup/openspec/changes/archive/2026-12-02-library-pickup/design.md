## Context

The desk manages one copy, initially on loan. Each CLI invocation operates on the circulation file selected by `--file`. Readers use distinct names in this example.

## Decisions

- Persist the ordered reservations and the copy's availability together across CLI processes.
- Determine eligibility from availability and the current queue. Canceling the first reservation on an available copy makes the new first reader eligible.
- Check eligibility when a reader requests pickup. A successful pickup removes that reservation and puts the copy on loan.
- Exercise both the successful and rejected pickup paths through the CLI using a fresh circulation file per test.
