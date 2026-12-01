const $ = selector => document.querySelector(selector)
const view = $('#view')
const detail = $('#detail')
const summary = $('#summary')
const milestone = $('#milestone')
const titles = { architecture: 'Architecture overview', tasks: 'Development tasks', coverage: 'Requirement coverage', agents: 'Agent activity' }
const stateNames = { planned: 'Planned', 'in-progress': 'In progress', implemented: 'Implemented', verified: 'Verified', blocked: 'Blocked', failed: 'Failed' }
let report
let nodes = new Map()
let selection
let trail = []
let tab = 'architecture'
let projection = 'progress'
let diagram
let requestNumber = 0
let loading = false
let reportDigest

function element(tag, value, className) {
  const node = document.createElement(tag)
  if (value != null) node.textContent = value
  if (className) node.className = className
  return node
}

function icon(id) {
  const ns = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(ns, 'svg')
  svg.setAttribute('class', 'icon')
  svg.setAttribute('aria-hidden', 'true')
  const use = document.createElementNS(ns, 'use')
  use.setAttribute('href', '#i-' + id)
  svg.append(use)
  return svg
}

const ofKind = kind => report.nodes.filter(node => node.kind === kind && !node.dependencyContext)
const linked = (key, type) => nodes.get(report.edges.find(edge => edge.from === key && edge.type === type)?.to)
const endpoints = node => [linked(node.key, 'source'), linked(node.key, 'target')].map(end => end?.title || 'Unknown').join(' → ')
const countLabel = (count, noun) => count + ' ' + noun + (count === 1 ? '' : 's')

function showInspector() {
  renderTraceInspector({ detail, report, selection, onSelect: selectNode, canGoBack: trail.length > 0,
    onBack: () => {
      selection = trail.pop()
      updateSelection()
      focusInspector()
    } })
  const backToView = element('a', '↑ Back to ' + titles[tab].toLowerCase(), 'compact-return')
  backToView.href = '#view'
  detail.prepend(backToView)
}

function focusInspector() {
  detail.querySelector('h2')?.focus({ preventScroll: true })
  if (window.matchMedia('(max-width: 780px)').matches) detail.scrollIntoView({ block: 'start' })
}

function selectNode(key) {
  if (!nodes.has(key)) return
  const withinInspector = detail.contains(document.activeElement)
  if (key !== selection) {
    if (selection) trail.push(selection)
    selection = key
    updateSelection()
  }
  if (withinInspector || window.matchMedia('(max-width: 780px)').matches) focusInspector()
}

function updateSelection() {
  diagram?.updateSelection(selection)
  for (const btn of view.querySelectorAll('button[data-entity]')) {
    btn.setAttribute('aria-pressed', String(btn.dataset.entity === selection))
  }
  showInspector()
  detail.scrollTop = 0
}

function defaultSelection() {
  if (tab === 'architecture') {
    const interactions = ofKind('relation')
    return (interactions.find(node => node.tests?.length) || ofKind('component')[0] || interactions[0])?.key
  }
  if (tab === 'tasks') return ofKind('task')[0]?.key
  if (tab === 'coverage') return report.coverage[0]?.requirement.key
  const session = report.sessions.find(item => nodes.has('task:' + item.task))
  return session ? 'task:' + session.task : undefined
}

function metrics() {
  const tasks = ofKind('task')
  const components = ofKind('component')
  const relations = ofKind('relation')
  const verified = items => items.filter(node => node.state === 'verified').length
  const cards = [
    ['component', 'Components verified', verified(components), components.length],
    ['relation', 'Interactions verified', verified(relations), relations.length],
    ['tasks', 'Tasks implemented', tasks.filter(node => ['implemented', 'verified'].includes(node.state)).length, tasks.length],
    ['verified', 'Required task weight verified', report.progress.verifiedWeight, report.progress.totalWeight],
  ]
  $('#metrics').replaceChildren(...cards.map(([glyph, label, achieved, total]) => {
    const part = element('div', null, 'metric')
    const name = element('div', null, 'metric-label')
    name.append(icon(glyph), label)
    const value = element('div', total ? achieved : '—', 'metric-value')
    if (total) value.append(element('small', '/ ' + total))
    else value.title = 'No applicable items in this scope'
    part.append(name, value)
    if (total) {
      const bar = element('progress')
      bar.max = total
      bar.value = achieved
      bar.setAttribute('aria-hidden', 'true')
      part.append(bar)
    }
    return part
  }))
}

function panel(title, count, subtitle) {
  const section = element('section', null, 'panel')
  const header = element('div', null, 'panel-head')
  const label = element('div')
  const heading = element('h2', title)
  if (count != null) heading.append(element('span', count, 'counter'))
  label.append(heading)
  if (subtitle) label.append(element('p', subtitle, 'subtle'))
  header.append(label)
  section.append(header)
  return { section, header }
}

