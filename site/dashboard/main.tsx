import { createRoot } from 'react-dom/client'
import { browserClient } from '../../dashboard/browser.ts'
import { parsePlan } from '../../dashboard/engine.ts'
import catalog from '../../examples/rollouts/catalog.json'
import { App } from '../../dashboard/ui/App'
import { StartupFailure } from '../../dashboard/ui/shared'
import { runSample, simulate } from './simulate'

// The homepage can prefill an unsaved canary. Only accept a sample percentage
// and public tile IDs. The URL never carries an account, key or write action.
function homepagePlan() {
  const hash = location.hash
  if (!hash) return
  history.replaceState(null, '', location.pathname + location.search)
  if (hash.length > 256) return
  const match = /^#canary=(0|[1-9]\d?|100)&tiles=([\w,-]+)$/.exec(hash)
  if (!match) return
  const rule = { kind: 'canary' as const, key: catalog.canaryKey, percent: Number(match[1]) }
  try {
    const plan = parsePlan({ rule, allowed: match[2].split(',') }, catalog.tiles)
    return { name: 'Startup canary from playground', plan }
  } catch { return }
}

const showSignal = location.hash === '#signal'
const initial = homepagePlan()
const root = createRoot(document.getElementById('root')!)
browserClient(runSample).then(client => root.render(<App client={{ ...client, simulate }} initial={initial} showSignal={showSignal} />))
  .catch(() => root.render(<StartupFailure />))
