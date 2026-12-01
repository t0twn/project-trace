import assert from 'node:assert/strict'
import test from 'node:test'
import { cli } from './helpers.mjs'

test('cancelling the first hold hands pickup rights to the second reader', t => {
  const run = cli(t)
  run('reserve', '甲')
  run('reserve', '乙')
  assert.equal(run('eligible'), null)

  run('return')
  assert.equal(run('eligible'), '甲')
  const denied = { status: 1, stderr: /Only the eligible reader may pick up the book/ }
  assert.throws(() => run('pickup', '乙'), denied)
  assert.equal(run('eligible'), '甲')

  run('cancel', '甲')
  assert.equal(run('eligible'), '乙')
  assert.throws(() => run('pickup', '甲'), denied)
  assert.equal(run('pickup', '乙'), '乙')
  assert.equal(run('eligible'), null)
})
