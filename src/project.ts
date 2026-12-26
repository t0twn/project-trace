import { join, resolve } from 'node:path'
import { stat } from 'node:fs/promises'
import { readArchitecture } from './architecture.ts'
import { exists, entries, isMissing, listFiles } from './files.ts'
import { Graph, key } from './graph.ts'
import type { Key, Kind, Source } from './graph.ts'
import { readCommits } from './git.ts'
import { readNotes, readSpec, readTasks } from './markdown.ts'
import type { Requirement, RequirementRename } from './markdown.ts'
import { changeId, portablePath, readConfig, readYaml, traceSchema } from './schema.ts'
import type { Config, TestDefinition, Trace } from './schema.ts'

type Change = {
  id: string; folder: string; source: Source; archived: boolean; trace?: Trace; requirements: Requirement[]
  renames: RequirementRename[]
  tasks: Awaited<ReturnType<typeof readTasks>>
}
export type Project = {
  root: string
  config: Config
  graph: Graph
  tests: Map<Key, TestDefinition>
  changes: Map<string, Change>
  activeScenarioOwner: Map<Key, Key>
  architecture?: Awaited<ReturnType<typeof readArchitecture>>
  forMilestone: (milestone?: string) => Project
}

export function projectForMilestone(project: Project, milestone?: string) {
  return project.forMilestone(milestone)
}

const isSpec = (file: string) => file === 'spec.md'
const isMarkdown = (file: string) => file.endsWith('.md')
const specPath = (source: Source) => source.path.split('/specs/').at(-1)

function sameContent(left: Pick<Requirement, 'title' | 'description'>, right: Pick<Requirement, 'title' | 'description'>) {
  return left.title === right.title && normalize(left.description) === normalize(right.description)
}

function normalize(value: string) {
  return value.replaceAll('\r\n', '\n').split('\n').map(line => line.trimEnd()).join('\n').trim()
}

function sameRequirement(left: Requirement, right: Requirement) {
  return specPath(left.source) === specPath(right.source) && sameContent(left, right) &&
    left.scenarios.length === right.scenarios.length && left.scenarios.every(scenario =>
      right.scenarios.some(candidate => candidate.id === scenario.id && sameContent(scenario, candidate)))
}

async function loadChange(root: string, folder: string, id: string, archived: boolean, graph: Graph): Promise<Change> {
  const manifest = join(folder, 'trace.yaml')
  const source = { path: portablePath(root, folder) }
  const change: Change = { id, folder, source, archived, requirements: [], renames: [], tasks: [] }
  const tasks = join(folder, 'tasks.md')
  const hasTasks = await exists(tasks)
  if (await exists(manifest)) {
    change.source = { path: portablePath(root, manifest) }
    try {
      change.trace = await readYaml(root, manifest, traceSchema)
      if (change.trace.change !== id) graph.issue(`Expected change ID ${id}, found ${change.trace.change}`, change.source)
    } catch (error) {
      graph.issue((error as Error).message)
    }
    if (!hasTasks) graph.issue('trace.yaml requires an OpenSpec tasks.md', source)
  } else if (hasTasks && !archived) {
    graph.issue('Add trace.yaml to link the OpenSpec tasks', source)
  }
  if (hasTasks && (!archived || change.trace)) change.tasks = await readTasks(root, tasks, graph)
  for (const file of await listFiles(join(folder, 'specs'), isSpec)) {
    const spec = await readSpec(root, file, graph, archived)
    change.requirements.push(...spec.requirements)
    change.renames.push(...spec.renames)
  }
  return change
}

