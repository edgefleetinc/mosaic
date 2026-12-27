import { createServerFn } from '@tanstack/react-start'
import { csvField } from './csv'
import { instructions, rank, type Order } from './orders'

const orders: Order[] = [
  { id: '301', product: 'Olive oil', minutes: 48, chilled: false },
  { id: '302', product: 'Coffee beans', minutes: 17, chilled: false },
  { id: '303', product: 'Fresh pasta', minutes: 30, chilled: true },
]

export function remaining(packed: string[]) {
  return orders.filter(order => !packed.includes(order.id)).sort((a, b) => rank(a) - rank(b))
}

// The server recomputes priority and instructions from the same imports.
// The client only supplies IDs to exclude from this synthetic queue.
export const exportQueue = createServerFn({ method: 'POST' })
  .validator((packed: string[]) => {
    if (!Array.isArray(packed) || packed.length > orders.length ||
        packed.some(id => !orders.some(order => order.id === id))) throw new Error('Invalid order list')
    return packed
  })
  .handler(({ data }) => {
    const rows = remaining(data).map(order => [order.id, order.product, order.minutes, instructions(order)])
    return [['Order', 'Item', 'Pickup in minutes', 'Instructions'], ...rows]
      .map(row => row.map(csvField).join(','))
      .join('\r\n') + '\r\n'
  })
