import { randomUUID } from 'node:crypto'
import { rename, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { Report } from './report.ts'

export async function writeIndex(path: string, report: Report) {
  const temporary = join(dirname(path), '.index-' + randomUUID() + '.sqlite')
  try {
    const db = new DatabaseSync(temporary)
    try {
      db.exec(`
        PRAGMA foreign_keys = ON;
        PRAGMA user_version = 1;
        CREATE TABLE metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL);
        CREATE TABLE entities (key TEXT PRIMARY KEY, kind TEXT NOT NULL, id TEXT NOT NULL, title TEXT NOT NULL,
          state TEXT, document TEXT NOT NULL, UNIQUE(kind, id));
        CREATE TABLE links (source TEXT NOT NULL REFERENCES entities(key), type TEXT NOT NULL,
          target TEXT NOT NULL REFERENCES entities(key), PRIMARY KEY(source, type, target));
        CREATE INDEX links_by_target ON links(target, type, source);
        CREATE TABLE coverage (requirement TEXT PRIMARY KEY REFERENCES entities(key), document TEXT NOT NULL);
        BEGIN;`)
      const metadata = db.prepare('INSERT INTO metadata VALUES (?, ?)')
      metadata.run('snapshot', JSON.stringify(report.snapshot))
      metadata.run('milestone', JSON.stringify(report.milestone))
      metadata.run('progress', JSON.stringify(report.progress))
      const entity = db.prepare('INSERT INTO entities VALUES (?, ?, ?, ?, ?, ?)')
      for (const node of report.nodes) entity.run(node.key, node.kind, node.id, node.title, node.state ?? null, JSON.stringify(node))
      const link = db.prepare('INSERT INTO links VALUES (?, ?, ?)')
      for (const edge of report.edges) link.run(edge.from, edge.type, edge.to)
      const coverage = db.prepare('INSERT INTO coverage VALUES (?, ?)')
      for (const row of report.coverage) coverage.run(row.requirement.key, JSON.stringify(row))
      db.exec('COMMIT;')
    } finally {
      db.close()
    }
    await rename(temporary, path)
  } finally {
    await rm(temporary, { force: true })
  }
}
