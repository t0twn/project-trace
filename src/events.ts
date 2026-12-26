import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { milestoneSnapshot } from './snapshot.ts'

// The index-building watch command writes files. Event consumers need an
// independent, read-only loop on top of the same conditional snapshot API.
export async function observeMilestone(root: string, options: {
  milestone?: string; since?: string; seconds: number; once?: boolean; json?: boolean
}) {
  let cursor = options.since
  for (;;) {
    const sample = await milestoneSnapshot(root, options.milestone, cursor)
    if (sample.changed) {
      const { milestone, cursor: next, report } = sample
      const event = {
        schema: 'project-trace.event.v1', milestone, cursor: next,
        commit: report.snapshot.commit, fingerprint: report.snapshot.fingerprint,
      }
      const line = options.json ? JSON.stringify(event) : `${milestone} · ${next}`
      if (!process.stdout.write(line + '\n')) await once(process.stdout, 'drain')
      cursor = next
    }
    if (options.once) return Math.max(...Object.values(sample.exit_codes))
    await delay(options.seconds * 1000)
  }
}
