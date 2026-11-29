## Affected components

- `cli` parses commands.
- `storage` persists task data.
- `planner` selects ready tasks.

## Affected interactions

- `cli_to_storage` persists and reloads tasks.
- `cli_to_planner` filters out tasks with any unfinished dependency.
