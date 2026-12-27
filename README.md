# Project Trace

For passive observation of an ordinary Git worktree, use [observe](docs/observe.md). Run `project-trace observe add /path/to/repo`, then `project-trace observe daemon`. Use the returned ID with `project-trace observe serve --repo ID` in another terminal. This path needs no scaffold, hooks, milestone or changes to the developer's prompts. The commands below describe the optional formal workflow.

Project Trace connects OpenSpec behavior, LikeC4 architecture, development tasks, Git and executable test evidence in one queryable graph. It runs locally and can run the same verification commands in CI.

```mermaid
flowchart LR
    accTitle: How Project Trace builds a report
    accDescr: OpenSpec, LikeC4, change manifests and reachable commits supply the trace graph. Project Trace combines the graph with local evidence and agent activity to report on the project or a milestone.
    specs["OpenSpec specs and tasks"] --> traceGraph["Trace graph"]
    model["LikeC4 architecture"] --> traceGraph
    manifest["Change manifest<br/>trace.yaml"] --> traceGraph
    git["Reachable Git commits"] --> traceGraph
    traceGraph --> report["Project or<br/>milestone report"]
    records["Test evidence and<br/>agent activity"] --> report
    report --> views["CLI and dashboard"]
    report --> exports["Indexes, matrix and diagrams"]
```

## Start

Requires Git and Node.js 24 or later.

To explore a real dashboard before setting up your repository, run these commands from this checkout.

```sh
npm ci
npm run demo
```

Open the printed local URL. **MVP** shows the library reader's accepted delivery and the test that first failed and then passed. **NEXT** shows the proposed confirmation rule and its failing scenario. The demo runs in a temporary Git repository and removes it when you stop the server.

To track your own Git repository, build and install the CLI or use it from this checkout.

```sh
npm run build
./dist/cli.js init /path/to/project --skill codex
./dist/cli.js -C /path/to/project --help
```

To install the CLI from this checkout, run `npm pack`, then `npm install -g ./project-trace-1.0.0.tgz`. Use the packaged `project-trace` command in the examples below. A Git author identity is required for commits. `init` creates a local repository when necessary and commits generated files by default. It preserves pre-existing file contents and unrelated staged files. Use `--no-commit` to review the scaffold first. `--skill claude` installs the same workflow for Claude Code.

## Change workflow

### Resume a milestone with the Project Trace skill

After `init --skill codex`, ask the agent to `$project-trace continue MVP` or `$project-trace review the pickup change without editing files`. Keep the CLI available to the agent. Codex gets the [workflow skill](skills/project-trace/SKILL.md) under `.agents/skills/project-trace/` and `--skill claude` installs it under `.claude/skills/project-trace/`. Existing files are preserved on reinitialization. Compare and merge the bundled `SKILL.md` when updating a customized installation.

To see the same recommendation directly, run

```sh
project-trace next --milestone MVP
project-trace next --milestone MVP --json
```

`next` reads the current checkout without starting a task, running tests or recording a decision. With a single configured milestone you can omit `--milestone`. The JSON includes the snapshot, goal, active changes, approval and acceptance revisions, a `stage`, its `reason`, suggested `action` and `focus` items. For example, `implement` with `task:TASK-HANDOFF` points to `project-trace inspect task TASK-HANDOFF --depth 2`. Run `next` again after updating the relevant artifacts.

| Stage | What to resolve |
| --- | --- |
| `repair` | Trace errors or unavailable decision history. Read the diagnostics in `focus`. |
| `clarify`, `specify`, `plan` | Missing outcome, scenarios, required task links or executable tests. |
| `approve` | A pending goal decision or a change to approved behavior. Review the committed scope with the requester. |
| `implement`, `link`, `blocked` | An actionable task, a checked task awaiting a linked commit, or dependencies and archived work that need attention. |
| `fix`, `verify`, `prepare` | Failing tests, absent or outdated evidence, or pending worktree changes. |
| `review`, `accepted` | A clean locally verified revision ready for review, or a delivery with only its acceptance record added. Historical acceptance always refers to the recorded revision. |

### Coordinate specialist skills

Ask the agent to `$project-trace clarify pickup eligibility, then use the agreed term to review the design`. The agent loads the chosen methods in its session. Project Trace selects a method, passes context to the next role and checks the submitted trace keys. The CLI never installs or executes a skill name.

To change the defaults, add the desired roles under `skills` in `trace.config.yaml`. Each list replaces the defaults for that role, in priority order. An empty list always selects the built-in method.

```yaml
skills:
  design: [team-design, codebase-design]
  review: []
```

Supply one `--available-skill NAME` per relevant method the host can load, for example `project-trace next --milestone MVP --available-skill team-design --json`. The `specialists` array contains suggestions for this stage. Pass the same availability flags to `skill start ROLE`. With no match, `selection.skill` is null and the installed Project Trace skill provides the method. Roles are optional. A decision stage needs no specialist.

