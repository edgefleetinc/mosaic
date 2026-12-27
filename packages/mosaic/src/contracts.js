import ts from 'typescript'

function exportedValues(checker, source) {
  const module = checker.getSymbolAtLocation(source)
  if (!module) throw new Error(`Expected a module in ${source.fileName}`)
  const values = new Map()
  for (const symbol of checker.getExportsOfModule(module)) {
    if (symbol.flags & ts.SymbolFlags.Alias) {
      // Type-only re-exports disappear before Vite creates runtime bindings.
      if (symbol.declarations?.every(d => ts.isTypeOnlyExportDeclaration(d))) continue
      throw new Error(`Use direct named exports in ${source.fileName}`)
    }
    if (!(symbol.flags & ts.SymbolFlags.Value)) continue
    if (symbol.name === 'default') throw new Error(`Use named exports in ${source.fileName}`)
    values.set(symbol.name, checker.getTypeOfSymbolAtLocation(symbol, source))
  }
  return values
}

export function checkContracts(root, files) {
  const config = ts.findConfigFile(root, ts.sys.fileExists)
  if (!config) throw new Error('Mosaic needs a tsconfig.json')
  const host = { ...ts.sys, onUnRecoverableConfigFileDiagnostic: d => {
    throw new Error(ts.flattenDiagnosticMessageText(d.messageText, '\n'))
  }}
  const parsed = ts.getParsedCommandLineOfConfigFile(config, { strict: true, strictFunctionTypes: true, noEmit: true }, host)
  const program = ts.createProgram([...new Set([...parsed.fileNames, ...files])], parsed.options)
  const checker = program.getTypeChecker()
  const modules = new Map()
  for (const file of files) {
    const source = program.getSourceFile(file)
    if (!source) throw new Error(`Missing Mosaic module: ${file}`)
    const errors = [...program.getSyntacticDiagnostics(source), ...program.getSemanticDiagnostics(source)]
    if (errors.length) throw new Error(ts.formatDiagnostics(errors, {
      getCanonicalFileName: name => name, getCurrentDirectory: () => root, getNewLine: () => '\n',
    }))
    modules.set(file, exportedValues(checker, source))
  }

  return (base, tile) => {
    const names = []
    for (const [name, actual] of modules.get(tile)) {
      const expected = modules.get(base).get(name)
      const fail = message => { throw new Error(`${tile}#${name}: ${message} in ${base}`) }
      if (!expected) fail('No matching base export')
      for (const type of [actual, expected]) {
        const signatures = type.getCallSignatures()
        if (signatures.length !== 1 || checker.getPromisedTypeOfPromise(signatures[0].getReturnType())) {
          fail('Expected a synchronous function or component')
        }
      }
      if (!checker.isTypeAssignableTo(actual, expected)) {
        fail(`Incompatible override. Expected ${checker.typeToString(expected)}, received ${checker.typeToString(actual)}`)
      }
      names.push(name)
    }
    if (!names.length) throw new Error(`No runtime overrides in ${tile}`)
    return names
  }
}
