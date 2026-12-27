import { analyze } from './semantic.ts'
import { collect } from './sources.ts'
import { decide } from './changes.ts'
import { model } from './view.ts'
import { observation } from './protocol.ts'
import { dashboard } from './view.ts'
import { once } from 'node:events'
import { bridge, ingestCheck, checks } from './evidence.ts'
import { parseArgs } from 'node:util'
import { existsSync, realpathSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { git, openStore, register, scan, timeline } from './store.ts'
import type { Repo } from './store.ts'

export async function observe(args: string[]) {
  const {
    positionals: [action, path],
    values: v,
  } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      model: { type: 'string' },
      architecture: { type: 'boolean' },
      agents: { type: 'boolean' },
      workspace: { type: 'boolean' },
      sha: { type: 'string' },
      target: { type: 'string' },
      choice: { type: 'string' },
      since: { type: 'string' },
      port: { type: 'string' },
      milestone: { type: 'string' },
      until: { type: 'string' },
      ref: { type: 'string' },
      repo: { type: 'string' },
      once: { type: 'boolean' },
      json: { type: 'boolean' },
    },
  })
  if (!action || action === 'help') {
    console.log(
      'observe add DIR [--ref refs/heads/main] | analyze --repo ID --model NAME [--port 8080] | link --sha SHA --target idea:ID --choice suggest/confirm/reject | matrix | snapshot/events --repo ID [--since CURSOR] | serve --repo ID [--port 8788] | bridge --milestone ID | check (stdin) | checks | timeline --repo ID [--until SEQ] | doctor | status | scan [--architecture --agents --workspace] | daemon [--once] [--repo ID]',
    )
    return 0
  }
  const root = action === 'add' ? realpathSync(path) : undefined
  const db = openStore(root)
  try {
    if (root) {
      const repo = scan(db, register(db, root, v.ref))
      console.log(JSON.stringify(repo))
      return repo.health === 'ok' ? 0 : 1
    }
    do {
      const repos = db
        .prepare('SELECT * FROM repos WHERE (? IS NULL OR id=?) ORDER BY id')
        .all(v.repo ?? null, v.repo ?? null) as Repo[]
      if (v.repo && !repos.length) throw Error('Unknown repository')
      if (action === 'doctor') {
        console.log(
          JSON.stringify(
            repos.map((repo) => {
              const hookDir = git(repo.root, 'rev-parse', '--path-format=absolute', '--git-path', 'hooks').trim()
              return {
                id: repo.id,
                health: repo.health,
                checked: repo.checked,
                hooks: ['pre-commit', 'commit-msg', 'post-commit', 'post-checkout', 'post-merge'].filter((h) =>
                  existsSync(hookDir + '/' + h),
                ),
                configuration: [
                  '.codex/hooks.json',
                  '.claude/settings.json',
                  'trace.config.yaml',
                  '.github/workflows',
                ].filter((p) => existsSync(repo.root + '/' + p)),
              }
            }),
          ),
        )
        return 0
      }
      if (v.repo && action === 'analyze') {
        console.log(JSON.stringify(await analyze(db, repos[0], v.model ?? '', Number(v.port ?? 8080))))
        return 0
      }
      if (v.repo && (action === 'matrix' || action === 'link')) {
        if (action === 'link') decide(db, repos[0], v.sha ?? '', v.target ?? '', v.choice ?? '')
        console.log(JSON.stringify(model(db, v.repo).trace))
        return 0
      }
      if (v.repo && (action === 'snapshot' || action === 'events')) {
        console.log(JSON.stringify(observation(db, v.repo, v.since, action === 'events')))
        return 0
      }
      if (action === 'serve' && v.repo) {
        const server = dashboard(db, v.repo).listen(Number(v.port ?? 8788), '127.0.0.1')
        await once(server, 'listening')
        const address = server.address()
        if (address && typeof address !== 'string') console.log('http://127.0.0.1:' + address.port)
        await once(server, 'close')
        return 0
      }
      if (v.repo && ['check', 'checks', 'bridge'].includes(action)) {
        const repo = repos[0]
        if (action === 'bridge') {
          if (!v.milestone) throw Error('Missing --milestone')
          console.log(JSON.stringify(await bridge(db, repo, v.milestone)))
          return 0
        }
        if (action === 'check') {
          let input = ''
          for await (const chunk of process.stdin.setEncoding('utf8')) {
            input += chunk
            if (input.length > 8192) throw Error('Input too large')
          }
          ingestCheck(db, repo, JSON.parse(input))
        }
        console.log(JSON.stringify(checks(db, repo)))
        return 0
      }
      if (action === 'timeline' && v.repo) {
        console.log(JSON.stringify(timeline(db, v.repo, v.until ? Number(v.until) : undefined)))
        return 0
      }
      if (!['status', 'scan', 'daemon'].includes(action)) throw Error('Unknown observation command')
      const rows = action === 'status' ? repos : repos.map((repo) => scan(db, repo))
      if (action !== 'status') for (const repo of rows) await collect(db, repo, v)
      if (action !== 'daemon' || v.once) {
        console.log(JSON.stringify(rows))
        return rows.some((row) => row.health !== 'ok') ? 1 : 0
      }
      await delay(30000)
    } while (true)
  } finally {
    db.close()
  }
}
