import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const entry = fileURLToPath(new URL('../src/tasklist.mjs', import.meta.url))

export function cli(t) {
  const folder = mkdtempSync(join(tmpdir(), 'tasklist-test-'))
  t.after(() => rmSync(folder, { recursive: true, force: true }))
  return (...args) => JSON.parse(execFileSync(process.execPath,
    [entry, '--file', join(folder, 'tasks.json'), ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }))
}
