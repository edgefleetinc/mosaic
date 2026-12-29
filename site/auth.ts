import { dashboardLink } from './dashboardLink'

export type Profile = { name: string, email: string, workspace: string, expiresAt: number }
export const sessionChannel = 'mosaic-session'

// The provider can stay open longer than the ten-minute verifier cookie.
// Keep only the public destination in this tab, never an OAuth credential.
const returnKey = 'mosaic-sign-in-link'
export function rememberDestination() {
  const fragment = dashboardLink(location.hash)
  try { sessionStorage.setItem(returnKey, fragment) } catch { /* The flow cookie also carries the link. */ }
  return fragment
}

export function finishSignIn() {
  const url = new URL(location.href)
  try {
    if (url.searchParams.get('google') === 'expired' && !url.hash) {
      url.hash = dashboardLink(sessionStorage.getItem(returnKey))
    }
    sessionStorage.removeItem(returnKey)
  } catch { /* Storage may be unavailable. */ }
  if (url.searchParams.has('google')) {
    url.searchParams.delete('google')
    history.replaceState(null, '', url)
  }
}

export async function auth<T>(action: 'google' | 'login' | 'signup' | 'session' | 'sign-out', data?: object) {
  const response = await fetch('/auth/' + action, {
    method: data || action === 'sign-out' ? 'POST' : 'GET', redirect: 'error', cache: 'no-store',
    credentials: 'same-origin', signal: AbortSignal.timeout(15_000),
    headers: { 'X-Mosaic-Auth': '1', ...(data && { 'Content-Type': 'application/json' }) },
    body: JSON.stringify(data),
  })
  if (!response.ok) throw new Error('Sign-in unavailable')
  return await response.json() as T
}
