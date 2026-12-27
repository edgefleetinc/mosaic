import { useState } from 'react'
import source from 'virtual:examples'
import { profiles, select, type Profile } from './context'
import * as support from './examples/queue'
import * as sales from './examples/followUp'

const tickets: support.Ticket[] = [
  { subject: 'Invoice export is empty', age: 85, dueIn: 35, outage: false },
  { subject: 'Login link expired', age: 54, dueIn: 6, outage: false },
  { subject: 'Checkout is down', age: 7, dueIn: 23, outage: true },
]
const deals: sales.Deal[] = [
  { company: 'Fieldwork', value: 4800, daysIdle: 14, renewal: false },
  { company: 'Terra Labs', value: 38000, daysIdle: 5, renewal: false },
  { company: 'Arc & Co.', value: 16000, daysIdle: 9, renewal: true },
]

const scenarios = {
  queue: {
    title: 'Support queue',
    profiles: { Default: 'Default', Organization: 'Support team', User: 'On call' },
    reason: {
      Default: 'Start with the oldest open ticket. The default badge shows how long it has been waiting.',
      Organization: 'Answer the ticket closest to its response deadline. The team overrides both the order and the badge.',
      User: 'Put outages first for the on-call engineer. Only rank changes, so the team’s deadline badge stays.',
    },
    action: 'Resolve first ticket',
    rows: () => tickets.map(ticket => ({
      name: ticket.subject, rank: support.rank(ticket),
      detail: ticket.outage ? 'Production outage' : 'Customer request',
      status: <support.Status ticket={ticket} />,
    })),
  },
  followUp: {
    title: 'Sales follow-ups',
    profiles: { Default: 'Default', Organization: 'Sales team', User: 'Renewals rep' },
    reason: {
      Default: 'Follow up with the company that has waited longest since the last conversation.',
      Organization: 'Focus on the largest deal first. The sales team also replaces the idle-time badge with the deal type.',
      User: 'Call renewal accounts first. The rep inherits the team’s deal-type badge.',
    },
    action: 'Mark contacted',
    rows: () => deals.map(deal => ({
      name: deal.company, rank: sales.rank(deal),
      detail: `$${deal.value.toLocaleString('en-US')} · ${deal.daysIdle} days since contact`,
      status: <sales.Status deal={deal} />,
    })),
  },
}
type Scenario = keyof typeof scenarios
const suffix = { Default: '', Organization: '.org.o2', User: '.user.u7' }

export function Copy({ code, label = 'Copy' }: { code: string, label?: string }) {
  const [text, setText] = useState(label)
  return <button onClick={async () => {
    try { await navigator.clipboard.writeText(code + '\n'); setText('Copied') }
    catch { setText('Select text') }
  }}>{text}</button>
}

function Code({ file, repo }: { file: string, repo: string }) {
  const code = source[file].trim()
  const tokens = code.split(/('.*?'|\b(?:export|return|function|import|type|from|const|number|string|boolean|rank|Status)\b)/g)
  return <div className="editor">
    <div className="label">
      <a href={repo + '/blob/main/site/src/examples/' + file} aria-label={'View ' + file + ' on GitHub'}>{file} ↗</a>
      <Copy code={code} />
    </div>
    <pre><code>{tokens.map((part, i) => {
      if (i % 2 === 0) return part
      if (part.startsWith("'")) return <mark key={i}>{part}</mark>
      if (part === 'rank' || part === 'Status') return <strong key={i}>{part}</strong>
      if (['number', 'string', 'boolean'].includes(part)) return <u key={i}>{part}</u>
      return <em key={i}>{part}</em>
    })}</code></pre>
  </div>
}

export function Demo({ repo }: { repo: string }) {
  const [scenario, setScenario] = useState<Scenario>('queue')
  const [profile, setProfile] = useState<Profile>('Default')
  const [done, setDone] = useState<string[]>([])
  const active = scenarios[scenario]
  const file = scenario + suffix[profile] + '.tsx'
  const rows = active.rows()
    .filter(row => !done.includes(row.name))
    .sort((a, b) => a.rank === b.rank ? 0 : a.rank - b.rank)
  return <section id="demo" aria-label="Live examples">
    <div className="demoBar">
      <h2><i />Live examples</h2>
      <div role="group" aria-label="Workflow">
        {(Object.keys(scenarios) as Scenario[]).map(key =>
          <button key={key} aria-pressed={key === scenario}
            onClick={() => { setScenario(key); setDone([]) }}>{scenarios[key].title}</button>)}
      </div>
    </div>
    <div className="panes">
      <Code key={file} file={file} repo={repo} />
      <div className="output">
        <div role="group" aria-label="View as">
          {(Object.keys(profiles) as Profile[]).map(key =>
            <button key={key} aria-pressed={key === profile}
              onClick={() => { select(key); setProfile(key) }}>{active.profiles[key]}</button>)}
        </div>
        <div aria-live="polite">
          <p>{active.reason[profile]}</p>
          {rows.map(({ name, detail, status }) =>
            <div className="row" key={name}>
              <div>{name}<small>{detail}</small></div>
              {status}
            </div>)}
          {!rows.length && <div className="row">All caught up.</div>}
        </div>
        <div className="rowActions">
          {rows.length > 0 && <button className="primary" onClick={() => setDone([...done, rows[0].name])}>
            {active.action}
          </button>}
          <button disabled={!done.length} onClick={() => setDone([])}>Reset</button>
        </div>
      </div>
    </div>
    <p>These examples ship all variants to your tab. For private code, try the <a href="#tanstack">TanStack Start example ↓</a></p>
  </section>
}
