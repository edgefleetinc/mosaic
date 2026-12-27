import { readFile, writeFile } from 'node:fs/promises'

const notices = []
for (const name of ['react', 'react-dom', 'scheduler', '@fontsource-variable/hanken-grotesk', '@fontsource/instrument-serif']) {
  const license = await readFile(new URL(`../node_modules/${name}/LICENSE`, import.meta.url), 'utf8')
  notices.push(name + '\n\n' + license)
}
await writeFile(new URL('./dist/licenses.txt', import.meta.url), notices.join('\n\n'))
