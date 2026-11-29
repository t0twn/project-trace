# Project Trace

Project Trace connects OpenSpec behavior, LikeC4 architecture, development tasks, Git and executable test evidence in one queryable graph. It runs locally and can run the same verification commands in CI.

## Start

Requires Git and Node.js 24 or later.

```sh
npm ci
npm run build
./dist/cli.js init /path/to/project --skill codex
./dist/cli.js -C /path/to/project --help
```

To install the CLI from this checkout, run `npm pack`, then `npm install -g ./project-trace-0.1.0.tgz`. Use the packaged `project-trace` command in the examples below. A Git author identity is required for commits. `init` creates a local repository when necessary and commits generated files by default. It preserves pre-existing file contents and unrelated staged files. Use `--no-commit` to review the scaffold first. `--skill claude` installs the same workflow for Claude Code.

## Change workflow

1. Create an OpenSpec change with the installed `arch-driven` schema. Write its proposal, delta specs, design and architecture impact. Update the LikeC4 model.
2. Add numbered task checkboxes and the trace manifest. Run `project-trace validate` before applying the change.
3. Start an eligible slice with `project-trace task start TASK-001 --agent codex`. Run a focused command with `project-trace verify --test TEST-001`. Read the failure, change the implementation, and rerun verification.
4. Check off completed work, stage the intended paths and run `project-trace commit -m "feat: deliver the slice" --task TASK-001`. The commit includes its `Change`, `Task` and derived `Requirement` trailers. A regular Git commit with those trailers is also indexed.
5. Run `project-trace verify --milestone MVP`, `project-trace coverage --milestone MVP --check` and `project-trace status --milestone MVP`. After OpenSpec sync and archive, run verification again on the resulting checkout.

The shipped workflow skill can be used for requirements, glossary and ADR handoff, vertical task slices, and test-driven implementation. It records agent start/stop events through the CLI. The CLI executes verification and records evidence. The agent diagnoses and repairs defects.

## Data sources

| Data | Authoritative file or source |
| --- | --- |
| Requirements and scenarios | OpenSpec main and delta `spec.md` |
| Components and interactions | LikeC4 DSL under `docs/architecture` by default |
| Domain terms and decisions | `GLOSSARY.md` and `docs/adr/` |
| Task title and completion | OpenSpec `tasks.md` |
| Milestones | `trace.config.yaml` |
| Cross-tool links and test commands | Each change's `trace.yaml` |
| Submitted code | Git history reachable from HEAD |
| Agent activity and verification | Local records under `.project-trace/` |

Add standalone `<!-- id: REQ-001 -->` and `<!-- id: SCN-001 -->` comments immediately after the corresponding headings. Use globally unique task and test IDs. Keep IDs stable when titles change. A task line looks like `- [ ] 1.1 TASK-001 Implement and verify the first slice`. LikeC4 elements use their fully qualified element names by default and can override them with `metadata { traceId 'CMP-001' }`. Give relationships their own `traceId` metadata. Glossary headings can use `<!-- id: DOM-001 -->`, and ADR filenames can start with a number or `ADR-001`.

The [trace template](scaffold/openspec/schemas/arch-driven/templates/trace.yaml) shows the manifest format. Use `project-trace schema trace` for the machine-readable structural schema and `validate` for semantic checks.

## Read the project

```sh
project-trace status --milestone MVP
project-trace inspect component storage --depth 2
project-trace coverage --milestone MVP
project-trace diagram --milestone MVP --view progress > progress.mmd
project-trace sync
project-trace serve
```

The dashboard listens on localhost and lets you select a milestone, component, interaction, task or scenario and follow its links. `sync` writes a rebuildable JSON index and Mermaid diagrams. Reports read the current checkout and support `--json`.

A checked task with a reachable commit is implemented once its dependencies are implemented. A verified task also needs passing evidence for each explicitly expected scenario or implemented interaction. A relationship needs its own integration or end-to-end evidence. Relevant failures and dependency blockers are shown separately. Evidence includes Git HEAD and a fingerprint of tracked and unignored working files. A change to either makes prior evidence stale. Tests that change the fingerprint during execution produce invalid evidence. Run verification in the checkout and environment you want to attest, with tool dependencies installed. Test commands are executable project configuration and run only when `verify` is invoked.

A CI job can run `validate`, `verify` and `coverage --check` using a checkout with Git history, then retain the evidence directory as a job artifact. The dashboard and index can be rebuilt independently of CI.

## Example

[Tasklist](examples/tasklist/README.md) contains the finished specs, LikeC4 model, linked task slices and runnable tests. The `tasklist-demo` branch preserves its standalone Git history, including the task trailers and archive commit.
