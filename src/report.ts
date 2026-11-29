import { activeAgents, snapshot, verificationEvidence } from './evidence.ts'
import type { AgentEvent, Evidence, Snapshot } from './evidence.ts'
import { key } from './graph.ts'
import type { Key, Node } from './graph.ts'
import type { Project } from './project.ts'

export type State = 'planned' | 'blocked' | 'in-progress' | 'implemented' | 'verified' | 'failed'
type TestState = 'passed' | 'failed' | 'missing' | 'stale' | 'invalid'
export type Detail = {
  state: State
  tasks: Key[]
  tests: Key[]
  blockers?: Key[]
  agents?: AgentEvent[]
  verification?: TestState
  evidence?: Evidence
}
export type Coverage = {
  requirement: Node
  state: State
  scenarios: Array<{ id: string; title: string; tests: Key[]; state: State }>
}

export function milestoneScope(project: Project, milestone?: string) {
  const { graph } = project
  if (!milestone) return new Set(graph.nodes.keys())
  const target = key('milestone', milestone)
  if (!graph.nodes.has(target)) throw new Error(`Unknown milestone ${milestone}`)
  const scope = new Set<Key>([target])
  const includes = new Set(['implements', 'expects', 'verifies', 'source', 'target', 'part_of', 'scenario_of',
    'changes', 'uses_term', 'guided_by', 'touches', 'defined_in'])
  for (const change of graph.in(target, 'targets')) {
    scope.add(change)
    for (const child of graph.in(change, 'part_of')) scope.add(child)
    const record = project.changes.get(graph.nodes.get(change)!.id)?.trace
    for (const capability of record?.capabilities ?? []) {
      for (const id of capability.requirements) scope.add(key('requirement', id))
      for (const id of capability.components) scope.add(key('component', id))
      for (const id of capability.relations) scope.add(key('relation', id))
    }
  }
  for (const from of scope) {
    for (const type of includes) {
      for (const to of graph.out(from, type)) {
        if (type === 'part_of' && to.startsWith('change:')) continue
        if (from.startsWith('commit:') && type !== 'touches') continue
        scope.add(to)
      }
    }
    if (from.startsWith('requirement:')) {
      for (const scenario of graph.in(from, 'scenario_of')) scope.add(scenario)
    }
    if (from.startsWith('task:')) {
      for (const commit of graph.in(from, 'implements').filter(candidate => candidate.startsWith('commit:'))) scope.add(commit)
    }
  }
  return new Set([...scope].filter(node => graph.nodes.has(node)))
}

export async function buildReport(project: Project, milestone?: string) {
  const base = await snapshot(project.root)
  const [evidence, agents] = await Promise.all([verificationEvidence(project, base), activeAgents(project)])
  return computeReport(project, base, evidence, agents, milestone)
}

