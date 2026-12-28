import { check, Problem } from '../model.ts'
import type { Workspace } from '../model.ts'

export function signalReader(workspace: Workspace, org: string, project: string, token: string, send = fetch) {
  const valid = /^[a-z0-9][a-z0-9_-]{0,99}$/i
  check([org, project].every(s => typeof s === 'string' && valid.test(s)) && token,
    'Specify the Signal organization, project and a read token.')
  return async (issue: string, event: string) => {
    check(valid.test(issue) && /^[a-z0-9_][a-z0-9_-]{0,63}$/i.test(event), 'Invalid occurrence reference.')
    const endpoint = 'https://signal.edgecode.dev/api/cli/' + org + '/' + project + '/issues/' + issue + '?eventId=' + event
    try {
      const response = await send(endpoint, {
        headers: { Authorization: 'Bearer ' + token, Accept: 'application/json' },
        signal: AbortSignal.timeout(8000), redirect: 'error',
      })
      if (response.status === 404) throw new Problem('Occurrence not found or expired.', 404)
      if (!response.ok) throw new Error()
      const data = (await response.json()).issue
      const occurrence = data?.occurrence
      const tags = occurrence?.tags
      const tile = workspace.tiles.find(t => t.id === tags?.['mosaic.tile'] && t.revision === tags?.['mosaic.revision'])
      if (data?.id !== issue || occurrence?.eventId !== event || occurrence.release !== workspace.release ||
          occurrence.environment !== workspace.environment || !tile) {
        throw new Problem('Could not match this exact occurrence to the environment, release and tile revision.', 422)
      }
      // Telemetry is an untrusted hint. No stack frames, event messages,
      // identity or arbitrary tags are sent to the dashboard.
      const phase = tags['mosaic.phase']
      const outcome = tags['mosaic.outcome']
      return {
        issue, event, tile: tile.id, revision: tile.revision,
        ...(['resolve', 'load', 'hydrate', 'invoke', 'render'].includes(phase) && { phase }),
        ...(['failed', 'fallback', 'rejected'].includes(outcome) && { outcome }),
      }
    } catch (error) {
      if (error instanceof Problem) throw error
      throw new Problem('Signal is unavailable. Check the project and read permission, then try again.', 502)
    }
  }
}
