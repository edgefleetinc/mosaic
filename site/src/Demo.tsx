import { useState } from 'react'
import source from 'virtual:examples'
import { createDemoSessions } from '../../examples/rollouts/demo.mjs'
import { RolloutPanel } from '../../examples/rollouts/RolloutPanel'
import type { DemoSessions } from '../../examples/rollouts/useRollout'

// The playground runs the issuer in this tab with a new disposable key.
// Production clients never issue their own tokens or change their grants.
const fixture = createDemoSessions()
const example = new URLSearchParams(location.search).get('example')
const sessions: DemoSessions = {
  read: async profile => (await fixture).read(profile),
  preview: async draft => (await fixture).preview(draft),
  setPolicy: async name => (await fixture).setPolicy(name),
  signOut: async () => (await fixture).signOut(),
}

export function Copy({ code, label = 'Copy' }: { code: string, label?: string }) {
  const [text, setText] = useState(label)
  return <button onClick={async () => {
    try { await navigator.clipboard.writeText(code + '\n'); setText('Copied') }
    catch { setText('Select text') }
  }}>{text}</button>
}

const files = {
  'Hotfix': 'restore.user.s1.ts',
  'Base function': 'restore.ts',
  'Verify the JWT': 'selection.mjs',
  'Rollout rules': 'policies.mjs',
  'Tile catalog': 'catalog.json',
  'Extensions': 'extensions.user.s1.ts',
}
type Source = keyof typeof files

function Code({ repo }: { repo: string }) {
  const [selected, setSelected] = useState<Source>('Hotfix')
  const file = files[selected]
  const code = source[file].trim()
  const tokens = code.split(/(\/\/[^\n]*|'.*?'|\b(?:export|return|function|import|type|from|const|number|string|boolean|async|await|if|throw|interface|restoreTabs|loadExtensions|jwtVerify|createRollout)\b)/g)
  return <section id="source" aria-label="Example source">
    <div>
      <div className="eyebrow">Inside the build</div>
      <h2>From JWT to function</h2>
      <p>Verify the token on your server. Its <code>sub</code> identifies the user. In this demo, Maya’s <code>user_290</code> matches the hotfix rule. Leo’s <code>user_118</code> keeps the original code.</p>
      <p>Each override file is a tile. The server selects tile <code>t_17</code> with alias <code>s1</code>. The app keeps importing <code>restoreTabs</code> from <code>./restore</code>.</p>
      <div className="sourceTabs" role="group" aria-label="Source files">
        {(Object.keys(files) as Source[]).map(key =>
          <button key={key} aria-pressed={key === selected} onClick={() => setSelected(key)}>{key}</button>)}
      </div>
    </div>
    <div className="editor">
      <div className="label">
        <a href={repo + '/blob/main/examples/rollouts/' + file}>{file} ↗</a>
        <Copy key={file} code={code} />
      </div>
      <pre><code>{tokens.map((part, i) => {
        if (i % 2 === 0) return part
        if (part.startsWith('//')) return <span key={i}>{part}</span>
        if (part.startsWith("'")) return <mark key={i}>{part}</mark>
        if (['restoreTabs', 'loadExtensions', 'jwtVerify', 'createRollout'].includes(part)) return <strong key={i}>{part}</strong>
        if (['number', 'string', 'boolean'].includes(part)) return <u key={i}>{part}</u>
        return <em key={i}>{part}</em>
      })}</code></pre>
    </div>
  </section>
}

export function Demo({ repo }: { repo: string }) {
  return <>
    <section id="demo" aria-label="Live examples">
      <div className="demoBar">
        <h2><i />Live examples</h2>
        <a href={repo + '/tree/main/examples/rollouts'}>View the example on GitHub ↗</a>
      </div>
      <RolloutPanel sessions={sessions} initialMode={example === 'canary' || example === 'ab' ? example : 'hotfix'}
        dashboardLink={({ percent, allowed }) => '/dashboard/#canary=' + percent + '&tiles=' + allowed.join(',')} />
      <p>This tab verifies two synthetic JWTs and records Signal events locally. Switching examples resets the plan. <a href="#source">See the code ↓</a></p>
      <p><a href="/dashboard/">Manage multiple rollouts in the dashboard →</a></p>
    </section>
    <Code repo={repo} />
  </>
}
