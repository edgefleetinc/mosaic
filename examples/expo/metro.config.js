const { getDefaultConfig } = require('expo/metro-config')
const { withMosaic } = require('@edgecode/mosaic/metro')
const { tiles } = require('../rollouts/catalog.json')

const config = getDefaultConfig(__dirname)
config.watchFolders.push(require('node:path').resolve(__dirname, '../rollouts'))
// Pin every workspace import of React to the version paired with this SDK.
config.resolver.resolveRequest = (context, name, platform) => {
  if (/^react(-dom)?(\/|$)/.test(name)) {
    context = { ...context, originModulePath: __filename }
  }
  return context.resolveRequest(context, name, platform)
}

module.exports = withMosaic(config, {
  context: '../rollouts/context.ts',
  publicTiles: tiles.map(t => ({ ...t, file: '../rollouts/' + t.file })),
})
