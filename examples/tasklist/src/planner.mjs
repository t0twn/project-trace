export function readyTasks(tasks) {
  const completed = new Set(tasks.filter(task => task.done).map(task => task.id))
  return tasks.filter(task => !task.done && task.after.every(id => completed.has(id)))
}
