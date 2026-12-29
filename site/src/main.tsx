import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/hanken-grotesk'
import '@fontsource/instrument-serif/latin-400-italic.css'
import logo from '../../assets/mosaic.svg'
import { Copy, Demo } from './Demo'
import { Artwork } from './Artwork'
import './style.css'

const repo = 'https://github.com/edgefleetinc/mosaic'
const docs = repo + '/blob/main/docs/spec.md'
const platforms = {
  Dashboard: {
    directory: 'dashboard', command: 'dashboard',
    body: 'Review and roll back changes with SQLite. Before starting, set MOSAIC_LOCAL_TOKEN in your environment to a random URL-safe token of 32–256 characters. Use it to sign in locally.',
  },
  Expo: {
    directory: 'examples/expo', command: 'demo:expo',
    body: 'Run the same rollouts in Expo Go on an iOS simulator or Android emulator. Metro compiles both variants. A local server verifies the JWT and returns the selection.',
  },
  Electron: {
    directory: 'examples/electron', command: 'demo:electron',
    body: 'Launch a sandboxed desktop app. The main process owns two signed sessions. The renderer gets a narrow view of each selection through the preload bridge.',
  },
  'TanStack Start': {
    directory: 'examples/tanstack', command: 'demo:tanstack',
    body: 'Try private delivery in a separate TanStack Start example. Inspect the network as the Node server authorizes the document, manifest and private modules for each session.',
  },
  'CLI': {
    directory: 'examples/rollouts', command: 'preview:rollout -- examples/rollouts/canary.json',
    body: 'Preview the 10% canary against the same 100 synthetic accounts. To try your own settings, copy a plan from the canary editor, save it locally and substitute its path.',
  },
}

function Run() {
  const [platform, setPlatform] = useState<keyof typeof platforms>('Dashboard')
  const { directory, command, body } = platforms[platform]
  const setup = `git clone ${repo}.git
cd mosaic
npm ci
npm run ${command}`
  const splitAt = setup.indexOf('edgefleetinc')
  return <section id="run" aria-label="Run locally">
    <div>
      <div className="eyebrow">Node.js 24 <span> / </span> MIT</div>
      <h2>Run it locally</h2>
      <div className="sourceTabs" role="group" aria-label="Platform">
        {(Object.keys(platforms) as (keyof typeof platforms)[]).map(name =>
          <button key={name} aria-pressed={platform === name} onClick={() => setPlatform(name)}>{name}</button>)}
      </div>
      <p>{body}</p>
      <a href={repo + '/tree/main/' + directory}>Read the {platform} walkthrough ↗</a>
    </div>
    <div className="editor">
      <div className="label">Terminal <Copy key={command} code={setup} label="Copy commands" /></div>
      <pre><code>{setup.slice(0, splitAt)}<wbr />{setup.slice(splitAt)}</code></pre>
      <div className="sources">
        <a href={repo + '/tree/main/packages/mosaic'}>Plugin guide ↗</a>
        <a href="/dashboard/#signal">Signal performance ↗</a>
        <a href={docs}>Specification ↗</a>
      </div>
    </div>
  </section>
}

function GitHub() {
  return <a href={repo} className="github">
    <svg width="19" height="19" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12 .7a11.6 11.6 0 0 0-3.66 22.61c.58.1.79-.25.79-.56v-2.16c-3.23.7-3.91-1.38-3.91-1.38-.52-1.35-1.29-1.7-1.29-1.7-1.05-.72.08-.71.08-.71 1.17.08 1.78 1.2 1.78 1.2 1.04 1.78 2.73 1.26 3.39.97.1-.75.41-1.26.74-1.55-2.58-.3-5.29-1.29-5.29-5.74 0-1.27.46-2.31 1.2-3.12-.12-.29-.52-1.48.12-3.08 0 0 .98-.31 3.2 1.2a11.1 11.1 0 0 1 5.82 0c2.22-1.51 3.2-1.2 3.2-1.2.64 1.6.24 2.79.12 3.08a4.5 4.5 0 0 1 1.2 3.12c0 4.46-2.72 5.44-5.31 5.73.42.37.79 1.08.79 2.18v3.16c0 .31.21.67.8.56A11.6 11.6 0 0 0 12 .7Z"/>
    </svg>GitHub <span aria-hidden="true">↗</span>
  </a>
}

function App() {
  // React mounts after the browser looks for the fragment. Wait for the hero
  // fonts to settle and leave an existing scroll position alone.
  useEffect(() => {
    const { hash } = location
    if (!['#demo', '#source', '#run'].includes(hash) || window.scrollY) return
    void document.fonts.ready.then(() => {
      if (location.hash === hash && !window.scrollY) {
        document.getElementById(hash.slice(1))?.scrollIntoView({ behavior: 'instant' })
      }
    })
  }, [])

  return <>
    <header>
      <a href="#" className="brand"><img src={logo} alt="" width="34" />Mosaic</a>
      <nav><a href="#demo">Examples</a><a className="dashboardLink" href="/dashboard/">Dashboard</a>
        <a href="#run">Run locally</a><a className="specLink" href={docs}>Specification</a><GitHub /></nav>
    </header>
    <main>
      <section className="hero">
        <div className="intro">
          <div className="eyebrow">Open source <span> / </span> Vite + Metro</div>
          <h1>Ship a change.<br/><em>Pick who runs it.</em></h1>
          <p>Ship a hotfix to one verified user. Pick the functions to change, preview a canary release or run an A/B test. Keep the same imports in your app.</p>
          <div className="actions"><a className="primary" href="#demo">See it in action <span>↓</span></a>
            <a href={repo + '#run-locally'}>Get started <span>↗</span></a></div>
        </div>
        <Artwork />
      </section>
      <Demo repo={repo} />
      <Run />
    </main>
    <footer><a href="https://edgecode.dev">An Edgecode project ↗</a>
      <a href={repo + '/blob/main/LICENSE'}>MIT License</a>
      <a href={repo}>Source on GitHub ↗</a></footer>
  </>
}
createRoot(document.getElementById('root')!).render(<App />)
