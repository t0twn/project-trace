# Workflow guidance

## ADDED Requirements

### Requirement: Resume work from milestone evidence
<!-- id: REQ-WORKFLOW -->

Project Trace SHALL recommend an action for a selected milestone using current project evidence, without performing that action or recording another source of workflow state.

#### Scenario: Resume a task after approval
<!-- id: SCN-WORKFLOW-RESUME -->

- **WHEN** a milestone has a goal, scenarios, linked tests and dependent tasks
- **THEN** the recommendation identifies pending approval or a change to approved behavior before implementation and selects only actionable tasks in scope

#### Scenario: Review the verified delivery
<!-- id: SCN-WORKFLOW-REVIEW -->

- **WHEN** the agent resumes after implementation
- **THEN** it can distinguish failing and missing evidence, delivery ready for human review and a previously accepted revision

#### Scenario: Work without a specialist
<!-- id: SCN-WORKFLOW-FALLBACK -->

- **WHEN** a project installs the workflow skill without any specialist skills
- **THEN** the agent can obtain a first step and use the bundled instructions to produce the same required artifacts without installing extra tools
