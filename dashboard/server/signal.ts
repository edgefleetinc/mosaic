import { hash } from 'node:crypto'
import { signalComponent, signalOp, signalRoute } from '../../packages/mosaic/src/signal-protocol.js'
import { check, Problem } from '../model.ts'
import type { PerformanceReport, SignalSource, Tile, Workspace } from '../model.ts'

const origin = 'https://signal.edgecode.dev'
const valid = /^[a-z0-9][a-z0-9_-]{0,99}$/i

// A revision has a fresh random version even on resume and restore. Keep
// that concurrency token server-side and separate each tile within it.
function routeKey(version: string, tile: Tile) {
  return hash('sha256', JSON.stringify(['mosaic.1', version, tile.id, tile.revision])).slice(0, 32)
}

function invalid(): never {
  throw new Problem('Signal returned an unexpected result for this rollout. Refresh to try again.', 502)
}

function unavailable(): never {
  throw new Problem('Signal is temporarily unavailable. Try again later.', 503)
}

export function signalReader(workspace: Workspace, org: string, project: string, token: string, send = fetch): SignalSource {
  check([org, project].every(s => typeof s === 'string' && valid.test(s)) && token,
    'Specify the Signal organization, project and a read token.')
  const api = origin + '/api/cli/' + org + '/' + project + '/'
  async function read(path: string, performance = false) {
    let response: Response
    try {
      response = await send(api + path, {
        headers: { Authorization: 'Bearer ' + token, Accept: 'application/json' },
        signal: AbortSignal.timeout(8000), redirect: 'error',
      })
    } catch { unavailable() }
    if (response.status === 404 && !performance) throw new Problem('Occurrence not found or expired.', 404)
    if (response.status === 403 && performance) {
      throw new Problem('Enable performance read access for this Signal project on the server token.', 502)
    }
    if (response.status === 429) throw new Problem('Signal is rate limited. Try again later.', 503)
    if (response.status === 408 || response.status >= 500) unavailable()
    if (!response.ok) throw new Problem('Signal is unavailable. Check the project and read permission, then try again.', 502)
    const data = await response.json().catch(error => error instanceof SyntaxError ? invalid() : unavailable())
    if (data?.project !== project) invalid()
    return data
  }

  return {
    routeKey,
    async performance(entry, tile, hours) {
      const route = signalRoute(routeKey(entry.version, tile))
      const params = new URLSearchParams({
        route, release: workspace.release, environment: workspace.environment, hours: String(hours),
      })
      // One exact route returns both arms in the same window, even in a
      // project with more routes than Signal's top-50 summary limit.
      const data = await read('routes?' + params, true)
      const { source, routes, hours: actual } = data
      if (!['recent', 'indexed'].includes(source) || !Number.isInteger(actual) || actual < 1 ||
          actual > hours || (source === 'recent' && actual !== 1) || !Array.isArray(routes) || routes.length > 50) invalid()
      const result: PerformanceReport = { source, hours: actual, readAt: Date.now() }
      const { rule } = entry.rollout.plan
      for (const row of routes) {
        if (row?.route !== route) invalid()
        const arm = row.op === signalOp('override') ? 'override' : row.op === signalOp('base') ? 'base' : null
        // A client can send a different operation on a valid route. Keep
        // valid groups and flag possible gaps without forwarding unknown data.
        if (!arm || (arm === 'base' && rule.kind === 'user') ||
            (rule.kind === 'canary' && rule.percent === (arm === 'base' ? 100 : 0))) {
          result.ignoredOperations = true
          continue
        }
        if (result[arm]) invalid()
        const { requests: calls, errors, p50Ms: p50, p95Ms: p95, p99Ms: p99, recentTraceId } = row
        if (!Number.isSafeInteger(calls) || calls < 1 || !Number.isSafeInteger(errors) || errors < 0 || errors > calls ||
            ![p50, p95, p99].every(ms => Number.isFinite(ms) && ms >= 0) || p50 > p95 || p95 > p99) invalid()
        // Preserve the requested preset in links. Signal applies retention
        // itself, even when the effective hours aren't a supported preset.
        const filters = new URLSearchParams(params)
        filters.set('project', project)
        filters.set('op', row.op)
        if (source === 'recent') filters.set('hours', 'live')
        const url = origin + '/' + org + '/performance?' + filters
        const trace = typeof recentTraceId === 'string' && /^[a-z0-9_]{1,64}$/i.test(recentTraceId)
          ? url + '&trace=' + recentTraceId : undefined
        result[arm] = { calls, errors, p50, p95, p99, url, trace }
      }
      return result
    },
    async lookup(issue, event) {
      check(valid.test(issue) && /^[a-z0-9_][a-z0-9_-]{0,63}$/i.test(event), 'Invalid occurrence reference.')
      const data = (await read('issues/' + issue + '?eventId=' + event)).issue
      const occurrence = data?.occurrence
      // Signal's CLI deliberately omits arbitrary custom tags. Match the
      // bounded component against local candidates, never parse it as code.
      const tags = occurrence?.tags
      const components = await Promise.all(workspace.tiles.map(t => signalComponent(t.id, t.revision)))
      const tile = workspace.tiles[components.indexOf(tags?.component)]
      if (data?.id !== issue || occurrence?.eventId !== event || occurrence.release !== workspace.release ||
          occurrence.environment !== workspace.environment || !tags?.component || !tile) {
        throw new Problem('Could not match this exact occurrence to the environment, release and tile revision.', 422)
      }
      const detail = typeof tags.service === 'string'
        ? /^mosaic\.(resolve|load|hydrate|invoke|render)\.(failed|fallback|rejected)$/.exec(tags.service) : null
      return {
        issue, event, tile: tile.id, revision: tile.revision,
        ...(detail && { phase: detail[1], outcome: detail[2] }),
      }
    },
  }
}
