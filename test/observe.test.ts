import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { openStore, register, scan } from '../src/observe/store.ts'

function fixture(t: import('node:test').TestContext) {
  const base = mkdtempSync(join(tmpdir(), 'pt-'))
  const root = join(base, 'repo')
  execFileSync('git', ['init', '-qb', 'main', root])
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.org', ...args], {
      cwd: root,
      encoding: 'utf8',
    }).trim()
  process.env.PROJECT_TRACE_STATE = join(base, 'state')
  const db = openStore(root)
  t.after(() => {
    db.close()
    rmSync(base, { recursive: true, force: true })
    delete process.env.PROJECT_TRACE_STATE
  })
  const commit = (file: string, value: string) => {
    writeFileSync(join(root, file), value)
    git('add', file)
    git('commit', '-qm', 'ordinary work')
    return git('rev-parse', 'HEAD')
  }
  return { root, db, git, commit }
}

test('M1 ordinary empty checkout requires no scaffold or hooks', (t) => {
  const { root, db, commit, git } = fixture(t)
  const repo = register(db, root)
  assert.equal(scan(db, repo).head, null)
  const head = commit('file', 'v1')
  assert.equal(scan(db, repo).head, head)
  assert.equal(register(db, root).id, repo.id)
  assert.equal(git('status', '--porcelain'), '')
  assert.deepEqual(readdirSync(root).sort(), ['.git', 'file'])
  process.env.PROJECT_TRACE_STATE = join(root, 'private')
  assert.throws(() => openStore(root), /outside/)
})

import { timeline } from '../src/observe/store.ts'
test('M2 rewind and repeated transitions survive replay, failures retain last SHA', (t) => {
  const { root, db, commit, git } = fixture(t)
  const r = register(db, root)
  const a = commit('a', '1')
  scan(db, r)
  const b = commit('b', '2')
  scan(db, r)
  scan(db, r)
  assert.equal(timeline(db, r.id).length, 2)
  git('reset', '--hard', a)
  scan(db, r)
  assert.equal(timeline(db, r.id)[0].data.removed_from_ref, 1)
  git('reset', '--hard', b)
  scan(db, r)
  assert.equal(timeline(db, r.id).length, 4)
  assert.deepEqual(timeline(db, r.id, 2)[0].data.net_paths, ['b'])
  git('branch', '-m', 'other')
  assert.equal(scan(db, r).health, 'stale')
  assert.equal(scan(db, r).head, b)
})

import { ingestCheck, checks, bridge } from '../src/observe/evidence.ts'
test('M3 late checks cannot replace retries or bless another revision', async (t) => {
  const { root, db, commit } = fixture(t)
  const sha = commit('a', '1')
  const repo = scan(db, register(db, root))
  const data = { sha, run: '42', attempt: 2, source: 'ci', environment: 'linux', test: 'unit', result: 'failed' }
  ingestCheck(db, repo, data)
  ingestCheck(db, repo, data)
  ingestCheck(db, repo, { ...data, attempt: 1, result: 'passed' })
  assert.throws(() => ingestCheck(db, repo, { ...data, result: 'passed' }))
  assert.throws(() => ingestCheck(db, repo, { ...data, verified: true }))
  assert.equal(checks(db, repo)[0].result, 'failed')
  await assert.rejects(bridge(db, repo, 'M1'))
  commit('a', '2')
  assert.equal(checks(db, scan(db, repo))[0].revision_match, false)
  assert.equal(timeline(db, repo.id).length, 4)
})

import { dashboard } from '../src/observe/view.ts'
import { once } from 'node:events'
test('M4 loopback dashboard escapes paths and denies writes', async (t) => {
  const { root, db, commit } = fixture(t)
  commit('<script>', 'secret body')
  const repo = scan(db, register(db, root))
  const server = dashboard(db, repo.id).listen(0, '127.0.0.1')
  t.after(() => {
    server.close()
  })
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const url = 'http://127.0.0.1:' + address.port
  const html = await (await fetch(url)).text()
  assert.match(html, /&lt;script&gt;/)
  assert.doesNotMatch(html, /<script>|secret body/)
  assert.equal((await fetch(url, { method: 'POST' })).status, 404)
})

import { observation } from '../src/observe/protocol.ts'
test('M5 consumer refreshes on evidence at unchanged HEAD, rejects cross scope', (t) => {
  const { root, db, commit } = fixture(t)
  const sha = commit('a', '1')
  const r = scan(db, register(db, root))
  const first = observation(db, r.id)
  assert.ok('observation' in first)
  assert.equal('root' in first.observation, false)
  scan(db, r)
  assert.equal(observation(db, r.id, first.cursor).changed, false)
  ingestCheck(db, r, {
    source: 'ci',
    run: '1',
    attempt: 1,
    sha,
    test: 'unit',
    environment: 'mac',
    result: 'passed',
  })
  const event = observation(db, r.id, first.cursor, true)
  assert.ok(event.changed && !('observation' in event))
  const second = observation(db, r.id, first.cursor)
  assert.equal(second.cursor, event.cursor)
  assert.ok(!('verified' in second) && !('accepted' in second))
  assert.throws(() => observation(db, register(db, root, 'HEAD').id, second.cursor), /scope/)
})

