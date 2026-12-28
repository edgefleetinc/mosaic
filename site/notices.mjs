import { readFile, writeFile } from 'node:fs/promises'

const notices = []
for (const name of ['react', 'react-dom', 'scheduler', '@fontsource-variable/hanken-grotesk',
  'lucide-react', '@fontsource/instrument-serif', 'jose', '@sentry/browser', '@sentry/browser-utils',
  '@sentry/core', '@sentry/conventions', '@sentry/feedback', '@sentry/replay', '@sentry/replay-canvas']) {
  const file = name === 'jose' ? 'LICENSE.md' : 'LICENSE'
  const license = await readFile(new URL(`../node_modules/${name}/${file}`, import.meta.url), 'utf8')
  notices.push(name + '\n\n' + license)
}
const folder = process.argv[2] === 'dashboard' ? '../dashboard' : '.'
await writeFile(new URL(folder + '/dist/licenses.txt', import.meta.url), notices.join('\n\n'))
