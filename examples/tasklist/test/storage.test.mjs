import assert from 'node:assert/strict'
import test from 'node:test'
import { cli } from './helpers.mjs'

test('a fresh process reloads a saved task with the same id and title', t => {
  const run = cli(t)
  assert.deepEqual(run('list'), [])
  const added = run('add', 'Confirm appointment')
  assert.equal(added.id, 1)
  assert.deepEqual(run('list'), [added])
  assert.equal(added.title, 'Confirm appointment')
})
