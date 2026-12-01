# Tasklist

A quick start using a local task list. A task becomes ready when all of its prerequisites are complete. Run these commands from `examples/tasklist` with Node.js 24 or later.

```sh
task_file="$(mktemp -d)/tasks.json"
node src/tasklist.mjs --file "$task_file" add "Choose a date"
node src/tasklist.mjs --file "$task_file" add "Book a room" --after 1
node src/tasklist.mjs --file "$task_file" ready
node src/tasklist.mjs --file "$task_file" done 1
node src/tasklist.mjs --file "$task_file" ready
node --test test/*.test.mjs
```

The first `ready` lists “Choose a date”. After `done 1`, it lists “Book a room”. For the full requirements-to-acceptance walkthrough, see [Library pickup](../library-pickup/README.md). The [Tasklist development walkthrough](ready-walkthrough.zh-CN.md) covers the history of this particular command.

The [main spec](openspec/specs/tasklist/spec.md) contains both requirements. The [archived change](openspec/changes/archive/2026-11-30-add-tasklist/trace.yaml) links them to the LikeC4 model, task checklist and two subprocess tests. The target architecture includes CSV export. The MVP contains the CLI, JSON storage and dependency planner.

The `ready` command connects a user-visible rule to the CLI’s call to the planner. The same integration test covers both.

```mermaid
flowchart TB
    accTitle: How Tasklist traces the ready command
    accDescr: The readiness task depends on persistence and implements the CLI-to-planner relation. The planner test verifies that relation and the two-prerequisite scenario.
    task["TASK-READY<br/>Implement ready"] -->|depends on| base["TASK-ADD<br/>Persist tasks"]
    task -->|implements| relation["cli_to_planner<br/>CLI calls the planner"]
    test["TEST-READY<br/>test/planner.test.mjs"] -->|verifies| relation
    test -->|verifies| scenario["SCN-READY<br/>Wait for two prerequisites"]
    scenario -->|scenario of| requirement["REQ-READY<br/>Readiness follows dependencies"]
```

The `tasklist-demo` Git branch contains the standalone history, including the two task commits and OpenSpec archive. To run Project Trace against that history from the Project Trace repository, create a separate checkout and use the built CLI.

```sh
git worktree add ../TasklistDemo tasklist-demo
./dist/cli.js -C ../TasklistDemo validate --strict
./dist/cli.js -C ../TasklistDemo verify --milestone MVP
./dist/cli.js -C ../TasklistDemo coverage --milestone MVP --check
./dist/cli.js -C ../TasklistDemo inspect relation cli_to_planner --depth 2
./dist/cli.js -C ../TasklistDemo serve
```

During development, the second slice was blocked until the first task had a checked box and a reachable Git commit. Each test failed against the incomplete CLI, passed after implementation, and passed again after its task commit and OpenSpec archive.

The standalone branch also contains the `NEXT` milestone and its `blocked` command. It preserves the failing CI test, implementation commit and OpenSpec archive for that slice. Run the full branch example with the two CI gates below.

```sh
./dist/cli.js -C ../TasklistDemo ci run --provider demo-ci --run tasklist-validation
./dist/cli.js -C ../TasklistDemo ci gate --milestone MVP --require-ci
./dist/cli.js -C ../TasklistDemo ci gate --milestone NEXT --require-ci
./dist/cli.js -C ../TasklistDemo likec4
```
