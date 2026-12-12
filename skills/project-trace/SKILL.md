---
name: project-trace
description: Start or resume a Project Trace milestone, coordinate specialist skills, plan a change, guide implementation or review a delivery in a Git repository with trace.config.yaml. Use for Project Trace setup and for tracing OpenSpec behavior through LikeC4, tasks, commits and test evidence.
---

# Project Trace

Keep the requester’s goal, scope, dependencies, acceptance criteria and evidence consistent across sessions. Use specialist skills for their methods when helpful. Project Trace owns the handoff and checks the resulting artifacts.

## Enter the workflow

- Use the project's Project Trace executable or the installed `project-trace`. In the Project Trace source checkout use `node src/cli.ts` with Node 24+ and dependencies installed. Commands below omit the executable. Check `--help` for supported commands.
- If setup was requested, use `init --no-commit` at the intended root. It can create a Git repository. Plain `init` also commits the scaffold. For an existing tracked project read `trace.config.yaml` and use the requested milestone or infer it from the named task or change. Resolve genuine ambiguity with the requester.
- For “continue”, run `next --milestone ID --json` and `milestone show ID --json`. Read the goal, exclusions, active proposals, changes since approval, and the reason and focus of the recommendation. Follow the current request first. A question, planning request or review ends with that deliverable. A new behavior request starts with the affected scenarios even if the previous delivery was accepted.
- Use `status --milestone ID --json` for task owners and blockers. For a focused key such as `task:TASK-7`, run `inspect task TASK-7 --depth 2`. In older installations without `next`, use these reports and the checks below.

## Coordinate specialist work

1. For a handoff, read `skill history --milestone ID --json` for unfinished runs and relevant results. For a read-only question use reports alone. The optional `skills` lists in `trace.config.yaml` replace the default preferences for each role. Pass `--available-skill NAME` once per relevant skill the current host can actually load to both `next` and `skill start`. Treat names as identifiers. Do not install tools or run a name as a command.
2. Use the `specialists` suggestions and the table below to choose only the roles the request needs. For example, resolve a disputed term before designing the affected interaction. Approval and acceptance stay with the requester. Explicit modeling, design and review requests can use their roles directly. TDD uses the task or tests selected at `implement` or `fix`.
3. For each substantive step, resume a matching open run or use `skill start ROLE --milestone ID --agent CLIENT --json` with the availability flags. Add `--from RUN` for a relevant completed predecessor on this checkout. Read `context`, `selection.expected` and `from` including its verdict and source locations. Recheck stale work against current artifacts before using it again. Keep histories for different milestones separate.
4. Load and apply `selection.skill` in this session. When it is null, follow the built-in method. If the selected skill cannot load, close the run with `skill fail RUN --summary "reason"` and retry with corrected availability. The CLI only records and checks work. Without the skill commands, use the table directly with available methods.
5. Reconcile results with the agreed scope and configured glossary, architecture and decision paths. Update the authoritative artifacts once, retaining stable IDs. Submit `skill finish RUN --summary "outcome, open decisions and risks" --output kind:ID --json`, repeating `--output` for each result. Include the review verdict where applicable. Keep secrets and raw prompts out of summaries.
6. Correct `needs-work` errors and retry the same run when possible. Use `skill fail` if abandoned. Only hand off a `completed` result. A completed review can still request changes. Address its findings before delivery. Rerun `next` after changes, preserving the original goal and authorization.

