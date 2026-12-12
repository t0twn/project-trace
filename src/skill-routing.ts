import { z } from 'zod'
import { skillName, skillRole } from './schema.ts'
import type { Config, SkillRole } from './schema.ts'

const suggestions: Record<string, SkillRole[]> = {
  clarify: ['clarify'],
  specify: ['clarify', 'domain'],
  plan: ['domain', 'design'],
  implement: ['tdd'],
  fix: ['tdd'],
  review: ['review'],
}

const defaults: Record<SkillRole, string[]> = {
  clarify: ['grill-with-docs', 'grill-me'],
  domain: ['domain-modeling'],
  design: ['codebase-design'],
  tdd: ['tdd'],
  review: ['code-review'],
}

const expected: Record<SkillRole, string> = {
  clarify: 'A goal and a scoped scenario with observable behavior.',
  domain: 'A glossary term linked to a capability in this milestone.',
  design: 'A linked LikeC4 component or interaction with a stable identifier.',
  tdd: 'Current passing evidence for the focused task or failing test.',
  review: 'Reviewed trace keys, a verdict (clear or changes-requested) and findings on the same checkout.',
}

export const selectionSchema = z.strictObject({
  role: skillRole,
  candidates: z.array(skillName),
  skill: skillName.nullable(),
  reason: z.enum(['available', 'disabled', 'unavailable']),
  expected: z.string(),
})

export function selectMethod(config: Config, role: SkillRole, stage: string, available: string[]) {
  const candidates = config.skills?.[role] ??
    (role === 'clarify' && stage === 'clarify' ? ['grill-me', 'grill-with-docs'] : defaults[role])
  const skill = candidates.find(name => available.includes(name)) ?? null
  return selectionSchema.parse({
    role, candidates, skill,
    reason: skill ? 'available' : candidates.length ? 'unavailable' : 'disabled',
    expected: role === 'clarify' && stage === 'clarify' ? 'A milestone with a recorded user-facing goal.' : expected[role],
  })
}

export function suggestedMethods(config: Config, stage: string, available: string[]) {
  return (suggestions[stage] ?? []).map(role => selectMethod(config, role, stage, available))
}
