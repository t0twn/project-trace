import { readFile } from 'node:fs/promises'
import { fromMarkdown } from 'mdast-util-from-markdown'
import { gfm } from 'micromark-extension-gfm'
import { gfmFromMarkdown } from 'mdast-util-gfm'
import type { RootContent } from 'mdast'
import { exists } from './files.ts'
import type { Graph, Source } from './graph.ts'
import { portablePath, requirementId, scenarioId, taskId } from './schema.ts'

export function plain(node: { value?: string; children?: readonly unknown[] }): string {
  if (node.value !== undefined) return node.value
  return (node.children ?? []).map(child => plain(child as Parameters<typeof plain>[0])).join('')
}

export async function markdown(file: string) {
  return parse(await readFile(file, 'utf8'))
}

function parse(content: string) {
  return fromMarkdown(content, { extensions: [gfm()], mdastExtensions: [gfmFromMarkdown()] })
}

function source(path: string, node: RootContent): Source {
  return { path, line: node.position?.start.line }
}
function marker(node?: RootContent) {
  return node?.type === 'html' ? /^<!--\s*id:\s*([^\s]+)\s*-->$/.exec(node.value)?.[1] : undefined
}

type SpecNode = { id: string; title: string; source: Source; description: string; parent?: string }
export type Requirement = SpecNode & { operation: string; scenarios: SpecNode[] }

export type RequirementRename = { from: string; to: string; source: Source }

export async function readSpec(root: string, file: string, graph: Graph, archived = false) {
  return parseSpec(portablePath(root, file), await readFile(file, 'utf8'), graph, archived)
}

