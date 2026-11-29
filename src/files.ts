import { randomUUID } from 'node:crypto'
import { lstat, mkdir, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

export function isMissing(error: unknown): boolean {
  return (error as NodeJS.ErrnoException).code === 'ENOENT'
}

export async function exists(path: string) {
  try {
    await lstat(path)
    return true
  } catch (error) {
    if (isMissing(error)) return false
    throw error
  }
}

export async function entries(path: string) {
  try {
    return (await readdir(path, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))
  } catch (error) {
    if (isMissing(error)) return []
    throw error
  }
}

export async function listFiles(path: string, accept: (file: string) => boolean): Promise<string[]> {
  const result: string[] = []
  for (const entry of await entries(path)) {
    const child = join(path, entry.name)
    if (entry.isDirectory()) result.push(...await listFiles(child, accept))
    if (entry.isFile() && accept(entry.name)) result.push(child)
  }
  return result
}

export async function atomicWrite(path: string, text: string, mode?: number) {
  await mkdir(dirname(path), { recursive: true })
  const temporary = join(dirname(path), `.${randomUUID()}.tmp`)
  try {
    await writeFile(temporary, text, { encoding: 'utf8', mode })
    await rename(temporary, path)
  } finally {
    await rm(temporary, { force: true })
  }
}

export async function prepareState(root: string) {
  const folder = join(root, '.project-trace')
  await mkdir(folder, { recursive: true })
  try {
    await writeFile(join(folder, '.gitignore'), '*\n', { flag: 'wx' })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
  }
  return folder
}
