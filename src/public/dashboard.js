const $ = selector => document.querySelector(selector)
const view = $('#view')
const detail = $('#detail')
const summary = $('#summary')
const milestone = $('#milestone')
let report
let selection
let tab = 'architecture'
let requestNumber = 0
let loading = false
let reportDigest

function element(tag, value, className) {
  const node = document.createElement(tag)
  if (value) node.textContent = value
  if (className) node.className = className
  return node
}

function card(node, subtitle) {
  const button = element('button', '', 'card')
  button.type = 'button'
  button.setAttribute('aria-pressed', String(selection === node.key))
  button.append(element('strong', node.title), element('span', subtitle || node.id, 'id'))
  if (node.state) {
    const state = element('span', node.verification || node.state, 'state')
    state.dataset.state = node.state
    button.append(state)
  }
  button.addEventListener('click', () => {
    const fromDetail = detail.contains(button)
    selection = node.key
    renderDetail()
    for (const item of view.querySelectorAll('button[data-key]')) {
      item.setAttribute('aria-pressed', String(item.dataset.key === selection))
    }
    if (fromDetail) detail.querySelector('h2').focus()
  })
  button.dataset.key = node.key
  return button
}

const findNode = key => report.nodes.find(node => node.key === key)
const outgoing = (key, type) => report.edges.find(edge => edge.from === key && edge.type === type)?.to

function architecture() {
  const layout = report.architecture
  if (!layout?.nodes.length) {
    return element('p', report.architectureError || 'No architecture to render in this view.', 'note')
  }
  const scale = .57
  const pad = 16
  const width = Math.ceil(layout.bounds.width * scale) + pad * 2
  const height = Math.ceil(layout.bounds.height * scale) + pad * 2
  const x = value => (value - layout.bounds.x) * scale + pad
  const y = value => (value - layout.bounds.y) * scale + pad
  const scroller = element('div', '', 'graph-scroll')
  const graph = element('div', '', 'native-graph')
  graph.style.width = width + 'px'
  graph.style.height = height + 'px'
  const canvas = element('canvas')
  canvas.setAttribute('aria-hidden', 'true')
  const density = window.devicePixelRatio || 1
  canvas.width = Math.ceil(width * density)
  canvas.height = Math.ceil(height * density)
  canvas.style.width = width + 'px'
  canvas.style.height = height + 'px'
  graph.append(canvas)
  scroller.append(graph)
  const nodes = new Map(report.nodes.filter(node => node.architectureName).map(node => [node.architectureName, node]))
  for (const position of [...layout.nodes].sort((left, right) => left.level - right.level)) {
    const node = nodes.get(position.modelRef)
    if (!node) continue
    const button = card(node)
    button.classList.add(position.children.length ? 'native-group' : 'native-node')
    button.style.left = x(position.x) + 'px'
    button.style.top = y(position.y) + 'px'
    button.style.width = position.width * scale + 'px'
    button.style.height = position.height * scale + 'px'
    graph.append(button)
  }
  const context = canvas.getContext('2d')
  context.scale(density, density)
  const colors = { green: '#18723d', red: '#b42318', purple: '#6938a7', blue: '#175895', indigo: '#3646a0' }
  for (const edge of layout.edges) {
    if (edge.points.length < 2) continue
    const [[startX, startY], ...points] = edge.points
    context.strokeStyle = colors[edge.color] || '#7790aa'
    context.lineWidth = 2
    context.setLineDash(edge.line === 'dashed' ? [4, 4] : [])
    context.beginPath()
    context.moveTo(x(startX), y(startY))
    for (let index = 0; index < points.length;) {
      if (points.length - index >= 3) {
        const [a, b, c] = points.slice(index, index + 3)
        context.bezierCurveTo(x(a[0]), y(a[1]), x(b[0]), y(b[1]), x(c[0]), y(c[1]))
        index += 3
      } else {
        const [px, py] = points[index++]
        context.lineTo(x(px), y(py))
      }
    }
    if (edge.head !== 'none') {
      const [bx, by] = points.at(-1)
      const [ax, ay] = points.at(-2) || [startX, startY]
      const angle = Math.atan2(by - ay, bx - ax)
      for (const rotation of [-.55, .55]) {
        context.moveTo(x(bx), y(by))
        context.lineTo(x(bx) - 8 * Math.cos(angle + rotation), y(by) - 8 * Math.sin(angle + rotation))
      }
    }
    context.stroke()
  }
  return scroller
}

function list(parent, nodes, subtitle) {
  if (!nodes.length) {
    parent.append(element('p', 'No entries in this view.', 'note'))
    return
  }
  const items = element('ul', '', 'list')
  for (const node of nodes) {
    const row = element('li')
    row.append(card(node, subtitle?.(node)))
    items.append(row)
  }
  parent.append(items)
}

