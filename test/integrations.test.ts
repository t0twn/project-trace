import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { cp, mkdir, mkdtemp, readFile, rename, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, delimiter, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import type { TestContext } from 'node:test'
import { LikeC4 } from 'likec4'
import { dashboardReport } from '../src/server.ts'

const cli = fileURLToPath(new URL('../src/cli.ts', import.meta.url))
const example = fileURLToPath(new URL('../examples/tasklist/', import.meta.url))
const active = 'openspec/changes/add-tasklist'
const archived = 'openspec/changes/archive/2026-11-30-add-tasklist'
const identity = {
  GIT_AUTHOR_NAME: 'Trace Integration',
  GIT_AUTHOR_EMAIL: 'trace@example.invalid',
  GIT_COMMITTER_NAME: 'Trace Integration',
  GIT_COMMITTER_EMAIL: 'trace@example.invalid',
}

function call(root: string, command: string, args: string[], status = 0, input?: string, extra?: NodeJS.ProcessEnv) {
  const result = spawnSync(command, args, { cwd: root, encoding: 'utf8', env: { ...process.env, ...identity, ...extra }, input })
  assert.ifError(result.error)
  assert.equal(result.status, status, [command, ...args, result.stdout, result.stderr].join('\n'))
  return { ...result, stdout: result.stdout.trimEnd() }
}

const git = (root: string, ...args: string[]) => call(root, 'git', args).stdout
const pt = (root: string, args: string[], status = 0, input?: unknown) =>
  call(root, process.execPath, [cli, ...args], status, input === undefined ? undefined : JSON.stringify(input)).stdout
const data = (root: string, command: string[], status = 0) => JSON.parse(pt(root, [...command, '--json'], status))

async function temporary(t: TestContext) {
  const path = await mkdtemp(join(tmpdir(), 'trace-integration-'))
  t.after(() => rm(path, { force: true, recursive: true }))
  return path
}

async function project(t: TestContext, isActive = false) {
  const root = await temporary(t)
  await cp(example, root, { recursive: true })
  if (isActive) {
    await rename(join(root, archived), join(root, active))
    await rm(join(root, 'openspec/specs/tasklist/spec.md'))
    const tasks = join(root, active, 'tasks.md')
    await writeFile(tasks, (await readFile(tasks, 'utf8')).replace('[x] 2.1', '[ ] 2.1'))
  }
  git(root, 'init', '-b', 'main')
  git(root, 'add', '.')
  git(root, 'commit', '-m', 'fixture: tasklist', '-m', 'Change: add-tasklist\nTask: TASK-ADD\nTask: TASK-READY')
  return root
}

test('native hook registration preserves settings and sessions follow tasks and turn completion', async t => {
  const root = await project(t, true)
  await mkdir(join(root, '.claude'), { recursive: true })
  const original = { env: { CUSTOM_OPTION: 'kept' }, hooks: { Stop: [{ hooks: [{ type: 'command', command: 'existing' }] }] } }
  await writeFile(join(root, '.claude/settings.json'), JSON.stringify(original))
  for (const client of ['codex', 'claude']) {
    pt(root, ['hook', 'install', client, '--executable', cli])
    pt(root, ['hook', 'install', client, '--executable', cli])
    const config = JSON.parse(await readFile(join(root, client === 'codex' ? '.codex/hooks.json' : '.claude/settings.json'), 'utf8'))
    assert.equal(config.hooks.SessionStart.length, 1)
    if (client === 'claude') {
      assert.deepEqual(config.env, original.env)
      assert.equal(config.hooks.Stop[0].hooks[0].command, 'existing')
      assert.equal(config.hooks.Stop.length, 2)
    }
    const session = 'trace-session-' + client
    const emit = (event: string, fields = {}) => pt(root, ['hook', 'receive', client], 0,
      { cwd: join(root, 'src'), session_id: session, hook_event_name: event, ...fields })
    emit('SessionStart')
    assert.equal(emit('UserPromptSubmit', { prompt: 'Implement TASK-READY\nprivate prompt content' }), '')
    const working = data(root, ['agents']).find((entry: { session: string }) => entry.session === session)
    assert.equal(working.task, 'TASK-READY')
    assert.equal(working.state, 'working')
    const task = data(root, ['status']).nodes.find((entry: { id: string }) => entry.id === 'TASK-READY')
    assert.ok(task.agents.some((entry: { agent: string }) => entry.agent === client))
    emit('Stop')
    assert.equal(data(root, ['agents']).find((entry: { session: string }) => entry.session === session).state, 'idle')
    emit('SessionEnd')
    assert.equal(data(root, ['agents']).find((entry: { session: string }) => entry.session === session).state, 'ended')
  }
  const files = git(root, 'status', '--porcelain', '--untracked-files=all')
  assert.doesNotMatch(files, /\.project-trace/)
})

test('actual Git hooks check the index and trailers and regenerate after commit', async t => {
  const root = await project(t, true)
  pt(root, ['hook', 'install', 'git', '--executable', cli])
  const file = join(root, active, 'trace.yaml')
  const original = await readFile(file, 'utf8')
  const previous = git(root, 'rev-parse', 'HEAD')
  await writeFile(file, original.replace('depends_on: [TASK-ADD]', 'depends_on: [TASK-MISSING]'))
  git(root, 'add', active + '/trace.yaml')
  await writeFile(file, original)
  const indexFailure = call(root, 'git', ['commit', '-m', 'should fail'], 1)
  assert.match(indexFailure.stderr, /unavailable task:TASK-MISSING/)
  assert.equal(git(root, 'rev-parse', 'HEAD'), previous)
  git(root, 'add', active + '/trace.yaml')
  await writeFile(join(root, 'note.txt'), 'deliverable\n')
  git(root, 'add', 'note.txt')
  const trailerFailure = call(root, 'git', ['commit', '-m', 'should fail', '-m', 'Task: TASK-MISSING'], 1)
  assert.match(trailerFailure.stderr, /Commit references unavailable task:TASK-MISSING/)
  git(root, 'commit', '-m', 'test: traced via standard Git', '-m', 'Task: TASK-READY')
  const index = JSON.parse(await readFile(join(root, '.project-trace/index.json'), 'utf8'))
  assert.equal(index.snapshot.commit, git(root, 'rev-parse', 'HEAD'))
  assert.ok(index.nodes.some((node: { id: string }) => node.id === 'note.txt'))
  const native = JSON.parse(await readFile(join(root, '.project-trace/likec4/current.json'), 'utf8'))
  assert.ok(native.workspace)
})

test('CI evidence streams between clean clones with provenance and becomes stale on edits', async t => {
  const runner = await project(t)
  const user = await temporary(t)
  git(user, 'clone', runner, '.')
  const output = join(await temporary(t), 'evidence.json')
  const bundle = data(runner, ['ci', 'run', '--milestone', 'MVP', '--out', output, '--provider', 'local-ci', '--run', '42'])
  assert.equal(bundle.results.length, 2)
  assert.ok(bundle.results.every((item: { result: string }) => item.result === 'passed'))
  assert.equal(data(user, ['ci', 'gate', '--milestone', 'MVP', '--require-ci'], 1).valid, false)
  const imported = data(user, ['ci', 'import', output])
  assert.equal(imported.current, true)
  assert.equal(imported.source.run, '42')
  assert.equal(data(user, ['ci', 'gate', '--milestone', 'MVP', '--require-ci']).valid, true)
  assert.equal(data(user, ['inspect', 'test', 'TEST-READY']).node.evidence.ci.provider, 'local-ci')
  pt(user, ['verify', '--test', 'TEST-READY'])
  assert.equal(data(user, ['ci', 'gate', '--milestone', 'MVP', '--require-ci']).valid, true)
  await writeFile(join(user, 'dirty.txt'), 'current module revision drift')
  assert.equal(data(user, ['inspect', 'test', 'TEST-READY']).node.verification, 'stale')
  assert.equal(data(user, ['ci', 'gate', '--milestone', 'MVP', '--require-ci'], 1).valid, false)
})

test('a later failing test for a shared interaction does not fail its prerequisite task', async t => {
  const root = await project(t)
  const folder = join(root, 'openspec/changes/later-integration')
  await mkdir(folder, { recursive: true })
  await writeFile(join(folder, 'tasks.md'), '- [ ] 1.1 TASK-LATER Exercise the shared planner from a later change\n')
  await writeFile(join(folder, 'trace.yaml'), `change: later-integration
milestone: TARGET
tasks:
  - id: TASK-LATER
    weight: 3
    relations: [cli_to_planner]
    depends_on: [TASK-READY]
tests:
  - id: TEST-LATER
    kind: integration
    name: Failure in the later change
    command: [node, -e, "process.exit(1)"]
    relations: [cli_to_planner]
`)
  pt(root, ['verify', '--test', 'TEST-LATER'], 1)
  assert.equal(data(root, ['inspect', 'task', 'TASK-READY']).node.state, 'implemented')
  assert.equal(data(root, ['inspect', 'task', 'TASK-LATER']).node.state, 'failed')
  assert.equal(data(root, ['inspect', 'relation', 'cli_to_planner']).node.state, 'failed')
  const target = data(root, ['status', '--milestone', 'TARGET'])
  assert.equal(target.progress.totalWeight, 3)
  assert.equal(target.nodes.find((node: { id: string }) => node.id === 'TASK-READY').dependencyContext, true)
  assert.ok(target.edges.some((edge: { type: string; to: string }) => edge.type === 'depends_on' && edge.to === 'task:TASK-READY'))
})

test('native LikeC4 workspace renders target, milestone and verified interaction exactly', async t => {
  const root = await project(t)
  pt(root, ['verify', '--milestone', 'MVP'])
  const native = data(root, ['likec4'])
  const c4 = await LikeC4.fromWorkspace(native.workspace, { logger: false })
  try {
    assert.deepEqual(c4.getErrors(), [])
    const model = await c4.layoutedModel(native.project)
    const target = model.view('projectTraceTarget').$layouted
    assert.ok(target.nodes.some(node => node.modelRef === 'exporter'))
    const progress = native.views.find((view: { milestone: string; progress: boolean }) => view.milestone === 'MVP' && view.progress)
    const mvp = model.view(progress.id).$layouted
    assert.equal(mvp.nodes.some(node => node.modelRef === 'exporter'), false)
    const planner = mvp.edges.find(edge => edge.target === 'planner')
    assert.equal(planner?.color, 'green')
    assert.match(planner?.label ?? '', /verified/)
  } finally {
    await c4.dispose()
  }
})

test('dashboard projections keep milestone membership and preserve parallel interaction identities', async t => {
  const root = await project(t)
  const modelFile = join(root, 'docs/architecture/model.c4')
  const model = await readFile(modelFile, 'utf8')
  await writeFile(modelFile, model.replace('  cli -> storage', "  cli -> planner 'Selects ready tasks'\n  cli -> storage"))
  const target = await dashboardReport(root)
  assert.equal(target.projectName, basename(root))
  assert.deepEqual(target.nodes.find(node => node.id === 'exporter')?.milestones, [])
  assert.deepEqual(target.nodes.find(node => node.id === 'cli_to_planner')?.milestones, ['MVP'])
  const planner = target.architectureViews.structure?.edges.filter(edge => edge.target === 'planner') ?? []
  const expected = target.nodes.filter(node => node.kind === 'relation' && node.title === 'Selects ready tasks')
  assert.equal(expected.length, 2)
  assert.deepEqual(planner.flatMap(edge => edge.traceRelations).sort(), expected.map(node => node.key).sort())
  const mvp = await dashboardReport(root, 'MVP')
  assert.deepEqual(mvp.milestones, target.milestones)
  assert.equal(mvp.architecture, mvp.architectureViews.progress)
  for (const layout of Object.values(mvp.architectureViews)) {
    assert.ok(layout)
    assert.equal(layout.nodes.some(node => node.modelRef === 'exporter'), false)
    assert.deepEqual(layout.edges.filter(edge => edge.target === 'planner').flatMap(edge => edge.traceRelations), ['relation:cli_to_planner'])
  }
  await assert.rejects(() => dashboardReport(root, 'absent'), /Unknown milestone/)
})

test('GitHub watch imports the exact workflow attempt and rebuilds an inspectable SQLite graph', async t => {
  const runner = await project(t)
  const user = await temporary(t)
  git(user, 'clone', runner, '.')
  const fixtures = await temporary(t)
  const bundle = join(fixtures, 'evidence.json')
  call(runner, process.execPath, [cli, 'ci', 'run', '--milestone', 'MVP', '--out', bundle], 0, undefined, {
    GITHUB_ACTIONS: 'true', GITHUB_RUN_ID: '123456789', GITHUB_RUN_ATTEMPT: '2',
    GITHUB_REPOSITORY: 'example/trace', GITHUB_SERVER_URL: 'https://github.com',
  })
  await writeFile(join(fixtures, 'gh'), `#!/usr/bin/env node
const fs = require('node:fs')
const path = require('node:path')
const args = process.argv.slice(2)
const value = key => args[args.indexOf(key) + 1]
if (value('--repo') !== 'example/trace') process.exit(22)
if (args[1] === 'list' && value('--workflow') === 'project-trace.yml') {
  console.log(JSON.stringify([{databaseId: 123456789, attempt: 2}]))
} else if (args[1] === 'view' && args[2] === '123456789') {
  console.log(JSON.stringify({status: 'completed', headSha: process.env.TRACE_COMMIT, attempt: 2,
    url: 'https://github.com/example/trace/actions/runs/123456789'}))
} else if (args[1] === 'download' && value('--name') === 'project-trace-evidence') {
  fs.copyFileSync(process.env.TRACE_BUNDLE, path.join(value('--dir'), 'evidence.json'))
} else process.exit(23)
`, { mode: 0o755 })
  const env = { ...process.env, PATH: fixtures + delimiter + process.env.PATH,
    TRACE_BUNDLE: bundle, TRACE_COMMIT: git(user, 'rev-parse', 'HEAD') }
  const child = spawn(process.execPath, [cli, 'watch', '--interval', '1', '--github', 'example/trace'],
    { cwd: user, env, stdio: ['ignore', 'ignore', 'pipe'] })
  let errors = ''
  child.stderr?.on('data', chunk => { errors += chunk })
  t.after(() => { child.kill() })
  const before = Date.now()
  const index = join(user, '.project-trace/index.sqlite')
  const { DatabaseSync } = await import('node:sqlite')
  const inspect = async (condition: (entry: { state: string; evidence: { ci?: { attempt: string } } }) => boolean) => {
    while (Date.now() - before < 16_000) {
      if (await readFile(index).catch(() => null)) {
        const db = new DatabaseSync(index, { readOnly: true })
        try {
          const test = db.prepare("SELECT document FROM entities WHERE key = 'test:TEST-READY'").get()
          if (test && condition(JSON.parse(String(test.document)))) return
        } finally { db.close() }
      }
      await delay(200)
    }
    assert.fail('Watch did not publish the expected state. ' + errors)
  }
  await inspect(entry => entry.state === 'verified' && entry.evidence.ci?.attempt === '2')
  await writeFile(join(user, 'changed.txt'), 'untracked code revision drift')
  await inspect(entry => entry.state === 'planned')
  const output = pt(user, ['matrix', '--milestone', 'MVP'])
  assert.match(output, /REQ-READY.*cli_to_planner.*TEST-READY/)
})

test('functional changes require a task in Git hooks and in CI across the submitted range', async t => {
  const root = await project(t)
  pt(root, ['hook', 'install', 'git', '--executable', cli])
  const base = git(root, 'rev-parse', 'HEAD')
  await writeFile(join(root, 'src/planner.mjs'), (await readFile(join(root, 'src/planner.mjs'), 'utf8')) + '\n')
  git(root, 'add', 'src/planner.mjs')
  const missing = call(root, 'git', ['commit', '-m', 'update planner', '-m', 'Requirement: REQ-READY'], 1)
  assert.match(missing.stderr, /require a Task trailer/)
  git(root, 'commit', '--no-verify', '-m', 'update planner')
  const unlinked = git(root, 'rev-parse', 'HEAD')
  const info = data(root, ['inspect', 'commit', unlinked])
  assert.ok(info.edges.some((edge: { type: string; to: string }) => edge.type === 'touches' && edge.to === 'file:src/planner.mjs'))
  assert.match(pt(root, ['ci', 'run', '--json'], 1), /requires a valid Task trailer/)
  await writeFile(join(root, 'README.md'), 'Documentation only\n')
  git(root, 'commit', '-am', 'docs: describe planner')
  assert.match(pt(root, ['ci', 'gate', '--milestone', 'MVP', '--base', base, '--json'], 1), /requires a valid Task trailer/)
  pt(root, ['ci', 'run', '--milestone', 'MVP', '--base', unlinked])
  pt(root, ['ci', 'gate', '--milestone', 'MVP', '--require-ci', '--base', unlinked])
  git(root, 'switch', '-c', 'planner-slice')
  const followup = 'openspec/changes/update-planner'
  await mkdir(join(root, followup), { recursive: true })
  await writeFile(join(root, followup, 'tasks.md'), '- [x] TASK-UPDATE Update the planner\n')
  await writeFile(join(root, followup, 'trace.yaml'), `change: update-planner
milestone: MVP
tasks:
  - id: TASK-UPDATE
    files: [src/planner.mjs]
`)
  await writeFile(join(root, 'src/planner.mjs'), (await readFile(join(root, 'src/planner.mjs'), 'utf8')) + '// traced change\n')
  git(root, 'add', followup, 'src/planner.mjs')
  git(root, 'commit', '-m', 'feat: update planner', '-m', 'Task: TASK-UPDATE')
  git(root, 'switch', 'main')
  git(root, 'merge', '--no-ff', '--no-edit', 'planner-slice')
  pt(root, ['ci', 'run', '--milestone', 'MVP'])
})

test('native views support the repository root and reuse architecture generations across unrelated edits', async t => {
  const root = await project(t)
  const before = data(root, ['likec4'])
  await writeFile(join(root, 'src/another.mjs'), 'export const ready = true\n')
  assert.equal(data(root, ['likec4']).workspace, before.workspace)
  const model = join(root, 'docs/architecture/model.c4')
  await writeFile(model, (await readFile(model, 'utf8')).replace('CSV Exporter', 'CSV Writer'))
  const updated = data(root, ['likec4'])
  assert.notEqual(updated.workspace, before.workspace)
  await utimes(before.workspace, new Date(0), new Date(0))
  assert.equal(data(root, ['likec4']).workspace, updated.workspace)
  await assert.rejects(readFile(before.layouts), { code: 'ENOENT' })
  const config = join(root, 'trace.config.yaml')
  await writeFile(config, (await readFile(config, 'utf8')).replace('docs/architecture', '.'))
  git(root, 'add', '.')
  git(root, 'commit', '-m', 'test: use root architecture')
  pt(root, ['validate', '--strict'])
  const initial = data(root, ['likec4'])
  await writeFile(join(root, 'src/another.mjs'), 'export const ready = false\n')
  assert.equal(data(root, ['likec4']).workspace, initial.workspace)
  git(root, 'commit', '-am', 'test: update unrelated example code')
  pt(root, ['ci', 'run', '--milestone', 'MVP'])
  pt(root, ['ci', 'gate', '--milestone', 'MVP', '--require-ci'])
  const generated = data(root, ['likec4'])
  const views = JSON.parse(await readFile(generated.layouts, 'utf8'))
  assert.ok(views.find((v: { id: string }) => v.id === 'projectTraceTarget').diagram.nodes.some((n: { title: string }) => n.title === 'CSV Writer'))
  pt(root, ['validate', '--strict'])
  pt(root, ['sync'])
  const source = await LikeC4.fromWorkspace(root, { logger: false })
  try {
    assert.deepEqual(source.getErrors(), [])
    assert.equal(source.documentCount(), 1)
  } finally { await source.dispose() }
})