| Role | Default candidates | Required output |
| --- | --- | --- |
| `clarify` | `grill-me` then `grill-with-docs` for a missing goal, reversed for existing goals | A recorded goal and either the initial milestone key or a current scenario with a description |
| `domain` | `domain-modeling` | A glossary term linked to a scoped capability |
| `design` | `codebase-design` | A scoped LikeC4 component or interaction with a stable ID |
| `tdd` | `tdd` | At `implement`, passing evidence for the focused task's tests. At `fix`, passing evidence for the reported failure being addressed |
| `review` | `code-review` | Reviewed artifacts and `--verdict clear` or `--verdict changes-requested` on an unchanged checkout |

Use `skill finish RUN --output kind:ID --summary "result"` after applying the method. Repeat `--output` for multiple artifacts. Failed checks return exit code 1 and `needs-work`. Correct the gaps and retry the same run, or use `skill fail RUN --summary "reason"` to close it. Completed and failed runs are immutable. A completed review may still request changes.

Pass a completed run ID to `skill start ROLE --from RUN`. Project Trace checks milestone, HEAD, working tree and evidence again before passing the summary, verdict, trace keys and source locations to the new run. See the [two-skill library example](examples/library-pickup/README.md#specialist-handoff).

`skill history --milestone MVP --json` reads local records in `.project-trace/skills/`, including failed checks and retries. The `current` flag compares the recorded snapshot with this checkout. Keep summaries free of credentials and private prompts. The agent reports which skill it applied. Project Trace checks trace links and evidence, leaving the quality of the decisions to the reviewer. Runs never confer approval or acceptance. Check project-specific CI requirements before delivery.

### Library pickup, from a reader's request to acceptance

Two readers reserve the same borrowed copy. When it comes back, only the first reader can collect it. If that reader cancels, the second reader should be able to collect it immediately. The reader confirms this rule and tries the delivered revision. The developer or AI agent implements it and runs Project Trace to gather the test evidence.

![Three swimlanes follow a library reader's request. The reader confirms the pickup rule, the developer or AI agent implements it, Project Trace verifies it, and the reader tries canceling the first reservation and collecting the book as the second reader.](docs/diagrams/request-to-acceptance.svg)

[图书馆预约取书 · 跟着泳道图走完 14 步中文实操](examples/library-pickup/README.md)

1. Create an OpenSpec change with the installed `arch-driven` schema. Write its proposal, delta specs, design and architecture impact. Update the LikeC4 model.
2. Add numbered task checkboxes and the trace manifest. Run `project-trace validate` before applying the change.
3. In the active library change, once `TASK-QUEUE` is implemented, run `project-trace task start TASK-HANDOFF --agent codex` and `project-trace verify --test TEST-HANDOFF`. Read the failure, change the pickup rule and rerun verification.
4. Check off completed work, stage the intended paths and run `project-trace commit -m "feat: pass pickup to the next reader" --task TASK-HANDOFF`. The commit includes its `Change`, `Task` and derived `Requirement` trailers. A regular Git commit with those trailers is also indexed.
5. Run `project-trace verify --milestone MVP`, `project-trace coverage --milestone MVP --check` and `project-trace status --milestone MVP`. After OpenSpec sync and archive, run verification again on the resulting checkout.

If you use Matt Pocock's local tickets, link the Markdown paths from `tasks[].tickets` in the change manifest. OpenSpec retains the task checklist and its completion state. The CLI executes verification and records evidence. The agent diagnoses and repairs defects.

### Confirm a goal and accept a delivery

Give the milestone a user-facing goal in `trace.config.yaml`. Keep observable behavior and stable scenario IDs in OpenSpec. Put the motivation, what will change, and deferred requests in the proposal. Existing milestones with a single title string still work.

```yaml
milestones:
  MVP:
    title: Library pickup
    goal: The next reader can collect the returned book as soon as the first reader cancels.
    out_of_scope:
      - Multiple copies and notifications
```

1. Commit the proposal, linked specifications and goal. Review the scenarios with the requester, then run `project-trace milestone approve MVP --by "Reviewer name"` after they confirm. Commit the addition to `trace.config.yaml` so future checkouts can see the decision.
2. Use `project-trace milestone show MVP` or the dashboard to orient a new Agent. The report compares the current behavior against the recorded delivery or goal confirmation. Review and record another approval when the proposed behavior changes. Implementation refactors can keep the existing approval.
3. After implementing, committing and verifying the delivery, ask the requester to try that revision. On acceptance, run `project-trace milestone accept MVP --by "Reviewer name"` and commit the recorded decision. The record points to the revision that was tried and the tests that passed there. Teams can review these edits in their usual pull-request workflow.

The verification states describe the current checkout. The accepted revision and its criteria remain available on the overview while the worktree, test status or next milestone changes. Set `based_on: MVP` on a successor milestone to compare its affected requirements with MVP's recorded revision before the successor has its own decision.

## Data sources

| Data | Authoritative file or source |
| --- | --- |
| Requirements and scenarios | OpenSpec main and delta `spec.md` |
| Components and interactions | LikeC4 DSL under `docs/architecture` by default |
| Domain terms and decisions | `GLOSSARY.md` and `docs/adr/` |
| Task title and completion | OpenSpec `tasks.md` |
| Milestone goals, scope and recorded decisions | `trace.config.yaml` |
| Cross-tool links and test commands | Each change's `trace.yaml` |
| Submitted code | Git history reachable from HEAD |
| Agent activity and verification | Local records under `.project-trace/` |
| Specialist selections, submissions and handoffs | Local records under `.project-trace/skills/` |

Add standalone `<!-- id: REQ-001 -->` and `<!-- id: SCN-001 -->` comments immediately after the corresponding headings. Use globally unique task and test IDs. Keep IDs stable when titles change. Active and canonical requirements and scenarios need valid ID comments to pass validation and CI. A pure OpenSpec rename uses the standard FROM/TO pair and retains the original requirement ID, scenarios and test links. A task line looks like `- [ ] 1.1 TASK-001 Implement and verify the first slice`. LikeC4 elements use their fully qualified element names by default and can override them with `metadata { traceId 'CMP-001' }`. Give relationships their own `traceId` metadata. Glossary headings can use `<!-- id: DOM-001 -->`, and ADR filenames can start with a number or `ADR-001`.

The [trace template](scaffold/openspec/schemas/arch-driven/templates/trace.yaml) shows the manifest format. Use `project-trace schema trace` for the machine-readable structural schema and `validate` for semantic checks.

## Read the project

For read-only integrations, use [milestone snapshots](docs/snapshot.md) to read the graph, decisions, workflow and skills together with a conditional cursor. [Milestone events](docs/events.md) notify a consumer when the selected snapshot changes. Run the [read-only consumer check](docs/consumer-check.md) to compare the integration with native reports.

```sh
project-trace status --milestone MVP
project-trace milestone show MVP
project-trace inspect relation cli_to_pickup --depth 2
project-trace coverage --milestone MVP
project-trace diagram --milestone MVP --view progress > progress.mmd
project-trace sync
project-trace matrix --milestone MVP
project-trace likec4
project-trace serve
```

The dashboard opens on **Overview**. Choose a milestone to read its goal, confirmation and acceptance, completed and pending work, active proposals and their scenarios. Open a scenario or test to inspect the evidence. A test shows recent runs and the output captured from local failures. Share a milestone link within a running local dashboard using `?milestone=MVP`.

The **Architecture** view shows the target structure and computed progress for the current scope. Select a component or labeled arrow to inspect its requirements, tasks, commits and test evidence. **Agents** shows recorded sessions, task assignments and the command to resume a session.

`sync` writes a rebuildable JSON and SQLite index, a traceability matrix in CSV, and Mermaid diagrams for architecture, progress and dependencies. The SQLite index has `entities`, `links`, `coverage` and `metadata` tables. The `matrix` command exports one row per requirement scenario as CSV or JSON. Reports read the current checkout and support `--json`.

`likec4` prints the generated native workspace path. Open it with the LikeC4 extension or run `likec4 start "$(project-trace likec4)"` from a terminal. The workspace contains the target view, a milestone view per configured milestone, and progress views with element and interaction states. The last successful generation is listed in `.project-trace/likec4/current.json`. The original workspace remains the source of architecture definitions. Generations are reused while the model, its inputs and the rendered progress stay the same. A subsequent generation or refresh expires unused workspaces after 24 hours. With `architecture: .`, Project Trace stores the native workspace in the worktree’s private Git directory, copies the model documents, and links supporting resources back to the checkout. When switching to the repository root, a successful generation retires earlier cached workspaces inside the source tree. The current workspace path is always available through `project-trace likec4`. Keep LikeC4 project imports and description assets within the configured architecture directory so the workspace can be copied with its dependencies.

A checked task with a reachable commit is implemented once its dependencies are implemented. A verified task also needs passing evidence for each explicitly expected scenario or implemented interaction. A relationship needs its own integration or end-to-end evidence. Relevant failures and dependency blockers are shown separately. Set a positive integer `weight` for a task to change its share of milestone progress. `optional: true` excludes a task from required progress and architecture completion. Explicit dependencies on an optional task still apply.

### How a test gets its status

```mermaid
flowchart TD
    accTitle: How Project Trace selects test evidence
    accDescr: A test with no recorded runs is missing. If runs exist but none match the current commit and working files, evidence is stale. Otherwise the latest matching run supplies the result.
    runs{{"Any runs for this test?"}}
    runs -->|No| missing["missing"]
    runs -->|Yes| match{{"Does a run match HEAD and<br/>the working-tree fingerprint?"}}
    match -->|No| stale["stale"]
    match -->|Yes| result["Use the latest matching run<br/>passed, failed or invalid"]
```

Evidence includes Git HEAD and a fingerprint of tracked and unignored working files. A new commit makes a passing run on its parent stale even when the file contents are identical. Run `verify` again on the new commit to record current evidence. If HEAD or the fingerprint changes during a test, the run records an `invalid` result. Test commands are executable project configuration. They run when `verify` or `ci run` is invoked. Run verification in the checkout and environment you want to attest, with tool dependencies installed.

## Event integrations

```sh
project-trace hook install git
project-trace hook install codex
project-trace hook install claude
project-trace watch
```

Git hooks validate staged files, compare canonical spec changes against OpenSpec deltas, and check trace trailers. Commits that modify a path listed in `tasks[].files`, or use a conventional `feat:` or `fix:` subject, require a valid `Task:` trailer for a task that was active at that revision. Paths outside the declared task plan produce a warning so plans can evolve with implementation. Successful commits, branch checkouts and merges rebuild the index and native views. If an existing hook occupies the same path, add the corresponding `project-trace hook git <event> "$@"` call to it. Run the installation in each clone that should run the integration.

Agent hook installation registers project-local hooks in `.codex/hooks.json` or `.claude/settings.json`. Ensure `project-trace` is available on the client PATH, or use `--executable /path/to/project-trace`. Codex requires reviewing newly registered commands in `/hooks`. Claude Code applies its project trust settings. Mention one known task ID in a prompt, or use a line such as `Project-Trace-Task: TASK-001` when discussing several tasks. The hook assigns the session and records when it starts, works, stops and ends. Existing manual `task start` and `task stop` commands remain available for other agents. The stored records contain session IDs, timestamps, event names and task IDs. [Codex hook docs](https://learn.chatgpt.com/docs/hooks) · [Claude Code hook docs](https://code.claude.com/docs/en/hooks)

`watch` periodically rebuilds derived outputs when OpenSpec, LikeC4, agent activity or verification changes. It can also pull completed GitHub Actions results for the checked-out commit.

## CI

```sh
# In the CI runner after checking out the commit with Git history and installing project dependencies
project-trace validate
project-trace validate --base BASE_REV
project-trace ci run --milestone MVP
project-trace ci gate --milestone MVP --require-ci

# In a separate clone
project-trace ci import /path/to/evidence.json
project-trace ci pull 123456789 --repo owner/repository
project-trace watch --github owner/repository --workflow project-trace.yml
```

`ci run` verifies a clean committed checkout and writes `.project-trace/ci/evidence.json`, including failed test results and the run identity. Publish that file as an artifact named `project-trace-evidence`. `ci pull` uses the authenticated GitHub CLI and checks the run's URL, commit and attempt against the artifact. `ci import` accepts the same manifest from a trusted CI source. Results transfer across clones of the same revision and fingerprint. Historical results stay visible as stale. Both `ci run` and `ci gate` check task trailers on the checked-out commit. Pass `--base REV` to check all non-merge commits in `REV..HEAD`. The composite action supplies the push or pull-request base when available. The CI gate checks the milestone's requirements, scenarios and tracked interactions with independently linked evidence.

For canonical specification changes, CI checks matching OpenSpec deltas across the submitted range. New or revised behavior needs an updated acceptance scenario linked to a test. Use `acceptance_rationale` in the change manifest when existing scenarios already cover a clarification or when retiring a scenario. A milestone with a recorded approval also checks its current goal, scope and behavior against that decision in the gate. Run `validate --base BASE_REV` to get the specification check locally before running tests.

Use the [GitHub Actions composite action](integrations/github-actions/action.yml) after a full-history checkout and Node 24 setup. When checking pull requests, check out the PR head revision if you intend to pull its evidence against that revision. The action publishes failure evidence using the same artifact contract. [GitHub Actions artifacts](https://docs.github.com/en/actions/tutorials/store-and-share-data)

## Examples

- **Main walkthrough** — Reproduce a failing pickup test, implement the handoff, archive the change and collect the book as the second reader. [Library pickup, 14 steps in Chinese](examples/library-pickup/README.md)
- **Quick start** — Run a small task list, add a prerequisite and see how the `ready` result changes. Its `tasklist-demo` branch also preserves the standalone Git history. [Tasklist](examples/tasklist/README.md)
