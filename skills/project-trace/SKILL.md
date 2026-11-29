---
name: project-trace
description: Plan, implement, or verify a change in a Git project using Project Trace. Use when the project has trace.config.yaml, when setting up Project Trace, or when the user asks to connect OpenSpec behavior, LikeC4 architecture, tasks, commits, and test evidence.
---

Use the repository's Project Trace executable or the installed `project-trace` command. Run with `--help` to discover commands. Initialize a new project with `init` if requested. Init creates a local Git repository if needed and commits the installed scaffolding.

- Keep requirements and scenarios in OpenSpec. Put the stable ID comment immediately after its heading. Use LikeC4 for architecture and `traceId` metadata for stable relation references. Link existing glossary terms and ADRs when they help explain a decision.
- Record task titles and checkboxes in `tasks.md`. Use the change's `trace.yaml` to connect task IDs, dependencies, capabilities, scenarios and executable tests. Check `validate` before starting a slice and use `inspect` to find its affected entities. Run `status` to find dependency blockers.
- With native hooks installed, bind a session by including `Project-Trace-Task: TASK-ID` in the task prompt. Use `task start TASK-ID --agent codex` when using the explicit CLI workflow. Write tests that exercise the public interface. Give meaningful interactions a dedicated integration test link in `trace.yaml`.
- Run `verify --test TEST-ID` to capture a result. Diagnose failures, fix the affected implementation or test, and rerun. Once the task checkbox is complete, stage the intended paths and use `commit -m "..." --task TASK-ID` when commits are authorized. Rerun verification after committing because evidence is scoped to Git HEAD and working-tree contents.
- Run `validate`, `coverage` and `status --milestone MVP` before handing off. Use `ci gate --milestone MVP --require-ci` when the project requires CI evidence for behavior and interactions. Use `task stop` if you leave a task unfinished. When archiving with OpenSpec, check that the stable IDs and trace manifest remain discoverable, then rerun verification.