import { matrix, decide } from '../src/observe/changes.ts'
test('M6 shared paths cluster without swallowing unrelated work; rejection survives replay', (t) => {
  const { root, db, commit } = fixture(t)
  const a = commit('a', 'one')
  commit('a', 'two')
  commit('b', 'three')
  const repo = scan(db, register(db, root))
  const groups = matrix(db, repo.id).groups
  assert.deepEqual(
    groups.map((g) => g.members.length),
    [1, 2],
  )
  decide(db, repo, a, 'idea:7', 'reject')
  decide(db, repo, a, 'idea:7', 'suggest')
  assert.equal(matrix(db, repo.id).links[0].choice, 'reject')
  assert.throws(() => decide(db, repo, 'fake', 'idea:7', 'confirm'))
  assert.deepEqual(matrix(db, repo.id).groups, groups)
})

import { mkdirSync } from 'node:fs'
import { collect, latest } from '../src/observe/sources.ts'
test('M7 static import edges, tracked paths and pseudonymous sessions stay separate', async (t) => {
  const { root, db, commit } = fixture(t)
  commit('main.ts', "import { api } from './api.ts'")
  const repo = scan(db, register(db, root))
  const dir = join(root, '.project-trace', 'activity')
  mkdirSync(dir, { recursive: true })
  writeFileSync(
    join(dir, 'a.json'),
    JSON.stringify({
      client: 'codex',
      session: 'private-id',
      event: 'SessionStart',
      at: new Date().toISOString(),
    }),
  )
  writeFileSync(join(root, 'main.ts'), 'secret draft')
  const options = { architecture: true, agents: true, workspace: true }
  await collect(db, repo, options)
  await collect(db, repo, options)
  assert.equal(timeline(db, repo.id).length, 4)
  assert.deepEqual(latest(db, repo.id, 'architecture')?.data.items, [{ file: 'main.ts', module: './api.ts' }])
  assert.deepEqual(latest(db, repo.id, 'workspace')?.data.items, ['main.ts'])
  assert.equal(latest(db, repo.id, 'agents')?.data.items[0].client, 'codex')
  assert.doesNotMatch(JSON.stringify(timeline(db, repo.id)), /private-id|secret draft/)
})

import { analyze } from '../src/observe/semantic.ts'
import { createServer } from 'node:http'
test('M8 optional model gets limited metadata, must cite known anchors and cannot set decisions', async (t) => {
  const { root, db, commit } = fixture(t)
  commit('.env', 'sensitive')
  const sha = commit('file.ts', 'secret body')
  const repo = scan(db, register(db, root))
  let calls = 0
  let seen = ''
  let answer: unknown
  const server = createServer(async (req, res) => {
    calls++
    for await (const chunk of req) seen += chunk
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(answer) } }] }))
  }).listen(0, '127.0.0.1')
  t.after(() => {
    server.close()
  })
  await once(server, 'listening')
  const addr = server.address()
  assert.ok(addr && typeof addr !== 'string')
  const run = () => analyze(db, repo, 'test', addr.port)
  const valid = { title: 'Candidate', summary: 'Possible feature', gaps: [], evidence: [sha] }
  answer = { ...valid, evidence: ['fake'] }
  await assert.rejects(run(), /reference/)
  answer = { ...valid, accepted: true }
  await assert.rejects(run(), /invalid/)
  assert.equal(latest(db, repo.id, 'semantic.inferred'), null)
  answer = valid
  assert.equal((await run()).origin, 'inference')
  await run()
  assert.equal(calls, 3)
  assert.doesNotMatch(seen, /secret body|sensitive|\.env/)
  assert.equal(scan(db, repo).health, 'ok')
})

import { checkout } from './snapshot-fixture.ts'
test('M8 native OpenSpec, LikeC4 and test links yield only reviewable suggestions', async (t) => {
  const { db } = fixture(t)
  const { root, git } = checkout(t)
  const repo = scan(db, register(db, root))
  const before = git('status', '--porcelain')
  const report = await bridge(db, repo, 'A')
  assert.ok(report.nodes.some((n) => n.key === 'component:catalog'))
  assert.doesNotMatch(JSON.stringify(report), /readFile|existsSync|output_tail/)
  const candidate = matrix(db, repo.id).candidates[0]
  assert.equal(candidate.target, 'requirement:REQ-LIST')
  decide(db, repo, candidate.sha, candidate.target, 'reject')
  assert.equal(matrix(db, repo.id).candidates.length, 0)
  assert.equal(git('status', '--porcelain'), before)
})

test('M8 linked worktrees have isolated histories and optional observations', async (t) => {
  const { db, root, commit, git } = fixture(t)
  commit('base', 'v1')
  const other = join(root, '..', 'other')
  git('worktree', 'add', '-qb', 'trial', other)
  const a = scan(db, register(db, root))
  const b = scan(db, register(db, other))
  assert.notEqual(a.id, b.id)
  writeFileSync(join(other, 'base'), 'trial')
  await collect(db, b, { workspace: true })
  assert.equal(latest(db, a.id, 'workspace'), null)
  assert.deepEqual(latest(db, b.id, 'workspace')?.data.items, ['base'])
})

test('M8 revert changes the net tree while preserving historical observations', (t) => {
  const { root, db, commit, git } = fixture(t)
  commit('base', '1')
  const r = scan(db, register(db, root))
  commit('trial', '2')
  git('revert', '--no-edit', 'HEAD')
  scan(db, r)
  const latestEvent = timeline(db, r.id)[0]
  assert.equal(latestEvent.data.history.length, 2)
  assert.deepEqual(latestEvent.data.net_paths, [])
  db.prepare("UPDATE repos SET checked='2000-01-01T00:00:00Z' WHERE id=?").run(r.id)
  const snap = observation(db, r.id)
  assert.ok('health' in snap && snap.health === 'stale')
})
