import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { checkout } from './snapshot-fixture.ts'
import { milestoneSnapshot } from '../src/snapshot.ts'

test('the external consumer observes the same decisions and evidence as the reference commands',
  { timeout: 90_000 }, t => {
    const { root, git, run } = checkout(t)
    const check = fileURLToPath(new URL('../scripts/check-snapshot-consumer.mjs', import.meta.url))
    const revision = git('rev-parse', 'HEAD')
    run(['verify', '--milestone', 'A'])
    const data = JSON.parse(execFileSync(process.execPath, [check, root, 'A'], { encoding: 'utf8' }))
    assert.equal(data.compatible, true)
    assert.equal(data.commit, revision)
    assert.equal(data.stage, 'approve')
    assert.equal(data.progress.verifiedWeight, 1)
    assert.equal(git('status', '--porcelain'), '')
  })

test('a consumer can distinguish scope approval, acceptance, historical acceptance and stale runs',
  { timeout: 60_000 }, async t => {
    const { root, git, run, write } = checkout(t)
    // These explicit test decisions exist only in the disposable example repository.
    run(['milestone', 'approve', 'A', '--by', 'Fixture owner'])
    git('commit', '-qam', 'Record demo scope')
    const waiting = await milestoneSnapshot(root, 'A')
    assert(waiting.changed)
    assert.equal(waiting.next.stage, 'verify')
    run(['verify', '--milestone', 'A'])
    const review = await milestoneSnapshot(root, 'A', waiting.cursor)
    assert(review.changed)
    assert.equal(review.next.stage, 'review')
    const tested = git('rev-parse', 'HEAD')
    run(['milestone', 'accept', 'A', '--by', 'Fixture owner'])
    git('commit', '-qam', 'Record demo acceptance')
    const accepted = await milestoneSnapshot(root, 'A', review.cursor)
    assert(accepted.changed)
    assert.equal(accepted.next.stage, 'accepted')
    assert.equal(accepted.delivery.accepted?.commit, tested)
    assert.equal(accepted.report.progress.verifiedWeight, 0)
    assert.equal(accepted.report.nodes.find(n => n.kind === 'test')?.verification, 'stale')
    write('catalog.txt', 'An additional title')
    const drift = await milestoneSnapshot(root, 'A', accepted.cursor)
    assert(drift.changed)
    assert.equal(drift.next.stage, 'verify')
    assert.equal(drift.next.acceptedRevision, tested)
    assert.equal(drift.report.progress.verifiedWeight, 0)
  })
