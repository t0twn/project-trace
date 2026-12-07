import { open, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { parseDocument } from 'yaml'
import { atomicWrite, isMissing, prepareState } from './files.ts'
import { git, head, splitPaths } from './git.ts'
import { Graph, key } from './graph.ts'
import { markdown, parseSpec, plain } from './markdown.ts'
import type { Project } from './project.ts'
import { buildReport } from './report.ts'
import type { Report } from './report.ts'
import { configSchema, parseYaml, readConfig } from './schema.ts'
import type { Config, MilestoneDecision } from './schema.ts'

type Behavior = {
  id: string
  title: string
  description: string
  scenarios: Array<{ id: string; title: string; description: string }>
}

const configPath = 'trace.config.yaml'

function milestoneDetails(value: Config['milestones'][string]) {
  return typeof value === 'string' ? { title: value, goal: undefined, out_of_scope: [], based_on: undefined, decisions: [] } : value
}

function reportBehavior(report: Report) {
  const nodes = new Map(report.nodes.map(node => [node.key, node]))
  return report.coverage.map(({ requirement, scenarios }) => ({
    id: requirement.id,
    title: requirement.title,
    description: requirement.description ?? '',
    scenarios: scenarios.map(({ id, title }) => ({
      id, title, description: nodes.get(key('scenario', id))?.description ?? '',
    })),
  }))
}

function normalize(text: string) {
  return text.trim().split(/\s+/).join(' ')
}

function behaviorChanged(left: Behavior, right: Behavior) {
  const signature = (item: Behavior) => JSON.stringify([normalize(item.description), item.scenarios
    .map(({ id, description }) => [id, normalize(description)]).sort(([a], [b]) => a.localeCompare(b))])
  return signature(left) !== signature(right)
}

function compareBehavior(previous: Behavior[], current: Behavior[]) {
  const before = new Map(previous.map(item => [item.id, item]))
  const after = new Map(current.map(item => [item.id, item]))
  return [...new Set([...before.keys(), ...after.keys()])].flatMap(id => {
    const old = before.get(id)
    const next = after.get(id)
    const operation = !old ? 'added' : !next ? 'removed' : behaviorChanged(old, next) ? 'modified'
      : old.title !== next.title ? 'renamed' : undefined
    return operation ? [{ id, title: (next ?? old)!.title, operation, previous: old, current: next }] : []
  })
}

function loadDecision(root: string, milestone: string, decision: MilestoneDecision) {
  const { commit, requirements: refs, ...record } = decision
  const config = parseYaml(configPath, git(root, 'show', `${commit}:${configPath}`), configSchema)
  if (!Object.hasOwn(config.milestones, milestone)) throw new Error(`Milestone ${milestone} is unavailable at that revision`)
  const { goal, out_of_scope: outOfScope } = milestoneDetails(config.milestones[milestone])
  const files = new Map<string, ReturnType<typeof parseSpec>['requirements']>()
  const read = (path: string) => {
    if (!files.has(path)) files.set(path, parseSpec(path, git(root, 'show', `${commit}:${path}`), new Graph()).requirements)
    return files.get(path)!
  }
  const requirements = refs.map(({ id, title, source }) => {
    let record = read(source).find(item => item.id === id)
    // A rename-only delta owns the title. The behavior remains in the canonical spec.
    if (!record) {
      const paths = splitPaths(git(root, 'ls-tree', '-r', '--name-only', '-z', commit, '--', 'openspec/specs'))
      record = paths.filter(path => path.endsWith('/spec.md')).flatMap(read).find(item => item.id === id)
    }
    if (!record) throw new Error(`Requirement ${id} is unavailable in ${source}`)
    return {
      id, title, description: record.description.trim(),
      scenarios: record.scenarios.map(scenario => ({
        id: scenario.id, title: scenario.title, description: scenario.description.trim(),
      })),
    }
  })
  return { commit, goal, outOfScope, requirements, ...record }
}

async function proposal(file: string) {
  const sections = new Map<string, string[]>()
  let contents: string[] = []
  try {
    const { children } = await markdown(file)
    for (const node of children) {
      if (node.type === 'heading' && node.depth <= 2) {
        contents = []
        sections.set(plain(node).trim().toLowerCase(), contents)
      } else if (node.type === 'list') {
        contents.push(...node.children.map(item => plain(item).trim()))
      } else if (node.type === 'paragraph') {
        contents.push(plain(node).trim())
      }
    }
  } catch (error) {
    if (!isMissing(error)) throw error
  }
  return {
    why: sections.get('why')?.join('\n'),
    scope: sections.get('what changes')?.join('\n'),
  }
}

export async function delivery(project: Project, readScope: (milestone: string) => Report, selected?: string) {
  const { root } = project
  const config = await readConfig(root)
  const diagnostics: string[] = []
  const latest = (milestone: string, kind: MilestoneDecision['kind']) => {
    if (!Object.hasOwn(config.milestones, milestone)) return undefined
    const decision = milestoneDetails(config.milestones[milestone]).decisions.findLast(item => item.kind === kind)
    if (!decision) return undefined
    try {
      return loadDecision(root, milestone, decision)
    } catch (error) {
      diagnostics.push(`${milestone}: Could not read ${kind} revision ${decision.commit.slice(0, 12)}. ${(error as Error).message}`)
      return { ...decision, requirements: undefined }
    }
  }
  const milestones = await Promise.all(Object.entries(config.milestones).filter(([id]) => !selected || selected === id)
    .map(async ([id, raw]) => {
      const { decisions, goal, title, out_of_scope: outOfScope, based_on: basedOn } = milestoneDetails(raw)
      const approved = latest(id, 'approved')
      const accepted = latest(id, 'accepted')
      const previous = !accepted && !approved && basedOn && basedOn !== id
        ? latest(basedOn, 'accepted') ?? latest(basedOn, 'approved') : undefined
      const base = accepted ?? approved ?? previous
      const scoped = readScope(id)
      const changes = await Promise.all([...project.changes.values()].filter(change => change.trace?.milestone === id)
        .map(async change => ({
          id: change.id,
          title: change.id.replaceAll('-', ' '),
          archived: change.archived,
          ...await proposal(join(change.folder, 'proposal.md')),
          requirements: change.requirements.map(({ id, title, operation }) => ({
            id, title, operation: operation.toLowerCase(),
          })),
        })))
      const current = reportBehavior(scoped)
      const affected = new Set([...current, ...changes.flatMap(change => change.requirements)].map(item => item.id))
      return {
        id, title, goal, outOfScope, approved, accepted, changes,
        decisions: decisions.map(({ kind, commit, by, at }) => ({ kind, commit, by, at })),
        difference: base?.requirements ? {
          commit: base.commit,
          milestone: previous ? basedOn : id,
          kind: base.kind,
          goalChanged: 'goal' in base && (base.goal !== goal ||
            JSON.stringify(base.outOfScope) !== JSON.stringify(outOfScope)),
          requirements: compareBehavior(previous ? base.requirements.filter(item => affected.has(item.id)) : base.requirements, current),
        } : undefined,
      }
    }))
  return { milestones, diagnostics }
}

export function milestoneFailures(report: Report, requireCi = false) {
  const tracked = report.nodes.filter(node => !node.archived && ['requirement', 'scenario', 'relation'].includes(node.kind))
  if (!tracked.length) throw new Error('No requirements, scenarios or relations in this milestone')
  const failures = tracked.filter(node => node.state !== 'verified').map(node => node.key)
  for (const task of report.nodes.filter(node => node.kind === 'task' && !node.optional && !node.dependencyContext)) {
    if (task.state !== 'verified' && task.state !== 'implemented') failures.push(task.key)
  }
  const tests = new Set(tracked.flatMap(node => node.tests ?? []))
  if (requireCi) {
    for (const test of report.nodes.filter(node => tests.has(node.key))) {
      if (!test.evidence?.ci || test.verification !== 'passed') failures.push(test.key)
    }
  }
  return { failures, tests }
}

function approvalChanges(approved: ReturnType<typeof loadDecision>, goal: string | undefined, outOfScope: string[], report: Report) {
  const changes = compareBehavior(approved.requirements, reportBehavior(report))
    .filter(change => change.operation !== 'renamed').map(change => change.id)
  if (approved.goal !== goal || JSON.stringify(approved.outOfScope) !== JSON.stringify(outOfScope)) changes.unshift('goal or scope')
  return changes
}

export async function changesSinceApproval(root: string, id: string, report: Report) {
  const config = await readConfig(root)
  const { decisions, goal, out_of_scope: outOfScope } = milestoneDetails(config.milestones[id])
  const approved = decisions.findLast(item => item.kind === 'approved')
  return approved ? approvalChanges(loadDecision(root, id, approved), goal, outOfScope, report) : []
}

export async function recordMilestoneDecision(project: Project, id: string, kind: MilestoneDecision['kind'], by: string) {
  const { root } = project
  const lockPath = join(await prepareState(root), 'milestone-decision.lock')
  const lock = await open(lockPath, 'wx').catch(error => {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new Error('Another milestone decision is being recorded')
    throw error
  })
  try {
    const file = join(root, configPath)
    const contents = await readFile(file, 'utf8')
    const config = parseYaml(configPath, contents, configSchema)
    if (!Object.hasOwn(config.milestones, id)) throw new Error(`Unknown milestone ${id}`)
    const milestone = milestoneDetails(config.milestones[id])
    if (!milestone.goal) throw new Error(`Set milestones.${id}.goal in ${configPath} before recording a decision`)
    const dirtyScope = kind === 'approved' ? ['--', configPath, 'openspec'] : []
    const dirty = () => git(root, 'status', '--porcelain', '--untracked-files=all', ...dirtyScope).trim()
    if (dirty()) throw new Error(kind === 'approved' ? 'Commit the goal and OpenSpec files before approval' :
      'Commit the working changes before recording acceptance')
    const report = await buildReport(project, id)
    const { commit, fingerprint } = report.snapshot
    if (!commit) throw new Error('A decision requires a Git commit')
    const requirements = report.coverage.flatMap(({ requirement }) => requirement.source ? [{
      id: requirement.id, title: requirement.title, source: requirement.source.path,
    }] : [])
    const decision: MilestoneDecision = { kind, commit, by: by.trim(), at: new Date().toISOString(), requirements }
    if (!decision.by) throw new Error('A decision requires --by NAME')
    const previous = milestone.decisions.findLast(item => item.kind === kind)
    if (previous?.commit === commit && previous.by === decision.by) return previous
    if (kind === 'accepted') {
      const approved = milestone.decisions.findLast(item => item.kind === 'approved')
      if (!approved) throw new Error(`Record goal approval before acceptance with milestone approve ${id} --by NAME`)
      const baseline = loadDecision(root, id, approved)
      const changes = approvalChanges(baseline, milestone.goal, milestone.out_of_scope, report)
      if (changes.length) {
        throw new Error(`The approved behavior changed (${changes.join(', ')}). Review the difference and approve milestone ${id} again`)
      }
      const { failures, tests } = milestoneFailures(report)
      if (failures.length) throw new Error(`Verify milestone ${id} at this revision before accepting it. Pending ${failures.join(', ')}`)
      decision.verification = { fingerprint, tests: [...tests].map(test => test.slice('test:'.length)).sort() }
    }
    const document = parseDocument(contents)
    document.setIn(['milestones', id, 'decisions'], [...milestone.decisions, decision])
    const next = document.toString()
    parseYaml(configPath, next, configSchema)
    if (head(root) !== commit || dirty() || await readFile(file, 'utf8') !== contents) {
      throw new Error('The checkout changed while recording the decision. Rerun the command')
    }
    await atomicWrite(file, next)
    return decision
  } finally {
    await lock.close()
    await rm(lockPath, { force: true })
  }
}
