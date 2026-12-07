const $ = selector => document.querySelector(selector)
const view = $('#view')
const detail = $('#detail')
const summary = $('#summary')
const milestone = $('#milestone')
const titles = { overview: 'Delivery overview', architecture: 'Architecture overview', tasks: 'Development tasks',
  coverage: 'Requirement coverage', agents: 'Agent activity' }
const stateNames = { planned: 'Planned', 'in-progress': 'In progress', implemented: 'Implemented', verified: 'Verified', blocked: 'Blocked', failed: 'Failed' }
const testNames = { passed: 'Passed', failed: 'Failed', stale: 'Out of date', missing: 'No run', invalid: 'Invalid' }
let report
let nodes = new Map()
let selection
let trail = []
let inspectorTrigger
let tab = 'overview'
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
  detail.hidden = tab === 'overview' && !selection
  if (detail.hidden) return
  renderTraceInspector({ detail, report, selection, onSelect: selectNode, canGoBack: trail.length > 0,
    onClose: tab === 'overview' ? () => {
      selection = undefined
      trail = []
      updateSelection()
      inspectorTrigger?.focus()
      inspectorTrigger = undefined
    } : undefined,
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

function selectNode(key, trigger) {
  if (!nodes.has(key)) return
  const withinInspector = detail.contains(document.activeElement)
  if (tab === 'overview' && trigger) inspectorTrigger = trigger
  if (key !== selection) {
    if (selection) trail.push(selection)
    selection = key
    updateSelection()
  }
  if (tab === 'overview' || withinInspector || window.matchMedia('(max-width: 780px)').matches) focusInspector()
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
  if (tab === 'overview') return undefined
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
  const state = node.verification || node.state
  const badge = element('span', testNames[node.verification] || stateNames[state] || state, 'status')
  badge.dataset.state = state
  return badge
}

function entityButton(node, subtitle, mono = false) {
  const button = element('button', null, 'entity-row')
  button.type = 'button'
  button.dataset.entity = node.key
  button.setAttribute('aria-controls', 'detail')
  button.setAttribute('aria-pressed', String(selection === node.key))
  const label = element('span', null, 'row-label')
  label.append(element('strong', node.title))
  if (subtitle) label.append(element('small', subtitle, mono ? 'mono' : ''))
  button.append(label)
  if (node.state || node.verification) button.append(status(node))
  button.addEventListener('click', () => selectNode(node.key, button))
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
  button.setAttribute('aria-controls', 'detail')
  button.addEventListener('click', () => selectNode(key, button))
  return button
}

function dated(value) {
  const time = element('time', value.replace('T', ' ').replace(/(?:\.\d+)?Z$/, ' UTC'))
  time.dateTime = value
  return time
}

function deliveryDecision(label, record, fallback) {
  const decision = element('div', null, 'delivery-decision')
  decision.append(element('h3', label))
  if (!record) {
    decision.append(element('p', fallback, 'delivery-note'))
    return decision
  }
  const revision = element('code', record.commit.slice(0, 12), 'delivery-revision')
  revision.title = record.commit
  const meta = element('p', null, 'delivery-meta')
  meta.append(revision, element('span', record.by))
  if (record.at) meta.append(dated(record.at))
  decision.append(meta)
  return decision
}

function deliveryCriteria(scenario) {
  const criteria = element('div', null, 'delivery-criteria')
  criteria.append(element('span', scenario.title))
  if (scenario.description) {
    const steps = scenario.description.trim().split(/\r?\n/).map(line =>
      /^\s*[-*+]\s+\*\*(Given|When|Then|And|But)\*\*\s+(.+)$/i.exec(line))
    if (steps.every(Boolean)) {
      const list = element('ul', null, 'delivery-steps')
      for (const [, keyword, value] of steps) {
        const step = element('li')
        step.append(element('strong', keyword.toUpperCase()), ' ' + value)
        list.append(step)
      }
      criteria.append(list)
    } else criteria.append(element('p', scenario.description))
  }
  return criteria
}

function deliveryBaseline(label, record, entry, next) {
  const decision = deliveryDecision(label, record, next.description)
  if (!record) {
    const instructions = element('details', null, 'delivery-baseline-specs')
    instructions.append(element('summary', next.label),
      element('code', 'project-trace milestone ' + next.command + ' ' + entry.id + ' --by "NAME"', 'delivery-command'))
    decision.append(instructions)
    return decision
  }
  const requirements = record.requirements || []
  const differentGoal = record.goal && record.goal !== entry.goal
  if (differentGoal || requirements.length) {
    const specs = element('details', null, 'delivery-baseline-specs')
    const caption = differentGoal ? (requirements.length ? 'Goal and requirements' : 'Goal')
      : countLabel(requirements.length, 'requirement')
    specs.append(element('summary', caption + ' at this revision'))
    if (differentGoal) specs.append(element('p', record.goal, 'delivery-baseline-goal'))
    if (requirements.length) {
      const list = element('ul', null, 'delivery-baseline-list')
      for (const requirement of requirements) {
        const item = element('li')
        item.append(element('strong', requirement.title), element('code', requirement.id))
        for (const scenario of requirement.scenarios) item.append(deliveryCriteria(scenario))
        list.append(item)
      }
      specs.append(list)
    }
    decision.append(specs)
  }
  if (record.verification?.tests?.length) {
    const tests = record.verification.tests
    const evidence = element('p', null, 'delivery-note')
    evidence.append(countLabel(tests.length, 'test') + ' passed at acceptance ',
      element('code', tests.join(', ')))
    decision.append(evidence)
  }
  return decision
}

function deliveryGoal(entry) {
  const hero = element('section', null, 'panel delivery-hero')
  const goal = element('div', null, 'delivery-goal')
  goal.append(element('p', entry.id ? 'Milestone ' + entry.id : 'Project goal', 'delivery-kicker'),
    element('h2', entry.title))
  if (entry.goal && entry.goal !== entry.title) goal.append(element('p', entry.goal, 'delivery-goal-text'))
  if (!entry.goal) goal.append(element('p', 'Add the intended outcome in trace.config.yaml.', 'delivery-note'))
  if (entry.outOfScope?.length) {
    const excluded = element('div', null, 'delivery-exclusions')
    excluded.append(element('h3', 'Out of scope'))
    const list = element('ul')
    for (const item of entry.outOfScope) list.append(element('li', item))
    excluded.append(list)
    goal.append(excluded)
  }
  const scenarios = element('a', 'View acceptance scenarios', 'delivery-mobile-link')
  scenarios.href = '#acceptance-scenarios'
  goal.append(scenarios)
  const baselines = element('div', null, 'delivery-baselines')
  baselines.append(deliveryBaseline('Goal confirmation', entry.approved, entry, {
    description: 'Confirm the goal and scenarios with the requester.', label: 'Record confirmation', command: 'approve',
  }), deliveryBaseline('Delivery acceptance', entry.accepted, entry, {
    description: 'Verify the delivery revision and record the acceptance decision.', label: 'Record acceptance', command: 'accept',
  }))
  hero.append(goal, baselines)
  return hero
}

function deliveryTasks(title, entries, empty) {
  const { section } = panel(title, entries.length)
  if (!entries.length) {
    section.append(element('p', empty, 'empty'))
    return section
  }
  const list = tasks => {
    const items = element('ul', null, 'entity-list')
    for (const task of tasks) {
      const row = element('li')
      const parts = [task.id, task.optional ? 'Optional' : '', ...(task.blockers?.length
        ? ['Waiting for ' + task.blockers.map(key => nodes.get(key)?.title || key).join(', ')] : [])]
      row.append(entityButton(task, parts.filter(Boolean).join(' · ')))
      items.append(row)
    }
    return items
  }
  section.append(list(entries.slice(0, 4)))
  if (entries.length > 4) {
    const more = element('details', null, 'delivery-more')
    more.append(element('summary', 'Show ' + (entries.length - 4) + ' more'), list(entries.slice(4)))
    section.append(more)
  }
  return section
}

function deliveryDelta(requirement) {
  const content = element('span')
  const operation = requirement.operation?.toLowerCase() || 'proposed'
  const badge = element('span', operation[0].toUpperCase() + operation.slice(1), 'delivery-operation')
  badge.dataset.operation = operation
  content.append(badge, element('span', requirement.title), element('code', requirement.id))
  return content
}

function deliveryDifference(entry) {
  const { difference } = entry
  const decision = difference.kind === 'accepted' || entry.accepted ? 'acceptance' : 'confirmation'
  const previous = difference.milestone && difference.milestone !== entry.id ? difference.milestone + ' ' : ''
  const title = 'Changes since ' + previous + decision
  const { section } = panel(title, difference.requirements.length, 'Compared with revision ' + difference.commit.slice(0, 12))
  if (difference.goalChanged) section.append(element('p', 'The goal or items outside scope have changed.', 'delivery-diff-note'))
  if (!difference.goalChanged && !difference.requirements.length) {
    section.append(element('p', 'The current goal and requirements match this revision.', 'empty'))
  }
  const list = element('ul', null, 'delivery-delta delivery-diff')
  for (const requirement of difference.requirements) {
    const row = element('li')
    const compare = element('details')
    const header = element('summary')
    header.append(deliveryDelta(requirement))
    compare.append(header)
    for (const [caption, record] of [['At this revision', requirement.previous], ['Current checkout', requirement.current]]) {
      if (!record) continue
      const content = element('div', null, 'delivery-criteria')
      content.append(element('h3', caption), element('strong', record.title))
      if (record.description) content.append(element('p', record.description))
      for (const scenario of record.scenarios) content.append(deliveryCriteria(scenario))
      compare.append(content)
    }
    row.append(compare)
    list.append(row)
  }
  section.append(list)
  return section
}

function deliveryChanges(changes) {
  const drafts = changes.filter(item => !item.archived)
  const { section } = panel('Active proposals', drafts.length)
  if (!drafts.length) section.append(element('p', 'No active proposals for this milestone.', 'empty'))
  for (const item of drafts) {
    const row = element('article', null, 'delivery-proposal')
    row.append(element('h3', item.title || item.id))
    if (item.why) row.append(element('p', item.why))
    const scope = Array.isArray(item.scope) ? item.scope.join('\n') : item.scope
    if (scope) row.append(element('p', scope, 'delivery-note'))
    const deltas = element('ul', null, 'delivery-delta')
    for (const requirement of item.requirements) {
      const change = element('li')
      change.append(deliveryDelta(requirement))
      deltas.append(change)
    }
    if (item.requirements.length) row.append(deltas)
    else row.append(element('p', 'No requirement edits recorded for this proposal.', 'delivery-note'))
    section.append(row)
  }
  return section
}

function deliveryEvidence() {
  const scenarioCount = report.coverage.reduce((total, item) => total + item.scenarios.length, 0)
  const { section } = panel('Acceptance scenarios', scenarioCount, 'Runs are matched to the current revision and working files.')
  section.id = 'acceptance-scenarios'
  if (!scenarioCount) section.append(element('p', 'No scenarios recorded in this scope.', 'empty'))
  const list = element('ul', null, 'entity-list')
  for (const { requirement, scenarios } of report.coverage) {
    for (const scenario of scenarios) {
      const row = element('li')
      const node = nodes.get('scenario:' + scenario.id)
      if (node) row.append(entityButton(node, requirement.title))
      if (scenario.tests.length) {
        const links = element('div', null, 'delivery-test-links')
        for (const key of scenario.tests) {
          const test = nodes.get(key)
          if (test) {
            const link = entityLink(key)
            link.append(' ', status(test))
            links.append(link)
          }
        }
        row.append(links)
      } else row.append(element('p', 'No linked verification test.', 'delivery-no-test'))
      list.append(row)
    }
  }
  section.append(list)
  return section
}

function overview() {
  const entries = report.delivery?.milestones || report.milestones
  if (!report.milestone && entries.length > 1) {
    const grid = element('div', null, 'delivery-grid')
    for (const entry of entries) {
      const card = element('article', null, 'panel delivery-milestone')
      card.append(element('p', 'Milestone ' + entry.id, 'delivery-kicker'), element('h2', entry.title))
      if (entry.goal && entry.goal !== entry.title) card.append(element('p', entry.goal, 'delivery-goal-text'))
      card.append(deliveryDecision('Goal confirmation', entry.approved, 'Awaiting confirmation.'),
        deliveryDecision('Delivery acceptance', entry.accepted, 'Awaiting acceptance.'))
      const url = new URL(window.location.href)
      url.searchParams.set('milestone', entry.id)
      const scopeLink = element('a', 'View milestone', 'delivery-scope-link')
      scopeLink.href = url.href
      scopeLink.setAttribute('aria-label', 'View milestone ' + entry.id)
      card.append(scopeLink)
      grid.append(card)
    }
    view.append(grid)
    return
  }
  const entry = entries.find(item => item.id === report.milestone) || entries[0]
  if (entry) view.append(deliveryGoal(entry))
  else {
    const { section } = panel('Project goal')
    section.append(element('p', 'Add a milestone and its intended outcome in trace.config.yaml.', 'empty'))
    view.append(section)
  }
  const tasks = ofKind('task')
  const hasImplementation = task => task.state === 'implemented' || task.state === 'verified'
  const finished = tasks.filter(hasImplementation)
  const remaining = tasks.filter(task => !hasImplementation(task))
  const work = element('div', null, 'delivery-grid')
  work.append(deliveryTasks('Completed work', finished, 'No work with a linked implementation yet.'),
    deliveryTasks('Work remaining', remaining, 'No open tasks in this scope.'))
  const details = element('div', null, 'delivery-grid')
  const proposals = element('div', null, 'delivery-stack')
  if (entry?.difference) proposals.append(deliveryDifference(entry))
  proposals.append(deliveryChanges(entry?.changes || []))
  details.append(proposals, deliveryEvidence())
  view.append(work, details)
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
  const delivery = report.delivery?.diagnostics || []
  const count = report.issues.length + delivery.length
  if (!count) return
  const disclosure = element('details')
  disclosure.append(element('summary', countLabel(count, 'trace diagnostic') + ' in the project'))
  const list = element('ul')
  for (const message of delivery) list.append(element('li', message))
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
  $('#metrics').hidden = tab === 'overview'
  const renderTab = { overview, architecture, tasks, coverage, agents }
  renderTab[tab]()
  showInspector()
}

function populateScopes(data) {
  const current = data.milestone || ''
  const group = element('optgroup')
  group.label = 'Milestones'
  for (const entry of data.milestones) {
    const option = new Option(entry.id + ' · ' + entry.title, entry.id)
    option.title = entry.title
    group.append(option)
  }
  milestone.replaceChildren(new Option('Entire project', ''), group)
  milestone.value = current
}

function loadScopeFromUrl() {
  const scope = new URL(window.location.href).searchParams.get('milestone') || ''
  if (!loading && report?.milestone === (scope || null)) return
  milestone.value = scope
  if (milestone.value !== scope) {
    milestone.append(new Option(scope, scope))
    milestone.value = scope
  }
  return load()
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
    if (scopeChanged || !nodes.has(selection)) {
      selection = defaultSelection()
      trail = []
      inspectorTrigger = undefined
    } else trail = trail.filter(key => nodes.has(key))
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
    inspectorTrigger = undefined
    renderView()
    detail.scrollTop = 0
  })
})
$('#refresh').addEventListener('click', () => load())
milestone.addEventListener('change', () => {
  const url = new URL(window.location.href)
  if (milestone.value) url.searchParams.set('milestone', milestone.value)
  else url.searchParams.delete('milestone')
  url.hash = ''
  if (url.href !== window.location.href) window.history.pushState(null, '', url)
  return load()
})
window.addEventListener('popstate', loadScopeFromUrl)
loadScopeFromUrl()
setInterval(() => { if (!document.hidden) load(true) }, 5000)
