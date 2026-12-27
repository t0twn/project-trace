import { z } from 'zod'
import type { DatabaseSync } from 'node:sqlite'
import { milestoneSnapshot } from '../snapshot.ts'
import { record, revision } from './store.ts'
import type { Repo } from './store.ts'

const label = z.string().regex(/^[a-zA-Z0-9._:/-]{1,128}$/)
const check = z.strictObject({
  source: label,
  run: label,
  attempt: z.number().int().positive(),
  environment: label,
  test: label,
  sha: z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/),
  result: z.enum(['passed', 'failed', 'skipped', 'cancelled']),
})
export function ingestCheck(db: DatabaseSync, repo: Repo, input: unknown) {
  const data = check.parse(input)
  const key = JSON.stringify([data.source, data.run, data.attempt, data.environment, data.test])
  db.exec('BEGIN IMMEDIATE')
  try {
    db.exec('CREATE TABLE IF NOT EXISTS receipts(repo TEXT, token TEXT, payload TEXT, PRIMARY KEY(repo,token))')
    const receipt = db.prepare('SELECT payload FROM receipts WHERE repo=? AND token=?').get(repo.id, key)
    if (!receipt) {
      db.prepare('INSERT INTO receipts VALUES(?,?,?)').run(repo.id, key, JSON.stringify(data))
      record(db, repo.id, 'check.reported', data)
    } else if (receipt.payload !== JSON.stringify(data)) throw Error('Conflicting attempt')
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

export function checks(db: DatabaseSync, repo: Repo, until = Number.MAX_SAFE_INTEGER) {
  const rows = db
    .prepare("SELECT seq,data FROM events WHERE repo=? AND kind='check.reported' AND seq<=? ORDER BY seq")
    .all(repo.id, until) as { seq: number; data: string }[]
  const latest = new Map<string, z.infer<typeof check> & { seq: number }>()
  for (const row of rows) {
    const data = check.parse(JSON.parse(row.data))
    const key = JSON.stringify([data.source, data.run, data.test, data.environment])
    if ((latest.get(key)?.attempt ?? 0) < data.attempt) latest.set(key, { ...data, seq: row.seq })
  }
  return [...latest.values()].map((item) => ({
    ...item,
    revision_match: repo.health === 'ok' && repo.head === item.sha,
  }))
}

// Explicitly opted-in trusted checkouts only. Never mirror commands, logs or decisions.
export async function bridge(db: DatabaseSync, repo: Repo, milestone: string) {
  const snapshot = await milestoneSnapshot(repo.root, milestone)
  if (!snapshot.changed || snapshot.report.snapshot.commit !== revision(repo))
    throw Error('Different checkout revision')
  const { report, cursor } = snapshot
  const data = {
    milestone,
    cursor,
    version: report.snapshot,
    diagnostics: snapshot.exit_codes.report,
    nodes: report.nodes.map((n) => ({ key: n.key, state: n.state, result: n.evidence?.result })),
    edges: report.edges,
  }
  record(db, repo.id, 'formal.observed', data)
  return data
}
