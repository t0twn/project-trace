import { createHash, randomUUID } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'
import { comparisonBase, outsideTaskPlan, tasksAtRevision, treeContains } from './drift.ts'
import { evidenceSchema, matches, provenanceSchema, saveEvidence, snapshot } from './evidence.ts'
import type { Evidence, Provenance, Snapshot } from './evidence.ts'
import { atomicWrite, prepareState } from './files.ts'
import { functionalSubject, git, head } from './git.ts'
import { key } from './graph.ts'
import { implementationPaths } from './project.ts'
import type { Project } from './project.ts'

const gitRevision = z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/)
const bundleSchema = z.strictObject({
  version: z.literal(1),
  source: provenanceSchema,
  snapshot: z.strictObject({ commit: gitRevision, fingerprint: z.string().regex(/^[a-f0-9]{64}$/) }),
  results: z.array(evidenceSchema).min(1),
})

export function ciSource(provider?: string, run?: string) {
  if (!provider && !run && process.env.GITHUB_ACTIONS === 'true' && process.env.GITHUB_RUN_ID && process.env.GITHUB_REPOSITORY) {
    const server = process.env.GITHUB_SERVER_URL ?? 'https://github.com'
    return provenanceSchema.parse({
      provider: 'github-actions', run: process.env.GITHUB_RUN_ID, attempt: process.env.GITHUB_RUN_ATTEMPT,
      url: `${server}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}`,
    })
  }
  return provenanceSchema.parse({
    provider: provider ?? 'ci', run: run ?? process.env.CI_PIPELINE_ID ?? process.env.BUILD_BUILDID ?? randomUUID(),
  })
}

export function checkCommitTasks(project: Project, base?: string) {
  const { graph, root } = project
  const revision = head(root)
  if (!revision) return
  const start = comparisonBase(root, revision, base)
  const range = start ? `${start}..${revision}` : revision
  const revisions = new Set(git(root, 'rev-list', '--no-merges', range).trim().split('\n'))
  const paths = implementationPaths(project)
  const hasTask = tasksAtRevision(root)
  for (const commit of graph.of('commit')) {
    if (!revisions.has(commit.id)) continue
    const tasks = graph.out(commit.key, 'implements').filter(to => to.startsWith('task:'))
    const files = graph.out(commit.key, 'touches').map(to => graph.nodes.get(to)!.id)
    const functional = functionalSubject(commit.title) || files.some(file => paths.has(file))
    if ((!tasks.length && !functional) || !treeContains(root, commit.id, 'trace.config.yaml')) continue
    const short = commit.id.slice(0, 12)
    if (!tasks.length) {
      graph.issue(`Functional commit ${short} requires a valid Task trailer`)
      continue
    }
    for (const id of tasks) {
      const task = graph.nodes.get(id)!
      const owner = graph.nodes.get(graph.out(id, 'part_of')[0])!
      const active = `openspec/changes/${owner.id}/tasks.md`
      if (hasTask(commit.id, active, task.id)) continue
      const previous = comparisonBase(root, commit.id)
      const archived = task.archived && task.source && hasTask(commit.id, task.source.path, task.id)
      // A commit may implement a task as it archives it or import an existing completed project.
      if (archived && (!previous || !treeContains(root, previous, 'trace.config.yaml') || hasTask(previous, active, task.id))) continue
      graph.issue(`Commit ${short} references ${id}, which was archived or unavailable at that revision`)
    }
    const outside = outsideTaskPlan(graph, tasks, files)
    if (outside.length) {
      graph.issue(`Commit ${short} touches paths outside the declared task plan: ${outside.join(', ')}`, undefined, 'warning')
    }
  }
}

export function requireCleanCiCheckout(project: Project) {
  if (!head(project.root)) throw new Error('CI evidence requires a Git commit')
  if (git(project.root, 'status', '--porcelain', '--untracked-files=all').trim()) {
    throw new Error('CI evidence must be collected in a clean Git checkout')
  }
}

export async function writeBundle(path: string, base: Snapshot, source: Provenance, results: Evidence[]) {
  const bundle = bundleSchema.parse({ version: 1, source, snapshot: base, results })
  await atomicWrite(path, JSON.stringify(bundle, null, 2) + '\n')
  return path
}

export async function importBundle(project: Project, file: string, github?: { run: string; attempt: string; commit: string; url: string }) {
  const bundle = bundleSchema.parse(JSON.parse(await readFile(file, 'utf8')))
  if (github && (bundle.source.provider !== 'github-actions' || github.run !== bundle.source.run ||
      github.attempt !== bundle.source.attempt || github.commit !== bundle.snapshot.commit || github.url !== bundle.source.url)) {
    throw new Error('Evidence artifact does not match GitHub Actions run metadata')
  }
  git(project.root, 'cat-file', '-e', bundle.snapshot.commit + '^{commit}')
  const seen = new Set<string>()
  for (const result of bundle.results) {
    if (!matches(result, bundle.snapshot) || result.finished_at < result.started_at || seen.has(result.test)) {
      throw new Error(`Inconsistent CI evidence for ${result.test}`)
    }
    seen.add(result.test)
    if (!project.tests.has(key('test', result.test)) && bundle.snapshot.commit === head(project.root)) {
      throw new Error(`Unknown CI test at this revision: ${result.test}`)
    }
  }
  await prepareState(project.root)
  for (const result of bundle.results) {
    const imported = { ...result, ci: bundle.source }
    const digest = createHash('sha256').update(JSON.stringify(imported)).digest('hex')
    await saveEvidence(project.root, imported, digest)
  }
  return { source: bundle.source, imported: bundle.results.length, current: matches(bundle.snapshot, await snapshot(project.root)) }
}

function gh(root: string, args: string[]) {
  const command = spawnSync('gh', args, { cwd: root, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 })
  if (command.error) throw command.error
  if (command.status !== 0) throw new Error(command.stderr.trim() || 'GitHub CLI command failed')
  return command.stdout
}

export async function pullGitHub(project: Project, run: string, repo?: string) {
  if (!/^\d+$/.test(run)) throw new Error('Provide a numeric GitHub Actions run ID')
  if (repo && !/^(?:[\w.-]+\/)?[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error('Use --repo OWNER/REPO')
  const repository = repo ? ['--repo', repo] : []
  const data = z.object({ status: z.literal('completed'), headSha: gitRevision, url: z.url(), attempt: z.number().int().positive() })
    .parse(JSON.parse(gh(project.root, ['run', 'view', run, ...repository, '--json', 'status,headSha,url,attempt'])))
  const temp = await mkdtemp(join(tmpdir(), 'project-trace-ci-'))
  try {
    gh(project.root, ['run', 'download', run, ...repository, '--name', 'project-trace-evidence', '--dir', temp])
    return await importBundle(project, join(temp, 'evidence.json'), {
      run, attempt: String(data.attempt), commit: data.headSha, url: data.url,
    })
  } finally {
    await rm(temp, { force: true, recursive: true })
  }
}

export function latestGitHubRun(root: string, commit: string, repo: string, workflow: string) {
  if (!/^(?:[\w.-]+\/)?[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error('Use an OWNER/REPO GitHub repository')
  if (!workflow || workflow.startsWith('-')) throw new Error('Provide a workflow filename or ID')
  const runs = z.array(z.object({ databaseId: z.number().int().positive(), attempt: z.number().int().positive() }))
    .parse(JSON.parse(gh(root, ['run', 'list', '--repo', repo, '--workflow', workflow, '--commit', commit,
      '--status', 'completed', '--limit', '1', '--json', 'databaseId,attempt'])))
  return runs[0]
}
