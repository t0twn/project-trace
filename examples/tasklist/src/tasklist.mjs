#!/usr/bin/env node
import { load, save } from './storage.mjs'
import { readyTasks } from './planner.mjs'

function main(args) {
  let file = 'tasks.json'
  if (args[0] === '--file') {
    file = args[1]
    if (!file) throw new Error('--file requires a path')
    args = args.slice(2)
  }
  const [command, ...values] = args
  const tasks = load(file)
  if (command === 'list' && !values.length) return tasks
  if (command === 'ready' && !values.length) return readyTasks(tasks)
  if (command === 'done' && values.length === 1) {
    const task = tasks.find(task => String(task.id) === values[0])
    if (!task) throw new Error('Unknown task ' + values[0])
    task.done = true
    save(file, tasks)
    return task
  }
  if (command === 'add' && values[0]?.trim() &&
      (values.length === 1 || (values.length === 3 && values[1] === '--after'))) {
    const after = values.length === 3 ? [...new Set(values[2].split(',').map(Number))] : []
    if (after.some(id => !tasks.some(task => task.id === id))) {
      throw new Error('Dependencies must name existing task IDs')
    }
    const next = Math.max(0, ...tasks.map(task => task.id)) + 1
    const task = { id: next, title: values[0].trim(), done: false, after }
    save(file, [...tasks, task])
    return task
  }
  throw new Error('Usage: tasklist [--file path] add <title> [--after id,id] | list | done <id> | ready')
}

try {
  console.log(JSON.stringify(main(process.argv.slice(2))))
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
