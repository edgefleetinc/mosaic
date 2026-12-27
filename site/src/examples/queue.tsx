export type Ticket = {
  subject: string
  age: number
  dueIn: number
  outage: boolean
}

export function rank(t: Ticket) {
  return -t.age
}

export function Status({ ticket }: { ticket: Ticket }) {
  return <span>{ticket.age}m open</span>
}
