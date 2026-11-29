export const kinds = [
  'milestone', 'domain', 'decision', 'requirement', 'scenario', 'capability', 'component',
  'relation', 'change', 'task', 'test', 'commit', 'file',
] as const

export type Kind = typeof kinds[number]
export type Key = `${Kind}:${string}`
export type Source = { path: string; line?: number }
export type Node = {
  key: Key
  kind: Kind
  id: string
  title: string
  source?: Source
  archived?: boolean
  completed?: boolean
  description?: string
  architectureName?: string
  architectureTraceId?: string
  weight?: number
  optional?: boolean
}
export type Edge = { from: Key; type: string; to: Key }
export type Issue = { severity: 'error' | 'warning'; source?: Source; message: string }

export function key(kind: Kind, id: string): Key {
  return `${kind}:${id}`
}

export class Graph {
  nodes = new Map<Key, Node>()
  edges: Edge[] = []
  issues: Issue[] = []
  private outgoing = new Map<Key, Edge[]>()
  private incoming = new Map<Key, Edge[]>()
  private edgeKeys = new Set<string>()

  add(kind: Kind, id: string, title: string, fields: Omit<Partial<Node>, 'key' | 'kind' | 'id' | 'title'> = {}) {
    const node = { ...fields, key: key(kind, id), kind, id, title }
    const previous = this.nodes.get(node.key)
    if (previous) {
      this.issue(`Duplicate ${node.key}${previous.source ? ' (first seen at ' + formatSource(previous.source) + ')' : ''}`, fields.source)
      return previous
    }
    this.nodes.set(node.key, node)
    return node
  }

  link(from: Key, type: string, to: Key) {
    const signature = JSON.stringify([from, type, to])
    if (this.edgeKeys.has(signature)) return
    this.edgeKeys.add(signature)
    const edge = { from, type, to }
    this.edges.push(edge)
    this.outgoing.set(from, [...(this.outgoing.get(from) ?? []), edge])
    this.incoming.set(to, [...(this.incoming.get(to) ?? []), edge])
  }

  out(from: Key, type?: string) {
    return (this.outgoing.get(from) ?? []).filter(edge => !type || edge.type === type).map(edge => edge.to)
  }

  in(to: Key, type?: string) {
    return (this.incoming.get(to) ?? []).filter(edge => !type || edge.type === type).map(edge => edge.from)
  }

  issue(message: string, source?: Source, severity: Issue['severity'] = 'error') {
    this.issues.push({ message, source, severity })
  }

  of(kind: Kind) {
    return [...this.nodes.values()].filter(node => node.kind === kind)
  }

  validateDependencies() {
    const visited = new Set<Key>()
    const visiting = new Set<Key>()
    const path: Key[] = []
    const visit = (task: Key) => {
      if (visiting.has(task)) {
        this.issue('Task dependency cycle: ' + [...path.slice(path.indexOf(task)), task].join(' → '),
          this.nodes.get(task)?.source)
        return
      }
      if (visited.has(task)) return
      visiting.add(task)
      path.push(task)
      for (const dependency of this.out(task, 'depends_on')) visit(dependency)
      path.pop()
      visiting.delete(task)
      visited.add(task)
    }
    for (const task of this.of('task')) visit(task.key)
  }
}

export function formatSource(source: Source) {
  return source.line ? `${source.path}:${source.line}` : source.path
}
