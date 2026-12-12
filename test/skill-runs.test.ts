import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { appendFile, cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import { configSchema } from '../src/schema.ts'

const cli = fileURLToPath(new URL('../src/cli.ts', import.meta.url))
const library = fileURLToPath(new URL('../examples/library-pickup/', import.meta.url))

async function fixture(t: TestContext, preferences = '') {
  const root = await mkdtemp(join(tmpdir(), 'trace-skills-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  await cp(library, root, { recursive: true })
  const config = join(root, 'trace.config.yaml')
  await appendFile(config, '  NEXT: Notify readers\n' + preferences)
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim()
  git('init', '-q')
  git('config', 'user.name', 'Specialist fixture')
  git('config', 'user.email', 'skills@example.test')
  git('add', '.')
  git('commit', '-qm', 'feat: deliver pickup', '-m', 'Task: TASK-QUEUE\nTask: TASK-HANDOFF')
  function pt(args: string[], status = 0) {
    const run = spawnSync(process.execPath, [cli, ...args, '--json'], { cwd: root, encoding: 'utf8' })
    assert.ifError(run.error)
    assert.equal(run.status, status, run.stderr + run.stdout)
    return status === 2 ? run.stderr : JSON.parse(run.stdout)
  }
  const start = (role: string, ...flags: string[]) => pt(['skill', 'start', role, '--milestone', 'MVP', ...flags])
  const history = () => pt(['skill', 'history', '--milestone', 'MVP'])
  return { root, config, git, pt, start, history }
}

test('skill preferences are ordered identifiers with no recursive or executable entries', () => {
  for (const skills of [{ other: [] }, { domain: ['project-trace'] }, { tdd: ['x', 'x'] },
    { design: ['../tool'] }, { review: ['echo command'] }, { clarify: 'grill-me' }]) {
    assert.equal(configSchema.safeParse({ version: 1, skills }).success, false)
  }
})

test('next selects from session availability without recording work, and built-in results are checked too', async t => {
  const { config, pt, git, history } = await fixture(t, 'skills:\n  clarify: [team:ask, grill-me]\n')
  const flags = ['--milestone', 'NEXT', '--available-skill', 'grill-me', '--available-skill', 'team:ask']
  const step = pt(['next', ...flags])
  assert.equal(step.specialists[0].skill, 'team:ask')
  assert.equal(pt(['next', '--milestone', 'NEXT', '--available-skill', 'grill-me']).specialists[0].skill, 'grill-me')
  assert.deepEqual(pt(['skill', 'history']), [])
  const run = pt(['skill', 'start', 'clarify', '--milestone', 'NEXT'])
  assert.equal(run.selection.skill, null)
  assert.equal(run.selection.reason, 'unavailable')
  const finish = ['skill', 'finish', run.id, '--summary', 'Notify the next eligible reader', '--output', 'milestone:NEXT']
  assert.equal(pt(finish, 1).status, 'needs-work')
  assert.deepEqual(history(), [])
  assert.equal(git('status', '--porcelain'), '')
  await writeFile(config, (await readFile(config, 'utf8')).replace('NEXT: Notify readers',
    'NEXT: { title: Notify readers, goal: Notify the next eligible reader }'))
  const completed = pt(finish)
  assert.equal(completed.status, 'completed')
  assert.equal(completed.previousChecks.length, 1)
  assert.match(completed.previousChecks[0].errors.join(' '), /goal/)
})

test('a domain result passes to design and review across sessions, with scoped and immutable records', async t => {
  const { root, git, pt, start, history } = await fixture(t, 'skills:\n  design: [team-design]\n  review: []\n')
  const domain = start('domain', '--available-skill', 'domain-modeling', '--agent', 'codex')
  assert.equal(domain.selection.skill, 'domain-modeling')
  assert.equal(domain.context.glossary, 'GLOSSARY.md')
  assert.deepEqual(history()[0].started, domain.started)
  const handoff = ['skill', 'start', 'design', '--from', domain.id, '--milestone']
  assert.match(pt([...handoff, 'MVP'], 2), /completed/)
  const submit = ['skill', 'finish', domain.id, '--summary', 'The first waiting reader becomes eligible.', '--output']
  const invalid = pt([...submit, 'component:pickup'], 1)
  assert.equal(invalid.status, 'needs-work')
  assert.match(invalid.result.errors.join(' '), /domain/)
  assert.equal(pt([...submit, 'domain:DOM-ELIGIBLE']).status, 'completed')
  assert.match(pt([...submit, 'domain:DOM-ELIGIBLE'], 2), /closed/)
  assert.match(pt([...handoff, 'NEXT'], 2), /milestone/)
  const design = start('design', '--from', domain.id, '--available-skill', 'team-design')
  assert.equal(design.selection.skill, 'team-design')
  assert.equal(design.from.summary, 'The first waiting reader becomes eligible.')
  assert.deepEqual(design.from.outputs, ['domain:DOM-ELIGIBLE'])
  assert.equal(design.from.sources[0].path, 'GLOSSARY.md')
  assert.ok(design.from.sources[0].line > 0)
  assert.equal(design.from.id, domain.id)
  const designed = pt(['skill', 'finish', design.id, '--summary', 'Pickup owns the handoff.',
    '--output', 'component:pickup', '--output', 'relation:cli_to_pickup'])
  assert.equal(designed.status, 'completed')
  const review = start('review', '--from', design.id, '--available-skill', 'code-review')
  assert.equal(review.selection.reason, 'disabled')
  assert.equal(review.selection.skill, null)
  const result = ['skill', 'finish', review.id, '--summary', 'Check cancellation without a successor.',
    '--output', 'scenario:SCN-HANDOFF']
  assert.equal(pt(result, 1).status, 'needs-work')
  assert.equal(pt([...result, '--verdict', 'changes-requested']).result.verdict, 'changes-requested')
  assert.equal(history().length, 3)
  assert.equal(git('status', '--porcelain'), '')
  assert.equal(pt(['next', '--milestone', 'MVP']).stage, 'approve')

  await writeFile(join(root, 'note.md'), 'new work')
  assert.match(pt([...handoff, 'MVP'], 2), /stale/)
  assert.ok(history().every((item: { current: boolean }) => !item.current))
  const stop = start('domain')
  assert.equal(pt(['skill', 'fail', stop.id, '--summary', 'No agreed term']).status, 'failed')
  assert.match(pt(['skill', 'start', 'review', '--from', stop.id, '--milestone', 'MVP'], 2), /completed/)
  assert.match(pt(['skill', 'fail', '../run', '--summary', 'bad id'], 2), /run ID/)
})

test('TDD requires current evidence for the focused failure, and review pins its checkout', async t => {
  const { root, git, pt, start } = await fixture(t)
  // Model a flaky dependency without changing the checkout between runs.
  await appendFile(join(root, 'test/handoff.test.mjs'), `
import { existsSync } from 'node:fs'
if (existsSync('.project-trace/down')) throw new Error('unavailable')
`)
  git('commit', '-qam', 'test: model a service outage')
  pt(['milestone', 'approve', 'MVP', '--by', 'Reader'])
  git('commit', '-qam', 'docs: record approval')
  const file = join(root, 'src/pickup.mjs')
  const original = await readFile(file, 'utf8')
  await writeFile(file, original.replace('state.heldFor = state.waiting.shift() ?? null', 'state.heldFor = null'))
  pt(['verify', '--milestone', 'MVP'], 1)
  const run = start('tdd', '--available-skill', 'tdd')
  assert.deepEqual(run.context.focus, ['test:TEST-HANDOFF'])
  const finish = ['skill', 'finish', run.id, '--summary', 'Exercise reservation handoff', '--output']
  assert.equal(pt([...finish, 'test:TEST-QUEUE'], 1).status, 'needs-work')
  assert.equal(pt([...finish, 'test:TEST-HANDOFF'], 1).status, 'needs-work')
  await writeFile(file, original)
  assert.equal(pt([...finish, 'test:TEST-HANDOFF'], 1).status, 'needs-work')
  pt(['verify', '--test', 'TEST-HANDOFF'])
  assert.equal(pt([...finish, 'test:TEST-HANDOFF']).status, 'completed')
  const review = start('review', '--from', run.id, '--available-skill', 'code-review')
  assert.equal(review.from.skill, 'tdd')
  await writeFile(join(root, '.project-trace/down'), '')
  pt(['verify', '--test', 'TEST-HANDOFF'], 1)
  assert.match(pt(['skill', 'start', 'review', '--milestone', 'MVP', '--from', run.id], 2), /no longer passes/)
  await appendFile(file, '\n')
  const rejected = pt(['skill', 'finish', review.id, '--output', 'test:TEST-HANDOFF',
    '--verdict', 'clear', '--summary', 'No issues found'], 1)
  assert.match(rejected.result.errors.join(' '), /checkout/)
})
