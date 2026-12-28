import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { listen } from './api.mjs'

const server = await listen(4318)
try {
  const cli = fileURLToPath(import.meta.resolve('expo/bin/cli'))
  const metro = spawn(process.execPath, [cli, 'start', '--localhost', '--port', '8081'], {
    cwd: import.meta.dirname, stdio: 'inherit',
  })
  process.exitCode = await new Promise((resolve, reject) => {
    metro.on('error', reject)
    metro.on('exit', code => resolve(code ?? 0))
  })
} finally {
  await server.close(true)
}
