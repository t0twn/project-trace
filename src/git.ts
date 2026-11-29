import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { lstat, readFile, readlink } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { isMissing } from './files.ts'

const gitOptions = { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, windowsHide: true } as const

function runGit(cwd: string, args: string[]) {
  const result = spawnSync('git', args, { cwd, ...gitOptions })
  if (result.error) throw result.error
  return result
}

export function git(cwd: string, ...args: string[]) {
  const result = runGit(cwd, args)
  if (result.status !== 0) {
    throw new Error(`git ${args[0]}: ${result.stderr.trim() || result.stdout.trim() || 'command failed'}`)
  }
  return result.stdout
}

export function gitRoot(cwd: string) {
  const result = runGit(cwd, ['rev-parse', '--show-toplevel'])
  return result.status === 0 ? result.stdout.trimEnd() : undefined
}

export function head(cwd: string) {
  const result = runGit(cwd, ['rev-parse', '--verify', 'HEAD'])
  return result.status === 0 ? result.stdout.trim() : null
}

export function splitPaths(output: string) {
  return output.split('\0').filter(Boolean)
}

export type Commit = { id: string; title: string; trailer: Record<string, string[]>; files: string[] }

export function functionalSubject(subject: string) {
  return /^(?:feat|fix)(?:\([^)]+\))?!?:\s/i.test(subject)
}

export function readCommits(root: string, implementationPaths: string[]): Commit[] {
  if (!head(root)) return []
  const implementationCommits = new Set(implementationPaths.length
    ? git(root, '--literal-pathspecs', 'log', '--full-history', '--format=%H', 'HEAD', '--', ...implementationPaths).trim().split('\n')
    : [])
  const commits: Commit[] = []
  const fields = git(root, 'log', '-z', '--format=%H%x00%s%x00%(trailers:only,unfold)', 'HEAD').split('\0')
  for (let index = 0; index + 2 < fields.length; index += 3) {
    const [id, title, raw] = fields.slice(index, index + 3)
    const trailer: Record<string, string[]> = Object.create(null)
    for (const line of raw.split('\n')) {
      const parts = /^(Task|Change|Requirement):\s*(\S+)\s*$/i.exec(line)
      if (parts) (trailer[parts[1].toLowerCase()] ??= []).push(parts[2])
    }
    if (!Object.keys(trailer).length && !implementationCommits.has(id) && !functionalSubject(title)) continue
    const files = splitPaths(git(root, 'diff-tree', '--root', '--first-parent', '-m', '--no-commit-id',
      '--name-only', '--no-renames', '-r', '-z', id, '--'))
    commits.push({ id, title, trailer, files })
  }
  return commits
}

export async function fingerprint(root: string) {
  const hash = createHash('sha256')
  const files = new Set(splitPaths(git(root, 'ls-files', '-z', '--cached', '--others', '--exclude-standard')))
  for (const path of [...files].sort()) {
    if (path.startsWith('.project-trace/')) continue
    const file = join(root, path)
    const stat = await lstat(file).catch(error => {
      if (isMissing(error)) return null
      throw error
    })
    if (stat?.isDirectory()) {
      if (gitRoot(file) !== resolve(file)) throw new Error(`Cannot fingerprint Git entry at directory ${path}`)
      hash.update(JSON.stringify([path, 'submodule', head(file), await fingerprint(file)]))
      continue
    }
    let digest = ''
    if (stat?.isSymbolicLink()) digest = createHash('sha256').update(await readlink(file)).digest('hex')
    if (stat?.isFile()) digest = createHash('sha256').update(await readFile(file)).digest('hex')
    hash.update(JSON.stringify([path, stat ? stat.mode & 0o170111 : null, digest]))
  }
  return hash.digest('hex')
}

export function addFiles(root: string, files: string[]) {
  git(root, '--literal-pathspecs', 'add', '--', ...files)
}

export function commitFiles(root: string, message: string, files: string[]) {
  return git(root, '--literal-pathspecs', 'commit', '-m', message, ...(files.length ? ['--only', '--', ...files] : []))
}
