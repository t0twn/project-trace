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
export const skillRole = z.enum(['clarify', 'domain', 'design', 'tdd', 'review'])
export type SkillRole = z.infer<typeof skillRole>
export const skillName = z.string().max(128).regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]*(?::[a-zA-Z0-9][a-zA-Z0-9_.-]*)?$/)
const candidates = z.array(skillName.refine(value => value.split(':').at(-1) !== 'project-trace',
  'Project Trace cannot route to itself')).refine(names => new Set(names).size === names.length,
  'Duplicate skill name')

export const milestoneDecisionSchema = z.strictObject({
  kind: z.enum(['approved', 'accepted']),
  commit: z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/),
  by: name,
  at: z.iso.datetime(),
  requirements: z.array(z.strictObject({ id: requirementId, title: name, source: path })).default([]),
  verification: z.strictObject({
    fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
    tests: z.array(testId),
  }).optional(),
})

const milestoneSchema = z.union([name, z.strictObject({
  title: name,
  goal: name.optional(),
  out_of_scope: z.array(name).default([]),
  based_on: id.optional(),
  decisions: z.array(milestoneDecisionSchema).default([]),
})])

export const configSchema = z.strictObject({
  version: z.literal(1),
  architecture: path.default('docs/architecture'),
  likec4_project: id.optional(),
  skills: z.partialRecord(skillRole, candidates).optional(),
  milestones: z.record(id, milestoneSchema).default({ MVP: 'Minimum viable product' }),
  glossary: path.default('GLOSSARY.md'),
  decisions: path.default('docs/adr'),
})

export const traceSchema = z.strictObject({
  change: changeId,
  milestone: id,
  acceptance_rationale: z.record(requirementId, name).default({}),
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
export type MilestoneDecision = z.infer<typeof milestoneDecisionSchema>
export type Trace = z.infer<typeof traceSchema>
export type TestDefinition = Trace['tests'][number]

export function portablePath(root: string, file: string) {
  return relative(root, file).split(sep).join('/')
}

export async function readYaml<T>(root: string, file: string, schema: z.ZodType<T>): Promise<T> {
  return parseYaml(portablePath(root, file), await readFile(file, 'utf8'), schema)
}

export function parseYaml<T>(source: string, contents: string, schema: z.ZodType<T>): T {
  const doc = parseDocument(contents)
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
