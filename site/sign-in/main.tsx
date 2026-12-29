import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { ArrowRight, ArrowUpRight } from 'lucide-react'
import '@fontsource-variable/hanken-grotesk'
import logo from '../../assets/mosaic.svg'
import { auth, sessionChannel } from '../auth'
import './sign-in.css'

type Approval = { code: string, interval: number, seconds: number }
const unavailable = 'Couldn’t reach Edgecode. Please try again.'
const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel(sessionChannel) : null
channel?.addEventListener('message', ({ data }) => { if (data === 'signed-in') location.reload() })

function signedIn() {
  channel?.postMessage('signed-in')
  location.reload()
}

function SignIn() {
  const [approval, setApproval] = useState<Approval>()
  const [error, setError] = useState('')
  const [starting, setStarting] = useState(false)

  async function start() {
    setError('')
    setStarting(true)
    try {
      const result = await auth<Approval | { signedIn: true }>('start')
      if ('signedIn' in result) signedIn()
      else setApproval(result)
    } catch { setError(unavailable) }
    finally { setStarting(false) }
  }

  useEffect(() => {
    if (!approval) return
    const { code, seconds } = approval
    let interval = approval.interval * 1000
    const expires = Date.now() + seconds * 1000
    let active = true
    let timer = setTimeout(poll, interval)
    function stop(message: string) {
      setError(message)
      setApproval(undefined)
    }
    async function poll() {
      const expired = 'This code expired. Start again for a new code.'
      if (Date.now() >= expires) return stop(expired)
      try {
        const result = await auth<{ signedIn?: boolean, error?: string }>('poll', code)
        if (!active) return
        if (result.signedIn) return signedIn()
        if (result.error === 'access_denied') return stop('Sign-in declined. You can start again.')
        if (result.error === 'slow_down') interval += 5000
        else if (result.error !== 'authorization_pending') return stop(expired)
        timer = setTimeout(poll, interval)
      } catch { if (active) stop(unavailable) }
    }
    return () => { active = false; clearTimeout(timer) }
  }, [approval])

  return <main>
    <a className="brand" href="/"><img src={logo} alt="" width="32" />Mosaic</a>
    {approval ? <>
      <h1>Confirm your sign-in</h1>
      <p>Open Edgecode and check that the code matches before approving. This tab will open your dashboard automatically.</p>
      <div className="code">{approval.code.slice(0, 4)}–{approval.code.slice(4)}</div>
      <a className="primary" href={'https://auth.edgecode.dev/device?user_code=' + encodeURIComponent(approval.code)}
        target="_blank" rel="noreferrer">Open Edgecode <ArrowUpRight /></a>
      <small role="status">Waiting for approval…</small>
    </> : <>
      <h1>Sign in to Mosaic</h1>
      <p>Use your Edgecode account to open the rollout dashboard. Your sandbox uses sample accounts and saves changes in this browser.</p>
      <button className="primary" disabled={starting} onClick={start}>
        {starting ? 'Starting…' : 'Continue with Edgecode'} <ArrowRight />
      </button>
      {error && <p role="alert">{error}</p>}
      <small>Sign in or create an account on Edgecode.</small>
    </>}
    <a className="back" href="/#demo">Explore the examples</a>
  </main>
}

createRoot(document.getElementById('root')!).render(<SignIn />)
