export type Order = {
  id: string
  product: string
  minutes: number
  chilled: boolean
}

export function rank(order: Order) {
  return Number(order.id)
}

export function instructions(order: Order) {
  return `Pack orders by number, starting with #${order.id}.`
}

export function Status({ order }: { order: Order }) {
  return <span>#{order.id}</span>
}
