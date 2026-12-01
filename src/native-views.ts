import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, stat, utimes } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'
import { LikeC4 } from 'likec4'
import { declarationKey } from './architecture.ts'
import type { WorkspaceEntry } from './architecture-workspace.ts'
import { materializeWorkspace, privateArchitectureDirectory, workspaceEntries } from './architecture-workspace.ts'
import { atomicWrite, entries, exists, prepareState } from './files.ts'
import type { Project } from './project.ts'
import { reportContext } from './report.ts'
import { matches, snapshot } from './evidence.ts'
import type { Report, State } from './report.ts'

const palette: Record<State, string> = {
  planned: 'gray', blocked: 'purple', 'in-progress': 'blue',
  implemented: 'indigo', verified: 'green', failed: 'red',
}
const quoted = (value: string) => JSON.stringify(value.replace(/[\r\n]/g, ' '))
const digest = (value: string) => createHash('sha256').update(value).digest('hex')
type Projection = { id: string; progress: boolean; report: Report; title: string }

function renderView(view: Projection) {
  const lines = [`  view ${view.id} {`, `    title ${quoted(view.title)}`]
  const nodes = new Map(view.report.nodes.map(node => [node.key, node]))
  const components = view.report.nodes.filter(node => node.kind === 'component' && node.architectureName)
  if (!components.length) lines.push('    include *', '    exclude *')
  for (const component of components) lines.push(`    include ${component.architectureName}`)
  lines.push('    exclude * -> *')
  for (const relation of view.report.nodes.filter(node => node.kind === 'relation')) {
    const endpoint = (type: string) => nodes.get(view.report.edges.find(edge =>
      edge.from === relation.key && edge.type === type)?.to!)?.architectureName
    const from = endpoint('source')
    const to = endpoint('target')
    if (!from || !to) continue
    const matcher = relation.architectureTraceId ? ` where metadata.traceId is ${quoted(relation.architectureTraceId)}`
      : ' where not metadata.traceId'
    const status = relation.state ?? 'planned'
    lines.push(`    include ${from} -> ${to}${matcher} with {`, '      multiple true')
    if (view.progress && relation.architectureTraceId) {
      lines.push(`      color ${palette[status]}`, `      title ${quoted(relation.title + ' · ' + status)}`, '      line solid')
    }
    lines.push('    }')
  }
  if (view.progress) {
    for (const component of components) {
      const state = component.state ?? 'planned'
      lines.push(`    style ${component.architectureName} {`, `      color ${palette[state]}`,
        `      notation ${quoted(state)}`, '    }')
    }
  }
  return [...lines, '  }'].join('\n')
}

async function generationKey(folder: string, inputs: WorkspaceEntry[], source: string, model: string) {
  // Include the layout format so older caches without edge trace keys get rebuilt.
  const hash = createHash('sha256').update(JSON.stringify([2, model, source]))
  for (const { path, link, directory } of inputs) {
    hash.update(JSON.stringify([path, link, directory]))
    if (!link) hash.update(createHash('sha256').update(await readFile(join(folder, path))).digest())
  }
  return hash.digest('hex')
}

async function expireGenerations(parent: string, current: string, cutoff = Date.now() - 24 * 60 * 60 * 1000) {
  for (const entry of await entries(parent)) {
    if (!entry.isDirectory() || !/^[a-f0-9]{64}$/.test(entry.name) || entry.name === current) continue
    const path = join(parent, entry.name)
    const info = await stat(path).catch(error => {
      if (error.code !== 'ENOENT') throw error
    })
    if (info && info.mtimeMs < cutoff && await exists(join(path, 'project-trace-layouts.json'))) {
      await rm(path, { force: true, recursive: true })
    }
  }
}

