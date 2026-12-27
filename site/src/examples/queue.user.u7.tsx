import type { Ticket } from './queue'

export function rank(t: Ticket) {
  return t.outage ? -Infinity : t.dueIn
}
