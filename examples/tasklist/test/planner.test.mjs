import assert from 'node:assert/strict'
import test from 'node:test'
import { cli } from './helpers.mjs'

test('a dependent task appears only after all prerequisites are complete', t => {
  const run = cli(t)
  const first = run('add', 'Buy paint')
  const second = run('add', 'Find a brush')
  const dependent = run('add', 'Paint the sign', '--after', first.id + ',' + second.id)
  assert.deepEqual(run('ready').map(task => task.id), [first.id, second.id])
  run('done', first.id)
  assert.deepEqual(run('ready').map(task => task.id), [second.id])
  run('done', second.id)
  assert.deepEqual(run('ready').map(task => task.id), [dependent.id])
  run('done', dependent.id)
  assert.deepEqual(run('ready'), [])
})
