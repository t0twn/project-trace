import { constants } from 'node:fs'
import { copyFile, mkdir, readFile, realpath, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { exists, listFiles } from './files.ts'
import { addFiles, commitFiles, git, gitRoot } from './git.ts'
import { portablePath } from './schema.ts'

const scaffold = fileURLToPath(new URL('../scaffold/', import.meta.url))
const skill = fileURLToPath(new URL('../skills/project-trace/SKILL.md', import.meta.url))

export async function initialize(directory: string, options: { commit: boolean; skill?: 'codex' | 'claude' }) {
  await mkdir(directory, { recursive: true })
  const root = await realpath(resolve(directory))
  if (!gitRoot(root)) git(root, 'init', '-b', 'main')
  const top = gitRoot(root)
  if (top !== root) throw new Error(`Use the repository root ${top} to initialize tracking`)
  const files = (await listFiles(scaffold, () => true)).map(source => ({ source, path: portablePath(scaffold, source) }))
  if (options.skill) files.push({ source: skill, path: `.${options.skill === 'codex' ? 'agents' : 'claude'}/skills/project-trace/SKILL.md` })
  const state = join(root, '.project-trace')
  await mkdir(state, { recursive: true })
  const stateIgnore = join(state, '.gitignore')
  if (!await exists(stateIgnore)) await writeFile(stateIgnore, '*\n', { flag: 'wx' }).catch(error => {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
  })
  const created: string[] = []
  const candidates: string[] = []
  for (const { source, path } of files) {
    const target = join(root, path)
    await mkdir(dirname(target), { recursive: true })
    try {
      await copyFile(source, target, constants.COPYFILE_EXCL)
      created.push(path)
      candidates.push(path)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      const tracked = git(root, '--literal-pathspecs', 'ls-files', '--', path).trim()
      const committed = headContains(root, path)
      if (!committed && await readFile(target).then(data => readFile(source).then(original => data.equals(original)))) {
        if (tracked || git(root, '--literal-pathspecs', 'ls-files', '--others', '--exclude-standard', '--', path).trim()) {
          candidates.push(path)
        }
      }
    }
  }
  if (!options.commit || !candidates.length) return { root, created }
  addFiles(root, candidates)
  return { root, created, commit: commitFiles(root, 'chore: initialize project-trace', candidates) }
}

function headContains(root: string, path: string) {
  try {
    git(root, 'cat-file', '-e', `HEAD:${path}`)
    return true
  } catch {
    return false
  }
}
