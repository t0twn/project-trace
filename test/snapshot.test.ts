import { strict as assert } from 'node:assert'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { saveEvidence } from '../src/evidence.ts'
import { recordHook } from '../src/agents.ts'
import { milestoneSnapshot } from '../src/snapshot.ts'
import { checkout } from './snapshot-fixture.ts'

test('snapshot and conditional reads use one report without mutating the checkout', async t => {
  const { root, run, git, write } = checkout(t)
  const args = ['snapshot', '--milestone', 'A']
  const first = run(args)
  assert.equal(first.schema, 'project-trace.snapshot.v1')
  assert.equal(first.changed, true)
  assert.equal(first.report.snapshot.commit, git('rev-parse', 'HEAD'))
  assert.deepEqual(first.report.snapshot, first.next.snapshot)
  assert.deepEqual(first.report.progress, first.delivery.progress)
  assert.equal(first.next.stage, 'approve')
  assert.equal(first.report.progress.verifiedWeight, 0)
  const second = run([...args, '--since', first.cursor])
  assert.equal(second.changed, false)
  assert.equal(second.cursor, first.cursor)
  assert.equal('report' in second, false)
  assert.equal(existsSync(join(root, '.project-trace')), false)
  assert.match(run([...args, '--since', 'short'], 2), /cursor/)
  await assert.rejects(milestoneSnapshot(root, 'unknown'), /Unknown milestone/)
  const later = await milestoneSnapshot(root, 'B', first.cursor)
  assert.equal(later.changed, true)
  write('catalog.txt', 'Changed locally')
  const dirty = await milestoneSnapshot(root, 'A', first.cursor)
  assert(dirty.changed)
  assert.notEqual(dirty.report.snapshot.fingerprint, first.report.snapshot.fingerprint)
  write('trace.config.yaml', 'version: 1\narchitecture: .\nmilestones: {A: Catalog}\n')
  await assert.rejects(milestoneSnapshot(root, 'A'), /subdirectory/)
})

test('a test run, native session and skill each invalidate a cursor without moving HEAD', async t => {
  const { root, run } = checkout(t)
  const initial = await milestoneSnapshot(root, 'A')
  assert(initial.changed)
  const stamp = new Date().toISOString()
  await saveEvidence(root, { ...initial.report.snapshot, test: 'TEST-LIST', started_at: stamp,
    finished_at: stamp, duration_ms: 0, result: 'failed', output_tail: 'local-only-details' })
  const failed = await milestoneSnapshot(root, 'A', initial.cursor)
  assert(failed.changed)
  assert.equal(failed.report.nodes.find(n => n.kind === 'test')?.verification, 'failed')
  assert(!JSON.stringify(failed).includes('local-only-details'))
  await recordHook(root, 'codex', {session_id: 'fixture', cwd: root,
    hook_event_name: 'UserPromptSubmit', prompt: 'TASK-LIST'}, async () => new Set(['task:TASK-LIST']))
  const active = await milestoneSnapshot(root, 'A', failed.cursor)
  assert(active.changed)
  assert.equal(active.report.sessions[0]?.task, 'TASK-LIST')
  run(['skill', 'start', 'design', '--milestone', 'A'])
  const handoff = await milestoneSnapshot(root, 'A', active.cursor)
  assert(handoff.changed)
  assert.equal(handoff.skills[0]?.status, 'running')
  assert.deepEqual(handoff.report.snapshot, initial.report.snapshot)
})