export function parseSpec(path: string, original: string, graph: Graph, archived = false) {
  const { children } = parse(original)
  const requirements: Requirement[] = []
  const renames: RequirementRename[] = []
  let renameFrom: { title: string; source: Source } | undefined
  const incompleteRename = () => {
    if (renameFrom) graph.issue('RENAMED requirement FROM needs a matching TO', renameFrom.source, archived ? 'warning' : 'error')
    renameFrom = undefined
  }
  let operation = 'CURRENT'
  let requirement: Requirement | undefined
  let block: SpecNode | undefined
  const used = new Set<string>()
  for (const [index, node] of children.entries()) {
    if (node.type === 'heading' && node.depth <= 2) {
      incompleteRename()
      operation = /^(ADDED|MODIFIED|REMOVED|RENAMED) Requirements\s*$/i.exec(plain(node))?.[1]?.toUpperCase() ?? 'CURRENT'
      requirement = block = undefined
    }
    if (operation === 'RENAMED' && (node.type === 'list' || node.type === 'paragraph')) {
      const paragraphs = node.type === 'list' ? node.children.flatMap(item => item.children) : [node]
      for (const paragraph of paragraphs) {
        if (paragraph.type !== 'paragraph') continue
        for (const [offset, line] of plain(paragraph).split('\n').entries()) {
          const pair = /^(FROM|TO):\s*###\s*Requirement:\s*(.+?)\s*$/.exec(line.trim())
          if (!pair) continue
          const location = { path, line: (paragraph.position?.start.line ?? 1) + offset }
          const title = pair[2].replace(/[ \t]+#+$/, '').trim()
          if (pair[1] === 'FROM') {
            incompleteRename()
            renameFrom = { title, source: location }
          } else if (renameFrom) {
            renames.push({ from: renameFrom.title, to: title, source: renameFrom.source })
            renameFrom = undefined
          } else {
            graph.issue('RENAMED requirement TO needs a matching FROM', location, archived ? 'warning' : 'error')
          }
        }
      }
    }
    const heading = node.type === 'heading' ? plain(node) : ''
    const kind = node.type === 'heading' && node.depth === 3 && /^Requirement:\s*/i.test(heading)
      ? 'requirement'
      : node.type === 'heading' && node.depth === 4 && /^Scenario:\s*/i.test(heading) ? 'scenario' : undefined
    if (kind) {
      block = undefined
      if (kind === 'requirement') requirement = undefined
      const id = marker(children[index + 1])
      const location = source(path, node)
      const schema = kind === 'requirement' ? requirementId : scenarioId
      if (!id || !schema.safeParse(id).success) {
        graph.issue(`Expected a stable ${kind} ID comment immediately after the heading`, location,
          archived ? 'warning' : 'error')
        continue
      }
      if (used.has(id)) {
        graph.issue(`Duplicate ${kind} ID ${id}`, location, archived ? 'warning' : 'error')
        continue
      }
      used.add(id)
      const record = { id, title: heading.slice(heading.indexOf(':') + 1).trim(), source: location, description: '' }
      if (kind === 'requirement') {
        requirement = { ...record, operation, scenarios: [] }
        requirements.push(requirement)
        block = requirement
      } else if (requirement) {
        block = { ...record, parent: requirement.id }
        requirement.scenarios.push(block)
      } else {
        graph.issue(`Scenario ${id} is outside a tracked requirement`, location, archived ? 'warning' : 'error')
      }
    } else if (block && !marker(node) && node.position) {
      block.description += original.slice(node.position.start.offset, node.position.end.offset) + '\n'
    }
  }
  incompleteRename()
  return { requirements, renames }
}

export async function readTasks(root: string, file: string, graph: Graph) {
  return parseTasks(portablePath(root, file), await readFile(file, 'utf8'), graph)
}

export function parseTasks(path: string, content: string, graph: Graph) {
  const { children } = parse(content)
  const tasks: Array<{ id: string; title: string; completed: boolean; source: Source }> = []
  const originalLines = content.split(/\r?\n/)
  for (const list of children) {
    if (list.type !== 'list') continue
    for (const item of list.children) {
      const first = item.children[0]
      if (first?.type !== 'paragraph') continue
      const line = originalLines[(item.position?.start.line ?? 1) - 1]
      const box = /^\s*[-*+]\s+\[([^\]]*)\]/.exec(line)
      if (!box) continue
      // OpenSpec accepts custom checkbox markers that GFM leaves in the paragraph.
      const normalized = plain(first).replace(/^\[[^\]]*\]\s*/, '').trim()
      const record = /^(?:\d+(?:\.\d+)*\.?\s+)?(?:\x60)?(TASK-[\w-]+)(?:\x60)?[\s:–—-]+(.+)$/.exec(normalized)
      const location = source(path, item)
      if (!record || !taskId.safeParse(record[1]).success) {
        graph.issue('Expected a task ID after the checkbox and optional OpenSpec number', location)
        continue
      }
      tasks.push({ id: record[1], title: record[2], completed: /^x$/i.test(box[1].trim()), source: location })
    }
  }
  return tasks
}

export async function readNotes(root: string, glossary: string, decisions: string[], graph: Graph) {
  if (await exists(glossary)) {
    const { children } = await markdown(glossary)
    const path = portablePath(root, glossary)
    for (const [index, node] of children.entries()) {
      const id = marker(children[index + 1])
      if (node.type === 'heading' && id?.startsWith('DOM-')) {
        graph.add('domain', id, plain(node), { source: source(path, node) })
      }
      if (node.type !== 'table') continue
      for (const row of node.children) {
        const [first, second] = row.children
        const id = first && plain(first).trim()
        if (id && /^DOM-[\w-]+$/.test(id) && second) {
          graph.add('domain', id, plain(second).trim(), { source: source(path, node) })
        }
      }
    }
  }
  for (const file of decisions) {
    const { children } = await markdown(file)
    const heading = children.find(node => node.type === 'heading')
    const title = heading ? plain(heading) : ''
    const path = portablePath(root, file)
    const id = marker(children[children.indexOf(heading!) + 1]) ??
      /(?:^|\/)(?:ADR-)?(\d+)(?=-|\.md$)/i.exec(path)?.[1]
    if (id) graph.add('decision', id.startsWith('ADR-') ? id : 'ADR-' + id, title || path, { source: { path } })
  }
}
