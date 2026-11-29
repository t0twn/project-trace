import { createHash, randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { atomicWrite, listFiles, prepareState } from './files.ts'
import { gitRoot } from './git.ts'
import { key } from './graph.ts'
import type { Key } from './graph.ts'
import { taskId } from './schema.ts'

export const clients = ['codex', 'claude'] as const
export type AgentClient = typeof clients[number]
const lifecycle = z.enum(['SessionStart', 'UserPromptSubmit', 'Stop', 'SessionEnd', 'Interrupt',
  'SubagentStart', 'SubagentStop', 'TaskCreated', 'TaskCompleted'])
const ident = z.string().min(1).max(256)
const hookPayload = z.object({
  session_id: ident,
  cwd: z.string().min(1),
  hook_event_name: lifecycle,
  prompt: z.string().optional(),
  task_subject: z.string().optional(),
  task_description: z.string().optional(),
  agent_id: ident.optional(),
  agent_type: ident.optional(),
})
const record = z.strictObject({
  client: z.enum(clients),
  session: ident,
  agent: ident.optional(),
  agentType: ident.optional(),
  event: lifecycle,
  at: z.iso.datetime(),
  task: taskId.optional(),
})
export type LifecycleEvent = z.infer<typeof record>
export type AgentSession = {
  client: AgentClient
  session: string
  agent?: string
  agentType?: string
  task?: string
  state: 'idle' | 'working' | 'ended'
  lastSeen: string
}

const activity = (root: string) => join(root, '.project-trace', 'activity')
const sessionKey = (value: Pick<LifecycleEvent, 'client' | 'session' | 'agent'>) =>
  JSON.stringify([value.client, value.session, value.agent ?? null])

export async function recordHook(root: string, client: AgentClient, raw: unknown, eligibleTasks: () => Promise<Set<Key>>) {
  const input = hookPayload.parse(raw)
  if (gitRoot(input.cwd) !== root) throw new Error('Hook working directory is outside the selected Git worktree')
  const isTask = input.hook_event_name === 'TaskCreated' || input.hook_event_name === 'TaskCompleted'
  const isPrompt = input.hook_event_name === 'UserPromptSubmit'
  const text = isPrompt ? input.prompt ?? '' : isTask ? [input.task_subject, input.task_description].filter(Boolean).join('\n') : ''
  const explicit = [...text.matchAll(/^\s*Project-Trace-Task:\s*(TASK-[\w-]+)\s*$/gim)].map(match => match[1])
  const candidates = [...new Set(explicit.length ? explicit : text.match(/\bTASK-[A-Za-z0-9][A-Za-z0-9_-]*\b/g) ?? [])]
  let task: string | undefined
  if (candidates.length === 1 && (await eligibleTasks()).has(key('task', candidates[0]))) task = candidates[0]
  if (isTask && !task) return
  const isSubagent = input.hook_event_name === 'SubagentStart' || input.hook_event_name === 'SubagentStop'
  const event = record.parse({
    client, session: input.session_id, agent: isSubagent ? input.agent_id : undefined,
    agentType: isSubagent ? input.agent_type : undefined, event: input.hook_event_name,
    at: new Date().toISOString(), task,
  })
  if (isSubagent && !event.agent) return
  await prepareState(root)
  const bucket = createHash('sha256').update(sessionKey(event)).digest('hex')
  const name = `${event.at.replaceAll(':', '-')}-${randomUUID()}.json`
  await atomicWrite(join(activity(root), bucket, name), JSON.stringify(event) + '\n')
}

export async function agentSessions(root: string) {
  const events: LifecycleEvent[] = []
  for (const path of await listFiles(activity(root), name => name.endsWith('.json'))) {
    events.push(record.parse(JSON.parse(await readFile(path, 'utf8'))))
  }
  events.sort((left, right) => left.at.localeCompare(right.at))
  const sessions = new Map<string, AgentSession>()
  for (const event of events) {
    const id = sessionKey(event)
    const previous = sessions.get(id)
    const task = event.task ?? previous?.task
    let state: AgentSession['state'] = previous?.state ?? 'idle'
    if (['UserPromptSubmit', 'SubagentStart', 'TaskCreated'].includes(event.event)) state = 'working'
    if (['Stop', 'Interrupt', 'SessionStart'].includes(event.event)) state = 'idle'
    if (['SessionEnd', 'SubagentStop'].includes(event.event)) state = 'ended'
    const completed = event.event === 'TaskCompleted' && event.task === previous?.task
    sessions.set(id, {
      client: event.client, session: event.session, agent: event.agent, agentType: event.agentType ?? previous?.agentType,
      task: completed ? undefined : task, state: completed ? 'idle' : state, lastSeen: event.at,
    })
    if (event.event === 'SessionEnd') {
      for (const agent of sessions.values()) {
        if (agent.client === event.client && agent.session === event.session) {
          agent.state = 'ended'
          agent.lastSeen = event.at
        }
      }
    }
  }
  return [...sessions.values()].sort((left, right) => right.lastSeen.localeCompare(left.lastSeen))
}
