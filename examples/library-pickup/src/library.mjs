#!/usr/bin/env node
import { cancel, pickup, reserve, returnBook } from './pickup.mjs'
import { load, update } from './storage.mjs'

function main(args) {
  let file = 'library.json'
  if (args[0] === '--file') {
    file = args[1]
    if (!file) throw new Error('--file requires a path')
    args = args.slice(2)
  }
  const [command, ...values] = args
  if (command === 'eligible' && !values.length) return load(file).heldFor
  if (command === 'return' && !values.length) return update(file, returnBook)

  const operations = { reserve, cancel, pickup }
  if (Object.hasOwn(operations, command) && values.length === 1 && values[0].trim()) {
    return update(file, state => operations[command](state, values[0].trim()))
  }
  throw new Error('Usage: library [--file path] reserve <reader> | return | eligible | cancel <reader> | pickup <reader>')
}

try {
  console.log(JSON.stringify(main(process.argv.slice(2))))
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