function status(node) {
  const badge = element('span', stateNames[node.state] || node.state, 'status')
  badge.dataset.state = node.state
  return badge
}

function entityButton(node, subtitle, mono = false) {
  const button = element('button', null, 'entity-row')
  button.type = 'button'
  button.dataset.entity = node.key
  button.setAttribute('aria-pressed', String(selection === node.key))
  const label = element('span', null, 'row-label')
  label.append(element('strong', node.title))
  if (subtitle) label.append(element('small', subtitle, mono ? 'mono' : ''))
  button.append(label)
  if (node.state) button.append(status(node))
  button.addEventListener('click', () => selectNode(node.key))
  return button
}

function listPanel(title, entries, subtitle, empty, mono = false) {
  const { section } = panel(title, entries.length)
  if (!entries.length) section.append(element('p', empty, 'empty'))
  const list = element('ul', null, 'entity-list')
  for (const node of entries) {
    const row = element('li')
    row.append(entityButton(node, subtitle(node), mono))
    list.append(row)
  }
  section.append(list)
  return section
}

function entityLink(key) {
  const node = nodes.get(key)
  if (!node) return element('span', key)
  const button = element('button', node.title, 'detail-link')
  button.type = 'button'
  button.title = node.id
  button.addEventListener('click', () => selectNode(key))
  return button
}

function architecture() {
  const components = ofKind('component')
  const relations = ofKind('relation')
  const { section, header } = panel(report.milestone ? report.milestone + ' architecture' : 'Target architecture',
    undefined, countLabel(components.length, 'component') + ' · ' + countLabel(relations.length, 'interaction'))
  section.classList.add('map-panel')
  const control = element('div', null, 'segmented')
  control.setAttribute('role', 'group')
  control.setAttribute('aria-label', 'Architecture projection')
  for (const [id, title] of [['structure', 'Structure'], ['progress', 'Progress']]) {
    const button = element('button', title)
    button.type = 'button'
    button.setAttribute('aria-pressed', String(id === projection))
    button.addEventListener('click', () => {
      if (projection === id) return
      projection = id
      renderView()
      view.querySelector('.segmented [aria-pressed="true"]')?.focus({ preventScroll: true })
    })
    control.append(button)
  }
  header.append(control)
  const layout = report.architectureViews?.[projection]
  if (layout?.nodes?.length) {
    diagram = renderArchitectureDiagram({ report, layout, progress: projection === 'progress', selection, onSelect: selectNode })
    section.append(diagram)
    if (projection === 'progress') {
      const states = new Set([...components, ...relations].map(node => node.state))
      const legend = element('ul', null, 'legend')
      legend.setAttribute('aria-label', 'States present in this view')
      for (const [state, label] of Object.entries(stateNames)) {
        if (!states.has(state)) continue
        const item = element('li', label)
        item.dataset.state = state
        legend.append(item)
      }
      section.append(legend)
    }
  } else {
    const problem = report.architectureError || (report.issues.some(issue => issue.severity === 'error')
      ? 'Resolve the trace diagnostics below to generate the architecture map.'
      : 'No architecture elements in this scope.')
    section.append(element('p', problem, 'empty'))
  }
  view.append(section)
  if (!layout?.nodes?.length && components.length) {
    view.append(listPanel('Components', components, node => node.id, 'No components in this scope.', true))
  }
  view.append(listPanel('Interactions', relations, endpoints, 'No interactions in this scope.'))
}

function tasks() {
  view.append(listPanel('Task checklist', ofKind('task'), node => node.id +
    (node.optional ? ' · optional' : '') + (node.blockers?.length ? ' · Waiting for ' +
    node.blockers.map(key => nodes.get(key)?.id || key).join(', ') : ''), 'No tasks in this scope.', true))
  const edges = report.edges.filter(edge => edge.type === 'depends_on')
  if (!edges.length) return
  const { section } = panel('Task dependencies', edges.length, 'Prerequisite → dependent task')
  const list = element('ul', null, 'entity-list')
  for (const edge of edges) {
    const row = element('li', null, 'dependency')
    row.append(entityLink(edge.to), '→', entityLink(edge.from))
    list.append(row)
  }
  section.append(list)
  view.append(section)
}

