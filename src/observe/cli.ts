import { parseArgs } from 'node:util'
import { realpathSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { openStore, register, scan, timeline } from './store.ts'
import type { Repo } from './store.ts'

export async function observe(args: string[]) {
  const { positionals: [action,path], values: v } = parseArgs({ args, allowPositionals: true, options: {
    until:{type:'string'}, ref:{type:'string'}, repo:{type:'string'}, once:{type:'boolean'}, json:{type:'boolean'}
  }})
  if (!action || action === 'help') {
    console.log('observe add DIR [--ref refs/heads/main] | timeline --repo ID [--until SEQ] | status | scan | daemon [--once] [--repo ID]')
    return 0
  }
  const root = action === 'add' ? realpathSync(path) : undefined
  const db = openStore(root)
  try {
    if (root) {
      const repo = scan(db,register(db,root,v.ref))
      console.log(JSON.stringify(repo))
      return repo.health === 'ok' ? 0 : 1
    }
    do {
      const repos = db.prepare('SELECT * FROM repos WHERE (? IS NULL OR id=?) ORDER BY id')
        .all(v.repo ?? null,v.repo ?? null) as Repo[]
      if (v.repo && !repos.length) throw Error('Unknown repository')
      if (action==='timeline' && v.repo) {
        console.log(JSON.stringify(timeline(db,v.repo,v.until ? Number(v.until) : undefined)))
        return 0
      }
      if (!['status','scan','daemon'].includes(action)) throw Error('Unknown observation command')
      const rows = action === 'status' ? repos : repos.map(repo => scan(db,repo))
      if (action !== 'daemon' || v.once) {
        console.log(JSON.stringify(rows))
        return rows.some(row => row.health !== 'ok') ? 1 : 0
      }
      await delay(30000)
    } while (true)
  } finally { db.close() }
}
