// The inspector follows the same directed links and computed progress as the CLI.
function renderTraceInspector({ detail, report, selection, onSelect, onBack, canGoBack, onClose }) {
  const nodes = new Map((report?.nodes ?? []).map(node => [node.key, node]))
  const node = nodes.get(selection)
  function el(tag, className, text) {
    const item = document.createElement(tag)
    if (className) item.className = className
    if (text != null) item.textContent = text
    return item
  }
  const symbols = {
    inspector: ['M4 5h16v14H4z', 'M14 5v14'],
    back: ['m13 6-6 6 6 6', 'M7 12h13'],
    next: ['m9 7 5 5-5 5'],
    close: ['m6 6 12 12M18 6 6 18'],
    file: ['M6 3h8l4 4v14H6z', 'M14 3v5h4', 'M9 12h6m-6 4h5'],
  }
  function icon(name) {
    const ns = 'http://www.w3.org/2000/svg'
    const svg = document.createElementNS(ns, 'svg')
    svg.setAttribute('viewBox', '0 0 24 24')
    svg.setAttribute('aria-hidden', 'true')
    for (const d of symbols[name]) {
      const path = document.createElementNS(ns, 'path')
      path.setAttribute('d', d)
      svg.append(path)
    }
    return svg
  }
  const expanded = new Set(detail.dataset.selection === selection
    ? [...detail.querySelectorAll('details[open]')].map(item => item.dataset.section) : [])
  detail.dataset.selection = selection ?? ''
  const panel = el('div', 'ti-panel')
  detail.replaceChildren(panel)
  const bar = el('div', 'ti-bar')
  const label = el('div', 'ti-panel-label')
  label.append(icon('inspector'), el('span', '', 'Trace inspector'))
  bar.append(label)
  const actions = el('div', 'ti-actions')
  if (canGoBack && onBack) {
    const back = el('button', 'ti-back')
    back.type = 'button'
    back.append(icon('back'), el('span', '', 'Back'))
    back.addEventListener('click', onBack)
    actions.append(back)
  }
  if (onClose) {
    const close = el('button', 'ti-back')
    close.type = 'button'
    close.title = 'Close inspector'
    close.setAttribute('aria-label', close.title)
    close.append(icon('close'))
    close.addEventListener('click', onClose)
    actions.append(close)
  }
  bar.append(actions)
  panel.append(bar)
  if (!node) {
    panel.append(el('p', 'ti-empty', 'Select a component, interaction or trace item to inspect its evidence.'))
    return
  }

  const incoming = new Map()
  const outgoing = new Map()
  for (const edge of report.edges ?? []) {
    if (!nodes.has(edge.from) || !nodes.has(edge.to)) continue
    if (!outgoing.has(edge.from)) outgoing.set(edge.from, [])
    if (!incoming.has(edge.to)) incoming.set(edge.to, [])
    outgoing.get(edge.from).push(edge)
    incoming.get(edge.to).push(edge)
  }
  const unique = keys => [...new Set(keys)].filter(key => nodes.has(key))
  function across(keys, direction, types, kind) {
    const index = direction === 'in' ? incoming : outgoing
    const matches = keys.flatMap(key => (index.get(key) ?? []).filter(edge => types.includes(edge.type))
      .map(edge => direction === 'in' ? edge.from : edge.to))
    return unique(matches).filter(key => !kind || nodes.get(key).kind === kind)
  }
  const root = [node.key]
  const own = kind => node.kind === kind ? root : []
  let relatedTasks = []
  if (node.kind === 'test') {
    relatedTasks = report.nodes.filter(item => item.kind === 'task' && item.tests?.includes(node.key)).map(item => item.key)
  } else if (node.kind === 'commit') {
    relatedTasks = across(root, 'out', ['implements'], 'task')
  } else if (node.kind === 'file') {
    relatedTasks = across(root, 'in', ['touches', 'planned_in'], 'task')
  }
  const tasks = unique([...(node.tasks ?? []), ...own('task'), ...relatedTasks])
  const tests = unique([...(node.tests ?? []), ...own('test')])
  const capabilities = unique([...own('capability'), ...across(root, 'in', ['provided_by', 'uses'], 'capability')])
  const scenarios = unique([...own('scenario'), ...across(tasks, 'out', ['expects'], 'scenario')])
  const requirements = unique([...across(tasks, 'out', ['implements'], 'requirement'),
    ...across(capabilities, 'out', ['satisfies'], 'requirement'), ...across(scenarios, 'out', ['scenario_of'], 'requirement')])
  const commits = across(tasks, 'in', ['implements'], 'commit')
  const plannedFiles = across(tasks, 'out', ['touches'], 'file')
  const changedFiles = across(node.kind === 'commit' ? root : commits, 'out', ['touches'], 'file')
  const testFiles = across(tests, 'out', ['defined_in'], 'file')
  const decisions = across([...tasks, ...capabilities], 'out', ['guided_by'], 'decision')
  const changes = unique([...own('change'), ...across(unique([node.key, ...tasks, ...tests, ...capabilities]), 'out', ['part_of', 'belongs_to'], 'change')])
  const architectureItem = node.kind === 'component' || node.kind === 'relation'
  const milestones = architectureItem && Array.isArray(node.milestones) ? node.milestones
    : across(changes, 'out', ['targets'], 'milestone').map(key => nodes.get(key).id)
  const display = value => value ? value.charAt(0).toUpperCase() + value.slice(1).replaceAll('-', ' ') : ''
  const kindName = kind => ({ relation: 'Interaction', decision: 'Decision', domain: 'Domain term', commit: 'Git commit' }[kind] || display(kind))
  function chip(value) {
    const item = el('span', 'ti-chip', display(value))
    item.dataset.status = value
    return item
  }
  function disclosure(id, title) {
    const fold = el('details', 'ti-disclosure')
    fold.dataset.section = id
    fold.open = expanded.has(id)
    fold.append(el('summary', '', title))
    return fold
  }
  function safeCI(url) {
    try {
      const target = new URL(url)
      if (target.protocol === 'https:' && !target.username && !target.password) return target.href
    } catch { /* The CI run identity can still be displayed. */ }
  }
  function runTime(value) {
    const time = el('time', '', value.replace('T', ' ').replace(/(?:\.\d+)?Z$/, ' UTC'))
    time.dateTime = value
    return time
  }
  function runOutput(run) {
    const output = el('details', 'ti-output')
    output.append(el('summary', '', 'Recent test output'), el('pre', '', run.output_tail))
    return output
  }
  const heading = el('div', 'ti-heading')
  const title = el('h2', 'ti-title', node.title)
  title.tabIndex = -1
  const meta = el('div', 'ti-meta')
  if (node.kind !== 'file') meta.append(el('code', 'ti-id', node.kind === 'commit' ? node.id.slice(0, 12) : node.id))
  if (node.verification || node.state) meta.append(chip(node.verification || node.state))
  heading.append(el('div', 'ti-type', kindName(node.kind)), title, meta)
  if (node.kind === 'relation') {
    const endpoints = ['source', 'target'].map(type => across(root, 'out', [type], 'component')[0])
    if (endpoints.every(Boolean)) {
      const route = el('div', 'ti-endpoints')
      for (const key of endpoints) {
        const button = el('button', '', nodes.get(key).title)
        button.type = 'button'
        button.addEventListener('click', () => onSelect(key))
        if (route.firstChild) route.append(el('span', '', '→'))
        route.append(button)
      }
      heading.append(route)
    }
  }
  if (milestones.length || architectureItem || report.milestone) {
    const scope = el('p', 'ti-scope')
    if (milestones.length) scope.append(el('span', '', 'Linked milestones'), el('strong', '', milestones.join(' · ')))
    else if (architectureItem) scope.textContent = 'No milestone assigned'
    else scope.append(el('span', '', 'Viewing milestone'), el('strong', '', report.milestone))
    heading.append(scope)
  }
  if (architectureItem && (tasks.length || tests.length)) {
    const implemented = tasks.filter(key => ['implemented', 'verified'].includes(nodes.get(key).state)).length
    const passed = tests.filter(key => nodes.get(key).verification === 'passed').length
    const counts = []
    if (tasks.length) counts.push(implemented + '/' + tasks.length + (tasks.length === 1 ? ' linked task' : ' linked tasks') + ' implemented')
    if (tests.length) counts.push(passed + '/' + tests.length + (tests.length === 1 ? ' test' : ' tests') + ' passing on this checkout')
    heading.append(el('p', 'ti-evidence-summary', counts.join(' · ')))
  }
  panel.append(heading)

  function traceRow(key, caption) {
    const target = nodes.get(key)
    const button = el('button', 'ti-row')
    button.type = 'button'
    button.dataset.key = key
    const body = el('span', 'ti-row-text')
    const value = target.kind === 'commit' ? target.id.slice(0, 9) : target.id
    const sub = el('span', 'ti-row-meta')
    if (caption) sub.append(el('span', '', caption))
    if (target.kind !== 'file' && value !== target.title) sub.append(el('code', '', value))
    if (target.verification || target.state) sub.append(chip(target.verification || target.state))
    body.append(el('span', 'ti-row-title', target.title), sub)
    button.append(body, icon('next'))
    button.addEventListener('click', () => onSelect(key))
    return button
  }
  function group(label, keys, preview = 0) {
    keys = unique(keys).filter(key => key !== node.key)
    if (!keys.length) return
    const count = el('span', 'ti-count', keys.length)
    if (preview) {
      const section = el('div', 'ti-section')
      const h = el('h3', 'ti-subhead', label)
      h.append(count)
      section.append(h)
      for (const key of keys.slice(0, preview)) section.append(traceRow(key))
      if (keys.length > preview) {
        const more = disclosure(label, 'Show ' + (keys.length - preview) + ' more')
        for (const key of keys.slice(preview)) more.append(traceRow(key))
        section.append(more)
      }
      panel.append(section)
    } else {
      const section = disclosure(label, label)
      section.firstChild.append(count)
      for (const key of keys) section.append(traceRow(key))
      panel.append(section)
    }
  }
  if (node.description) {
    const text = el('p', 'ti-description', node.description)
    if (node.description.length > 230) {
      const section = disclosure('description', 'Read description')
      section.append(text)
      panel.append(section)
    } else panel.append(text)
  }
  if (node.kind === 'test') {
    const section = el('div', 'ti-section')
    section.append(el('h3', 'ti-subhead', 'Verification run'))
    const run = node.evidence
    if (run) {
      const lines = el('dl', 'ti-fields')
      const fields = [['Run result', display(run.result)], ['Revision', run.commit?.slice(0, 12) ?? 'Uncommitted'],
        ['Finished', runTime(run.finished_at)], ['Duration', run.duration_ms + ' ms']]
      for (const [label, value] of fields) {
        const field = el('dd')
        field.append(value)
        lines.append(el('dt', '', label), field)
      }
      section.append(lines)
      if (node.verification === 'stale') section.append(el('p', 'ti-note', 'This run belongs to an earlier revision or working tree.'))
      if (run.reason) section.append(el('p', 'ti-note', run.reason))
      if (run.output_tail) section.append(runOutput(run))
      if (run.ci) {
        const href = safeCI(run.ci.url)
        const provenance = el(href ? 'a' : 'p', 'ti-run', [run.ci.provider, run.ci.run, run.ci.attempt && 'attempt ' + run.ci.attempt].filter(Boolean).join(' · '))
        if (href) {
          provenance.href = href
          provenance.target = '_blank'
          provenance.rel = 'noopener noreferrer'
        }
        section.append(provenance)
      }
    } else section.append(el('p', 'ti-note', 'No verification run recorded.'))
    panel.append(section)
    const history = report.evidenceHistory?.[node.key] || []
    if (history.length > 1) {
      const timeline = el('div', 'ti-section')
      timeline.append(el('h3', 'ti-subhead', 'Recent test runs'))
      const runs = el('ol', 'ti-history')
      for (const entry of history) {
        const item = el('li')
        const line = el('div', 'ti-meta')
        const revision = el('code', '', entry.commit?.slice(0, 12) ?? 'Uncommitted')
        revision.title = entry.commit || 'No committed revision'
        line.append(chip(entry.result), revision, runTime(entry.finished_at))
        item.append(line)
        const context = entry.current ? 'Current checkout'
          : entry.commit === report.snapshot.commit ? 'Same revision, different files' : 'Different revision'
        item.append(el('p', 'ti-note', context))
        if (entry.reason) item.append(el('p', 'ti-note', entry.reason))
        if (entry.output_tail && entry.started_at !== node.evidence?.started_at) item.append(runOutput(entry))
        runs.append(item)
      }
      timeline.append(runs)
      panel.append(timeline)
    }
  } else if (['component', 'relation', 'task', 'scenario', 'requirement', 'capability'].includes(node.kind)) {
    if (tests.length) {
      const priority = ['failed', 'invalid', 'stale', 'missing', 'passed']
      const rank = key => priority.indexOf(nodes.get(key).verification)
      group('Test evidence', tests.sort((a, b) => rank(a) - rank(b)), 2)
    } else {
      const section = el('div', 'ti-section')
      section.append(el('h3', 'ti-subhead', 'Test evidence'), el('p', 'ti-note', 'No tests linked to verify this item.'))
      panel.append(section)
    }
  }
  group('Blocking dependencies', node.blockers ?? [], 2)
  group('Linked tasks', tasks, 1)
  group('Requirements', requirements)
  group('Task commits', commits)
  group('Interactions', across(root, 'in', ['source', 'target'], 'relation'))
  group('Planned implementation files', plannedFiles)
  group('Files changed in linked commits', changedFiles)
  group('Declared test files', testFiles)
  group('Decisions', decisions)
  const taskIds = new Set(tasks.map(key => nodes.get(key).id))
  const sessions = (report.sessions ?? []).filter(session => taskIds.has(session.task))
  const active = tasks.flatMap(key => (nodes.get(key).agents ?? []).map(agent => agent.agent + ' · ' + agent.task))
  if (sessions.length || active.length) {
    const section = disclosure('activity', 'Agent activity')
    for (const entry of new Set(active)) section.append(el('p', 'ti-note', entry))
    for (const session of sessions) {
      const line = el('div', 'ti-agent')
      line.append(el('strong', '', session.client + ' · ' + session.state),
        el('span', '', session.task + ' · ' + session.lastSeen), el('code', '', session.session))
      section.append(line)
    }
    panel.append(section)
  }

  const neighborLabels = new Map()
  function remember(key, description) {
    if (!neighborLabels.has(key)) neighborLabels.set(key, [])
    neighborLabels.get(key).push(description)
  }
  for (const edge of outgoing.get(node.key) ?? []) remember(edge.to, '→ ' + edge.type.replaceAll('_', ' '))
  for (const edge of incoming.get(node.key) ?? []) remember(edge.from, '← ' + edge.type.replaceAll('_', ' '))
  if (neighborLabels.size) {
    const section = disclosure('neighbors', 'All direct links')
    section.firstChild.append(el('span', 'ti-count', neighborLabels.size))
    for (const [key, labels] of neighborLabels) section.append(traceRow(key, kindName(nodes.get(key).kind) + ' · ' + labels.join(' · ')))
    panel.append(section)
  }
  if (node.source) {
    const source = el('div', 'ti-source')
    const text = el('div')
    text.append(el('span', '', 'Defined in'), el('code', '', node.source.path + (node.source.line ? ':' + node.source.line : '')))
    source.append(icon('file'), text)
    panel.append(source)
  }
}
