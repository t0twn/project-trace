import { randomUUID } from 'node:crypto'
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'

export function load(path) {
  try {
    const list = JSON.parse(readFileSync(path, 'utf8'))
    if (!Array.isArray(list)) throw new Error('Task file must contain an array')
    return list
  } catch (error) {
    if (error.code === 'ENOENT') return []
    throw error
  }
}

export function save(path, tasks) {
  const temporary = path + '.' + randomUUID() + '.tmp'
  try {
    writeFileSync(temporary, JSON.stringify(tasks, null, 2) + '\n', { flag: 'wx' })
    renameSync(temporary, path)
  } finally {
    rmSync(temporary, { force: true })
  }
}
