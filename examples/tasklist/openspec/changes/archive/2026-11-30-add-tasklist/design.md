## Context

The CLI reads and writes one task list per invocation. A caller can select its file with `--file`.

## Decisions

- Keep the persisted data in a JSON file as described in ADR-001.
- Assign ascending IDs and accept dependencies on existing tasks.
- Keep readiness selection in a pure planner function.
- Verify the CLI from independent subprocesses using a temporary task file.

## Risks and trade-offs

The single-user data file assumes sequential commands.
