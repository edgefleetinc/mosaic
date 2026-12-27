// @ts-check

/** @param {string | number} value */
export function csvField(value) {
  // Keep numeric cells numeric. Quoting alone doesn't prevent spreadsheet
  // apps from interpreting a product name or instruction as a formula.
  const formula = typeof value === 'string' && /^\s*[=+@-]|^[\t\r\n]/.test(value)
  return '"' + (formula ? "'" : '') + String(value).replaceAll('"', '""') + '"'
}
