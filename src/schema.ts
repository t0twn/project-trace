import { readFile } from 'node:fs/promises'
import { isAbsolute, join, relative, sep } from 'node:path'
import { parseDocument } from 'yaml'
import { z } from 'zod'

export const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]*$/)
export const changeId = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
export const taskId = z.string().regex(/^TASK-[A-Za-z0-9][A-Za-z0-9_-]*$/)
export const testId = z.string().regex(/^TEST-[A-Za-z0-9][A-Za-z0-9_-]*$/)
export const requirementId = z.string().regex(/^REQ-[A-Za-z0-9][A-Za-z0-9_-]*$/)
export const scenarioId = z.string().regex(/^SCN-[A-Za-z0-9][A-Za-z0-9_-]*$/)
const name = z.string().trim().min(1)
const path = z.string().min(1).refine(value => !isAbsolute(value) &&
  !value.split(/[\\/]/).includes('..') && !value.includes('\\') && !value.includes('\0'),
  'Expected a project-relative path')
const ids = z.array(id).default([])

export const configSchema = z.strictObject({
  version: z.literal(1),
  architecture: path.default('docs/architecture'),
  likec4_project: id.optional(),
  milestones: z.record(id, name).default({ MVP: 'Minimum viable product' }),
  glossary: path.default('GLOSSARY.md'),
  decisions: path.default('docs/adr'),
})

export const traceSchema = z.strictObject({
  change: changeId,
  milestone: id,
  capabilities: z.array(z.strictObject({
    id: z.string().regex(/^CAP-[A-Za-z0-9][A-Za-z0-9_-]*$/),
    name,
    requirements: z.array(requirementId).min(1),
    components: ids,
    relations: ids,
    domains: ids,
    decisions: ids,
  })).default([]),
  tasks: z.array(z.strictObject({
    id: taskId,
    requirements: z.array(requirementId).default([]),
    capabilities: ids,
    components: ids,
    relations: ids,
    depends_on: z.array(taskId).default([]),
    verifies: z.array(scenarioId).default([]),
    decisions: ids,
    files: z.array(path).default([]),
    tickets: z.array(path).default([]),
    weight: z.number().int().positive().max(1000).default(1),
    optional: z.boolean().default(false),
  })).default([]),
  tests: z.array(z.strictObject({
    id: testId,
    name,
    kind: z.enum(['unit', 'integration', 'e2e']),
    command: z.array(z.string().min(1).refine(arg => !arg.includes('\0'))).min(1),
    timeout_seconds: z.number().int().positive().max(3600).default(120),
    verifies: z.array(scenarioId).default([]),
    components: ids,
    relations: ids,
    files: z.array(path).default([]),
  })).default([]),
})

export type Config = z.infer<typeof configSchema>
export type Trace = z.infer<typeof traceSchema>
export type TestDefinition = Trace['tests'][number]

export function portablePath(root: string, file: string) {
  return relative(root, file).split(sep).join('/')
}

export async function readYaml<T>(root: string, file: string, schema: z.ZodType<T>): Promise<T> {
  const source = portablePath(root, file)
  const doc = parseDocument(await readFile(file, 'utf8'))
  if (doc.errors.length) {
    throw new Error(`${source}: ${doc.errors.map(error => error.message).join('\n')}`)
  }
  const parsed = schema.safeParse(doc.toJS({ maxAliasCount: 0 }))
  if (!parsed.success) {
    throw new Error(parsed.error.issues.map(issue =>
      `${source}${issue.path.length ? ':' + issue.path.join('.') : ''}: ${issue.message}`,
    ).join('\n'))
  }
  return parsed.data
}

export function readConfig(root: string) {
  return readYaml(root, join(root, 'trace.config.yaml'), configSchema)
}
