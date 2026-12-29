export type Profile = { name: string, email: string, workspace: string, expiresAt: number }
export const sessionChannel = 'mosaic-session'

export async function auth<T>(action: 'start' | 'poll' | 'session' | 'sign-out', code?: string) {
  const response = await fetch('/auth/' + action, {
    method: action === 'session' ? 'GET' : 'POST', redirect: 'error', cache: 'no-store',
    credentials: 'same-origin', signal: AbortSignal.timeout(15_000),
    headers: { 'X-Mosaic-Auth': '1', ...(code && { 'X-Mosaic-Code': code }) },
  })
  if (!response.ok) throw new Error('Sign-in unavailable')
  return await response.json() as T
}
