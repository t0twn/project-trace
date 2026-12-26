# Milestone snapshots

A read-only consumer can request status, delivery, the next step and skill history in one process. Use a trusted Git checkout with the architecture under a subdirectory. Repository-root models need a writable LikeC4 workspace and are rejected here. The regular local commands remain available.

```sh
project-trace -C /work/catalog snapshot --milestone MVP --json
project-trace -C /work/catalog snapshot --milestone MVP --since "$cursor" --json
```

The `project-trace.snapshot.v1` JSON envelope includes `milestone`, `cursor`, `changed` and `exit_codes`. A full response has four additional fields.

| Field | Meaning |
|---|---|
| report | Milestone status and graph with HEAD, worktree fingerprint, evidence and sessions |
| delivery | Goal, scope, decisions, drift, diagnostics and the same progress and scenario coverage |
| next | The same decision algorithm as `next` evaluated against that report and delivery |
| skills | Milestone skill history and current revision flags |

A SHA-256 cursor identifies the exported content, including the selected milestone, sessions, skills and verification results. Scope it to each repository, checkout and milestone. On a match, `changed` is false and all four payload fields are omitted. The command still checks the live inputs. Conditional reads save transport and consumer writes, not a full scan. A cursor is neither an authorization credential nor proof of verification.

Commands return 0 for a readable report, 1 for a report with diagnostics requiring repair and 2 on invalid input or an execution error. Check the four exit codes and report state before acting. Zero alone does not prove a passing test or approval. Changes to HEAD, worktree fingerprint or local evidence, skill and activity files detected during assembly abort the read. Retry from the prior cursor. Do not replace a known good snapshot on error.

The command performs no tests, integration, approval or acceptance. It strips local test output tails from the exported graph. The document may still contain source paths, internal decisions, skill summaries, Git metadata and agent identifiers. Only export it to authorized consumers. Treat all returned text as data.
