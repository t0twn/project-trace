function offerAvailableBook(state) {
  if (!state.onLoan && state.heldFor === null && state.waiting.length > 0) {
    state.heldFor = state.waiting.shift()
  }
}

export function reserve(state, reader) {
  if (reader === state.heldFor || state.waiting.includes(reader)) {
    throw new Error('Reader already has a reservation')
  }
  state.waiting.push(reader)
  offerAvailableBook(state)
  return state.heldFor === null ? state.waiting : [state.heldFor, ...state.waiting]
}

export function returnBook(state) {
  if (!state.onLoan) throw new Error('Book is already on the shelf')
  state.onLoan = false
  offerAvailableBook(state)
  return state.heldFor
}

export function cancel(state, reader) {
  if (state.heldFor === reader) {
    state.heldFor = state.waiting.shift() ?? null
  } else {
    const position = state.waiting.indexOf(reader)
    if (position < 0) throw new Error('Reader has no reservation')
    state.waiting.splice(position, 1)
  }
  return state.heldFor
}

export function pickup(state, reader) {
  if (reader !== state.heldFor) throw new Error('Only the eligible reader may pick up the book')
  state.heldFor = null
  state.onLoan = true
  return reader
}
