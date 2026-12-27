import type { Deal } from './followUp'

export function rank(d: Deal) {
  return -d.value
}

export function Status({ deal }: { deal: Deal }) {
  return <span>{deal.renewal ? 'Renewal' : 'New deal'}</span>
}
