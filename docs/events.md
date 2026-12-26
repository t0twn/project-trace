# Milestone events

`events` watches one [milestone snapshot](snapshot.md). It does not create an index, launch tests, synchronize CI, send webhooks or write to the checkout. For writable local indexes and GitHub Actions imports use `watch` separately.

```sh
project-trace -C /work/catalog events --milestone MVP --interval 10 --json
project-trace -C /work/catalog events --milestone MVP --since "$stored_cursor" --once --json
```

With `--json` each changed observation is one line. The `project-trace.event.v1` object contains only `milestone`, `cursor`, `commit` (nullable) and `fingerprint` alongside `schema`. A subscription without a cursor sends an initial hint. An unchanged observation produces no output. Load and persist the complete snapshot to establish the current state.

1. Save the cursor only after successfully storing the corresponding snapshot. Bind it to the repository and milestone.
2. On a hint, request `snapshot --milestone MVP --since "$stored_cursor" --json` with the previously stored cursor. Passing the new hint cursor before ingesting the payload can skip data.
3. Update the projection and its cursor in the same transaction. A newer snapshot may supersede a hint. Duplicate hints are harmless.
4. On an error, retain the last observation, mark the source unavailable and reconnect with backoff. Resubscribe from the last stored cursor. Recheck before making a delivery decision.

The poll interval is 1 to 3600 seconds, default 5, measured after a completed read. Each sample rebuilds the selected report. Use a longer interval for large histories. This is a change notification stream, not a durable event log. Intermediate states between reads may be coalesced. A cursor change, notification or process exit status alone never authorizes a delivery.

Use `--once` to check a single sample and exit with the same codes as `snapshot`. Exit 1 indicates a diagnostic observation. Read errors and invalid commands terminate with 2. The continuous stream stops on a read error or when terminated by its supervisor.
