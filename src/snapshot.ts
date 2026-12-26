import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { delivery } from './delivery.ts'
import { matches, snapshot } from './evidence.ts'
import { listFiles } from './files.ts'
import { loadProject } from './project.ts'
import { buildReport } from './report.ts'
import { id } from './schema.ts'
import { skillHistory } from './skill-runs.ts'
import { nextForReport } from './workflow.ts'

// These JSON files are deliberately not part of the worktree fingerprint.
// Reject races with local verification, CI import, hooks and skill handoffs.
async function localState(root: string) {
  const hash = createHash('sha256')
  for (const directory of ['evidence', 'activity', 'agents', 'skills']) {
    const folder = join(root, '.project-trace', directory)
    for (const file of await listFiles(folder, name => name.endsWith('.json'))) {
      hash.update(JSON.stringify([file, createHash('sha256').update(await readFile(file)).digest('hex')]))
    }
  }
  return hash.digest('hex')
}

export function validateCursor(value?: string) {
  if (value !== undefined && !/^[a-f0-9]{64}$/.test(value)) throw new Error('Invalid --since cursor')
}

export async function milestoneSnapshot(root: string, milestone?: string, since?: string) {
  if (!milestone || !id.safeParse(milestone).success) throw new Error('Provide a valid --milestone ID')
  validateCursor(since)
  const before = await snapshot(root)
  const state = await localState(root)
  const project = await loadProject(root, { readOnly: true })
  if (!Object.hasOwn(project.config.milestones, milestone)) throw new Error(`Unknown milestone ${milestone}`)
  const report = await buildReport(project, milestone)
  const overview = await delivery(project, () => report, milestone)
  const next = await nextForReport(project, report, overview)
  const skills = await skillHistory(root, milestone)
  if (!matches(before, report.snapshot) || state !== await localState(root) || !matches(before, await snapshot(root))) {
    throw new Error('Trace inputs changed while reading the milestone. Retry the snapshot.')
  }

  // Failure output is local diagnostic material. Never include it in exports.
  for (const node of report.nodes) {
    if (node.evidence) delete node.evidence.output_tail
  }
  const envelope = {
    schema: 'project-trace.snapshot.v1' as const, milestone,
    exit_codes: {
      report: project.graph.issues.some(issue => issue.severity === 'error') ? 1 : 0,
      delivery: 0, next: next.stage === 'repair' ? 1 : 0, skills: 0,
    },
  }
  const payload = {
    report,
    delivery: { ...overview.milestones[0], progress: report.progress, coverage: report.coverage, diagnostics: overview.diagnostics },
    next, skills,
  }
  const cursor = createHash('sha256').update(JSON.stringify({ ...envelope, ...payload })).digest('hex')
  if (since === cursor) return { ...envelope, cursor, changed: false as const }
  return { ...envelope, cursor, changed: true as const, ...payload }
}
