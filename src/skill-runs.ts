import { randomUUID } from 'node:crypto'
import { open, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { matches, snapshot } from './evidence.ts'
import { atomicWrite, isMissing, listFiles, prepareState } from './files.ts'
import type { Project } from './project.ts'
import { buildReport } from './report.ts'
import type { Report } from './report.ts'
import { id, skillName, skillRole } from './schema.ts'
import type { SkillRole } from './schema.ts'
import { selectionSchema, selectMethod } from './skill-routing.ts'
import { nextStep } from './workflow.ts'

const runId = z.uuid()
const revision = z.strictObject({
  commit: z.string().nullable(),
  fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
})
const point = z.strictObject({ at: z.iso.datetime(), snapshot: revision })
export const verdict = z.enum(['clear', 'changes-requested'])
const submission = z.strictObject({
  summary: z.string().trim().min(1).max(4096),
  outputs: z.array(z.string().min(1).max(512)),
  verdict: verdict.optional(),
})
const resultSchema = submission.extend({ ...point.shape, errors: z.array(z.string()) })
const runSchema = z.strictObject({
  id: runId, milestone: id, agent: z.string().trim().min(1).max(128).optional(),
  status: z.enum(['running', 'needs-work', 'completed', 'failed']),
  started: point,
  selection: selectionSchema,
  context: z.strictObject({
    goal: z.string().nullable(), outOfScope: z.array(z.string()), activeChanges: z.array(z.string()),
    stage: z.string(), focus: z.array(z.string()),
    glossary: z.string(), architecture: z.string(), decisions: z.string(),
  }),
  from: submission.extend({
    id: runId, role: skillRole, skill: skillName.nullable(),
    sources: z.array(z.strictObject({ key: z.string(), title: z.string(), path: z.string(), line: z.number().optional() })),
  }).optional(),
  result: resultSchema.optional(),
  previousChecks: z.array(resultSchema),
})
export type SkillRun = z.infer<typeof runSchema>
type Submission = z.infer<typeof submission>

function runPath(root: string, value: string) {
  if (!runId.safeParse(value).success) throw new Error('Expected a skill run ID')
  return join(root, '.project-trace', 'skills', value + '.json')
}

async function loadRun(root: string, value: string) {
  const file = runPath(root, value)
  const contents = await readFile(file, 'utf8').catch(error => {
    if (isMissing(error)) throw new Error('Unknown skill run ' + value)
    throw error
  })
  const run = runSchema.parse(JSON.parse(contents))
  if (run.id !== value) throw new Error('Mismatched skill run ID')
  return run
}

async function saveRun(root: string, run: SkillRun) {
  await atomicWrite(runPath(root, run.id), JSON.stringify(runSchema.parse(run), null, 2) + '\n')
  return run
}

export async function skillHistory(root: string, milestone?: string) {
  const current = await snapshot(root)
  const files = await listFiles(join(root, '.project-trace', 'skills'), name => name.endsWith('.json'))
  const runs = []
  for (const file of files) {
    const run = runSchema.parse(JSON.parse(await readFile(file, 'utf8')))
    if (milestone && run.milestone !== milestone) continue
    runs.push({ ...run, current: matches(run.result?.snapshot ?? run.started.snapshot, current) })
  }
  return runs.sort((a, b) => b.started.at.localeCompare(a.started.at))
}

// Check graph membership and evidence, leaving semantic judgments to the agent.
// Apply the same checks again at handoff, since tests can fail on an unchanged tree.
function checkOutputs(run: SkillRun, input: Submission, report: Report, goal?: string) {
  const errors = report.issues.filter(issue => issue.severity === 'error').map(issue => issue.message)
  const role = run.selection.role
  const nodes = new Map(report.nodes.filter(node => !node.dependencyContext).map(node => [node.key as string, node]))
  if (!input.outputs.length) errors.push('Provide at least one linked --output kind:ID.')
  if (run.from) {
    for (const ref of run.from.outputs) {
      if (!nodes.has(ref)) errors.push('Upstream result left this milestone: ' + ref)
    }
  }
  if (role === 'review') {
    if (!input.verdict) errors.push('Supply --verdict clear or changes-requested.')
    if (!matches(run.started.snapshot, report.snapshot)) errors.push('The checkout changed during review. Start a new review.')
  } else if (input.verdict) errors.push('Only a review can have a verdict.')
  if (role === 'clarify' && !goal) errors.push('Record the milestone goal in trace.config.yaml.')

  for (const ref of input.outputs) {
    const node = nodes.get(ref)
    if (!node) {
      errors.push(ref + ' is outside milestone ' + run.milestone)
      continue
    }
    if (role === 'clarify') {
      const scenario = node.kind === 'scenario' && !node.archived && node.description?.trim()
      const initialGoal = run.context.stage === 'clarify' && node.key === 'milestone:' + run.milestone
      if (!scenario && !initialGoal) errors.push('Expected a current acceptance scenario for ' + ref)
    }
    if (role === 'domain' && (node.kind !== 'domain' ||
        !report.edges.some(edge => edge.to === node.key && edge.type === 'uses_term'))) {
      errors.push('Expected a linked domain term for ' + ref)
    }
    if (role === 'design' && node.kind !== 'component' && !(node.kind === 'relation' && node.architectureTraceId)) {
      errors.push('Expected a component or a relation with traceId for ' + ref)
    }
    if (role === 'review' && node.kind === 'milestone') errors.push('Identify the reviewed artifacts within ' + ref)
    if (role === 'tdd') {
      const linked = report.nodes.some(item => !item.archived && ['scenario', 'relation'].includes(item.kind) &&
        item.tests?.includes(node.key))
      if (node.kind !== 'test' || !linked || node.verification !== 'passed') {
        errors.push(ref + ' needs a linked scenario or interaction and current passing evidence.')
      }
      if (run.context.stage === 'fix' && !run.context.focus.includes(ref)) errors.push('Outside the failing tests: ' + ref)
    }
  }
  if (role === 'tdd' && run.context.stage === 'implement') {
    const task = nodes.get(run.context.focus[0])
    if (!task?.tests?.length || task.blockers?.length) errors.push('The focused task needs linked tests and resolved dependencies.')
    for (const test of task?.tests ?? []) {
      if (!input.outputs.includes(test)) errors.push('Include evidence for ' + test)
    }
  }
  return errors
}

function milestoneGoal(project: Project, milestone: string) {
  const value = project.config.milestones[milestone]
  return typeof value === 'string' ? undefined : value?.goal
}

async function handoff(project: Project, id: string, milestone: string, start: Report['snapshot']) {
  const run = await loadRun(project.root, id)
  if (run.milestone !== milestone) throw new Error('Choose a run from the same milestone')
  if (run.status !== 'completed' || !run.result) throw new Error('Only completed runs can supply a handoff')
  const report = await buildReport(project, milestone)
  if (!matches(start, report.snapshot)) throw new Error('The checkout changed while preparing the handoff. Retry the command.')
  if (!matches(run.result.snapshot, report.snapshot)) throw new Error('Skill result is stale. Recheck it on the current checkout.')
  const errors = checkOutputs(run, run.result, report, milestoneGoal(project, milestone))
  if (errors.length) throw new Error('Skill result no longer passes checks. ' + errors.join(' '))
  const { summary, outputs, verdict } = run.result
  const sources = report.nodes.flatMap(node => node.source && outputs.includes(node.key)
    ? [{ key: node.key, title: node.title, ...node.source }] : [])
  return { id, role: run.selection.role, skill: run.selection.skill, summary, outputs, verdict, sources }
}

export async function startSkill(project: Project, role: SkillRole, options: {
  milestone?: string, available: string[], agent?: string, from?: string,
}) {
  const step = await nextStep(project, options.milestone, options.available)
  if (role === 'tdd' && !['implement', 'fix'].includes(step.stage)) {
    throw new Error('TDD needs an actionable task or a failing test. ' + step.action)
  }
  const { milestone, goal, outOfScope, activeChanges, stage, focus } = step
  const { glossary, architecture, decisions } = project.config
  const from = options.from === undefined ? undefined : await handoff(project, options.from, milestone, step.snapshot)
  const run = runSchema.parse({
    id: randomUUID(), milestone, agent: options.agent, status: 'running',
    started: { at: new Date().toISOString(), snapshot: step.snapshot },
    selection: selectMethod(project.config, role, stage, options.available),
    context: { goal, outOfScope, activeChanges, stage, focus, glossary, architecture, decisions },
    from, previousChecks: [],
  })
  await prepareState(project.root)
  return saveRun(project.root, run)
}

export async function finishSkill(project: Project, id: string, input: Submission, failed: boolean) {
  const { root } = project
  const file = runPath(root, id)
  const data = submission.parse(input)
  const lock = await open(file + '.lock', 'wx').catch(error => {
    if (isMissing(error)) throw new Error('Unknown skill run ' + id)
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new Error('Skill run is being updated')
    throw error
  })
  try {
    const run = await loadRun(root, id)
    if (run.status === 'completed' || run.status === 'failed') throw new Error('Skill run is closed')
    const report = failed ? undefined : await buildReport(project, run.milestone)
    const errors = report ? checkOutputs(run, data, report, milestoneGoal(project, run.milestone)) : []
    if (run.result) run.previousChecks.push(run.result)
    run.result = { ...data, errors, at: new Date().toISOString(), snapshot: report?.snapshot ?? await snapshot(root) }
    run.status = failed ? 'failed' : errors.length ? 'needs-work' : 'completed'
    return await saveRun(root, run)
  } finally {
    await lock.close()
    await rm(file + '.lock', { force: true })
  }
}
