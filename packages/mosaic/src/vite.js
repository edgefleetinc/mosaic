import { publicModules, tileInputs } from './compiler.js'
import { guardPrivateFiles, privateBuild, runtimeSource } from './private-build.js'
import { sibling } from './protocol.js'

const prefix = '\0mosaic:'

function compile(root, options) {
  const inputs = tileInputs(root, options)
  if (options.privateTiles) return privateBuild(root, options, inputs.entries, inputs.contracts)
  const modules = new Map()
  for (const [base, source] of publicModules(inputs)) modules.set(prefix + base, source)
  return { modules, privateFiles: new Set() }
}

export function mosaic(options) {
  let root, publicDir, checkBundle
  let modules = new Map()
  let privateFiles = new Set()
  const isPrivate = !!options.privateTiles
  return {
    name: 'edgecode-mosaic',
    enforce: 'pre',
    configResolved(config) {
      root = config.root
      publicDir = config.publicDir
      if (isPrivate && config.command === 'serve') {
        throw new Error('Private Mosaic tiles require a production build. Do not serve private source via Vite dev.')
      }
    },
    async buildStart() {
      const result = await compile(root, options)
      modules = result.modules
      privateFiles = result.privateFiles
      if (isPrivate) {
        checkBundle = guardPrivateFiles(root, publicDir, privateFiles)
        for (const file of privateFiles) this.addWatchFile(file)
      }
    },
    async resolveId(source, importer, options) {
      if (isPrivate && ['mosaic:runtime', 'mosaic:server', 'mosaic:client'].includes(source)) return '\0' + source
      if (source.startsWith(prefix) && importer === prefix + 'server') return source
      if (!importer || importer.startsWith(prefix) || source.startsWith('\0')) return
      const result = await this.resolve(source, importer, { ...options, skipSelf: true })
      if (!result || result.external) return
      const [file] = result.id.split(/[?#]/)
      if (sibling.test(file) || privateFiles.has(file)) this.error(`Direct tile import is forbidden: ${file}`)
      if (modules.has(prefix + file)) {
        if (file !== result.id) this.error(`Unsupported Mosaic import: ${source}`)
        return prefix + file
      }
    },
    load(id) {
      if (isPrivate) {
        const server = this.environment.config.consumer === 'server'
        if (id === prefix + 'runtime') return runtimeSource(server)
        if (server && id === prefix + 'client') this.error('Mosaic bootstrap is browser-only')
        if (!server && (id === prefix + 'server' || id.startsWith(prefix + 'factory/'))) {
          this.error('Mosaic catalog is server-only')
        }
        if (privateFiles.has(id.split(/[?#]/)[0])) this.error('Private module reached the host graph')
      }
      return modules.get(id)
    },
    generateBundle(_, bundle) {
      if (isPrivate) checkBundle(bundle)
    },
    handleHotUpdate(ctx) {
      // Changes to the shape of any export can affect the virtual module.
      if (/\.tsx?$/.test(ctx.file)) {
        modules = compile(root, options).modules
        for (const id of modules.keys()) {
          const mod = ctx.server.moduleGraph.getModuleById(id)
          if (mod) ctx.server.moduleGraph.invalidateModule(mod)
        }
        ctx.server.ws.send({ type: 'full-reload' })
        return []
      }
    },
  }
}
