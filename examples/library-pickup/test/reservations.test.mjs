import assert from 'node:assert/strict'
import test from 'node:test'
import { cli } from './helpers.mjs'

test('reservations survive separate CLI invocations in booking order', t => {
  const run = cli(t)
  assert.deepEqual(run('reserve', '甲'), ['甲'])
  assert.deepEqual(run('reserve', '乙'), ['甲', '乙'])
})
