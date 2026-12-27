import { DatabaseSync } from 'node:sqlite'
import { existsSync, mkdirSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve, sep } from 'node:path'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'

export type Repo = { id: string; root: string; ref: string; head: string | null; checked: string | null; health: string }
export function git(root: string, ...args: string[]) {
  return execFileSync('git', ['--no-optional-locks', '-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null',
    '-c', 'diff.external=', ...args], {
    cwd: root, timeout: 15000, maxBuffer: 16 << 20, encoding: 'utf8', stdio: ['ignore','pipe','pipe'],
    env: { PATH: process.env.PATH, GIT_NO_LAZY_FETCH: '1', GIT_CONFIG_NOSYSTEM: '1',
      GIT_CONFIG_GLOBAL: '/dev/null', GIT_TERMINAL_PROMPT: '0', GIT_NO_REPLACE_OBJECTS: '1' }
  })
}
function canonical(path: string): string {
  return existsSync(path) ? realpathSync(path) : join(canonical(dirname(path)), path.slice(dirname(path).length))
}
export function openStore(target?: string) {
  const dir = resolve(process.env.PROJECT_TRACE_STATE || join(process.env.XDG_STATE_HOME || join(homedir(), '.local/state'), 'project-trace'))
  const location = canonical(dir)
  if (target && (location === target || location.startsWith(target + sep))) throw Error('Keep state outside the checkout')
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const db = new DatabaseSync(join(dir, 'observe.db'))
  db.exec(`PRAGMA busy_timeout=3000; PRAGMA journal_mode=WAL;
    CREATE TABLE IF NOT EXISTS repos(id TEXT PRIMARY KEY, root TEXT, ref TEXT, head TEXT, checked TEXT,
      health TEXT DEFAULT 'pending', UNIQUE(root,ref));`)
  return db
}
export function register(db: DatabaseSync, root: string, ref?: string) {
  if (realpathSync(git(root,'rev-parse','--show-toplevel').trim()) !== root) throw Error('Use the worktree root')
  if (!ref) {
    try { ref = git(root,'symbolic-ref','-q','HEAD').trim() } catch { ref = 'HEAD' }
  }
  if (ref !== 'HEAD') {
    if (!ref.startsWith('refs/heads/')) throw Error('Expected refs/heads/... or HEAD')
    git(root,'check-ref-format',ref)
  }
  db.prepare('INSERT OR IGNORE INTO repos(id,root,ref) VALUES(?,?,?)').run(randomUUID(),root,ref)
  return db.prepare('SELECT * FROM repos WHERE root=? AND ref=?').get(root,ref) as Repo
}
export function revision(repo: Repo) {
  try { return git(repo.root,'rev-parse','--verify',repo.ref+'^{commit}').trim() }
  catch {
    if (!git(repo.root,'for-each-ref','--count=1').trim() &&
      git(repo.root,'symbolic-ref','HEAD').trim() === repo.ref) return null
    throw Error('Ref unavailable')
  }
}
export function scan(db: DatabaseSync, repo: Repo) {
  const now = new Date().toISOString()
  try {
    const head = revision(repo)
    db.prepare("UPDATE repos SET head=?,checked=?,health='ok' WHERE id=?").run(head,now,repo.id)
  } catch {
    db.prepare("UPDATE repos SET health='stale' WHERE id=?").run(repo.id)
  }
  return db.prepare('SELECT * FROM repos WHERE id=?').get(repo.id) as Repo
}
