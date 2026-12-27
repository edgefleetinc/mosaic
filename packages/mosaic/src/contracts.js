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
  function checkedSource(file) {
    const source = program.getSourceFile(file)
    if (!source) throw new Error(`Missing Mosaic module: ${file}`)
    const errors = [...program.getSyntacticDiagnostics(source), ...program.getSemanticDiagnostics(source)]
    if (errors.length) throw new Error(ts.formatDiagnostics(errors, {
      getCanonicalFileName: name => name, getCurrentDirectory: () => root, getNewLine: () => '\n',
    }))
    return source
  }
  const modules = new Map()
  for (const file of files) modules.set(file, exportedValues(checker, checkedSource(file)))

  function checkPrivateInput(file) {
    const source = files.has(file) ? program.getSourceFile(file) : checkedSource(file)
    function visit(node) {
      if (node.kind === ts.SyntaxKind.ImportKeyword || ts.isMetaProperty(node) ||
          ts.isImportEqualsDeclaration(node) ||
          (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'require')) {
        throw new Error(`Use only static imports in Mosaic tiles and helpers: ${file}`)
      }
      ts.forEachChild(node, visit)
    }
    visit(source)
  }

  function renderable(result, file) {
    const react = ts.resolveModuleName('react', file, parsed.options, ts.sys).resolvedModule
    const source = react && program.getSourceFile(react.resolvedFileName)
    const symbol = source && checker.getSymbolAtLocation(source)
    const node = symbol && checker.getExportsOfModule(symbol).find(s => s.name === 'ReactNode')
    return node && checker.isTypeAssignableTo(result, checker.getDeclaredTypeOfSymbol(node))
  }

  function check(base, tile) {
    if (base === null) {
      const exports = modules.get(tile)
      const signature = exports.get('default')?.getCallSignatures()
      if (exports.size !== 1 || signature?.length !== 1 || signature[0].minArgumentCount > 0 ||
          checker.getPromisedTypeOfPromise(signature[0].getReturnType()) ||
          !renderable(signature[0].getReturnType(), tile)) {
        throw new Error(`Append one synchronous default component without required props: ${tile}`)
      }
      return []
    }
    if (modules.get(base).has('default') || modules.get(tile).has('default')) {
      throw new Error(`Use named exports in ${base} and ${tile}`)
    }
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
  return { check, checkPrivateInput }
}
