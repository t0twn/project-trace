import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { loadProject } from './project.ts'
import { buildReport } from './report.ts'
import { nativeViews } from './native-views.ts'

export async function serve(root: string, port: number) {
  const page = await readFile(new URL('./public/dashboard.html', import.meta.url))
  const script = await readFile(new URL('./public/dashboard.js', import.meta.url))
  const css = await readFile(new URL('./public/dashboard.css', import.meta.url))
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
      if (address.pathname === '/') return send(200, 'text/html; charset=utf-8', page)
      if (address.pathname === '/dashboard.js') return send(200, 'text/javascript; charset=utf-8', script)
      if (address.pathname === '/dashboard.css') return send(200, 'text/css; charset=utf-8', css)
      if (address.pathname === '/api/report') {
        const project = await loadProject(root)
        const report = await buildReport(project, address.searchParams.get('milestone') || undefined)
        let architecture = null
        let architectureError: string | undefined
        if (project.architecture && !project.graph.issues.some(issue => issue.severity === 'error')) {
          try {
            const native = await nativeViews(project, report)
            const layouts = JSON.parse(await readFile(native.layouts, 'utf8')) as Array<{
              milestone: string | null; progress: boolean; diagram: unknown
            }>
            architecture = layouts.find(view => view.milestone === report.milestone && view.progress)?.diagram
          } catch (error) {
            architectureError = (error as Error).message
          }
        }
        return send(200, 'application/json; charset=utf-8', JSON.stringify({ ...report, architecture, architectureError }))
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
