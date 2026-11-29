import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'

test('slow dashboard requests survive polling and an explicit selection supersedes old results', async () => {
  const requests: Array<(value: unknown) => void> = []
  let poll!: () => void
  let change!: () => Promise<void>
  const summary = { textContent: '' }
  const milestone = { value: '', addEventListener: (_: string, fn: typeof change) => { change = fn } }
  const element = { addEventListener() {}, append() {}, replaceChildren() {} }
  const document = {
    querySelector: (selector: string) => selector === '#summary' ? summary : selector === '#milestone' ? milestone : element,
    querySelectorAll: () => [], createElement: () => ({ ...element }), hidden: false,
  }
  const source = await readFile(new URL('../src/public/dashboard.js', import.meta.url), 'utf8')
  runInNewContext(source, {
    document, URLSearchParams, setInterval: (fn: typeof poll) => { poll = fn },
    fetch: () => new Promise(resolve => requests.push(resolve)),
  })
  const respond = (index: number, commit: string) => requests[index]({ ok: true, json: async () => ({
    snapshot: { commit }, progress: { verifiedWeight: 0, totalWeight: 0 }, nodes: [], issues: [], edges: [],
  }) })
  poll()
  poll()
  assert.equal(requests.length, 1)
  milestone.value = 'MVP'
  const selected = change()
  poll()
  assert.equal(requests.length, 2)
  respond(1, 'new-revision')
  await selected
  respond(0, 'old-revision')
  await new Promise(resolve => setImmediate(resolve))
  assert.match(summary.textContent, /new-revision/)
  poll()
  poll()
  assert.equal(requests.length, 3)
  respond(2, 'fresh-result')
  await new Promise(resolve => setImmediate(resolve))
  assert.match(summary.textContent, /fresh-result/)
})
