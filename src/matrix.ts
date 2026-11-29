import { key } from './graph.ts'
import type { Key } from './graph.ts'
import type { Report } from './report.ts'

export function matrix(report: Report) {
  const labels = (items: Key[]) => [...new Set(items)].map(value => value.slice(value.indexOf(':') + 1)).sort()
  const forward = (from: Key, type: string) => report.edges.filter(edge => edge.from === from && edge.type === type).map(edge => edge.to)
  const reverse = (to: Key, type: string) => report.edges.filter(edge => edge.to === to && edge.type === type).map(edge => edge.from)
  return report.coverage.flatMap(({ requirement, state, scenarios }) => {
    const capabilities = reverse(requirement.key, 'satisfies')
    const related = report.nodes.find(node => node.key === requirement.key)?.tasks ?? []
    return (scenarios.length ? scenarios : [{ id: '', state, tests: [] }]).map(scenario => {
      const subject = report.nodes.find(node => node.key === key('scenario', scenario.id))
      const tasks = [...new Set([...(subject?.tasks ?? related),
        ...reverse(requirement.key, 'implements').filter(value => value.startsWith('task:'))])]
      const implementations = tasks.flatMap(task => forward(task, 'implements'))
      const changes = [...new Set([...tasks, ...capabilities].flatMap(node => forward(node, 'part_of')))]
      return {
        milestone: report.milestone ?? '',
        requirement: requirement.id,
        scenario: scenario.id,
        state: scenario.state,
        capabilities: labels(capabilities),
        components: labels([...capabilities.flatMap(capability => forward(capability, 'provided_by')),
          ...implementations.filter(value => value.startsWith('component:'))]),
        relations: labels([...capabilities.flatMap(capability => forward(capability, 'uses')),
          ...implementations.filter(value => value.startsWith('relation:'))]),
        changes: labels(changes),
        tasks: labels(tasks),
        commits: labels(tasks.flatMap(task => reverse(task, 'implements').filter(value => value.startsWith('commit:')))),
        tests: labels(scenario.tests),
      }
    })
  })
}

export function matrixCsv(rows: ReturnType<typeof matrix>) {
  const columns = ['milestone', 'requirement', 'scenario', 'state', 'capabilities', 'components',
    'relations', 'changes', 'tasks', 'commits', 'tests'] as const
  const csv = (value: string | string[]) => '"' + (Array.isArray(value) ? value.join(' ') : value).replaceAll('"', '""') + '"'
  return [columns.join(','), ...rows.map(row => columns.map(column => csv(row[column])).join(','))].join('\n') + '\n'
}
