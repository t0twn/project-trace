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

To install the CLI from this checkout, run `npm pack`, then `npm install -g ./project-trace-1.0.0.tgz`. Use the packaged `project-trace` command in the examples below. A Git author identity is required for commits. `init` creates a local repository when necessary and commits generated files by default. It preserves pre-existing file contents and unrelated staged files. Use `--no-commit` to review the scaffold first. `--skill claude` installs the same workflow for Claude Code.

## Change workflow

1. Create an OpenSpec change with the installed `arch-driven` schema. Write its proposal, delta specs, design and architecture impact. Update the LikeC4 model.
2. Add numbered task checkboxes and the trace manifest. Run `project-trace validate` before applying the change.
3. Start an eligible slice with `project-trace task start TASK-001 --agent codex`. Run a focused command with `project-trace verify --test TEST-001`. Read the failure, change the implementation, and rerun verification.
4. Check off completed work, stage the intended paths and run `project-trace commit -m "feat: deliver the slice" --task TASK-001`. The commit includes its `Change`, `Task` and derived `Requirement` trailers. A regular Git commit with those trailers is also indexed.
5. Run `project-trace verify --milestone MVP`, `project-trace coverage --milestone MVP --check` and `project-trace status --milestone MVP`. After OpenSpec sync and archive, run verification again on the resulting checkout.

The shipped workflow skill can be used for requirements, glossary and ADR handoff, vertical task slices, and test-driven implementation. If you use Matt Pocock's local tickets, link the Markdown paths from `tasks[].tickets` in the change manifest. OpenSpec retains the task checklist and its completion state. The CLI executes verification and records evidence. The agent diagnoses and repairs defects.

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

Add standalone `<!-- id: REQ-001 -->` and `<!-- id: SCN-001 -->` comments immediately after the corresponding headings. Use globally unique task and test IDs. Keep IDs stable when titles change. Active and canonical requirements and scenarios need valid ID comments to pass validation and CI. A pure OpenSpec rename uses the standard FROM/TO pair and retains the original requirement ID, scenarios and test links. A task line looks like `- [ ] 1.1 TASK-001 Implement and verify the first slice`. LikeC4 elements use their fully qualified element names by default and can override them with `metadata { traceId 'CMP-001' }`. Give relationships their own `traceId` metadata. Glossary headings can use `<!-- id: DOM-001 -->`, and ADR filenames can start with a number or `ADR-001`.

The [trace template](scaffold/openspec/schemas/arch-driven/templates/trace.yaml) shows the manifest format. Use `project-trace schema trace` for the machine-readable structural schema and `validate` for semantic checks.

## Read the project

```sh
project-trace status --milestone MVP
project-trace inspect component storage --depth 2
project-trace coverage --milestone MVP
project-trace diagram --milestone MVP --view progress > progress.mmd
project-trace sync
project-trace matrix --milestone MVP
project-trace likec4
project-trace serve
```

The dashboard listens on localhost and updates from the current checkout. Select **Entire project** for the target architecture or choose a milestone to see its components, interactions and progress. **Structure** shows milestone membership and **Progress** shows the computed state of each component and interaction. Select a component or a labeled arrow to inspect its requirements, tasks, commits and test evidence. Its Agents view shows recorded sessions, task assignments and the command to resume a session.

`sync` writes a rebuildable JSON and SQLite index, a traceability matrix in CSV, and Mermaid diagrams for architecture, progress and dependencies. The SQLite index has `entities`, `links`, `coverage` and `metadata` tables. The `matrix` command exports one row per requirement scenario as CSV or JSON. Reports read the current checkout and support `--json`.

`likec4` prints the generated native workspace path. Open it with the LikeC4 extension or run `likec4 start "$(project-trace likec4)"` from a terminal. The workspace contains the target view, a milestone view per configured milestone, and progress views with element and interaction states. The last successful generation is listed in `.project-trace/likec4/current.json`. The original workspace remains the source of architecture definitions. Generations are reused while the model, its inputs and the rendered progress stay the same. A subsequent generation or refresh expires unused workspaces after 24 hours. With `architecture: .`, Project Trace stores the native workspace in the worktree’s private Git directory, copies the model documents, and links supporting resources back to the checkout. When switching to the repository root, a successful generation retires earlier cached workspaces inside the source tree. The current workspace path is always available through `project-trace likec4`. Keep LikeC4 project imports and description assets within the configured architecture directory so the workspace can be copied with its dependencies.

