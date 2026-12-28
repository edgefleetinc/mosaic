import { bindContext } from '@edgecode/mosaic'
import { restoreTabs } from '../../examples/rollouts/restore'
import { loadExtensions } from '../../examples/rollouts/extensions'
import { sample } from '../../dashboard/sample.ts'
import type { Account } from '../../dashboard/model.ts'

// Exercise the two actual Vite-compiled exports for synthetic accounts only.
// No downloaded code, telemetry, credentials or mutations of the host context.
export function simulate(account: Account) {
  const tiles = sample.tiles.filter(tile => account.grants.some(grant => grant.id === tile.id))
  const context = { current: () => ({ user: sample.alias, tiles }) }
  const savedTabs = account.subject === 'user_290' ? '["app.ts","ind' : '["app.ts","index.css","api.ts"]'
  try {
    const tabs = bindContext(restoreTabs, context)({ lastFile: 'app.ts', savedTabs })
    const extensions = bindContext(loadExtensions, context)(['Git', 'Prettier'])
    return tabs.length + (tabs.length === 1 ? ' tab' : ' tabs') + ' · ' + extensions.length + ' extensions'
  } catch (error) {
    if (error instanceof SyntaxError) return 'Startup failed · damaged tab list'
    throw error
  }
}
