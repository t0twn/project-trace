import { createHash } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { model } from './view.ts'

const hash = (data: unknown) => createHash('sha256').update(JSON.stringify(data)).digest('hex')

// Cursor invalidation is scoped to a registered worktree and ref, never a formal milestone.
export function observation(db: DatabaseSync, id: string, since?: string, notify = false) {
  db.exec('BEGIN')
  try {
    const view = model(db, id)
    const scope = { repo_id: id, ref: view.ref }
    const prefix = hash(scope) + '.'
    if (since !== undefined && (!since.startsWith(prefix) || !/^[a-f0-9]{64}$/.test(since.slice(prefix.length))))
      throw Error('Invalid or cross-scope cursor')
    const generation = view.events[0]?.seq ?? 0
    const cursor = prefix + hash(view)
    const envelope = {
      schema: notify ? 'project-trace.observation-event.v1' : 'project-trace.observation.v1',
      scope,
      generation,
      cursor,
      changed: cursor !== since,
    }
    if (notify || !envelope.changed) return envelope
    return {
      ...envelope,
      head: view.head,
      health: view.health,
      scenario_evidence_ratio: null,
      history_complete: false,
      observation: view,
    }
  } finally {
    db.exec('ROLLBACK')
  }
}
