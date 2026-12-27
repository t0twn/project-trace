import type { DatabaseSync } from 'node:sqlite'
import { git, record } from './store.ts'
import type { Repo } from './store.ts'

type Commit = { sha: string; time: number; paths: string[]; parents: string[] }
export function commits(root: string, args: string[]) {
  const fields = git(
    root,
    'log',
    '--format=%x00%H %P %ct',
    '--name-only',
    '-z',
    '--no-renames',
    '--no-ext-diff',
    '--no-textconv',
    '-n',
    '2000',
    ...args,
  ).split('\0')
  const result: Commit[] = []
  let current: Commit | undefined
  for (let i = 0; i < fields.length; i++) {
    if (!fields[i]) {
      if (!fields[i + 1]) continue
      const [sha, ...parents] = fields[++i].split(/ +/)
      current = { sha, time: Number(parents.pop()), parents, paths: [] }
      result.push(current)
    } else if (current) current.paths.push(fields[i].replace(/^\n/, ''))
  }
  return result
}

export function decide(db: DatabaseSync, repo: Repo, sha: string, target: string, choice: string) {
  if (
    !/^(idea|requirement|task):[\w.-]{1,100}$/.test(target) ||
    !['confirm', 'reject', 'suggest'].includes(choice)
  )
    throw Error('Invalid link')
  const rows = db.prepare("SELECT data FROM events WHERE repo=? AND kind='ref.observed'").iterate(repo.id)
  if (!Array.from(rows).some((row) => JSON.parse(String(row.data)).history.some((c: Commit) => c.sha === sha)))
    throw Error('Unknown commit')
  return record(db, repo.id, 'link.' + choice, { sha, target })
}

export function matrix(db: DatabaseSync, id: string) {
  const links = new Map<string, { sha: string; target: string; choice: string; seq: number }>()
  const recent = new Map<string, Commit>()
  const rows = db
    .prepare(
      "SELECT seq,kind,data FROM events WHERE repo=? AND (kind LIKE 'link.%' OR kind='ref.observed') ORDER BY seq DESC",
    )
    .iterate(id)
  for (const row of rows) {
    if (row.kind === 'ref.observed') {
      if (recent.size >= 200) continue
      const data = JSON.parse(String(row.data))
      for (const c of data.history as Commit[]) {
        if (!recent.has(c.sha) && recent.size < 200) recent.set(c.sha, c)
      }
    } else {
      const { sha, target } = JSON.parse(String(row.data))
      const key = sha + '|' + target
      const choice = String(row.kind).slice(5)
      const previous = links.get(key)
      if (!previous || (previous.choice === 'suggest' && choice !== 'suggest'))
        links.set(key, { sha, target, choice, seq: Number(row.seq) })
    }
  }
  const groups: { anchor: string; time: number; paths: string[]; members: { sha: string; reason: string }[] }[] =
    []
  for (const c of recent.values()) {
    const paths = (c.paths ?? []).filter((p) => !/(lock\.|\.lock$|\.min\.|^dist\/)/.test(p))
    const candidates = groups.filter(
      (g) => Math.abs(g.time - c.time) <= 5400 && paths.some((p) => g.paths.includes(p)),
    )
    if (candidates.length === 1)
      candidates[0].members.push({ sha: c.sha, reason: 'shared path within 90 minutes of anchor' })
    else groups.push({ anchor: c.sha, time: c.time, paths, members: [{ sha: c.sha, reason: 'anchor' }] })
  }
  // Link candidates are local observations. Never write inferred links into the formal graph.
  const formal = db
    .prepare("SELECT seq,data FROM events WHERE kind='formal.observed' AND repo=? ORDER BY seq DESC LIMIT 1")
    .get(id)
  const candidates: { sha: string; target: string; reason: string; seq: number }[] = []
  const targets = new Map<string, Map<string, number>>()
  function seed(path: string, target: string, seq: number) {
    const map = targets.get(path) ?? new Map<string, number>()
    map.set(target, seq)
    targets.set(path, map)
  }
  if (formal) {
    const edges = JSON.parse(String(formal.data)).edges as { type: string; from: string; to: string }[]
    const requirements = new Map<string, string[]>()
    for (const edge of edges)
      if (edge.type === 'implements' && edge.to.startsWith('requirement:'))
        requirements.set(edge.from, [...(requirements.get(edge.from) ?? []), edge.to])
    for (const edge of edges)
      if (edge.type === 'touches' && edge.from.startsWith('task:'))
        for (const target of requirements.get(edge.from) ?? []) seed(edge.to.slice(5), target, Number(formal.seq))
  }
  for (const link of links.values())
    if (link.choice === 'confirm')
      for (const path of recent.get(link.sha)?.paths ?? []) seed(path, link.target, link.seq)
  buildCandidates: for (const commit of recent.values()) {
    const seen = new Set<string>()
    for (const path of commit.paths ?? [])
      for (const [target, seq] of targets.get(path) ?? []) {
        if (seen.has(target) || links.has(commit.sha + '|' + target)) continue
        seen.add(target)
        candidates.push({ sha: commit.sha, target, seq, reason: 'shared observed path: ' + path })
        if (candidates.length >= 500) break buildCandidates
      }
  }
  return { groups, candidates, links: [...links.values()] }
}
