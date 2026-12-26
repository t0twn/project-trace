import { isDeepStrictEqual } from 'node:util'
import { changesSinceApproval, delivery, milestoneFailures } from './delivery.ts'
import { git, splitPaths } from './git.ts'
import { formatSource } from './graph.ts'
import type { Project } from './project.ts'
import type { Report } from './report.ts'
import { buildReport } from './report.ts'
import { configSchema, parseYaml, readConfig } from './schema.ts'
import { suggestedMethods } from './skill-routing.ts'

// Recording acceptance changes the config and often HEAD. Recognize that edit
// alone, without treating the accepted evidence as a fresh test run.
async function onlyAcceptanceAdded(root: string, id: string, commit: string) {
  const path = 'trace.config.yaml'
  const files = splitPaths(git(root, 'diff', '--no-renames', '--name-only', '-z', commit, '--'))
  if (files.some(file => file !== path) || git(root, 'ls-files', '--others', '--exclude-standard')) return false
  const before = parseYaml(path, git(root, 'show', commit + ':' + path), configSchema)
  const current = await readConfig(root)
  const milestone = current.milestones[id]
  if (typeof milestone === 'string') return false
  const last = milestone.decisions.pop()
  return last?.kind === 'accepted' && last.commit === commit && isDeepStrictEqual(before, current)
}

export async function nextStep(project: Project, selected?: string, available: string[] = []) {
  const ids = project.graph.of('milestone').map(node => node.id)
  if (!selected && ids.length !== 1) {
    throw new Error(ids.length ? 'Choose --milestone ID from ' + ids.join(', ') : 'Define a milestone in trace.config.yaml')
  }
  const id = selected ?? ids[0]
  const report = await buildReport(project, id)
  return nextForReport(project, report, await delivery(project, () => report, id), available)
}

// Both the CLI and snapshot consumers use the exact same decision logic.
export async function nextForReport(project: Project, report: Report,
  overview: Awaited<ReturnType<typeof delivery>>, available: string[] = []) {
  const { milestones: [scope], diagnostics } = overview
  const id = report.milestone
  if (!scope || !id || scope.id !== id) throw new Error('Expected a report and delivery for the same milestone')
  const { root } = project
  const step = (stage: string, reason: string, action: string, focus: string[] = []) => ({
    milestone: id, goal: scope.goal ?? null, snapshot: report.snapshot,
    approvedRevision: scope.approved?.commit ?? null, acceptedRevision: scope.accepted?.commit ?? null,
    activeChanges: scope.changes.filter(change => !change.archived).map(change => change.id),
    stage, reason, action, focus, outOfScope: scope.outOfScope,
    specialists: suggestedMethods(project.config, stage, available),
  })

  const errors = project.graph.issues.filter(issue => issue.severity === 'error').map(issue =>
    (issue.source ? formatSource(issue.source) + ' · ' : '') + issue.message)
  if (errors.length || diagnostics.length) return step('repair', 'Trace data or decision history is unavailable.',
    'Resolve the reported issues and rerun validate.', [...errors, ...diagnostics])
  if (!scope.goal) return step('clarify', 'The milestone has no goal.',
    'Clarify the user outcome and scope, then record them in trace.config.yaml and the proposal.')

  const incomplete = report.coverage.filter(item => !item.scenarios.length)
  if (!report.coverage.length || incomplete.length) return step('specify', 'Observable behavior is missing.',
    'Link OpenSpec requirements and acceptance scenarios to this milestone through the change manifest.',
    incomplete.map(item => item.requirement.key))

  const gaps = report.nodes.filter(node => !node.archived && ['scenario', 'relation'].includes(node.kind) &&
    (!node.tasks?.length || !node.tests?.length))
  if (gaps.length) return step('plan', 'Some behavior lacks required tasks or executable tests.',
    'Check the design and link tasks, dependencies and tests in tasks.md and trace.yaml.', gaps.map(node => node.key))

  const changes = await changesSinceApproval(root, id, report)
  if (!scope.approved || changes.length) return step('approve',
    scope.approved ? 'The approved scope changed.' : 'Goal approval is pending.',
    'Review the goal and scenarios with the requester. Record approval only after committing and confirming the scope.', changes)

  const { failures, tests } = milestoneFailures(report)
  const evidence = report.nodes.filter(node => tests.has(node.key))

  // Optional tasks matter when they are prerequisites. Never start a task in
  // another milestone or reopen an archived change on the agent's behalf.
  const tasks = report.nodes.filter(node => node.kind === 'task')
  const pending = tasks.filter(task => !task.optional && !task.dependencyContext && failures.includes(task.key))
  const needed = new Set(pending.map(task => task.key))
  const byKey = new Map(tasks.map(task => [task.key, task]))
  for (const key of needed) {
    for (const blocker of byKey.get(key)?.blockers ?? []) needed.add(blocker)
  }
  // A milestone-wide test run can include slices whose prerequisites are
  // unfinished. Prioritize failures on unblocked work, including shared tests.
  const failingTasks = tasks.filter(task => needed.has(task.key) && !task.dependencyContext && task.state === 'failed')
  const actionable = new Set(failingTasks.flatMap(task => task.tests ?? []))
  const failed = report.nodes.filter(node => node.verification === 'failed' &&
    (actionable.has(node.key) || (!pending.length && tests.has(node.key))))
  if (failed.length) return step('fix', 'Current verification failed.',
    'Inspect the failing tests and their scenarios, repair the cause and rerun verification.', failed.map(node => node.key))

  const ready = tasks.filter(task => needed.has(task.key) && !task.archived && !task.dependencyContext && !task.blockers?.length)
  const task = ready.find(item => item.completed) ?? ready.find(item => item.state === 'in-progress') ?? ready[0]
  if (task?.completed) return step('link', 'A checked task has no linked commit.',
    'Review its changes and link the task to a commit when authorized.', [task.key])
  if (task) return step('implement', task.title,
    'Inspect the task and active sessions, then implement and test the slice.', [task.key])
  if (pending.length) return step('blocked', 'No required task can start in this milestone.',
    'Inspect prerequisite tasks or prepare an active follow-up for archived work.', [...needed])

  if (scope.accepted?.verification && await onlyAcceptanceAdded(root, id, scope.accepted.commit)) {
    return step('accepted', 'The reviewed delivery has been accepted.',
      'Report the accepted revision and await a new request.', [scope.accepted.commit])
  }
  const missing = evidence.filter(node => node.verification !== 'passed')
  if (missing.length) return step('verify', 'Evidence is missing, stale or invalid.',
    'Run verify --milestone ' + id + ' on the current checkout.', missing.map(node => node.key))
  if (failures.length) return step('plan', 'Some delivery criteria remain uncovered.',
    'Inspect the remaining entities and correct their trace links.', failures)
  if (git(root, 'status', '--porcelain', '--untracked-files=all')) return step('prepare', 'The checkout has pending changes.',
    'Review the changes, commit only authorized work and verify the resulting revision.')
  return step('review', 'Current evidence passes the local delivery checks.',
    'Review the diff and scenarios, then invite the requester to try this revision before recording acceptance.')
}