export function computeReport(project: Project, base: Snapshot, evidence: Map<Key, Evidence>,
  agents: Map<Key, AgentEvent[]>, milestone?: string) {
  const { graph, activeScenarioOwner } = project
  const scope = milestoneScope(project, milestone)
  const statuses = new Map<Key, Detail>()

  const testState = (test: Key): TestState => {
    const run = evidence.get(test)
    if (!run) return 'missing'
    if (run.fingerprint !== base.fingerprint || run.commit !== base.commit) return 'stale'
    return run.result
  }

  const testsFor = (target: Key, scoped = true) => {
    const owner = activeScenarioOwner.get(target)
    return graph.in(target, 'verifies').filter(test => (!scoped || scope.has(test)) &&
      (!owner || graph.out(test, 'part_of').includes(owner)))
  }
  const done = (task: Key) => graph.nodes.get(task)?.completed &&
    graph.in(task, 'implements').some(from => from.startsWith('commit:'))

  const taskDetails = (task: Key, stack = new Set<Key>()): Detail => {
    const saved = statuses.get(task)
    if (saved) return saved
    if (stack.has(task)) return { state: 'blocked', tasks: [task], tests: [], blockers: [task] }
    stack.add(task)
    const blockers = graph.out(task, 'depends_on').filter(dependency =>
      !['implemented', 'verified'].includes(taskDetails(dependency, stack).state))
    stack.delete(task)
    const targets = [...graph.out(task, 'expects'), ...graph.out(task, 'implements').filter(to => to.startsWith('relation:'))]
    const groups = targets.map(target => testsFor(target, false))
    const tests = [...new Set(groups.flat())]
    const running = agents.get(task) ?? []
    const state: State = blockers.length ? 'blocked'
      : tests.some(test => testState(test) === 'failed') ? 'failed'
      : done(task) ? (groups.length > 0 && groups.every(group => group.length > 0 &&
        group.every(test => testState(test) === 'passed')) ? 'verified' : 'implemented')
      : running.length || graph.nodes.get(task)?.completed || graph.in(task, 'implements').some(from => from.startsWith('commit:'))
        ? 'in-progress' : 'planned'
    const result = { state, tasks: [task], tests, blockers, agents: running }
    statuses.set(task, result)
    return result
  }

  const relatedTasks = (target: Key) => {
    const parents = [...graph.in(target, 'satisfies'), ...graph.in(target, 'provided_by'), ...graph.in(target, 'uses')]
    const requirement = graph.out(target, 'scenario_of')
    return [...new Set([target, ...parents, ...requirement].flatMap(to => graph.in(to, 'implements'))
      .concat(graph.in(target, 'expects')))].filter(task => task.startsWith('task:') && scope.has(task))
  }
  const completed = (task: Key) => ['implemented', 'verified'].includes(taskDetails(task).state)

  function aggregate(tasks: Key[], groups: Key[][]): Detail {
    const tests = [...new Set(groups.flat())]
    const failed = tests.some(test => testState(test) === 'failed')
    const allTasks = tasks.length > 0 && tasks.every(completed)
    const allTests = groups.length > 0 && groups.every(group => group.length > 0 &&
      group.every(test => testState(test) === 'passed'))
    const states = tasks.map(task => taskDetails(task).state)
    const state: State = failed ? 'failed'
      : allTasks ? (allTests ? 'verified' : 'implemented')
      : states.some(state => state !== 'planned' && state !== 'blocked') ? 'in-progress'
      : states.includes('blocked') ? 'blocked' : 'planned'
    return { state, tasks, tests }
  }

  const scenarioKeys = (target: Key) => graph.in(target, 'scenario_of').filter(node => !graph.nodes.get(node)?.archived)
  const scenariosOf = (requirement: Key) => scenarioKeys(requirement).map(scenario => testsFor(scenario))

  for (const node of graph.nodes.values()) {
    if (node.kind === 'task') {
      taskDetails(node.key)
      continue
    }
    if (!scope.has(node.key)) continue
    const tasks = relatedTasks(node.key)
    let groups = [testsFor(node.key)]
    if (node.kind === 'requirement') groups = scenariosOf(node.key)
    if (node.kind === 'capability') {
      groups = graph.out(node.key, 'satisfies').flatMap(scenariosOf)
        .concat(graph.out(node.key, 'uses').filter(relation => scope.has(relation)).map(relation => testsFor(relation)))
    }
    if (node.kind === 'component') {
      const scenarios = new Set(tasks.flatMap(task => graph.out(task, 'expects')).filter(scenario => scope.has(scenario)))
      groups = [...scenarios].map(scenario => testsFor(scenario))
      const direct = testsFor(node.key)
      if (direct.length) groups.push(direct)
    }
    if (node.kind === 'test') {
      const verification = testState(node.key)
      const state: State = verification === 'passed' ? 'verified' : verification === 'failed' ? 'failed' : 'planned'
      statuses.set(node.key, { state, tasks, tests: [node.key], verification, evidence: evidence.get(node.key) })
    } else if (['requirement', 'scenario', 'component', 'relation', 'capability'].includes(node.kind)) {
      statuses.set(node.key, aggregate(tasks, groups))
    }
  }
  const nodes = [...graph.nodes.values()].filter(node => scope.has(node.key)).map(node =>
    ({ ...node, ...statuses.get(node.key) }))
  const coverage: Coverage[] = nodes.filter(node => node.kind === 'requirement' && !node.archived).map(requirement => ({
    requirement,
    state: requirement.state ?? 'planned',
    scenarios: scenarioKeys(requirement.key).map(scenario => ({
      id: graph.nodes.get(scenario)!.id,
      title: graph.nodes.get(scenario)!.title,
      tests: testsFor(scenario),
      state: statuses.get(scenario)?.state ?? 'planned',
    })),
  }))
  return {
    version: 1,
    milestone: milestone ?? null,
    snapshot: base,
    nodes,
    edges: graph.edges.filter(edge => scope.has(edge.from) && scope.has(edge.to)),
    issues: graph.issues,
    coverage,
  }
}

export type Report = Awaited<ReturnType<typeof buildReport>>
