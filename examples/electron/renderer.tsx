import { createRoot } from 'react-dom/client'
import '@fontsource-variable/hanken-grotesk'
import { RolloutPanel } from '../rollouts/RolloutPanel'
import type { Canary, DemoSessions, Policy, Preview } from '../rollouts/useRollout'
import './renderer.css'

declare global {
  interface Window {
    editor: {
      readMaya(): Promise<unknown>
      readLeo(): Promise<unknown>
      demoControl(action: Policy | 'signOut'): Promise<void>
      demoControl(action: { preview: Canary }): Promise<Preview>
    }
  }
}

const sessions: DemoSessions = {
  read: profile => profile === 'maya' ? window.editor.readMaya() : window.editor.readLeo(),
  setPolicy: name => window.editor.demoControl(name),
  preview: draft => window.editor.demoControl({ preview: draft }),
  signOut: () => window.editor.demoControl('signOut'),
}

createRoot(document.getElementById('root')!).render(<>
  <div className="brand">MOSAIC / ELECTRON</div>
  <h1>Who gets the new startup code?</h1>
  <p>The main process verifies two synthetic JWTs. The renderer runs only the functions selected for each session.</p>
  <RolloutPanel sessions={sessions} />
</>)
