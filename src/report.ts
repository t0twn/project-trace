import { activeAgents, snapshot, verificationEvidence } from './evidence.ts'
import type { AgentEvent, Evidence, Snapshot } from './evidence.ts'
import { agentSessions } from './agents.ts'
import type { AgentSession } from './agents.ts'
import { key } from './graph.ts'
import type { Key, Node } from './graph.ts'
import { projectForMilestone } from './project.ts'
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

// A capability can acquire different requirements and architecture links in
// later changes. Keep the declarations that belong to this milestone.
function capabilityScope(project: Project, milestone?: string) {
  const targets = new Map<Key, Set<Key>>()
  if (!milestone) return targets
  for (const { trace } of project.changes.values()) {
    if (!trace || trace.milestone !== milestone) continue
    for (const capability of trace.capabilities) {
      const from = key('capability', capability.id)
      const links = targets.get(from) ?? new Set<Key>()
      for (const id of capability.requirements) links.add(key('requirement', id))
      for (const id of capability.components) links.add(key('component', id))
      for (const id of capability.relations) links.add(key('relation', id))
      for (const id of capability.domains) links.add(key('domain', id))
      for (const id of capability.decisions) links.add(key('decision', id))
      targets.set(from, links)
    }
  }
  return targets
}

export function milestoneScope(project: Project, milestone?: string) {
  const scoped = projectForMilestone(project, milestone)
  return scopeForProject(scoped, milestone, capabilityScope(scoped, milestone))
}

