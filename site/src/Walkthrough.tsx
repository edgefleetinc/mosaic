import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { ArrowRight, Pause, Play } from 'lucide-react'
import { Playground, Strategies } from '../../examples/rollouts/RolloutPanel'
import { useRollout, type DemoSessions, type Mode } from '../../examples/rollouts/useRollout'
import catalog from '../../examples/rollouts/catalog.json'

type Step = {
  mode: Mode, action?: 'login' | 1 | 10, title: string, note: string
}

const steps: Step[] = [
  { mode: 'hotfix', title: 'Only Maya gets the fix',
    note: 'The hotfix opens Maya’s last file. Leo keeps all three tabs. Both use the same build.' },
  { mode: 'canary', title: 'Testing a faster startup',
    note: 'Before the canary starts, both editors open all three files.' },
  { mode: 'canary', action: 1, title: 'A 1% canary reaches Maya',
    note: 'Two sample accounts land in the first 1% group, including Maya. Leo still opens every tab.' },
  { mode: 'canary', action: 10, title: 'At 10%, Leo joins too',
    note: 'Leo joins the rollout. Maya stays in the group. Both editors now read one file on startup.' },
  { mode: 'ab', title: 'Two ways to open an editor',
    note: 'Group A restores every tab. Group B opens just the last file. Compare the number of files each editor reads.' },
  { mode: 'ab', action: 'login', title: 'Maya and Leo sign in again',
    note: 'Each account stays in the same group across sign-ins. Maya still reads one file and Leo reads three.' },
]
const first = (mode: Mode) => steps.findIndex(step => step.mode === mode)

export function Walkthrough({ sessions, initialMode }: { sessions: DemoSessions, initialMode: Mode }) {
  const app = useRollout(sessions, initialMode, true)
  const [position, setPosition] = useState(first(initialMode))
  const [playback, setPlayback] = useState<'playing' | 'paused' | 'manual'>(() =>
    matchMedia('(prefers-reduced-motion: reduce)').matches ? 'manual' : 'playing')
  const [visible, setVisible] = useState(false)
  const [retried, setRetried] = useState(false)
  const panel = useRef<HTMLDivElement>(null)
  const step = steps[position]
  const manual = playback === 'manual'
  const needsRetry = app.offline && (manual || retried)
  const active = playback === 'playing' && visible && !app.loading && !app.offline
  const preview = app.canary.preview

  useEffect(() => {
    const motion = matchMedia('(prefers-reduced-motion: reduce)')
    const reduce = () => { if (motion.matches) setPlayback('manual') }
    let inView = false
    const update = () => setVisible(inView && !document.hidden)
    const observer = new IntersectionObserver(([entry]) => {
      inView = entry.intersectionRatio >= 0.5
      update()
    }, { threshold: 0.5 })
    observer.observe(panel.current!)
    motion.addEventListener('change', reduce)
    document.addEventListener('visibilitychange', update)
    return () => {
      observer.disconnect()
      motion.removeEventListener('change', reduce)
      document.removeEventListener('visibilitychange', update)
    }
  }, [])

  // A tab may be offscreen longer than the sample selection or its JWT lives.
  // Renew once when it comes back. Don't loop on an unavailable fixture.
  const renew = useEffectEvent(() => app.apply(app.policy, app.mode, true))
  useEffect(() => {
    if (app.loading) return
    if (!app.offline) setRetried(false)
    else if (!manual && visible && !retried) {
      setRetried(true)
      renew()
    }
  }, [app.loading, app.offline, manual, visible, retried])

  // Each step drives the same policy and authenticated fixture as the editor.
  // Show the hotfix already applied, even when the walkthrough loops.
  function show(index: number) {
    const { mode, action } = steps[index]
    setPosition(index)
    if (action === 'login') app.signInAgain()
    else if (typeof action === 'number') app.apply({ percent: action, allowed: [catalog.tiles[0].id] }, 'canary')
    else app.choose(mode, true)
  }

  const advance = useEffectEvent(() => { if (active) show((position + 1) % steps.length) })
  const clock = useRef({ position, remaining: 4200 })
  useEffect(() => {
    if (clock.current.position !== position || manual) clock.current = { position, remaining: 4200 }
    if (!active) return
    const start = performance.now()
    const timer = setTimeout(advance, clock.current.remaining)
    return () => {
      clearTimeout(timer)
      clock.current.remaining -= performance.now() - start
    }
  }, [active, position, manual])

  function toggle() {
    if (manual) show(first(app.mode))
    setPlayback(playback === 'playing' ? 'paused' : 'playing')
  }

  return <div className="rollout" ref={panel}>
    <div className="demoBar">
      <Strategies app={app} choose={mode => manual ? app.choose(mode) : show(first(mode))} />
      <div className="demoControls">
        {!needsRetry && <button onClick={toggle} disabled={manual && app.loading}>
          {playback === 'playing' ? <><Pause />Pause</> : <><Play />{manual ? 'Play examples' : 'Resume'}</>}
        </button>}
        {!manual && !needsRetry && <button className="try" onClick={() => setPlayback('manual')}>Try it yourself <ArrowRight /></button>}
      </div>
    </div>
    {needsRetry ? <div className="rolloutNote">
      <span>Refresh the sample sessions to continue.</span>
      <button disabled={app.loading} onClick={() => app.apply(app.policy, app.mode, true)}>Retry sessions</button>
    </div> : manual ? <Playground app={app}
      dashboardLink={({ percent, allowed }) => '/dashboard/#canary=' + percent + '&tiles=' + allowed.join(',')} /> :
      <div className="incident walkthrough" aria-live="off" data-playing={active}>
        <div className="capture">
          <strong key={position}>{step.title}</strong>
          <small>{app.mode === 'hotfix'
            ? app.views[0].active ? '1 account · Hotfix' : 'Checking account…'
            : app.mode === 'canary'
            ? preview ? preview.affected + ' of ' + preview.total + ' sample accounts' : 'Checking audience…'
            : '50 / 50 · Login ' + app.logins}</small>
          <div key={'timer-' + position} className="elapsed" aria-hidden="true" />
        </div>
        <div className="sessions">
          {app.views.map(({ name, result, active }) =>
            <section className="account" aria-label={name + '’s session'} key={name}>
              <div className="owner">
                <span className="avatar">{name[0]}</span><strong>{name}</strong>
                <span className={'route' + (active ? ' selected' : '')}>
                  {!result ? 'Checking…' : app.mode === 'ab' ? active ? 'Group B' : 'Group A' :
                    active ? app.mode === 'hotfix' ? 'Hotfix' : 'Canary' : 'Original'}
                </span>
              </div>
              <div className="path">
                <code>restoreTabs()</code>
                <span className="line" aria-hidden="true">{active && result && <span key={position} />}</span>
                {!result ? 'Checking…' : active ? 'Last file' : 'All tabs'}
              </div>
              <div className="outcome" key={app.mode + String(active) + String(!!result) + app.logins}>
                {!result || result.error ? 'Checking assignment…'
                  : <><div className="files">{result.tabs.map(tab => <code key={tab.path}>{tab.path}</code>)}</div>
                    <span>{result.reads === 1 ? '1 file read' : result.reads + ' file reads'}</span></>}
              </div>
            </section>)}
        </div>
        <div className="rolloutNote">
          <span key={position}>{step.note}</span>
          <span className="steps" aria-hidden="true">{steps.map((_, i) =>
            <span key={i} className={i === position ? 'current' : ''} />)}</span>
        </div>
      </div>}
  </div>
}
