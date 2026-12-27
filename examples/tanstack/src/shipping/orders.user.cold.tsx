import { original } from 'mosaic:original'
import type { Order } from './orders'
import { coldPacking } from './packing'

const next = original<typeof import('./orders')>()

export function rank(order: Order) {
  return next.rank(order) - coldPacking(order.chilled).minutes
}

export function instructions(order: Order) {
  if (!order.chilled) return next.instructions(order)
  const minutes = rank(order)
  const start = minutes > 0 ? `Start in ${minutes} minutes.` : 'Start now.'
  return `${coldPacking(true).note} ${start}`
}
