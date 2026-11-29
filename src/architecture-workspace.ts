import { copyFile, mkdir, readlink, stat, symlink, unlink } from 'node:fs/promises'
import { dirname, join, relative } from 'node:path'
import { entries, exists, isMissing } from './files.ts'
import { git } from './git.ts'

export type WorkspaceEntry = { path: string; link: boolean; directory: boolean }

// For a repository-root workspace, materialize model files and their parent
// directories. Keep other resources available at their original relative paths.
export async function workspaceEntries(folder: string, modelFiles?: Set<string>, projectFolder = '') {
  const directories = new Set<string>()
  for (const path of [...(modelFiles ?? [])].map(file => dirname(file)).concat(projectFolder)) {
    for (let dir = path; dir && dir !== '.'; dir = dirname(dir)) directories.add(dir)
  }
  const result: WorkspaceEntry[] = []
  async function visit(prefix: string) {
    for (const entry of await entries(join(folder, prefix))) {
      if (['.git', '.project-trace', 'node_modules'].includes(entry.name)) continue
      if (!entry.isFile() && !entry.isDirectory() && !entry.isSymbolicLink()) continue
      const path = join(prefix, entry.name)
      const directory = entry.isDirectory() || (entry.isSymbolicLink() && directories.has(path) &&
        (await stat(join(folder, path))).isDirectory())
      if (directory && (!modelFiles || directories.has(path))) await visit(path)
      else result.push({ path, directory, link: modelFiles ? !modelFiles.has(path) : entry.isSymbolicLink() })
    }
  }
  await visit('')
  return result
}

export async function materializeWorkspace(source: string, destination: string, inputs: WorkspaceEntry[]) {
  for (const { path, link, directory } of inputs) {
    const target = join(destination, path)
    await mkdir(dirname(target), { recursive: true })
    if (link) await symlink(relative(dirname(target), join(source, path)), target, directory ? 'dir' : 'file')
    else await copyFile(join(source, path), target)
  }
}

export function privateArchitectureDirectory(root: string) {
  return join(git(root, 'rev-parse', '--absolute-git-dir').trimEnd(), 'project-trace')
}

// LikeC4 derives internal IDs from source URIs. Keep this filtered entry point
// stable across scans, including when generated workspaces already exist.
export async function rootSourceWorkspace(root: string) {
  // The staged checkout used by Git hooks contains only index entries.
  if (!await exists(join(root, '.git'))) return root
  const folder = join(privateArchitectureDirectory(root), 'likec4-source')
  await mkdir(folder, { recursive: true })
  const inputs = await workspaceEntries(root, new Set())
  const present = new Set(inputs.map(entry => entry.path))
  for (const entry of await entries(folder)) {
    if (entry.isSymbolicLink() && !present.has(entry.name)) {
      await unlink(join(folder, entry.name)).catch(error => { if (!isMissing(error)) throw error })
    }
  }
  for (const entry of inputs) {
    const path = join(folder, entry.path)
    const target = relative(folder, join(root, entry.path))
    try {
      await symlink(target, path, entry.directory ? 'dir' : 'file')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST' || await readlink(path) !== target) throw error
    }
  }
  return folder
}