// Rename pairs refer to titles, scoped to their specification. Resolve the stable ID
// before projecting active deltas or attaching archived changes to the graph.
function resolveRenames(changes: Change[], canonical: Map<string, Requirement>, graph: Graph) {
  const names = new Map<string, Set<string>>()
  const nameKey = (source: Source, title: string) => JSON.stringify([specPath(source), title])
  const remember = (source: Source, title: string, id: string) => {
    const key = nameKey(source, title)
    const ids = names.get(key) ?? new Set<string>()
    ids.add(id)
    names.set(key, ids)
  }
  for (const record of [...canonical.values(), ...changes.flatMap(change => change.requirements)]) {
    remember(record.source, record.title, record.id)
  }
  let pending = changes.flatMap(change => change.renames)
  const resolved = new Map<RequirementRename, string>()
  while (pending.length) {
    const unresolved = []
    for (const rename of pending) {
      const { from, to, source } = rename
      const ids = new Set([...(names.get(nameKey(source, from)) ?? []), ...(names.get(nameKey(source, to)) ?? [])])
      if (ids.size !== 1) {
        unresolved.push(rename)
        continue
      }
      const [id] = ids
      remember(source, from, id)
      remember(source, to, id)
      resolved.set(rename, id)
    }
    if (pending.length === unresolved.length) break
    pending = unresolved
  }
  for (const change of changes) {
    const finalNames = new Map<string, RequirementRename>()
    for (const rename of change.renames) {
      const id = resolved.get(rename)
      if (!id) {
        graph.issue(`Cannot resolve a unique requirement for rename from "${rename.from}" to "${rename.to}"`,
          rename.source, change.archived ? 'warning' : 'error')
      } else {
        finalNames.set(id, rename)
      }
    }
    for (const [id, rename] of finalNames) {
      const modified = change.requirements.find(record => record.id === id)
      if (modified) {
        if (modified.title !== rename.to) graph.issue(`Expected renamed title "${rename.to}" for ${id}`, modified.source)
        continue
      }
      const record = canonical.get(id)
      if (!change.archived && !record) {
        graph.issue(`Cannot rename unavailable requirement ${id}`, rename.source)
        continue
      }
      change.requirements.push({ id, title: rename.to, operation: 'RENAMED', source: rename.source,
        description: record?.description ?? '', scenarios: [] })
    }
  }
}

function addRequirement(graph: Graph, requirement: Requirement, {
  archived = false, replace = false, attachScenarios = true,
} = {}) {
  function add(kind: 'requirement' | 'scenario', record: Requirement | Requirement['scenarios'][number]) {
    const fields = { source: record.source, description: record.description.trim(), archived }
    const existing = graph.nodes.get(key(kind, record.id))
    if (existing && replace) {
      Object.assign(existing, fields, { title: record.title })
      return existing
    }
    if (existing && archived) return existing
    return graph.add(kind, record.id, record.title, fields)
  }
  const parent = add('requirement', requirement)
  for (const scenario of requirement.scenarios) {
    const node = add('scenario', scenario)
    if (!attachScenarios) continue
    const oldParents = graph.out(node.key, 'scenario_of')
    if (oldParents.length && !oldParents.includes(parent.key)) {
      graph.issue(`Scenario ${scenario.id} was already assigned to ${oldParents[0]}`, scenario.source,
        archived ? 'warning' : 'error')
      continue
    }
    graph.link(node.key, 'scenario_of', parent.key)
  }
}

function registerChange(project: Project, change: Change) {
  const { graph, tests } = project
  const owner = graph.add('change', change.id, change.id, { source: change.source, archived: change.archived })
  for (const { id, title, source, completed } of change.tasks) {
    const task = graph.add('task', id, title, { source, completed, archived: change.archived })
    graph.link(task.key, 'part_of', owner.key)
  }
  if (!change.trace) return
  for (const capability of change.trace.capabilities) {
    const id = key('capability', capability.id)
    const node = graph.nodes.get(id) ?? graph.add('capability', capability.id, capability.name,
      { source: change.source, archived: change.archived })
    if (node.title !== capability.name) graph.issue(`${id} has a conflicting name`, change.source)
    if (!change.archived) node.archived = false
    graph.link(node.key, 'part_of', owner.key)
  }
  for (const test of change.trace.tests) {
    const node = graph.add('test', test.id, test.name, { source: change.source, archived: change.archived })
    tests.set(node.key, test)
    graph.link(node.key, 'part_of', owner.key)
  }
}

