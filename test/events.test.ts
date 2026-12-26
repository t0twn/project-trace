import { strict as assert } from 'node:assert'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { test } from 'node:test'
import { saveEvidence } from '../src/evidence.ts'
import { checkout, cli } from './snapshot-fixture.ts'

test('one-shot hints are read-only and a matching cursor suppresses the line', t => {
  const { root, run } = checkout(t)
  const args = ['events', '--milestone', 'A', '--once']
  const first = run(args)
  assert.equal(first.schema, 'project-trace.event.v1')
  assert.deepEqual(Object.keys(first).sort(), ['commit', 'cursor', 'fingerprint', 'milestone', 'schema'])
  assert.equal(run([...args, '--since', first.cursor]), null)
  assert(!existsSync(join(root, '.project-trace')))
  assert.match(run([...args, '--interval', '0'], 2), /positive interval/)
  assert.match(run([...args, '--since', 'bad'], 2), /cursor/)
})

test('a running stream notices new evidence on the same revision and reconnects by cursor',
  { timeout: 30_000 }, async t => {
    const { root, run } = checkout(t)
    const proc = spawn(process.execPath, [cli, '-C', root, 'events', '--milestone', 'A', '--interval', '1', '--json'],
      { stdio: ['ignore', 'pipe', 'inherit'] })
    const lines = createInterface({ input: proc.stdout })
    t.after(() => {
      lines.close()
      proc.kill()
    })
    const reader = lines[Symbol.asyncIterator]()
    const read = async () => {
      const result = await reader.next()
      assert(!result.done, 'event stream ended unexpectedly')
      return JSON.parse(result.value)
    }
    const first = await read()
    const stamp = new Date().toISOString()
    await saveEvidence(root, {
      test: 'TEST-LIST', started_at: stamp, finished_at: stamp, duration_ms: 0,
      commit: first.commit, fingerprint: first.fingerprint, result: 'failed', output_tail: 'private failure',
    })
    const update = await read()
    assert.equal(update.commit, first.commit)
    assert.equal(update.fingerprint, first.fingerprint)
    assert.notEqual(update.cursor, first.cursor)
    assert(!JSON.stringify(update).includes('private failure'))
    proc.kill()
    const data = run(['snapshot', '--milestone', 'A', '--since', first.cursor])
    assert.equal(data.cursor, update.cursor)
    assert.equal(data.changed, true)
    assert.equal(run(['events', '--milestone', 'A', '--once', '--since', data.cursor]), null)
  })
