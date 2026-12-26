import { strict as assert } from 'node:assert'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'

export const cli = fileURLToPath(new URL('../src/cli.ts', import.meta.url))
export function checkout(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'trace-snapshot-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const write = (path: string, data: string) => {
    const file = join(root, path)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, data)
  }
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=Trace Test',
    '-c', 'user.email=trace@example.invalid', '-c', 'commit.gpgSign=false', '-c', 'core.hooksPath=.disabled', ...args],
  { cwd: root, encoding: 'utf8' }).trim()
  git('init', '-q')
  write('trace.config.yaml', 'version: 1\nmilestones:\n  A: {title: Catalog, goal: List available books}\n  B: Later\n')
  write('docs/architecture/catalog.c4', "specification { element component }\nmodel { catalog = component 'Catalog' }\n")
  write('catalog.txt', 'Example title')
  write('openspec/changes/list/tasks.md', '## 1. Catalog\n- [x] 1.1 TASK-LIST Show titles\n')
  write('openspec/changes/list/specs/catalog/spec.md', `## ADDED Requirements

### Requirement: List titles
<!-- id: REQ-LIST -->
The catalog SHALL list available titles.

#### Scenario: List available
<!-- id: SCN-LIST -->
- **WHEN** a reader opens the catalog
- **THEN** the available titles appear
`)
  write('openspec/changes/list/trace.yaml', `change: list
milestone: A
capabilities:
  - {id: CAP-LIST, name: List, requirements: [REQ-LIST], components: [catalog]}
tasks:
  - {id: TASK-LIST, requirements: [REQ-LIST], capabilities: [CAP-LIST], verifies: [SCN-LIST], files: [catalog.txt]}
tests:
  - id: TEST-LIST
    name: Check catalog
    kind: unit
    verifies: [SCN-LIST]
    command: [node, -e, "if(!require('fs').existsSync('catalog.txt')) process.exit(1)"]
`)
  git('add', '.')
  git('commit', '-qm', 'feat: catalog\n\nTask: TASK-LIST\nChange: list')
  function run(args: string[], code = 0) {
    const result = spawnSync(process.execPath, [cli, '-C', root, ...args, '--json'],
      { encoding: 'utf8', timeout: 30_000 })
    assert.equal(result.status, code, result.error?.message ?? result.stderr + result.stdout.slice(0, 300))
    return code === 2 ? result.stderr : result.stdout.trim() ? JSON.parse(result.stdout) : null
  }
  return { root, git, run, write }
}
