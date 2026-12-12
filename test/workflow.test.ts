import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { appendFile, cp, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'

const cli = fileURLToPath(new URL('../src/cli.ts', import.meta.url))
const library = fileURLToPath(new URL('../examples/library-pickup/', import.meta.url))

async function repo(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'trace-workflow-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim()
  git('init', '-q')
  git('config', 'user.name', 'Workflow fixture')
  git('config', 'user.email', 'workflow@example.test')
  const pt = (args: string[], expected = 0) => {
    const run = spawnSync(process.execPath, [cli, ...args], { cwd: root, encoding: 'utf8' })
    assert.equal(run.status, expected, run.stderr + run.stdout)
    return run.stdout || run.stderr
  }
  const next = (id = 'MVP', expected = 0) => JSON.parse(pt(['next', '--milestone', id, '--json'], expected))
  return { root, git, pt, next }
}

test('a fresh project can start without a specialist and never guesses between milestones', async t => {
  const { root, git, pt, next } = await repo(t)
  const source = await readFile(new URL('../skills/project-trace/SKILL.md', import.meta.url), 'utf8')
  for (const client of ['codex', 'claude']) {
    pt(['init', '--skill', client, '--no-commit'])
    const folder = client === 'codex' ? '.agents' : '.claude'
    assert.equal(await readFile(join(root, folder, 'skills/project-trace/SKILL.md'), 'utf8'), source)
  }
  const before = git('status', '--porcelain')
  assert.match(pt(['next'], 2), /--milestone.*MVP.*TARGET/)
  assert.match(pt(['next', '--milestone', 'unknown'], 2), /Unknown milestone/)
  assert.equal(next().stage, 'clarify')
  assert.equal(git('status', '--porcelain'), before)
  await writeFile(join(root, 'trace.config.yaml'), 'version: 1\nmilestones:\n  V2: { title: Pickup, goal: Serve readers }\n')
  assert.equal(JSON.parse(pt(['next', '--json'])).stage, 'specify')
})

test('recommendations follow approval, dependencies and real Git links, without starting tasks', async t => {
  const { root, git, pt, next } = await repo(t)
  await cp(library, root, { recursive: true })
  const change = join(root, 'openspec/changes/library-pickup')
  await rename(join(root, 'openspec/changes/archive/2026-12-02-library-pickup'), change)
  await rm(join(root, 'openspec/specs'), { recursive: true })
  const checklist = join(change, 'tasks.md')
  const done = await readFile(checklist, 'utf8')
  await writeFile(checklist, done.replaceAll('[x]', '[ ]'))
  const manifest = join(change, 'trace.yaml')
  const links = await readFile(manifest, 'utf8')
  await writeFile(manifest, links.replace('depends_on: [TASK-QUEUE]', 'depends_on: [TASK-UNKNOWN]'))
  assert.equal(next('MVP', 1).stage, 'repair')
  await writeFile(manifest, links.split('tests:')[0])
  assert.equal(next().stage, 'plan')
  await writeFile(manifest, links)
  git('add', '.')
  git('commit', '-qm', 'docs: proposed pickup')
  assert.equal(next().stage, 'approve')
  pt(['milestone', 'approve', 'MVP', '--by', 'Reader'])
  git('commit', '-qam', 'docs: approved')
  const initial = next()
  assert.equal(initial.stage, 'implement')
  assert.deepEqual(initial.focus, ['task:TASK-QUEUE'])
  assert.deepEqual(next(), initial)
  assert.equal(git('status', '--porcelain'), '')
  // A red test belonging to a blocked task must not jump the queue.
  const pickup = join(root, 'src/pickup.mjs')
  const original = await readFile(pickup, 'utf8')
  await writeFile(pickup, original.replace('state.heldFor = state.waiting.shift() ?? null', 'state.heldFor = null'))
  pt(['verify', '--test', 'TEST-HANDOFF'], 1)
  assert.deepEqual(next().focus, ['task:TASK-QUEUE'])
  await writeFile(pickup, original)
  await writeFile(checklist, done.replace('[x] 2.1', '[ ] 2.1'))
  assert.equal(next().stage, 'link')
  git('commit', '-qam', 'feat: persist queue', '-m', 'Task: TASK-QUEUE')
  assert.deepEqual(next().focus, ['task:TASK-HANDOFF'])
  await appendFile(checklist, '- [ ] 2.2 TASK-LOCAL Prepare pickup data\n')
  const withLocal = links.replace('tests:', '  - id: TASK-LOCAL\n    optional: true\n    files: [src/library.mjs]\ntests:')
  await writeFile(manifest, withLocal.replace('depends_on: [TASK-QUEUE]', 'depends_on: [TASK-QUEUE, TASK-LOCAL]'))
  assert.deepEqual(next().focus, ['task:TASK-LOCAL'])

  const upstream = join(root, 'openspec/changes/prepare-data')
  await mkdir(upstream)
  await appendFile(join(root, 'trace.config.yaml'), '  DATA: Prepare reservations\n')
  await writeFile(join(upstream, 'tasks.md'), '- [ ] TASK-IMPORT Load reservations\n')
  await writeFile(join(upstream, 'trace.yaml'), `change: prepare-data
milestone: DATA
tasks:
  - id: TASK-IMPORT
    files: [src/storage.mjs]
`)
  await writeFile(manifest, withLocal.replace('depends_on: [TASK-QUEUE]', 'depends_on: [TASK-IMPORT]'))
  const blocked = next()
  assert.equal(blocked.stage, 'blocked')
  assert.deepEqual(blocked.focus, ['task:TASK-HANDOFF', 'task:TASK-IMPORT'])
  assert.deepEqual(blocked.activeChanges, ['library-pickup'])
  await appendFile(join(change, 'specs/library-pickup/spec.md'), '\n- **AND** notify the reader\n')
  assert.equal(next().stage, 'approve')
})

test('review requires a clean verified revision and acceptance stays tied to that revision', async t => {
  const { root, git, pt, next } = await repo(t)
  await cp(library, root, { recursive: true })
  git('add', '.')
  git('commit', '-qm', 'feat: deliver pickup', '-m', 'Task: TASK-QUEUE\nTask: TASK-HANDOFF')
  pt(['milestone', 'approve', 'MVP', '--by', 'Reader'])
  git('commit', '-qam', 'docs: approved')
  assert.equal(next().stage, 'verify')
  const file = join(root, 'src/pickup.mjs')
  const original = await readFile(file, 'utf8')
  await writeFile(file, original.replace('state.heldFor = state.waiting.shift() ?? null', 'state.heldFor = null'))
  pt(['verify', '--test', 'TEST-HANDOFF'], 1)
  assert.equal(next().stage, 'fix')
  await writeFile(file, original)
  await appendFile(file, '\n')
  pt(['verify', '--milestone', 'MVP'])
  assert.equal(next().stage, 'prepare')
  git('commit', '-qam', 'chore: format')
  assert.equal(next().stage, 'verify')
  pt(['verify', '--milestone', 'MVP'])
  assert.equal(next().stage, 'review')
  const revision = git('rev-parse', 'HEAD')
  pt(['milestone', 'accept', 'MVP', '--by', 'Reader'])
  assert.equal(next().stage, 'accepted')
  git('commit', '-qam', 'docs: record acceptance')
  assert.equal(next().stage, 'accepted')
  assert.equal(next().acceptedRevision, revision)
  await writeFile(join(root, 'new.txt'), 'unreviewed')
  assert.equal(next().stage, 'verify')
})
