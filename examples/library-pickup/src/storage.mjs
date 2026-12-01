import { closeSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'

export function load(file) {
  try {
    const state = JSON.parse(readFileSync(file, 'utf8'))
    if (typeof state?.onLoan !== 'boolean' || !Array.isArray(state.waiting) ||
        !state.waiting.every(reader => typeof reader === 'string') ||
        (state.heldFor !== null && typeof state.heldFor !== 'string')) {
      throw new Error('Invalid library state')
    }
    return state
  } catch (error) {
    if (error.code === 'ENOENT') return { onLoan: true, heldFor: null, waiting: [] }
    throw error
  }
}

export function update(file, change) {
  // Taking the staging file before reading prevents concurrent commands from overwriting one another.
  const staging = file + '.pending'
  const descriptor = openSync(staging, 'wx')
  try {
    let result
    try {
      const state = load(file)
      result = change(state)
      writeFileSync(descriptor, JSON.stringify(state, null, 2) + '\n')
    } finally {
      closeSync(descriptor)
    }
    renameSync(staging, file)
    return result
  } catch (error) {
    rmSync(staging, { force: true })
    throw error
  }
}
