import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'

test('slow dashboard requests survive polling and an explicit selection supersedes old results', async () => {
  const requests: Array<(value: unknown) => void> = []
  const requestUrls: string[] = []
  let poll!: () => void
  let change!: () => Promise<void>
  const summary = { textContent: '' }
  const milestone = { value: '', replaceChildren() {}, addEventListener: (_: string, fn: typeof change) => { change = fn } }
  const element = {
    addEventListener() {}, append() {}, prepend() {}, replaceChildren() {}, setAttribute() {},
    classList: { add() {} },
  }
  const notice = { textContent: '', hidden: true }
  const controls: Record<string, object> = { '#summary': summary, '#milestone': milestone, '#notice': notice }
  const document = {
    querySelector: (selector: string) => controls[selector] ?? element,
    querySelectorAll: () => [], createElement: () => ({ ...element }), hidden: false,
    createElementNS: () => ({ ...element }),
  }
  const location = { href: 'http://localhost/?milestone=DRAFT' }
  const window = { location, addEventListener() {}, history: {
    pushState: (_state: unknown, _unused: string, url: URL) => { location.href = url.href },
  } }
  const source = await readFile(new URL('../src/public/dashboard.js', import.meta.url), 'utf8')
  runInNewContext(source, {
    document, window, URL, URLSearchParams, Option: class {}, renderTraceInspector() {},
    setInterval: (fn: typeof poll) => { poll = fn },
    fetch: (url: string) => {
      requestUrls.push(url)
      return new Promise(resolve => requests.push(resolve))
    },
  })
  const respond = (index: number, commit: string) => requests[index]({ ok: true, json: async () => ({
    snapshot: { commit }, progress: { verifiedWeight: 0, totalWeight: 0 }, nodes: [], issues: [], edges: [],
    milestone: 'MVP', milestones: [{ id: 'MVP', title: 'MVP' }], coverage: [], sessions: [],
  }) })
  poll()
  poll()
  assert.equal(requests.length, 1)
  assert.equal(requestUrls[0], '/api/report?milestone=DRAFT')
  milestone.value = 'MVP'
  const selected = change()
  poll()
  assert.equal(requests.length, 2)
  assert.equal(location.href, 'http://localhost/?milestone=MVP')
  assert.equal(requestUrls[1], '/api/report?milestone=MVP')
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
  assert.equal(notice.hidden, true)
})