export async function nativeViews(project: Project, full?: Report, captured?: Awaited<ReturnType<typeof reportContext>>) {
  const architecture = project.architecture
  if (!architecture) throw new Error('A valid LikeC4 architecture is required for native views')
  const report = captured ?? await reportContext(project)
  const base = report()
  if (full && !matches(full.snapshot, base.snapshot)) throw new Error('The checkout changed while computing native views')
  const scoped = project.graph.of('milestone').map(node => ({ node, report: report(node.id) }))
  const definitions: Projection[] = [
    { id: 'projectTraceTarget', progress: false, report: base, title: 'Project Trace · Target architecture' },
    { id: 'projectTraceProgress', progress: true, report: base, title: 'Project Trace · Development progress' },
    ...scoped.flatMap(({ node, report }) => {
      const suffix = node.id.replace(/[^A-Za-z0-9]/g, '_') + '_' + digest(node.id).slice(0, 6)
      return [
        { id: 'projectTraceScope_' + suffix, progress: false, report, title: `Project Trace · ${node.id} architecture` },
        { id: 'projectTraceProgress_' + suffix, progress: true, report, title: `Project Trace · ${node.id} progress` },
      ]
    }),
  ]
  for (const view of definitions) {
    if (architecture.viewIds.includes(view.id)) throw new Error(`LikeC4 view ${view.id} is reserved by Project Trace`)
  }
  const source = '// Generated by Project Trace\nviews {\n' + definitions.map(renderView).join('\n') + '\n}\n'
  const state = join(await prepareState(project.root), 'likec4')
  // A native LikeC4 scan of the repository must never discover its own output.
  const parent = architecture.modelFiles ? join(privateArchitectureDirectory(project.root), 'likec4') : state
  const sourceRelative = relative(architecture.folder, architecture.projectFolder)
  if (sourceRelative.split(sep).includes('..')) throw new Error('Selected LikeC4 project is outside the architecture workspace')
  const inputs = await workspaceEntries(architecture.folder, architecture.modelFiles, sourceRelative)
  const generation = await generationKey(architecture.folder, inputs, source, architecture.modelDigest)
  const folder = join(parent, generation)
  const filename = 'project-trace-views.generated.c4'
  const projectionPath = join(sourceRelative, filename)
  if (await exists(join(architecture.folder, projectionPath))) {
    throw new Error(`LikeC4 source includes the reserved generated filename ${filename}`)
  }
  if (!await exists(join(folder, projectionPath))) {
    const stage = join(parent, '.build-' + randomUUID())
    await mkdir(parent, { recursive: true })
    try {
      await materializeWorkspace(architecture.folder, stage, inputs)
      if (await generationKey(stage, inputs, source, architecture.modelDigest) !== generation) {
        throw new Error('Architecture inputs changed while building native views. Retry the command.')
      }
      await atomicWrite(join(stage, projectionPath), source)
      const c4 = await LikeC4.fromWorkspace(stage, { logger: false, printErrors: false })
      try {
        const errors = c4.getErrors()
        if (errors.length) throw new Error(errors.map(error => error.message).join('\n'))
        const views = await c4.layoutedModel(architecture.name)
        const traceKeys = new Map<string, string>()
        for (const relation of views.relationships()) {
          const traceId = relation.getMetadata('traceId')
          if (typeof traceId === 'string') {
            traceKeys.set(relation.id, 'relation:' + traceId)
            continue
          }
          const located = c4.languageServices.locate({ relation: relation.id, projectId: architecture.name })
          const declaration = declarationKey(stage, located)
          const key = declaration && architecture.untaggedRelations.get(declaration)
          if (key) traceKeys.set(relation.id, key)
        }
        const layout = definitions.map(view => {
          const diagram = views.view(view.id).$layouted
          const edges = diagram.edges.map(edge => ({ ...edge,
            traceRelations: edge.relations.flatMap(id => traceKeys.get(id) ?? []),
          }))
          return { id: view.id, milestone: view.report.milestone, progress: view.progress, diagram: { ...diagram, edges } }
        })
        await atomicWrite(join(stage, 'project-trace-layouts.json'), JSON.stringify(layout) + '\n')
      } finally {
        await c4.dispose()
      }
      if (!matches(base.snapshot, await snapshot(project.root))) throw new Error('The checkout changed while building native views')
      await rename(stage, folder).catch(async error => {
        if (!await exists(join(folder, projectionPath))) throw error
      })
    } finally {
      await rm(stage, { force: true, recursive: true })
    }
  }
  const result = {
    workspace: folder,
    project: architecture.name,
    source: join(folder, projectionPath),
    layouts: join(folder, 'project-trace-layouts.json'),
    views: definitions.map(({ id, title, progress, report }) => ({ id, title, progress, milestone: report.milestone })),
  }
  const index = join(state, 'current.json')
  const data = JSON.stringify(result, null, 2) + '\n'
  const now = new Date()
  await utimes(folder, now, now)
  if (!await exists(index) || await readFile(index, 'utf8') !== data) await atomicWrite(index, data)
  // A switch from a subdirectory model can leave earlier generations inside
  // the newly selected source root. Retire them after publishing the replacement.
  if (parent !== state) await expireGenerations(state, '', Infinity)
  await expireGenerations(parent, generation)
  return result
}