function renderDetail() {
  const node = findNode(selection)
  const heading = element('h2', node?.title || 'Trace details')
  heading.tabIndex = -1
  detail.replaceChildren(heading)
  if (!node) {
    detail.append(element('p', 'Select an item to view its links and evidence.'))
    return
  }
  detail.append(element('p', node.kind + ' · ' + node.id, 'id'))
  if (node.source) detail.append(element('p', node.source.path + (node.source.line ? ':' + node.source.line : ''), 'id'))
  if (node.description) detail.append(element('pre', node.description))
  if (node.evidence) {
    const run = node.evidence
    detail.append(element('p', [run.result, run.commit?.slice(0, 12) ?? 'uncommitted', run.finished_at, run.reason]
      .filter(Boolean).join(' · '), 'note'))
    if (run.ci) {
      const text = run.ci.provider + ' · ' + run.ci.run + (run.ci.attempt ? ' · attempt ' + run.ci.attempt : '')
      const provenance = element(run.ci.url ? 'a' : 'p', text, 'note')
      if (run.ci.url) {
        provenance.href = run.ci.url
        provenance.rel = 'noreferrer'
        provenance.target = '_blank'
      }
      detail.append(provenance)
    }
  }
  if (node.agents?.length) detail.append(element('p', node.agents.map(event => event.agent).join(', '), 'note'))
  const adjacent = report.edges.filter(edge => edge.from === node.key || edge.to === node.key)
  const keys = new Map(adjacent.map(edge => [edge.from === node.key ? edge.to : edge.from, edge.type]))
  for (const key of [...(node.tests ?? []), ...(node.tasks ?? [])]) {
    if (key !== node.key && !keys.has(key)) keys.set(key, 'progress')
  }
  detail.append(element('h3', 'Related items'))
  list(detail, [...keys.keys()].map(findNode).filter(Boolean), item => keys.get(item.key).replaceAll('_', ' ') + ' · ' + item.id)
}

function render() {
  if (!report) return
  view.replaceChildren()
  if (tab === 'architecture') {
    view.append(element('h2', report.milestone ? report.milestone + ' architecture' : 'Target architecture'))
    view.append(architecture(), element('h3', 'Interactions'))
    list(view, report.nodes.filter(node => node.kind === 'relation'), node =>
      [outgoing(node.key, 'source'), outgoing(node.key, 'target')].map(id => findNode(id)?.title || '?').join(' → '))
  }
  if (tab === 'tasks') {
    view.append(element('h2', 'Tasks'))
    list(view, report.nodes.filter(node => node.kind === 'task' && !node.dependencyContext), node =>
      node.blockers?.length ? node.id + ' · waiting for ' + node.blockers.map(key => key.slice(5)).join(', ') : node.id)
    const dependencies = report.edges.filter(edge => edge.type === 'depends_on')
    if (dependencies.length) {
      view.append(element('h3', 'Task dependencies'))
      const rows = element('ul', '', 'list')
      for (const dependency of dependencies) {
        const row = element('li', '', 'dependency')
        row.append(card(findNode(dependency.to)), element('span', '→'), card(findNode(dependency.from)))
        rows.append(row)
      }
      view.append(rows)
    }
  }
  if (tab === 'coverage') {
    view.append(element('h2', 'Requirement coverage'))
    for (const item of report.coverage) {
      const group = element('article', '', 'requirement')
      group.append(card(item.requirement))
      list(group, item.scenarios.map(scenario => findNode('scenario:' + scenario.id)).filter(Boolean))
      view.append(group)
    }
    if (!report.coverage.length) view.append(element('p', 'No tracked requirements in this view.', 'note'))
  }
  if (tab === 'agents') {
    view.append(element('h2', 'Agent activity'))
    const sessions = report.sessions || []
    if (!sessions.length) view.append(element('p', 'No recorded agent sessions in this view.', 'note'))
    const entries = element('ul', '', 'list')
    for (const activity of sessions) {
      const row = element('li', '', 'agent-session')
      const line = element('strong', [activity.client, activity.agentType, activity.state].filter(Boolean).join(' · '))
      const command = activity.client === 'codex' ? 'codex resume ' : 'claude --resume '
      row.append(line, element('p', command + activity.session, 'id'), element('time', activity.lastSeen, 'note'))
      const task = findNode('task:' + activity.task)
      if (task) row.append(card(task))
      entries.append(row)
    }
    view.append(entries)
  }
  renderDetail()
}

async function load(quiet = false) {
  if (quiet && loading) return
  loading = true
  const request = ++requestNumber
  if (!quiet) summary.textContent = 'Loading project…'
  try {
    const response = await fetch('/api/report?' + new URLSearchParams({ milestone: milestone.value }))
    const data = await response.json()
    if (!response.ok) throw new Error(data.error)
    if (request !== requestNumber) return
    const digest = JSON.stringify(data)
    if (quiet && digest === reportDigest) return
    reportDigest = digest
    report = data
    if (!milestone.value) {
      milestone.replaceChildren(new Option('All milestones', ''))
      for (const node of report.nodes.filter(node => node.kind === 'milestone')) {
        milestone.add(new Option(node.id, node.id))
      }
    }
    const tasks = data.nodes.filter(node => node.kind === 'task' && !node.dependencyContext)
    const closed = tasks.filter(node => node.state === 'implemented' || node.state === 'verified').length
    summary.textContent = closed + '/' + tasks.length + ' tasks implemented · ' +
      data.progress.verifiedWeight + '/' + data.progress.totalWeight + ' required weight verified · ' +
      (data.snapshot.commit?.slice(0, 12) ?? 'Uncommitted') +
      (data.issues.length ? ' · ' + data.issues.length + ' trace diagnostics' : '')
    render()
  } catch (error) {
    if (request === requestNumber) {
      summary.textContent = error.message
      reportDigest = undefined
    }
  } finally {
    if (request === requestNumber) loading = false
  }
}

document.querySelectorAll('nav button').forEach(button => {
  button.addEventListener('click', () => {
    tab = button.dataset.view
    document.querySelectorAll('nav button').forEach(item => item.setAttribute('aria-pressed', String(item === button)))
    render()
  })
})
$('#refresh').addEventListener('click', () => load())
milestone.addEventListener('change', () => load())
load()
setInterval(() => { if (!document.hidden) load(true) }, 5000)
