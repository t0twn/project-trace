import { createHash } from 'node:crypto'
import { existsSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { agentSessions } from '../agents.ts'
import { git, record, revision } from './store.ts'
import type { Repo } from './store.ts'

function imports(repo: Repo) {
  if (!repo.head) return []
  let lines: string
  try {
    lines = git(
      repo.root,
      'grep',
      '--no-textconv',
      '-I',
      '-z',
      '-E',
      '^[[:space:]]*(import |from |export )',
      repo.head,
      '--',
      '*.js',
      '*.ts',
      '*.tsx',
      '*.jsx',
      '*.py',
    )
  } catch (error) {
    if ((error as { status: number }).status === 1) return []
    throw error
  }
  const edges = new Map<string, { file: string; module: string }>()
  for (const line of lines.split('\n')) {
    const [path, code] = line.split('\0')
    if (!code) continue
    const file = path.slice(repo.head.length + 1)
    const module = file.endsWith('.py')
      ? code.match(/^\s*(?:import|from)\s+([\w.]+)/)?.[1]
      : code.match(/(?:from\s*|import\s*)['"]([@.\w/-]+)['"]/)?.[1]
    if (module) edges.set(JSON.stringify([file, module]), { file, module })
  }
  return [...edges.values()]
}
async function agents(repo: Repo) {
  for (const path of [join(repo.root, '.project-trace'), join(repo.root, '.project-trace', 'activity')]) {
    if (existsSync(path) && realpathSync(path) !== path) throw Error('External activity path')
    if (!existsSync(path)) return null
  }
  return (await agentSessions(repo.root)).map((s) => ({
    session: createHash('sha256')
      .update(JSON.stringify([repo.id, s.client, s.session, s.agent]))
      .digest('hex')
      .slice(0, 20),
    client: s.client,
    state: s.state,
    lastSeen: s.lastSeen,
    task: s.task,
  }))
}
function workspace(repo: Repo) {
  if (!repo.head || git(repo.root, 'rev-parse', 'HEAD').trim() !== repo.head) throw Error('Different checkout')
  const paths = git(
    repo.root,
    'diff',
    '--no-ext-diff',
    '--no-textconv',
    '--ignore-submodules=all',
    '--name-only',
    '-z',
    repo.head,
  )
  if (git(repo.root, 'rev-parse', 'HEAD').trim() !== repo.head) throw Error('Checkout changed')
  return paths.split('\0').filter(Boolean)
}
export function latest(db: DatabaseSync, id: string, kind: string) {
  const row = db
    .prepare('SELECT seq,at,data FROM events WHERE repo=? AND kind=? ORDER BY seq DESC LIMIT 1')
    .get(id, kind)
  return row ? { seq: Number(row.seq), at: String(row.at), data: JSON.parse(String(row.data)) } : null
}
export async function collect(
  db: DatabaseSync,
  repo: Repo,
  options: { architecture?: boolean; agents?: boolean; workspace?: boolean },
) {
  if (repo.health !== 'ok') return
  for (const [name, read] of Object.entries({ architecture: imports, agents, workspace })) {
    if (!options[name as keyof typeof options]) continue
    const last = latest(db, repo.id, name)
    if (name === 'architecture' && last?.data.head === repo.head && last?.data.state === 'ok') continue
    let data
    try {
      const items = await read(repo)
      if (revision(repo) !== repo.head) throw Error('Ref moved')
      data = { head: repo.head, state: items === null ? 'unavailable' : 'ok', items }
    } catch {
      data = { head: repo.head, state: 'unavailable', items: null }
    }
    if (JSON.stringify(last?.data) !== JSON.stringify(data)) record(db, repo.id, name, data)
  }
}
