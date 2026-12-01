import { createHash } from 'node:crypto'
import { join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { LikeC4 } from 'likec4'
import { rootSourceWorkspace } from './architecture-workspace.ts'
import { exists } from './files.ts'
import { key } from './graph.ts'
import type { Graph, Key, Source } from './graph.ts'
import { id, portablePath } from './schema.ts'
import type { Config } from './schema.ts'

// LikeC4 relation IDs incorporate the workspace URI. The declaration location
// identifies the same relation in the source checkout and its generated copy.
export function declarationKey(folder: string, location: ReturnType<LikeC4['languageServices']['locate']>) {
  if (!location?.uri.startsWith('file:')) return undefined
  const { line, character } = location.range.start
  return JSON.stringify([relative(folder, fileURLToPath(location.uri)), line, character])
}

export async function readArchitecture(root: string, config: Config, graph: Graph) {
  const folder = resolve(root, config.architecture)
  if (!await exists(folder)) {
    graph.issue('LikeC4 directory does not exist', { path: config.architecture })
    return
  }
  const workspace = folder === root ? await rootSourceWorkspace(root) : folder
  const original = (path: string) => join(folder, relative(workspace, path))
  const c4 = await LikeC4.fromWorkspace(workspace, { printErrors: false, logger: false })
  try {
    for (const [severity, list] of [['error', c4.getErrors()], ['warning', c4.getWarnings()]] as const) {
      for (const diagnostic of list) {
        graph.issue(diagnostic.message, {
          path: portablePath(root, original(diagnostic.sourceFsPath)),
          line: diagnostic.range.start.line + 1,
        }, severity)
      }
    }
    if (c4.hasErrors()) return
    if (!c4.documentCount()) {
      graph.issue('No LikeC4 model files were found', { path: config.architecture })
      return
    }
    if (!config.likec4_project && c4.projects().length !== 1) {
      graph.issue('Set likec4_project to select a LikeC4 project', { path: 'trace.config.yaml' })
      return
    }
    const model = await c4.computedModel(config.likec4_project)
    const componentIds = new Map<string, string>()
    const untaggedRelations = new Map<string, Key>()
    const fallback: Source = { path: config.architecture }
    const location = (located: ReturnType<typeof c4.languageServices.locate>): Source => {
      return located && located.uri.startsWith('file:')
        ? { path: portablePath(root, original(fileURLToPath(located.uri))), line: located.range.start.line + 1 }
        : fallback
    }
    const traceId = (value: string | string[] | undefined, generated: string, source: Source) => {
      if (value === undefined) return generated
      if (id.safeParse(value).success) return value as string
      graph.issue('LikeC4 metadata traceId must be a single stable identifier', source)
      return generated
    }
    for (const component of model.elements()) {
      const source = location(c4.languageServices.locate({ element: component.id, projectId: component.projectId }))
      const stable = traceId(component.getMetadata('traceId'), component.id, source)
      componentIds.set(component.id, stable)
      graph.add('component', stable, component.title, { source, architectureName: component.id })
    }
    for (const component of model.elements()) {
      if (component.parent) {
        graph.link(key('component', componentIds.get(component.id)!), 'part_of',
          key('component', componentIds.get(component.parent.id)!))
      }
    }
    for (const relation of model.relationships()) {
      const from = componentIds.get(relation.source.id)!
      const to = componentIds.get(relation.target.id)!
      const metadata = relation.getMetadata('traceId')
      const located = c4.languageServices.locate({ relation: relation.id, projectId: config.likec4_project ?? c4.projects()[0] })
      const source = location(located)
      const stable = traceId(metadata, relation.id, source)
      const node = graph.add('relation', stable, relation.title || `${from} → ${to}`, {
        source, architectureTraceId: typeof metadata === 'string' ? metadata : undefined,
      })
      graph.link(node.key, 'source', key('component', from))
      graph.link(node.key, 'target', key('component', to))
      if (metadata === undefined) {
        const declaration = declarationKey(workspace, located)
        if (declaration) untaggedRelations.set(declaration, node.key)
        graph.issue(`Add metadata traceId to ${from} → ${to} to reference it from trace.yaml`, source, 'warning')
      }
    }
    const name = c4.projects().find(item => item === config.likec4_project) ?? c4.projects()[0]
    const projectFolder = original(c4.languageServices.project(name).folder.fsPath)
    let modelFiles: Set<string> | undefined
    if (folder === root) {
      modelFiles = new Set(c4.documentPaths().map(file => relative(workspace, file)))
      for (const projectId of c4.projects()) {
        const path = c4.projectsManager.getProject(projectId).configUri.fsPath
        if (await exists(path)) modelFiles.add(relative(workspace, path))
      }
    }
    const modelDigest = createHash('sha256').update(JSON.stringify(model.$data).replaceAll(workspace, folder)).digest('hex')
    return { folder, projectFolder, name, modelFiles, modelDigest, untaggedRelations, viewIds: [...model.views()].map(view => String(view.id)) }
  } finally {
    await c4.dispose()
  }
}
