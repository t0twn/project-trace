import { git, head, splitPaths } from './git.ts'
import { Graph } from './graph.ts'
import type { Key } from './graph.ts'
import { parseSpec, parseTasks } from './markdown.ts'
import type { Requirement, RequirementRename } from './markdown.ts'
import type { Project } from './project.ts'
import { parseYaml, traceSchema } from './schema.ts'
import type { Trace } from './schema.ts'

const canonicalPrefix = 'openspec/specs/'
const canonicalSpec = /^openspec\/specs\/(?:.+\/)?spec\.md$/
const deltaSpec = /^(openspec\/changes\/(archive\/)?[^/]+)\/specs\/((?:.+\/)?spec\.md)$/

type ChangeFile = { status: string; path: string }
type Delta = {
  requirements: Requirement[]
  renames: RequirementRename[]
  trace?: Trace
}

export function comparisonBase(root: string, revision: string, base?: string) {
  if (base) return /^0{40}$|^0{64}$/.test(base) ? undefined :
    git(root, 'rev-parse', '--verify', '--end-of-options', base + '^{commit}').trim()
  return git(root, 'rev-list', '--parents', '-1', revision).trim().split(' ')[1]
}

export function treeContains(root: string, revision: string, path: string) {
  return splitPaths(git(root, '--literal-pathspecs', 'ls-tree', '-z', '--name-only', revision, '--', path)).includes(path)
}

export function tasksAtRevision(root: string) {
  const cache = new Map<string, Set<string>>()
  return (revision: string, path: string, id: string) => {
    const reference = `${revision}:${path}`
    let ids = cache.get(reference)
    if (!ids) {
      ids = new Set(treeContains(root, revision, path)
        ? parseTasks(path, git(root, 'show', reference), new Graph()).map(task => task.id) : [])
      cache.set(reference, ids)
    }
    return ids.has(id)
  }
}

export function outsideTaskPlan(graph: Graph, tasks: Key[], files: string[]) {
  const planned = new Set(tasks.flatMap(task => graph.out(task, 'touches')))
  if (!planned.size) return []
  for (const task of tasks) {
    const owners = graph.out(task, 'part_of')
    for (const target of [...graph.out(task, 'expects'), ...graph.out(task, 'implements')]) {
      for (const test of graph.in(target, 'verifies')) {
        if (!graph.out(test, 'part_of').some(owner => owners.includes(owner))) continue
        for (const file of graph.out(test, 'defined_in')) planned.add(file)
      }
    }
  }
  const covered = new Set([...planned].map(file => graph.nodes.get(file)!.id))
  return files.filter(file => !covered.has(file) && !file.startsWith('openspec/') && !file.startsWith('docs/') &&
    !file.endsWith('.md') && file !== 'trace.config.yaml')
}

function changedFiles(root: string, base: string, target?: string): ChangeFile[] {
  const files = splitPaths(git(root, 'diff', '--no-renames', '--name-status', '-z',
    ...(target ? [base, target] : ['--cached', base]), '--', 'openspec/specs', 'openspec/changes'))
  const changes: ChangeFile[] = []
  for (let index = 0; index < files.length; index += 2) changes.push({ status: files[index], path: files[index + 1] })
  return changes
}

function content(value: string) {
  return value.replaceAll('\r\n', '\n').split('\n').map(line => line.trimEnd()).join('\n').trim()
}

function sameScenarios(before: Requirement['scenarios'], after: Requirement['scenarios']) {
  return before.length === after.length && before.every(scenario => after.some(candidate => candidate.id === scenario.id &&
    candidate.title === scenario.title && content(candidate.description) === content(scenario.description)))
}

function sameBehavior(before: Requirement, after: Requirement) {
  return content(before.description) === content(after.description) && sameScenarios(before.scenarios, after.scenarios)
}

function hasRename(from: string, to: string, deltas: Delta[]) {
  const reachable = new Set([from])
  const renames = deltas.flatMap(delta => delta.renames)
  for (const title of reachable) {
    for (const rename of renames) {
      if (rename.from === title) reachable.add(rename.to)
    }
  }
  return reachable.has(to)
}