function linkChange(project: Project, change: Change, outsideProjection: boolean) {
  const { graph } = project
  const owner = key('change', change.id)
  const trace = change.trace
  const checkedLink = (from: Key, type: string, kind: Kind, id: string) => {
    const to = key(kind, id)
    const node = graph.nodes.get(to)
    if (!node || (node.archived && !change.archived && !outsideProjection && ['requirement', 'scenario'].includes(kind))) {
      graph.issue(`${from} references unavailable ${to}`, change.source, change.archived ? 'warning' : 'error')
      return
    }
    graph.link(from, type, to)
  }
  for (const requirement of change.requirements) {
    graph.link(owner, requirement.operation === 'REMOVED' ? 'removes' : 'changes', key('requirement', requirement.id))
    for (const scenario of requirement.scenarios) graph.link(owner, 'changes', key('scenario', scenario.id))
  }
  if (!trace) return
  checkedLink(owner, 'targets', 'milestone', trace.milestone)
  const manifestTasks = new Set<string>()
  const localTasks = new Set(change.tasks.map(task => task.id))
  for (const capability of trace.capabilities) {
    const from = key('capability', capability.id)
    for (const id of capability.requirements) checkedLink(from, 'satisfies', 'requirement', id)
    for (const id of capability.components) checkedLink(from, 'provided_by', 'component', id)
    for (const id of capability.relations) checkedLink(from, 'uses', 'relation', id)
    for (const id of capability.domains) checkedLink(from, 'uses_term', 'domain', id)
    for (const id of capability.decisions) checkedLink(from, 'guided_by', 'decision', id)
  }
  for (const task of trace.tasks) {
    const from = key('task', task.id)
    if (manifestTasks.has(task.id)) graph.issue(`Duplicate ${from} in trace.yaml`, change.source)
    manifestTasks.add(task.id)
    if (!localTasks.has(task.id)) {
      graph.issue(`${from} has no checkbox in this change's tasks.md`, change.source)
      continue
    }
    Object.assign(graph.nodes.get(from)!, { weight: task.weight, optional: task.optional })
    if (!task.requirements.length && !task.capabilities.length && !task.components.length && !task.relations.length &&
        !task.verifies.length && !task.decisions.length && !task.files.length) {
      graph.issue(`${from} needs at least one trace link beyond dependencies`, change.source)
    }
    for (const id of task.requirements) checkedLink(from, 'implements', 'requirement', id)
    for (const id of task.capabilities) checkedLink(from, 'implements', 'capability', id)
    for (const id of task.components) checkedLink(from, 'implements', 'component', id)
    for (const id of task.relations) checkedLink(from, 'implements', 'relation', id)
    for (const id of task.depends_on) checkedLink(from, 'depends_on', 'task', id)
    for (const id of task.verifies) checkedLink(from, 'expects', 'scenario', id)
    for (const id of task.decisions) checkedLink(from, 'guided_by', 'decision', id)
    for (const path of task.files) addFileLink(graph, from, path, 'touches')
    for (const path of task.tickets) addFileLink(graph, from, path, 'planned_in')
  }
  for (const task of change.tasks) {
    if (!manifestTasks.has(task.id)) graph.issue(`Missing ${task.id} in trace.yaml`, task.source)
  }
  for (const test of trace.tests) {
    const from = key('test', test.id)
    if (!test.verifies.length && !test.components.length && !test.relations.length) {
      graph.issue(`${from} needs a scenario, component or interaction to verify`, change.source)
    }
    if (test.relations.length && test.kind === 'unit') {
      graph.issue(`${from} must be integration or e2e to verify a relationship`, change.source)
    }
    for (const id of test.verifies) {
      const current = graph.nodes.get(key('scenario', id))
      const original = change.requirements.flatMap(requirement => requirement.scenarios).find(scenario => scenario.id === id)
      const historic = (change.archived || outsideProjection) && current && (current.archived || (original &&
        !sameContent(original, { title: current.title, description: current.description ?? '' })))
      checkedLink(from, historic ? 'verified_historically' : 'verifies', 'scenario', id)
    }
    for (const id of test.components) checkedLink(from, 'verifies', 'component', id)
    for (const id of test.relations) checkedLink(from, 'verifies', 'relation', id)
    for (const path of test.files) addFileLink(graph, from, path, 'defined_in')
  }
}

