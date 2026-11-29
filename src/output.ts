import { join } from 'node:path'
import { atomicWrite, prepareState } from './files.ts'
import type { Key, Kind } from './graph.ts'
import type { Report, State } from './report.ts'
import { nativeViews } from './native-views.ts'
import type { Project } from './project.ts'
import { matrix, matrixCsv } from './matrix.ts'

export const colors: Record<State, string> = {
  planned: '#64748b', blocked: '#7c3aed', 'in-progress': '#2563eb',
  implemented: '#0369a1', verified: '#15803d', failed: '#b91c1c',
}

export function inspect(report: Report, kind: Kind, id: string, depth: number) {
  const node = report.nodes.find(node => node.kind === kind && node.id === id)
  if (!node) throw new Error(`Unknown ${kind} ${id}`)
  const related = new Set<Key>([node.key])
  let current = [node.key]
  for (let index = 0; index < depth; index++) {
    const next: Key[] = []
    for (const edge of report.edges) {
      let to: Key
      if (current.includes(edge.from)) to = edge.to
      else if (current.includes(edge.to)) to = edge.from
      else continue
      if (!related.has(to)) {
        related.add(to)
        next.push(to)
      }
    }
    current = next
    if (!current.length) break
  }
  return {
    node,
    related: report.nodes.filter(item => item.key !== node.key && related.has(item.key)),
    edges: report.edges.filter(edge => related.has(edge.from) && related.has(edge.to)),
  }
}

function label(value: string) {
  return value.replace(/["<>&#|\[\]{}\n\r]/g, char => `#${char.charCodeAt(0)};`)
}

export function architectureDiagram(report: Report, progress = false) {
  const components = report.nodes.filter(node => node.kind === 'component')
  const ids = new Map(components.map((node, index) => [node.key, 'n' + index]))
  const lines = ['flowchart LR']
  for (const node of components) {
    lines.push(`  ${ids.get(node.key)}["${label(node.title)}"]${progress ? ':::' + (node.state ?? 'planned') : ''}`)
  }
  let relationIndex = 0
  for (const relation of report.nodes.filter(node => node.kind === 'relation')) {
    const source = report.edges.find(edge => edge.from === relation.key && edge.type === 'source')
    const target = report.edges.find(edge => edge.from === relation.key && edge.type === 'target')
    if (!source || !target || !ids.has(source.to) || !ids.has(target.to)) continue
    const status = relation.state ?? 'planned'
    lines.push(`  ${ids.get(source.to)} -->|"${label(relation.title)}${progress ? ' · ' + status : ''}"| ${ids.get(target.to)}`)
    if (progress) lines.push(`  linkStyle ${relationIndex} stroke:${colors[status]},stroke-width:2px`)
    relationIndex++
  }
  if (progress) {
    for (const [state, color] of Object.entries(colors)) {
      lines.push(`  classDef ${state} fill:#fff,stroke:${color},stroke-width:2px,color:#0f172a`)
    }
  }
  return lines.join('\n') + '\n'
}

export function dependencyDiagram(report: Report) {
  const tasks = report.nodes.filter(node => node.kind === 'task')
  const ids = new Map(tasks.map((task, index) => [task.key, 't' + index]))
  const lines = ['flowchart LR', ...tasks.map(task =>
    `  ${ids.get(task.key)}["${label(task.id + ' ' + task.title)}"]`)]
  for (const edge of report.edges) {
    if (edge.type === 'depends_on' && ids.has(edge.from) && ids.has(edge.to)) {
      lines.push(`  ${ids.get(edge.to)} --> ${ids.get(edge.from)}`)
    }
  }
  return lines.join('\n') + '\n'
}

export async function sync(root: string, report: Report) {
  const folder = await prepareState(root)
  const file = join(folder, 'index.json')
  const database = join(folder, 'index.sqlite')
  const { writeIndex } = await import('./index-store.ts')
  await Promise.all([
    atomicWrite(file, JSON.stringify(report, null, 2) + '\n'),
    writeIndex(database, report),
    atomicWrite(join(folder, 'traceability-matrix.csv'), matrixCsv(matrix(report))),
    atomicWrite(join(folder, 'architecture.mmd'), architectureDiagram(report)),
    atomicWrite(join(folder, 'progress.mmd'), architectureDiagram(report, true)),
    atomicWrite(join(folder, 'tasks.mmd'), dependencyDiagram(report)),
  ])
  return file
}

export async function syncProject(project: Project, report: Report) {
  const [index, native] = await Promise.all([sync(project.root, report), nativeViews(project, report)])
  return { index, database: join(project.root, '.project-trace/index.sqlite'), native }
}
