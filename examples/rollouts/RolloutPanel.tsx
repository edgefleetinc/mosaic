import { modes, useRollout, type DemoSessions, type Mode } from './useRollout'
import catalog from './catalog.json'
import { CanaryEditor, type DashboardLink } from './CanaryEditor'
import './panel.css'

type App = ReturnType<typeof useRollout>

export function RolloutPanel({ sessions }: { sessions: DemoSessions }) {
  const app = useRollout(sessions)
  return <div className="rollout">
    <Strategies app={app} choose={app.choose} />
    <Playground app={app} />
  </div>
}

export function Strategies({ app, choose }: { app: App, choose: (mode: Mode) => void }) {
  return <div className="switches" role="group" aria-label="Rollout strategy">
    {(Object.keys(modes) as Mode[]).map(mode =>
      <button key={mode} disabled={app.loading} aria-pressed={app.mode === mode}
        onClick={() => choose(mode)}>{modes[mode]}</button>)}
  </div>
}

export function Playground({ app, dashboardLink }: { app: App, dashboardLink?: DashboardLink }) {
  const hotfix = app.mode === 'hotfix'
  const canary = app.mode === 'canary'
  return <>
    <p className="explanation">{app.description}</p>

    <div className="incident">
      <div className="capture">
        <div>
          <small>{hotfix ? app.views[0].active ? 'Targeted hotfix' : 'Signal · local capture' : canary ? 'Canary · ' + catalog.canaryKey : 'Experiment · ' + catalog.experimentKey}</small>
          <strong>{hotfix ? app.views[0].active ? 'Only Maya gets the fix' : app.event ? app.event.type + ' in restoreTabs()' : 'Opening workspaces…'
            : canary ? app.offline ? 'Session unavailable' : app.canary.summary : 'File reads per startup'}</strong>
        </div>
        {hotfix && app.event && <span className="eventId">Event {app.event.id.slice(0, 8)} · {app.event.count} captured</span>}
        {canary && <button className="rollback" disabled={app.loading || !app.canary.active}
          onClick={app.rollBack}>Roll back</button>}
        {app.mode === 'ab' && <span className="eventId">50 / 50 · Login {app.logins}</span>}
      </div>

      {canary && <CanaryEditor app={app} dashboardLink={dashboardLink} />}
      <div className="sessions" aria-live="polite">
        {app.views.map(({ name, title, result, active, label }) =>
          <section key={name} aria-label={name + '’s session'} className="account">
            <div className="owner">
              <span className="avatar">{name[0]}</span><strong>{title}</strong>
              <span className="logic">{label}</span>
            </div>
            <div className="workspace">
              {!result ? 'Checking assignment…'
                : result.error ? <><strong className="broken">Startup failed</strong>
                  <span>savedTabs ends halfway through a filename.</span></>
                : <><div className="files">{result.tabs.map(tab => <code key={tab.path}>{tab.path}</code>)}</div>
                  <span>{result.reads === 1 ? '1 file read' : result.reads + ' file reads'}</span>
                  {canary && <span>{result.extensions.length + ' extensions loaded'}</span>}</>}
            </div>
            {hotfix && (name === 'Maya'
              ? <button className="apply" disabled={app.loading || app.offline}
                  onClick={() => app.apply(active ? 'off' : 'hotfix')}>{active ? 'Roll back' : 'Apply fix for Maya'}</button>
              : <input aria-label="Leo’s draft" autoComplete="off" maxLength={160} spellCheck={false}
                  placeholder="Type a draft to see it stay in place" value={app.draft}
                  onChange={event => app.setDraft(event.target.value)} />)}
          </section>)}
      </div>
      <div className="rolloutNote">
        <span>{app.note}</span>
        {app.offline ? <button onClick={() => app.apply(app.policy)} disabled={app.loading}>Retry sessions</button>
          : app.mode === 'ab' && <button disabled={app.loading} onClick={app.signInAgain}>Sign in again</button>}
      </div>
    </div>
  </>
}