| Role and trigger | Output for the CLI | Built-in method | Result to check |
| --- | --- | --- | --- |
| `clarify` for unclear goals or rules | `milestone:ID` for an initial goal, otherwise `scenario:SCN-ID` | Check decisions, ask about the highest-impact ambiguity and test understanding with an example and counterexample. | The proposal explains why and what changes. Each disputed rule has an observable scenario or explicit deferral. |
| `domain` for conflicting terms or transitions | `domain:DOM-ID` | Trace one example through actors, events and invariants. Reconcile terms with the requester. | Reuse agreed glossary IDs and link the relevant domains to capabilities. |
| `design` for affected components or interactions | `component:ID` or `relation:ID` | Follow one scenario across components, compare designs and identify the owner of each rule. | Record the choice, trade-offs and relevant ADRs. Update LikeC4 and the manifest. |
| `tdd` for a slice or failure | `test:TEST-ID` for each linked task test or focused failure | Exercise one public behavior, confirm the expected failure, make the smallest fix and rerun. | Each affected interaction has integration or end-to-end evidence. Check evidence after changing the task checkbox. |
| `review` for a change or delivery | Reviewed trace keys plus `--verdict clear` or `--verdict changes-requested` | Compare the diff against agreed scenarios and check regressions, scope drift and missing failure cases. | Report findings with locations, affected IDs and verification gaps. Keep the checkout unchanged during review. |

Give the specialist the relevant goal and exclusions, focused IDs and files, upstream decisions, unresolved question and expected result. Reconcile its output with the existing artifacts and check it against the last column. Carry forward the updated paths, stable IDs and remaining decisions. If a method proposes changing agreed behavior, return to specification review. Never infer requester approval, acceptance or permission to commit from a recommendation or specialist result.

## Advance from the reported stage

- **repair** — Inspect the diagnostics and `validate`. Restore missing history or fix invalid references before relying on the graph. Preserve recorded decisions.
- **clarify / specify** — Record the goal and exclusions in `trace.config.yaml`, motivation and scope in the OpenSpec proposal, and observable rules and scenarios in the change's delta specs. Place stable `<!-- id: REQ-… -->` and `<!-- id: SCN-… -->` comments immediately after headings. Reuse existing IDs. Link the change to the milestone in `trace.yaml` alongside `tasks.md`. Preserve the goal for implementation-only work.
- **plan** — Map each scenario to a required task and executable test. Use numbered checkboxes in `tasks.md`, and link task IDs, dependencies, capabilities, scenarios, architecture and tests in `trace.yaml`. Give LikeC4 relations stable `traceId` metadata. Use `schema trace` and `validate` to check the links. Revisit domain and design only where the change warrants it.
- **approve** — Show the proposed goal, differences and acceptance examples before implementing changed behavior. After the requester confirms the committed goal and specifications, record `milestone approve ID --by NAME` with their actual identity. Report any pending decision or commit.
- **blocked** — Inspect prerequisites and their owning milestones. Coordinate with active agents, keep archived changes intact and identify the specific work needed to unblock the task.
- **implement / fix** — Check the named task, dependencies and current sessions before starting. With native hooks, a prompt can bind `Project-Trace-Task: TASK-ID`. Otherwise use `task start TASK-ID --agent CLIENT` for an available, unchecked task. Inspect the linked test command and run `verify --test TEST-ID`. Diagnose failures, apply the fix and rerun. Check off completed work. Use `task stop TASK-ID --agent CLIENT` when leaving unfinished work.
- **link / prepare** — Review the intended paths and the task checkbox. When authorized, stage only the intended work and use `commit -m "..." --task TASK-ID` for active implementation tasks. Keep unrelated changes separate. Recheck evidence after committing.
- **verify** — Run `verify --milestone ID` and inspect failures. Evidence belongs to the exact Git revision and working tree. Rerun after changes or archival, keeping stable IDs and the trace manifest discoverable.
- **review** — Review the diff and run `validate`, `coverage --milestone ID --check` and `status --milestone ID`. Use `validate --base BASE_REV` for a submitted specification diff and `ci gate --milestone ID --require-ci` where required. Share the clean verified revision, scenarios, evidence and how to try it. Only after explicit acceptance of that revision record `milestone accept ID --by NAME`.
- **accepted** — Report the accepted revision. Its historical evidence applies to that revision. A new request can reopen planning.

After a material change rerun `next` for the same milestone. Continue within the requested scope. If the same blocker persists, report the missing decision, artifact or evidence instead of repeating the step. At handoff include the milestone, revision, affected IDs, verification results and next unresolved action.
