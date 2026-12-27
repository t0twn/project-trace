import { commits } from './changes.ts'
import { DatabaseSync } from 'node:sqlite'
import { existsSync, lstatSync, mkdirSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve, sep } from 'node:path'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'

export type Repo = {
  id: string
  root: string
  ref: string
  head: string | null
  checked: string | null
  health: string
}
export function git(root: string, ...args: string[]) {
  return execFileSync(
    'git',
    [
      '--no-optional-locks',
      '-c',
      'core.fsmonitor=false',
      '-c',
      'core.hooksPath=/dev/null',
      '-c',
      'diff.external=',
      ...args,
    ],
    {
      cwd: root,
      timeout: 15000,
      maxBuffer: 16 << 20,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        PATH: process.env.PATH,
        GIT_NO_LAZY_FETCH: '1',
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_CONFIG_GLOBAL: '/dev/null',
        GIT_TERMINAL_PROMPT: '0',
        GIT_NO_REPLACE_OBJECTS: '1',
      },
    },
  )
}
function canonical(path: string): string {
  return existsSync(path) ? realpathSync(path) : join(canonical(dirname(path)), basename(path))
}
export function openStore(target?: string) {
  const dir = resolve(
    process.env.PROJECT_TRACE_STATE ||
      join(process.env.XDG_STATE_HOME || join(homedir(), '.local/state'), 'project-trace'),
  )
  const location = canonical(dir)
  if (target && (location === target || location.startsWith(target + sep)))
    throw Error('Keep state outside the checkout')
  for (let parent = location; ; parent = dirname(parent)) {
    if (existsSync(join(parent, '.git'))) throw Error('Keep state outside the checkout')
    if (parent === dirname(parent)) break
  }
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  for (const suffix of ['', '-wal', '-shm', '-journal']) {
    const path = join(location, 'observe.db' + suffix)
    if (lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink()) throw Error('Unsafe state file')
  }
  const db = new DatabaseSync(join(dir, 'observe.db'))
  db.exec(`PRAGMA busy_timeout=3000; PRAGMA journal_mode=WAL;
    CREATE TABLE IF NOT EXISTS events(seq INTEGER PRIMARY KEY AUTOINCREMENT, repo TEXT, kind TEXT, at TEXT, data TEXT);
    CREATE INDEX IF NOT EXISTS by_repo ON events(repo,seq);
    CREATE TABLE IF NOT EXISTS repos(id TEXT PRIMARY KEY, root TEXT, ref TEXT, head TEXT, checked TEXT,
      health TEXT DEFAULT 'pending', UNIQUE(root,ref));`)
  return db
}
export function register(db: DatabaseSync, root: string, ref?: string) {
  if (realpathSync(git(root, 'rev-parse', '--show-toplevel').trim()) !== root) throw Error('Use the worktree root')
  if (!ref) {
    try {
      ref = git(root, 'symbolic-ref', '-q', 'HEAD').trim()
    } catch {
      ref = 'HEAD'
    }
  }
  if (ref !== 'HEAD') {
    if (!ref.startsWith('refs/heads/')) throw Error('Expected refs/heads/... or HEAD')
    git(root, 'check-ref-format', ref)
  }
  db.prepare('INSERT OR IGNORE INTO repos(id,root,ref) VALUES(?,?,?)').run(randomUUID(), root, ref)
  return db.prepare('SELECT * FROM repos WHERE root=? AND ref=?').get(root, ref) as Repo
}
export function revision(repo: Repo) {
  try {
    return git(repo.root, 'rev-parse', '--verify', repo.ref + '^{commit}').trim()
  } catch {
    if (
      !git(repo.root, 'for-each-ref', '--count=1').trim() &&
      git(repo.root, 'symbolic-ref', 'HEAD').trim() === repo.ref
    )
      return null
    throw Error('Ref unavailable')
  }
}
export function record(db: DatabaseSync, id: string, kind: string, data: unknown) {
  return db
    .prepare('INSERT INTO events(repo,kind,at,data) VALUES(?,?,?,?)')
    .run(id, kind, new Date().toISOString(), JSON.stringify(data)).lastInsertRowid
}
export function timeline(db: DatabaseSync, id: string, until = Number.MAX_SAFE_INTEGER, limit = 100) {
  const rows = db
    .prepare('SELECT seq,kind,at,data FROM events WHERE repo=? AND seq<=? ORDER BY seq DESC LIMIT ?')
    .all(id, until, limit) as { seq: number; kind: string; at: string; data: string }[]
  return rows.map((row) => ({ ...row, data: JSON.parse(row.data) }))
}
function changes(repo: Repo, head: string) {
  const args = repo.head ? [head, '^' + repo.head] : [head]
  const ids = git(repo.root, 'rev-list', '--topo-order', '--max-count=2001', ...args)
    .trim()
    .split('\n')
    .filter(Boolean)
  const files = repo.head
    ? git(repo.root, 'diff', '--no-ext-diff', '--no-textconv', '--name-only', '-z', repo.head, head)
    : git(repo.root, 'ls-tree', '-rz', '--name-only', head)
  const history = commits(repo.root, args)
  const base = repo.head && git(repo.root, 'rev-list', '--count', repo.head, '^' + head).trim()
  return {
    before: repo.head,
    head,
    history,
    net_paths: files.split('\0').filter(Boolean),
    truncated: ids.length > 2000 || git(repo.root, 'rev-parse', '--is-shallow-repository').trim() === 'true',
    removed_from_ref: Number(base),
  }
}
export function scan(db: DatabaseSync, repo: Repo) {
  const now = new Date().toISOString()
  try {
    const head = revision(repo)
    const previous = db.prepare('SELECT * FROM repos WHERE id=?').get(repo.id) as Repo
    const change = head && head !== previous.head ? changes(previous, head) : null
    db.exec('BEGIN IMMEDIATE')
    if (
      revision(repo) !== head ||
      db.prepare('SELECT head FROM repos WHERE id=?').get(repo.id)?.head !== previous.head
    )
      throw Error('Concurrent change')
    if (change) record(db, repo.id, 'ref.observed', change)
    db.prepare("UPDATE repos SET head=?,checked=?,health='ok' WHERE id=?").run(head, now, repo.id)
    db.exec('COMMIT')
  } catch {
    if (db.isTransaction) db.exec('ROLLBACK')
    db.prepare("UPDATE repos SET health='stale' WHERE id=?").run(repo.id)
  }
  return db.prepare('SELECT * FROM repos WHERE id=?').get(repo.id) as Repo
}
