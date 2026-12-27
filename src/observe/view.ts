import { latest } from './sources.ts'
import { matrix } from './changes.ts'
import { createServer } from 'node:http'
import type { DatabaseSync } from 'node:sqlite'
import { timeline } from './store.ts'
import type { Repo } from './store.ts'
import { checks } from './evidence.ts'

export function model(db: DatabaseSync, id: string) {
  const repo = db.prepare('SELECT * FROM repos WHERE id=?').get(id) as Repo
  if (!repo) throw Error('Unknown repository')
  const { head, ref, checked } = repo
  const health = checked && Date.now() - Date.parse(checked) > 120000 ? 'stale' : repo.health
  const events = timeline(db, id)
  const sources = Object.fromEntries(
    ['semantic.inferred', 'architecture', 'agents', 'workspace', 'formal.observed'].map((kind) => [
      kind,
      latest(db, id, kind),
    ]),
  )
  return { sources, trace: matrix(db, id), id, head, ref, health, events, checks: checks(db, { ...repo, health }) }
}
function escape(text: unknown) {
  return String(text)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}
function details(title: string, data: unknown) {
  return (
    '<details><summary>' +
    escape(title) +
    '</summary><pre>' +
    escape(JSON.stringify(data, null, 2)) +
    '</pre></details>'
  )
}
export function page(db: DatabaseSync, id: string) {
  const view = model(db, id)
  const currentSource = (name: string) =>
    view.sources[name]?.data.head === view.head && view.health === 'ok'
      ? view.sources[name]?.data.items
      : undefined
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
  <title>Project Trace · Activity</title><style>
  body{margin:0 auto;padding:5vw;max-width:960px;background:#f5f7fa;color:#162439;font:16px/1.6 system-ui}
  h1{font-size:clamp(24px,4vw,42px);letter-spacing:-.03em;margin:12px 0}h2{margin:32px 0 10px}
  b{color:#166856}details,article{background:white;border:1px solid #dce3eb;border-radius:12px;padding:12px 18px;margin:6px 0}
  summary{cursor:pointer}pre{overflow:auto}small,code{color:#52657b}header{overflow-wrap:anywhere}
  </style><header><b>PROJECT TRACE / OBSERVE</b><h1>${escape(view.ref)}</h1>
  <code>${escape(view.head ?? 'Empty repository')}</code> · ${escape(view.health)}</header>
  ${view.sources['semantic.inferred'] ? details('Model inference · ' + (view.sources['semantic.inferred'].data.head !== view.head ? 'historical · ' : '') + view.sources['semantic.inferred'].data.title, view.sources['semantic.inferred'].data) : ''}
  <h2>Checks</h2>${
    view.checks
      .map((c) =>
        details(
          c.test +
            ' · ' +
            c.environment +
            ' · ' +
            c.result +
            (c.revision_match ? ' · observed SHA' : ' · historical / stale'),
          c,
        ),
      )
      .join('') || 'No reported checks'
  }
  <h2>Source snapshots</h2>
  ${(currentSource('architecture') ?? [])
    .slice(0, 50)
    .map(
      (edge: { file: string; module: string }) =>
        '<article><code>' + escape(edge.file) + '</code> → ' + escape(edge.module) + '</article>',
    )
    .join('')}
  ${(currentSource('agents') ?? []).map((s: { client: string; state: string; lastSeen: string }) => '<article>' + escape(s.client) + ' · ' + escape(s.state) + ' · ' + escape(s.lastSeen) + '</article>').join('')}
  ${Object.entries(view.sources)
    .map(([name, s]) =>
      s
        ? details(
            name +
              ' · ' +
              (s.data.head && s.data.head !== view.head ? 'older revision · ' : '') +
              s.at +
              ' · ' +
              (s.data.state ?? 'historical'),
            s.data,
          )
        : '<article>' + escape(name) + ' · no observations</article>',
    )
    .join('')}
  <h2>Observed work · candidate groups</h2>
  ${view.trace.groups.map((g) => details(g.anchor.slice(0, 9) + ' · ' + g.members.length + ' commits · ' + (g.paths[0] ?? 'no paths'), g)).join('')}
  <h2>Trace links</h2>${view.trace.links.map((l) => details(l.target + ' · ' + l.choice + ' · ' + l.sha.slice(0, 9), l)).join('') || 'No recorded links'}
  ${view.trace.candidates.map((c) => details('Candidate · ' + c.target + ' · ' + c.sha.slice(0, 9), c)).join('')}
  <h2>Activity</h2><small>Latest 100 events · UTC · expand for evidence</small>
  ${view.events
    .map((row) =>
      details(
        '#' +
          row.seq +
          ' · ' +
          row.at +
          ' · ' +
          row.kind +
          (row.kind === 'ref.observed'
            ? ' · ' + row.data.history.length + ' commits · ' + row.data.net_paths.length + ' paths'
            : ''),
        row.data,
      ),
    )
    .join('')}
  </html>`
}
export function dashboard(db: DatabaseSync, id: string) {
  return createServer((req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'",
    )
    if (req.method !== 'GET' || req.url !== '/' || req.headers.host !== '127.0.0.1:' + req.socket.localPort) {
      res.writeHead(404).end()
      return
    }
    try {
      const html = page(db, id)
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(html)
    } catch {
      res.writeHead(503).end()
    }
  })
}
