import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { generateKeyPair, exportJWK, SignJWT } from 'jose'
import { sample } from '../dashboard/sample.ts'

// Only the verification key touches disk. Every caller gets a fresh workspace
// and separate in-memory credentials for the browser and API tests.
export async function dashboardFixture(dir) {
  const [maya, leo] = sample.subjects
  const { privateKey, publicKey } = await generateKeyPair('ES256')
  const jwt = { issuer: 'https://accounts.example.test/', audience: 'editor', jwks: 'jwks.json' }
  const issue = sub => new SignJWT({ sub }).setProtectedHeader({ alg: 'ES256', typ: 'at+jwt' })
    .setIssuer(jwt.issuer).setAudience(jwt.audience).setExpirationTime('10m').sign(privateKey)
  const config = {
    project: 'Editor', environment: 'test', alias: 's1', jwt,
    catalog: 'tiles.json', subjects: 'audience.json', database: 'dashboard.sqlite',
    operators: [{ name: 'Lena', role: 'operator', tokenEnv: 'MOSAIC_ADMIN' },
      { name: 'Alex', role: 'viewer', tokenEnv: 'MOSAIC_VIEWER' }],
  }
  const env = { MOSAIC_ADMIN: crypto.randomUUID(), MOSAIC_VIEWER: crypto.randomUUID() }
  for (const [name, value] of Object.entries({
    'jwks.json': { keys: [await exportJWK(publicKey)] }, 'dashboard.json': config,
    'tiles.json': { tiles: sample.tiles, release: sample.release }, 'audience.json': [maya, leo],
  })) await writeFile(join(dir, name), JSON.stringify(value))
  const file = join(dir, 'dashboard.json')
  return { file, env, issue, config }
}
