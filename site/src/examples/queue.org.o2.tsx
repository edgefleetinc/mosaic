import type { Ticket } from './queue'

export function rank(t: Ticket) {
  return t.dueIn
}

export function Status({ ticket }: { ticket: Ticket }) {
  const urgent = ticket.dueIn <= 15
  return <span className={urgent ? 'urgent' : ''}>
    {ticket.dueIn}m left
  </span>
}
