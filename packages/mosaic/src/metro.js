import { join, normalize } from 'node:path'
import { publicModules, tileInputs } from './compiler.js'
import { sibling } from './protocol.js'

// Metro 0.88 resolves a virtual module's dependencies from its virtualPath.
// Give generated imports a separate directory and specifier namespace so
// Metro's directory-level resolution cache never aliases a real app import.
export function withMosaic(config, options) {
  if (options.privateTiles || !options.publicTiles) {
    throw new Error('Metro supports only prebundled publicTiles')
  }
  const { projectRoot, resolver } = config
  const paths = new Map()
  const modules = new Map()
  const origins = new Set()
  const sources = publicModules(tileInputs(projectRoot, options), file => {
    const specifier = 'mosaic:local/' + paths.size
    paths.set(specifier, normalize(file))
    return specifier
  })
  for (const [file, source] of sources) {
    const virtualPath = join(projectRoot, '.mosaic', modules.size + '.js')
    origins.add(virtualPath)
    modules.set(normalize(file), { type: 'virtualModule', virtualPath, source })
  }

  return {
    ...config,
    resolver: {
      ...resolver,
      unstable_allowVirtualModules: true,
      resolveRequest(context, name, platform) {
        if (origins.has(context.originModulePath) && paths.has(name)) {
          return { type: 'sourceFile', filePath: paths.get(name) }
        }
        const resolve = resolver.resolveRequest ?? context.resolveRequest
        const result = resolve(context, name, platform)
        if (result.type !== 'sourceFile') return result
        const file = result.filePath
        if (sibling.test(file)) throw new Error('Direct tile import is forbidden: ' + file)
        return modules.get(file) ?? result
      },
    },
  }
}
