import { join } from 'node:path'
import { LikeC4 } from 'likec4'
import { exists } from './files.ts'
import { key } from './graph.ts'
import type { Graph, Source } from './graph.ts'
import { id, portablePath } from './schema.ts'
import type { Config } from './schema.ts'

export async function readArchitecture(root: string, config: Config, graph: Graph) {
  const folder = join(root, config.architecture)
  if (!await exists(folder)) {
    graph.issue('LikeC4 directory does not exist', { path: config.architecture })
    return
  }
  const c4 = await LikeC4.fromWorkspace(folder, { printErrors: false, logger: false })
  try {
    for (const [severity, list] of [['error', c4.getErrors()], ['warning', c4.getWarnings()]] as const) {
      for (const diagnostic of list) {
        graph.issue(diagnostic.message, {
          path: portablePath(root, diagnostic.sourceFsPath),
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
    const fallback: Source = { path: config.architecture }
    const traceId = (value: string | string[] | undefined, generated: string) => {
      if (value === undefined) return generated
      if (id.safeParse(value).success) return value as string
      graph.issue('LikeC4 metadata traceId must be a single stable identifier', fallback)
      return generated
    }
    for (const component of model.elements()) {
      const stable = traceId(component.getMetadata('traceId'), component.id)
      componentIds.set(component.id, stable)
      graph.add('component', stable, component.title, { source: fallback })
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
      const stable = traceId(metadata, relation.id)
      const node = graph.add('relation', stable, relation.title || `${from} → ${to}`, { source: fallback })
      graph.link(node.key, 'source', key('component', from))
      graph.link(node.key, 'target', key('component', to))
      if (metadata === undefined) {
        graph.issue(`Add metadata traceId to ${from} → ${to} to reference it from trace.yaml`, fallback, 'warning')
      }
    }
  } finally {
    await c4.dispose()
  }
}
