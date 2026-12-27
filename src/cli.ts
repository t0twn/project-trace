#!/usr/bin/env node
import { readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { agentEvent, snapshot, verify } from './evidence.ts'
import { commitFiles, gitRoot } from './git.ts'
import { formatSource, key, kinds } from './graph.ts'
import type { Kind } from './graph.ts'
import { initialize } from './init.ts'
import { architectureDiagram, dependencyDiagram, inspect, syncProject } from './output.ts'
import { loadProject } from './project.ts'
import type { Project } from './project.ts'
import { buildReport, milestoneScope } from './report.ts'
import { configSchema, skillName, skillRole, traceSchema } from './schema.ts'
import { serve } from './server.ts'
import { z } from 'zod'
import { agentSessions, clients, recordHook } from './agents.ts'
import { exists } from './files.ts'
import { installAgentHooks, installGitHooks, runGitHook } from './hooks.ts'
import { checkCommitTasks, ciSource, importBundle, pullGitHub, requireCleanCiCheckout, writeBundle } from './ci.ts'
import { nativeViews } from './native-views.ts'
import { watch } from './watch.ts'
import { matrix, matrixCsv } from './matrix.ts'
import { changesSinceApproval, delivery, milestoneFailures, recordMilestoneDecision } from './delivery.ts'
import { checkSpecDrift } from './drift.ts'
import { observeMilestone } from './events.ts'
import { milestoneSnapshot } from './snapshot.ts'
import { nextStep } from './workflow.ts'
import { finishSkill, skillHistory, startSkill, verdict } from './skill-runs.ts'
import type { SkillRun } from './skill-runs.ts'

const help = `Usage: project-trace [-C directory] <command> [options]

  observe              Read-only repository observation (observe help)
  init [directory] [--no-commit] [--skill codex|claude]
                       Install OpenSpec/LikeC4 scaffolding and commit it
  validate [--strict] [--base REV]
                       Check trace data and optionally compare approved behavior
  sync [--milestone ID]
                       Rebuild the local index and diagrams
  status [--milestone ID]
                       Show task, architecture and evidence state
  snapshot --milestone ID [--since CURSOR] [--json]
                       Read status, delivery, next step and skill history together
  events --milestone ID [--since CURSOR] [--interval SECONDS] [--once] [--json]
                       Emit a read-only notification whenever the snapshot changes
  next [--milestone ID] [--available-skill NAME ...]
                       Recommend a step and available methods without writing
  skill start ROLE [--milestone ID] [--available-skill NAME ...] [--from RUN] [--agent NAME]
                       Begin a clarify, domain, design, tdd or review run
  skill finish RUN --summary TEXT --output kind:ID [--output kind:ID ...]
                       Check results. Reviews need --verdict clear|changes-requested
  skill fail RUN --summary TEXT
                       Close an unsuccessful run
  skill history [--milestone ID]
                       Read local runs and results across sessions
  milestone show ID    Read the goal, decisions and current progress
  milestone approve|accept ID --by NAME
                       Record goal approval or delivery acceptance for this revision
  inspect KIND ID [--depth N]
                       Follow links in both directions (default depth: 1)
  coverage [--milestone ID] [--check]
                       Show scenario coverage and current verification
  matrix [--milestone ID] [--json]
                       Export a traceability matrix as CSV or JSON
  diagram [--milestone ID] [--view target|progress|tasks]
                       Print a Mermaid diagram
  task start|stop TASK-ID [--agent NAME]
                       Record an agent event (default agent: local)
  agents               List native agent sessions and task assignments
  hook install git|codex|claude [--executable PATH]
                       Register Git or native agent hooks in this repository
  ci run [--milestone ID] [--out FILE] [--base REV]
                       Run checks in a clean checkout and export test evidence
  ci import FILE       Import an evidence bundle from a trusted CI runner
  ci pull RUN [--repo OWNER/REPO]
                       Import a GitHub Actions artifact using gh
  ci gate --milestone ID [--require-ci] [--base REV]
                       Require verified behavior and architecture interactions
  likec4               Generate native target, milestone and progress views
  watch [--interval SECONDS] [--github OWNER/REPO] [--workflow FILE]
                       Refresh the local index, native views and optional CI evidence
  commit -m MESSAGE --task TASK-ID [--task TASK-ID] [-- PATH...]
                       Commit staged changes, or only explicit paths, with trace trailers
  verify [--test TEST-ID] [--change SLUG] [--milestone ID]
                       Execute test commands from the current project's trace files
  schema config|trace  Print a JSON Schema
  serve [--port N]     Open a localhost dashboard (default port: 4173)

Reports support --json. Exit codes: 0 success, 1 failed checks, 2 invalid usage or execution error.`

const options = {
  directory: { type: 'string', short: 'C' },
  json: { type: 'boolean' },
  help: { type: 'boolean', short: 'h' },
  version: { type: 'boolean' },
  'no-commit': { type: 'boolean' },
  skill: { type: 'string' },
  'available-skill': { type: 'string', multiple: true },
  from: { type: 'string' },
  summary: { type: 'string' },
  output: { type: 'string', multiple: true },
  verdict: { type: 'string' },
  strict: { type: 'boolean' },
  milestone: { type: 'string' },
  since: { type: 'string' },
  once: { type: 'boolean' },
  depth: { type: 'string' },
  check: { type: 'boolean' },
  view: { type: 'string' },
  agent: { type: 'string' },
  message: { type: 'string', short: 'm' },
  task: { type: 'string', multiple: true },
  test: { type: 'string', multiple: true },
  change: { type: 'string' },
  port: { type: 'string' },
  executable: { type: 'string' },
  out: { type: 'string' },
  base: { type: 'string' },
  provider: { type: 'string' },
  run: { type: 'string' },
  repo: { type: 'string' },
  'require-ci': { type: 'boolean' },
  interval: { type: 'string' },
  github: { type: 'string' },
  workflow: { type: 'string' },
  by: { type: 'string' },
} as const

const commands: Record<string, Array<keyof typeof options>> = {
  init: ['no-commit', 'skill', 'json'],
  validate: ['strict', 'base', 'json'],
  sync: ['milestone', 'json'],
  status: ['milestone', 'json'],
  snapshot: ['milestone', 'since', 'json'],
  events: ['milestone', 'since', 'interval', 'once', 'json'],
  next: ['milestone', 'available-skill', 'json'],
  milestone: ['by', 'json'],
  inspect: ['depth', 'json'],
  coverage: ['milestone', 'check', 'json'],
  matrix: ['milestone', 'json'],
  diagram: ['milestone', 'view'],
  task: ['agent', 'json'],
  agents: ['json'],
  hook: ['executable', 'json'],
  ci: ['base', 'milestone', 'test', 'change', 'out', 'provider', 'run', 'repo', 'require-ci', 'json'],
  likec4: ['json'],
  watch: ['interval', 'github', 'workflow'],
  commit: ['message', 'task'],
  verify: ['test', 'change', 'milestone', 'json'],
  schema: [],
  serve: ['port'],
}

const skillCommands: typeof commands = {
  start: ['milestone', 'available-skill', 'agent', 'from', 'json'],
  finish: ['summary', 'output', 'verdict', 'json'],
  fail: ['summary', 'json'],
  history: ['milestone', 'json'],
}

function describeRun(run: SkillRun) {
  const { id, milestone, selection, status, context, from, result } = run
  return [
    `${id} · ${milestone} · ${selection.role} · ${selection.skill ?? 'built-in'} · ${status}`,
    context.goal, ...context.focus,
    ...(from ? [`From ${from.id} · ${from.summary}`, from.verdict, ...from.outputs] : []),
    ...(result ? [result.summary, result.verdict, ...result.outputs, ...result.errors] : [selection.expected]),
  ].filter(Boolean).join('\n')
}

function showIssues(project: Project, json = false) {
  if (json) return
  for (const issue of project.graph.issues) {
    console.error(`${issue.severity}${issue.source ? ' ' + formatSource(issue.source) : ''}: ${issue.message}`)
  }
}
function hasErrors(project: Project) {
  return project.graph.issues.some(issue => issue.severity === 'error')
}
function integer(value: string | undefined, fallback: number, max: number, flag: string) {
  if (value === undefined) return fallback
  if (!/^\d+$/.test(value) || Number(value) > max) throw new Error(`${flag} must be an integer from 0 to ${max}`)
  return Number(value)
}

async function readHookInput() {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of process.stdin) {
    const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    size += data.length
    if (size > 4 * 1024 * 1024) throw new Error('Hook payload exceeds 4 MiB')
    chunks.push(data)
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown
}

async function main() {
  const { positionals: [command, ...args], values } = parseArgs({ options, allowPositionals: true })
  if (values.version) {
    console.log(JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8')).version)
    return 0
  }
  if (values.help || !command) {
    console.log(help)
    return 0
  }
  const table = command === 'skill' ? skillCommands : commands
  const operation = command === 'skill' ? args[0] : command
  const allowed = Object.hasOwn(table, operation) ? table[operation] : undefined
  if (command === 'skill' && (!allowed || args.length !== (args[0] === 'history' ? 1 : 2))) {
    throw new Error('Usage: skill start ROLE, skill finish RUN, skill fail RUN or skill history')
  }
  if (!allowed) throw new Error(`Unknown command ${command}; see --help`)
  for (const option of Object.keys(values) as Array<keyof typeof options>) {
    if (option !== 'directory' && !allowed.includes(option)) throw new Error(`--${option} is unavailable for ${command}`)
  }
  const cwd = resolve(values.directory || '.')
  const print = (data: unknown, text: () => string) => console.log(values.json ? JSON.stringify(data, null, 2) : text())
  const counts: Record<string, number> = { init: 1, inspect: 2, task: 2, schema: 1, ci: 2, milestone: 2, skill: 2 }
  if (!['commit', 'hook'].includes(command) && args.length > (counts[command] ?? 0)) {
    throw new Error(`Unexpected arguments to ${command}`)
  }
  if (command === 'schema') {
    const schema = args[0] === 'config' ? configSchema : args[0] === 'trace' ? traceSchema : undefined
    if (!schema) throw new Error('Usage: project-trace schema config|trace')
    console.log(JSON.stringify(z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' }), null, 2))
    return 0
  }
  if (command === 'init') {
    const skill = values.skill
    if (skill !== undefined && skill !== 'codex' && skill !== 'claude') throw new Error('--skill must be codex or claude')
    const result = await initialize(resolve(cwd, args[0] ?? '.'), { commit: !values['no-commit'], skill })
    print(result, () => `${result.root}\n${result.created.length} files created${result.commit ? '\n' + result.commit.trimEnd() : ''}`)
    return 0
  }
  const root = gitRoot(cwd)
  if (!root) throw new Error('No Git repository found. Run project-trace init first.')
  if (command === 'agents') {
    const sessions = await agentSessions(root)
    print(sessions, () => sessions.map(session =>
      `${session.state.padEnd(9)} ${session.client} ${session.session}${session.agent ? '/' + session.agent : ''}` +
      (session.task ? ' · ' + session.task : '') + ' · ' + session.lastSeen,
    ).join('\n') || 'No native agent sessions recorded.')
    return 0
  }
  if (command === 'hook') {
    const [operation, target, ...rest] = args
    const agent = clients.find(client => client === target)
    if (operation === 'git' && target) {
      await runGitHook(root, target, rest)
      return 0
    }
    if (operation === 'receive' && agent && !rest.length) {
      if (!await exists(join(root, 'trace.config.yaml'))) return 0
      await recordHook(root, agent, await readHookInput(), async () => {
        const project = await loadProject(root, { history: false })
        return new Set(project.graph.of('task').filter(task => !task.archived && !task.completed).map(task => task.key))
      })
      return 0
    }
    if (operation === 'install' && (agent || target === 'git') && !rest.length) {
      const executable = values.executable || 'project-trace'
      const files = agent ? await installAgentHooks(root, agent, executable) : await installGitHooks(root, executable)
      print(files, () => files.join('\n'))
      return 0
    }
    throw new Error('Usage: project-trace hook install git|codex|claude')
  }
  if (!await exists(join(root, 'trace.config.yaml'))) {
    throw new Error('Project Trace is not initialized here. Run project-trace init --no-commit at the Git root.')
  }
  if (command === 'events') {
    const seconds = integer(values.interval, 5, 3600, '--interval')
    if (!seconds) throw new Error('events needs a positive interval')
    return observeMilestone(root, { milestone: values.milestone, since: values.since, seconds,
      once: values.once, json: values.json })
  }
  if (command === 'snapshot') {
    const result = await milestoneSnapshot(root, values.milestone, values.since)
    print(result, () => [result.milestone, result.changed ? result.next.stage : 'unchanged', result.cursor].join(' · '))
    return Math.max(...Object.values(result.exit_codes))
  }
  if (command === 'serve') {
    await serve(root, integer(values.port, 4173, 65535, '--port'))
    return 0
  }
  if (command === 'watch') {
    const seconds = integer(values.interval, 5, 3600, '--interval')
    if (!seconds || values.workflow && !values.github) throw new Error('watch needs a positive interval; --workflow requires --github')
    await watch(root, { seconds, github: values.github, workflow: values.workflow })
    return 0
  }
  if (command === 'skill' && operation === 'history') {
    const runs = await skillHistory(root, values.milestone)
    print(runs, () => runs.map(run => `${run.current ? 'current' : 'historical'} · ${describeRun(run)}`).join('\n\n') ||
      'No skill runs recorded.')
    return 0
  }
  const ciOperation = command === 'ci' ? args[0] : undefined
  const ciRun = ciOperation === 'run'
  const verificationBase = command === 'verify' || ciRun ? await snapshot(root) : undefined
  const project = await loadProject(root)
  if (ciRun || ciOperation === 'gate') checkCommitTasks(project, values.base)
  if (ciRun || ciOperation === 'gate' || command === 'validate' && values.base) {
    checkSpecDrift(project, values.base)
  }
  if (command === 'validate') {
    showIssues(project, values.json)
    const valid = values.strict ? !project.graph.issues.length : !hasErrors(project)
    print({ valid, issues: project.graph.issues }, () => valid ? 'Trace is valid.' : 'Trace validation failed.')
    return valid ? 0 : 1
  }
  if (command === 'skill' || command === 'next') {
    const available = z.array(skillName).parse(values['available-skill'] ?? [])
    if (command === 'skill') {
      const [action, target] = args
      const run = action === 'start'
        ? await startSkill(project, skillRole.parse(target), {
          milestone: values.milestone, available, from: values.from, agent: values.agent,
        })
        : await finishSkill(project, target, {
          summary: values.summary ?? '', outputs: [...new Set(values.output)],
          verdict: verdict.optional().parse(values.verdict),
        }, action === 'fail')
      print(run, () => describeRun(run))
      return run.status === 'needs-work' ? 1 : 0
    }
    const step = await nextStep(project, values.milestone, available)
    print(step, () => [
      `${step.milestone} · ${step.stage} · ${step.reason}`,
      ...step.focus.map(item => '  ' + item),
      step.action,
      ...step.specialists.map(method => `${method.role} · ${method.skill ?? 'built-in'} · ${method.expected}`),
    ].join('\n'))
    return step.stage === 'repair' ? 1 : 0
  }
  if (command === 'milestone') {
    const [operation, id] = args
    if (!id || !['show', 'approve', 'accept'].includes(operation) ||
      (operation === 'show' ? values.by !== undefined : !values.by?.trim())) {
      throw new Error('Usage: milestone show ID or milestone approve|accept ID --by NAME')
    }
    if (operation === 'show') {
      const report = await buildReport(project, id)
      const overview = await delivery(project, () => report, id)
      const milestone = overview.milestones[0]
      if (!milestone) throw new Error(`Unknown milestone ${id}`)
      print({ ...milestone, progress: report.progress, coverage: report.coverage, diagnostics: overview.diagnostics }, () => [
        `${id} · ${milestone.title}`,
        milestone.goal ?? 'Set the goal in trace.config.yaml.',
        ...milestone.outOfScope.map(item => 'Out of scope · ' + item),
        milestone.approved ? `Approved by ${milestone.approved.by} at ${milestone.approved.commit.slice(0, 12)}` : 'Goal approval pending',
        milestone.accepted ? `Accepted by ${milestone.accepted.by} at ${milestone.accepted.commit.slice(0, 12)}` : 'Delivery acceptance pending',
        ...milestone.changes.filter(change => !change.archived).map(change => `Proposal · ${change.title}`),
        ...(milestone.difference?.requirements.map(change => `${change.operation} · ${change.id} · ${change.title}`) ?? []),
        ...report.coverage.map(item => `${item.state} · ${item.requirement.id} · ${item.requirement.title}`),
        ...overview.diagnostics,
      ].join('\n'))
      return 0
    }
    if (hasErrors(project)) {
      showIssues(project, values.json)
      return 1
    }
    const record = await recordMilestoneDecision(project, id, operation === 'approve' ? 'approved' : 'accepted', values.by!)
    print(record, () => `${id} ${record.kind} by ${record.by} at ${record.commit.slice(0, 12)}. Review and commit trace.config.yaml to share the record.`)
    return 0
  }
  if (['verify', 'commit', 'task', 'sync', 'ci', 'likec4'].includes(command) && hasErrors(project)) {
    showIssues(project, values.json)
    print({ issues: project.graph.issues }, () => 'Resolve trace errors and rerun the command.')
    return 1
  }
  if (ciRun || ciOperation === 'gate') showIssues(project, values.json)
  if (command === 'likec4') {
    const native = await nativeViews(project)
    print(native, () => native.workspace)
    return 0
  }
  if (ciOperation === 'import' || ciOperation === 'pull') {
    if (!args[1]) throw new Error(`ci ${ciOperation} requires a ${ciOperation === 'import' ? 'file' : 'run ID'}`)
    const imported = ciOperation === 'import' ? await importBundle(project, resolve(cwd, args[1]))
      : await pullGitHub(project, args[1], values.repo)
    await syncProject(project, await buildReport(project))
    print(imported, () => `Imported ${imported.imported} results from ${imported.source.provider} · ${imported.source.run}` +
      (imported.current ? ' · current' : ' · historical'))
    return 0
  }
  if (command === 'verify' || ciRun) {
    if (ciRun && args.length !== 1) throw new Error('Usage: project-trace ci run [--out FILE]')
    if (ciRun) requireCleanCiCheckout(project)
    const selection = milestoneScope(project, values.milestone)
    if (values.change && !project.changes.has(values.change)) throw new Error(`Unknown change ${values.change}`)
    const requested = new Set(values.test ?? [])
    const tests = [...project.tests].filter(([test, definition]) => selection.has(test) &&
      (!requested.size || requested.has(definition.id)) &&
      (!values.change || project.graph.out(test, 'part_of').includes(key('change', values.change))))
    for (const id of requested) {
      if (!tests.some(([, test]) => test.id === id)) throw new Error(`Unknown or out-of-scope test ${id}`)
    }
    if (!tests.length) throw new Error('No tests match the requested scope')
    const source = ciRun ? ciSource(values.provider, values.run) : undefined
    const results = await verify(project, tests.map(([, definition]) => definition), verificationBase!, source)
    const output = source ? await writeBundle(values.out ? resolve(cwd, values.out) :
      join(root, '.project-trace/ci/evidence.json'), verificationBase!, source, results) : undefined
    if (output) await syncProject(project, await buildReport(project))
    print(output ? { output, results, issues: project.graph.issues } : results, () =>
      [...results.map(run => `${run.test} ${run.result}${run.reason ? ' · ' + run.reason : ''}`),
        ...(output ? [output] : [])].join('\n'))
    return results.every(run => run.result === 'passed') ? 0 : 1
  }
  if (command === 'commit') {
    if (!values.message?.trim() || !values.task?.length) throw new Error('commit requires -m and at least one --task')
    const tasks = [...new Set(values.task)].map(id => {
      const task = project.graph.nodes.get(key('task', id))
      if (!task || task.archived) throw new Error(`Unknown active task ${id}`)
      return task
    })
    const changes = new Set(tasks.flatMap(task => project.graph.out(task.key, 'part_of'))
      .map(change => project.graph.nodes.get(change)?.id).filter(Boolean))
    if (changes.size !== 1) throw new Error('Commit tasks must belong to the same active change')
    const requirements = new Set(tasks.flatMap(task => [
      ...project.graph.out(task.key, 'implements').filter(target => target.startsWith('requirement:')),
      ...project.graph.out(task.key, 'expects').flatMap(scenario => project.graph.out(scenario, 'scenario_of')),
      ...project.graph.out(task.key, 'implements').filter(target => target.startsWith('capability:'))
        .flatMap(capability => project.graph.out(capability, 'satisfies')),
    ]).map(requirement => project.graph.nodes.get(requirement)!.id))
    const trailers = [...changes].map(id => `Change: ${id}`)
      .concat(tasks.map(task => `Task: ${task.id}`), [...requirements].map(id => `Requirement: ${id}`))
    console.log(commitFiles(root, values.message.trimEnd() + '\n\n' + trailers.join('\n'), args).trimEnd())
    return 0
  }
  const report = await buildReport(project, values.milestone, ciOperation === 'gate' && values['require-ci'])
  if (command === 'ci') {
    if (ciOperation !== 'gate' || args.length !== 1 || !values.milestone) {
      throw new Error('Usage: project-trace ci run|import|pull|gate; gate requires --milestone')
    }
    const { failures } = milestoneFailures(report, values['require-ci'])
    const unapproved = await changesSinceApproval(root, values.milestone, report)
    const valid = !failures.length && !unapproved.length
    print({ valid, failures, unapproved, issues: project.graph.issues }, () => valid ? 'CI gate passed.' : [
      ...failures,
      ...(unapproved.length ? [`Review and approve changes to ${unapproved.join(', ')} in milestone ${values.milestone}.`] : []),
    ].join('\n'))
    return valid ? 0 : 1
  }
  if (command === 'task') {
    const [action, id] = args
    if (!id || (action !== 'start' && action !== 'stop')) throw new Error('Usage: project-trace task start|stop TASK-ID')
    const task = report.nodes.find(node => node.kind === 'task' && node.id === id)
    if (!task || task.archived) throw new Error(`Unknown active task ${id}`)
    if (action === 'start' && (task.completed || task.blockers?.length)) {
      throw new Error(task.completed ? `${id} is checked off in tasks.md` : `${id} is blocked by ${task.blockers!.join(', ')}`)
    }
    const result = await agentEvent(root, id, values.agent || 'local', action)
    print(result, () => `${result.agent} ${action === 'start' ? 'started' : 'stopped'} ${id}`)
    return 0
  }
  if (command === 'status') {
    print(report, () => {
      const rows = report.nodes.filter(node => node.state && (!node.archived ||
        ['task', 'test', 'capability'].includes(node.kind))).map(node =>
        `${(node.verification ?? node.state!).padEnd(13)} ${node.kind.padEnd(12)} ${node.id} · ${node.title}` +
        (node.archived ? ' [archived]' : '') +
        (node.blockers?.length ? ' (waiting for ' + node.blockers.map(blocker => blocker.slice(5)).join(', ') + ')' : '') +
        (node.agents?.length ? ' [' + node.agents.map(event => event.agent).join(', ') + ']' : ''))
      return ['Revision ' + (report.snapshot.commit?.slice(0, 12) ?? 'uncommitted') +
        (report.milestone ? ' · ' + report.milestone : ''),
        `Required task weight: ${report.progress.verifiedWeight}/${report.progress.totalWeight} verified`, ...rows].join('\n')
    })
    showIssues(project, values.json)
  }
  if (command === 'inspect') {
    const [kind, id] = args
    if (!id || !kinds.includes(kind as Kind)) throw new Error(`Usage: project-trace inspect KIND ID; kinds: ${kinds.join(', ')}`)
    const item = inspect(report, kind as Kind, id, integer(values.depth, 1, 100, '--depth'))
    print(item, () => [
      `${item.node.key} · ${item.node.title}${item.node.state ? ' · ' + item.node.state : ''}`,
      ...(item.node.source ? [formatSource(item.node.source)] : []),
      ...(item.node.evidence ? [`Evidence: ${item.node.verification} · ${item.node.evidence.commit || 'uncommitted'} · ${item.node.evidence.finished_at}`] : []),
      ...item.edges.map(edge => `${edge.from} --${edge.type}--> ${edge.to}`),
    ].join('\n'))
  }
  if (command === 'coverage') {
    print(report.coverage, () => report.coverage.map(({ requirement, state, scenarios }) =>
      [`${requirement.id} · ${state} · ${requirement.title}`,
        ...scenarios.map(scenario => `  ${scenario.id} · ${scenario.state} · ${scenario.tests.join(', ') || 'no linked tests'}`)]
        .join('\n')).join('\n') || 'No tracked requirements in this scope.')
    if (values.check && (!report.coverage.length || report.coverage.some(item =>
      item.state !== 'verified' || !item.scenarios.length || item.scenarios.some(scenario => scenario.state !== 'verified')))) return 1
  }
  if (command === 'matrix') {
    const rows = matrix(report)
    process.stdout.write(values.json ? JSON.stringify(rows, null, 2) + '\n' : matrixCsv(rows))
  }
  if (command === 'diagram') {
    const view = values.view ?? 'target'
    if (!['target', 'progress', 'tasks'].includes(view)) throw new Error('--view must be target, progress or tasks')
    process.stdout.write(view === 'tasks' ? dependencyDiagram(report) : architectureDiagram(report, view === 'progress'))
  }
  if (command === 'sync') {
    const files = await syncProject(project, report)
    print({ ...files, nodes: report.nodes.length, edges: report.edges.length }, () =>
      `Indexed ${report.nodes.length} entities and ${report.edges.length} links in ${files.index}\nLikeC4 workspace ${files.native.workspace}`)
  }
  return hasErrors(project) ? 1 : 0
}

(process.argv[2] === "observe" ? import("./observe/cli.ts").then(m => m.observe(process.argv.slice(3))) : main()).then(code => { process.exitCode = code }).catch((error: Error) => {
  console.error(error.message)
  process.exitCode = 2
})
