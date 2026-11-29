#!/usr/bin/env node
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { agentEvent, snapshot, verify } from './evidence.ts'
import { commitFiles, gitRoot } from './git.ts'
import { formatSource, key, kinds } from './graph.ts'
import type { Kind } from './graph.ts'
import { initialize } from './init.ts'
import { architectureDiagram, dependencyDiagram, inspect, sync } from './output.ts'
import { loadProject } from './project.ts'
import type { Project } from './project.ts'
import { buildReport, milestoneScope } from './report.ts'
import { configSchema, traceSchema } from './schema.ts'
import { serve } from './server.ts'
import { z } from 'zod'

const help = `Usage: project-trace [-C directory] <command> [options]

  init [directory] [--no-commit] [--skill codex|claude]
                       Install OpenSpec/LikeC4 scaffolding and commit it
  validate [--strict]  Check data, references and task dependency cycles
  sync [--milestone ID]
                       Rebuild the local index and diagrams
  status [--milestone ID]
                       Show task, architecture and evidence state
  inspect KIND ID [--depth N]
                       Follow links in both directions (default depth: 1)
  coverage [--milestone ID] [--check]
                       Show scenario coverage and current verification
  diagram [--milestone ID] [--view target|progress|tasks]
                       Print a Mermaid diagram
  task start|stop TASK-ID [--agent NAME]
                       Record an agent event (default agent: local)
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
  strict: { type: 'boolean' },
  milestone: { type: 'string' },
  depth: { type: 'string' },
  check: { type: 'boolean' },
  view: { type: 'string' },
  agent: { type: 'string' },
  message: { type: 'string', short: 'm' },
  task: { type: 'string', multiple: true },
  test: { type: 'string', multiple: true },
  change: { type: 'string' },
  port: { type: 'string' },
} as const

const commands: Record<string, Array<keyof typeof options>> = {
  init: ['no-commit', 'skill', 'json'],
  validate: ['strict', 'json'],
  sync: ['milestone', 'json'],
  status: ['milestone', 'json'],
  inspect: ['depth', 'json'],
  coverage: ['milestone', 'check', 'json'],
  diagram: ['milestone', 'view'],
  task: ['agent', 'json'],
  commit: ['message', 'task'],
  verify: ['test', 'change', 'milestone', 'json'],
  schema: [],
  serve: ['port'],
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
  const allowed = Object.hasOwn(commands, command) ? commands[command] : undefined
  if (!allowed) throw new Error(`Unknown command ${command}; see --help`)
  for (const option of Object.keys(values) as Array<keyof typeof options>) {
    if (option !== 'directory' && !allowed.includes(option)) throw new Error(`--${option} is unavailable for ${command}`)
  }
  const cwd = resolve(values.directory || '.')
  const print = (data: unknown, text: () => string) => console.log(values.json ? JSON.stringify(data, null, 2) : text())
  const counts: Record<string, number> = { init: 1, inspect: 2, task: 2, schema: 1 }
  if (command !== 'commit' && args.length > (counts[command] ?? 0)) throw new Error(`Unexpected arguments to ${command}`)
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
  if (command === 'serve') {
    await serve(root, integer(values.port, 4173, 65535, '--port'))
    return 0
  }
  const verificationBase = command === 'verify' ? await snapshot(root) : undefined
  const project = await loadProject(root)
  if (command === 'validate') {
    showIssues(project, values.json)
    const valid = values.strict ? !project.graph.issues.length : !hasErrors(project)
    print({ valid, issues: project.graph.issues }, () => valid ? 'Trace is valid.' : 'Trace validation failed.')
    return valid ? 0 : 1
  }
  if (['verify', 'commit', 'task', 'sync'].includes(command) && hasErrors(project)) {
    showIssues(project, values.json)
    print({ issues: project.graph.issues }, () => 'Resolve trace errors and rerun the command.')
    return 1
  }
  if (command === 'verify') {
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
    const results = await verify(project, tests.map(([, definition]) => definition), verificationBase!)
    print(results, () => results.map(run => `${run.test} ${run.result}${run.reason ? ' · ' + run.reason : ''}`).join('\n'))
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
  const report = await buildReport(project, values.milestone)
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
        (report.milestone ? ' · ' + report.milestone : ''), ...rows].join('\n')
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
  if (command === 'diagram') {
    const view = values.view ?? 'target'
    if (!['target', 'progress', 'tasks'].includes(view)) throw new Error('--view must be target, progress or tasks')
    process.stdout.write(view === 'tasks' ? dependencyDiagram(report) : architectureDiagram(report, view === 'progress'))
  }
  if (command === 'sync') {
    const file = await sync(root, report)
    print({ index: file, nodes: report.nodes.length, edges: report.edges.length }, () =>
      `Indexed ${report.nodes.length} entities and ${report.edges.length} links in ${file}`)
  }
  return hasErrors(project) ? 1 : 0
}

main().then(code => { process.exitCode = code }).catch((error: Error) => {
  console.error(error.message)
  process.exitCode = 2
})
