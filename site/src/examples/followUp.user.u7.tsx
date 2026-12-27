import type { Deal } from './followUp'

export function rank(d: Deal) {
  return d.renewal ? -d.daysIdle : Infinity
}
