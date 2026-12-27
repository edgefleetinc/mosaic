export type Deal = {
  company: string
  value: number
  daysIdle: number
  renewal: boolean
}

export function rank(d: Deal) {
  return -d.daysIdle
}

export function Status({ deal }: { deal: Deal }) {
  return <span>{deal.daysIdle}d idle</span>
}
