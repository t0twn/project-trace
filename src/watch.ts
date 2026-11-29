import { setTimeout as delay } from 'node:timers/promises'
import { latestGitHubRun, pullGitHub } from './ci.ts'
import { buildReport } from './report.ts'
import { loadProject } from './project.ts'
import { syncProject } from './output.ts'

export async function watch(root: string, options: { seconds: number; github?: string; workflow?: string }) {
  let previous: string | undefined
  let previousError: string | undefined
  let githubError: string | undefined
  let nextPull = 0
  let imported: string | undefined
  while (true) {
    try {
      const project = await loadProject(root)
      if (project.graph.issues.some(issue => issue.severity === 'error')) {
        throw new Error(project.graph.issues.filter(issue => issue.severity === 'error').map(issue =>
          `${issue.source?.path ? issue.source.path + ': ' : ''}${issue.message}`).join('\n'))
      }
      let report = await buildReport(project)
      if (options.github && report.snapshot.commit && Date.now() >= nextPull) {
        nextPull = Date.now() + 30_000
        try {
          const run = latestGitHubRun(root, report.snapshot.commit, options.github, options.workflow ?? 'project-trace.yml')
          const signature = run && `${run.databaseId}:${run.attempt}`
          if (run && signature !== imported) {
            await pullGitHub(project, String(run.databaseId), options.github)
            imported = signature
            report = await buildReport(project)
          }
          githubError = undefined
        } catch (error) {
          const message = (error as Error).message
          if (githubError !== message) console.error('CI sync: ' + message)
          githubError = message
        }
      }
      const signature = JSON.stringify(report)
      if (signature !== previous) {
        const { index, native } = await syncProject(project, report)
        console.log(`Updated ${index}\nLikeC4 workspace ${native.workspace}`)
        previous = signature
      }
      previousError = undefined
    } catch (error) {
      const message = (error as Error).message
      if (previousError !== message) console.error(message)
      previousError = message
    }
    await delay(options.seconds * 1000)
  }
}