function addFileLink(graph: Graph, from: Key, path: string, type: string) {
  const normalized = path.split('/').filter(part => part && part !== '.').join('/')
  if (!normalized) {
    graph.issue(`Expected a file path at ${from}`, graph.nodes.get(from)?.source)
    return
  }
  const file = graph.nodes.get(key('file', normalized)) ?? graph.add('file', normalized, normalized, { source: { path: normalized } })
  graph.link(from, type, file.key)
}

export function implementationPaths(project: Project) {
  return new Set(project.graph.edges.filter(edge => edge.type === 'touches' && edge.from.startsWith('task:'))
    .map(edge => project.graph.nodes.get(edge.to)!.id))
}

function linkCommits(project: Project, commits: ReturnType<typeof readCommits>) {
  const { graph } = project
  const kinds = { task: 'implements', change: 'belongs_to', requirement: 'implements' } as const
  for (const commit of commits) {
    const node = graph.add('commit', commit.id, commit.title)
    const declaredChanges = commit.trailer.change ?? []
    for (const kind of Object.keys(kinds) as (keyof typeof kinds)[]) {
      for (const value of commit.trailer[kind] ?? []) {
        const to = key(kind, value)
        if (!graph.nodes.has(to)) {
          graph.issue(`Commit ${commit.id.slice(0, 8)} references unavailable ${to}`, undefined, 'warning')
          continue
        }
        if (kind === 'task' && declaredChanges.length &&
            !graph.out(to, 'part_of').some(owner => declaredChanges.includes(graph.nodes.get(owner)!.id))) {
          graph.issue(`Commit ${commit.id.slice(0, 8)} declares a change that does not own ${to}`, undefined, 'warning')
          continue
        }
        graph.link(node.key, kinds[kind], to)
      }
    }
    for (const file of commit.files) addFileLink(graph, node.key, file, 'touches')
  }
}

function applyActiveChanges(project: Project, canonical: Map<string, Requirement>, changes: Change[]) {
  const { graph } = project
  const activeRequirements = new Map<string, Source>()
  for (const change of changes) {
    for (const requirement of change.requirements) {
      if (activeRequirements.has(requirement.id)) {
        graph.issue(`Concurrent change for ${requirement.id}, also at ${activeRequirements.get(requirement.id)!.path}`, requirement.source)
        continue
      }
      activeRequirements.set(requirement.id, requirement.source)
      const existing = canonical.get(requirement.id)
      const sameFile = existing && specPath(requirement.source) === specPath(existing.source)
      const syncedAdd = requirement.operation === 'ADDED' && existing && sameRequirement(requirement, existing)
      const removed = requirement.operation === 'REMOVED'
      const replacing = !!sameFile && (requirement.operation === 'MODIFIED' || removed)
      if (replacing) {
        const current = new Set(requirement.scenarios.map(scenario => key('scenario', scenario.id)))
        for (const scenario of graph.in(key('requirement', requirement.id), 'scenario_of')) {
          if (removed || !current.has(scenario)) graph.nodes.get(scenario)!.archived = true
        }
      }
      if (!syncedAdd) addRequirement(graph, requirement, {
        archived: removed,
        replace: replacing || (!!sameFile && requirement.operation === 'RENAMED'),
      })
      for (const scenario of requirement.scenarios) {
        project.activeScenarioOwner.set(key('scenario', scenario.id), key('change', change.id))
      }
    }
  }
}

function copyGraph(base: Graph) {
  const graph = new Graph()
  for (const node of base.nodes.values()) graph.nodes.set(node.key, { ...node })
  for (const edge of base.edges) graph.link(edge.from, edge.type, edge.to)
  graph.issues.push(...base.issues)
  return graph
}

