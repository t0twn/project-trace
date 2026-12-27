# Observe ordinary repositories

The observer reads a trusted local worktree. It needs Node 24+, Git and a private, persistent local SQLite directory outside all checkouts. Install the CLI as described in the README. In a source checkout use `node dist/cli.js` after `npm ci && npm run build`.

## Start and stop

```sh
project-trace observe add /repos/catalog --ref refs/heads/main
project-trace observe status
project-trace observe doctor
project-trace observe daemon
```

Copy the ID returned by add. In another terminal with the same state directory run the following commands, replacing ID.

```sh
project-trace observe serve --repo ID --port 8788
project-trace observe timeline --repo ID
project-trace observe matrix --repo ID
```

Open http://127.0.0.1:8788/ and reload for updates. The server is local, read-only and unauthenticated. Keep it on a trusted single-user host. Expand rows for source evidence. Stop either process with Ctrl+C. Stop all observer processes before copying the complete state directory for backup or restore. No project files need reverting.

Use PROJECT_TRACE_STATE to choose a private directory. Default storage is under XDG_STATE_HOME/project-trace or ~/.local/state/project-trace. Keep this directory on the observer host. Restrict access to the state directory, including WAL files, snapshots and backups. Events are retained until the operator removes the store. There is no automatic retention policy. Paths, module names, timestamps, labels and model output may be sensitive.

Register each worktree separately. The default ref pins the current branch, falling back to HEAD for detached checkouts. Pass --ref HEAD explicitly to follow checkout switches. Each root and ref pair has an independent ID. No network fetch runs in the collector. Synchronize remote commits separately. A missing ref retains the previous head as stale. Re-registering the same path assumes the same repository.

Use doctor to inventory common Git hooks, workflow folders and Agent settings. Review existing rules separately. Observation neither installs nor disables them. For stronger isolation mount repositories read-only, including linked Git metadata, and run as a separate account with read permission.

## Collection and replay

The daemon polls all registrations every 30 seconds after each pass. Use --repo ID to limit scope. Run scan or daemon --once for a single pass. Collection writes only to the external store. There is no Agent callback or model dependency. A stale result is reported after 120 seconds without a successful scan in the snapshot and dashboard. Status lists the last scan and its timestamp.

Each ref transition records parent IDs, commit times, file paths, net paths against the previous observation, and a count of commits removed from the ref. The first observation lists paths in the tip tree. Historical groups include previously observed commits after a rewind. Use the net paths and current ref for integration questions. A revert can leave history intact with zero net change. Changes between polls may be missed. Each batch reads up to 2,000 commits and marks shallow or truncated history. Git processes have a 15 second timeout and 16 MiB output bound. Large or unavailable histories can leave the previous result stale. No implied full history or deployment status.

Timeline returns the most recent 100 events in descending order. Use --until SEQ, inclusive, and continue with the lowest returned sequence minus one. Event sequences are local to the store. Inspect historical source events to compare versions.

Optional collectors run only when requested on scan or daemon.

```sh
project-trace observe scan --repo ID --architecture --agents --workspace
```

- Architecture records import hints from single-line JS, TS, JSX, TSX and Python imports in the committed tree. These are static references. Dynamic resolution and runtime calls remain unknown.
- Agents reads existing Project Trace activity records and pseudonymizes session identifiers. Missing activity is unavailable. No prompts or command output are collected. Concurrent sessions do not establish authorship.
- Workspace stores tracked path differences against the selected checked-out revision. It omits file bodies, untracked files and intermediate edits. Optional sources have independent timestamps and are historical until sampled again.

## Evidence and correction

Use bridge only on a trusted checkout already configured for the native read-only milestone snapshot. It records a limited historical projection of the OpenSpec and LikeC4 graph, states and test results. It does not run tests, create a milestone or change approval. Refresh explicitly after new native evidence arrives.

