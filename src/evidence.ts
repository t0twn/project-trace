import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { atomicWrite, exists, listFiles } from './files.ts'
import { fingerprint, head } from './git.ts'
import { key } from './graph.ts'
import type { Key } from './graph.ts'
import type { Project } from './project.ts'
import { taskId, testId } from './schema.ts'
import type { TestDefinition } from './schema.ts'

const evidenceSchema = z.object({
  test: testId,
  started_at: z.iso.datetime(),
  finished_at: z.iso.datetime(),
  duration_ms: z.number().int().nonnegative(),
  fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  commit: z.string().regex(/^[a-f0-9]{40,64}$/).nullable(),
  result: z.enum(['passed', 'failed', 'invalid']),
  reason: z.string().optional(),
})
const agentSchema = z.object({
  task: taskId,
  agent: z.string().min(1),
  action: z.enum(['start', 'stop']),
  at: z.iso.datetime(),
})
export type Evidence = z.infer<typeof evidenceSchema>
export type AgentEvent = z.infer<typeof agentSchema>
export type Snapshot = { fingerprint: string; commit: string | null }

export async function snapshot(root: string): Promise<Snapshot> {
  const commit = head(root)
  const digest = await fingerprint(root)
  if (head(root) !== commit) throw new Error('Git HEAD changed while reading the working tree. Retry the command.')
  return { fingerprint: digest, commit }
}

const state = (root: string, ...parts: string[]) => join(root, '.project-trace', ...parts)
const json = (value: unknown) => JSON.stringify(value, null, 2) + '\n'

export async function verificationEvidence(project: Project) {
  const latest = new Map<Key, Evidence>()
  for (const file of await listFiles(state(project.root, 'evidence'), name => name.endsWith('.json'))) {
    const evidence = evidenceSchema.parse(JSON.parse(await readFile(file, 'utf8')))
    const test = key('test', evidence.test)
    if (!project.tests.has(test)) continue
    const previous = latest.get(test)
    if (!previous || evidence.started_at >= previous.started_at) latest.set(test, evidence)
  }
  return latest
}

function runTest(root: string, test: TestDefinition) {
  return new Promise<{ passed: boolean; reason?: string }>(resolve => {
    const [command, ...args] = test.command
    const child = spawn(command, args, { cwd: root, stdio: ['ignore', process.stderr, process.stderr], windowsHide: true })
    let timedOut = false
    const timeout = setTimeout(() => {
      timedOut = true
      child.kill('SIGKILL')
    }, test.timeout_seconds * 1000)
    child.once('error', error => {
      clearTimeout(timeout)
      resolve({ passed: false, reason: error.message })
    })
    child.once('close', (code, signal) => {
      clearTimeout(timeout)
      if (timedOut) resolve({ passed: false, reason: `Timed out after ${test.timeout_seconds}s` })
      else if (code === 0) resolve({ passed: true })
      else resolve({ passed: false, reason: signal ? `Terminated by ${signal}` : `Exit status ${code}` })
    })
  })
}

export async function verify(project: Project, definitions: TestDefinition[]) {
  const results: Evidence[] = []
  for (const test of definitions) {
    const before = await snapshot(project.root)
    const started = new Date()
    console.error(`[${test.id}] ${test.name}`)
    const result = await runTest(project.root, test)
    const after = await snapshot(project.root)
    const finished = new Date()
    const changed = before.fingerprint !== after.fingerprint || before.commit !== after.commit
    const evidence: Evidence = {
      test: test.id,
      started_at: started.toISOString(),
      finished_at: finished.toISOString(),
      duration_ms: finished.getTime() - started.getTime(),
      ...before,
      result: changed ? 'invalid' : result.passed ? 'passed' : 'failed',
      reason: changed ? 'The Git revision or working tree changed during verification' : result.reason,
    }
    await atomicWrite(state(project.root, 'evidence', test.id, `${started.toISOString().replaceAll(':', '-')}-${randomUUID()}.json`),
      json(evidence))
    results.push(evidence)
  }
  return results
}

export async function agentEvent(root: string, task: string, agent: string, action: AgentEvent['action']) {
  const event = agentSchema.parse({ task, agent, action, at: new Date().toISOString() })
  await atomicWrite(state(root, 'agents', task, encodeURIComponent(agent) + '.json'), json(event))
  return event
}

export async function activeAgents(project: Project) {
  const active = new Map<Key, AgentEvent[]>()
  for (const task of project.graph.of('task')) {
    if (task.completed || task.archived) continue
    const folder = state(project.root, 'agents', task.id)
    if (!await exists(folder)) continue
    for (const file of await listFiles(folder, name => name.endsWith('.json'))) {
      const event = agentSchema.parse(JSON.parse(await readFile(file, 'utf8')))
      if (event.action === 'start' && event.task === task.id) {
        active.set(task.key, [...(active.get(task.key) ?? []), event])
      }
    }
  }
  return active
}