export async function loadProject(root: string, options: { history?: boolean; readOnly?: boolean } = {}): Promise<Project> {
  const base = new Graph()
  const config = await readConfig(root)
  if (options.readOnly && resolve(root, config.architecture) === resolve(root)) {
    throw new Error('Read-only snapshots require a LikeC4 subdirectory; a root model would write Git cache files')
  }
  for (const [id, milestone] of Object.entries(config.milestones)) {
    const title = typeof milestone === 'string' ? milestone : milestone.title
    base.add('milestone', id, title, { source: { path: 'trace.config.yaml' } })
  }
  const openspec = join(root, 'openspec')
  const changeRoot = join(openspec, 'changes')
  const architecture = await readArchitecture(root, config, base).catch(error => {
    base.issue((error as Error).message, { path: config.architecture })
    return undefined
  })
  await readNotes(root, join(root, config.glossary), await listFiles(join(root, config.decisions), isMarkdown), base)
  const canonical = new Map<string, Requirement>()
  for (const file of await listFiles(join(openspec, 'specs'), isSpec)) {
    for (const requirement of (await readSpec(root, file, base)).requirements) {
      canonical.set(requirement.id, requirement)
      addRequirement(base, requirement)
    }
  }
  const changes: Change[] = []
  for (const [folder, archived] of [[changeRoot, false], [join(changeRoot, 'archive'), true]] as const) {
    for (const item of await entries(folder)) {
      if (!item.isDirectory() || item.name === 'archive' || item.name.startsWith('.')) continue
      const path = join(folder, item.name)
      const id = archived ? item.name.replace(/^\d{4}-\d{2}-\d{2}-/, '') : item.name
      if (!changeId.safeParse(id).success) {
        base.issue(`Invalid OpenSpec change directory ${item.name}`, { path: portablePath(root, path) })
        continue
      }
      changes.push(await loadChange(root, path, id, archived, base))
    }
  }
  resolveRenames(changes, canonical, base)
  const active = changes.filter(change => !change.archived)
  const archived = changes.filter(change => change.archived)
  const projections = new Map<string, Project>()
  const missingFiles = new Map<string, Source | undefined>()

  function assemble(excludedDrafts = new Set<Change>()) {
    const graph = copyGraph(base)
    const scoped: Project = { root, config, graph, architecture, forMilestone,
      tests: new Map(), changes: new Map(), activeScenarioOwner: new Map() }
    applyActiveChanges(scoped, canonical, active.filter(change => !excludedDrafts.has(change)))
    for (const change of archived) {
      for (const requirement of change.requirements) addRequirement(graph, requirement, { archived: true })
    }
    for (const change of excludedDrafts) {
      // Keep draft IDs for dependency context while preserving the selected milestone's scenarios.
      for (const requirement of change.requirements) addRequirement(graph, requirement, {
        archived: true, attachScenarios: false,
      })
    }
    for (const change of changes) {
      if (scoped.changes.has(change.id)) {
        graph.issue(`Duplicate change ${change.id}; retain unique change slugs across archives`, change.source)
        continue
      }
      scoped.changes.set(change.id, change)
      registerChange(scoped, change)
    }
    for (const change of scoped.changes.values()) linkChange(scoped, change, excludedDrafts.has(change))
    return scoped
  }

  function forMilestone(milestone?: string) {
    if (!milestone) return project
    if (!base.nodes.has(key('milestone', milestone))) throw new Error(`Unknown milestone ${milestone}`)
    const cached = projections.get(milestone)
    if (cached) return cached
    const excludedDrafts = new Set(active.filter(change => change.requirements.length && change.trace?.milestone !== milestone))
    if (!excludedDrafts.size) return project
    const scoped = assemble(excludedDrafts)
    addContext(scoped)
    projections.set(milestone, scoped)
    return scoped
  }

  function addContext(scoped: Project) {
    linkCommits(scoped, commits)
    for (const [path, source] of missingFiles) scoped.graph.issue(`Planned file is missing: ${path}`, source, 'warning')
    scoped.graph.validateDependencies()
  }

  const project = assemble()
  const { graph } = project
  const commits = options.history === false ? [] : readCommits(root, [...implementationPaths(project)])
  for (const file of graph.of('file')) {
    const declaredBy = graph.in(file.key).find(from => !graph.nodes.get(from)?.archived)
    if (!declaredBy) continue
    const path = join(root, file.id)
    let present = false
    try { present = (await stat(path)).isFile() } catch (error) { if (!isMissing(error)) throw error }
    if (!present) missingFiles.set(file.id, graph.nodes.get(declaredBy)?.source)
  }
  addContext(project)
  return project
}