test('delivery overview keeps accepted scope separate from proposals and opens current scenario evidence', async () => {
  class Item {
    children: Array<Item | string> = []
    textContent = ''
    title = ''
    value = ''
    hidden = false
    dataset: Record<string, string> = {}
    click?: () => void
    classList = { add() {} }
    get firstChild() { return this.children[0] }
    get text(): string { return this.textContent + this.children.map(child => typeof child === 'string' ? child : child.text).join(' ') }
    append(...children: Array<Item | string>) { this.children.push(...children) }
    prepend(...children: Array<Item | string>) { this.children.unshift(...children) }
    replaceChildren(...children: Array<Item | string>) { this.children = children }
    setAttribute() {}
    querySelector() { return undefined }
    querySelectorAll() { return [] }
    contains() { return false }
    focus() {}
    addEventListener(event: string, callback: () => void) { if (event === 'click') this.click = callback }
    find(predicate: (item: Item) => boolean): Item | undefined {
      if (predicate(this)) return this
      for (const child of this.children) {
        if (typeof child === 'string') continue
        const item = child.find(predicate)
        if (item) return item
      }
    }
  }
  const controls = new Map<string, Item>()
  const document = {
    querySelector: (selector: string) => {
      if (!controls.has(selector)) controls.set(selector, new Item())
      return controls.get(selector)
    },
    querySelectorAll: () => [], createElement: () => new Item(), createElementNS: () => new Item(),
  }
  const requirement = { key: 'requirement:REQ-PICKUP', id: 'REQ-PICKUP', kind: 'requirement', title: 'Confirm before pickup' }
  const scenario = { key: 'scenario:SCN-PICKUP', id: 'SCN-PICKUP', kind: 'scenario', title: 'Next reader confirms',
    state: 'implemented', tests: ['test:TEST-PICKUP'] }
  const currentRun = { result: 'passed', started_at: '2026-12-03T03:14:59Z', finished_at: '2026-12-03T03:15:00Z',
    commit: 'current-revision', fingerprint: 'current-files', duration_ms: 125 }
  const testNode = { key: 'test:TEST-PICKUP', id: 'TEST-PICKUP', kind: 'test', title: 'Verify desk can transfer the reservation',
    verification: 'passed', evidence: currentRun }
  const report = {
    snapshot: { commit: 'current-revision', fingerprint: 'current-files' }, projectName: 'Library',
    progress: { verifiedWeight: 0, totalWeight: 0 }, nodes: [requirement, scenario, testNode], issues: [],
    edges: [], milestone: 'MVP', milestones: [{ id: 'MVP', title: 'Reservation pickup' }],
    coverage: [{ requirement, scenarios: [scenario] }], sessions: [],
    evidenceHistory: { 'test:TEST-PICKUP': [{ ...currentRun, current: true },
      { ...currentRun, started_at: '2026-12-03T03:10:00Z', result: 'failed', fingerprint: 'old-files',
        current: false, reason: 'Exit status 1', output_tail: 'Expected the next reader to be eligible.' }] },
    delivery: { milestones: [{ id: 'MVP', title: 'Reservation pickup',
      goal: 'Give the returned copy to the next eligible reader.', outOfScope: ['Reservations for multiple copies'],
      approved: { commit: 'approved-revision', by: 'Library desk', at: '2026-12-03T01:00:00Z',
        goal: 'Give the returned copy to the next eligible reader.' },
      accepted: { commit: 'accepted-revision', by: 'Library desk', at: '2026-12-03T02:00:00Z',
        goal: 'The next reader can pick up immediately.', requirements: [{ id: 'REQ-PICKUP', title: 'Immediate pickup',
          scenarios: [{ id: 'SCN-PICKUP', title: 'Next reader collects', description: 'Give the next reader eligibility.' }] }] },
      changes: [{ id: 'confirm-pickup', title: 'Check for confirmation', why: 'Keep a copy available for an arriving reader.',
        archived: false, requirements: [{ id: 'REQ-PICKUP', title: 'Confirm before pickup', operation: 'modified' }] }],
      difference: { commit: 'accepted-revision', goalChanged: true, requirements: [{ id: 'REQ-PICKUP',
        title: 'Confirm before pickup', operation: 'modified',
        previous: { title: 'Immediate pickup', description: 'The accepted requirement.', scenarios: [] },
        current: { title: 'Confirm before pickup', description: 'The current proposal.', scenarios: [] } }] },
    }] },
  }
  const scripts = await Promise.all(['trace-inspector.js', 'dashboard.js'].map(file =>
    readFile(new URL('../src/public/' + file, import.meta.url), 'utf8')))
  runInNewContext(scripts.join('\n'), {
    document, window: { location: { href: 'http://localhost/?milestone=MVP' }, addEventListener() {},
      matchMedia: () => ({ matches: false }) },
    URL, URLSearchParams, Option: Item, setInterval() {},
    fetch: async () => ({ ok: true, json: async () => report }),
  })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(controls.get('#notice')?.hidden, true)
  const view = controls.get('#view')!
  assert.equal(view.text.match(/Give the returned copy/g)?.length, 1)
  for (const expected of [/Give the returned copy/, /Reservations for multiple copies/, /Delivery acceptance/,
    /The next reader can pick up immediately/, /Immediate pickup/, /Active proposals/, /Modified Confirm before pickup/,
    /Changes since acceptance/, /The accepted requirement/, /The current proposal/, /Acceptance scenarios/, /Next reader confirms/]) {
    assert.match(view.text, expected)
  }
  const evidence = view.find(item => !!item.click && item.textContent === testNode.title)
  assert.ok(evidence?.click)
  evidence.click()
  const detail = controls.get('#detail')!
  assert.equal(detail.hidden, false)
  for (const expected of [/Recent test runs/, /Failed/, /Same revision, different files/, /Expected the next reader/]) {
    assert.match(detail.text, expected)
  }
  const close = detail.find(item => item.title === 'Close inspector')
  assert.ok(close?.click)
  close.click()
  assert.equal(detail.hidden, true)
})
