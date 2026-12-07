import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { parseDocument } from 'yaml'
import { dashboardReport } from '../src/server.ts'

const cli = fileURLToPath(new URL('../src/cli.ts', import.meta.url))
const example = fileURLToPath(new URL('../examples/library-pickup/', import.meta.url))

test('a goal decision preserves the reviewed behavior and the accepted revision across later changes', async t => {
  const root = await mkdtemp(join(tmpdir(), 'trace-delivery-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  await cp(example, root, { recursive: true })
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim()
  const pt = (args: string[], status = 0) => {
    const run = spawnSync(process.execPath, [cli, ...args], { cwd: root, encoding: 'utf8' })
    assert.equal(run.status, status, run.stderr + run.stdout)
    return run.stdout || run.stderr
  }
  git('init', '-q')
  git('config', 'user.name', 'Library fixture')
  git('config', 'user.email', 'library@example.test')
  git('add', '.')
  git('commit', '-qm', 'feat: deliver the library desk', '-m', 'Change: library-pickup\nTask: TASK-QUEUE\nTask: TASK-HANDOFF')
  const reviewed = git('rev-parse', 'HEAD')
  assert.match(pt(['milestone', 'accept', 'MVP', '--by', 'Reader'], 2), /Record goal approval/)
  assert.equal(JSON.parse(pt(['milestone', 'approve', 'MVP', '--by', 'Reader', '--json'])).commit, reviewed)
  git('commit', '-qam', 'docs: record the reader goal approval')
  assert.match(pt(['milestone', 'accept', 'MVP', '--by', 'Reader'], 2), /Verify milestone/)

  const pickupFile = join(root, 'src/pickup.mjs')
  const source = await readFile(pickupFile, 'utf8')
  await writeFile(pickupFile, source.replace('state.heldFor = state.waiting.shift() ?? null', 'state.heldFor = null'))
  pt(['verify', '--test', 'TEST-HANDOFF'], 1)
  await writeFile(pickupFile, source)
  pt(['verify', '--milestone', 'MVP'])
  const acceptedRevision = git('rev-parse', 'HEAD')
  assert.equal(JSON.parse(pt(['milestone', 'accept', 'MVP', '--by', 'Reader', '--json'])).commit, acceptedRevision)
  git('commit', '-qam', 'docs: record the reader acceptance')

  const initial = await dashboardReport(root, 'MVP')
  const milestone = initial.delivery.milestones[0]
  assert.equal(milestone.approved?.commit, reviewed)
  assert.equal(milestone.accepted?.commit, acceptedRevision)
  assert.deepEqual(milestone.accepted?.verification?.tests, ['TEST-HANDOFF', 'TEST-QUEUE'])
  assert.equal(milestone.difference?.requirements.length, 0)
  const runs = initial.evidenceHistory['test:TEST-HANDOFF']
  assert.deepEqual(runs.map(run => run.result), ['passed', 'failed'])
  assert.equal(runs[0].current, false)
  assert.match(runs[1].output_tail!, /null !== '乙'/)

  const spec = join(root, 'openspec/specs/library-pickup/spec.md')
  const canonical = await readFile(spec, 'utf8')
  const changed = canonical.replace(
    'pickup eligibility SHALL pass to the next reader in the queue.',
    'pickup eligibility SHALL pass to the next reader in the queue and notify them by email.',
  )
  await writeFile(spec, changed)
  const revised = JSON.parse(pt(['milestone', 'show', 'MVP', '--json']))
  assert.equal(revised.accepted.commit, acceptedRevision)
  assert.doesNotMatch(JSON.stringify(revised.accepted.requirements), /email/)
  assert.deepEqual(revised.difference.requirements.map((item: { id: string }) => item.id), ['REQ-HANDOFF'])
  assert.deepEqual(JSON.parse(pt(['ci', 'gate', '--milestone', 'MVP', '--json'], 1)).unapproved, ['REQ-HANDOFF'])

  await writeFile(spec, canonical)
  const config = join(root, 'trace.config.yaml')
  const document = parseDocument(await readFile(config, 'utf8'))
  document.setIn(['milestones', 'NEXT'], { title: 'Notifications', goal: 'Notify the next reader', based_on: 'MVP' })
  await writeFile(config, document.toString())
  const proposal = join(root, 'openspec/changes/notify-next-reader')
  const delta = join(proposal, 'specs/library-pickup')
  await mkdir(delta, { recursive: true })
  await writeFile(join(delta, 'spec.md'), '## MODIFIED Requirements\n\n' +
    changed.slice(changed.indexOf('### Requirement: Honor the next reservation')))
  await writeFile(join(proposal, 'tasks.md'), '- [ ] 1.1 TASK-NOTIFY Add a pickup notification\n')
  await writeFile(join(proposal, 'trace.yaml'), `change: notify-next-reader
milestone: NEXT
tasks:
  - id: TASK-NOTIFY
    requirements: [REQ-HANDOFF]
`)
  const next = JSON.parse(pt(['milestone', 'show', 'NEXT', '--json']))
  assert.equal(next.difference.commit, acceptedRevision)
  assert.equal(next.difference.milestone, 'MVP')
  assert.deepEqual(next.difference.requirements.map((item: { id: string }) => item.id), ['REQ-HANDOFF'])
  assert.doesNotMatch(next.difference.requirements[0].previous.description, /email/)
  assert.match(next.difference.requirements[0].current.description, /email/)
  assert.equal(JSON.parse(pt(['milestone', 'show', 'MVP', '--json'])).difference.requirements.length, 0)
})
