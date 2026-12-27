import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/hanken-grotesk'
import '@fontsource/instrument-serif/latin-400-italic.css'
import logo from '../../assets/mosaic.svg'
import { displayName, Badge } from './contacts'
import { profiles, select, type Profile } from './context'
import { Artwork } from './Artwork'
import './style.css'

const repo = 'https://github.com/edgefleetinc/mosaic'
const docs = repo + '/blob/main/docs/spec.md'
const people = [['Ada','Lovelace'], ['Alan','Turing'], ['Grace','Hopper']]
const examples = {
  Default: { file: 'contacts.tsx', expression: 'first + " " + last' },
  Organization: { file: 'contacts.org.o2.tsx', expression: 'last + ", " + first' },
  User: { file: 'contacts.user.u7.tsx', expression: 'first + " " + last[0] + "."' },
}

function GitHub() {
  return <a href={repo} className="github">
    <svg width="19" height="19" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12 .7a11.6 11.6 0 0 0-3.66 22.61c.58.1.79-.25.79-.56v-2.16c-3.23.7-3.91-1.38-3.91-1.38-.52-1.35-1.29-1.7-1.29-1.7-1.05-.72.08-.71.08-.71 1.17.08 1.78 1.2 1.78 1.2 1.04 1.78 2.73 1.26 3.39.97.1-.75.41-1.26.74-1.55-2.58-.3-5.29-1.29-5.29-5.74 0-1.27.46-2.31 1.2-3.12-.12-.29-.52-1.48.12-3.08 0 0 .98-.31 3.2 1.2a11.1 11.1 0 0 1 5.82 0c2.22-1.51 3.2-1.2 3.2-1.2.64 1.6.24 2.79.12 3.08a4.5 4.5 0 0 1 1.2 3.12c0 4.46-2.72 5.44-5.31 5.73.42.37.79 1.08.79 2.18v3.16c0 .31.21.67.8.56A11.6 11.6 0 0 0 12 .7Z"/>
    </svg>GitHub <span aria-hidden="true">↗</span>
  </a>
}

function Demo() {
  const [profile, setProfile] = useState<Profile>('Default')
  const { file, expression } = examples[profile]
  return <section id="demo" aria-label="Live demo">
    <div className="demoBar">
      <h2><i />Live demo</h2>
      <div role="group" aria-label="View as">
        {(Object.keys(profiles) as Profile[]).map(key =>
          <button key={key} aria-pressed={key === profile}
            onClick={() => { select(key); setProfile(key) }}>{key}</button>)}
      </div>
    </div>
    <div className="panes">
      <div className="editor">
        <div className="label"><b>TS</b>{file}</div>
        <pre><code><em>export function</em> <strong>displayName</strong>({`\n`}{'  '}first: <u>string</u>, last: <u>string</u>{`\n) {\n  `}<em>return</em> {expression.split(/(".*?")/).map((part, i) =>
          i % 2 ? <mark key={i}>{part}</mark> : part)}{`\n}`}</code></pre>
      </div>
      <div className="output" aria-live="polite">
        <div className="label">Contacts</div>
        {people.map(([first,last], i) => <div className="row" key={first}>
          <div className={'avatar a' + i} aria-hidden="true">{first[0]}{last[0]}</div>
          {displayName(first, last)}<Badge />
        </div>)}
      </div>
    </div>
    <p>Switch profiles to change the implementation. The user inherits the organization’s Team badge.</p>
  </section>
}

function App() {
  return <>
    <header>
      <a href="#" className="brand"><img src={logo} alt="" width="34" />Mosaic</a>
      <nav><a href="#demo">Demo</a><a href={docs}>Specification</a><GitHub /></nav>
    </header>
    <main>
      <section className="hero">
        <div className="intro">
          <div className="eyebrow">Open source <span> / </span> Vite plugin</div>
          <h1>One codebase.<br/><em>Made personal.</em></h1>
          <p>Override functions and React components for individual users or entire organizations. Keep a single deployment.</p>
          <div className="actions"><a className="primary" href="#demo">Try the demo <span>↓</span></a>
            <a href={repo + '#run-locally'}>Get started <span>↗</span></a></div>
        </div>
        <Artwork />
      </section>
      <Demo />
    </main>
    <footer><a href="https://edgecode.dev">An Edgecode project ↗</a>
      <a href={repo + '/blob/main/LICENSE'}>MIT License</a>
      <a href={repo}>Source on GitHub ↗</a></footer>
  </>
}
createRoot(document.getElementById('root')!).render(<App />)
