const $ = selector => document.querySelector(selector)
const view = $('#view')
const detail = $('#detail')
const summary = $('#summary')
const milestone = $('#milestone')
let report
let selection
let tab = 'architecture'
let requestNumber = 0
let diagramResize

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
  const components = report.nodes.filter(node => node.kind === 'component')
  if (!components.length) return element('p', 'No components in this view.', 'note')
  const relations = report.nodes.filter(node => node.kind === 'relation').map(relation => ({
    relation, from: outgoing(relation.key, 'source'), to: outgoing(relation.key, 'target'),
  }))
  const remaining = new Map(components.map(node => [node.key, 0]))
  const ranks = new Map(remaining)
  for (const { from, to } of relations) {
    if (from !== to) remaining.set(to, (remaining.get(to) ?? 0) + 1)
  }
  const queue = components.filter(node => remaining.get(node.key) === 0).map(node => node.key)
  for (let index = 0; index < queue.length; index++) {
    const source = queue[index]
    for (const { from, to } of relations) {
      if (source !== from || from === to) continue
      ranks.set(to, Math.max(ranks.get(to) ?? 0, ranks.get(from) + 1))
      remaining.set(to, remaining.get(to) - 1)
      if (remaining.get(to) === 0) queue.push(to)
    }
  }

  const scroller = element('div', '', 'graph-scroll')
  const graph = element('div', '', 'graph')
  const canvas = element('canvas')
  canvas.setAttribute('aria-hidden', 'true')
  graph.append(canvas)
  scroller.append(graph)
  const columns = new Map()
  const buttons = new Map()
  for (const node of components) {
    const rank = ranks.get(node.key)
    if (!columns.has(rank)) columns.set(rank, element('div', '', 'graph-column'))
    const button = card(node)
    buttons.set(node.key, button)
    columns.get(rank).append(button)
  }
  for (const rank of [...columns.keys()].sort((left, right) => left - right)) graph.append(columns.get(rank))
  const draw = () => {
    const context = canvas.getContext('2d')
    const area = graph.getBoundingClientRect()
    const scale = window.devicePixelRatio || 1
    canvas.width = Math.ceil(area.width * scale)
    canvas.height = Math.ceil(area.height * scale)
    context.scale(scale, scale)
    const colors = { verified: '#18723d', failed: '#b42318', blocked: '#6938a7', implemented: '#175895' }
    for (const { relation, from, to } of relations) {
      const a = buttons.get(from)?.getBoundingClientRect()
      const b = buttons.get(to)?.getBoundingClientRect()
      if (!a || !b) continue
      const rightward = b.left > a.left
      const sameColumn = a.left === b.left
      const ax = (rightward || sameColumn ? a.right : a.left) - area.left
      const bx = (rightward ? b.left : b.right) - area.left
      const ay = a.top + a.height / 2 - area.top - (from === to ? 8 : 0)
      const by = b.top + b.height / 2 - area.top + (from === to ? 8 : 0)
      const direction = rightward ? 1 : -1
      const bend = Math.max(16, Math.abs(bx - ax) * .45)
      context.strokeStyle = colors[relation.state] || '#7790aa'
      context.lineWidth = 2
      context.beginPath()
      context.moveTo(ax, ay)
      context.bezierCurveTo(ax + (sameColumn ? bend : direction * bend), ay, bx - direction * bend, by, bx, by)
      context.lineTo(bx - direction * 6, by - 4)
      context.moveTo(bx, by)
      context.lineTo(bx - direction * 6, by + 4)
      context.stroke()
    }
  }
  diagramResize = new ResizeObserver(draw)
  diagramResize.observe(graph)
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
  diagramResize?.disconnect()
  view.replaceChildren()
  if (tab === 'architecture') {
    view.append(element('h2', report.milestone ? report.milestone + ' architecture' : 'Target architecture'))
    view.append(architecture(), element('h3', 'Interactions'))
    list(view, report.nodes.filter(node => node.kind === 'relation'), node =>
      [outgoing(node.key, 'source'), outgoing(node.key, 'target')].map(id => findNode(id)?.title || '?').join(' → '))
  }
  if (tab === 'tasks') {
    view.append(element('h2', 'Tasks'))
    list(view, report.nodes.filter(node => node.kind === 'task'), node =>
      node.blockers?.length ? node.id + ' · waiting for ' + node.blockers.map(key => key.slice(5)).join(', ') : node.id)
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
  renderDetail()
}

async function load() {
  const request = ++requestNumber
  summary.textContent = 'Loading project…'
  try {
    const response = await fetch('/api/report?' + new URLSearchParams({ milestone: milestone.value }))
    const data = await response.json()
    if (!response.ok) throw new Error(data.error)
    if (request !== requestNumber) return
    report = data
    if (!milestone.value) {
      milestone.replaceChildren(new Option('All milestones', ''))
      for (const node of report.nodes.filter(node => node.kind === 'milestone')) {
        milestone.add(new Option(node.id, node.id))
      }
    }
    const tasks = data.nodes.filter(node => node.kind === 'task')
    const closed = tasks.filter(node => node.state === 'implemented' || node.state === 'verified').length
    summary.textContent = closed + '/' + tasks.length + ' tasks implemented · ' +
      (data.snapshot.commit?.slice(0, 12) ?? 'Uncommitted') +
      (data.issues.length ? ' · ' + data.issues.length + ' trace diagnostics' : '')
    render()
  } catch (error) {
    if (request === requestNumber) summary.textContent = error.message
  }
}

document.querySelectorAll('nav button').forEach(button => {
  button.addEventListener('click', () => {
    tab = button.dataset.view
    document.querySelectorAll('nav button').forEach(item => item.setAttribute('aria-pressed', String(item === button)))
    render()
  })
})
$('#refresh').addEventListener('click', load)
milestone.addEventListener('change', load)
load()
