---
name: project-trace
description: Start or resume a Project Trace milestone, plan a change, guide implementation or review a delivery in a Git repository with trace.config.yaml. Use for Project Trace setup and for tracing OpenSpec behavior through LikeC4, tasks, commits and test evidence.
---

# Project Trace

Keep the requester’s goal, scope, dependencies, acceptance criteria and evidence consistent across sessions. Use specialist skills for their methods when helpful. Project Trace owns the handoff and checks the resulting artifacts.

## Enter the workflow

- Use the project's Project Trace executable or the installed `project-trace`. In the Project Trace source checkout use `node src/cli.ts` with Node 24+ and dependencies installed. Commands below omit the executable. Check `--help` for supported commands.
- If setup was requested, use `init --no-commit` at the intended root. It can create a Git repository. Plain `init` also commits the scaffold. For an existing tracked project read `trace.config.yaml` and use the requested milestone or infer it from the named task or change. Resolve genuine ambiguity with the requester.
- For “continue”, run `next --milestone ID --json` and `milestone show ID --json`. Read the goal, exclusions, active proposals, changes since approval, and the reason and focus of the recommendation. Follow the current request first. A question, planning request or review ends with that deliverable. A new behavior request starts with the affected scenarios even if the previous delivery was accepted.
- Use `status --milestone ID --json` for task owners and blockers. For a focused key such as `task:TASK-7`, run `inspect task TASK-7 --depth 2`. In older installations without `next`, use these reports and the checks below.

## Choose a method for the current step

Consult the host's available skills. If a relevant specialist is available, load its instructions for this step and apply them in this session. Honor an explicitly requested method. Pick only what the work needs. If unavailable, use the built-in method in the same row. No installation or subagent is required.

| When | Optional specialist | Built-in method | Result to check |
| --- | --- | --- | --- |
| Goal, exclusions or edge cases are unclear | `grill-with-docs` for existing specs or `grill-me` for a new idea | Check existing decisions, ask about the highest-impact ambiguity, then test understanding with a concrete example and counterexample. | The goal describes a user outcome. The proposal explains why and what changes. Each disputed rule has an observable acceptance scenario or an explicit deferral. |
| Terms, actors or state transitions conflict | `domain-modeling` | Trace one example through actors, events and invariants. Reconcile terms with the requester. | Reuse agreed glossary terms and IDs in the affected scenarios. Link relevant domains in the manifest. |
| A change affects component boundaries or interactions | `codebase-design` | Follow a scenario through existing components, compare the smallest viable designs and identify the owner of each rule. | Record the chosen design and trade-offs. Update affected LikeC4 elements and relations, link existing ADRs or document significant decisions. |
| Implementing a slice or repairing a failure | `tdd` | Exercise one observable behavior through the public interface, confirm the expected failure, make the smallest fix and rerun. | A linked test exercises the scenario. Each affected interaction has integration or end-to-end evidence. |
| Reviewing a change or delivery | `code-review` | Compare the diff against agreed scenarios, check regressions, scope drift and missing failure cases. | Report concrete findings with locations, affected IDs and verification gaps. Surface unresolved risks before requesting acceptance. |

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
