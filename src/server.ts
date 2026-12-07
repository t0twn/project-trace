import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { basename } from 'node:path'
import type { DiagramEdge, LayoutedView } from 'likec4/core/types'
import { loadProject } from './project.ts'
import { milestoneScope, reportContext } from './report.ts'
import { nativeViews } from './native-views.ts'
import { delivery } from './delivery.ts'
import { recentEvidence } from './evidence.ts'

type DashboardDiagram = Omit<LayoutedView, 'edges'> & { edges: Array<DiagramEdge & { traceRelations: string[] }> }

export async function dashboardReport(root: string, milestone?: string) {
  const project = await loadProject(root)
  const readScope = await reportContext(project)
  const report = readScope(milestone)
  const milestones = project.graph.of('milestone').map(({ id, title }) => ({ id, title }))
  const scopes = milestones.map(({ id }) => ({ id, keys: milestoneScope(project, id) }))
  const nodes = report.nodes.map(node => ({ ...node, milestones: node.kind === 'component' || node.kind === 'relation'
    ? scopes.filter(scope => scope.keys.has(node.key)).map(scope => scope.id) : undefined }))
  const [overview, evidenceHistory] = await Promise.all([
    delivery(project, readScope, milestone),
    recentEvidence(project, report.snapshot, new Set(nodes.filter(node => node.kind === 'test').map(node => node.key))),
  ])
  const architectureViews: Record<'structure' | 'progress', DashboardDiagram | null> = { structure: null, progress: null }
  let architectureError: string | undefined
  if (project.architecture && !report.issues.some(issue => issue.severity === 'error')) {
    try {
      const native = await nativeViews(project, report, readScope)
      const layouts = JSON.parse(await readFile(native.layouts, 'utf8')) as Array<{
        milestone: string | null; progress: boolean; diagram: DashboardDiagram
      }>
      for (const layout of layouts.filter(layout => layout.milestone === report.milestone)) {
        architectureViews[layout.progress ? 'progress' : 'structure'] = layout.diagram
      }
    } catch (error) {
      architectureError = (error as Error).message
    }
  } else {
    architectureError = report.issues.find(issue => issue.severity === 'error')?.message
  }
  return { ...report, nodes, projectName: basename(root), milestones, delivery: overview, evidenceHistory, architectureViews,
    architecture: architectureViews.progress, architectureError }
}

export async function serve(root: string, port: number) {
  const assets = new Map<string, { type: string; content: Buffer }>()
  for (const [name, type] of [
    ['dashboard.html', 'text/html'], ['dashboard.js', 'text/javascript'], ['dashboard.css', 'text/css'],
    ['architecture-diagram.js', 'text/javascript'], ['architecture-diagram.css', 'text/css'],
    ['trace-inspector.js', 'text/javascript'], ['trace-inspector.css', 'text/css'],
    ['project-trace.svg', 'image/svg+xml'],
  ]) {
    const content = await readFile(new URL('./public/' + name, import.meta.url))
    assets.set(name === 'dashboard.html' ? '/' : '/' + name, { type: type + '; charset=utf-8', content })
  }
  const server = createServer(async (request, response) => {
    response.setHeader('Cache-Control', 'no-store')
    response.setHeader('X-Content-Type-Options', 'nosniff')
    response.setHeader('Content-Security-Policy', "default-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'")
    const send = (status: number, type: string, body: Buffer | string) => {
      response.writeHead(status, { 'Content-Type': type })
      response.end(body)
    }
    if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(request.headers.host ?? '')) {
      return send(400, 'text/plain', 'Invalid host')
    }
    if (request.method !== 'GET') return send(405, 'text/plain', 'Method not allowed')
    try {
      const address = new URL(request.url ?? '/', 'http://127.0.0.1')
      const asset = assets.get(address.pathname)
      if (asset) return send(200, asset.type, asset.content)
      if (address.pathname === '/api/report') {
        const report = await dashboardReport(root, address.searchParams.get('milestone') || undefined)
        return send(200, 'application/json; charset=utf-8', JSON.stringify(report))
      }
      send(404, 'text/plain', 'Page not found')
    } catch (error) {
      send(422, 'application/json; charset=utf-8', JSON.stringify({ error: (error as Error).message }))
    }
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, '127.0.0.1', resolve)
  })
  const address = server.address()
  if (address && typeof address !== 'string') console.log(`http://127.0.0.1:${address.port}`)
}