function checkRequirement(graph: Graph, deltas: Delta[], before?: Requirement, after?: Requirement) {
  const requirement = after ?? before!
  const unchanged = before && after && sameBehavior(before, after)
  if (unchanged && (before.title === after.title || hasRename(before.title, after.title, deltas))) return

  const operation = before ? after ? 'MODIFIED' : 'REMOVED' : 'ADDED'
  const explanations = deltas.filter(delta => delta.requirements.some(record => record.id === requirement.id &&
    record.operation === operation && (!after || (record.title === after.title && sameBehavior(record, after)))))
  if (!explanations.length) {
    graph.issue(`Canonical ${requirement.id} changed without a matching OpenSpec ${operation} delta`, requirement.source)
    return
  }
  if (!after || explanations.some(delta => delta.trace?.acceptance_rationale[requirement.id])) return

  const previous = new Map(before?.scenarios.map(scenario => [scenario.id, content(scenario.description)]))
  const revised = after.scenarios.filter(scenario => content(scenario.description) !== previous.get(scenario.id))
  const removed = before?.scenarios.some(scenario => !after.scenarios.some(candidate => candidate.id === scenario.id))
  if (before && content(before.description) === content(after.description) && !revised.length && !removed) return
  if (revised.length && explanations.some(delta => revised.every(scenario => content(scenario.description) &&
      delta.trace?.tests.some(test => test.verifies.includes(scenario.id))))) return

  graph.issue(`Canonical ${requirement.id} needs updated acceptance scenarios linked to tests in the change, or an acceptance_rationale`,
    requirement.source)
}

function compareSpecs(root: string, graph: Graph, base: string, target?: string) {
  // Introducing Project Trace establishes the comparison baseline for existing specifications.
  if (!treeContains(root, base, 'trace.config.yaml')) return
  const changes = changedFiles(root, base, target)
  const specs = changes.filter(file => canonicalSpec.test(file.path))
  if (!specs.length) return
  const scope = new Set(specs.map(file => file.path.slice(canonicalPrefix.length)))
  const added = new Set(changes.filter(file => file.status === 'A').map(file => file.path))
  const files = new Set(splitPaths(target
    ? git(root, 'ls-tree', '-r', '--name-only', '-z', target, '--', 'openspec/changes')
    : git(root, 'ls-files', '-z', '--', 'openspec/changes')))
  const deltas = new Map<string, Delta[]>()
  const read = (path: string, revision?: string) => git(root, 'show', `${revision ?? ''}:${path}`)
  for (const path of files) {
    const match = deltaSpec.exec(path)
    if (!match) continue
    const [, directory, archive, capability] = match
    if (!scope.has(capability) || (archive && !added.has(path))) continue
    const syntax = new Graph()
    const spec = parseSpec(path, read(path, target), syntax, !!archive)
    if (syntax.issues.length) continue
    const manifest = `${directory}/trace.yaml`
    let trace: Trace | undefined
    if (files.has(manifest)) {
      try {
        trace = parseYaml(manifest, read(manifest, target), traceSchema)
      } catch (error) {
        graph.issue((error as Error).message, { path: manifest })
      }
    }
    const candidates = deltas.get(capability) ?? []
    candidates.push({ ...spec, trace })
    deltas.set(capability, candidates)
  }

  for (const { status, path } of specs) {
    // Parsing the checked revisions keeps the decision independent of unstaged edits.
    const readRequirements = (diagnostics: Graph, revision?: string) => new Map(parseSpec(path, read(path, revision), diagnostics)
      .requirements.map(requirement => [requirement.id, requirement]))
    const before = status === 'A' ? new Map<string, Requirement>() : readRequirements(new Graph(), base)
    const after = status === 'D' ? new Map<string, Requirement>() : readRequirements(graph, target)
    const candidates = deltas.get(path.slice(canonicalPrefix.length)) ?? []
    for (const id of new Set([...before.keys(), ...after.keys()])) {
      checkRequirement(graph, candidates, before.get(id), after.get(id))
    }
  }
}

export function checkSpecDrift(project: Project, base?: string) {
  const revision = head(project.root)
  if (!revision) return
  const previous = comparisonBase(project.root, revision, base)
  if (!previous) return
  const start = base ? git(project.root, 'merge-base', previous, revision).trim() : previous
  compareSpecs(project.root, project.graph, start, revision)
}

export function checkStagedSpecDrift(root: string, project: Project) {
  const previous = head(root)
  if (previous) compareSpecs(root, project.graph, previous)
}
