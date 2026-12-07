import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, isAbsolute, join, resolve, sep } from 'node:path'
import { checkStagedSpecDrift, outsideTaskPlan, tasksAtRevision, treeContains } from './drift.ts'
import { atomicWrite, exists } from './files.ts'
import { functionalSubject, git, head, splitPaths } from './git.ts'
import type { AgentClient } from './agents.ts'
import { implementationPaths, loadProject } from './project.ts'
import type { Project } from './project.ts'
import { formatSource, key } from './graph.ts'
import { buildReport } from './report.ts'
import { syncProject } from './output.ts'

const gitEvents = ['pre-commit', 'commit-msg', 'post-commit', 'post-merge', 'post-checkout'] as const
type GitEvent = typeof gitEvents[number]
const marker = '# Managed by project-trace'
const quote = (value: string) => "'" + value.replaceAll("'", "'\"'\"'") + "'"

export async function installGitHooks(root: string, executable: string) {
  const location = git(root, 'rev-parse', '--git-path', 'hooks').trimEnd()
  const folder = isAbsolute(location) ? location : resolve(root, location)
  const files = gitEvents.map(event => ({
    path: join(folder, event),
    content: `#!/bin/sh\n${marker}\nexec ${quote(executable)} hook git ${event} "$@"\n`,
  }))
  for (const { path, content } of files) {
    if (await exists(path) && await readFile(path, 'utf8') !== content) {
      const previous = await readFile(path, 'utf8')
      if (!previous.startsWith('#!/bin/sh\n' + marker + '\n')) {
        throw new Error(`Existing hook at ${path}. Call project-trace hook git ${path.split(sep).at(-1)} from that hook to integrate it.`)
      }
    }
  }
  await mkdir(folder, { recursive: true })
  for (const { path, content } of files) {
    if (await exists(path)) {
      if (await readFile(path, 'utf8') === content) continue
      await atomicWrite(path, content, 0o755)
    } else {
      await writeFile(path, content, { flag: 'wx', mode: 0o755 })
    }
  }
  return files.map(file => file.path)
}

const agentEvents = {
  codex: ['SessionStart', 'UserPromptSubmit', 'Stop', 'Interrupt', 'SubagentStart', 'SubagentStop', 'SessionEnd'],
  claude: ['SessionStart', 'UserPromptSubmit', 'Stop', 'SubagentStart', 'SubagentStop', 'SessionEnd', 'TaskCreated', 'TaskCompleted'],
} as const

function object(value: unknown, field: string): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error(`Expected a JSON object at ${field}`)
  return value as Record<string, unknown>
}

export async function installAgentHooks(root: string, client: AgentClient, executable: string) {
  const location = client === 'codex' ? '.codex/hooks.json' : '.claude/settings.json'
  const path = join(root, location)
  const settings = await exists(path) ? object(JSON.parse(await readFile(path, 'utf8')), location) : {}
  const hooks = Object.hasOwn(settings, 'hooks') ? object(settings.hooks, location + '.hooks') : {}
  const command = `${quote(executable)} hook receive ${client}`
  const portableMarker = ` hook receive ${client}`
  for (const event of agentEvents[client]) {
    const prior = hooks[event] ?? []
    if (!Array.isArray(prior)) throw new Error(`Expected hook groups at ${location}.hooks.${event}`)
    const groups = prior.map(group => {
      const entry = object(group, `${location}.hooks.${event}`)
      if (!Array.isArray(entry.hooks)) throw new Error(`Expected handlers at ${location}.hooks.${event}`)
      const handlers = entry.hooks.filter(raw => {
        const handler = object(raw, `${location}.hooks.${event}.hooks`)
        return typeof handler.command !== 'string' || !handler.command.endsWith(portableMarker)
      })
      return { ...entry, hooks: handlers }
    }).filter(group => group.hooks.length)
    hooks[event] = [...groups, { hooks: [{ type: 'command', command,
      timeout: client === 'codex' && ['SessionEnd', 'Interrupt'].includes(event) ? 3 : 15 }] }]
  }
  await mkdir(dirname(path), { recursive: true })
  await atomicWrite(path, JSON.stringify({ ...settings, hooks }, null, 2) + '\n')
  return [path]
}