function scopeForProject(project: Project, milestone: string | undefined, capabilities: Map<Key, Set<Key>>) {
  const { graph } = project
  if (!milestone) return new Set(graph.nodes.keys())
  const target = key('milestone', milestone)
  const scope = new Set<Key>([target])
  const includes = new Set(['implements', 'expects', 'verifies', 'source', 'target', 'part_of', 'scenario_of',
    'changes', 'uses_term', 'guided_by', 'touches', 'defined_in', 'planned_in'])
  for (const change of graph.in(target, 'targets')) {
    scope.add(change)
    for (const child of graph.in(change, 'part_of')) scope.add(child)
  }
  for (const targets of capabilities.values()) {
    for (const target of targets) scope.add(target)
  }
  for (const from of scope) {
    for (const type of includes) {
      for (const to of graph.out(from, type)) {
        if (capabilities.has(from) && type !== 'part_of' && !capabilities.get(from)!.has(to)) continue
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

export async function buildReport(project: Project, milestone?: string, ciOnly = false) {
  return (await reportContext(project, ciOnly))(milestone)
}

export async function reportContext(project: Project, ciOnly = false) {
  const base = await snapshot(project.root)
  const [evidence, agents, sessions] = await Promise.all([
    verificationEvidence(project, base, ciOnly), activeAgents(project), agentSessions(project.root),
  ])
  for (const session of sessions) {
    if (session.state !== 'working' || !session.task) continue
    const target = key('task', session.task)
    const task = project.graph.nodes.get(target)
    if (!task || task.completed || task.archived) continue
    const current = agents.get(target) ?? []
    if (current.some(event => event.agent === session.client)) continue
    agents.set(target, [...current, { action: 'start', agent: session.client, task: session.task, at: session.lastSeen }])
  }
  return (milestone?: string) => computeReport(project, base, evidence, agents, milestone, sessions)
}

export function computeReport(project: Project, base: Snapshot, evidence: Map<Key, Evidence>,
  agents: Map<Key, AgentEvent[]>, milestone?: string, sessions: AgentSession[] = []) {
  const scoped = projectForMilestone(project, milestone)
  const { graph, activeScenarioOwner } = scoped
  const capabilities = capabilityScope(scoped, milestone)
  const scope = scopeForProject(scoped, milestone, capabilities)
  const inProjection = (from: Key, to: Key) => scope.has(to) && (capabilities.get(from)?.has(to) ?? true)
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
    const owners = new Set(graph.out(task, 'part_of'))
    const groups = targets.map(target => {
      const localTests = [...graph.in(target, 'verifies'), ...graph.in(target, 'verified_historically')]
        .filter(test => graph.out(test, 'part_of').some(change => owners.has(change)))
      return localTests.length ? localTests : testsFor(target, false)
    })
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

  const scenarioKeys = (target: Key) => graph.in(target, 'scenario_of').filter(node => !graph.nodes.get(node)?.archived)
  const relatedTasks = (target: Key) => {
    const parents = [...graph.in(target, 'satisfies'), ...graph.in(target, 'provided_by'), ...graph.in(target, 'uses')]
      .filter(parent => inProjection(parent, target))
    const requirement = graph.out(target, 'scenario_of')
    const implementsTarget = [target, ...parents, ...requirement].flatMap(to => graph.in(to, 'implements'))
    const expectsScenario = [target, ...scenarioKeys(target)].flatMap(scenario => graph.in(scenario, 'expects'))
    return [...new Set([...implementsTarget, ...expectsScenario])].filter(task => task.startsWith('task:') && scope.has(task))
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

  const scenariosOf = (requirement: Key) => scenarioKeys(requirement).map(scenario => testsFor(scenario))

  for (const node of graph.nodes.values()) {
    if (node.kind === 'task') {
      taskDetails(node.key)
      continue
    }
    if (!scope.has(node.key)) continue
    const tasks = relatedTasks(node.key).filter(task => !graph.nodes.get(task)?.optional)
    let groups = [testsFor(node.key)]
    if (node.kind === 'requirement') groups = scenariosOf(node.key)
    if (node.kind === 'capability') {
      groups = graph.out(node.key, 'satisfies').filter(requirement => inProjection(node.key, requirement)).flatMap(scenariosOf)
        .concat(graph.out(node.key, 'uses').filter(relation => inProjection(node.key, relation)).map(relation => testsFor(relation)))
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
  const dependencies = new Set<Key>()
  for (const task of scope) {
    for (const dependency of graph.out(task, 'depends_on')) {
      if (!scope.has(dependency)) dependencies.add(dependency)
    }
  }
  for (const task of dependencies) {
    for (const dependency of graph.out(task, 'depends_on')) {
      if (!scope.has(dependency)) dependencies.add(dependency)
    }
  }
  const nodes = [...graph.nodes.values()].filter(node => scope.has(node.key) || dependencies.has(node.key)).map(node =>
    ({ ...node, ...statuses.get(node.key), dependencyContext: dependencies.has(node.key) || undefined }))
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
  const milestoneTasks = nodes.filter(node => node.kind === 'task' && !node.dependencyContext)
  const required = milestoneTasks.filter(node => !node.optional)
  const weight = (subset: typeof required) => subset.reduce((sum, task) => sum + (task.weight ?? 1), 0)
  return {
    version: 1,
    milestone: milestone ?? null,
    snapshot: base,
    nodes,
    edges: graph.edges.filter(edge => edge.type === 'depends_on'
      ? (scope.has(edge.from) || dependencies.has(edge.from)) && (scope.has(edge.to) || dependencies.has(edge.to))
      : scope.has(edge.from) && scope.has(edge.to) && (edge.type === 'part_of' || inProjection(edge.from, edge.to))),
    issues: graph.issues,
    coverage,
    progress: {
      requiredTasks: required.length,
      optionalTasks: milestoneTasks.filter(node => node.optional).length,
      totalWeight: weight(required),
      implementedWeight: weight(required.filter(task => task.state === 'implemented' || task.state === 'verified')),
      verifiedWeight: weight(required.filter(task => task.state === 'verified')),
    },
    sessions: sessions.filter(session => !milestone || session.task && scope.has(key('task', session.task))),
  }
}

export type Report = Awaited<ReturnType<typeof buildReport>>
