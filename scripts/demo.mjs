import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseDocument } from 'yaml'

const cli = fileURLToPath(new URL('../src/cli.ts', import.meta.url))
const workspace = await mkdtemp(join(tmpdir(), 'project-trace-demo-'))
const project = join(workspace, 'library-pickup')
const git = (...args) => run('git', args)
const pt = (args, expected) => run(process.execPath, [cli, ...args], expected)

function run(command, args, expected = 0) {
  const result = spawnSync(command, args, { cwd: project, encoding: 'utf8' })
  if (result.error) throw result.error
  if (result.status !== expected) throw new Error(result.stderr + result.stdout)
  return result.stdout
}

async function prepareNextMilestone() {
  const config = join(project, 'trace.config.yaml')
  const document = parseDocument(await readFile(config, 'utf8'))
  document.setIn(['milestones', 'NEXT'], {
    title: '确认后取书',
    goal: '甲取消后，乙先确认仍需要这本书，再到柜台取书。',
    out_of_scope: ['短信通知和确认超时'],
    based_on: 'MVP',
  })
  await writeFile(config, document.toString())

  const change = join(project, 'openspec/changes/confirm-before-pickup')
  const specs = join(change, 'specs/library-pickup')
  await mkdir(specs, { recursive: true })
  await Promise.all([
    writeFile(join(change, 'proposal.md'), `## Why

下一位读者可能已不需要这本书。

## What Changes

- 下一位读者先确认预约，再办理取书。
- 未确认时，柜台拒绝办理取书。
`),
    writeFile(join(specs, 'spec.md'), `## MODIFIED Requirements

### Requirement: Require confirmation before pickup
<!-- id: REQ-HANDOFF -->

The desk SHALL grant pickup to the next reader after they confirm their reservation.

#### Scenario: The next reader tries to collect without confirming
<!-- id: SCN-HANDOFF -->

- **WHEN** the first reader cancels and the next reader has not confirmed their reservation
- **THEN** the desk refuses pickup until that reader confirms
`),
    writeFile(join(change, 'tasks.md'), '- [ ] 1.1 TASK-CONFIRM Require confirmation at the desk\n'),
    writeFile(join(change, 'trace.yaml'), `change: confirm-before-pickup
milestone: NEXT
tasks:
  - id: TASK-CONFIRM
    verifies: [SCN-HANDOFF]
    files: [src/pickup.mjs]
tests:
  - id: TEST-CONFIRM
    name: Refuse pickup before confirmation
    kind: e2e
    command: [node, --test, test/confirmation.test.mjs]
    verifies: [SCN-HANDOFF]
    files: [test/confirmation.test.mjs]
`),
    writeFile(join(project, 'test/confirmation.test.mjs'), `import assert from 'node:assert/strict'
import test from 'node:test'
import { cli } from './helpers.mjs'

test('the next reader must confirm before pickup', t => {
  const run = cli(t)
  run('reserve', '甲')
  run('reserve', '乙')
  run('return')
  run('cancel', '甲')
  assert.throws(() => run('pickup', '乙'), { status: 1 })
})
`),
  ])
}

try {
  console.log('Preparing the library pickup dashboard…')
  await cp(new URL('../examples/library-pickup/', import.meta.url), project, { recursive: true })
  git('init', '-q')
  git('config', 'user.name', 'Project Trace Demo')
  git('config', 'user.email', 'demo@example.invalid')
  git('add', '.')
  git('commit', '-qm', 'feat: deliver library pickup', '-m', 'Change: library-pickup\nTask: TASK-QUEUE\nTask: TASK-HANDOFF')
  pt(['milestone', 'approve', 'MVP', '--by', 'Demo reader'])
  git('commit', '-qam', 'docs: record the demo goal approval')

  const pickup = join(project, 'src/pickup.mjs')
  const original = await readFile(pickup, 'utf8')
  await writeFile(pickup, original.replace('state.heldFor = state.waiting.shift() ?? null', 'state.heldFor = null'))
  pt(['verify', '--test', 'TEST-HANDOFF'], 1)
  await writeFile(pickup, original)
  pt(['verify', '--milestone', 'MVP'])
  pt(['milestone', 'accept', 'MVP', '--by', 'Demo reader'])
  git('commit', '-qam', 'docs: record the demo delivery acceptance')

  await prepareNextMilestone()
  pt(['verify', '--milestone', 'NEXT'], 1)
  pt(['verify', '--milestone', 'MVP'])
  console.log('Open the dashboard below. Choose MVP for the accepted delivery or NEXT for the pending proposal.')
  const server = spawn(process.execPath, [cli, '-C', project, 'serve', '--port', '0'], { stdio: 'inherit' })
  const stop = () => server.kill()
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
  try {
    const [code] = await once(server, 'exit')
    process.exitCode = code ?? 0
  } finally {
    process.removeListener('SIGINT', stop)
    process.removeListener('SIGTERM', stop)
  }
} finally {
  await rm(workspace, { recursive: true, force: true })
}
