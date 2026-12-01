// LikeC4 supplies the coordinates, edge routes and model references for this projection.
function renderArchitectureDiagram({ report, layout, progress, selection, onSelect }) {
  const html = (tag, className, value) => {
    const item = document.createElement(tag)
    if (className) item.className = className
    if (value) item.textContent = value
    return item
  }
  const svg = (tag, attrs = {}) => {
    const item = document.createElementNS('http://www.w3.org/2000/svg', tag)
    for (const [name, value] of Object.entries(attrs)) item.setAttribute(name, String(value))
    return item
  }
  const frame = html('div', 'ad-frame')
  if (!layout?.nodes?.length) {
    frame.classList.add('ad-empty')
    frame.append(html('p', '', report.architectureError || 'No architecture elements in this scope.'))
    return frame
  }

  const clamp = (value, min, max) => Math.max(min, Math.min(value, max))
  const stateTitle = state => state === 'in-progress' ? 'In progress' : state[0].toUpperCase() + state.slice(1)
  const nodes = new Map(report.nodes.map(node => [node.key, node]))
  const components = new Map(report.nodes.filter(node => node.kind === 'component').map(node => [node.architectureName, node]))
  const positions = new Map(layout.nodes.map(node => [node.id, node]))
  const iconPaths = {
    component: 'M12 2.8 20.2 7.4v9.1L12 21.2l-8.2-4.7V7.4L12 2.8Zm-7.8 4.8L12 12.2l7.8-4.6M12 12.2v8.5',
    group: 'M3.5 7V5.5A1.5 1.5 0 0 1 5 4h5l2 2h7A1.5 1.5 0 0 1 20.5 7.5V9M3.5 9h17v9.5A1.5 1.5 0 0 1 19 20H5a1.5 1.5 0 0 1-1.5-1.5V9Z',
    storage: 'M4.5 6c0-4.5 15-4.5 15 0s-15 4.5-15 0Zm0 0v12c0 4.5 15 4.5 15 0V6M4.5 12c0 4.5 15 4.5 15 0',
    plus: 'M5 12h14m-7-7v14',
    minus: 'M5 12h14',
    fit: 'M8.5 4H4v4.5m11-4.5h5v4.5m0 7V20h-5m-6.5 0H4v-4.5',
  }
  function icon(name) {
    const image = svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': true, class: 'ad-icon' })
    image.append(svg('path', { d: iconPaths[name] }))
    return image
  }
  const viewport = html('div', 'ad-viewport')
  const gap = 36
  const { x, y, width, height } = layout.bounds
  const sceneWidth = width + gap * 2
  const sceneHeight = height + gap * 2
  const scene = svg('svg', {
    class: 'ad-scene', role: 'group', 'aria-label': 'Interactive architecture diagram',
    viewBox: [x - gap, y - gap, sceneWidth, sceneHeight].join(' '),
    width: sceneWidth, height: sceneHeight,
  })
  viewport.append(scene)
  frame.append(viewport)
  const groups = svg('g')
  const lines = svg('g')
  const boxes = svg('g')
  const labels = svg('g')
  scene.append(groups, lines, boxes, labels)
  const selectables = []
  let chooser
  let chooserTrigger

  function closeChooser(restoreFocus = false) {
    chooser?.remove()
    chooser = undefined
    if (restoreFocus) chooserTrigger?.focus()
    chooserTrigger = undefined
  }
  function select(key) {
    closeChooser()
    frame.updateSelection(key)
    onSelect(key)
  }
  function choose(relations, trigger) {
    if (relations.length === 1) return select(relations[0].key)
    closeChooser()
    chooserTrigger = trigger
    chooser = html('div', 'ad-chooser')
    chooser.setAttribute('role', 'group')
    chooser.setAttribute('aria-label', 'Choose an interaction')
    const heading = html('div', 'ad-chooser-heading')
    heading.append(html('strong', '', 'Choose an interaction'))
    const close = html('button', 'ad-dismiss', '×')
    close.type = 'button'
    close.setAttribute('aria-label', 'Close interaction list')
    close.addEventListener('click', () => closeChooser(true))
    heading.append(close)
    chooser.append(heading)
    for (const relation of relations) {
      const button = html('button', 'ad-choice', relation.title)
      button.type = 'button'
      button.append(html('small', '', relation.id))
      button.addEventListener('click', () => {
        trigger.focus()
        select(relation.key)
      })
      chooser.append(button)
    }
    chooser.addEventListener('keydown', event => {
      if (event.key === 'Escape') closeChooser(true)
    })
    frame.append(chooser)
    chooser.querySelector('.ad-choice').focus()
  }

  for (const position of [...layout.nodes].sort((a, b) => a.level - b.level)) {
    const node = components.get(position.modelRef)
    const isGroup = Boolean(position.children?.length)
    const layer = isGroup ? groups : boxes
    if (isGroup) {
      layer.append(svg('rect', {
        x: position.x, y: position.y, width: position.width, height: position.height,
        rx: 14, class: 'ad-group-boundary',
      }))
    }
    const box = svg('foreignObject', {
      x: position.x, y: position.y,
      width: position.width, height: isGroup ? Math.min(74, position.height) : position.height,
    })
    const button = html(node ? 'button' : 'div', isGroup ? 'ad-group' : 'ad-node')
    const title = node?.title || position.title || position.id
    if (node) {
      button.type = 'button'
      button.dataset.key = node.key
      if (progress && node.state) button.dataset.state = node.state
      button.title = title + ' · ' + node.id
      button.addEventListener('click', () => select(node.key))
      selectables.push({ control: button, keys: [node.key] })
    }
    const kind = isGroup ? 'group' : ['storage', 'cylinder'].includes(position.shape) ? 'storage' : 'component'
    const meta = html('span', 'ad-node-meta')
    meta.append(icon(kind), html('span', '', node?.id || position.kind || position.id))
    button.append(meta, html('strong', 'ad-node-title', title))
    if (!isGroup && node) {
      const foot = html('span', 'ad-node-foot')
      if (progress && node.state) {
        foot.append(html('i', 'ad-dot'), document.createTextNode(stateTitle(node.state)))
      } else if (Array.isArray(node.milestones)) {
        foot.textContent = node.milestones.length ? node.milestones.join(' · ') : 'No milestone'
      } else {
        foot.textContent = position.kind
      }
      button.append(foot)
    }
    box.append(button)
    layer.append(box)
  }

  for (const edge of layout.edges) {
    const points = edge.points
    if (points.length < 2) continue
    const source = positions.get(edge.source)
    const target = positions.get(edge.target)
    const endpointNames = (source?.title || edge.source) + ' → ' + (target?.title || edge.target)
    const relations = (edge.traceRelations || []).map(key => nodes.get(key)).filter(Boolean)
    const keys = relations.map(node => node.key)
    const title = relations.length > 1 ? relations.length + ' interactions' : relations[0]?.title || edge.label || endpointNames
    const commonState = relations[0]?.state
    const hasState = progress && commonState && relations.every(node => node.state === commonState)
    const description = title + ' · ' + endpointNames + (hasState ? ' · ' + stateTitle(commonState) : '')
    const line = svg('g', { class: 'ad-edge' })
    if (hasState) line.dataset.state = commonState
    const [start, ...rest] = points
    let pathData = 'M' + start.join(' ')
    for (let i = 0; i < rest.length;) {
      if (i + 2 < rest.length) {
        pathData += ' C' + rest.slice(i, i + 3).map(p => p.join(' ')).join(' ')
        i += 3
      } else pathData += ' L' + rest[i++].join(' ')
    }
    const path = svg('path', { class: 'ad-line', d: pathData })
    if (edge.line === 'dashed' || (hasState && commonState === 'planned')) path.classList.add('ad-dashed')
    if (edge.line === 'dotted') path.classList.add('ad-dotted')
    const hit = svg('path', { class: 'ad-hit', d: pathData })
    line.append(path, hit)
    function arrow(tip, previous) {
      const angle = Math.atan2(tip[1] - previous[1], tip[0] - previous[0]) * 180 / Math.PI
      line.append(svg('path', {
        class: 'ad-arrow', transform: 'translate(' + tip.join(' ') + ') rotate(' + angle + ')',
        d: 'M5 0 -8 -6 -5 0 -8 6 Z',
      }))
    }
    if (edge.head !== 'none') arrow(points.at(-1), points.at(-2))
    if (edge.tail && edge.tail !== 'none') arrow(start, rest[0])
    const tooltip = svg('title')
    tooltip.textContent = description
    line.append(tooltip)
    lines.append(line)

    const bbox = edge.labelBBox
    const middle = points[Math.floor(points.length / 2)]
    const cx = bbox ? bbox.x + bbox.width / 2 : middle[0]
    const cy = bbox ? bbox.y + bbox.height / 2 : middle[1]
    // Keep larger, wrapped text within its native label lane.
    const labelWidth = clamp(bbox?.width || 190, 64, 280)
    const labelBox = svg('foreignObject', {
      x: cx - labelWidth / 2, y: cy - 34, width: labelWidth, height: 68, class: 'ad-label-box',
    })
    const labelWrap = html('div', 'ad-label-wrap')
    const label = html(keys.length ? 'button' : 'span', 'ad-label')
    if (keys.length) {
      label.type = 'button'
      label.setAttribute('aria-label', description)
      if (keys.length === 1) label.dataset.key = keys[0]
      label.addEventListener('click', () => choose(relations, label))
      line.classList.add('ad-interactive')
      line.addEventListener('click', () => choose(relations, label))
      const endpointKeys = [source, target].map(position => components.get(position?.modelRef)?.key).filter(Boolean)
      selectables.push({ control: label, line, keys, endpointKeys })
    }
    label.title = description
    if (hasState) label.dataset.state = commonState
    label.append(html('span', '', title))
    labelWrap.append(label)
    labelBox.append(labelWrap)
    labels.append(labelBox)
  }

  frame.updateSelection = key => {
    const connected = new Set(selectables.filter(item => item.endpointKeys && item.keys.includes(key))
      .flatMap(item => item.endpointKeys))
    for (const { control, line, keys, endpointKeys } of selectables) {
      const selected = keys.includes(key)
      control.setAttribute('aria-pressed', String(selected))
      if (!line) control.classList.toggle('ad-endpoint', connected.has(keys[0]))
      line?.classList.toggle('ad-selected', selected)
      line?.classList.toggle('ad-adjacent', Boolean(key && endpointKeys?.includes(key)))
    }
  }
  frame.updateSelection(selection)
  const controls = html('div', 'ad-controls')
  controls.setAttribute('role', 'group')
  controls.setAttribute('aria-label', 'Diagram zoom')
  const level = html('output', 'ad-zoom')
  level.setAttribute('aria-label', 'Zoom level')
  const zoomButton = (name, title, action) => {
    const button = html('button', 'ad-control')
    button.type = 'button'
    button.title = title
    button.setAttribute('aria-label', title)
    button.append(icon(name))
    button.addEventListener('click', action)
    return button
  }
  const baseScale = 0.62
  let mode = 'auto'
  let zoom = baseScale
  const zoomIn = zoomButton('plus', 'Zoom in', () => setZoom(zoom * 1.25))
  const zoomOut = zoomButton('minus', 'Zoom out', () => setZoom(zoom / 1.25))
  const fit = zoomButton('fit', 'Fit diagram', () => { mode = 'fit'; sizeScene() })
  controls.append(zoomOut, level, zoomIn, fit)
  frame.append(controls)
  function setZoom(value) {
    mode = 'manual'
    zoom = clamp(value, 0.12, 1.8)
    sizeScene()
  }
  function sizeScene() {
    if (!viewport.clientWidth) return
    const toWidth = viewport.clientWidth / sceneWidth
    const toHeight = parseFloat(getComputedStyle(viewport).maxHeight) / sceneHeight
    if (mode === 'auto') zoom = clamp(Math.min(toWidth, toHeight), 0.52, baseScale)
    if (mode === 'fit') zoom = Math.min(toWidth, toHeight, 1.8)
    scene.setAttribute('width', String(Math.floor(sceneWidth * zoom)))
    scene.setAttribute('height', String(Math.ceil(sceneHeight * zoom)))
    level.textContent = Math.round(zoom / baseScale * 100) + '%'
    zoomIn.disabled = zoom >= 1.8
    zoomOut.disabled = zoom <= 0.12
  }
  // An element listener stays local to this diagram when polling replaces the view.
  const resize = new ResizeObserver(sizeScene)
  resize.observe(viewport)
  frame.dispose = () => resize.disconnect()
  return frame
}
