## Affected components

- `cli` accepts library desk commands.
- `storage` persists the circulation record between invocations.
- `pickup` applies the eligibility rule for a returned copy.

## Affected interactions

- `cli_to_storage` loads and saves the copy status and reservation queue. TEST-QUEUE checks the order across separate CLI processes.
- `cli_to_pickup` determines who is eligible to collect the book. TEST-HANDOFF checks the holder before and after cancellation and attempts pickup as both readers.