A checked task with a reachable commit is implemented once its dependencies are implemented. A verified task also needs passing evidence for each explicitly expected scenario or implemented interaction. A relationship needs its own integration or end-to-end evidence. Relevant failures and dependency blockers are shown separately. Evidence includes Git HEAD and a fingerprint of tracked and unignored working files. A change to either makes prior evidence stale. Tests that change the fingerprint during execution produce invalid evidence. Run verification in the checkout and environment you want to attest, with tool dependencies installed. Test commands are executable project configuration. They run when `verify` or `ci run` is invoked. Set a positive integer `weight` for a task to change its share of milestone progress. `optional: true` excludes a task from required progress and architecture completion. Explicit dependencies on an optional task still apply.

## Event integrations

```sh
project-trace hook install git
project-trace hook install codex
project-trace hook install claude
project-trace watch
```

Git hooks validate the staged files and check any trace trailers supplied in the commit message. Commits that modify a path listed in `tasks[].files`, or use a conventional `feat:` or `fix:` subject, require a valid `Task:` trailer. Housekeeping commits can omit trailers. A functional commit made with hooks disabled remains inspectable by SHA and CI reports its missing task association. Successful commits, branch checkouts and merges rebuild the index and native views. If an existing hook occupies the same path, add the corresponding `project-trace hook git <event> "$@"` call to it. The installer preserves existing hooks. Run these installation commands in each clone that should run the integration.

Agent hook installation registers project-local hooks in `.codex/hooks.json` or `.claude/settings.json`. Ensure `project-trace` is available on the client PATH, or use `--executable /path/to/project-trace`. Codex requires reviewing newly registered commands in `/hooks`. Claude Code applies its project trust settings. Mention one known task ID in a prompt, or use a line such as `Project-Trace-Task: TASK-001` when discussing several tasks. The hook assigns the session and records when it starts, works, stops and ends. Existing manual `task start` and `task stop` commands remain available for other agents. The stored records contain session IDs, timestamps, event names and task IDs. [Codex hook docs](https://learn.chatgpt.com/docs/hooks) · [Claude Code hook docs](https://code.claude.com/docs/en/hooks)

`watch` periodically rebuilds derived outputs when OpenSpec, LikeC4, agent activity or verification changes. It can also pull completed GitHub Actions results for the checked-out commit.

## CI

```sh
# In the CI runner after checking out the commit with Git history and installing project dependencies
project-trace validate
project-trace ci run --milestone MVP
project-trace ci gate --milestone MVP --require-ci

# In a separate clone
project-trace ci import /path/to/evidence.json
project-trace ci pull 123456789 --repo owner/repository
project-trace watch --github owner/repository --workflow project-trace.yml
```

`ci run` verifies a clean committed checkout and writes `.project-trace/ci/evidence.json`, including failed test results and the run identity. Publish that file as an artifact named `project-trace-evidence`. `ci pull` uses the authenticated GitHub CLI and checks the run's URL, commit and attempt against the artifact. `ci import` accepts the same manifest from a trusted CI source. Results transfer across clones of the same revision and fingerprint. Historical results stay visible as stale. Both `ci run` and `ci gate` check task trailers on the checked-out commit. Pass `--base REV` to check all non-merge commits in `REV..HEAD`. The composite action supplies the push or pull-request base when available. The CI gate checks the milestone's requirements, scenarios and tracked interactions with independently linked evidence.

Use the [GitHub Actions composite action](integrations/github-actions/action.yml) after a full-history checkout and Node 24 setup. When checking pull requests, check out the PR head revision if you intend to pull its evidence against that revision. The action publishes failure evidence using the same artifact contract. [GitHub Actions artifacts](https://docs.github.com/en/actions/tutorials/store-and-share-data)

## Example

[Tasklist](examples/tasklist/README.md) contains the finished specs, LikeC4 model, linked task slices and runnable tests. The `tasklist-demo` branch preserves its standalone Git history, including the task trailers and archive commit.
