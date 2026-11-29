# tasklist Specification

## Purpose

A local command-line task list keeps work across invocations and makes dependency order observable.

## Requirements

### Requirement: Persistent task list
<!-- id: REQ-ADD -->

The CLI SHALL assign a stable ID to each task and persist it for subsequent commands.

#### Scenario: Reload a saved task
<!-- id: SCN-ADD -->

- **WHEN** a user adds a task and lists tasks from a separate process
- **THEN** the second process shows the task with its original ID and title

### Requirement: Readiness follows dependencies
<!-- id: REQ-READY -->

The CLI SHALL show only unfinished tasks whose prerequisites are all complete.

#### Scenario: A task waits for two prerequisites
<!-- id: SCN-READY -->

- **WHEN** a task has two prerequisites and only one is complete
- **THEN** the task is absent from the ready list
- **WHEN** both prerequisites are completed
- **THEN** the task enters the ready list