function coverage() {
  const { section } = panel('Requirements and scenarios', report.coverage.length)
  if (!report.coverage.length) section.append(element('p', 'No tracked requirements in this scope.', 'empty'))
  for (const { requirement, scenarios } of report.coverage) {
    const group = element('div', null, 'requirement-row')
    group.append(entityButton(requirement, requirement.id + ' · ' + countLabel(scenarios.length, 'scenario'), true))
    const list = element('ul', null, 'scenario-list')
    for (const scenario of scenarios) {
      const node = nodes.get('scenario:' + scenario.id)
      if (!node) continue
      const row = element('li')
      row.append(entityButton(node, scenario.id + ' · ' + countLabel(scenario.tests.length, 'linked test'), true))
      list.append(row)
    }
    group.append(list)
    section.append(group)
  }
  view.append(section)
}

function agents() {
  const { section } = panel('Recorded sessions', report.sessions.length)
  if (!report.sessions.length) section.append(element('p', 'No agent sessions recorded in this scope.', 'empty'))
  for (const activity of report.sessions) {
    const row = element('article', null, 'session')
    const resume = activity.client === 'codex' ? 'codex resume ' : 'claude --resume '
    row.append(element('strong', [activity.client, activity.agentType, activity.state].filter(Boolean).join(' · ')),
      element('p', resume + activity.session, 'code-text'), element('time', activity.lastSeen, 'subtle'))
    if (activity.task) row.append(entityLink('task:' + activity.task))
    section.append(row)
  }
  view.append(section)
}

function diagnostics() {
  const area = $('#diagnostics')
  area.replaceChildren()
  if (!report.issues.length) return
  const disclosure = element('details')
  disclosure.append(element('summary', countLabel(report.issues.length, 'trace diagnostic') + ' in the project'))
  const list = element('ul')
  for (const issue of report.issues) {
    const source = issue.source
    list.append(element('li', [issue.severity, issue.message, source && source.path + (source.line ? ':' + source.line : '')]
      .filter(Boolean).join(' · ')))
  }
  disclosure.append(list)
  area.append(disclosure)
}

function renderView() {
  diagram?.dispose?.()
  diagram = undefined
  view.replaceChildren()
  const renderTab = { architecture, tasks, coverage, agents }
  renderTab[tab]()
  showInspector()
}

function populateScopes(data) {
  const current = data.milestone || ''
  const group = element('optgroup')
  group.label = 'Milestones'
  for (const entry of data.milestones) {
    const option = new Option(entry.id, entry.id)
    option.title = entry.title
    group.append(option)
  }
  milestone.replaceChildren(new Option('Entire project', ''), group)
  milestone.value = current
}

async function load(quiet = false) {
  if (quiet && loading) return
  loading = true
  const request = ++requestNumber
  const scope = milestone.value
  if (!report || scope !== (report.milestone || '')) $('#workspace').hidden = true
  if (!quiet) summary.textContent = 'Loading…'
  try {
    const response = await fetch('/api/report?' + new URLSearchParams({ milestone: scope }))
    const data = await response.json()
    if (!response.ok) throw new Error(data.error || 'Report unavailable')
    if (request !== requestNumber) return
    const digest = JSON.stringify(data)
    if (digest === reportDigest) {
      summary.textContent = data.snapshot.commit?.slice(0, 12) || 'Uncommitted'
      $('#workspace').hidden = false
      return
    }
    const scopeChanged = !report || report.milestone !== data.milestone
    report = data
    nodes = new Map(report.nodes.map(node => [node.key, node]))
    if (!nodes.has(selection)) {
      selection = defaultSelection()
      trail = []
    } else trail = scopeChanged ? [] : trail.filter(key => nodes.has(key))
    populateScopes(data)
    summary.textContent = data.snapshot.commit?.slice(0, 12) || 'Uncommitted'
    $('#project-name').textContent = data.projectName
    $('#notice').hidden = true
    $('#workspace').hidden = false
    metrics()
    diagnostics()
    renderView()
    if (scopeChanged) detail.scrollTop = 0
    reportDigest = digest
  } catch (error) {
    if (request !== requestNumber) return
    reportDigest = undefined
    summary.textContent = 'Refresh failed'
    $('#notice').textContent = error.message
    $('#notice').hidden = false
    if (report && scope === (report.milestone || '')) {
      $('#notice').textContent += ' · Showing the last loaded report.'
    }
  } finally {
    if (request === requestNumber) loading = false
  }
}

document.querySelectorAll('nav button').forEach(button => {
  button.addEventListener('click', () => {
    tab = button.dataset.view
    document.querySelectorAll('nav button').forEach(item => item.setAttribute('aria-pressed', String(item === button)))
    $('#page-title').textContent = titles[tab]
    if (!report) return
    selection = defaultSelection()
    trail = []
    renderView()
    detail.scrollTop = 0
  })
})
$('#refresh').addEventListener('click', () => load())
milestone.addEventListener('change', () => load())
load()
setInterval(() => { if (!document.hidden) load(true) }, 5000)
