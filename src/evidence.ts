import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { atomicWrite, exists, listFiles, prepareState } from './files.ts'
import { fingerprint, head } from './git.ts'
import { key } from './graph.ts'
import type { Key } from './graph.ts'
import type { Project } from './project.ts'
import { taskId, testId } from './schema.ts'
import type { TestDefinition } from './schema.ts'

export const provenanceSchema = z.strictObject({
  provider: z.string().min(1).max(100),
  run: z.string().min(1).max(240),
  attempt: z.string().min(1).max(40).optional(),
  url: z.url({ protocol: /^https$/ }).optional(),
})
export type Provenance = z.infer<typeof provenanceSchema>

export const evidenceSchema = z.strictObject({
  test: testId,
  started_at: z.iso.datetime(),
  finished_at: z.iso.datetime(),
  duration_ms: z.number().int().nonnegative(),
  fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  commit: z.string().regex(/^[a-f0-9]{40,64}$/).nullable(),
  result: z.enum(['passed', 'failed', 'invalid']),
  reason: z.string().optional(),
  output_tail: z.string().max(8192).optional(),
  ci: provenanceSchema.optional(),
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

export function matches(run: Snapshot, reference: Snapshot) {
  return run.fingerprint === reference.fingerprint && run.commit === reference.commit
}

async function* evidenceRecords(project: Project) {
  for (const file of await listFiles(state(project.root, 'evidence'), name => name.endsWith('.json'))) {
    const evidence = evidenceSchema.parse(JSON.parse(await readFile(file, 'utf8')))
    const test = key('test', evidence.test)
    if (project.tests.has(test)) yield { test, evidence }
  }
}

export async function verificationEvidence(project: Project, current: Snapshot, ciOnly = false) {
  const latest = new Map<Key, Evidence>()
  for await (const { test, evidence } of evidenceRecords(project)) {
    if (ciOnly && !evidence.ci) continue
    const previous = latest.get(test)
    if (!previous || (matches(evidence, current) && !matches(previous, current)) ||
      (matches(evidence, current) === matches(previous, current) && evidence.started_at >= previous.started_at)) {
      latest.set(test, evidence)
    }
  }
  return latest
}

export async function recentEvidence(project: Project, current: Snapshot, visibleTests: Set<Key>) {
  const history = new Map<Key, Array<Evidence & { current: boolean }>>()
  for await (const { test, evidence } of evidenceRecords(project)) {
    if (!visibleTests.has(test)) continue
    const runs = history.get(test) ?? []
    runs.push({ ...evidence, current: matches(evidence, current) })
    runs.sort((a, b) => b.started_at.localeCompare(a.started_at))
    runs.length = Math.min(runs.length, 6)
    history.set(test, runs)
  }
  return Object.fromEntries(history)
}

function runTest(root: string, test: TestDefinition) {
  return new Promise<{ passed: boolean; reason?: string; output?: string }>(resolve => {
    const [command, ...args] = test.command
    const env = { ...process.env }
    // A nested Node test runner must start its own run instead of inheriting its parent's slot.
    delete env.NODE_TEST_CONTEXT
    const child = spawn(command, args, {
      cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
    })
    const outputLimit = 8192
    let tail = Buffer.alloc(0)
    const record = (chunk: Buffer) => {
      tail = Buffer.concat([tail, chunk.subarray(-outputLimit)]).subarray(-outputLimit)
    }
    child.stdout.on('data', record)
    child.stderr.on('data', record)
    child.stdout.pipe(process.stderr, { end: false })
    child.stderr.pipe(process.stderr, { end: false })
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
      const output = tail.toString('utf8').trim() || undefined
      if (timedOut) resolve({ passed: false, reason: `Timed out after ${test.timeout_seconds}s`, output })
      else if (code === 0) resolve({ passed: true })
      else resolve({ passed: false, reason: signal ? `Terminated by ${signal}` : `Exit status ${code}`, output })
    })
  })
}

export async function verify(project: Project, definitions: TestDefinition[], expected: Snapshot, ci?: Provenance) {
  const results: Evidence[] = []
  await prepareState(project.root)
  for (const test of definitions) {
    const before = await snapshot(project.root)
    if (!matches(before, expected)) {
      throw new Error('The Git revision or working tree changed after selecting tests. Rerun verification.')
    }
    const started = new Date()
    console.error(`[${test.id}] ${test.name}`)
    const result = await runTest(project.root, test)
    const after = await snapshot(project.root)
    const finished = new Date()
    const changed = !matches(before, after)
    const evidence: Evidence = {
      test: test.id,
      started_at: started.toISOString(),
      finished_at: finished.toISOString(),
      duration_ms: finished.getTime() - started.getTime(),
      ...before,
      result: changed ? 'invalid' : result.passed ? 'passed' : 'failed',
      reason: changed ? 'The Git revision or working tree changed during verification' : result.reason,
      output_tail: ci ? undefined : result.output,
      ci,
    }
    await saveEvidence(project.root, evidence)
    results.push(evidence)
    if (changed) break
  }
  return results
}

export async function saveEvidence(root: string, evidence: Evidence, stableId = randomUUID().toString()) {
  const name = `${evidence.started_at.replaceAll(':', '-')}-${stableId}.json`
  await atomicWrite(state(root, 'evidence', evidence.test, name), json(evidence))
}

export async function agentEvent(root: string, task: string, agent: string, action: AgentEvent['action']) {
  const event = agentSchema.parse({ task, agent, action, at: new Date().toISOString() })
  await prepareState(root)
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