async function stagedProject(root: string) {
  if (!git(root, 'ls-files', '--', 'trace.config.yaml').trim()) return
  const stage = await mkdtemp(join(tmpdir(), 'project-trace-index-'))
  try {
    git(root, 'checkout-index', '--all', '--ignore-skip-worktree-bits', `--prefix=${stage + sep}`)
    return await loadProject(stage, { history: false })
  } finally {
    await rm(stage, { force: true, recursive: true })
  }
}

function check(project: Project) {
  const errors = project.graph.issues.filter(issue => issue.severity === 'error')
  if (errors.length) throw new Error(errors.map(issue =>
    (issue.source ? formatSource(issue.source) + ': ' : '') + issue.message).join('\n'))
}

export async function runGitHook(root: string, event: string, args: string[]) {
  if (!gitEvents.includes(event as GitEvent)) throw new Error(`Unknown Git hook ${event}`)
  if (event === 'pre-commit' || event === 'commit-msg') {
    if (event === 'commit-msg' && !args[0]) throw new Error('The commit-msg hook requires the message file')
    const trailers = event === 'commit-msg'
      ? git(root, 'interpret-trailers', '--parse', '--', resolve(root, args[0])).trim().split('\n') : []
    const references = trailers.flatMap(line => {
      const match = /^(Task|Change|Requirement):\s*(.*)$/i.exec(line)
      return match ? [{ kind: match[1].toLowerCase() as 'task' | 'change' | 'requirement', id: match[2] }] : []
    })
    const staged = await stagedProject(root)
    if (!staged) return
    if (event === 'pre-commit') {
      checkStagedSpecDrift(root, staged)
      check(staged)
      return
    }
    const files = splitPaths(git(root, 'diff', '--cached', '--no-renames', '--name-only', '-z'))
    const subject = (await readFile(resolve(root, args[0]), 'utf8')).trimStart().split('\n')[0]
    const mergeMessage = resolve(root, git(root, 'rev-parse', '--git-path', 'MERGE_MSG').trimEnd())
    const merge = resolve(root, args[0]) === mergeMessage ||
      await exists(resolve(root, git(root, 'rev-parse', '--git-path', 'MERGE_HEAD').trimEnd()))
    if (merge) checkStagedSpecDrift(root, staged)
    check(staged)
    const tasks = references.filter(ref => ref.kind === 'task').map(ref => key('task', ref.id))
    if (!tasks.length && !merge) {
      const paths = implementationPaths(staged)
      if (functionalSubject(subject) || files.some(file => paths.has(file))) {
        throw new Error('Functional commits require a Task trailer naming a tracked task')
      }
    }
    const changes = new Set(references.filter(reference => reference.kind === 'change').map(reference => reference.id))
    const previous = head(root)
    const hadTrace = previous && treeContains(root, previous, 'trace.config.yaml')
    const hasTask = tasksAtRevision(root)
    for (const ref of references) {
      const target = key(ref.kind, ref.id)
      const node = staged.graph.nodes.get(target)
      if (!node) throw new Error(`Commit references unavailable ${target} in the Git index`)
      if (ref.kind !== 'task') continue
      const owner = staged.graph.nodes.get(staged.graph.out(target, 'part_of')[0])!
      if (changes.size > 0 && !changes.has(owner.id)) throw new Error(`Commit Change trailer does not own ${target}`)
      if (node.archived && hadTrace && !hasTask(previous, `openspec/changes/${owner.id}/tasks.md`, node.id)) {
        throw new Error(`Commit references archived ${target}. Use an active task for the new work.`)
      }
    }
    const outside = outsideTaskPlan(staged.graph, tasks, files)
    if (outside.length) console.error(`warning: Paths outside the declared task plan: ${outside.join(', ')}`)
    return
  }
  if (event === 'post-checkout' && args[2] === '0') return
  if (!await exists(join(root, 'trace.config.yaml'))) return
  const project = await loadProject(root)
  check(project)
  await syncProject(project, await buildReport(project))
}