```sh
project-trace observe bridge --repo ID --milestone MVP
project-trace observe check --repo ID <<'JSON'
{"source":"ci","run":"432","attempt":2,"environment":"linux","test":"unit","sha":"0123456789012345678901234567890123456789","result":"passed"}
JSON
project-trace observe checks --repo ID
```

Replace the example SHA with the actual tested commit. Results support passed, failed, cancelled and skipped. Feed this adapter from an existing trusted reporting pipeline. It records a report, never a formal test attestation. Use distinct run IDs per workflow and test labels per job or case. Duplicate attempts are idempotent, conflicting payloads fail. Latest attempt is per source, run, environment and test. Revision match only compares the observed Git revision. It says nothing about local dirty changes or acceptance.

The matrix groups up to 200 recently observed commits by shared paths within 90 minutes of each anchor. Ambiguity creates a separate group. Existing task-to-requirement file mappings and confirmed links seed path-based candidates. Review the cited source event and paths. Correct links outside the repository.

```sh
project-trace observe link --repo ID --sha FULL_SHA --target idea:7 --choice confirm
project-trace observe link --repo ID --sha FULL_SHA --target requirement:REQ-LIST --choice reject
```

Targets support idea, task and requirement. A later confirm or reject supersedes an earlier decision. A suggest event cannot override a decision. No association counts as implementation, testing or acceptance.

## Optional semantic analysis

```sh
project-trace observe analyze --repo ID --model local-model --port 8080
```

Only this command sends model input. Run it separately on demand or from an independent scheduler. It uses a trusted loopback chat-completions server at /v1/chat/completions with no authentication, no redirects and a 20 second timeout. Check that server's own forwarding and retention policies first. Inputs are up to 12 candidate anchors with counts, SHAs and selected paths. Hidden and common credential paths are filtered heuristically. File names can still contain confidential information. No source text or conversations are sent.

The model must return JSON with title, summary, gaps and evidence containing exact supplied anchor SHAs. Unknown fields and fabricated references fail validation. Output is untrusted inference, never a command or decision. The most recent matching result is reused. Run a fresh scan if HEAD changes. Without the model, the timeline and matrix continue to work.

## Personal OS consumer contract

This release provides the producer only. Keep the existing milestone protocol separate. Bind an observation subscription to the registered observer ID and ref, and enforce the consumer's own project access control.

```sh
project-trace observe snapshot --repo ID --json
project-trace observe events --repo ID --once --since CURSOR --json
project-trace observe snapshot --repo ID --since CURSOR --json
```

1. Store a successful project-trace.observation.v1 envelope and its cursor together. Validate scope.repo_id and scope.ref. The observation contains events, checks, optional sources and trace groups, candidates and decisions. No local root is exported. A null scenario_evidence_ratio means no defined denominator.
2. Poll project-trace.observation-event.v1 using the last **applied** cursor. This is a one-shot hint, even without --once. A changed hint triggers another snapshot using the old applied cursor. An unchanged response omits observation. Never advance using only the hint.
3. Cursors include scope and content. An identical head can have new evidence. A health transition can change the cursor without increasing generation. Serialize refreshes per subscription or compare the previously applied cursor when writing. Reject cross-scope cursors and re-read after explicit rebinding.
4. On failed reads preserve the last snapshot as stale. A successful snapshot can also carry stale health. Do not copy any observed fields into formal approval, verification or acceptance. Use the original milestone snapshot for those decisions.

## Verification and limits

Run npm run check, npm run build, node --test test/observe.test.ts and npm test. The observation suite uses real temporary Git repositories, linked worktrees, native milestone fixtures, a local HTTP dashboard and a mock model server.

Deferred integration checks for this development environment include the separate Personal OS consumer and subscription UI, live Codex and Claude Code sessions, an actual model endpoint, real external CI report forwarding and long-running resource or developer-productivity comparisons. No changes to Personal OS are required to run the observer independently.
