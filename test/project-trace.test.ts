import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { cp, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import type { TestContext } from 'node:test'
import type { Report } from '../src/report.ts'

const cli = fileURLToPath(new URL('../src/cli.ts', import.meta.url))
const fixture = fileURLToPath(new URL('../examples/tasklist/', import.meta.url))
const archive = 'openspec/changes/archive/2026-11-30-add-tasklist'
const active = 'openspec/changes/add-tasklist'
const canon = 'openspec/specs/tasklist/spec.md'
const identity = {
  GIT_AUTHOR_NAME: 'Project Trace Test',
  GIT_AUTHOR_EMAIL: 'project-trace@example.invalid',
  GIT_COMMITTER_NAME: 'Project Trace Test',
  GIT_COMMITTER_EMAIL: 'project-trace@example.invalid',
}

function run(root: string, command: string, args: string[], status = 0) {
  const result = spawnSync(command, args, { cwd: root, encoding: 'utf8', env: { ...process.env, ...identity } })
  assert.ifError(result.error)
  assert.equal(result.status, status, [command, ...args, result.stdout, result.stderr].join('\n'))
  return result.stdout.trimEnd()
}

const pt = (root: string, args: string[], code = 0) => run(root, process.execPath, [cli, ...args], code)
const git = (root: string, ...args: string[]) => run(root, 'git', args)
const report = (root: string, ...args: string[]): Report => JSON.parse(pt(root, ['status', '--json', ...args]))
const title = (r: Report, kind: string, id: string) => {
  const record = r.nodes.find(node => node.kind === kind && node.id === id)
  assert.ok(record, `missing ${kind}:${id}`)
  return record
}

async function folder(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'project-trace-test-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  return root
}

async function demo(t: TestContext, mode: 'active' | 'archived' = 'archived') {
  const root = await folder(t)
  await cp(fixture, root, { recursive: true })
  if (mode === 'active') {
    await rename(join(root, archive), join(root, active))
    await rm(join(root, canon))
  }
  git(root, 'init', '-b', 'main')
  git(root, 'add', '.')
  git(root, 'commit', '-m', 'tasklist: implemented fixtures', '-m',
    'Change: add-tasklist\nTask: TASK-ADD\nTask: TASK-READY\nRequirement: REQ-ADD\nRequirement: REQ-READY')
  return root
}

test('init preserves existing content and unrelated staging and can be rerun', async t => {
  const root = await folder(t)
  git(root, 'init', '-b', 'main')
  const original = '# Custom ignores\nlocal.log\n'
  await writeFile(join(root, '.gitignore'), original)
  await writeFile(join(root, 'unrelated.txt'), 'existing work\n')
  git(root, 'add', 'unrelated.txt')
  pt(root, ['init', '--skill', 'codex'])
  assert.equal(await readFile(join(root, '.gitignore'), 'utf8'), original)
  assert.equal(git(root, 'diff', '--cached', '--name-only'), 'unrelated.txt')
  assert.match(git(root, 'ls-tree', '-r', '--name-only', 'HEAD'), /\.agents\/skills\/project-trace\/SKILL\.md/)
  assert.match(pt(root, ['validate', '--strict']), /Trace is valid/)
  assert.match(pt(root, ['init', '--skill', 'codex']), /0 files created/)
  assert.equal(git(root, 'rev-list', '--count', 'HEAD'), '1')
})

test('CLI walks a planned task from blocked to verified and indexes Git trailers and files', async t => {
  const root = await demo(t, 'active')
  const path = join(root, active, 'tasks.md')
  const completed = await readFile(path, 'utf8')
  await writeFile(path, completed.replaceAll('[x]', '[ ]'))
  assert.equal(title(report(root, '--milestone', 'MVP'), 'task', 'TASK-READY').state, 'blocked')
  pt(root, ['task', 'start', 'TASK-READY'], 2)
  pt(root, ['task', 'start', 'TASK-ADD', '--agent', 'codex'])
  assert.equal(title(report(root), 'task', 'TASK-ADD').agents?.[0].agent, 'codex')
  await writeFile(path, completed)
  await writeFile(join(root, 'app-note.md'), 'Code impact from Git only.\n')
  git(root, 'add', 'app-note.md', active + '/tasks.md')
  pt(root, ['commit', '-m', 'test: link task readiness', '--task', 'TASK-READY'])
  assert.match(git(root, 'log', '-1', '--format=%B'), /Change: add-tasklist\nTask: TASK-READY\nRequirement: REQ-READY/)
  pt(root, ['verify', '--milestone', 'MVP'])
  pt(root, ['coverage', '--milestone', 'MVP', '--check'])
  const milestone = report(root, '--milestone', 'MVP')
  assert.equal(title(milestone, 'relation', 'cli_to_planner').state, 'verified')
  assert.match(pt(root, ['inspect', 'commit', git(root, 'rev-parse', 'HEAD')]), /file:app-note\.md/)
  title(milestone, 'file', 'app-note.md')
  assert.equal(milestone.nodes.some(node => node.id === 'exporter'), false)
  assert.match(pt(root, ['diagram', '--view', 'target']), /CSV Exporter/)
  const indexed = JSON.parse(pt(root, ['sync', '--milestone', 'MVP', '--json']))
  assert.equal(indexed.nodes, milestone.nodes.length)
})

test('OpenSpec spec sync keeps equivalent active additions and rejects conflicting reuse of IDs', async t => {
  const root = await demo(t, 'active')
  await mkdir(join(root, 'openspec/specs/tasklist'), { recursive: true })
  await cp(join(fixture, canon), join(root, canon))
  pt(root, ['validate', '--strict'])
  const full = report(root)
  assert.equal(full.nodes.filter(node => node.id === 'REQ-ADD').length, 1)
  const original = await readFile(join(root, canon), 'utf8')
  await writeFile(join(root, canon), original.replace('persist it', 'discard it'))
  const result = JSON.parse(pt(root, ['validate', '--json'], 1))
  assert.ok(result.issues.some((issue: { message: string }) => issue.message.includes('Duplicate requirement:REQ-ADD')))
})

test('archived tasks and tests stay visible with verification after archive', async t => {
  const root = await demo(t)
  pt(root, ['validate', '--strict'])
  pt(root, ['verify', '--milestone', 'MVP'])
  const status = pt(root, ['status', '--milestone', 'MVP'])
  assert.match(status, /verified\s+task\s+TASK-ADD.*\[archived\]/)
  assert.match(status, /passed\s+test\s+TEST-READY.*\[archived\]/)
  pt(root, ['coverage', '--milestone', 'MVP', '--check'])
})

test('a direct integration test is required for each relationship', async t => {
  const root = await demo(t, 'active')
  const path = join(root, active, 'trace.yaml')
  const original = await readFile(path, 'utf8')
  await writeFile(path, original.replace('verifies: [SCN-READY]\n    relations: [cli_to_planner]\n    files: [test', 'verifies: [SCN-READY]\n    files: [test'))
  pt(root, ['verify', '--milestone', 'MVP'])
  const current = report(root)
  assert.equal(title(current, 'scenario', 'SCN-READY').state, 'verified')
  assert.equal(title(current, 'relation', 'cli_to_planner').state, 'implemented')
})

test('evidence distinguishes failed, stale, and restored working-tree snapshots', async t => {
  const root = await demo(t)
  pt(root, ['verify', '--test', 'TEST-READY'])
  const planner = join(root, 'src/planner.mjs')
  const original = await readFile(planner, 'utf8')
  await writeFile(planner, original.replace('task.after.every', 'task.after.some'))
  assert.equal(title(report(root), 'test', 'TEST-READY').verification, 'stale')
  pt(root, ['verify', '--test', 'TEST-READY'], 1)
  const failure = report(root)
  assert.equal(title(failure, 'test', 'TEST-READY').verification, 'failed')
  assert.equal(title(failure, 'relation', 'cli_to_planner').state, 'failed')
  await writeFile(planner, original)
  assert.equal(title(report(root), 'test', 'TEST-READY').verification, 'passed')
})

test('validation rejects unknown IDs and task dependency cycles', async t => {
  const root = await demo(t, 'active')
  const path = join(root, active, 'trace.yaml')
  const original = await readFile(path, 'utf8')
  await writeFile(path, original.replace('depends_on: [TASK-ADD]', 'depends_on: [TASK-READY, TASK-UNKNOWN]'))
  const result = JSON.parse(pt(root, ['validate', '--json'], 1))
  assert.ok(result.issues.some((issue: { message: string }) => issue.message.includes('unavailable task:TASK-UNKNOWN')))
  assert.ok(result.issues.some((issue: { message: string }) => issue.message.includes('Task dependency cycle')))
})

test('verification records invalid evidence and stops if a command changes its checkout', async t => {
  const root = await demo(t, 'active')
  const path = join(root, active, 'trace.yaml')
  const original = await readFile(path, 'utf8')
  const command = "require('node:fs').writeFileSync('unexpected.txt', 'changed')"
  await writeFile(path, original.replace('command: [node, --test, test/storage.test.mjs]',
    `command: [node, -e, ${JSON.stringify(command)}]`))
  const results = JSON.parse(pt(root, ['verify', '--milestone', 'MVP', '--json'], 1))
  assert.equal(results.length, 1)
  assert.equal(results[0].test, 'TEST-ADD')
  assert.equal(results[0].result, 'invalid')
  assert.equal(title(report(root), 'test', 'TEST-READY').verification, 'missing')
  await rm(join(root, 'unexpected.txt'))
  assert.equal(title(report(root), 'test', 'TEST-ADD').verification, 'invalid')
})

test('missing stable IDs fail normal validation and CI before an uncovered scenario can be skipped', async t => {
  const root = await demo(t)
  const file = join(root, canon)
  await writeFile(file, (await readFile(file, 'utf8')) + '\n#### Scenario: Missing coverage\n\n- **THEN** the second task is saved\n')
  git(root, 'commit', '-am', 'spec: add acceptance condition')
  for (const command of [['validate'], ['ci', 'run'], ['ci', 'gate', '--milestone', 'MVP', '--require-ci']]) {
    const { issues } = JSON.parse(pt(root, [...command, '--json'], 1))
    assert.ok(issues.some((issue: { severity: string; message: string }) =>
      issue.severity === 'error' && issue.message.includes('stable scenario ID')))
  }
  await writeFile(file, (await readFile(file, 'utf8')).replace('<!-- id: REQ-ADD -->', ''))
  assert.match(pt(root, ['validate', '--json'], 1), /stable requirement ID/)
})

test('a scenario-only task verifies its requirement in coverage, the matrix and the CI gate', async t => {
  const root = await demo(t)
  const file = join(root, archive, 'trace.yaml')
  await writeFile(file, (await readFile(file, 'utf8')).replace('    capabilities: [CAP-LIST]\n    requirements: [REQ-ADD]\n', ''))
  git(root, 'commit', '-am', 'spec: link task through its scenario')
  pt(root, ['ci', 'run', '--milestone', 'MVP'])
  const coverage = JSON.parse(pt(root, ['coverage', '--milestone', 'MVP', '--check', '--json']))
  assert.equal(coverage.find((row: { requirement: { id: string } }) => row.requirement.id === 'REQ-ADD').state, 'verified')
  assert.match(pt(root, ['matrix', '--milestone', 'MVP']), /REQ-ADD.*SCN-ADD.*verified.*TASK-ADD/)
  pt(root, ['ci', 'gate', '--milestone', 'MVP', '--require-ci'])
})

test('a reused capability aggregates only the requirements in the selected milestone', async t => {
  const root = await demo(t)
  const later = join(root, 'openspec/changes/extend-list')
  await mkdir(join(later, 'specs/extra'), { recursive: true })
  await writeFile(join(later, 'specs/extra/spec.md'), '## ADDED Requirements\n\n### Requirement: Extra behavior\n<!-- id: REQ-EXTRA -->\n\n#### Scenario: Later case\n<!-- id: SCN-EXTRA -->\n')
  await writeFile(join(later, 'tasks.md'), '- [ ] TASK-EXTRA Extend the capability\n')
  await writeFile(join(later, 'trace.yaml'), `change: extend-list
milestone: TARGET
capabilities:
  - id: CAP-LIST
    name: Manage persistent tasks
    requirements: [REQ-EXTRA]
tasks:
  - id: TASK-EXTRA
    capabilities: [CAP-LIST]
    verifies: [SCN-EXTRA]
`)
  pt(root, ['validate', '--strict'])
  pt(root, ['verify', '--milestone', 'MVP'])
  assert.equal(title(report(root, '--milestone', 'MVP'), 'capability', 'CAP-LIST').state, 'verified')
  assert.equal(title(report(root, '--milestone', 'TARGET'), 'capability', 'CAP-LIST').state, 'planned')
  assert.notEqual(title(report(root), 'capability', 'CAP-LIST').state, 'verified')
  // The same requirement can be in MVP through a different capability.
  const manifest = join(root, archive, 'trace.yaml')
  await writeFile(manifest, (await readFile(manifest, 'utf8')).replace('requirements: [REQ-READY]', 'requirements: [REQ-READY, REQ-EXTRA]'))
  pt(root, ['verify', '--milestone', 'MVP'])
  const mvp = report(root, '--milestone', 'MVP')
  assert.equal(title(mvp, 'capability', 'CAP-LIST').state, 'verified')
  assert.ok(mvp.nodes.some(n => n.id === 'REQ-EXTRA'))
  assert.ok(!mvp.edges.some(e => e.from === 'capability:CAP-LIST' && e.to === 'requirement:REQ-EXTRA'))
})

test('OpenSpec FROM/TO renames preserve IDs, scenarios, evidence and change links through archive', async t => {
  const root = await demo(t)
  const folder = join(root, 'openspec/changes/rename-list')
  const delta = join(folder, 'specs/tasklist/spec.md')
  await mkdir(join(folder, 'specs/tasklist'), { recursive: true })
  const oldName = 'Persistent task list'
  const newName = 'Durable task list'
  await writeFile(delta, `## RENAMED Requirements\n\n- FROM: \`### Requirement: ${oldName}\`\n- TO: \`### Requirement: ${newName}\`\n`)
  const assertRenamed = () => {
    pt(root, ['validate', '--strict'])
    const r = report(root)
    assert.equal(title(r, 'requirement', 'REQ-ADD').title, newName)
    assert.ok(r.edges.some(edge => edge.from === 'change:rename-list' && edge.type === 'changes' && edge.to === 'requirement:REQ-ADD'))
    assert.equal(title(r, 'scenario', 'SCN-ADD').archived, false)
  }
  assertRenamed()
  pt(root, ['verify', '--milestone', 'MVP'])
  pt(root, ['coverage', '--milestone', 'MVP', '--check'])
  const canonical = join(root, canon)
  await writeFile(canonical, (await readFile(canonical, 'utf8')).replace(oldName, newName))
  assertRenamed()
  await rename(folder, join(root, 'openspec/changes/archive/2026-12-01-rename-list'))
  assertRenamed()
})
