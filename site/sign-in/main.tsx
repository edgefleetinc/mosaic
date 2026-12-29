import { useEffect, useState, type FormEvent } from 'react'
import { createRoot } from 'react-dom/client'
import { ArrowLeft, Eye, EyeOff } from 'lucide-react'
import '@fontsource-variable/hanken-grotesk'
import '@fontsource/instrument-serif/latin-400-italic.css'
import logo from '../../assets/mosaic.svg'
import googleMark from './google.svg'
import { auth, finishSignIn, rememberDestination, sessionChannel } from '../auth'
import './sign-in.css'

const unavailable = 'Couldn’t reach Edgecode. Please try again.'
const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel(sessionChannel) : null
channel?.addEventListener('message', ({ data }) => { if (data === 'signed-in') location.reload() })

function googleError() {
  const status = new URLSearchParams(location.search).get('google')
  if (status === 'expired') return 'Google sign-in expired. Please start again.'
  if (status === 'failed') return 'Google sign-in didn’t finish. Try again or use your Edgecode password.'
  return ''
}

function SignIn() {
  const [signup, setSignup] = useState(false)
  const [error, setError] = useState(googleError)
  const [busy, setBusy] = useState<'email' | 'google' | null>(null)
  const [google, setGoogle] = useState<boolean>()
  const [visible, setVisible] = useState(false)
  const submit = signup ? 'Create account' : 'Sign in'

  useEffect(() => {
    finishSignIn()
    void auth<{ enabled: boolean }>('google').then(r => setGoogle(r.enabled), () => setGoogle(false))
    function restore(event: PageTransitionEvent) {
      if (event.persisted) location.reload()
    }
    window.addEventListener('pageshow', restore)
    return () => window.removeEventListener('pageshow', restore)
  }, [])

  async function signInWithGoogle() {
    setBusy('google')
    setError('')
    try {
      const result = await auth<{ challenge: string } | { signedIn: true }>('google', { fragment: rememberDestination() })
      if ('signedIn' in result) return location.reload()
      // A top-level form lets Edgecode verify the browser origin and set its own OAuth cookies.
      const form = document.createElement('form')
      form.method = 'post'
      form.action = 'https://edgecode.dev/api/auth/mosaic?challenge=' + encodeURIComponent(result.challenge)
      document.body.append(form)
      form.submit()
    } catch {
      setError('Couldn’t start Google sign-in. Try again or use your Edgecode password.')
      setBusy(null)
    }
  }

  async function signInWithEmail(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    setError('')
    setBusy('email')
    const fields = Object.fromEntries(new FormData(event.currentTarget))
    try {
      const result = await auth<{ signedIn: true } | { error: 'invalid' | 'limited' }>(signup ? 'signup' : 'login', fields)
      if ('signedIn' in result) return location.reload()
      if (result.error === 'limited') setError('Too many attempts. Wait a minute and try again.')
      else if (signup) setError('Couldn’t create your account. Check your details or try signing in.')
      else setError(google ? 'Check your email and Edgecode password, or try Google.'
        : 'Check your email and Edgecode password.')
    } catch { setError(unavailable) }
    setBusy(null)
  }

  return <main>
    <a className="back" href="/"><ArrowLeft size={16} /> Back to Mosaic</a>
    <header>
      <img src={logo} alt="" width="46" height="46" />
      <h1>{signup ? <>Get started with <em>Mosaic</em></> : <>Sign in to <em>Mosaic</em></>}</h1>
      <p>{signup ? 'Create an Edgecode account to manage rollouts.' : 'Use your Edgecode account to manage rollouts.'}</p>
    </header>
    <section aria-label="Edgecode account">
      <div className="modes" role="group" aria-label="Account">
        {[true, false].map(create =>
          <button key={String(create)} type="button" aria-pressed={signup === create} disabled={!!busy}
            onClick={() => { setSignup(create); setError(''); setVisible(false) }}>
            {create ? 'Create account' : 'Sign in'}
          </button>)}
      </div>
      {google !== false && <>
        <button className="google" type="button" onClick={signInWithGoogle} disabled={!google || !!busy}>
          <img src={googleMark} alt="" width="18" height="18" />
          {busy === 'google' ? 'Opening Google…' : 'Continue with Google'}
        </button>
        <div className="divider">or use email</div>
      </>}
      <form method="post" onSubmit={signInWithEmail}>
        {signup && <label>Your name
          <input name="name" autoComplete="name" required maxLength={120} placeholder="Alex Rivera" />
        </label>}
        <label>Work email
          <input name="email" type="email" autoComplete="username" required maxLength={320} placeholder="you@company.com" />
        </label>
        <div>
          <label htmlFor="password">Password</label>
          <div className="password">
            <input key={submit} id="password" name="password" required type={visible ? 'text' : 'password'}
              autoComplete={signup ? 'new-password' : 'current-password'} minLength={signup ? 12 : undefined}
              maxLength={128} placeholder={signup ? 'At least 12 characters' : 'Your Edgecode password'} />
            <button type="button" aria-label={visible ? 'Hide password' : 'Show password'} onClick={() => setVisible(!visible)}>
              {visible ? <EyeOff size={18} /> : <Eye size={18} />}
            </button>
          </div>
        </div>
        {error && <p role="alert">{error}</p>}
        <button type="submit" className="primary" disabled={!!busy}>{busy === 'email' ? 'Working…' : submit}</button>
      </form>
    </section>
    <footer>Your sandbox saves sample rollouts in this browser.</footer>
  </main>
}

createRoot(document.getElementById('root')!).render(<SignIn />)
