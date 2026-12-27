import type { Order } from './orders'

export function rank(order: Order) {
  return order.minutes
}

export function instructions(order: Order) {
  return `Pack the earliest pickup first. The next carrier arrives in ${order.minutes} minutes.`
}

export function Status({ order }: { order: Order }) {
  return <span>Pickup in {order.minutes} min</span>
}
