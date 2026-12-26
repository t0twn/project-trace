#!/usr/bin/env node
// Read-only compatibility check against a real checkout. Never run verification
// commands or report repository contents on failure.
import { spawnSync } from 'node:child_process'
import { isDeepStrictEqual } from 'node:util'
import { fileURLToPath } from 'node:url'

const [root, id, ...extra] = process.argv.slice(2)
const cli = fileURLToPath(new URL('../src/cli.ts', import.meta.url))

function requireMatch(ok, subject) {
  if (!ok) throw new Error(`${subject} mismatch or concurrent change; retry on a stable checkout.`)
}

function read(args) {
  const result = spawnSync(process.execPath, [cli, '-C', root, ...args, '--json'], {
    encoding: 'utf8', timeout: 60_000, maxBuffer: 32 * 1024 * 1024,
    env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' },
  })
  if (result.status !== 0 && result.status !== 1) throw new Error(`Cannot read ${args[0]} from this checkout.`)
  try {
    return { code: result.status, data: result.stdout.trim() ? JSON.parse(result.stdout) : null }
  } catch {
    throw new Error(`Invalid ${args[0]} response.`)
  }
}

function check() {
  if (!root || !id || extra.length) throw new Error('Usage: node scripts/check-snapshot-consumer.mjs CHECKOUT MILESTONE')
  const scope = ['--milestone', id]
  const source = read(['snapshot', ...scope])
  const s = source.data
  requireMatch(s?.schema === 'project-trace.snapshot.v1' && s.changed === true && s.milestone === id &&
    /^[a-f0-9]{64}$/.test(s.cursor) && source.code === Math.max(...Object.values(s.exit_codes)), 'Snapshot')
  for (const [field, command] of Object.entries({
    report: ['status', ...scope], delivery: ['milestone', 'show', id],
    next: ['next', ...scope], skills: ['skill', 'history', ...scope],
  })) {
    const { code, data } = read(command)
    if (field === 'report') {
      for (const node of data.nodes) if (node.evidence) delete node.evidence.output_tail
    }
    requireMatch(isDeepStrictEqual(data, s[field]) && code === s.exit_codes[field], field)
  }
  const hint = read(['events', ...scope, '--once'])
  requireMatch(hint.data?.schema === 'project-trace.event.v1' && hint.data.milestone === id &&
    hint.data.cursor === s.cursor && hint.data.commit === s.report.snapshot.commit &&
    hint.data.fingerprint === s.report.snapshot.fingerprint && hint.code === source.code, 'Event')
  const cached = read(['snapshot', ...scope, '--since', s.cursor])
  requireMatch(cached.code === source.code && cached.data?.changed === false &&
    cached.data.cursor === s.cursor && !('report' in cached.data), 'Conditional fetch')
  console.log(JSON.stringify({
    compatible: true, milestone: id, stage: s.next.stage, progress: s.report.progress,
    diagnostic: source.code !== 0, cursor: s.cursor, commit: s.report.snapshot.commit,
  }))
}

try {
  check()
} catch (error) {
  console.error(error.message)
  process.exitCode = 2
}
