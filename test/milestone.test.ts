import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { appendFile, cp, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { loadProject } from '../src/project.ts'
import { reportContext } from '../src/report.ts'
import type { Report } from '../src/report.ts'

const cli = fileURLToPath(new URL('../src/cli.ts', import.meta.url))
const fixture = fileURLToPath(new URL('../examples/library-pickup/', import.meta.url))
const canonical = 'openspec/specs/library-pickup/spec.md'
const draft = 'openspec/changes/pickup-notification'
const publishedTitle = 'Honor the next reservation at pickup'
const draftTitle = 'Honor the next reservation and send an email'
const draftSpec = `### Requirement: ${draftTitle}
<!-- id: REQ-HANDOFF -->

The desk SHALL pass pickup eligibility and email the next reader when the current reader cancels.

#### Scenario: The next reader receives a notice
<!-- id: SCN-HANDOFF -->

- **WHEN** the current reader cancels
- **THEN** the next reader is eligible and receives an email

#### Scenario: No waiting reader receives no notice
<!-- id: SCN-NO-NOTICE -->

- **WHEN** the only waiting reader cancels
- **THEN** the desk sends no email
`

function run(root: string, command: string, args: string[], expected = 0) {
  const result = spawnSync(command, args, { cwd: root, encoding: 'utf8' })
  assert.ifError(result.error)
  assert.equal(result.status, expected, result.stderr + result.stdout)
  return result.stdout
}

function verifyMilestone(root: string, milestone: string, expected = 0) {
  const output = run(root, process.execPath, [cli, 'verify', '--milestone', milestone, '--json'], expected)
  return (JSON.parse(output) as { test: string }[]).map(run => run.test)
}

test('milestones select their own requirement projection and tests while a later change is active', async t => {
  const root = await mkdtemp(join(tmpdir(), 'project-trace-milestone-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  await cp(fixture, root, { recursive: true })
  const git = (...args: string[]) => run(root, 'git', args)
  git('init', '-b', 'main')
  git('config', 'user.name', 'Project Trace Test')
  git('config', 'user.email', 'project-trace@example.invalid')
  git('add', '.')
  git('commit', '-m', 'feat: implement library pickup', '-m',
    'Change: library-pickup\nTask: TASK-QUEUE\nTask: TASK-HANDOFF')

  await appendFile(join(root, 'trace.config.yaml'), '  TARGET: Notify the reader\n')
  await mkdir(join(root, draft, 'specs/library-pickup'), { recursive: true })
  await writeFile(join(root, draft, 'specs/library-pickup/spec.md'), '## MODIFIED Requirements\n\n' + draftSpec)
  await writeFile(join(root, draft, 'tasks.md'), '- [ ] TASK-NOTICE Notify the reader\n')
  await writeFile(join(root, draft, 'trace.yaml'), `change: pickup-notification
milestone: TARGET
tasks:
  - id: TASK-NOTICE
    requirements: [REQ-HANDOFF]
    depends_on: [TASK-QUEUE]
    verifies: [SCN-HANDOFF, SCN-NO-NOTICE]
tests:
  - id: TEST-NOTICE
    name: Pending implementation
    kind: e2e
    command: [node, -e, "process.exit(1)"]
    verifies: [SCN-HANDOFF, SCN-NO-NOTICE]
`)

  assert.deepEqual(verifyMilestone(root, 'MVP'), ['TEST-QUEUE', 'TEST-HANDOFF'])
  assert.deepEqual(verifyMilestone(root, 'TARGET', 1), ['TEST-NOTICE'])

  const readScope = await reportContext(await loadProject(root))
  const requirement = (report: Report) => report.coverage.find(row => row.requirement.id === 'REQ-HANDOFF')!
  const mvp = readScope('MVP')
  assert.equal(requirement(mvp).requirement.title, publishedTitle)
  assert.match(requirement(mvp).requirement.description!, /only to the first active reservation/)
  assert.equal(requirement(mvp).state, 'verified')
  assert.deepEqual(requirement(mvp).scenarios.map(scenario => [scenario.id, scenario.tests]), [
    ['SCN-HANDOFF', ['test:TEST-HANDOFF']],
  ])

  const target = readScope('TARGET')
  assert.equal(requirement(target).requirement.title, draftTitle)
  assert.match(requirement(target).requirement.description!, /email the next reader/)
  assert.deepEqual(requirement(target).scenarios.map(scenario => [scenario.id, scenario.tests]), [
    ['SCN-HANDOFF', ['test:TEST-NOTICE']],
    ['SCN-NO-NOTICE', ['test:TEST-NOTICE']],
  ])
  assert.equal(target.nodes.find(node => node.id === 'TASK-QUEUE')?.dependencyContext, true)
  assert.equal(target.nodes.find(node => node.id === 'TASK-NOTICE')?.state, 'failed')
  assert.equal(requirement(readScope()).requirement.title, draftTitle)
  assert.equal(requirement(readScope('MVP')).requirement.title, publishedTitle)

  const published = await readFile(join(root, canonical), 'utf8')
  await writeFile(join(root, canonical), published.slice(0, published.indexOf('### Requirement: ' + publishedTitle)) + draftSpec)
  await rename(join(root, draft), join(root, 'openspec/changes/archive/2026-12-03-pickup-notification'))
  const afterArchive = await reportContext(await loadProject(root))
  assert.equal(requirement(afterArchive('MVP')).requirement.title, draftTitle)
  assert.deepEqual(requirement(afterArchive('MVP')).scenarios.map(scenario => scenario.tests), [[], []])
  assert.equal(requirement(afterArchive('TARGET')).requirement.title, draftTitle)
  assert.deepEqual(requirement(afterArchive('TARGET')).scenarios.map(scenario => scenario.tests), [
    ['test:TEST-NOTICE'], ['test:TEST-NOTICE'],
  ])
})
