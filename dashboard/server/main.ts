import { readFile } from 'node:fs/promises'
import { resolve, dirname } from 'node:path'
import { parseArgs } from 'node:util'
import { pathToFileURL } from 'node:url'
import { createLocalJWKSet, createRemoteJWKSet } from 'jose'
import { workspace } from '../engine.ts'
import { check, Problem, text } from '../model.ts'
import { sample, sampleSignal, seededEntries } from '../sample.ts'
import { openLog } from './log.ts'
import { serveDashboard } from './http.ts'
import { signalReader } from './signal.ts'

async function read(path: string) {
  try { return JSON.parse(await readFile(path, 'utf8')) }
  catch { throw new Error('Cannot read a dashboard configuration file as JSON.') }
}

export async function start(configFile: string | undefined, port: number, env = process.env, send = fetch) {
  const file = configFile && resolve(configFile)
  const config = file ? await read(file) : undefined
  const root = file ? dirname(file) : '.mosaic'
  const local = (name: string) => resolve(root, text(name, 'File path', 512))
  const options = async () => {
    if (!file) {
      const token = env.MOSAIC_LOCAL_TOKEN
      check(token, 'Set MOSAIC_LOCAL_TOKEN to a random, URL-safe operator token of at least 32 characters for local sign-in.')
      return {
        workspace: sample, database: local('sample.sqlite'), binding: 'sample-v1',
        seed: await seededEntries(), signal: sampleSignal,
        operators: [{ name: 'Local operator', role: 'operator' as const, token }],
      }
    }
    check(config && typeof config === 'object' && Array.isArray(config.operators), 'Invalid dashboard configuration.')
    const catalog = await read(local(config.catalog))
    const audienceFile = local(config.subjects)
    const scope = workspace({
      project: config.project, environment: config.environment, alias: config.alias, sample: false,
      release: catalog.release, tiles: catalog.tiles, subjects: await read(audienceFile),
    })
    const issuer = text(config.jwt?.issuer, 'Issuer', 512)
    const audience = text(config.jwt?.audience, 'Audience', 512)
    const jwks = text(config.jwt?.jwks, 'JWKS file or URL', 512)
    const key = jwks.startsWith('https://') ? createRemoteJWKSet(new URL(jwks))
      : createLocalJWKSet(await read(local(jwks)))
    const operators = config.operators.map((person: { name: string, role: string, tokenEnv: string }) => {
      check(typeof person?.tokenEnv === 'string' && /^MOSAIC_[A-Z0-9_]+$/.test(person.tokenEnv),
        'Use a MOSAIC_ environment variable for each operator token.')
      check(env[person.tokenEnv], 'Missing operator token. Set ' + person.tokenEnv + '.')
      return { name: person.name, role: person.role, token: env[person.tokenEnv] }
    })
    const signal = config.signal
    const reader = signal && signalReader(scope, signal.org, signal.project, env.SIGNAL_AUTH_TOKEN ?? '', send)
    return {
      workspace: scope, database: local(config.database), operators, identity: { issuer, audience, key },
      binding: { issuer, audience, jwks, org: signal?.org, project: signal?.project },
      signal: reader, origin: config.origin,
      async readAudience() {
        try { return await read(audienceFile) }
        catch { throw new Problem('Cannot read the configured audience file. Check its path and JSON.') }
      },
    }
  }
  const settings = await options()
  const log = openLog(settings.database, settings.workspace, settings.binding, settings.seed)
  try {
    const server = await serveDashboard({ ...settings, port, store: log.store })
    return { url: server.url, async close() { await server.close(); log.close() } }
  } catch (error) {
    log.close()
    throw error
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values } = parseArgs({ options: { config: { type: 'string' }, port: { type: 'string', default: '4319' } } })
  const server = await start(values.config, Number(values.port)).catch(error => {
    if (!(error instanceof Problem)) throw error
    console.error('Mosaic could not start. ' + error.message)
    process.exit(1)
  })
  console.log((values.config ? 'Mosaic dashboard' : 'Mosaic local sample') + '  ' + server.url + '/dashboard/')
  for (const sig of ['SIGTERM', 'SIGINT'] as const) process.once(sig, () => void server.close())
}
