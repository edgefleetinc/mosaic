import { Platform } from 'react-native'
import type { DemoSessions, Profile } from '../rollouts/useRollout'

// Emulator/simulator only. The exported web example is served beside its API.
const origin = Platform.OS === 'web' && !__DEV__ ? ''
  : Platform.OS === 'android' ? 'http://10.0.2.2:4318' : 'http://127.0.0.1:4318'
const sessions = new Map<Profile, string>()
let fixture = 'new'

async function post(path: string, signal: AbortSignal, token?: string, body?: string) {
  const response = await fetch(origin + path, {
    method: 'POST', signal, body, redirect: 'error', credentials: 'omit',
    headers: { 'X-Mosaic-Demo': fixture, ...(token && { Authorization: 'Bearer ' + token }) },
  })
  if (response.status === 410 && !signal.aborted) {
    sessions.clear()
    fixture = 'new'
  }
  if (!response.ok) throw new Error('Demo request failed')
  return response.json()
}

export const demo: DemoSessions = {
  async read(profile, signal) {
    let token = sessions.get(profile)
    if (!token) {
      const login = await post('/demo/login/' + profile, signal)
      token = login.token as string
      if (!signal.aborted) sessions.set(profile, token)
    }
    try {
      return await post('/selection', signal, token)
    } catch (error) {
      if (!signal.aborted) sessions.delete(profile)
      throw error
    }
  },
  async setPolicy(input, signal) {
    const result = await post('/demo/policy', signal, undefined, JSON.stringify(input))
    if (!signal.aborted) fixture = result.id
  },
  preview(input, signal) { return post('/demo/preview', signal, undefined, JSON.stringify(input)) },
  signOut() { sessions.clear() },
}
