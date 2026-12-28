import { useState } from 'react'
import catalog from './catalog.json'
import { stages, type Canary, type useRollout } from './useRollout'

type App = ReturnType<typeof useRollout>

export type DashboardLink = (draft: Canary) => string

export function CanaryEditor({ app, dashboardLink }: { app: App, dashboardLink?: DashboardLink }) {
  const { canary, loading, offline } = app
  const { draft, preview, delta, changed } = canary
  const { percent, allowed } = draft
  const disabled = loading || offline
  return <div className="plan">
    <div className="controls">
      <label htmlFor="traffic">Preview audience <b>{percent}%</b></label>
      <input type="range" id="traffic" min="0" max="100" step="1" value={percent} disabled={disabled}
        onChange={e => canary.setPercent(e.target.valueAsNumber)} />
      <div className="stages" role="group" aria-label="Canary percentage">
        {stages.map(value =>
          <button key={value} disabled={disabled} aria-pressed={value === percent}
            onClick={() => canary.setPercent(value)}>{value}%</button>)}
      </div>
      {catalog.tiles.map(tile => <label key={tile.id}>
        <input type="checkbox" checked={allowed.includes(tile.id)} disabled={disabled}
          onChange={() => canary.toggle(tile.id)} />
        <span><code>{tile.name}()</code><small>{tile.effect}</small></span>
        <span>{allowed.includes(tile.id) ? tile.id : 'base'}</span>
      </label>)}
      <div className="untouched"><code>workspaceTitle()</code><span>always base</span></div>
    </div>

    <div className="impact">
      <strong aria-live="polite">{offline ? 'Preview unavailable' : preview === null ? 'Couldn’t preview this plan'
        : preview ? preview.affected + ' of ' + preview.total + ' sample accounts' : 'Calculating…'}</strong>
      <div className="population" aria-hidden="true">
        {preview?.mask.map((match, i) => <span key={i} className={match ? 'on' : ''} />)}
      </div>
      <small>Each square is one synthetic account. Actual reach depends on the user IDs.</small>
      {preview && <>
        <div className="prospect">{app.views.map(({ name }, i) => <span key={name}>
          <strong>{name}</strong> {preview.mask[i] ? allowed.length === 1 ? '1 override' : allowed.length + ' overrides' : 'base'}
        </span>)}</div>
        <div className="delta">{changed ? delta : 'Preview matches the live plan.'}</div>
      </>}
      <div className="planActions">
        {preview === null ? <button onClick={canary.reset}>Reset preview</button>
          : <button disabled={!changed || disabled || !preview} onClick={() => app.apply(draft)}>Apply preview</button>}
        {preview && <CopyPlan key={JSON.stringify(preview.plan)} code={JSON.stringify(preview.plan, null, 2)} />}
        {preview && allowed.length > 0 && dashboardLink && <a href={dashboardLink(draft)}>Open in dashboard →</a>}
        {changed && <button disabled={disabled} onClick={canary.reset}>Discard</button>}
      </div>
    </div>
  </div>
}

function CopyPlan({ code }: { code: string }) {
  const [status, setStatus] = useState<'Copy plan' | 'Copied' | 'Select plan'>('Copy plan')
  return <>
    <button onClick={async () => {
      try { await navigator.clipboard.writeText(code + '\n'); setStatus('Copied') }
      catch { setStatus('Select plan') }
    }}>{status}</button>
    {status === 'Select plan' && <textarea aria-label="Canary plan" readOnly rows={9} value={code}
      onFocus={event => event.target.select()} />}
  </>
}
