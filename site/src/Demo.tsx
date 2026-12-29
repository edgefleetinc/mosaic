import { useState } from 'react'
import source from 'virtual:examples'
import { createDemoSessions } from '../../examples/rollouts/demo.mjs'
import { Walkthrough } from './Walkthrough'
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
  'Check sign-in': 'selection.mjs',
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
      <div className="eyebrow">Inside the hotfix</div>
      <h2>How Maya gets the fix</h2>
      <p>Maya needs to get back to her last file without reopening every tab. You ship a second version of <code>restoreTabs</code> that does just that.</p>
      <p>When Maya signs in, your server checks her account ID against the rollout rule. Only Maya matches. Leo still gets all three tabs, and your app keeps the same import.</p>
      {selected === 'Check sign-in' && <p>The server verifies the access token (JWT) before reading the account ID from <code>sub</code>.</p>}
      {selected === 'Rollout rules' && <p>The hotfix rule matches Maya’s ID <code>user_290</code> and selects the fix <code>t_17</code>.</p>}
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
    <section id="demo" aria-label="Rollout examples">
      <Walkthrough sessions={sessions} initialMode={example === 'canary' || example === 'ab' ? example : 'hotfix'} />
      <p>Both accounts are fictional. The code runs in this tab and Signal events stay here.</p>
      <p className="demoLinks"><a href="#source">See the code ↓</a>
        <a href={repo + '/tree/main/examples/rollouts'}>View on GitHub ↗</a>
        <a href="/dashboard/">Sign in to manage rollouts →</a></p>
    </section>
    <Code repo={repo} />
  </>
}
