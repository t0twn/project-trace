import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const library = fileURLToPath(new URL('../src/library.mjs', import.meta.url))

export function cli(t) {
  const directory = mkdtempSync(join(tmpdir(), 'library-pickup-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  return (...args) => JSON.parse(execFileSync(process.execPath,
    [library, '--file', join(directory, 'library.json'), ...args],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }))
}
