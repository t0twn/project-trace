import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import type { TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'

const cli = fileURLToPath(new URL('../src/cli.ts', import.meta.url))
const example = fileURLToPath(new URL('../examples/library-pickup/', import.meta.url))
const canonical = 'openspec/specs/library-pickup/spec.md'
const originalDelta = 'openspec/changes/archive/2026-12-02-library-pickup/specs/library-pickup/spec.md'
const identity = {
  GIT_AUTHOR_NAME: 'Project Trace Test', GIT_AUTHOR_EMAIL: 'project-trace@example.invalid',
  GIT_COMMITTER_NAME: 'Project Trace Test', GIT_COMMITTER_EMAIL: 'project-trace@example.invalid',
}

function run(root: string, command: string, args: string[], expected = 0) {
  const result = spawnSync(command, args, { cwd: root, encoding: 'utf8', env: { ...process.env, ...identity } })
  assert.ifError(result.error)
  assert.equal(result.status, expected, [command, ...args, result.stdout, result.stderr].join('\n'))
  return result
}

const git = (root: string, ...args: string[]) => run(root, 'git', args).stdout.trim()
const pt = (root: string, args: string[], expected = 0) => run(root, process.execPath, [cli, ...args], expected)

async function project(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'trace-drift-test-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  await cp(example, root, { recursive: true })
  git(root, 'init', '-b', 'main')
  git(root, 'add', '.')
  git(root, 'commit', '-m', 'Import library example', '-m', 'Task: TASK-QUEUE\nTask: TASK-HANDOFF')
  const base = git(root, 'rev-parse', 'HEAD')
  pt(root, ['hook', 'install', 'git', '--executable', cli])
  return { root, base }
}

async function write(root: string, path: string, contents: string) {
  await mkdir(dirname(join(root, path)), { recursive: true })
  await writeFile(join(root, path), contents)
}

test('direct canonical additions, edits and deletions are checked outside the selected milestone', async t => {
  const { root, base } = await project(t)
  const receipt = 'openspec/specs/receipts/spec.md'
  await write(root, receipt, `## Requirements

### Requirement: Issue a pickup receipt
<!-- id: REQ-RECEIPT -->

The desk SHALL issue a receipt after pickup.

#### Scenario: A reader collects a copy
<!-- id: SCN-RECEIPT -->

- **THEN** the reader receives a receipt.
`)
  const original = await readFile(join(root, canonical), 'utf8')
  const changed = original.replace('across CLI invocations.', 'within one CLI invocation.')
  const reduced = changed.slice(0, changed.indexOf('### Requirement: Honor the next reservation'))
  await write(root, canonical, reduced)
  git(root, 'add', receipt, canonical)
  await write(root, canonical, original)

  const denied = run(root, 'git', ['commit', '-m', 'spec: rewrite canonical requirements'], 1)
  assert.match(denied.stderr, /REQ-RECEIPT changed without a matching OpenSpec ADDED delta/)
  assert.match(denied.stderr, /REQ-QUEUE changed without a matching OpenSpec MODIFIED delta/)
  assert.match(denied.stderr, /REQ-HANDOFF changed without a matching OpenSpec REMOVED delta/)
  git(root, 'commit', '--no-verify', '-m', 'spec: rewrite canonical requirements')
  // Leave the committed snapshot clean so CI tests the range rather than the unstaged correction.
  await write(root, canonical, reduced)
  await write(root, 'notes.md', 'Submitting earlier changes with a later documentation commit.\n')
  git(root, 'add', 'notes.md')
  git(root, 'commit', '-m', 'docs: add notes')

  for (const command of [['validate'], ['ci', 'run', '--milestone', 'MVP'], ['ci', 'gate', '--milestone', 'MVP']]) {
    const result = pt(root, [...command, '--base', base, '--json'], 1)
    const { issues } = JSON.parse(result.stdout)
    assert.ok(issues.some((issue: { message: string }) => issue.message.includes('REQ-RECEIPT changed')))
  }
})

test('a matching delta needs changed acceptance with a linked test or an explicit rationale', async t => {
  const { root, base } = await project(t)
  const active = 'openspec/changes/clarify-pickup'
  const original = await readFile(join(root, canonical), 'utf8')
  const originalChange = await readFile(join(root, originalDelta), 'utf8')
  const handoff = originalChange.slice(originalChange.indexOf('### Requirement: Honor the next reservation'))
  const body = 'The desk SHALL grant pickup only to the first active reservation for an available copy.'
  const revised = 'The desk SHALL grant pickup only to the first active reservation for a returned copy.'
  const manifest = 'change: clarify-pickup\nmilestone: MVP\n'
  await write(root, `${active}/specs/library-pickup/spec.md`, `## MODIFIED Requirements\n\n${handoff.replace(body, revised)}`)
  await write(root, `${active}/tasks.md`, '# Scope clarification\n')
  await write(root, `${active}/trace.yaml`, manifest)
  git(root, 'add', active)
  git(root, 'commit', '-m', 'docs: propose pickup wording')

  await write(root, canonical, original.replace(body, revised))
  git(root, 'add', canonical)
  const denied = run(root, 'git', ['commit', '-m', 'spec: clarify pickup wording'], 1)
  assert.match(denied.stderr, /REQ-HANDOFF needs updated acceptance scenarios/)

  await write(root, `${active}/trace.yaml`, manifest + 'acceptance_rationale:\n  REQ-HANDOFF: Existing loan and return scenarios already distinguish availability.\n')
  git(root, 'add', `${active}/trace.yaml`)
  git(root, 'commit', '-m', 'spec: clarify pickup wording')
  git(root, 'mv', active, 'openspec/changes/archive/2026-12-03-clarify-pickup')
  git(root, 'commit', '-m', 'docs: archive the clarification')
  pt(root, ['validate', '--base', base])
})

test('an active rename and a newly archived change with a revised, tested scenario can sync', async t => {
  const { root, base } = await project(t)
  const active = 'openspec/changes/rename-pickup'
  const original = await readFile(join(root, canonical), 'utf8')
  const from = 'Honor the next reservation at pickup'
  const to = 'Honor the next reader at pickup'
  await write(root, `${active}/specs/library-pickup/spec.md`, `## RENAMED Requirements

- FROM: \`### Requirement: ${from}\`
- TO: \`### Requirement: ${to}\`
`)
  git(root, 'add', active)
  git(root, 'commit', '-m', 'docs: propose the stable-ID rename')
  const renamed = original.replace(from, to)
  await write(root, canonical, renamed)
  git(root, 'add', canonical)
  git(root, 'commit', '-m', 'spec: sync the rename')
  git(root, 'mv', active, 'openspec/changes/archive/2026-12-03-rename-pickup')
  git(root, 'commit', '-m', 'docs: archive the rename')
  pt(root, ['validate', '--base', base])

  const beforeRevision = git(root, 'rev-parse', 'HEAD')
  const archived = 'openspec/changes/archive/2026-12-04-revise-pickup'
  const revised = renamed.replace('pickup eligibility SHALL pass', 'pickup eligibility SHALL immediately pass')
    .replace('the second reader is eligible and a pickup attempt by the first reader is refused',
      'the second reader is immediately eligible and a pickup attempt by the first reader is refused')
  const handoff = revised.slice(revised.indexOf(`### Requirement: ${to}`))
  await write(root, `${archived}/specs/library-pickup/spec.md`, `## MODIFIED Requirements\n\n${handoff}`)
  await write(root, `${archived}/tasks.md`, '# Describe immediate eligibility\n')
  await write(root, `${archived}/trace.yaml`, `change: revise-pickup
milestone: MVP
tests:
  - id: TEST-IMMEDIATE
    name: The second reader becomes eligible immediately after cancellation
    kind: e2e
    command: [node, --test, test/handoff.test.mjs]
    verifies: [SCN-HANDOFF]
    files: [test/handoff.test.mjs]
`)
  await write(root, canonical, revised)
  git(root, 'add', archived, canonical)
  git(root, 'commit', '-m', 'spec: verify immediate pickup eligibility')
  pt(root, ['validate', '--base', beforeRevision])
  const result = JSON.parse(pt(root, ['ci', 'run', '--base', beforeRevision, '--json']).stdout)
  assert.ok(result.results.some((entry: { test: string; result: string }) => entry.test === 'TEST-IMMEDIATE' && entry.result === 'passed'))
})

test('archive reuse is rejected while unplanned paths are advisory and later archival preserves valid commits', async t => {
  const { root, base } = await project(t)
  const active = 'openspec/changes/add-receipt'
  await write(root, 'src/receipt.mjs', 'export const receipt = () => "Collected"\n')
  git(root, 'add', 'src/receipt.mjs')
  const rejected = run(root, 'git', ['commit', '-m', 'feat: issue a receipt', '-m', 'Task: TASK-HANDOFF'], 1)
  assert.match(rejected.stderr, /references archived task:TASK-HANDOFF/)
  git(root, 'commit', '--no-verify', '-m', 'feat: issue a receipt', '-m', 'Task: TASK-HANDOFF')
  const reused = git(root, 'rev-parse', 'HEAD')
  assert.match(pt(root, ['ci', 'run', '--base', base, '--json'], 1).stdout, /task:TASK-HANDOFF, which was archived/)

  await write(root, `${active}/tasks.md`, '- [x] TASK-RECEIPT Issue a pickup receipt\n')
  await write(root, `${active}/trace.yaml`, `change: add-receipt
milestone: MVP
tasks:
  - id: TASK-RECEIPT
    files: [src/pickup.mjs]
`)
  await write(root, 'src/receipt.mjs', 'export const receipt = () => "Copy collected"\n')
  git(root, 'add', active, 'src/receipt.mjs')
  const accepted = run(root, 'git', ['commit', '-m', 'feat: clarify receipt contents', '-m', 'Task: TASK-RECEIPT'])
  assert.match(accepted.stderr, /Paths outside the declared task plan: src\/receipt.mjs/)

  git(root, 'mv', active, 'openspec/changes/archive/2026-12-03-add-receipt')
  git(root, 'commit', '-m', 'docs: archive the receipt change')
  const verified = pt(root, ['ci', 'run', '--base', reused, '--milestone', 'MVP'])
  assert.match(verified.stderr, /outside the declared task plan: src\/receipt.mjs/)
})

test('a pull request compares the common ancestor when the target branch advances', async t => {
  const { root } = await project(t)
  git(root, 'branch', 'feature')
  const original = await readFile(join(root, canonical), 'utf8')
  await write(root, canonical, original.replace('across CLI invocations.', 'within one CLI invocation.'))
  git(root, 'add', canonical)
  git(root, 'commit', '--no-verify', '-m', 'spec: target branch fixtures differ')
  const target = git(root, 'rev-parse', 'HEAD')

  git(root, 'switch', 'feature')
  await write(root, 'notes.md', 'Independent feature branch change.\n')
  git(root, 'add', 'notes.md')
  git(root, 'commit', '-m', 'docs: add branch notes')
  pt(root, ['validate', '--base', target])
})
